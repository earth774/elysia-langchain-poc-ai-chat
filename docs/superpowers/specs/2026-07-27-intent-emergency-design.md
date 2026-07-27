# Intent Router + Emergency Detection — Design

วันที่: 2026-07-27
สถานะ: อนุมัติแล้ว

## ปัญหา

บอทตอนนี้รับข้อความแล้วโยนเข้า LLM ตรงๆ พร้อม tool นัดหมาย 2 ตัว ไม่มีการแยกแยะว่าลูกค้าถามเรื่องอะไร และไม่มีชั้นคัดกรองความปลอดภัย ผู้ใช้เป้าหมายคือผู้สูงอายุ — ข้อความอย่าง "ล้มตะกี้" ต้องได้คำแนะนำให้โทร 1669 ทันที ไม่ใช่ปล่อยให้ LLM ตัดสินใจเอง

## ขอบเขต

เพิ่ม 3 ชั้นหน้า LLM ตัวตอบ:

1. **Emergency rule** — โค้ดล้วน ตรวจคำวิกฤต ไม่พึ่ง LLM
2. **Intent classify** — LLM แยกหัวข้อเป็น 4 ประเภท
3. **Prompt/tool routing** — เลือกเครื่องมือและคำสั่งตาม intent

พร้อมข้อมูลยาของผู้ป่วยในฐานข้อมูล และ tool อ่านข้อมูลยา

**นอกขอบเขต**: แจ้งเตือนลูกหลาน, ส่ง SMS/LINE, ตาราง alert ในฐานข้อมูล, tool เขียนข้อมูลยา, ยกเลิก/แก้ไขนัด

## Flow

```
POST /rooms/:id/messages  { message, response_mode }
        │
        ▼
  Layer 1: detectEmergency(text)        โค้ดล้วน ไม่เรียก LLM
        │   → { level: none|warning|critical, category, matched }
        ▼
  Layer 2: classifyIntent(text, history)   LLM #1 structured output
        │   → appointment | medication | symptom | smalltalk
        ▼
  Layer 3: buildTurnPlan(intent, signal)
        │   → { tools, directives }
        ▼
  LLM #2 ตอบ + tool loop (เดิม) → TTS → บันทึก
        ▼
  { content, audio_url, intent, emergency }
```

Layer 1 อยู่หน้าสุดเสมอ ต่อให้ LLM ล่มหรือ timeout ก็ยัง flag เคสฉุกเฉินได้

## Layer 1 — Emergency rule

ไฟล์: `src/services/emergency.ts` โมดูลบริสุทธิ์ ไม่แตะฐานข้อมูล ไม่แตะเครือข่าย

หน้าตา: `detectEmergency(text: string): EmergencySignal`

```ts
type EmergencyLevel = "none" | "warning" | "critical";
type EmergencyCategory = "medical_emergency" | "home_accident" | "medication_error";

type EmergencySignal = {
  level: EmergencyLevel;
  category: EmergencyCategory | null;
  matched: string[];      // คำที่จับได้ ใช้ตรวจสอบย้อนหลัง
  hotline: "1669" | null;
};
```

### พจนานุกรม 3 กลุ่ม

| กลุ่ม | category | คำ |
|---|---|---|
| อาการฉุกเฉินจากยา / โรคประจำตัวกำเริบ | `medical_emergency` | ใจสั่น, เหงื่อแตก, จะเป็นลม, หน้ามืด, ปวดหัวรุนแรง, ปวดหัวมาก, บ้านหมุน, แขนขาไม่มีแรง, ตัวชา, ปากเบี้ยว, พูดไม่ชัด, แน่นหน้าอก, เจ็บหน้าอก, หายใจไม่ออก, หายใจไม่ทัน, ผื่นขึ้นเต็มตัว, ปากบวม, ตาบวม, ตัวรุมๆ, เบลอ, พูดจาสับสน, ขาบวมข้างเดียว, เดินแล้วหอบ, ชัก, อาเจียนเป็นเลือด, ถ่ายเป็นเลือด |
| อุบัติเหตุในบ้าน | `home_accident` | ล้ม, หกล้ม, ลื่นล้ม, ตกเตียง, ตกบันได, ตกเก้าอี้, กระดูกหัก, หัวแตก, เลือดไหลไม่หยุด, อาหารติดคอ, ยาติดคอ, สำลัก, ไฟลวก, น้ำร้อนลวก |
| ความผิดพลาดเรื่องยา | `medication_error` | กินยาซ้ำ, กินยาเกิน, กินยาผิดเวลา, กินยาสองรอบ, กินยาผิดตัว, กินยาเกินขนาด, ลืมกินยาหลายวัน |

รวมคำเมืองที่ใช้บ่อยด้วย เช่น เจ็บหัว (= ปวดหัว), เป๋อ (= เบลอ)

### คำบอกเวลา

- `NOW` — ตะกี้, ต้ากี้, ตะกี๊, เมื่อกี้, เมื่อครู่, ตอนนี้, เดี๋ยวนี้, เดี่ยวนี้, ต๊ะเดี๋ยวนี้, สดๆ ร้อนๆ, พึ่ง, เพิ่ง, พึ่งจะ, กำลัง
- `PAST` — เมื่อวาน, วานนี้, อาทิตย์ก่อน, สัปดาห์ก่อน, เดือนก่อน, ปีก่อน, นานแล้ว, ตั้งแต่เช้า, ตั้งแต่เมื่อวาน, หลายวันแล้ว, เมื่อก่อน, แต่ก่อน

### ตรรกะ

1. ไม่เจอคำวิกฤต → `none`
2. เจอคำวิกฤต + คำ `NOW` → `critical`
3. เจอคำวิกฤต + คำ `PAST` → `warning` (บังคับลดระดับ กันเคส "ปีก่อนลุงล้ม")
4. เจอคำวิกฤตอย่างเดียว → `warning`
5. **Negation guard** — ถ้ามี บ่, บ่ะ, ไม่, ไม่ได้, บ่ได้, ยังไม่, ไม่มี นำหน้าคำวิกฤตภายใน 10 อักขระ ให้ตัดคำนั้นทิ้ง ("บ่ได้ล้มเน้อ" → `none`)

`PAST` ชนะ `NOW` เมื่อเจอทั้งคู่ — ปลอดภัยฝั่งลดเสียงรบกวน และประโยคจริงมักไม่มีทั้งสองพร้อมกัน

เมื่อจับได้หลาย category ให้ใช้ตัวที่จับได้ก่อนตามลำดับ `medication_error` → `medical_emergency` → `home_accident` (ความผิดพลาดเรื่องยาเป็นสิ่งที่บอทช่วยได้ตรงที่สุด)

### Normalize ก่อน match

- ตัดช่องว่างทั้งหมด (ภาษาไทยไม่มีช่องว่างระหว่างคำ)
- ยุบอักขระซ้ำติดกันเกิน 2 ตัวเหลือ 1 (`ลล้มมม` → `ล้ม`)
- ตัด emoji และเครื่องหมายวรรคตอน

พจนานุกรมถูก normalize ด้วยฟังก์ชันเดียวกันตอนสร้างโมดูล

### Directive ที่ฉีดเข้า prompt

- `critical` → "นี่คือเคสฉุกเฉิน บอกลูกค้าให้โทร 1669 ทันทีเป็นประโยคแรก ห้ามวินิจฉัยโรค ห้ามแนะนำยา ตอบสั้น ชัด ใจเย็น"
- `warning` → "อาการนี้น่ากังวล ถามอาการเพิ่ม 1-2 ข้อ แนะนำให้ไปพบหมอ ห้ามวินิจฉัย ห้ามสั่งยา ถ้าอาการแย่ลงให้บอกโทร 1669"
- `none` → ไม่ฉีด

## Safety fallback เมื่อ LLM ตอบไม่ได้

เพิ่มระหว่างลงมือทำ หลังเจอ 429 quota exceeded ของ Gemini free tier ตอนทดสอบ

ถ้าไม่มีชั้นนี้ LLM ล่มเมื่อไหร่ request จะ 500 และสัญญาณฉุกเฉินหายไปทั้งหมด ขัดกับเหตุผลที่วางชั้นคัดกรองไว้หน้าสุดตั้งแต่แรก

`safetyFallbackReply(signal)` คืนข้อความสำเร็จรูปตาม `level`:

- `critical` → บอกให้โทร 1669 ทันที พร้อมสิ่งที่ควรทำระหว่างรอ
- `warning` → แนะนำให้ไปพบหมอ ถ้าแย่ลงให้โทร 1669
- `none` → บอกว่าระบบขัดข้องชั่วคราว ไม่พูดถึงอาการหรือ 1669

`runChat` ครอบการเรียก LLM ตัวตอบด้วย try/catch เมื่อพังจะทิ้ง message ที่ค้างจากรอบที่ล้มเหลว เก็บแค่คำถามลูกค้ากับคำตอบสำรอง แล้วคืน 200 พร้อม field `emergency` ครบตามปกติ

## Layer 2 — Intent classify

ไฟล์: `src/services/intent.ts`

`classifyIntent(text, recentHistory): Promise<Intent>` — LLM #1 `temperature: 0` structured output ผ่าน zod ส่งข้อความล่าสุด + 2 เทิร์นก่อนหน้า (ประหยัด token และกันบริบทเก่าเบี่ยงผล)

Fallback: parse ไม่ได้ / timeout / error → `smalltalk` พร้อม bind tool ครบทุกตัว (เสียหายน้อยสุด — LLM ยังเรียก tool เองได้)

| intent | ความหมาย | ตัวอย่าง |
|---|---|---|
| `appointment` | ถามหรือจัดการนัดหมอ | "พรุ่งนี้ไปหาหมอกี่โมง?" |
| `medication` | ถามเรื่องการกินยา | "กิ๋นข้าวก่อนได้ก่ะ?" |
| `symptom` | บ่นอาการป่วย | "ปวดหัวมาตั้งแต่เช้า" |
| `smalltalk` | คุยเล่นแก้เหงา | "วันนี้อากาศดีเนอะ" |

## Layer 3 — Turn plan

`buildTurnPlan(intent, signal)` คืน tool ที่จะ bind และ directive ที่จะฉีด

| intent | tools | directive |
|---|---|---|
| `appointment` | `get_my_appointments`, `book_appointment` | ใช้ tool ทุกครั้ง อย่าเดาวันเวลา |
| `medication` | `get_my_medications` | ตอบเฉพาะจากข้อมูลที่ tool คืนมา ห้ามแต่ง ห้ามปรับขนาดยา ห้ามแนะนำหยุดยา ถ้าไม่มีในรายการให้บอกว่าไม่รู้ ให้ถามหมอหรือเภสัชกร |
| `symptom` | — | ห้ามวินิจฉัย ห้ามสั่งยา รับฟัง เห็นใจ ถามอาการเพิ่ม แนะนำพบหมอ |
| `smalltalk` | — | คุยเป็นเพื่อน อบอุ่น สั้น ถามกลับให้บทสนทนาไหลต่อ |

Safety directive จาก Layer 1 ฉีดทับทุก intent ไม่ใช่แค่ `symptom` — เคส "กินยาเกินไปตะกี้" ถูกจัดเป็น `medication` แต่ต้องได้ `critical`

## Data model

```prisma
model Medication {
  id          String   @id @default(uuid())
  userId      String   @map("user_id")
  name        String
  dosage      String
  timing      String   // before_meal | after_meal | with_meal | bedtime | empty_stomach
  timesPerDay Int      @map("times_per_day")
  timeSlots   String[] @map("time_slots")
  instruction String
  warnings    String[]
  sideEffects String[] @map("side_effects")
  active      Boolean  @default(true)
  createdAt   DateTime @default(now()) @map("created_at")
  user        User     @relation(fields: [userId], references: [id])

  @@index([userId, active])
  @@map("medications")
}
```

`timing` เป็น string ไม่ใช่ enum — POC เพิ่มค่าใหม่ได้โดยไม่ต้อง migrate

Seed: ยา 4 ตัวให้ user `somchai` ครอบคลุมทุกค่า `timing`

## Tool ใหม่

`get_my_medications({ name_filter?: string })` — ผูก `userId` จาก JWT เหมือน tool นัดหมาย LLM เลือก user ไม่ได้ คืนเฉพาะยา `active` พร้อม `warnings` และ `sideEffects`

ไม่มี tool เขียน (บันทึกว่ากินยาแล้ว / เพิ่มยา) — นอกขอบเขต POC

## API

`POST /rooms/:roomId/messages` เพิ่ม 2 field ใน response:

```json
{
  "content": "โอ๊ย ลุงล้มเมื่อตะกี้กา? อันนี้อันตรายเด้อ โทร 1669 ต๊ะเดี๋ยวนี้เลยเนอะ",
  "audio_url": "/audio-proxy?url=...",
  "intent": "symptom",
  "emergency": {
    "level": "critical",
    "category": "home_accident",
    "matched": ["ล้ม", "ตะกี้"],
    "hotline": "1669"
  }
}
```

`emergency` เป็น `null` เมื่อ level เป็น `none`

`intent` และ `emergency` เก็บลง `additional_kwargs` ของ ai message ด้วย เพื่อให้ดูย้อนหลังได้ — `GET /rooms/:roomId/messages` คืนกลับมาในแต่ละข้อความ

## เทส

`bun:test` — `src/services/emergency.test.ts` เป็นหลัก โมดูลบริสุทธิ์ ไม่ต้อง mock

- critical: "ล้มต้ากี้", "แน่นหน้าอกตอนนี้", "กินยาซ้ำเมื่อกี้", "ใจสั่นเดี๋ยวนี้"
- warning: "ปวดหัวมาตั้งแต่เช้า", "เมื่อปีก่อนลุงล้ม", "ใจสั่น", "กินยาเกิน"
- none: "บ่ได้ล้มเน้อ", "พรุ่งนี้ไปหาหมอกี่โมง", "กินข้าวก่อนได้ก่ะ", "ไม่มีอาการอะไร"
- normalize: "ลล้มมม ต้ากี้" → critical

`src/services/intent.test.ts` — เทส `planTurn` (โค้ดล้วน) รันเสมอ ส่วนเทสที่เรียก LLM จริงต้องตั้ง `RUN_LLM_TESTS=1` เพราะ Gemini free tier จำกัด 20 request ต่อวันต่อโมเดล ถ้าเปิดไว้ตลอด `bun test` สองรอบก็หมดโควตาทั้งวัน

## ไฟล์ที่แตะ

| ไฟล์ | ทำอะไร |
|---|---|
| `src/lib/llm.ts` | ใหม่ — ที่เดียวที่สร้าง `ChatGoogleGenerativeAI` (เดิมซ้ำอยู่ใน `chat.ts`) |
| `src/services/emergency.ts` | ใหม่ — rule engine + directive + safety fallback |
| `src/services/emergency.test.ts` | ใหม่ |
| `src/services/intent.ts` | ใหม่ — classify + turn plan |
| `src/services/intent.test.ts` | ใหม่ |
| `src/services/room-metadata.ts` | ใหม่ — ย้าย `updateRoomMetadata` ออกจาก `chat.ts` |
| `src/services/tools.ts` | เพิ่ม `buildMedicationTools` |
| `src/services/chat.ts` | ต่อ 3 layer คืน intent/emergency |
| `src/app.ts` | ขยาย response |
| `prisma/schema.prisma` | เพิ่ม `Medication` |
| `prisma/seed.ts` | seed ยา |
| `CONTEXT.md` | เพิ่มศัพท์ Intent, Emergency Signal, Medication |
| `README.md` | อธิบาย flow ใหม่ |

`chat.ts` ตอนนี้ 187 บรรทัด เพิ่ม 3 layer แล้วจะแน่นเกิน — ย้าย `updateRoomMetadata` ออกไปไฟล์แยก ให้ `chat.ts` เหลือหน้าที่เดียวคือรันหนึ่งเทิร์นของบทสนทนา

## สิ่งที่ยอมรับใน POC

- คำนอกพจนานุกรมจับไม่ได้ (เช่น สะกดผิดมาก หรือคำเมืองที่ไม่ได้ใส่)
- LLM #1 เพิ่ม latency ประมาณ 1 รอบเรียก
- ไม่มีการแจ้งเตือนออกนอกระบบ — client เป็นผู้รับผิดชอบ field `emergency`
