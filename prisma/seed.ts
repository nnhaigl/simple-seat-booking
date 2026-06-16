import { PrismaClient } from "@prisma/client";
import argon2 from "argon2";

const prisma = new PrismaClient();

async function main() {
  await prisma.outboxEvent.deleteMany();
  await prisma.webhookEvent.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.reservation.deleteMany();
  await prisma.session.deleteMany();
  await prisma.seat.deleteMany();
  await prisma.user.deleteMany();

  const passwordHash = await argon2.hash("password123", {
    type: argon2.argon2id,
  });

  await prisma.user.createMany({
    data: [
      { email: "alice@example.com", passwordHash },
      { email: "bob@example.com", passwordHash },
    ],
  });

  await prisma.seat.createMany({
    data: [
      { label: "A1" },
      { label: "A2" },
      { label: "A3" },
    ],
  });
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
