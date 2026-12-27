import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
try {
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password || password === 'CHANGE_THIS_TO_A_LONG_UNIQUE_PASSWORD' || password.length < 14) {
    throw new Error('Set ADMIN_EMAIL and a unique ADMIN_PASSWORD of at least 14 characters in environment before seeding.');
  }
  const passwordHash = await bcrypt.hash(password, 12);
  await prisma.user.upsert({
    where: { email: email.toLowerCase() },
    update: { passwordHash, role: 'admin' },
    create: { email: email.toLowerCase(), passwordHash, role: 'admin', balance: 0 }
  });
  console.log(`Admin account ready: ${email}`);
  console.log('No user balances were changed.');
} finally {
  await prisma.$disconnect();
}
