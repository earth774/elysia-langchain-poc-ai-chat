import { describe, expect, test } from "bun:test";

// intent.ts ดึง env มาสร้าง LLM ตั้งแต่ตอน import — เลยต้อง import แบบ dynamic
// ไม่งั้นเครื่องที่ไม่มี key จะพังตั้งแต่โหลดไฟล์เทส
const HAS_KEY = Boolean(process.env.GOOGLE_API_KEY);

// Gemini free tier ให้ 20 request ต่อวัน — เทสที่ยิง LLM จริงจะกินโควตาหมดเร็ว
// เปิดด้วย RUN_LLM_TESTS=1 bun test เมื่ออยากตรวจจริงๆ
const RUN_LLM = HAS_KEY && process.env.RUN_LLM_TESTS === "1";

describe("planTurn", () => {
  test.skipIf(!HAS_KEY)("appointment bind เฉพาะเครื่องมือนัดหมาย", async () => {
    const { planTurn } = await import("./intent");
    const plan = planTurn({ intent: "appointment", fallback: false }, "user-1");
    const names = plan.tools.map((t) => t.name);
    expect(names).toEqual(["get_my_appointments", "book_appointment"]);
  });

  test.skipIf(!HAS_KEY)("medication bind เฉพาะเครื่องมือยา", async () => {
    const { planTurn } = await import("./intent");
    const plan = planTurn({ intent: "medication", fallback: false }, "user-1");
    expect(plan.tools.map((t) => t.name)).toEqual(["get_my_medications"]);
  });

  test.skipIf(!HAS_KEY)("symptom กับ smalltalk ไม่ bind เครื่องมือ", async () => {
    const { planTurn } = await import("./intent");
    expect(planTurn({ intent: "symptom", fallback: false }, "u").tools).toEqual([]);
    expect(planTurn({ intent: "smalltalk", fallback: false }, "u").tools).toEqual([]);
  });

  test.skipIf(!HAS_KEY)("fallback bind เครื่องมือครบทุกตัว", async () => {
    const { planTurn } = await import("./intent");
    const plan = planTurn({ intent: "smalltalk", fallback: true }, "user-1");
    expect(plan.tools.map((t) => t.name).sort()).toEqual([
      "book_appointment",
      "get_my_appointments",
      "get_my_medications",
    ]);
  });
});

// เรียก LLM จริง — ข้ามเว้นแต่ตั้ง RUN_LLM_TESTS=1
describe("classifyIntent", () => {
  const cases: Array<[string, string]> = [
    ["พรุ่งนี้ไปหาหมอกี่โมง", "appointment"],
    ["ขอจองนัดตรวจสุขภาพหน่อยเจ้า", "appointment"],
    ["ยาความดันกิ๋นข้าวก่อนได้ก่ะ", "medication"],
    ["ลืมกินยาเมื่อเช้า ทำไงดี", "medication"],
    ["ปวดหัวมาตั้งแต่เช้า", "symptom"],
    ["ล้มในห้องน้ำเมื่อกี้", "symptom"],
    ["วันนี้อากาศดีเนอะ เหงาจัง", "smalltalk"],
  ];

  for (const [text, expected] of cases) {
    test.skipIf(!RUN_LLM)(
      `"${text}" → ${expected}`,
      async () => {
        const { classifyIntent } = await import("./intent");
        const result = await classifyIntent(text);
        expect(result.fallback).toBe(false);
        expect(result.intent).toBe(expected as never);
      },
      30_000,
    );
  }
});
