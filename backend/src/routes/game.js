import { Router } from 'express';
import { z } from 'zod';
import { randomInt } from 'node:crypto';
import { prisma } from '../db.js';
import { auth } from '../security.js';
const router = Router();

// Express 4 does not forward rejected async handlers to error middleware by itself.
const asyncRoute = handler => (req,res,next) => Promise.resolve(handler(req,res,next)).catch(next);
const rewardRarity = (weight,total,isLoss=false) => isLoss?'bomb':weight/total<=0.01?'legendary':weight/total<=0.05?'epic':weight/total<=0.15?'rare':'common';
const serializable = async work => { for(let attempt=0;;attempt++){try{return await prisma.$transaction(work,{isolationLevel:'Serializable'})}catch(error){if(error?.code!=='P2034'||attempt>=2)throw error;await new Promise(resolve=>setTimeout(resolve,40*(attempt+1)))}} };

router.get('/cases', asyncRoute(async (_req,res) => {
  const cases=await prisma.case.findMany({where:{active:true},include:{rewards:{where:{active:true},select:{id:true,name:true,icon:true,weight:true,isLoss:true}}},orderBy:{createdAt:'asc'}});
  res.json({cases:cases.map(c=>{const total=c.rewards.reduce((sum,r)=>sum+r.weight,0);return {...c,rewards:c.rewards.map(r=>({...r,weight:undefined,rarity:total>0?rewardRarity(r.weight,total,r.isLoss):'common'}))}})});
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
 const {code}=z.object({code:z.string().trim().min(3).max(32).optional()}).parse(req.body||{});
 const outcome=await serializable(async tx=>{
  const selected=await tx.case.findFirst({where:{id:req.params.caseId,active:true},include:{rewards:{where:{active:true}}}});
  if(!selected)throw Object.assign(new Error('Кейс недоступен'),{status:404});
  let promo=null;
  if(code){promo=await tx.promoCode.findUnique({where:{code:code.toUpperCase()}});
   if(!promo||!promo.active||promo.caseId!==selected.id||(promo.expiresAt&&promo.expiresAt<new Date()))throw Object.assign(new Error('Промокод недействителен'),{status:400});
   if(await tx.promoRedemption.findUnique({where:{promoId_userId:{promoId:promo.id,userId:req.user.id}}}))throw Object.assign(new Error('Промокод уже использован'),{status:409});
   const used=await tx.promoCode.updateMany({where:{id:promo.id,active:true,uses:{lt:promo.maxUses}},data:{uses:{increment:1}}});
   if(used.count!==1)throw Object.assign(new Error('Лимит использований промокода исчерпан'),{status:409});
  }else{
   const charged=await tx.user.updateMany({where:{id:req.user.id,balance:{gte:selected.price}},data:{balance:{decrement:selected.price}}});
   if(charged.count!==1)throw Object.assign(new Error('Недостаточно средств для открытия кейса'),{status:400});
  }
  const rewards=selected.rewards;const total=rewards.reduce((s,r)=>s+r.weight,0);
  if(!rewards.length||rewards.some(r=>!Number.isSafeInteger(r.weight)||r.weight<0)||!Number.isSafeInteger(total)||total<=0||total>=2**48)throw Object.assign(new Error('У кейса пока нет корректно настроенных наград'),{status:503});
  let roll=randomInt(total),reward=rewards[rewards.length-1];for(const r of rewards){if(roll<r.weight){reward=r;break;}roll-=r.weight;}
  const rarity=rewardRarity(reward.weight,total,reward.isLoss);
  if(promo)await tx.promoRedemption.create({data:{promoId:promo.id,userId:req.user.id}});
  const opening=await tx.opening.create({data:{userId:req.user.id,caseId:selected.id,promoCode:promo?.code??null,rewardSnapshot:{id:reward.id,name:reward.name,icon:reward.icon,isLoss:reward.isLoss,rarity}}});
  if(!promo)await tx.walletTransaction.create({data:{userId:req.user.id,amount:-selected.price,type:'case_open',note:'Открытие кейса: '+selected.name,openingId:opening.id}});
  const user=await tx.user.findUnique({where:{id:req.user.id},select:{balance:true}});
  return {opening,reward:{name:reward.name,icon:reward.icon,isLoss:reward.isLoss,rarity},caseName:selected.name,price:promo?0:selected.price,balance:user.balance};
 });
 res.status(201).json(outcome);
}catch(e){next(e)}});

router.post('/cases/:caseId/open-batch',auth,async(req,res,next)=>{try{
 const {count}=z.object({count:z.number().int().min(2).max(5)}).parse(req.body||{});
 const outcome=await serializable(async tx=>{
  const selected=await tx.case.findFirst({where:{id:req.params.caseId,active:true},include:{rewards:{where:{active:true}}}});
  if(!selected)throw Object.assign(new Error('Кейс недоступен'),{status:404});
  const unitPrice=Number(selected.price);const totalPrice=unitPrice*count;
  if(!Number.isSafeInteger(unitPrice)||unitPrice<0||!Number.isSafeInteger(totalPrice))throw Object.assign(new Error('Некорректная стоимость кейса'),{status:503});
  const rewards=selected.rewards;const totalWeight=rewards.reduce((sum,reward)=>sum+reward.weight,0);
  if(!rewards.length||rewards.some(reward=>!Number.isSafeInteger(reward.weight)||reward.weight<0)||!Number.isSafeInteger(totalWeight)||totalWeight<=0||totalWeight>=2**48)throw Object.assign(new Error('У кейса пока нет корректно настроенных наград'),{status:503});
  const charged=await tx.user.updateMany({where:{id:req.user.id,balance:{gte:totalPrice}},data:{balance:{decrement:totalPrice}}});
  if(charged.count!==1)throw Object.assign(new Error('Недостаточно средств для пакетного открытия'),{status:400});
  const results=[];
  for(let index=0;index<count;index++){
   let roll=randomInt(totalWeight),reward=rewards[rewards.length-1];
   for(const candidate of rewards){if(roll<candidate.weight){reward=candidate;break}roll-=candidate.weight}
   const rarity=rewardRarity(reward.weight,totalWeight,reward.isLoss);
   const snapshot={id:reward.id,name:reward.name,icon:reward.icon,isLoss:reward.isLoss,rarity};
   const opening=await tx.opening.create({data:{userId:req.user.id,caseId:selected.id,rewardSnapshot:snapshot}});
   await tx.walletTransaction.create({data:{userId:req.user.id,amount:-unitPrice,type:'case_open',note:'Пакетное открытие: '+selected.name,openingId:opening.id}});
   results.push({openingId:opening.id,...snapshot});
  }
  const user=await tx.user.findUnique({where:{id:req.user.id},select:{balance:true}});
  return {rewards:results,caseName:selected.name,count,totalPrice,balance:user.balance};
 });
 res.status(201).json(outcome);
}catch(error){next(error)}});
export default router;
