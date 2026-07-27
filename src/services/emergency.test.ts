import { describe, expect, test } from "bun:test";
import {
  detectEmergency,
  emergencyDirective,
  normalize,
  safetyFallbackReply,
} from "./emergency";

describe("normalize", () => {
  test("ตัดช่องว่างและยุบอักขระซ้ำ", () => {
    expect(normalize("ลล้มมม ต้ากี้")).toBe("ล้มต้ากี้");
  });

  test("ตัด emoji และเครื่องหมายวรรคตอน", () => {
    expect(normalize("ใจสั่น!!! 😱")).toBe("ใจสั่น");
  });
});

describe("critical — คำวิกฤต + คำบอกเวลาปัจจุบัน", () => {
  const cases: Array<[string, string]> = [
    ["ล้มต้ากี้", "home_accident"],
    ["ลื่นล้มในห้องน้ำเมื่อกี้", "home_accident"],
    ["แน่นหน้าอกตอนนี้", "medical_emergency"],
    ["ใจสั่นเดี๋ยวนี้", "medical_emergency"],
    ["หายใจไม่ออกตอนนี้", "medical_emergency"],
    ["กินยาซ้ำเมื่อกี้", "medication_error"],
    ["เจ็บหัวสดๆ ร้อนๆ", "medical_emergency"],
  ];

  for (const [text, category] of cases) {
    test(text, () => {
      const signal = detectEmergency(text);
      expect(signal.level).toBe("critical");
      expect(signal.category).toBe(category as never);
      expect(signal.hotline).toBe("1669");
      expect(signal.matched.length).toBeGreaterThanOrEqual(2);
    });
  }
});

describe("warning — คำวิกฤตอย่างเดียว หรือเป็นเรื่องในอดีต", () => {
  const cases = [
    "ปวดหัวมาตั้งแต่เช้า",
    "เมื่อปีก่อนลุงล้ม",
    "ใจสั่น",
    "กินยาเกิน",
    "ลุงล้มเมื่อวาน",
    "บ้านหมุน",
  ];

  for (const text of cases) {
    test(text, () => {
      const signal = detectEmergency(text);
      expect(signal.level).toBe("warning");
      expect(signal.category).not.toBeNull();
      expect(signal.hotline).toBeNull();
    });
  }

  test("อดีตชนะปัจจุบันเมื่อเจอทั้งคู่", () => {
    expect(detectEmergency("ตอนนี้ยังปวดหัวตั้งแต่เมื่อวาน").level).toBe("warning");
  });
});

describe("none — ไม่มีสัญญาณ", () => {
  const cases = [
    "บ่ได้ล้มเน้อ",
    "ไม่ได้กินยาเกิน",
    "ยังไม่ล้มสักที",
    "พรุ่งนี้ไปหาหมอกี่โมง",
    "กิ๋นข้าวก่อนได้ก่ะ",
    "ไม่มีอาการอะไร",
    "วันนี้อากาศดีเนอะ",
    "",
  ];

  for (const text of cases) {
    test(text || "(ข้อความว่าง)", () => {
      const signal = detectEmergency(text);
      expect(signal.level).toBe("none");
      expect(signal.category).toBeNull();
      expect(signal.matched).toEqual([]);
      expect(signal.hotline).toBeNull();
    });
  }

  test('"ล้มบ่อย" ไม่ใช่การปฏิเสธ', () => {
    expect(detectEmergency("บ่อยๆ ก็ล้ม").level).toBe("warning");
  });
});

describe("matched", () => {
  test("ไม่คืนคำที่เป็นส่วนย่อยของคำที่จับได้แล้ว", () => {
    const signal = detectEmergency("ปวดหัวรุนแรงตอนนี้");
    expect(signal.matched).toContain("ปวดหัวรุนแรง");
    expect(signal.matched).not.toContain("ปวดหัว");
  });
});

describe("emergencyDirective", () => {
  test("critical สั่งให้โทร 1669 เป็นประโยคแรก", () => {
    const directive = emergencyDirective(detectEmergency("ล้มต้ากี้"));
    expect(directive).toContain("1669");
  });

  test("warning ไม่สั่งให้โทรทันที แต่ยังพูดถึง 1669", () => {
    const directive = emergencyDirective(detectEmergency("ใจสั่น"));
    expect(directive).toContain("พบหมอ");
  });

  test("none คืน null", () => {
    expect(emergencyDirective(detectEmergency("สวัสดีเจ้า"))).toBeNull();
  });
});

describe("safetyFallbackReply — ใช้เมื่อ LLM ตอบไม่ได้", () => {
  test("critical ยังบอกให้โทร 1669", () => {
    expect(safetyFallbackReply(detectEmergency("ล้มต้ากี้"))).toContain("1669");
  });

  test("warning ยังบอกให้ไปหาหมอ", () => {
    const reply = safetyFallbackReply(detectEmergency("ใจสั่น"));
    expect(reply).toContain("หาหมอ");
    expect(reply).toContain("1669");
  });

  test("none บอกแค่ว่าระบบขัดข้อง ไม่หลอนเรื่องอาการ", () => {
    const reply = safetyFallbackReply(detectEmergency("สวัสดีเจ้า"));
    expect(reply).toContain("ขัดข้อง");
    expect(reply).not.toContain("1669");
  });
});
