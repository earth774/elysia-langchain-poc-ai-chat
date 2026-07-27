import { Elysia, t } from "elysia";
import { swagger } from "@elysiajs/swagger";
import { jwt } from "@elysiajs/jwt";
import { prisma } from "./lib/db";
import { env } from "./lib/env";
import { DEFAULT_ROOM_NAME, runChat } from "./services/chat";
import { isAllowedAudioProxyUrl } from "./services/botnoi";
import type { StoredMessageDict } from "./lib/messages";

const jwtPlugin = jwt({ name: "jwt", secret: env.jwtSecret });

// อ่าน user จาก Authorization: Bearer <token> — ใช้ซ้ำทุก route ที่ต้อง login
const authGuard = new Elysia({ name: "auth-guard" })
  .use(jwtPlugin)
  .derive({ as: "scoped" }, async ({ headers, jwt, status }) => {
    const header = headers.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const payload = token ? await jwt.verify(token) : false;
    if (!payload || typeof payload.sub !== "string") {
      return status(401, { error: "unauthorized" });
    }
    const user = await prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user) return status(401, { error: "unauthorized" });
    return { user };
  });

export const app = new Elysia()
  .use(
    swagger({
      documentation: {
        info: {
          title: "AI API North Bot",
          version: "0.1.0",
          description:
            "POC แชทบอทคลินิก ตอบกำเมือง text/voice — login ด้วย username (somchai / malee) แล้วกด Authorize ใส่ token",
        },
        components: {
          securitySchemes: {
            bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
          },
        },
        security: [{ bearer: [] }],
      },
    }),
  )
  .use(jwtPlugin)

  .post(
    "/auth/login",
    async ({ body, jwt, status }) => {
      const user = await prisma.user.findUnique({
        where: { username: body.username },
      });
      if (!user) return status(404, { error: "ไม่พบ user นี้ (ลอง somchai หรือ malee)" });
      const token = await jwt.sign({ sub: user.id, username: user.username });
      return { token, user: { id: user.id, username: user.username, displayName: user.displayName } };
    },
    {
      body: t.Object({ username: t.String({ minLength: 1 }) }),
      detail: { tags: ["auth"], summary: "Mock login — username อย่างเดียว ได้ JWT กลับ" },
    },
  )

  .get(
    "/audio-proxy",
    async ({ query, status, set }) => {
      if (!isAllowedAudioProxyUrl(query.url)) {
        return status(400, { error: "invalid audio url" });
      }
      const upstream = await fetch(query.url);
      if (!upstream.ok || !upstream.body) {
        return status(502, { error: "failed to fetch audio" });
      }
      set.headers["content-type"] = "audio/mpeg";
      set.headers["content-disposition"] = "inline";
      set.headers["access-control-allow-origin"] = "*";
      return upstream.body;
    },
    {
      query: t.Object({ url: t.String() }),
      detail: { tags: ["audio"], summary: "Proxy ไฟล์เสียง Botnoi ให้เล่นในเบราว์เซอร์ได้" },
    },
  )

  .use(authGuard)

  .post(
    "/rooms",
    async ({ user, body }) => {
      const room = await prisma.room.create({
        data: { userId: user.id, name: body?.name ?? DEFAULT_ROOM_NAME },
      });
      return room;
    },
    {
      body: t.Optional(t.Object({ name: t.Optional(t.String()) })),
      detail: { tags: ["rooms"], summary: "สร้างห้องใหม่ (ไม่ส่งชื่อ = AI ตั้งให้จากข้อความแรก)" },
    },
  )

  .get(
    "/rooms",
    async ({ user }) =>
      prisma.room.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: "desc" },
        select: { id: true, name: true, summary: true, createdAt: true },
      }),
    { detail: { tags: ["rooms"], summary: "รายการห้องของ user พร้อม summary" } },
  )

  .get(
    "/rooms/:roomId/messages",
    async ({ user, params, status }) => {
      const room = await prisma.room.findFirst({
        where: { id: params.roomId, userId: user.id },
      });
      if (!room) return status(404, { error: "room not found" });

      const rows = await prisma.message.findMany({
        where: { roomId: room.id },
        orderBy: { createdAt: "asc" },
      });
      // โชว์เฉพาะ human/ai ที่มีเนื้อหา — ai ที่เป็น tool_calls ล้วนกับ tool result ถูกซ่อน
      const visible = rows.filter((r) => {
        const m = r.message as StoredMessageDict;
        return (m.type === "human" || m.type === "ai") && m.content.trim().length > 0;
      });
      return visible.map((r) => {
        const m = r.message as StoredMessageDict;
        const kwargs = m.additional_kwargs ?? {};
        return {
          id: r.id,
          type: m.type,
          content: m.content,
          audioUrl: (kwargs.audio_url as string | undefined) ?? null,
          intent: (kwargs.intent as string | undefined) ?? null,
          emergency: kwargs.emergency ?? null,
          createdAt: r.createdAt,
        };
      });
    },
    {
      params: t.Object({ roomId: t.String() }),
      detail: { tags: ["rooms"], summary: "ข้อความในห้อง (กรองเฉพาะที่มีเนื้อหา)" },
    },
  )

  .post(
    "/rooms/:roomId/messages",
    async ({ user, params, body, status }) => {
      const room = await prisma.room.findFirst({
        where: { id: params.roomId, userId: user.id },
      });
      if (!room) return status(404, { error: "room not found" });

      const result = await runChat({
        roomId: room.id,
        userId: user.id,
        userDisplayName: user.displayName,
        text: body.message,
        responseMode: body.response_mode,
      });
      return {
        content: result.content,
        audio_url: result.audioUrl,
        intent: result.intent,
        emergency: result.emergency,
      };
    },
    {
      params: t.Object({ roomId: t.String() }),
      body: t.Object({
        message: t.String({ minLength: 1 }),
        response_mode: t.Union([t.Literal("text"), t.Literal("voice")], {
          default: "text",
        }),
      }),
      detail: {
        tags: ["chat"],
        summary:
          "ส่งข้อความหาบอท — คืน intent (appointment | medication | symptom | smalltalk) และ emergency (null เมื่อไม่มีสัญญาณ)",
      },
    },
  );
