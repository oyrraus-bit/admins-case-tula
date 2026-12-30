import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const cases = [
  {
    slug: 'ultimate-drop', name: 'Объединённый кейс',
    description: 'Единая коллекция эксклюзивных и праздничных наград',
    category: 'premium', icon: '💎',
    rewards: [
      ['Освобождение (24ч)','🔓',19000,false],
      ['2.5 млн ИВ','💰',115444,false],['5 млн ИВ','💰',13000,false],
      ['10 млн ИВ','💎',6000,false],
      ['1,000,000 ИВ','💵',250000,false],
      ['250 BC','🪙',19000,false],['500 BC','🪙',19000,false],
      ['Бомба — проигрыш','💣',62500,true],['Бомба — проигрыш','💣',62500,true],
      ['Автомобиль (эксклюзивный)','🚘',13000,false],['Ferrari F50','🏎️',13000,false],
      ['Ferrari F50','🏎️',13000,false],['Lamborghini Huracan Sterrato','🚙',13000,false],
      ['Toyota GT86','🚗',13000,false],['Роспись (от руководства — на выбор)','📜',26000,false],
      ['Стикерпак (VK, случайный)','💬',27000,false],['Бомба — проигрыш','💣',62500,true],
      ['Бомба — проигрыш','💣',62500,true]
    ]
  },
  {
    slug: 'death-to-bots', name: 'СМЕРТЬ БОТАМ',
    description: 'Особый кейс за отдельную валюту BOT. Открытие стоит 250 BOT. Все призы выдаются вручную администрацией.',
    category: 'special', icon: '🤖', price: 250,
    rewards: [
      ['15 000 000 ИВ','💰',2,false],
      ['10 000 000 ИВ','💰',4,false],
      ['5 000 000 ИВ','💰',8,false],
      ['1 000 000 ИВ','💰',15,false],
      ['Освобождение от нормы на 24 часа','🕒',12,false],
      ['Случайная роспись от ЗГА / ГА','📜',20,false],
      ['Роспись от ЗКТС / КТС','✍️',20,false],
      ['Вездеход «Монстр»','🚙',11,false],
      ['Porsche Panamera S','🏎️',8,false]
    ]
  },
  {
    slug: 'king-report', name: 'КОРОЛЬ РЕПОРТА',
    description: 'Особый кейс за валюту REP. Награды выдаются вручную администрацией.',
    category: 'special', icon: '👑', price: 350,
    rewards: [
      ['10 000 000 ИВ','💰',2,false],['5 000 000 ИВ','💰',5,false],['2 000 000 ИВ','💰',20,false],
      ['Освобождение на 24 часа','🕒',28,false],['Стикерпак VK','💬',18,false],
      ['Пост с вашим упоминанием в VK TULA','📣',15,false],
      ['«Джокер» — обмен на любой приз из категории «Редкие»','🃏',2,false],
      ['Mercedes-Benz W211','🚘',5,false],['HONDA CB 750 Nighthawk','🏍️',5,false]
    ]
  },
  {
    slug: 'cheat-case', name: 'БАНАНОВЫЕ ОСТРОВА',
    description: 'Эксклюзивная коллекция за отдельную валюту CHEAT. Открытие стоит 150 CHEAT. Все награды выдаются вручную.',
    category: 'special', icon: '☣️', price: 150,
    rewards: [
      ['5 000 000 ИВ','💰',1,false],
      ['1 000 000 ИВ','💵',5,false],
      ['Чёрный шарф','🧣',1,false],
      ['Рюкзак «Щелкунчик»','🎒',1,false],
      ['Рюкзак «Новогодний олень»','🦌',1,false],
      ['Рюкзак «Олаф»','⛄',1,false],
      ['НГ Ушанка 2024','🧢',1,false],
      ['Маска «Лик смерти»','💀',1,false],
      ['Бархатные тяги','👖',1,false],
      ['Серебряная корона','👑',3,false],
      ['Корона короля','👑',4,false],
      ['НЗ C666HX 97','🚘',1,false],
      ['Емеля','🛷',1,false],
      ['Маска вампира','🧛',1,false]
    ]
  },
  {
    slug: 'bomb99', name: '99% БОМБА',
    description: 'Экстремальный кейс: почти всегда бомба, но есть шанс сорвать +50 млн ИВ',
    category: 'season', icon: '💣',
    rewards: [['Бомба — проигрыш','💣',99,true],['+50 млн ИВ','💰',1,false]]
  }
];
const promos = {
  TULATOP:'ultimate-drop', BOMB99:'bomb99', BRTOP:'ultimate-drop',
  TULA2026:'ultimate-drop', MEGATULA:'ultimate-drop', TOPMEGA10:'ultimate-drop',
  ADMINMEGA:'ultimate-drop', TULA777:'ultimate-drop', WINTERTULA:'ultimate-drop',
  NEWYEAR10:'ultimate-drop', SNOWDROP:'ultimate-drop', TULAGIFT:'ultimate-drop',
  HOLIDAYTOP:'ultimate-drop'
};

try {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password || password.length < 14) {
    throw new Error('Set ADMIN_EMAIL and a unique ADMIN_PASSWORD of at least 14 characters in Render environment.');
  }
  const passwordHash = await bcrypt.hash(password, 12);
  // Apply the additive KF wallet migration before Prisma reads the User model.
  await prisma.$executeRawUnsafe('ALTER TABLE "User" ADD COLUMN IF NOT EXISTS kf_balance INTEGER NOT NULL DEFAULT 0');
  await prisma.$executeRawUnsafe('ALTER TABLE "User" ADD COLUMN IF NOT EXISTS bot_balance INTEGER NOT NULL DEFAULT 0');
  await prisma.$executeRawUnsafe('ALTER TABLE "User" ADD COLUMN IF NOT EXISTS rep_balance INTEGER NOT NULL DEFAULT 0');
  await prisma.$executeRawUnsafe('ALTER TABLE "User" ADD COLUMN IF NOT EXISTS cheat_balance INTEGER NOT NULL DEFAULT 0');
  await prisma.user.upsert({
    where: { email },
    update: { passwordHash, role: 'admin' },
    create: { email, passwordHash, role: 'admin', balance: 0 }
  });

  for (const item of cases) {
    const savedCase = await prisma.case.upsert({
      where: { slug: item.slug },
      update: { name: item.name, description: item.description, category: item.category, icon: item.icon, active: true, ...(item.price !== undefined ? { price: item.price } : {}) },
      create: { slug: item.slug, name: item.name, description: item.description, category: item.category, icon: item.icon, ...(item.price !== undefined ? { price: item.price } : {}) }
    });
    const rewardCount = await prisma.reward.count({ where: { caseId: savedCase.id } });
    if (['death-to-bots','king-report','cheat-case'].includes(item.slug)) {
      // Keep this manually awarded special case in sync with its configured prize list.
      await prisma.reward.deleteMany({ where: { caseId: savedCase.id } });
    }
    if ((['death-to-bots','king-report','cheat-case'].includes(item.slug) || rewardCount === 0) && item.rewards.length > 0) {
      await prisma.reward.createMany({
        data: item.rewards.map(([name, icon, weight, isLoss]) => ({
          caseId: savedCase.id, name, icon, weight, isLoss, active: true
        }))
      });
    }
  }

  // Hide the retired SECRET CASE without deleting its historical records or rewards.
  await prisma.case.updateMany({ where: { slug: 'secret-case' }, data: { active: false } });

  // Remove immunity-on-warning and point prizes from every non-KF case.
  // The separate KF shop and any cases explicitly categorized as KF are untouched.
  await prisma.reward.deleteMany({
    where: {
      case: { category: { not: 'kf' } },
      OR: [
        { name: { contains: 'иммунитет на пред', mode: 'insensitive' } },
        { name: { contains: 'иммунитет (пред', mode: 'insensitive' } },
        { name: { contains: 'балл', mode: 'insensitive' } }
      ]
    }
  });

  for (const [code, slug] of Object.entries(promos)) {
    const target = await prisma.case.findUniqueOrThrow({ where: { slug } });
    await prisma.promoCode.upsert({
      where: { code },
      update: {},
      create: { code, caseId: target.id, active: true, maxUses: 10000 }
    });
  }
  console.log('Administrator, cases and promo codes are ready.');
} finally {
  await prisma.$disconnect();
}
