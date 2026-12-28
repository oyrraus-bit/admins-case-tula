import { Router } from 'express';
import { z } from 'zod';
import { randomInt } from 'node:crypto';
import { prisma } from '../db.js';
import { auth } from '../security.js';
import { notifyAdminCaseDrop } from '../telegram.js';
const router = Router();

// Idempotency ledger: retries with the same key replay the committed outcome.
await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS case_open_requests (
 user_id TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
 request_key UUID NOT NULL,
 response JSONB,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY (user_id, request_key)
)`);
async function idempotentCaseOpen(userId, requestKey, work) {
 if (!requestKey) return { value: await serializable(work), replayed: false };
 return serializable(async tx => {
  await tx.$executeRaw`INSERT INTO case_open_requests (user_id, request_key) VALUES (${userId}, ${requestKey}::uuid) ON CONFLICT DO NOTHING`;
  const rows = await tx.$queryRaw`SELECT response FROM case_open_requests WHERE user_id=${userId} AND request_key=${requestKey}::uuid /* explicit PostgreSQL UUID cast */ FOR UPDATE`;
  if (rows[0]?.response) return { value: rows[0].response, replayed: true };
  const value = await work(tx);
  await tx.$executeRaw`UPDATE case_open_requests SET response=${JSON.stringify(value)}::jsonb WHERE user_id=${userId} AND request_key=${requestKey}::uuid`;
  return { value, replayed: false };
 });
}

await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS admin_case_grants (id BIGSERIAL PRIMARY KEY, promo_id TEXT NOT NULL UNIQUE REFERENCES "PromoCode"(id) ON DELETE CASCADE, code TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE, granted_by TEXT NOT NULL, claimed_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);

// Daily jackpot claims are stored separately from the daily login bonus.
await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS daily_case_claims (
  user_id TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  day VARCHAR(10) NOT NULL,
  reward_amount INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, day)
)`);
await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS daily_case_cooldowns (
  user_id TEXT PRIMARY KEY REFERENCES "User"(id) ON DELETE CASCADE,
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reward_amount INTEGER NOT NULL
)`);
await prisma.$executeRawUnsafe(`INSERT INTO daily_case_cooldowns (user_id, claimed_at, reward_amount)
  SELECT DISTINCT ON (user_id) user_id, created_at, reward_amount
  FROM daily_case_claims ORDER BY user_id, created_at DESC
  ON CONFLICT (user_id) DO NOTHING`);
const DAILY_CASE_REWARDS = [
 {amount:100000,weight:28,rarity:'common'},{amount:150000,weight:22,rarity:'common'},
 {amount:200000,weight:18,rarity:'common'},{amount:250000,weight:12,rarity:'rare'},
 {amount:300000,weight:8,rarity:'rare'},{amount:400000,weight:5,rarity:'rare'},
 {amount:500000,weight:3,rarity:'epic'},{amount:650000,weight:2,rarity:'epic'},
 {amount:800000,weight:1,rarity:'legendary'},{amount:1000000,weight:1,rarity:'legendary'}
];
const dailyCaseRewardCards = DAILY_CASE_REWARDS.map((item,index)=>({
 id:'daily-'+index,name:item.amount.toLocaleString('ru-RU')+' ИВ',icon:'💰',rarity:item.rarity
}));

// Express 4 does not forward rejected async handlers to error middleware by itself.
const asyncRoute = handler => (req,res,next) => Promise.resolve(handler(req,res,next)).catch(next);
const rewardRarity = (weight,total,isLoss=false) => isLoss?'bomb':weight/total<=0.01?'legendary':weight/total<=0.05?'epic':weight/total<=0.15?'rare':'common';
const serializable = async work => { for(let attempt=0;;attempt++){try{return await prisma.$transaction(work,{isolationLevel:'Serializable'})}catch(error){if(error?.code!=='P2034'||attempt>=2)throw error;await new Promise(resolve=>setTimeout(resolve,40*(attempt+1)))}} };

// Daily missions: one claim per mission and UTC day, persisted independently of wallet balance.
await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS daily_mission_claims (
 user_id TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
 mission_day VARCHAR(10) NOT NULL,
 mission_code VARCHAR(32) NOT NULL,
 reward_amount INTEGER NOT NULL,
 claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY (user_id, mission_day, mission_code)
)`);
const DAILY_MISSIONS=[
 {code:'first-open',title:'Первый дроп',description:'Открой 1 кейс за день',target:1,reward:20,icon:'🎯'},
 {code:'three-opens',title:'На разогреве',description:'Открой 3 кейса за день',target:3,reward:45,icon:'🔥'},
 {code:'five-opens',title:'Охота за дропом',description:'Открой 5 кейсов за день',target:5,reward:90,icon:'🏆'}
];

// SECRET CASE is seeded idempotently; rewards are collectible items, not wallet credits.
// SECRET CASE replaces the previous collectible pool with the nine administrator-defined prizes.
// Tier odds preserve the previous distribution: common 80%, rare 15%, epic 4%, legendary 1%.
const SECRET_CASE_REWARDS=[
 {name:'5 админ-баллов — кэшбэк половины цены',icon:'🍪',weight:2667,isLoss:false},
 {name:'Ещё одна попытка — бесплатный респин',icon:'🔁',weight:2667,isLoss:false},
 {name:'500 000 игровой валюты — ручная выдача',icon:'💰',weight:2666,isLoss:false},
 {name:'1 000 000 игровой валюты — ручная выдача',icon:'💎',weight:750,isLoss:false},
 {name:'15 админ-баллов',icon:'🍪',weight:750,isLoss:false},
 {name:'Выходной на 1 день — освобождение от дневной нормы',icon:'🌴',weight:200,isLoss:false},
 {name:'25 админ-баллов',icon:'🍪',weight:200,isLoss:false},
 {name:'Уникальный аксессуар Battle Pass на выбор',icon:'🏆',weight:50,isLoss:false},
 {name:'Иммунитет от одного предупреждения',icon:'🛡️',weight:50,isLoss:false}
];
const SECRET_CASE=await prisma.case.upsert({
 where:{slug:'secret-case'},
 create:{slug:'secret-case',name:'SECRET CASE',description:'Секретный дроп для тех, кто доказал своё мастерство. Открой 10 кейсов, чтобы получить доступ.',category:'secret',icon:'🗝️',price:20,active:true,rewards:{create:SECRET_CASE_REWARDS}},
 update:{name:'SECRET CASE',description:'Секретный дроп для тех, кто доказал своё мастерство. Открой 10 кейсов, чтобы получить доступ.',category:'secret',icon:'🗝️',price:20,active:true}
});
// BLACK RUSSIA administration case: manual fulfillment only; never credit game currency automatically.
const BLACK_RUSSIA_ADMIN_REWARDS=[
 {name:'100 000 игровой валюты — ручная выдача',icon:'💵',weight:2500,isLoss:false},
 {name:'500 000 игровой валюты — ручная выдача',icon:'💵',weight:2000,isLoss:false},
 {name:'1 000 000 игровой валюты — ручная выдача',icon:'💰',weight:1500,isLoss:false},
 {name:'3 000 000 игровой валюты — ручная выдача',icon:'💰',weight:1000,isLoss:false},
 {name:'5 000 000 игровой валюты — ручная выдача',icon:'💎',weight:600,isLoss:false},
 {name:'10 000 000 игровой валюты — ДЕНЕЖНЫЙ ДЖЕКПОТ, ручная выдача',icon:'🏆',weight:100,isLoss:false},
 {name:'Секретный конверт — случайная сумма 100 000–1 000 000, ручная выдача',icon:'✉️',weight:700,isLoss:false},
 {name:'Автомобиль из утверждённого списка — ручная выдача',icon:'🚘',weight:300,isLoss:false},
 {name:'Временный эксклюзивный транспорт — редкий или дорогой автомобиль на 3–7 дней',icon:'🚘',weight:500,isLoss:false},
 {name:'Временный эксклюзивный скин — редкий или дорогой скин во временное пользование; срок устанавливает администрация',icon:'🎭',weight:400,isLoss:false},
 {name:'Роспись от Технического администратора (Теха)',icon:'✍️',weight:200,isLoss:false},
 {name:'Роспись от ЗКТС/КТС',icon:'✍️',weight:100,isLoss:false},
 {name:'Роспись от ЗГА/ГА',icon:'✍️',weight:100,isLoss:false},
 {name:'+5 баллов',icon:'⭐',weight:500,isLoss:false}
];
const BLACK_RUSSIA_CASE=await prisma.case.findUnique({where:{slug:'bomb99'},select:{id:true}});
if(BLACK_RUSSIA_CASE){
 await prisma.case.update({where:{id:BLACK_RUSSIA_CASE.id},data:{name:'❄️НОВОГОДНИЙ ДЖИНГ БЕЛС',price:10}});
 await prisma.$transaction(async tx=>{
  await tx.reward.deleteMany({where:{caseId:BLACK_RUSSIA_CASE.id}});
  await tx.reward.createMany({data:BLACK_RUSSIA_ADMIN_REWARDS.map(reward=>({...reward,caseId:BLACK_RUSSIA_CASE.id,active:true}))});
 });
}

// Keep the database pool exactly aligned with the canonical SECRET CASE list.
// Existing opening and inventory records retain their immutable reward snapshots.
await prisma.$transaction(async tx=>{
 await tx.reward.deleteMany({where:{caseId:SECRET_CASE.id}});
 await tx.reward.createMany({data:SECRET_CASE_REWARDS.map(reward=>({...reward,caseId:SECRET_CASE.id,active:true}))});
});



const levelForXp = xp => Math.floor(Math.sqrt(Math.max(0,Number(xp)||0)/100))+1;
const xpForNextLevel = level => level*level*100;
async function recordProgress(tx,userId,openingId,reward){
 const rarity=String(reward.rarity||'common').toLowerCase();
 const gained=10+(rarity==='legendary'?50:rarity==='epic'?25:rarity==='rare'?12:0);
 await tx.user.update({where:{id:userId},data:{xp:{increment:gained}}});
 if(!reward.isLoss) await tx.inventoryItem.create({data:{userId,openingId,rewardSnapshot:reward}});
 const total=await tx.opening.count({where:{userId}});
 const inventoryCount=await tx.inventoryItem.count({where:{userId}});
 const earned=[];
 if(total>=1)earned.push(['first-drop','Первый дроп','Открой свой первый кейс']);
 if(total>=10)earned.push(['ten-drops','На волне','Открой 10 кейсов']);
 if(total>=50)earned.push(['fifty-drops','Ветеран арены','Открой 50 кейсов']);
 if(inventoryCount>=10)earned.push(['collector-10','Коллекционер','Собери 10 призов в инвентаре']);
 if(['rare','epic','legendary'].includes(rarity))earned.push(['rare-drop','Редкий улов','Получи редкий или более ценный дроп']);
 if(rarity==='legendary')earned.push(['legendary-drop','Легенда NIGHTSHIFT','Получи легендарную награду']);
 for(const [code,title,description] of earned) await tx.userAchievement.upsert({where:{userId_code:{userId,code}},create:{userId,code,title,description},update:{}});
 return gained;
}

router.get('/missions/today',auth,asyncRoute(async(req,res)=>{
 const now=new Date(),today=now.toISOString().slice(0,10),start=new Date(today+'T00:00:00.000Z');
 const [progress,claimed]=await Promise.all([
  prisma.opening.count({where:{userId:req.user.id,createdAt:{gte:start}}}),
  prisma.$queryRaw`SELECT mission_code FROM daily_mission_claims WHERE user_id=${req.user.id} AND mission_day=${today}`
 ]);
 const claimedCodes=new Set(claimed.map(row=>row.mission_code));
 res.json({day:today,progress,missions:DAILY_MISSIONS.map(m=>({...m,progress:Math.min(progress,m.target),completed:progress>=m.target,claimed:claimedCodes.has(m.code)}))});
}));
router.post('/missions/:code/claim',auth,asyncRoute(async(req,res)=>{
 const mission=DAILY_MISSIONS.find(item=>item.code===req.params.code);
 if(!mission)throw Object.assign(new Error('Миссия не найдена'),{status:404});
 const now=new Date(),today=now.toISOString().slice(0,10),start=new Date(today+'T00:00:00.000Z');
 const result=await serializable(async tx=>{
  const progress=await tx.opening.count({where:{userId:req.user.id,createdAt:{gte:start}}});
  if(progress<mission.target)throw Object.assign(new Error('Сначала выполни задание'),{status:409});
  const inserted=await tx.$queryRaw`INSERT INTO daily_mission_claims (user_id,mission_day,mission_code,reward_amount) VALUES (${req.user.id},${today},${mission.code},${mission.reward}) ON CONFLICT DO NOTHING RETURNING mission_code`;
  if(!inserted.length)throw Object.assign(new Error('Награда за эту миссию уже получена'),{status:409});
  const user=await tx.user.update({where:{id:req.user.id},data:{balance:{increment:mission.reward}},select:{balance:true}});
  await tx.walletTransaction.create({data:{userId:req.user.id,amount:mission.reward,type:'daily_mission',note:'Ежедневная миссия: '+mission.title}});
  return {code:mission.code,reward:mission.reward,balance:user.balance};
 });
 res.json(result);
}));

router.get('/profile/progression',auth,asyncRoute(async(req,res)=>{
 const user=await prisma.user.findUnique({where:{id:req.user.id},select:{xp:true,dailyStreak:true}});
 const today=new Date().toISOString().slice(0,10);
 const [achievements,inventoryCount,claim]=await Promise.all([
  prisma.userAchievement.findMany({where:{userId:req.user.id},orderBy:{awardedAt:'desc'}}),
  prisma.inventoryItem.count({where:{userId:req.user.id,status:'available'}}),
  prisma.dailyClaim.findUnique({where:{userId_day:{userId:req.user.id,day:today}}})
 ]);
 const level=levelForXp(user.xp);res.json({xp:user.xp,level,levelStartXp:(level-1)*(level-1)*100,nextLevelXp:xpForNextLevel(level),dailyStreak:user.dailyStreak,dailyAvailable:!claim,inventoryCount,achievements});
}));
router.get('/inventory',auth,asyncRoute(async(req,res)=>{
 const items=await prisma.inventoryItem.findMany({where:{userId:req.user.id},orderBy:{createdAt:'desc'},take:100,select:{id:true,rewardSnapshot:true,status:true,createdAt:true}});
 res.json({items});
}));
router.post('/daily/claim',auth,asyncRoute(async(req,res)=>{
 const today=new Date().toISOString().slice(0,10),yesterday=new Date(Date.now()-86400000).toISOString().slice(0,10);
 const result=await serializable(async tx=>{
  const user=await tx.user.findUnique({where:{id:req.user.id},select:{dailyStreak:true,lastDailyClaimDay:true}});
  if(await tx.dailyClaim.findUnique({where:{userId_day:{userId:req.user.id,day:today}}}))throw Object.assign(new Error('Ежедневный бонус уже получен сегодня'),{status:409});
  const streak=user.lastDailyClaimDay===yesterday?Math.min(user.dailyStreak+1,7):1,bonus=100+(streak-1)*25;
  await tx.dailyClaim.create({data:{userId:req.user.id,day:today,bonus}});
  const updated=await tx.user.update({where:{id:req.user.id},data:{balance:{increment:bonus},xp:{increment:15},dailyStreak:streak,lastDailyClaimDay:today},select:{balance:true,xp:true}});
  await tx.walletTransaction.create({data:{userId:req.user.id,amount:bonus,type:'daily_bonus',note:'Ежедневный бонус · серия '+streak}});
  return {bonus,streak,balance:updated.balance,xp:updated.xp};
 });res.json(result);
}));
router.get('/secret-case/status',auth,asyncRoute(async(req,res)=>{
 const openings=await prisma.opening.count({where:{userId:req.user.id}});
 res.json({required:10,openings,unlocked:openings>=10,remaining:Math.max(0,10-openings),price:20});
}));
router.get('/cases', asyncRoute(async (_req,res) => {
  const cases=await prisma.case.findMany({where:{active:true},include:{rewards:{where:{active:true},select:{id:true,name:true,icon:true,weight:true,isLoss:true}}},orderBy:{createdAt:'asc'}});
  res.json({cases:[...cases.map(c=>{const total=c.rewards.reduce((sum,r)=>sum+r.weight,0);return {...c,secret:c.slug==='secret-case',rewards:c.rewards.map(r=>({...r,weight:undefined,rarity:total>0?rewardRarity(r.weight,total,r.isLoss):'common'}))}}),{id:'daily-jackpot',slug:'daily-jackpot',name:'ПРОБНЫЙ КЕЙС',description:'Бесплатный шанс каждый день. Выигрыш от 100 000 до 1 000 000 ИВ.',category:'daily',icon:'💰',price:0,daily:true,rewards:dailyCaseRewardCards}]});
}));
router.get('/daily-case/status',auth,asyncRoute(async(req,res)=>{
 const rows=await prisma.$queryRaw`SELECT claimed_at + INTERVAL '24 hours' AS next_available_at
  FROM daily_case_cooldowns WHERE user_id=${req.user.id} AND claimed_at > NOW()-INTERVAL '24 hours' LIMIT 1`;
 const nextAvailableAt=rows[0]?.next_available_at||null;
 res.json({available:!nextAvailableAt,nextAvailableAt:nextAvailableAt?new Date(nextAvailableAt).toISOString():null});
}));
router.post('/daily-case/open',auth,asyncRoute(async(req,res)=>{
 const total=DAILY_CASE_REWARDS.reduce((sum,item)=>sum+item.weight,0);
 let roll=randomInt(total),picked=DAILY_CASE_REWARDS[DAILY_CASE_REWARDS.length-1];
 for(const item of DAILY_CASE_REWARDS){if(roll<item.weight){picked=item;break}roll-=item.weight}
 const result=await serializable(async tx=>{
  const claimed=await tx.$queryRaw`INSERT INTO daily_case_cooldowns (user_id,claimed_at,reward_amount)
   VALUES (${req.user.id},NOW(),${picked.amount})
   ON CONFLICT (user_id) DO UPDATE SET claimed_at=NOW(),reward_amount=EXCLUDED.reward_amount
   WHERE daily_case_cooldowns.claimed_at <= NOW()-INTERVAL '24 hours'
   RETURNING reward_amount, claimed_at + INTERVAL '24 hours' AS next_available_at`;
  if(!claimed.length){
   const current=await tx.$queryRaw`SELECT claimed_at + INTERVAL '24 hours' AS next_available_at FROM daily_case_cooldowns WHERE user_id=${req.user.id}`;
   throw Object.assign(new Error('ПРОБНЫЙ КЕЙС перезаряжается. Возвращайся после окончания таймера.'),{status:409,nextAvailableAt:current[0]?.next_available_at?new Date(current[0].next_available_at).toISOString():null});
  }
  const user=await tx.user.update({where:{id:req.user.id},data:{xp:{increment:20}},select:{xp:true}});
  return {reward:{name:picked.amount.toLocaleString('ru-RU')+' ИВ',icon:'💰',rarity:picked.rarity,isLoss:false},caseName:'ПРОБНЫЙ КЕЙС',xp:user.xp,amount:picked.amount,nextAvailableAt:new Date(claimed[0].next_available_at).toISOString()};
 });
 void notifyAdminCaseDrop({player:req.user,caseName:'ПРОБНЫЙ КЕЙС',reward:result.reward,price:0});
 res.status(201).json(result);
}));
router.get('/live-drops',asyncRoute(async(_req,res)=>{
  const rows=await prisma.opening.findMany({select:{id:true,rewardSnapshot:true,createdAt:true},orderBy:{createdAt:'desc'},take:25});
  res.json({drops:rows.map(x=>({id:x.id,reward:x.rewardSnapshot,createdAt:x.createdAt}))});
}));
router.get('/history',auth,asyncRoute(async(req,res)=>{
  const history=await prisma.opening.findMany({where:{userId:req.user.id},include:{case:{select:{name:true}}},orderBy:{createdAt:'desc'},take:50});
  res.json({history});
}));
router.post('/promos/validate',auth,async(req,res,next)=>{try{
 const {code,caseId}=z.object({code:z.string().trim().min(3).max(32),caseId:z.string().min(1)}).parse(req.body);
 const promo=await prisma.promoCode.findUnique({where:{code:code.toUpperCase()},include:{case:true}});
 if(!promo||!promo.active||promo.caseId!==caseId||(promo.expiresAt&&promo.expiresAt<new Date())||promo.uses>=promo.maxUses)return res.status(400).json({error:'Промокод недействителен или не подходит к этому кейсу'});
 const used=await prisma.promoRedemption.findUnique({where:{promoId_userId:{promoId:promo.id,userId:req.user.id}}});
 if(used)return res.status(409).json({error:'Этот промокод уже использован вашим аккаунтом'});
 res.json({valid:true,case:{id:promo.case.id,name:promo.case.name}});
}catch(e){next(e)}});
router.post('/cases/:caseId/open',auth,async(req,res,next)=>{try{
 const {code,requestId}=z.object({code:z.string().trim().min(3).max(32).optional(),requestId:z.string().uuid().optional()}).parse(req.body||{});
  const execution=await idempotentCaseOpen(req.user.id,requestId,async tx=>{
  const selected=await tx.case.findFirst({where:{id:req.params.caseId,active:true},include:{rewards:{where:{active:true}}}});
  if(!selected)throw Object.assign(new Error('Кейс недоступен'),{status:404});
  if(selected.slug==='secret-case'){
   const totalOpenings=await tx.opening.count({where:{userId:req.user.id}});
   if(totalOpenings<10)throw Object.assign(new Error('SECRET CASE откроется после 10 обычных открытий. Осталось: '+(10-totalOpenings)),{status:403});
  }
  let promo=null;
  if(code){promo=await tx.promoCode.findUnique({where:{code:code.toUpperCase()}});
   if(!promo||!promo.active||promo.caseId!==selected.id||(promo.expiresAt&&promo.expiresAt<new Date()))throw Object.assign(new Error('Промокод недействителен'),{status:400});
   const personalGrant=await tx.$queryRaw`SELECT user_id, claimed_at FROM admin_case_grants WHERE promo_id=${promo.id} FOR UPDATE`;
   if(personalGrant.length && personalGrant[0].user_id!==req.user.id)throw Object.assign(new Error('Этот персональный код выдан другому игроку'),{status:403});
   if(personalGrant.length && personalGrant[0].claimed_at)throw Object.assign(new Error('Персональный код уже использован'),{status:409});
   if(await tx.promoRedemption.findUnique({where:{promoId_userId:{promoId:promo.id,userId:req.user.id}}}))throw Object.assign(new Error('Промокод уже использован'),{status:409});
   const used=await tx.promoCode.updateMany({where:{id:promo.id,active:true,uses:{lt:promo.maxUses}},data:{uses:{increment:1}}});
   if(used.count!==1)throw Object.assign(new Error('Лимит использований промокода исчерпан'),{status:409});
  }else{
   const charged=await tx.user.updateMany({where:{id:req.user.id,balance:{gte:selected.price}},data:{balance:{decrement:selected.price}}});
   if(charged.count!==1)throw Object.assign(new Error('Недостаточно баллов для открытия кейса'),{status:400});
  }
  const rewards=selected.rewards;const total=rewards.reduce((s,r)=>s+r.weight,0);
  if(!rewards.length||rewards.some(r=>!Number.isSafeInteger(r.weight)||r.weight<0)||!Number.isSafeInteger(total)||total<=0||total>=2**48)throw Object.assign(new Error('У кейса пока нет корректно настроенных наград'),{status:503});
  let roll=randomInt(total),reward=rewards[rewards.length-1];for(const r of rewards){if(roll<r.weight){reward=r;break;}roll-=r.weight;}
  const rarity=rewardRarity(reward.weight,total,reward.isLoss);
  if(promo)await tx.promoRedemption.create({data:{promoId:promo.id,userId:req.user.id}});
  if(promo)await tx.$executeRaw`UPDATE admin_case_grants SET claimed_at=NOW() WHERE promo_id=${promo.id} AND user_id=${req.user.id} AND claimed_at IS NULL`;
  const opening=await tx.opening.create({data:{userId:req.user.id,caseId:selected.id,promoCode:promo?.code??null,rewardSnapshot:{id:reward.id,name:reward.name,icon:reward.icon,isLoss:reward.isLoss,rarity}}});
  if(!promo)await tx.walletTransaction.create({data:{userId:req.user.id,amount:-selected.price,type:'case_open',note:'Открытие кейса: '+selected.name,openingId:opening.id}});
  await recordProgress(tx,req.user.id,opening.id,{id:reward.id,name:reward.name,icon:reward.icon,isLoss:reward.isLoss,rarity});
  const user=await tx.user.findUnique({where:{id:req.user.id},select:{balance:true,xp:true}});
  return {opening,reward:{name:reward.name,icon:reward.icon,isLoss:reward.isLoss,rarity},caseName:selected.name,price:promo?0:selected.price,balance:user.balance,xp:user.xp};
 });
  const outcome=execution.value;
  if(!execution.replayed)void notifyAdminCaseDrop({player:req.user,caseName:outcome.caseName,reward:outcome.reward,price:outcome.price,promoCode:code||null,openingId:outcome.opening?.id});
  res.status(201).json(outcome);
}catch(e){next(e)}});

router.post('/cases/:caseId/open-batch',auth,async(req,res,next)=>{try{
 const {count,requestId}=z.object({count:z.number().int().min(2).max(5),requestId:z.string().uuid().optional()}).parse(req.body||{});
  const execution=await idempotentCaseOpen(req.user.id,requestId,async tx=>{
  const selected=await tx.case.findFirst({where:{id:req.params.caseId,active:true},include:{rewards:{where:{active:true}}}});
  if(!selected)throw Object.assign(new Error('Кейс недоступен'),{status:404});
  if(selected.slug==='secret-case'){
   const totalOpenings=await tx.opening.count({where:{userId:req.user.id}});
   if(totalOpenings<10)throw Object.assign(new Error('SECRET CASE откроется после 10 обычных открытий. Осталось: '+(10-totalOpenings)),{status:403});
  }
  const unitPrice=Number(selected.price);const totalPrice=unitPrice*count;
  if(!Number.isSafeInteger(unitPrice)||unitPrice<0||!Number.isSafeInteger(totalPrice))throw Object.assign(new Error('Некорректная стоимость кейса'),{status:503});
  const rewards=selected.rewards;const totalWeight=rewards.reduce((sum,reward)=>sum+reward.weight,0);
  if(!rewards.length||rewards.some(reward=>!Number.isSafeInteger(reward.weight)||reward.weight<0)||!Number.isSafeInteger(totalWeight)||totalWeight<=0||totalWeight>=2**48)throw Object.assign(new Error('У кейса пока нет корректно настроенных наград'),{status:503});
  const charged=await tx.user.updateMany({where:{id:req.user.id,balance:{gte:totalPrice}},data:{balance:{decrement:totalPrice}}});
  if(charged.count!==1)throw Object.assign(new Error('Недостаточно баллов для пакетного открытия'),{status:400});
  const results=[];
  for(let index=0;index<count;index++){
   let roll=randomInt(totalWeight),reward=rewards[rewards.length-1];
   for(const candidate of rewards){if(roll<candidate.weight){reward=candidate;break}roll-=candidate.weight}
   const rarity=rewardRarity(reward.weight,totalWeight,reward.isLoss);
   const snapshot={id:reward.id,name:reward.name,icon:reward.icon,isLoss:reward.isLoss,rarity};
   const opening=await tx.opening.create({data:{userId:req.user.id,caseId:selected.id,rewardSnapshot:snapshot}});
   await tx.walletTransaction.create({data:{userId:req.user.id,amount:-unitPrice,type:'case_open',note:'Пакетное открытие: '+selected.name,openingId:opening.id}});
   await recordProgress(tx,req.user.id,opening.id,snapshot);
   results.push({openingId:opening.id,...snapshot});
  }
  const user=await tx.user.findUnique({where:{id:req.user.id},select:{balance:true,xp:true}});
  return {rewards:results,caseName:selected.name,count,totalPrice,balance:user.balance,xp:user.xp};
 });
  const outcome=execution.value;
  if(!execution.replayed)outcome.rewards.forEach((reward,index)=>{void notifyAdminCaseDrop({player:req.user,caseName:outcome.caseName,reward,price:outcome.totalPrice/outcome.count,openingId:reward.openingId,batchIndex:index+1,batchCount:outcome.count});});
  res.status(201).json(outcome);
}catch(error){next(error)}});
export default router;
