import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { prisma } from "../lib/db";

const THAI_DATETIME = new Intl.DateTimeFormat("th-TH", {
  dateStyle: "full",
  timeStyle: "short",
  timeZone: "Asia/Bangkok",
});

function formatAppointment(a: {
  id: string;
  title: string;
  doctor: string;
  location: string;
  appointmentAt: Date;
  status: string;
}) {
  return {
    id: a.id,
    title: a.title,
    doctor: a.doctor,
    location: a.location,
    appointment_at: a.appointmentAt.toISOString(),
    appointment_at_thai: THAI_DATETIME.format(a.appointmentAt),
    status: a.status,
  };
}

// user_id ผูกจาก JWT เสมอ — LLM ไม่มีสิทธิ์เลือก user
export function buildAppointmentTools(userId: string) {
  const getMyAppointments = tool(
    async ({ include_past }) => {
      const appointments = await prisma.appointment.findMany({
        where: {
          userId,
          ...(include_past ? {} : { appointmentAt: { gte: new Date() } }),
        },
        orderBy: { appointmentAt: "asc" },
      });
      if (appointments.length === 0) {
        return JSON.stringify({ appointments: [], note: "ไม่มีนัดหมาย" });
      }
      return JSON.stringify({ appointments: appointments.map(formatAppointment) });
    },
    {
      name: "get_my_appointments",
      description:
        "ดูรายการนัดหมายคลินิกของลูกค้าคนนี้ ใช้เมื่อลูกค้าถามว่ามีนัดอะไร เมื่อไหร่ ที่ไหน กับหมอคนไหน",
      schema: z.object({
        include_past: z
          .boolean()
          .default(false)
          .describe("true ถ้าต้องการดูนัดที่ผ่านมาแล้วด้วย ปกติ false = เฉพาะนัดที่จะถึง"),
      }),
    },
  );

  const bookAppointment = tool(
    async ({ title, doctor, appointment_at, location }) => {
      const when = new Date(appointment_at);
      if (Number.isNaN(when.getTime())) {
        return JSON.stringify({ error: "รูปแบบวันเวลาไม่ถูกต้อง ต้องเป็น ISO 8601" });
      }
      if (when.getTime() < Date.now()) {
        return JSON.stringify({ error: "จองเวลาย้อนหลังไม่ได้" });
      }
      const created = await prisma.appointment.create({
        data: {
          userId,
          title,
          doctor,
          location: location ?? "คลินิกเวชกรรมเชียงใหม่",
          appointmentAt: when,
          status: "scheduled",
        },
      });
      return JSON.stringify({ booked: formatAppointment(created) });
    },
    {
      name: "book_appointment",
      description:
        "จองนัดหมายคลินิกใหม่ให้ลูกค้า ต้องได้ หัวข้อ หมอ และวันเวลา (ISO 8601, โซนเวลาไทย +07:00) ครบก่อนจึงเรียก ถ้าข้อมูลไม่ครบให้ถามลูกค้าก่อน",
      schema: z.object({
        title: z.string().describe("หัวข้อนัด เช่น ตรวจสุขภาพประจำปี"),
        doctor: z.string().describe("ชื่อหมอที่นัด"),
        appointment_at: z
          .string()
          .describe("วันเวลานัดแบบ ISO 8601 เช่น 2026-08-01T09:30:00+07:00"),
        location: z.string().optional().describe("สถานที่ ถ้าลูกค้าไม่ระบุให้เว้นไว้"),
      }),
    },
  );

  return [getMyAppointments, bookAppointment];
}

const TIMING_THAI: Record<string, string> = {
  before_meal: "ก่อนอาหาร",
  after_meal: "หลังอาหาร",
  with_meal: "พร้อมอาหาร",
  bedtime: "ก่อนนอน",
  empty_stomach: "ตอนท้องว่าง",
};

// user_id ผูกจาก JWT เสมอ — LLM ไม่มีสิทธิ์เลือก user
export function buildMedicationTools(userId: string) {
  const getMyMedications = tool(
    async ({ name_filter }) => {
      const medications = await prisma.medication.findMany({
        where: {
          userId,
          active: true,
          ...(name_filter
            ? { name: { contains: name_filter, mode: "insensitive" as const } }
            : {}),
        },
        orderBy: { createdAt: "asc" },
      });
      if (medications.length === 0) {
        return JSON.stringify({
          medications: [],
          note: name_filter
            ? `ไม่พบยาที่ชื่อใกล้เคียง "${name_filter}" ในรายการยาของลูกค้าคนนี้`
            : "ลูกค้าคนนี้ยังไม่มีข้อมูลยาในระบบ",
        });
      }
      return JSON.stringify({
        medications: medications.map((m) => ({
          id: m.id,
          name: m.name,
          dosage: m.dosage,
          timing: m.timing,
          timing_thai: TIMING_THAI[m.timing] ?? m.timing,
          times_per_day: m.timesPerDay,
          time_slots: m.timeSlots,
          instruction: m.instruction,
          warnings: m.warnings,
          side_effects: m.sideEffects,
        })),
      });
    },
    {
      name: "get_my_medications",
      description:
        "ดูรายการยาที่ลูกค้าคนนี้กินอยู่ พร้อมวิธีกิน เวลากิน ข้อห้าม และผลข้างเคียง ใช้ทุกครั้งที่ลูกค้าถามเรื่องยา เช่น กินก่อนหรือหลังอาหาร กินกี่โมง ลืมกินแล้วทำไง กินคู่กับอะไรได้บ้าง",
      schema: z.object({
        name_filter: z
          .string()
          .optional()
          .describe(
            "ชื่อยาบางส่วนที่ลูกค้าเอ่ยถึง เช่น 'ความดัน' ถ้าลูกค้าถามรวมๆ ไม่ระบุตัวยา ให้เว้นไว้เพื่อดูทุกตัว",
          ),
      }),
    },
  );

  return [getMyMedications];
}
