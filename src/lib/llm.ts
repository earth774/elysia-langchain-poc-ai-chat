import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { env } from "./env";

// gemini-2.5-flash ถูกบล็อกสำหรับ API key ใหม่ ("no longer available to new users")
// ห้ามใช้รุ่น lite — tool calling ไม่เสถียร (บทเรียนจากโปรเจกต์ ai_voice)
export const MODEL = "gemini-3.6-flash";

export function createModel(temperature = 0.7) {
  return new ChatGoogleGenerativeAI({
    model: MODEL,
    apiKey: env.googleApiKey,
    temperature,
  });
}
