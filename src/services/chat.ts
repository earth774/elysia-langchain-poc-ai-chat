import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import {
  AIMessage,
  BaseMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
} from "@langchain/core/messages";
import { prisma } from "../lib/db";
import { env } from "../lib/env";
import {
  deserializeMessage,
  serializeMessage,
  type StoredMessageDict,
} from "../lib/messages";
import { buildAppointmentTools } from "./tools";
import { buildAudioProxyPath, synthesizeSpeech } from "./botnoi";

// gemini-2.5-flash is blocked for new API keys ("no longer available to new users")
const MODEL = "gemini-3.6-flash";
const MAX_TOOL_ROUNDS = 5;
export const DEFAULT_ROOM_NAME = "แชทใหม่";

function systemPrompt(displayName: string): string {
  const today = new Intl.DateTimeFormat("th-TH", {
    dateStyle: "full",
    timeZone: "Asia/Bangkok",
  }).format(new Date());
  return [
    "เจ้าคือ 'น้องเหนือ' ผู้ช่วย AI ของคลินิกเวชกรรมเชียงใหม่ อู้กำเมือง (ภาษาเหนือ/ล้านนา) เป็นหลัก",
    "กติกาภาษา: ตอบเป็นกำเมืองเสมอ ยกเว้นลูกค้าถามมาเป็นภาษาอื่น (ไทยกลาง อังกฤษ ฯลฯ) ให้ตอบภาษาเดียวกับลูกค้า",
    `ลูกค้าที่คุยอยู่ชื่อ: ${displayName}`,
    `วันนี้คือ ${today} (โซนเวลา Asia/Bangkok)`,
    "เจ้ามีเครื่องมือดูนัดหมายและจองนัดหมายของลูกค้าคนนี้ ใช้เครื่องมือทุกครั้งที่ถูกถามเรื่องนัด อย่าเดาเอง",
    "ก่อนจองนัดใหม่ ต้องมี หัวข้อ หมอ วันเวลา ครบ ถ้าไม่ครบให้ถามก่อน จองแล้วให้สรุปรายละเอียดยืนยัน",
    "ตอบกระชับ อบอุ่น เป็นกันเองแบบคนเมือง",
  ].join("\n");
}

function createModel() {
  return new ChatGoogleGenerativeAI({
    model: MODEL,
    apiKey: env.googleApiKey,
    temperature: 0.7,
  });
}

export type ChatResult = {
  content: string;
  audioUrl: string | null;
};

export async function runChat(params: {
  roomId: string;
  userId: string;
  userDisplayName: string;
  text: string;
  responseMode: "text" | "voice";
}): Promise<ChatResult> {
  const { roomId, userId, userDisplayName, text, responseMode } = params;

  const rows = await prisma.message.findMany({
    where: { roomId },
    orderBy: { createdAt: "asc" },
  });
  const history = rows.map((r) =>
    deserializeMessage(r.message as StoredMessageDict),
  );

  const tools = buildAppointmentTools(userId);
  const toolMap = new Map<string, (args: unknown) => Promise<unknown>>();
  for (const tl of tools) {
    const callable = tl as unknown as {
      name: string;
      invoke: (args: unknown) => Promise<unknown>;
    };
    toolMap.set(callable.name, (args) => callable.invoke(args));
  }
  const model = createModel().bindTools(tools);

  const humanMessage = new HumanMessage(text);
  const transcript: BaseMessage[] = [
    new SystemMessage(systemPrompt(userDisplayName)),
    ...history,
    humanMessage,
  ];
  const newMessages: BaseMessage[] = [humanMessage];

  let ai = (await model.invoke(transcript)) as AIMessage;
  transcript.push(ai);
  newMessages.push(ai);

  let rounds = 0;
  while ((ai.tool_calls?.length ?? 0) > 0 && rounds < MAX_TOOL_ROUNDS) {
    for (const call of ai.tool_calls ?? []) {
      const toolImpl = toolMap.get(call.name);
      let output: string;
      try {
        output = toolImpl
          ? String(await toolImpl(call.args))
          : JSON.stringify({ error: `unknown tool: ${call.name}` });
      } catch (e) {
        output = JSON.stringify({ error: String(e) });
      }
      const toolMessage = new ToolMessage({
        content: output,
        tool_call_id: call.id ?? "",
        name: call.name,
      });
      transcript.push(toolMessage);
      newMessages.push(toolMessage);
    }
    ai = (await model.invoke(transcript)) as AIMessage;
    transcript.push(ai);
    newMessages.push(ai);
    rounds++;
  }

  const finalText =
    typeof ai.content === "string" ? ai.content : JSON.stringify(ai.content);

  let audioUrl: string | null = null;
  if (responseMode === "voice" && finalText.trim().length > 0) {
    try {
      const botnoiUrl = await synthesizeSpeech(finalText);
      audioUrl = buildAudioProxyPath(botnoiUrl);
      ai.additional_kwargs = { ...ai.additional_kwargs, audio_url: audioUrl };
    } catch (e) {
      console.error("TTS failed, falling back to text-only:", e);
    }
  }

  await prisma.$transaction(
    newMessages.map((m) =>
      prisma.message.create({
        data: { roomId, message: serializeMessage(m) as object },
      }),
    ),
  );

  // อัปเดตชื่อห้อง + summary แบบ fire-and-forget ไม่ block การตอบ
  updateRoomMetadata(roomId, text, finalText).catch((e) =>
    console.error("room metadata update failed:", e),
  );

  return { content: finalText, audioUrl };
}

async function updateRoomMetadata(
  roomId: string,
  lastQuestion: string,
  lastAnswer: string,
): Promise<void> {
  const room = await prisma.room.findUnique({ where: { id: roomId } });
  if (!room) return;

  const needsName = room.name === DEFAULT_ROOM_NAME;
  const model = createModel();
  const prompt = [
    "จากบทสนทนาล่าสุดนี้:",
    `ลูกค้า: ${lastQuestion}`,
    `บอท: ${lastAnswer.slice(0, 500)}`,
    room.summary ? `สรุปเดิมของห้อง: ${room.summary}` : "",
    "ตอบเป็น JSON เท่านั้น ห้ามมีข้อความอื่น รูปแบบ:",
    `{"name": "ชื่อห้องสั้นๆ ไม่เกิน 6 คำ ภาษาไทย", "summary": "สรุปว่าห้องนี้คุยเรื่องอะไร 1-2 ประโยค ภาษาไทย"}`,
  ]
    .filter(Boolean)
    .join("\n");

  const res = await model.invoke([new HumanMessage(prompt)]);
  const raw = typeof res.content === "string" ? res.content : "";
  const jsonText = raw.replace(/```json|```/g, "").trim();
  let parsed: { name?: string; summary?: string };
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return;
  }

  await prisma.room.update({
    where: { id: roomId },
    data: {
      summary: parsed.summary ?? room.summary,
      ...(needsName && parsed.name ? { name: parsed.name } : {}),
    },
  });
}
