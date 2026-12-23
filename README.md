# AI API North Bot

Proof-of-concept clinic assistant chatbot for older adults. It replies in Northern Thai, คำเมือง or Kam Mueang, as text or as synthesized Northern Thai speech via Botnoi Voice. Each turn is classified into one of four topics, screened for emergencies with rules before the LLM runs, and can look up or book appointments and read medication records through tool calling.

This repo is a backend API. Try it in Swagger UI.

Stack: Elysia on Bun, LangChain.js with Gemini 3.6 Flash, Prisma with Postgres, Botnoi Voice TTS.

Project terms are defined in [CONTEXT.md](./CONTEXT.md). The intent router and emergency screening design is in [docs/superpowers/specs/2026-07-27-intent-emergency-design.md](./docs/superpowers/specs/2026-07-27-intent-emergency-design.md).

## Who it is for

The intended users are older clinic patients who speak Northern Thai. The bot is written as น้องเหนือ, a helper for a mock Chiang Mai clinic, คลินิกเวชกรรมเชียงใหม่. Replies stay short and warm. The bot leaves diagnosis, prescriptions, dose changes, and advice to stop a medicine to clinicians.

The bot answers in Kam Mueang by default. If the patient writes in another language such as Central Thai or English, it answers in that language.

## What it does

- **Chat in rooms.** A signed-in user creates rooms, sends messages, and reads history. If a room has no name, the model names it from the first message and later writes a short summary for the room list.
- **Four intents.** A first LLM pass at temperature 0 labels the latest message as `appointment`, `medication`, `symptom`, or `smalltalk`. That label chooses which tools to bind and which instructions to add to the prompt.
- **Emergency screening in code.** `detectEmergency()` runs before any LLM call. It looks for critical phrases in Central Thai and Kam Mueang, time words, and negation. Levels are `none`, `warning`, and `critical`. A critical hit includes hotline `1669`.
- **Safety fallback.** If the reply model fails because of quota, an outage, or a timeout, the request still returns HTTP 200 with a canned Northern Thai reply chosen from the emergency level. Critical cases still tell the user to call 1669.
- **Appointments and medications from the database.** Tools are bound to the user id from the JWT. Appointment tools can list and book. The medication tool is read-only.
- **Text or voice.** Each message sets `response_mode` to `"text"` or `"voice"`. Voice mode writes the reply first, then sends it to Botnoi Voice with speaker id `87`. The API returns an `/audio-proxy` path so the clip can play in a browser.

Alerts stay inside the API response. The client decides what to do with the `emergency` field.

## Run it

You need [Bun](https://bun.sh), Docker, a Google AI Studio API key, and a Botnoi Voice API key. The server refuses to start if `GOOGLE_API_KEY`, `BOTNOI_API_KEY`, or `JWT_SECRET` is missing.

```bash
# 1. Copy env and fill in keys
cp .env.example .env
# GOOGLE_API_KEY from https://aistudio.google.com/apikey
# BOTNOI_API_KEY from Botnoi Voice
# JWT_SECRET can stay as a local placeholder for this POC

# 2. Postgres on port 5433
bun run db:up

# 3. Install, migrate, seed
bun install
bun run db:migrate
bun run db:seed

# 4. Start the API
bun run dev
```

Swagger UI: http://localhost:3000/swagger

Seed users:

| Username | Display name | Seed data |
|---|---|---|
| `somchai` | สมชาย ใจดี | 3 appointments, 4 medications |
| `malee` | มาลี สุขใจ | no appointments, no medications |

Login is a mock: `POST /auth/login` takes a username only and returns a JWT. Every other authenticated route reads `user_id` from that token.

## Try it

```bash
# login (somchai has 3 appointments and 4 medications; malee has neither)
TOKEN=$(curl -s -X POST localhost:3000/auth/login \
  -H 'content-type: application/json' \
  -d '{"username":"somchai"}' | jq -r .token)

# create a room
ROOM=$(curl -s -X POST localhost:3000/rooms \
  -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{}' | jq -r .id)

# text: the bot calls the appointments tool
curl -s -X POST localhost:3000/rooms/$ROOM/messages \
  -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"message":"มีนัดหมออะไรบ้าง","response_mode":"text"}' | jq .

# medication: the bot reads the list, then explains how to take the drug
curl -s -X POST localhost:3000/rooms/$ROOM/messages \
  -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"message":"ยาความดันกิ๋นข้าวก่อนได้ก่ะ","response_mode":"text"}' | jq .

# emergency: emergency.level = critical, reply tells the user to call 1669
curl -s -X POST localhost:3000/rooms/$ROOM/messages \
  -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"message":"ลุงล้มในห้องน้ำเมื่อตะกี้","response_mode":"text"}' | jq .

# voice: response includes audio_url (a proxy path)
curl -s -X POST localhost:3000/rooms/$ROOM/messages \
  -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"message":"แนะนำอาหารเหนือสุขภาพหน่อย","response_mode":"voice"}' | jq .

# play in the browser: http://localhost:3000<audio_url from the response>
```

## Endpoints

| Method | Path | Role |
|---|---|---|
| POST | `/auth/login` | Mock login with username, returns a JWT |
| POST | `/rooms` | Create a room. Omit the name and the model names it from the first message |
| GET | `/rooms` | The signed-in user's rooms, with summaries |
| GET | `/rooms/:id/messages` | Messages in a room, limited to rows that have visible content |
| POST | `/rooms/:id/messages` | Talk to the bot: `{message, response_mode: "text"\|"voice"}` |
| GET | `/audio-proxy?url=` | Re-serve Botnoi audio so a browser can play it |

Botnoi hosts the MP3 and returns a raw `audio_url`. That URL is awkward in a browser because S3 sends `Content-Disposition: attachment` and no CORS headers. The backend fetches the file and serves it with playable headers. Voice responses return the proxy path. Old Botnoi files may expire. This POC accepts that.

## How one turn works

```
POST /rooms/:id/messages
   │
   ├─ 1. detectEmergency(text)      code only, no LLM
   │       none | warning | critical
   ├─ 2. classifyIntent(text)       first LLM call, temperature 0
   │       appointment | medication | symptom | smalltalk
   ├─ 3. planTurn(intent)           pick tools and prompt instructions
   │
   └─ 4. LLM reply + tool loop → TTS in voice mode → save to DB
```

Screening always runs first. If the LLM is down or out of quota, the request still returns 200 with a fallback message and a complete `emergency` field.

If intent classification fails on timeout, parse error, or API error, the turn falls back to `smalltalk` and binds every tool so the reply model can still look up data.

### Emergency rules

| Message | Level | Why |
|---|---|---|
| `"ลุงล้มในห้องน้ำเมื่อตะกี้"` | `critical` | critical phrase + present-time word |
| `"แน่นหน้าอกตอนนี้"` | `critical` | same |
| `"ปวดหัวมาตั้งแต่เช้า"` | `warning` | critical phrase + past-time word |
| `"ใจสั่น"` | `warning` | critical phrase only |
| `"บ่ได้ล้มเน้อ"` | `none` | negation in front of the critical phrase |

Categories are `medical_emergency`, `home_accident`, and `medication_error`. Past-time words win over present-time words, so `"เมื่อปีก่อนลุงล้ม"` stays `warning`.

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

`emergency` is `null` when screening finds no signal.

## Tool calling

Tools always use the user id from the JWT. They are bound by intent:

| Intent | Tools |
|---|---|
| `appointment` | `get_my_appointments`, `book_appointment` |
| `medication` | `get_my_medications` |
| `symptom`, `smalltalk` | none |

- `get_my_appointments` lists appointments. By default it returns upcoming visits. Pass `include_past` to include earlier ones.
- `book_appointment` books a new visit. It needs title, doctor, and datetime.
- `get_my_medications` reads current drugs, dose, timing, warnings, and side effects.

Every stored message, including tool calls and tool results, is a LangChain-style flat dict in `messages.message` as jsonb. Inspect traces with `bun run db:studio`.

## Tests

```bash
bun test                      # screening and routing tests, no LLM calls
RUN_LLM_TESTS=1 bun test      # also runs live Gemini intent tests, 7 requests
```

Gemini free tier allows 20 requests per day per model, so live LLM tests stay off by default.

## POC limits

- Phrases outside the emergency dictionary are missed, including heavy misspellings and Kam Mueang words that were never added.
- Kam Mueang quality from the LLM varies. This POC accepts that.
- Intent classification adds one extra model round trip.
- Appointments can be listed and booked. Cancel and edit are out of scope.
- Medications are read-only.
- Mock login takes a username and skips the password. Use it for local demos.
