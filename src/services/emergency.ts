// ชั้นคัดกรองความปลอดภัย — โค้ดล้วน ไม่เรียก LLM ไม่แตะฐานข้อมูล
// รันก่อนทุกอย่างเสมอ เพื่อให้เคสฉุกเฉินถูกจับได้แม้ LLM ล่ม

export type EmergencyLevel = "none" | "warning" | "critical";

export type EmergencyCategory =
  | "medical_emergency"
  | "home_accident"
  | "medication_error";

export type EmergencySignal = {
  level: EmergencyLevel;
  category: EmergencyCategory | null;
  matched: string[];
  hotline: string | null;
};

// เรียงตามลำดับความสำคัญ — ความผิดพลาดเรื่องยาคือสิ่งที่บอทช่วยได้ตรงที่สุด
const KEYWORDS: Array<{ category: EmergencyCategory; words: string[] }> = [
  {
    category: "medication_error",
    words: [
      "กินยาเกินขนาด",
      "กินยาผิดเวลา",
      "กินยาสองรอบ",
      "กินยาผิดตัว",
      "ลืมกินยาหลายวัน",
      "กินยาซ้ำ",
      "กินยาเกิน",
      "กิ๋นยาซ้ำ",
      "กิ๋นยาเกิน",
    ],
  },
  {
    category: "medical_emergency",
    words: [
      "แขนขาไม่มีแรง",
      "อาเจียนเป็นเลือด",
      "ผื่นขึ้นเต็มตัว",
      "ขาบวมข้างเดียว",
      "ถ่ายเป็นเลือด",
      "หายใจไม่ออก",
      "หายใจไม่ทัน",
      "เดินแล้วหอบ",
      "พูดจาสับสน",
      "ปวดหัวรุนแรง",
      "แน่นหน้าอก",
      "เจ็บหน้าอก",
      "ปวดหัวมาก",
      "จะเป็นลม",
      "เหงื่อแตก",
      "ปากเบี้ยว",
      "พูดไม่ชัด",
      "ตัวรุมๆ",
      "บ้านหมุน",
      "หน้ามืด",
      "ปวดหัว",
      "เจ็บหัว",
      "ปากบวม",
      "ใจสั่น",
      "ตาบวม",
      "ตัวชา",
      "เบลอ",
      "ชัก",
    ],
  },
  {
    category: "home_accident",
    words: [
      "เลือดไหลไม่หยุด",
      "น้ำร้อนลวก",
      "อาหารติดคอ",
      "กระดูกหัก",
      "ยาติดคอ",
      "ตกบันได",
      "ตกเก้าอี้",
      "ลื่นล้ม",
      "ตกเตียง",
      "หัวแตก",
      "ไฟลวก",
      "หกล้ม",
      "สำลัก",
      "ล้ม",
    ],
  },
];

const TIME_NOW = [
  "ต๊ะเดี๋ยวนี้",
  "สดๆ ร้อนๆ",
  "เมื่อครู่",
  "เดี๋ยวนี้",
  "เดี่ยวนี้",
  "เมื่อกี้",
  "พึ่งจะ",
  "ตอนนี้",
  "กำลัง",
  "ต้ากี้",
  "ตะกี้",
  "ตะกี๊",
  "เพิ่ง",
  "พึ่ง",
];

const TIME_PAST = [
  "ตั้งแต่เมื่อวาน",
  "หลายวันแล้ว",
  "สัปดาห์ก่อน",
  "อาทิตย์ก่อน",
  "ตั้งแต่เช้า",
  "เดือนก่อน",
  "เมื่อก่อน",
  "แต่ก่อน",
  "เมื่อวาน",
  "นานแล้ว",
  "วานนี้",
  "ปีก่อน",
];

// "บ่" ต้องไม่ใช่ส่วนหนึ่งของ "บ่อย" — "ล้มบ่อย" ไม่ใช่การปฏิเสธ
const NEGATION = /(ไม่ได้|ไม่มี|ยังไม่|ไม่|บ่ได้|บ่ะ|บ่(?!อ))/;
const NEGATION_WINDOW = 10;

/**
 * ตัดช่องว่างและอักขระที่ไม่ใช่ตัวอักษร แล้วยุบอักขระซ้ำติดกันเหลือตัวเดียว
 * ภาษาไทยไม่มีช่องว่างระหว่างคำอยู่แล้ว การตัดทิ้งทำให้ match ได้ตรงกว่า
 */
export function normalize(text: string): string {
  return text
    .replace(/[^฀-๿a-zA-Z0-9]/g, "")
    .replace(/(.)\1+/g, "$1")
    .toLowerCase();
}

type NormalizedEntry = { raw: string; norm: string };

function prepare(words: string[]): NormalizedEntry[] {
  return words
    .map((raw) => ({ raw, norm: normalize(raw) }))
    .filter((e) => e.norm.length > 0)
    // ยาวก่อน เพื่อให้ได้คำที่เจาะจงที่สุด ("ปวดหัวรุนแรง" ก่อน "ปวดหัว")
    .sort((a, b) => b.norm.length - a.norm.length);
}

const PREPARED_KEYWORDS = KEYWORDS.map((group) => ({
  category: group.category,
  words: prepare(group.words),
}));
const PREPARED_NOW = prepare(TIME_NOW);
const PREPARED_PAST = prepare(TIME_PAST);

function isNegated(text: string, matchIndex: number): boolean {
  const start = Math.max(0, matchIndex - NEGATION_WINDOW);
  return NEGATION.test(text.slice(start, matchIndex));
}

function findTimeWord(text: string, entries: NormalizedEntry[]): string | null {
  for (const entry of entries) {
    if (text.includes(entry.norm)) return entry.raw;
  }
  return null;
}

const NO_SIGNAL: EmergencySignal = {
  level: "none",
  category: null,
  matched: [],
  hotline: null,
};

/**
 * ตรวจข้อความของลูกค้าหาสัญญาณฉุกเฉิน
 *
 * critical = คำวิกฤต + คำบอกเวลาปัจจุบัน ("ล้มตะกี้")
 * warning  = คำวิกฤตอย่างเดียว หรือคำวิกฤต + คำบอกเวลาในอดีต ("เมื่อปีก่อนลุงล้ม")
 * none     = ไม่เจอคำวิกฤต หรือเจอแต่ถูกปฏิเสธ ("บ่ได้ล้มเน้อ")
 */
export function detectEmergency(text: string): EmergencySignal {
  const norm = normalize(text);
  if (norm.length === 0) return NO_SIGNAL;

  let category: EmergencyCategory | null = null;
  const matched: string[] = [];

  for (const group of PREPARED_KEYWORDS) {
    for (const entry of group.words) {
      const index = norm.indexOf(entry.norm);
      if (index === -1) continue;
      if (isNegated(norm, index)) continue;
      // ข้ามคำที่เป็นส่วนย่อยของคำที่จับได้แล้ว ("ปวดหัว" ใน "ปวดหัวรุนแรง")
      if (matched.some((m) => normalize(m).includes(entry.norm))) continue;
      matched.push(entry.raw);
      category ??= group.category;
    }
  }

  if (matched.length === 0) return NO_SIGNAL;

  // อดีตชนะปัจจุบัน — ถ้าลูกค้าบอกว่านานแล้ว ไม่ควรยิง 1669
  const pastWord = findTimeWord(norm, PREPARED_PAST);
  if (pastWord) {
    return { level: "warning", category, matched: [...matched, pastWord], hotline: null };
  }

  const nowWord = findTimeWord(norm, PREPARED_NOW);
  if (nowWord) {
    return {
      level: "critical",
      category,
      matched: [...matched, nowWord],
      hotline: "1669",
    };
  }

  return { level: "warning", category, matched, hotline: null };
}

/**
 * คำตอบสำรองเมื่อ LLM ตอบไม่ได้ (โควตาหมด / ล่ม / timeout)
 * ชั้นคัดกรองทำงานด้วยโค้ดล้วน จึงยังบอกเรื่อง 1669 ได้แม้ไม่มี LLM
 */
export function safetyFallbackReply(signal: EmergencySignal): string {
  if (signal.level === "critical") {
    return [
      "อันนี้อันตรายเน้อเจ้า โทร 1669 ตอนนี้เลย",
      "ระหว่างรอ อย่าเพิ่งขยับตัวผู้ป่วยแรงๆ อยู่กับเปิ้นไว้ก่อน",
      "(ตอนนี้ระบบผู้ช่วยขัดข้องชั่วคราว แต่เรื่องนี้รอบ่ได้เน้อ)",
    ].join(" ");
  }
  if (signal.level === "warning") {
    return [
      "น้องเหนือเป็นห่วงเน้อเจ้า อาการแบบนี้ควรไปหาหมอ",
      "ถ้าอาการแย่ลงหรือเป็นขึ้นมาเฉียบพลัน โทร 1669 ได้เลย",
      "(ตอนนี้ระบบผู้ช่วยขัดข้องชั่วคราว ขออภัยเจ้า)",
    ].join(" ");
  }
  return "ขออภัยเจ้า ตอนนี้ระบบผู้ช่วยขัดข้องชั่วคราว ตอบบ่ได้ ลองถามใหม่อีกเตื้อเน้อเจ้า";
}

/** คำสั่งที่ฉีดเข้า system prompt — คืน null เมื่อไม่มีสัญญาณ */
export function emergencyDirective(signal: EmergencySignal): string | null {
  if (signal.level === "critical") {
    return [
      "สถานการณ์ฉุกเฉิน: ลูกค้ากำลังมีอาการอันตรายอยู่ตอนนี้",
      "ประโยคแรกต้องบอกให้โทร 1669 ทันที",
      "ห้ามวินิจฉัยโรค ห้ามแนะนำยา ห้ามบอกให้รอดูอาการ",
      "ตอบสั้น ชัด ใจเย็น แล้วบอกสิ่งที่ควรทำระหว่างรอความช่วยเหลือ",
    ].join(" ");
  }
  if (signal.level === "warning") {
    return [
      "ลูกค้าเล่าอาการที่น่ากังวล",
      "ถามอาการเพิ่ม 1-2 ข้อ แล้วแนะนำให้ไปพบหมอ",
      "ห้ามวินิจฉัยโรค ห้ามสั่งยา",
      "ถ้าอาการแย่ลงหรือเป็นขึ้นมาเฉียบพลัน ให้บอกโทร 1669",
    ].join(" ");
  }
  return null;
}
