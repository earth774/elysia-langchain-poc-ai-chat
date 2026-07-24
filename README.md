# AI API North Bot

POC แชทบอทผู้ช่วยคลินิก ตอบเป็นคำเมือง แบบ text หรือเสียงสังเคราะห์สำเนียงเหนือ (Botnoi Voice) พร้อม tool calling ดู/จองนัดหมายจากฐานข้อมูล

Stack: Elysia (Bun) · LangChain.js + Gemini 2.5 Flash · Prisma + Postgres · Botnoi Voice TTS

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
# login (user จาก seed: somchai มีนัด 3 รายการ / malee ไม่มีนัด)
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

## Tool calling

บอทมี 2 tools ผูกกับ user จาก JWT เสมอ:

- `get_my_appointments` — ดูนัดหมาย (นัดที่จะถึง หรือรวมอดีต)
- `book_appointment` — จองนัดใหม่ (ต้องมี หัวข้อ หมอ วันเวลา ครบ)

ทุก message รวมทั้ง tool call/result เก็บลง `messages.message` (jsonb, format LangChain flat dict) — ดู trace ได้ด้วย `bun run db:studio`
