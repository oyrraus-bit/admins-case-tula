import { Router } from 'express';
import { randomInt, randomUUID } from 'node:crypto';
import { prisma } from '../db.js';
import { auth } from '../security.js';
import { notifyAdminKfShopPurchase } from '../telegram.js';

const router = Router();
const asyncRoute = handler => (req,res,next) => Promise.resolve(handler(req,res,next)).catch(next);
const MOSCOW_DAY = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const PRODUCTS = {
  remove_warning:{name:'Снять предупреждение',cost:17,kind:'manual',icon:'🛡️'},
  remove_reprimand:{name:'Снять выговор',cost:22,kind:'manual',icon:'📄'},
  conversion_100:{name:'Конвертация 100 баллов в 500 000 ИВ',cost:100,kind:'manual',icon:'💱'},
  roulette_1:{name:'Рулетка №1 · Испытай удачу',cost:30,kind:'roulette',icon:'🎡'},
  roulette_2:{name:'Рулетка №2 · Балловая',cost:20,kind:'roulette',icon:'🪙'},
  roulette_3:{name:'Рулетка №3 · ИВ',cost:40,kind:'roulette',icon:'💰'}
};
const OUTCOMES = {
 roulette_1:[
  {key:'double_balance',name:'Удвоение имеющихся баллов',icon:'✨',kind:'points_double'},
  {key:'immunity_warning',name:'Иммунитет на предупреждение',icon:'🛡️',kind:'manual'},
  {key:'immunity_reprimand',name:'Иммунитет на выговор',icon:'📄',kind:'manual'},
  {key:'norm_free_2_days',name:'Освобождение от нормы на 2 дня',icon:'📅',kind:'manual'},
  {key:'norm_points_x2',name:'Баллы от нормы ×2',icon:'⚡',kind:'manual'},
  {key:'iv_1m',name:'1 000 000 ИВ',icon:'💰',kind:'manual'}
 ],
 roulette_2:[10,20,30,40,50].map(n=>({key:'points_'+n,name:n+' баллов',icon:'🪙',kind:'points',amount:n})),
 roulette_3:[100000,300000,500000,750000,1000000].map(n=>({key:'iv_'+n,name:n.toLocaleString('ru-RU')+' ИВ',icon:'💰',kind:'manual',amount:n}))
};
await prisma.$executeRawUnsafe('ALTER TABLE "User" ADD COLUMN IF NOT EXISTS kf_balance INTEGER NOT NULL DEFAULT 0');
await prisma.$executeRawUnsafe("CREATE TABLE IF NOT EXISTS kf_wallet_transactions (id BIGSERIAL PRIMARY KEY,user_id TEXT NOT NULL REFERENCES \"User\"(id) ON DELETE CASCADE,amount INTEGER NOT NULL,type TEXT NOT NULL,note TEXT NOT NULL DEFAULT '',created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS kf_shop_purchases (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
 product_key TEXT NOT NULL,
 product_name TEXT NOT NULL,
 cost INTEGER NOT NULL,
 reward JSONB NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending',
 day_key VARCHAR(10) NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 request_id TEXT
)`);
await prisma.$executeRawUnsafe('ALTER TABLE kf_shop_purchases ADD COLUMN IF NOT EXISTS request_id TEXT');
await prisma.$executeRawUnsafe('CREATE UNIQUE INDEX IF NOT EXISTS kf_shop_purchases_request_idx ON kf_shop_purchases(user_id, request_id) WHERE request_id IS NOT NULL');
await prisma.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS kf_shop_purchases_user_day_idx ON kf_shop_purchases(user_id, product_key, day_key)');
const serializable = async work => {
 for(let attempt=0;;attempt++){
  try{return await prisma.$transaction(work,{isolationLevel:'Serializable'})}
  catch(error){if(error?.code!=='P2034'||attempt>=3)throw error;await new Promise(resolve=>setTimeout(resolve,50*(attempt+1)))}
 }
};
const findReplay = async (userId,requestId) => {
 const rows=await prisma.$queryRawUnsafe('SELECT id,product_key AS "productKey",product_name AS "productName",cost,reward,status,day_key AS day FROM kf_shop_purchases WHERE user_id=$1 AND request_id=$2 LIMIT 1',userId,requestId);
 if(!rows.length)return null;
 const current=await prisma.user.findUnique({where:{id:userId},select:{kfBalance:true}});
 return {...rows[0],credited:0,balance:current?.kfBalance??0,replayed:true};
};
router.use(auth);
router.get('/catalog',asyncRoute(async(req,res)=>{
 const day=MOSCOW_DAY();
 const counts=await prisma.$queryRawUnsafe('SELECT product_key AS key,COUNT(*)::int AS used FROM kf_shop_purchases WHERE user_id=$1 AND day_key=$2 GROUP BY product_key',req.user.id,day);
 const used=Object.fromEntries(counts.map(row=>[row.key,Number(row.used)]));
 const unlimited=req.user.gameNick==='Persona_Sowage';
 res.json({day,products:Object.entries(PRODUCTS).map(([key,p])=>({key,...p,limits:p.kind==='roulette'?(unlimited?null:3):null,unlimited:unlimited&&p.kind==='roulette',usedToday:used[key]||0,outcomes:OUTCOMES[key]||[]}))});
}));
router.get('/purchases',asyncRoute(async(req,res)=>{
 const rows=await prisma.$queryRawUnsafe('SELECT id,product_key AS "productKey",product_name AS "productName",cost,reward,status,created_at AS "createdAt" FROM kf_shop_purchases WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100',req.user.id);
 res.json({purchases:rows});
}));
router.post('/purchase',asyncRoute(async(req,res)=>{
 if(req.user.role!=='kf'&&req.user.role!=='admin')return res.status(403).json({error:'Покупать в магазине могут только кураторы форума'});
 const key=String(req.body?.productKey||'');
 const requestId=String(req.body?.requestId||'');
 if(!/^[a-zA-Z0-9_-]{8,80}$/.test(requestId))return res.status(400).json({error:'Некорректный идентификатор покупки. Обновите страницу и попробуйте снова.'});
 const product=PRODUCTS[key];
 if(!product)return res.status(400).json({error:'Такого товара нет в магазине'});
 const replay=await findReplay(req.user.id,requestId);
 if(replay)return res.status(200).json(replay);
 const day=MOSCOW_DAY();
 let result;
 try{
  result=await serializable(async tx=>{
   const previous=await tx.$queryRawUnsafe('SELECT id,product_key AS "productKey",product_name AS "productName",cost,reward,status,day_key AS day FROM kf_shop_purchases WHERE user_id=$1 AND request_id=$2 LIMIT 1',req.user.id,requestId);
   if(previous.length){
    const current=await tx.user.findUnique({where:{id:req.user.id},select:{kfBalance:true}});
    return {...previous[0],credited:0,balance:current?.kfBalance??0,replayed:true};
   }
   const user=await tx.user.findUnique({where:{id:req.user.id},select:{id:true,kfBalance:true}});
   if(!user)throw Object.assign(new Error('Аккаунт не найден'),{status:404});
   if(user.kfBalance<product.cost)throw Object.assign(new Error('Недостаточно баллов КФ'),{status:400});
   if(product.kind==='roulette'&&req.user.gameNick!=='Persona_Sowage'){
    const count=await tx.$queryRawUnsafe('SELECT COUNT(*)::int AS count FROM kf_shop_purchases WHERE user_id=$1 AND product_key=$2 AND day_key=$3',user.id,key,day);
    if(Number(count[0]?.count||0)>=3)throw Object.assign(new Error('Лимит: не более 3 рулеток этого вида за календарный день (МСК)'),{status:429});
   }
   const outcome=product.kind==='roulette'?OUTCOMES[key][randomInt(OUTCOMES[key].length)]:{key,name:product.name,icon:product.icon,kind:'manual'};
   const newBalance=user.kfBalance-product.cost;
   await tx.user.update({where:{id:user.id},data:{kfBalance:newBalance}});
   await tx.$executeRawUnsafe('INSERT INTO kf_wallet_transactions (user_id,amount,type,note) VALUES ($1,$2,$3,$4)',user.id,-product.cost,'kf_shop_purchase','Магазин КФ: '+product.name);
   let status='pending',credited=0;
   if(outcome.kind==='points'){
    credited=outcome.amount;
    await tx.user.update({where:{id:user.id},data:{kfBalance:{increment:credited}}});
    await tx.$executeRawUnsafe('INSERT INTO kf_wallet_transactions (user_id,amount,type,note) VALUES ($1,$2,$3,$4)',user.id,credited,'kf_roulette_reward','Рулетка №2: '+outcome.name);
    status='completed';
   }else if(outcome.kind==='points_double'){
    credited=newBalance;
    if(credited>0){
     await tx.user.update({where:{id:user.id},data:{kfBalance:{increment:credited}}});
     await tx.$executeRawUnsafe('INSERT INTO kf_wallet_transactions (user_id,amount,type,note) VALUES ($1,$2,$3,$4)',user.id,credited,'kf_roulette_reward','Рулетка №1: удвоение баланса');
    }
    status='completed';
   }
   const id='kf_'+randomUUID();
   await tx.$executeRawUnsafe('INSERT INTO kf_shop_purchases (id,user_id,product_key,product_name,cost,reward,status,day_key,request_id) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9)',id,user.id,key,product.name,product.cost,JSON.stringify(outcome),status,day,requestId);
   const finalUser=await tx.user.findUnique({where:{id:user.id},select:{kfBalance:true}});
   return {id,productKey:key,productName:product.name,cost:product.cost,reward:outcome,status,credited,balance:finalUser.kfBalance,day,replayed:false};
  });
 }catch(error){
  const uniqueViolation=error?.code==='P2002'||(error?.code==='P2010'&&error?.meta?.code==='23505');
  if(!uniqueViolation)throw error;
  result=await findReplay(req.user.id,requestId);
  if(!result)throw error;
 }
 if(!result.replayed){
  const player=await prisma.user.findUnique({where:{id:req.user.id},select:{id:true,gameNick:true}});
  await notifyAdminKfShopPurchase({player,purchase:result});
 }
 res.status(result.replayed?200:201).json(result);
}));
export default router;
