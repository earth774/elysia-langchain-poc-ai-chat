import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

function daysFromNow(days: number, hour: number, minute = 0): Date {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, minute, 0, 0);
  return d;
}

async function main() {
  const somchai = await prisma.user.upsert({
    where: { username: "somchai" },
    update: {},
    create: { username: "somchai", displayName: "สมชาย ใจดี" },
  });

  await prisma.user.upsert({
    where: { username: "malee" },
    update: {},
    create: { username: "malee", displayName: "มาลี สุขใจ" },
  });

  const existing = await prisma.appointment.count({ where: { userId: somchai.id } });
  if (existing === 0) {
    await prisma.appointment.createMany({
      data: [
        {
          userId: somchai.id,
          title: "ตรวจสุขภาพประจำปี",
          doctor: "นพ.ประเสริฐ วงศ์คำ",
          location: "คลินิกเวชกรรมเชียงใหม่ ห้องตรวจ 2",
          appointmentAt: daysFromNow(3, 9, 30),
          status: "scheduled",
        },
        {
          userId: somchai.id,
          title: "ติดตามผลเลือด เบาหวาน",
          doctor: "พญ.กานดา อินทะวงศ์",
          location: "คลินิกเวชกรรมเชียงใหม่ ห้องแลบ",
          appointmentAt: daysFromNow(10, 14, 0),
          status: "scheduled",
        },
        {
          userId: somchai.id,
          title: "ทำฟัน ขูดหินปูน",
          doctor: "ทพ.อนุชา แก้วมา",
          location: "คลินิกทันตกรรม ชั้น 1",
          appointmentAt: daysFromNow(-7, 10, 0),
          status: "completed",
        },
      ],
    });
  }

  const medCount = await prisma.medication.count({ where: { userId: somchai.id } });
  if (medCount === 0) {
    await prisma.medication.createMany({
      data: [
        {
          userId: somchai.id,
          name: "ยาลดความดัน (Amlodipine 5 mg)",
          dosage: "1 เม็ด",
          timing: "after_meal",
          timesPerDay: 1,
          timeSlots: ["08:00"],
          instruction: "กิ๋นหลังอาหารเจ๊า 1 เม็ด กิ๋นตอนเดิมตี้ตุ๊กวัน อย่าลืมเน้อ",
          warnings: [
            "ห้ามหยุดยาเองแม้ความดันจะปกติแล้ว",
            "ห้ามกินคู่กับน้ำเกรพฟรุต",
            "ถ้าลืมกิน ให้กินทันทีที่นึกได้ แต่ถ้าใกล้มื้อถัดไปให้ข้ามไปเลย ห้ามกินซ้ำสองเม็ด",
          ],
          sideEffects: ["ข้อเท้าบวม", "หน้าแดง", "มึนหัวเวลาลุกเร็ว"],
        },
        {
          userId: somchai.id,
          name: "ยาเบาหวาน (Metformin 500 mg)",
          dosage: "1 เม็ด",
          timing: "with_meal",
          timesPerDay: 2,
          timeSlots: ["08:00", "18:00"],
          instruction: "กิ๋นพร้อมอาหารเจ๊ากับแลง มื้อละ 1 เม็ด กิ๋นพร้อมข้าวจะบ่ปวดต๊อง",
          warnings: [
            "ห้ามกินตอนท้องว่าง จะปวดท้อง",
            "ถ้ามีอาการใจสั่น เหงื่อแตก หน้ามืด อาจเป็นน้ำตาลต่ำ ให้กินน้ำหวานทันที",
          ],
          sideEffects: ["ท้องเสีย", "คลื่นไส้", "ปากขม"],
        },
        {
          userId: somchai.id,
          name: "ยาลดไขมัน (Simvastatin 20 mg)",
          dosage: "1 เม็ด",
          timing: "bedtime",
          timesPerDay: 1,
          timeSlots: ["21:00"],
          instruction: "กิ๋นก่อนนอน 1 เม็ด ตับสร้างไขมันตอนกลางคืน กิ๋นตอนนี้ได้ผลดีตี้สุด",
          warnings: [
            "ห้ามกินคู่กับน้ำเกรพฟรุต",
            "ถ้าปวดกล้ามเนื้อมากผิดปกติ ให้บอกหมอทันที",
          ],
          sideEffects: ["ปวดกล้ามเนื้อ", "ท้องอืด"],
        },
        {
          userId: somchai.id,
          name: "ยาเคลือบกระเพาะ (Omeprazole 20 mg)",
          dosage: "1 เม็ด",
          timing: "empty_stomach",
          timesPerDay: 1,
          timeSlots: ["07:30"],
          instruction: "กิ๋นตอนต๊องว่าง ก่อนอาหารเจ๊าอย่างน้อยครึ่งชั่วโมง",
          warnings: ["ห้ามบดหรือเคี้ยวเม็ดยา ต้องกลืนทั้งเม็ด"],
          sideEffects: ["ปวดหัว", "ท้องอืด"],
        },
      ],
    });
  }

  console.log(
    "Seed done: users somchai (นัด 3 รายการ, ยา 4 ตัว), malee (ไม่มีนัด ไม่มียา)",
  );
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
