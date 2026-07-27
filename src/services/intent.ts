import type { BaseMessage } from "@langchain/core/messages";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import type { StructuredToolInterface } from "@langchain/core/tools";
import { z } from "zod";
import { createModel } from "../lib/llm";
import { buildAppointmentTools, buildMedicationTools } from "./tools";

export const INTENTS = [
  "appointment",
  "medication",
  "symptom",
  "smalltalk",
] as const;

export type Intent = (typeof INTENTS)[number];

/** `fallback` = แยกหัวข้อไม่สำเร็จ ไม่ใช่ผลจากการตัดสินใจจริง */
export type IntentResult = { intent: Intent; fallback: boolean };

const FALLBACK_RESULT: IntentResult = { intent: "smalltalk", fallback: true };
const CLASSIFY_TIMEOUT_MS = 8000;
const HISTORY_TURNS = 4; // 2 เทิร์น = human + ai อย่างละ 2

const intentSchema = z.object({
  intent: z
    .enum(INTENTS)
    .describe("หัวข้อของข้อความล่าสุดที่ลูกค้าเพิ่งส่งมา"),
});

const CLASSIFIER_PROMPT = [
  "เจ้าคือตัวแยกหัวข้อของข้อความในแชทผู้ช่วยคลินิกสำหรับผู้สูงอายุ",
  "อ่านข้อความล่าสุดของลูกค้า แล้วเลือกหัวข้อเดียวที่ตรงที่สุด:",
  "- appointment = ถามหรือจัดการนัดหมอ เช่น 'พรุ่งนี้ไปหาหมอกี่โมง' 'ขอเลื่อนนัด' 'จองนัดใหม่'",
  "- medication = ถามเรื่องยาที่ตัวเองกินอยู่ เช่น 'กิ๋นข้าวก่อนได้ก่ะ' 'ยาความดันกินตอนไหน' 'ลืมกินยาทำไง'",
  "- symptom = เล่าหรือบ่นอาการเจ็บป่วยของตัวเอง เช่น 'ปวดหัวมาตั้งแต่เช้า' 'ล้มในห้องน้ำ' 'ใจสั่น'",
  "- smalltalk = คุยเล่น ทักทาย เล่าเรื่องทั่วไป แก้เหงา หรืออย่างอื่นที่ไม่เข้าสามข้อบน",
  "ข้อความเป็นภาษาไทยกลางหรือคำเมือง (ภาษาเหนือ) ก็ได้",
  "ถ้าเข้าได้หลายข้อ ให้เลือกตามลำดับ symptom > medication > appointment > smalltalk",
].join("\n");

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error("classify timeout")), ms),
    ),
  ]);
}

function renderHistory(history: BaseMessage[]): string {
  const recent = history.slice(-HISTORY_TURNS);
  if (recent.length === 0) return "(ยังไม่มีบทสนทนาก่อนหน้า)";
  return recent
    .map((m) => {
      const speaker = m.getType() === "human" ? "ลูกค้า" : "บอท";
      const text = typeof m.content === "string" ? m.content : "";
      return `${speaker}: ${text.slice(0, 200)}`;
    })
    .filter((line) => line.length > 6)
    .join("\n");
}

/**
 * แยกหัวข้อของข้อความล่าสุด — LLM รอบแรก ใช้ temperature 0
 * ล้มเหลวเมื่อไหร่ก็ตาม (parse ไม่ได้ / timeout / API error) จะคืน smalltalk
 * พร้อม flag fallback เพื่อให้ planTurn bind เครื่องมือครบทุกตัวแทน
 */
export async function classifyIntent(
  text: string,
  history: BaseMessage[] = [],
): Promise<IntentResult> {
  try {
    const model = createModel(0).withStructuredOutput(intentSchema, {
      name: "classify_intent",
    });
    const result = await withTimeout(
      model.invoke([
        new SystemMessage(CLASSIFIER_PROMPT),
        new HumanMessage(
          [
            "บทสนทนาก่อนหน้า:",
            renderHistory(history),
            "",
            `ข้อความล่าสุดของลูกค้า: ${text}`,
          ].join("\n"),
        ),
      ]),
      CLASSIFY_TIMEOUT_MS,
    );
    return { intent: result.intent, fallback: false };
  } catch (e) {
    console.error("intent classify failed, falling back to smalltalk:", e);
    return FALLBACK_RESULT;
  }
}

const INTENT_DIRECTIVE: Record<Intent, string> = {
  appointment:
    "ลูกค้าถามเรื่องนัดหมอ ใช้เครื่องมือดูนัดหมายทุกครั้ง ห้ามเดาวันเวลาเอง ก่อนจองนัดใหม่ต้องมี หัวข้อ หมอ วันเวลา ครบ ถ้าไม่ครบให้ถามก่อน จองแล้วสรุปรายละเอียดยืนยัน",
  medication:
    "ลูกค้าถามเรื่องยา ใช้เครื่องมือดูรายการยาก่อนตอบทุกครั้ง ตอบเฉพาะจากข้อมูลที่เครื่องมือคืนมาเท่านั้น ห้ามแต่งข้อมูลยา ห้ามปรับขนาดยา ห้ามแนะนำให้หยุดยาหรือเพิ่มยา ถ้ายาที่ลูกค้าถามไม่มีในรายการ ให้บอกตรงๆ ว่าไม่มีข้อมูล แล้วแนะนำให้ถามหมอหรือเภสัชกร",
  symptom:
    "ลูกค้าเล่าอาการเจ็บป่วย ห้ามวินิจฉัยโรค ห้ามสั่งยาหรือแนะนำยา รับฟังด้วยความเห็นใจก่อน แล้วถามอาการเพิ่มเติม สุดท้ายแนะนำให้ไปพบหมอถ้าอาการไม่ดีขึ้น",
  smalltalk:
    "ลูกค้าอยากคุยเล่นแก้เหงา คุยเป็นเพื่อน อบอุ่น สั้น กระชับ แล้วถามกลับให้บทสนทนาไหลต่อ",
};

export type TurnPlan = {
  tools: StructuredToolInterface[];
  directive: string;
};

/** เลือกเครื่องมือและคำสั่งที่จะใช้ในเทิร์นนี้ตาม intent */
export function planTurn(result: IntentResult, userId: string): TurnPlan {
  const allTools: StructuredToolInterface[] = [
    ...buildAppointmentTools(userId),
    ...buildMedicationTools(userId),
  ];

  // แยกหัวข้อไม่สำเร็จ — bind ครบทุกเครื่องมือแล้วให้ LLM เลือกเอง เสียหายน้อยสุด
  if (result.fallback) {
    return {
      tools: allTools,
      directive:
        "คุยกับลูกค้าตามปกติ ถ้าลูกค้าถามเรื่องนัดหมอหรือเรื่องยา ให้ใช้เครื่องมือดูข้อมูลจริงก่อนตอบเสมอ ห้ามเดา ห้ามวินิจฉัยโรค ห้ามสั่งยา",
    };
  }

  const directive = INTENT_DIRECTIVE[result.intent];
  switch (result.intent) {
    case "appointment":
      return { tools: buildAppointmentTools(userId), directive };
    case "medication":
      return { tools: buildMedicationTools(userId), directive };
    case "symptom":
    case "smalltalk":
      // ไม่ bind เครื่องมือ — บทสนทนาแบบนี้ไม่ต้องแตะข้อมูล และตัดโอกาสเรียก tool มั่ว
      return { tools: [], directive };
  }
}
