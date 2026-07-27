# AI API North Bot

POC แชทบอทผู้ช่วยคลินิกสำหรับผู้สูงอายุ ตอบเป็นคำเมือง แบบ text หรือเสียงสังเคราะห์สำเนียงเหนือ (Botnoi Voice) แยกหัวข้อการสนทนา 4 ประเภท คัดกรองเคสฉุกเฉินด้วย rule ก่อนถึง LLM และดึงข้อมูลนัดหมาย/ยาจากฐานข้อมูลผ่าน tool calling

Stack: Elysia (Bun) · LangChain.js + Gemini 3.6 Flash · Prisma + Postgres · Botnoi Voice TTS

ศัพท์เฉพาะโปรเจกต์อยู่ใน [CONTEXT.md](./CONTEXT.md)

## เริ่มใช้งาน

```bash
# 1. ใส่ GOOGLE_API_KEY ใน .env (สร้างจาก https://aistudio.google.com/apikey)

# 2. Postgres (port 5433)
bun run db:up

# 3. ติดตั้ง + migrate + seed
bun install
bun run db:migrate
bun run db:seed

# 4. รัน
bun run dev
```

Swagger UI: http://localhost:3000/swagger

## ลองเล่น

```bash
# login (user จาก seed: somchai มีนัด 3 รายการ + ยา 4 ตัว / malee ไม่มีทั้งคู่)
TOKEN=$(curl -s -X POST localhost:3000/auth/login \
  -H 'content-type: application/json' \
  -d '{"username":"somchai"}' | jq -r .token)

# สร้างห้อง
ROOM=$(curl -s -X POST localhost:3000/rooms \
  -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{}' | jq -r .id)

# ถามแบบ text — บอทเรียก tool ดูนัดหมายเอง
curl -s -X POST localhost:3000/rooms/$ROOM/messages \
  -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"message":"มีนัดหมออะไรบ้าง","response_mode":"text"}' | jq .

# ถามเรื่องยา — บอทเรียก tool ดูรายการยาแล้วอธิบายวิธีกิน
curl -s -X POST localhost:3000/rooms/$ROOM/messages \
  -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"message":"ยาความดันกิ๋นข้าวก่อนได้ก่ะ","response_mode":"text"}' | jq .

# เคสฉุกเฉิน — ได้ emergency.level = critical และคำแนะนำให้โทร 1669
curl -s -X POST localhost:3000/rooms/$ROOM/messages \
  -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"message":"ลุงล้มในห้องน้ำเมื่อตะกี้","response_mode":"text"}' | jq .

# ถามแบบ voice — ได้ audio_url (path proxy) กลับมาด้วย
curl -s -X POST localhost:3000/rooms/$ROOM/messages \
  -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"message":"แนะนำอาหารเหนือสุขภาพหน่อย","response_mode":"voice"}' | jq .

# เปิดเสียงในเบราว์เซอร์: http://localhost:3000<audio_url ที่ได้>
```

## Endpoints

| Method | Path | หน้าที่ |
|---|---|---|
| POST | `/auth/login` | mock login ด้วย username ได้ JWT |
| POST | `/rooms` | สร้างห้อง (ไม่ตั้งชื่อ = AI ตั้งจากข้อความแรก) |
| GET | `/rooms` | ห้องของ user พร้อม summary |
| GET | `/rooms/:id/messages` | ข้อความในห้อง (กรองเฉพาะที่มีเนื้อหา) |
| POST | `/rooms/:id/messages` | คุยกับบอท `{message, response_mode: "text"\|"voice"}` |
| GET | `/audio-proxy?url=` | proxy เสียง Botnoi ให้เล่นในเบราว์เซอร์ได้ |

## หนึ่งเทิร์นทำงานยังไง

```
POST /rooms/:id/messages
   │
   ├─ 1. detectEmergency(text)      โค้ดล้วน ไม่เรียก LLM
   │       none | warning | critical
   ├─ 2. classifyIntent(text)       LLM รอบแรก temperature 0
   │       appointment | medication | symptom | smalltalk
   ├─ 3. planTurn(intent)           เลือก tool + คำสั่งที่ฉีดเข้า prompt
   │
   └─ 4. LLM ตอบ + tool loop → TTS (โหมด voice) → บันทึกลง DB
```

ชั้นคัดกรองอยู่หน้าสุดเสมอ — LLM ล่มหรือโควตาหมด request ยังคืน 200 พร้อมข้อความสำรองที่บอกให้โทร 1669 และ field `emergency` ครบ

### เกณฑ์ฉุกเฉิน

| ข้อความ | level | เหตุผล |
|---|---|---|
| "ลุงล้มในห้องน้ำเมื่อตะกี้" | `critical` | คำวิกฤต + คำบอกเวลาปัจจุบัน |
| "แน่นหน้าอกตอนนี้" | `critical` | เหมือนกัน |
| "ปวดหัวมาตั้งแต่เช้า" | `warning` | คำวิกฤต + คำบอกเวลาในอดีต |
| "ใจสั่น" | `warning` | คำวิกฤตอย่างเดียว |
| "บ่ได้ล้มเน้อ" | `none` | มีคำปฏิเสธนำหน้า |

### Response

```json
{
  "content": "อันนี้อันตรายเน้อเจ้า โทร 1669 ตอนนี้เลย ...",
  "audio_url": null,
  "intent": "symptom",
  "emergency": {
    "level": "critical",
    "category": "home_accident",
    "matched": ["ล้ม", "ตะกี้"],
    "hotline": "1669"
  }
}
```

`emergency` เป็น `null` เมื่อไม่พบสัญญาณ ระบบไม่แจ้งเตือนออกนอกตัวเอง — client เป็นผู้ตัดสินใจว่าจะทำอะไรต่อ

## Tool calling

tools ผูกกับ user จาก JWT เสมอ และ bind ตาม intent ไม่ใช่ bind ทุกตัวทุกครั้ง:

| intent | tools |
|---|---|
| `appointment` | `get_my_appointments`, `book_appointment` |
| `medication` | `get_my_medications` |
| `symptom`, `smalltalk` | ไม่มี |

- `get_my_appointments` — ดูนัดหมาย (นัดที่จะถึง หรือรวมอดีต)
- `book_appointment` — จองนัดใหม่ (ต้องมี หัวข้อ หมอ วันเวลา ครบ)
- `get_my_medications` — ดูรายการยา วิธีกิน เวลากิน ข้อห้าม ผลข้างเคียง (อ่านอย่างเดียว)

ทุก message รวมทั้ง tool call/result เก็บลง `messages.message` (jsonb, format LangChain flat dict) — ดู trace ได้ด้วย `bun run db:studio`

## เทส

```bash
bun test                      # เทสชั้นคัดกรอง + routing (ไม่เรียก LLM ไม่กินโควตา)
RUN_LLM_TESTS=1 bun test      # เพิ่มเทสแยก intent ที่เรียก Gemini จริง (7 request)
```

Gemini free tier จำกัด 20 request ต่อวันต่อโมเดล — เทสที่เรียก LLM จริงจึงปิดไว้เป็นค่าเริ่มต้น
