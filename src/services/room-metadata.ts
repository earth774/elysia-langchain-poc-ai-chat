import { HumanMessage } from "@langchain/core/messages";
import { prisma } from "../lib/db";
import { createModel } from "../lib/llm";

export const DEFAULT_ROOM_NAME = "แชทใหม่";

/**
 * ตั้งชื่อห้อง (ครั้งแรกเท่านั้น) และอัปเดต summary
 * เรียกแบบ fire-and-forget หลังบอทตอบ — ห้าม block การตอบลูกค้า
 */
export async function updateRoomMetadata(
  roomId: string,
  lastQuestion: string,
  lastAnswer: string,
): Promise<void> {
  const room = await prisma.room.findUnique({ where: { id: roomId } });
  if (!room) return;

  const needsName = room.name === DEFAULT_ROOM_NAME;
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

  const res = await createModel().invoke([new HumanMessage(prompt)]);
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
