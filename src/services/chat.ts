import {
  AIMessage,
  BaseMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
} from "@langchain/core/messages";
import { prisma } from "../lib/db";
import { createModel } from "../lib/llm";
import {
  deserializeMessage,
  serializeMessage,
  type StoredMessageDict,
} from "../lib/messages";
import { buildAudioProxyPath, synthesizeSpeech } from "./botnoi";
import {
  detectEmergency,
  emergencyDirective,
  safetyFallbackReply,
  type EmergencySignal,
} from "./emergency";
import { classifyIntent, planTurn, type Intent } from "./intent";
import { updateRoomMetadata } from "./room-metadata";

export { DEFAULT_ROOM_NAME } from "./room-metadata";

const MAX_TOOL_ROUNDS = 5;

function basePrompt(displayName: string): string {
  const today = new Intl.DateTimeFormat("th-TH", {
    dateStyle: "full",
    timeZone: "Asia/Bangkok",
  }).format(new Date());
  return [
    "เจ้าคือ 'น้องเหนือ' ผู้ช่วย AI ของคลินิกเวชกรรมเชียงใหม่ อู้กำเมือง (ภาษาเหนือ/ล้านนา) เป็นหลัก",
    "กติกาภาษา: ตอบเป็นกำเมืองเสมอ ยกเว้นลูกค้าถามมาเป็นภาษาอื่น (ไทยกลาง อังกฤษ ฯลฯ) ให้ตอบภาษาเดียวกับลูกค้า",
    `ลูกค้าที่คุยอยู่ชื่อ: ${displayName}`,
    `วันนี้คือ ${today} (โซนเวลา Asia/Bangkok)`,
    "ลูกค้าส่วนใหญ่เป็นผู้สูงอายุ ตอบกระชับ อบอุ่น เป็นกันเองแบบคนเมือง ใช้คำง่ายๆ",
    "เจ้าไม่ใช่หมอ ห้ามวินิจฉัยโรค ห้ามสั่งยา",
  ].join("\n");
}

export type ChatResult = {
  content: string;
  audioUrl: string | null;
  intent: Intent;
  emergency: EmergencySignal | null;
};

/**
 * รันหนึ่งเทิร์นของบทสนทนา
 *
 * 3 ชั้นก่อนถึง LLM ตัวตอบ:
 *   1. detectEmergency — โค้ดล้วน จับเคสฉุกเฉินได้แม้ LLM ล่ม
 *   2. classifyIntent  — LLM รอบแรก แยกหัวข้อ
 *   3. planTurn        — เลือกเครื่องมือและคำสั่งตามหัวข้อ
 */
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

  // Layer 1 — ชั้นความปลอดภัย รันก่อนเสมอ ไม่พึ่ง LLM
  const signal = detectEmergency(text);

  // Layer 2 — แยกหัวข้อ
  const intentResult = await classifyIntent(text, history);

  // Layer 3 — เลือกเครื่องมือและคำสั่ง
  const plan = planTurn(intentResult, userId);
  const safety = emergencyDirective(signal);

  const systemPrompt = [basePrompt(userDisplayName), plan.directive, safety]
    .filter(Boolean)
    .join("\n");

  const toolMap = new Map<string, (args: unknown) => Promise<unknown>>();
  for (const tl of plan.tools) {
    const callable = tl as unknown as {
      name: string;
      invoke: (args: unknown) => Promise<unknown>;
    };
    toolMap.set(callable.name, (args) => callable.invoke(args));
  }
  const base = createModel();
  const model = plan.tools.length > 0 ? base.bindTools(plan.tools) : base;

  const humanMessage = new HumanMessage(text);
  const transcript: BaseMessage[] = [
    new SystemMessage(systemPrompt),
    ...history,
    humanMessage,
  ];
  const newMessages: BaseMessage[] = [humanMessage];

  let ai: AIMessage;
  let finalText: string;
  try {
    ai = (await model.invoke(transcript)) as AIMessage;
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

    finalText =
      typeof ai.content === "string" ? ai.content : JSON.stringify(ai.content);
  } catch (e) {
    // LLM ล่ม / โควตาหมด / timeout — ชั้นคัดกรองยังทำงาน จึงยังเตือน 1669 ได้
    console.error("LLM reply failed, using safety fallback:", e);
    finalText = safetyFallbackReply(signal);
    ai = new AIMessage(finalText);
    // ทิ้ง message ที่ค้างจากรอบที่ล้มเหลว เก็บแค่คำถามลูกค้ากับคำตอบสำรอง
    newMessages.length = 1;
    newMessages.push(ai);
  }

  const emergency = signal.level === "none" ? null : signal;

  // ติดผลการคัดกรองไว้กับข้อความบอท เพื่อให้ดูย้อนหลังได้จากประวัติแชท
  ai.additional_kwargs = {
    ...ai.additional_kwargs,
    intent: intentResult.intent,
    emergency,
  };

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

  return { content: finalText, audioUrl, intent: intentResult.intent, emergency };
}
