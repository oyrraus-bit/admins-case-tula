import { Router } from 'express';
import { z } from 'zod';
import { randomInt } from 'node:crypto';
import { prisma } from '../db.js';
import { auth } from '../security.js';
const router = Router();
router.get('/cases', async (_req,res) => {
  const cases=await prisma.case.findMany({where:{active:true},include:{rewards:{where:{active:true},select:{id:true,name:true,icon:true,weight:true,isLoss:true}}},orderBy:{createdAt:'asc'}});
  res.json({cases:cases.map(c=>({...c,rewards:c.rewards.map(r=>({...r,weight:undefined}))}))});
});
router.get('/history',auth,async(req,res)=>{
  const history=await prisma.opening.findMany({where:{userId:req.user.id},include:{case:{select:{name:true}}},orderBy:{createdAt:'desc'},take:50});
  res.json({history});
});
router.post('/promos/validate',auth,async(req,res,next)=>{try{
  const {code,caseId}=z.object({code:z.string().trim().min(3).max(32),caseId:z.string().min(1)}).parse(req.body);
  const promo=await prisma.promoCode.findUnique({where:{code:code.toUpperCase()},include:{case:true}});
  if(!promo||!promo.active||promo.caseId!==caseId||(promo.expiresAt&&promo.expiresAt<new Date())||promo.uses>=promo.maxUses) return res.status(400).json({error:'Промокод недействителен или не подходит к этому кейсу'});
  const used=await prisma.promoRedemption.findUnique({where:{promoId_userId:{promoId:promo.id,userId:req.user.id}}});
  if(used) return res.status(409).json({error:'Этот промокод уже использован вашим аккаунтом'});
  res.json({valid:true,case:{id:promo.case.id,name:promo.case.name}});
}catch(e){next(e)}});
router.post('/cases/:caseId/open',auth,async(req,res,next)=>{try{
  const {code}=z.object({code:z.string().trim().min(3).max(32)}).parse(req.body);
  const outcome=await prisma.$transaction(async tx=>{
    const promo=await tx.promoCode.findUnique({where:{code:code.toUpperCase()},include:{case:{include:{rewards:{where:{active:true}}}}}});
    if(!promo||!promo.active||promo.caseId!==req.params.caseId||(promo.expiresAt&&promo.expiresAt<new Date())) throw Object.assign(new Error('Промокод недействителен'),{status:400});
    const redemption=await tx.promoRedemption.findUnique({where:{promoId_userId:{promoId:promo.id,userId:req.user.id}}});
    if(redemption) throw Object.assign(new Error('Промокод уже использован'),{status:409});
    const used=await tx.promoCode.updateMany({where:{id:promo.id,active:true,uses:{lt:promo.maxUses}},data:{uses:{increment:1}}});
    if(used.count!==1) throw Object.assign(new Error('Лимит использований промокода исчерпан'),{status:409});
    const rewards=promo.case.rewards; const total=rewards.reduce((s,r)=>s+r.weight,0);
    if(!rewards.length||rewards.some(r=>!Number.isSafeInteger(r.weight)||r.weight<0)||total<=0) throw Object.assign(new Error('У кейса пока нет корректно настроенных наград'),{status:503});
    let roll=randomInt(total), reward=rewards[rewards.length-1];
    for(const r of rewards){if(roll<r.weight){reward=r;break;}roll-=r.weight;}
    await tx.promoRedemption.create({data:{promoId:promo.id,userId:req.user.id}});
    const opening=await tx.opening.create({data:{userId:req.user.id,caseId:promo.caseId,promoCode:promo.code,rewardSnapshot:{id:reward.id,name:reward.name,icon:reward.icon,isLoss:reward.isLoss}}});
    return {opening,reward:{name:reward.name,icon:reward.icon,isLoss:reward.isLoss},caseName:promo.case.name};
  },{isolationLevel:'Serializable'});
  res.status(201).json(outcome);
}catch(e){next(e)}});
export default router;
