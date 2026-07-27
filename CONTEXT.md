# AI API North Bot

POC backend API (Elysia/Bun) สำหรับแชทบอทผู้ช่วยคลินิก ตอบเป็นคำเมือง ทั้งแบบข้อความและเสียงสังเคราะห์สำเนียงเหนือ พร้อม tool calling ดู/จองนัดหมายจากฐานข้อมูล ไม่มี frontend — ทดสอบผ่าน Swagger UI

## Language

**Backend**:
เซิร์ฟเวอร์ Elysia บน Bun — gateway เดียวไปยัง LLM Provider และ TTS Provider ทั้งหมด client ไม่เรียก AI provider ตรง
_Avoid_: API, server

**LLM Provider**:
Google AI Studio (Gemini API) เรียกผ่าน LangChain.js (`@langchain/google-genai`) รุ่น `gemini-3.6-flash` — ห้ามใช้รุ่น lite เพราะ tool calling ไม่เสถียร (บทเรียนจากโปรเจกต์ ai_voice). หมายเหตุ: `gemini-2.5-flash` ถูกบล็อกสำหรับ API key ใหม่
_Avoid_: OpenAI, OpenRouter

**TTS Provider**:
Botnoi Voice (`POST https://api-voice.botnoi.ai/openapi/v1/generate_audio_v2`) เรียกฝั่ง Backend เท่านั้น เสียงเหนือ = speaker id `87` Botnoi โฮสต์ไฟล์เสียงเองและคืน `audio_url` — Backend ไม่ดาวน์โหลดเก็บ ไฟล์เก่าอาจหมดอายุ (ยอมรับใน POC)
_Avoid_: client-side TTS

**Audio Proxy**:
Endpoint `GET /audio-proxy` — `audio_url` ดิบของ Botnoi เล่นในเบราว์เซอร์ไม่ได้ (S3 ส่ง `Content-Disposition: attachment` และไม่มี CORS) Backend fetch แล้ว re-serve ด้วย header ที่เล่นได้ ทุก response โหมด voice คืน path ของ proxy ไม่ใช่ URL ดิบ
_Avoid_: raw audio_url

**Response Mode**:
ตัวเลือกต่อ message (`"text"` หรือ `"voice"`) ที่ client ส่งมากับทุกคำถาม — ไม่ผูกกับ Room โหมด voice: LLM แต่งข้อความก่อนเสมอ แล้วค่อยส่งเข้า TTS Provider
_Avoid_: room mode

**Room**:
ห้องสนทนาของ User หนึ่งคน เก็บ name (AI ตั้งจากข้อความแรก), summary, created_at — User เห็นเฉพาะห้องของตัวเอง
_Avoid_: session, conversation

**Summary**:
สรุปสั้นของบทสนทนาในห้อง อัปเดตโดย LLM แบบ async หลังบอทตอบแต่ละครั้ง ใช้แสดงในหน้ารายการห้องเท่านั้น — ไม่ใช้บีบ context
_Avoid_: memory

**Stored Message**:
แถวในตาราง messages เก็บ jsonb รูปแบบ flat dict สไตล์ LangChain (`type: human | ai | tool`, `content`, `additional_kwargs`, `response_metadata`, `tool_calls`, `usage_metadata`) — เก็บครบทุก message รวม ai ที่มี tool_calls และผลลัพธ์ tool เพื่อ replay ได้เต็ม ฝั่ง GET จะ filter เฉพาะที่มี content ไว้แสดงผล โหมด voice เก็บ `audio_url` ไว้ใน `additional_kwargs`
_Avoid_: chat log

**Northern Thai Reply**:
บอทตอบเป็นคำเมือง (ภาษาเหนือ) เป็นค่าเริ่มต้น แต่ mirror ภาษาของลูกค้า — ลูกค้าถามภาษาไหนตอบภาษานั้น ความเพี้ยนของคำเมืองจาก LLM เป็นความเสี่ยงที่ยอมรับใน POC
_Avoid_: ภาษาเหนือ (ใช้เป็น synonym ได้ ไม่ใช่คนละ concept)

**Appointment**:
นัดหมายคลินิก mock ของ User (หัวข้อ, หมอ, เวลานัด, สถานที่, สถานะ) — เข้าถึงผ่าน tool calling เท่านั้น มี 2 tools: `get_my_appointments` (อ่าน) และ `book_appointment` (สร้าง) ไม่มียกเลิก/แก้ไข user_id มาจาก JWT เสมอ ไม่รับจาก LLM
_Avoid_: booking system

**Intent**:
หัวข้อของข้อความล่าสุดที่ลูกค้าส่งมา มี 4 ค่า — `appointment` (ถามเวลานัดหมอ), `medication` (ถามเรื่องการกินยา), `symptom` (บ่นอาการป่วย), `smalltalk` (คุยเล่นแก้เหงา) แยกโดย LLM รอบแรก temperature 0 แล้วใช้เลือกว่าจะ bind tool ตัวไหนและฉีดคำสั่งอะไรเข้า system prompt แยกไม่สำเร็จเมื่อไหร่ (timeout/parse ไม่ได้/API ล่ม) จะได้ `smalltalk` พร้อม bind tool ครบทุกตัวแทน
_Avoid_: category, topic (สงวนไว้ให้ Emergency Signal)

**Emergency Signal**:
ผลการคัดกรองความปลอดภัยจาก `detectEmergency()` — โค้ดล้วน ไม่เรียก LLM รันก่อนทุกอย่างเสมอ คืน `level` (`none`/`warning`/`critical`), `category` (`medical_emergency`/`home_accident`/`medication_error`), `matched` (คำที่จับได้) และ `hotline` `critical` = คำวิกฤต + คำบอกเวลาปัจจุบัน ("ล้มตะกี้") `warning` = คำวิกฤตอย่างเดียว หรือคู่กับคำบอกเวลาในอดีต ("เมื่อปีก่อนลุงล้ม") คำปฏิเสธนำหน้าจะตัดคำวิกฤตทิ้ง ("บ่ได้ล้มเน้อ") ระบบไม่แจ้งเตือนออกนอกตัวเอง — ส่งเป็น field `emergency` ให้ client ตัดสินใจต่อ
_Avoid_: alert, 1669 trigger (1669 คือเบอร์ ไม่ใช่ชื่อกลไก)

**Safety Fallback**:
คำตอบสำเร็จรูปที่ใช้เมื่อ LLM ตอบไม่ได้ (โควตาหมด/ล่ม/timeout) เลือกข้อความตาม `level` ของ Emergency Signal เพราะชั้นคัดกรองเป็นโค้ดล้วน จึงยังบอกให้โทร 1669 ได้แม้ไม่มี LLM — request คืน 200 พร้อม field `emergency` ครบเสมอ ไม่ใช่ 500
_Avoid_: error message

**Medication**:
ยาที่ลูกค้ากินอยู่ (ชื่อ, ขนาด, กินก่อน/หลังอาหาร, เวลากิน, วิธีกินเป็นกำเมือง, ข้อห้าม, ผลข้างเคียง) — เข้าถึงผ่าน tool `get_my_medications` เท่านั้น มีแต่ tool อ่าน ไม่มี tool เขียน user_id มาจาก JWT เสมอ บอทห้ามแต่งข้อมูลยา ห้ามปรับขนาด ห้ามแนะนำหยุดยา
_Avoid_: prescription (นี่คือรายการยาที่กินอยู่ ไม่ใช่ใบสั่งยา)

**Mock Login**:
`POST /auth/login` รับ username อย่างเดียว (ไม่มีรหัสผ่าน) คืน JWT (`@elysiajs/jwt`) — ทุก endpoint อื่นอ่าน user_id จาก token
_Avoid_: authentication (คำใหญ่เกินจริง — นี่คือ mock)
