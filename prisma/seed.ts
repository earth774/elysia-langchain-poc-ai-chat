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

  console.log("Seed done: users somchai (มีนัด 3 รายการ), malee (ไม่มีนัด)");
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
