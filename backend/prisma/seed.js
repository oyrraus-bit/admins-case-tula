import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const cases = [
  {
    slug: 'ultimate-drop', name: 'Объединённый кейс', description: 'Единая коллекция эксклюзивных и праздничных наград', category: 'premium', icon: '💎',
    rewards: [
      ['Иммунитет (пред)','🛡️',19000,false],['Освобождение (24ч)','🔓',19000,false],['2.5 млн ИВ','💰',115444,false],['5 млн ИВ','💰',13000,false],['10 млн ИВ','💎',6000,false],['+5 баллов','⭐',300000,false],['1,000,000 ИВ','💵',250000,false],['X3 баллов (5дн)','⚡',26000,false],['250 BC','🪙',19000,false],['500 BC','🪙',19000,false],['Бомба — проигрыш','💣',62500,true],['Бомба — проигрыш','💣',62500,true],['Автомобиль (эксклюзивный)','🚘',13000,false],['Ferrari F50','🏎️',13000,false],['Ferrari F50','🏎️',13000,false],['Lamborghini Huracan Sterrato','🚙',13000,false],['Toyota GT86','🚗',13000,false],['Роспись (от руководства — на выбор)','📜',26000,false],['Стикерпак (VK, случайный)','💬',27000,false],['Бомба — проигрыш','💣',62500,true],['Бомба — проигрыш','💣',62500,true]
    ]
  },
  {
    slug: 'bomb99', name: '99% БОМБА', description: 'Экстремальный кейс: почти всегда бомба, но есть шанс сорвать +50 млн ИВ', category: 'season', icon: '💣',
    rewards: [['Бомба — проигрыш','💣',99,true],['+50 млн ИВ','💰',1,false]]
  }
];
const promos = { TULATOP:'ultimate-drop', BOMB99:'bomb99', BRTOP:'ultimate-drop', TULA2026:'ultimate-drop', MEGATULA:'ultimate-drop', TOPMEGA10:'ultimate-drop', ADMINMEGA:'ultimate-drop', TULA777:'ultimate-drop', WINTERTULA:'ultimate-drop', NEWYEAR10:'ultimate-drop', SNOWDROP:'ultimate-drop', TULAGIFT:'ultimate-drop', HOLIDAYTOP:'ultimate-drop' };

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
  for (const item of cases) {
    const savedCase = await prisma.case.upsert({
      where: { slug: item.slug },
      update: { name: item.name, description: item.description, category: item.category, icon: item.icon, active: true },
      create: { slug: item.slug, name: item.name, description: item.description, category: item.category, icon: item.icon }
    });
    await prisma.reward.deleteMany({ where: { caseId: savedCase.id } });
    await prisma.reward.createMany({ data: item.rewards.map(([name, icon, weight, isLoss]) => ({ caseId: savedCase.id, name, icon, weight, isLoss, active: true })) });
  }
  for (const [code, slug] of Object.entries(promos)) {
    const target = await prisma.case.findUniqueOrThrow({ where: { slug } });
    await prisma.promoCode.upsert({
      where: { code },
      update: { caseId: target.id, active: true, maxUses: 10000 },
      create: { code, caseId: target.id, active: true, maxUses: 10000 }
    });
  }
  console.log(`Admin account ready: ${email}`);
  console.log(`Seeded ${cases.length} cases and ${Object.keys(promos).length} promo codes.`);
  console.log('New user balances are 0. Existing user balances were not changed.');
} finally {
  await prisma.$disconnect();
}
