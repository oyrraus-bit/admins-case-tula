import { Router } from 'express';
import { z } from 'zod';
import { randomInt } from 'node:crypto';
import { prisma } from '../db.js';
import { auth } from '../security.js';
import { notifyAdminCaseDrop } from '../telegram.js';
const router = Router();

// Idempotency ledger: retries with the same key replay the committed outcome.
await prisma.$executeRawUnsafe('ALTER TABLE "User" ADD COLUMN IF NOT EXISTS bot_balance INTEGER NOT NULL DEFAULT 0');
await prisma.$executeRawUnsafe('ALTER TABLE "User" ADD COLUMN IF NOT EXISTS rep_balance INTEGER NOT NULL DEFAULT 0');
await prisma.$executeRawUnsafe('ALTER TABLE "User" ADD COLUMN IF NOT EXISTS cheat_balance INTEGER NOT NULL DEFAULT 0');
await prisma.$executeRawUnsafe('ALTER TABLE "User" ADD COLUMN IF NOT EXISTS mp_balance INTEGER NOT NULL DEFAULT 0');
await prisma.$executeRawUnsafe("CREATE TABLE IF NOT EXISTS mp_wallet_transactions (id BIGSERIAL PRIMARY KEY,user_id TEXT NOT NULL REFERENCES \"User\"(id) ON DELETE CASCADE,amount INTEGER NOT NULL,type TEXT NOT NULL,note TEXT NOT NULL DEFAULT '',created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
await prisma.$executeRawUnsafe("CREATE TABLE IF NOT EXISTS rep_wallet_transactions (id BIGSERIAL PRIMARY KEY,user_id TEXT NOT NULL REFERENCES \"User\"(id) ON DELETE CASCADE,amount INTEGER NOT NULL,type TEXT NOT NULL,note TEXT NOT NULL DEFAULT '',created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
await prisma.$executeRawUnsafe("CREATE TABLE IF NOT EXISTS cheat_wallet_transactions (id BIGSERIAL PRIMARY KEY,user_id TEXT NOT NULL REFERENCES \"User\"(id) ON DELETE CASCADE,amount INTEGER NOT NULL,type TEXT NOT NULL,note TEXT NOT NULL DEFAULT '',created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
await prisma.$executeRawUnsafe("CREATE TABLE IF NOT EXISTS bot_wallet_transactions (id BIGSERIAL PRIMARY KEY,user_id TEXT NOT NULL REFERENCES \"User\"(id) ON DELETE CASCADE,amount INTEGER NOT NULL,type TEXT NOT NULL,note TEXT NOT NULL DEFAULT '',created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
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
await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS daily_case_access (user_id TEXT PRIMARY KEY REFERENCES "User"(id) ON DELETE CASCADE, granted_by TEXT NOT NULL DEFAULT 'admin', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);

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
const moscowClock = (date = new Date()) => {
 const shifted=new Date(date.getTime()+3*60*60*1000);
 return {year:shifted.getUTCFullYear(),month:shifted.getUTCMonth()+1,day:shifted.getUTCDate(),minutes:shifted.getUTCHours()*60+shifted.getUTCMinutes()};
};
const afterMoscowReset = (date = new Date()) => moscowClock(date).minutes >= 23*60+59;
const dailyDayKey = (date = new Date()) => {
 const clock=moscowClock(date);
 const windowDate=new Date(Date.UTC(clock.year,clock.month-1,clock.day-(clock.minutes>=23*60+59?0:1)));
 return windowDate.toISOString().slice(0,10);
};
const nextMoscowReset = (dayKey) => {
 const [year,month,day]=dayKey.split('-').map(Number);
 return new Date(Date.UTC(year,month-1,day+1,20,59,0)).toISOString();
};

// Express 4 does not forward rejected async handlers to error middleware by itself.
const asyncRoute = handler => (req,res,next) => Promise.resolve(handler(req,res,next)).catch(next);
const rewardRarity = (weight,total,isLoss=false) => isLoss?'bomb':weight/total<=0.01?'legendary':weight/total<=0.05?'epic':weight/total<=0.15?'rare':'common';
const drawCaseReward = rewards => {
 const pick = list => {
  const totalWeight=list.reduce((sum,item)=>sum+item.weight,0);
  let roll=randomInt(totalWeight),chosen=list[list.length-1];
  for(const item of list){if(roll<item.weight){chosen=item;break;}roll-=item.weight;}
  return {reward:chosen,totalWeight};
 };
 const first=pick(rewards);
 if(String(first.reward.name||'').trim().toLocaleLowerCase('ru-RU')==='перекрут'){
  const rerollPool=rewards.filter(item=>String(item.name||'').trim().toLocaleLowerCase('ru-RU')!=='перекрут'&&item.weight>0);
  if(rerollPool.length){
   const next=pick(rerollPool);
   return {...next,rerolled:true};
  }
 }
 return {...first,rerolled:false};
};
const serializable = async work => { for(let attempt=0;;attempt++){try{return await prisma.$transaction(work,{isolationLevel:'Serializable'})}catch(error){if(error?.code!=='P2034'||attempt>=2)throw error;await new Promise(resolve=>setTimeout(resolve,40*(attempt+1)))}} };

const levelForXp = xp => Math.floor(Math.sqrt(Math.max(0,Number(xp)||0)/100))+1;
const xpForNextLevel = level => level*level*100;
const pointsFromReward = reward => {
 const match = String(reward?.name || '').trim().match(/^\\+?(\\d+)\\s*балл(?:а|ов)?$/i);
 return match && !reward.isLoss ? Number(match[1]) : 0;
};
async function creditPointsReward(tx,userId,openingId,reward,caseName){
 const amount=pointsFromReward(reward);
 if(amount<=0) return 0;
 await tx.user.update({where:{id:userId},data:{balance:{increment:amount}}});
 await tx.walletTransaction.create({data:{userId,amount,type:'case_reward',note:'Награда кейса «'+caseName+'»: '+reward.name,openingId}});
 return amount;
}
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
 res.json({required:0,openings:0,unlocked:true,remaining:0,price:20});
}));
router.get('/cases', asyncRoute(async (_req,res) => {
  const cases=await prisma.case.findMany({where:{active:true},include:{rewards:{where:{active:true},select:{id:true,name:true,icon:true,weight:true,isLoss:true}}},orderBy:{createdAt:'asc'}});
  res.json({cases:cases.map(c=>{const total=c.rewards.reduce((sum,r)=>sum+r.weight,0);return {...c,daily:c.slug==='daily-jackpot',secret:c.slug==='secret-case',botCurrency:c.slug==='death-to-bots',repCurrency:c.slug==='king-report',cheatCurrency:c.slug==='cheat-case',currency:c.slug==='death-to-bots'?'BOT':c.slug==='king-report'?'REP':c.slug==='cheat-case'?'CHEAT':'POINTS',rewards:c.rewards.map(r=>({...r,weight:undefined,rarity:total>0?rewardRarity(r.weight,total,r.isLoss):'common'}))}})});
}));
router.get('/daily-case/status',auth,asyncRoute(async(req,res)=>{
 const now=new Date(),today=dailyDayKey(now),afterReset=afterMoscowReset(now);
 const access=await prisma.$queryRaw`SELECT 1 FROM daily_case_access WHERE user_id=${req.user.id}`;
 const claim=await prisma.$queryRaw`SELECT reward_amount FROM daily_case_claims WHERE user_id=${req.user.id} AND day=${today}`;
 const available=(afterReset||access.length>0)&&claim.length===0;
 res.json({available,nextAvailableAt:available?null:nextMoscowReset(today),timezone:'Europe/Moscow',reset:'23:59'});
}));
router.post('/daily-case/open',auth,asyncRoute(async(req,res)=>{
 const now=new Date(),today=dailyDayKey(now);
 const access=await prisma.$queryRaw`SELECT 1 FROM daily_case_access WHERE user_id=${req.user.id}`;
 if(!afterMoscowReset(now)&&access.length===0) throw Object.assign(new Error('НОЧНОЙ ПОДАРОК откроется после 23:59 по Москве.'),{status:409,nextAvailableAt:nextMoscowReset(today)});
 const result=await serializable(async tx=>{
  const claimed=await tx.$queryRaw`INSERT INTO daily_case_claims (user_id,day,reward_amount)
   VALUES (${req.user.id},${today},0)
   ON CONFLICT (user_id,day) DO NOTHING
   RETURNING user_id`;
  if(!claimed.length) throw Object.assign(new Error('НОЧНОЙ ПОДАРОК уже получен сегодня. Следующая попытка будет доступна после 23:59.'),{status:409,nextAvailableAt:nextMoscowReset(today)});
  const selected=await tx.case.findFirst({where:{slug:'daily-jackpot',active:true},include:{rewards:{where:{active:true}}}});
  if(!selected||!selected.rewards.length) throw Object.assign(new Error('У НОЧНОГО ПОДАРКА пока нет наград.'),{status:503});
  const drawn=drawCaseReward(selected.rewards),reward=drawn.reward;
  const rarity=rewardRarity(reward.weight,drawn.totalWeight,reward.isLoss);
  const snapshot={id:reward.id,name:reward.name,icon:reward.icon,isLoss:reward.isLoss,rarity};
  const opening=await tx.opening.create({data:{userId:req.user.id,caseId:selected.id,rewardSnapshot:snapshot}});
  await recordProgress(tx,req.user.id,opening.id,snapshot);
  const user=await tx.user.findUnique({where:{id:req.user.id},select:{xp:true}});
  await tx.$executeRaw`UPDATE daily_case_claims SET reward_amount=0 WHERE user_id=${req.user.id} AND day=${today}`;
  return {opening,reward:{name:reward.name,icon:reward.icon,isLoss:reward.isLoss,rarity},caseName:selected.name,xp:user.xp,nextAvailableAt:nextMoscowReset(today),amount:0};
 });
 void notifyAdminCaseDrop({player:req.user,caseName:result.caseName,reward:result.reward,price:0,currency:'бесплатно',openingId:result.opening.id});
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
  const isBotCase=selected.slug==='death-to-bots';
  const isRepCase=selected.slug==='king-report';
  const isCheatCase=selected.slug==='cheat-case';
  if(isRepCase&&code)throw Object.assign(new Error('Для кейса «КОРОЛЬ РЕПОРТА» промокоды не применяются.'),{status:400});
  if(isCheatCase&&code)throw Object.assign(new Error('Для CHEAT CASE промокоды не применяются.'),{status:400});
  if(isBotCase&&code)throw Object.assign(new Error('Для этого кейса промокоды не применяются: требуется 250 BOT'),{status:400});
  if(selected.slug==='secret-case'){
   const totalOpenings=await tx.opening.count({where:{userId:req.user.id}});
   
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
  }else if(isBotCase){
   const charged=await tx.$executeRawUnsafe('UPDATE "User" SET bot_balance=bot_balance-250 WHERE id=$1 AND bot_balance>=250',req.user.id);
   if(charged!==1)throw Object.assign(new Error('Недостаточно BOT. Для открытия нужно 250 BOT.'),{status:400});
  }else if(isRepCase){
   const charged=await tx.$executeRawUnsafe('UPDATE "User" SET rep_balance=rep_balance-350 WHERE id=$1 AND rep_balance>=350',req.user.id);
   if(charged!==1)throw Object.assign(new Error('Недостаточно REP. Для открытия нужно 350 REP.'),{status:400});
  }else if(isCheatCase){
   const charged=await tx.$executeRawUnsafe('UPDATE "User" SET cheat_balance=cheat_balance-150 WHERE id=$1 AND cheat_balance>=150',req.user.id);
   if(charged!==1)throw Object.assign(new Error('Недостаточно CHEAT. Для открытия нужно 150 CHEAT.'),{status:400});
  }else{
   const charged=await tx.user.updateMany({where:{id:req.user.id,balance:{gte:selected.price}},data:{balance:{decrement:selected.price}}});
   if(charged.count!==1)throw Object.assign(new Error('Недостаточно баллов для открытия кейса'),{status:400});
  }
  const rewards=selected.rewards;const total=rewards.reduce((s,r)=>s+r.weight,0);
  if(!rewards.length||rewards.some(r=>!Number.isSafeInteger(r.weight)||r.weight<0)||!Number.isSafeInteger(total)||total<=0||total>=2**48)throw Object.assign(new Error('У кейса пока нет корректно настроенных наград'),{status:503});
  const drawn=drawCaseReward(rewards),reward=drawn.reward;
  const rarity=rewardRarity(reward.weight,drawn.totalWeight,reward.isLoss);
  if(promo)await tx.promoRedemption.create({data:{promoId:promo.id,userId:req.user.id}});
  if(promo)await tx.$executeRaw`UPDATE admin_case_grants SET claimed_at=NOW() WHERE promo_id=${promo.id} AND user_id=${req.user.id} AND claimed_at IS NULL`;
  const opening=await tx.opening.create({data:{userId:req.user.id,caseId:selected.id,promoCode:promo?.code??null,rewardSnapshot:{id:reward.id,name:reward.name,icon:reward.icon,isLoss:reward.isLoss,rarity}}});
  if(!promo){
   if(isBotCase)await tx.$executeRawUnsafe('INSERT INTO bot_wallet_transactions (user_id,amount,type,note) VALUES ($1,$2,$3,$4)',req.user.id,-250,'bot_case_open','Открытие кейса: '+selected.name);
   else if(isRepCase)await tx.$executeRawUnsafe('INSERT INTO rep_wallet_transactions (user_id,amount,type,note) VALUES ($1,$2,$3,$4)',req.user.id,-350,'rep_case_open','Открытие кейса: '+selected.name);
   else if(isCheatCase)await tx.$executeRawUnsafe('INSERT INTO cheat_wallet_transactions (user_id,amount,type,note) VALUES ($1,$2,$3,$4)',req.user.id,-150,'cheat_case_open','Открытие кейса: '+selected.name);
   else await tx.walletTransaction.create({data:{userId:req.user.id,amount:-selected.price,type:'case_open',note:'Открытие кейса: '+selected.name,openingId:opening.id}});
  }
  await creditPointsReward(tx,req.user.id,opening.id,{id:reward.id,name:reward.name,isLoss:reward.isLoss},selected.name);
  await recordProgress(tx,req.user.id,opening.id,{id:reward.id,name:reward.name,icon:reward.icon,isLoss:reward.isLoss,rarity});
  const user=await tx.user.findUnique({where:{id:req.user.id},select:{balance:true,xp:true,botBalance:true,repBalance:true,cheatBalance:true}});
  return {opening,reward:{name:reward.name,icon:reward.icon,isLoss:reward.isLoss,rarity,rerolled:drawn.rerolled},caseName:selected.name,price:promo?0:(isBotCase?250:isRepCase?350:isCheatCase?150:selected.price),currency:isBotCase?'BOT':isRepCase?'REP':isCheatCase?'CHEAT':'POINTS',balance:user.balance,botBalance:user.botBalance,repBalance:user.repBalance,cheatBalance:user.cheatBalance,xp:user.xp};
 });
  const outcome=execution.value;
  if(!execution.replayed)void notifyAdminCaseDrop({player:req.user,caseName:outcome.caseName,reward:outcome.reward,price:outcome.price,currency:['BOT','REP','CHEAT'].includes(outcome.currency)?outcome.currency:'баллов',promoCode:code||null,openingId:outcome.opening?.id});
  res.status(201).json(outcome);
}catch(e){next(e)}});

router.post('/cases/:caseId/open-batch',auth,async(req,res,next)=>{try{
 const {count,requestId}=z.object({count:z.number().int().min(2).max(5),requestId:z.string().uuid().optional()}).parse(req.body||{});
  const execution=await idempotentCaseOpen(req.user.id,requestId,async tx=>{
  const selected=await tx.case.findFirst({where:{id:req.params.caseId,active:true},include:{rewards:{where:{active:true}}}});
  if(!selected)throw Object.assign(new Error('Кейс недоступен'),{status:404});
  if(selected.slug==='death-to-bots')throw Object.assign(new Error('Кейс «СМЕРТЬ БОТАМ» открывается по одному разу за 250 BOT.'),{status:400});
  if(selected.slug==='king-report')throw Object.assign(new Error('Кейс «КОРОЛЬ РЕПОРТА» открывается по одному разу за 350 REP.'),{status:400});
   if(selected.slug==='cheat-case')throw Object.assign(new Error('CHEAT CASE открывается по одному разу за 150 CHEAT.'),{status:400});
  if(selected.slug==='secret-case'){
   const totalOpenings=await tx.opening.count({where:{userId:req.user.id}});
   
  }
  const unitPrice=Number(selected.price);const totalPrice=unitPrice*count;
  if(!Number.isSafeInteger(unitPrice)||unitPrice<0||!Number.isSafeInteger(totalPrice))throw Object.assign(new Error('Некорректная стоимость кейса'),{status:503});
  const rewards=selected.rewards;const totalWeight=rewards.reduce((sum,reward)=>sum+reward.weight,0);
  if(!rewards.length||rewards.some(reward=>!Number.isSafeInteger(reward.weight)||reward.weight<0)||!Number.isSafeInteger(totalWeight)||totalWeight<=0||totalWeight>=2**48)throw Object.assign(new Error('У кейса пока нет корректно настроенных наград'),{status:503});
  const charged=await tx.user.updateMany({where:{id:req.user.id,balance:{gte:totalPrice}},data:{balance:{decrement:totalPrice}}});
  if(charged.count!==1)throw Object.assign(new Error('Недостаточно баллов для пакетного открытия'),{status:400});
  const results=[];
  for(let index=0;index<count;index++){
   const drawn=drawCaseReward(rewards),reward=drawn.reward;
   const rarity=rewardRarity(reward.weight,drawn.totalWeight,reward.isLoss);
   const snapshot={id:reward.id,name:reward.name,icon:reward.icon,isLoss:reward.isLoss,rarity,rerolled:drawn.rerolled};
   const opening=await tx.opening.create({data:{userId:req.user.id,caseId:selected.id,rewardSnapshot:snapshot}});
   await tx.walletTransaction.create({data:{userId:req.user.id,amount:-unitPrice,type:'case_open',note:'Пакетное открытие: '+selected.name,openingId:opening.id}});
   await creditPointsReward(tx,req.user.id,opening.id,snapshot,selected.name);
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

router.get('/leaderboard',auth,asyncRoute(async(req,res)=>{
 const leaders=await prisma.opening.groupBy({by:['userId'],_count:{_all:true},orderBy:{_count:{userId:'desc'}},take:10});
 const users=await prisma.user.findMany({where:{id:{in:leaders.map(row=>row.userId)}},select:{id:true,gameNick:true,position:true,xp:true}});
 const byId=new Map(users.map(user=>[user.id,user]));
 res.json({leaders:leaders.map((row,index)=>({rank:index+1,gameNick:byId.get(row.userId)?.gameNick||'Игрок',position:byId.get(row.userId)?.position||'',drops:row._count._all,xp:byId.get(row.userId)?.xp||0}))});
}));

export default router;
