import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { prisma } from '../db.js';
import { auth, hashToken, signAccess, signRefresh } from '../security.js';
const router = Router();
await prisma.$executeRaw`ALTER TABLE "User" ADD COLUMN IF NOT EXISTS mp_balance INTEGER NOT NULL DEFAULT 0`;
await prisma.$executeRaw`CREATE TABLE IF NOT EXISTS site_presence (user_id TEXT PRIMARY KEY REFERENCES \"User\"(id) ON DELETE CASCADE, page TEXT NOT NULL DEFAULT 'Главная', last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
router.post('/presence',auth,async(req,res,next)=>{try{const page=z.string().trim().min(1).max(80).parse(req.body?.page||'Главная');await prisma.$executeRaw`INSERT INTO site_presence (user_id,page,last_seen) VALUES (${req.user.id},${page},NOW()) ON CONFLICT (user_id) DO UPDATE SET page=EXCLUDED.page,last_seen=NOW()`;res.json({ok:true})}catch(e){next(e)}});
const passwordSchema = z.string().min(10).max(128);
const issue = async (user,res) => {
  const accessToken = signAccess(user), refreshToken = signRefresh(user);
  const decoded = jwt.decode(refreshToken);
  await prisma.refreshToken.create({ data:{ tokenHash:hashToken(refreshToken), userId:user.id, expiresAt:new Date(decoded.exp*1000) } });
  res.json({ accessToken, refreshToken, user:{ id:user.id,email:user.email,gameNick:user.gameNick,position:user.position,role:user.role,balance:user.balance,kfBalance:user.kfBalance,botBalance:user.botBalance,repBalance:user.repBalance,cheatBalance:user.cheatBalance,mpBalance:user.mpBalance } });
};
router.post('/register', async (req,res,next) => { try {
  const data = z.object({
    gameNick:z.string().regex(/^[A-Za-z0-9]+_[A-Za-z0-9]+$/).max(32),
    position:z.string().trim().min(2).max(80),
    password:passwordSchema
  }).parse(req.body);
  const passwordHash = await bcrypt.hash(data.password,12);
  const user = await prisma.user.create({ data:{ gameNick:data.gameNick, position:data.position, passwordHash } });
  await issue(user,res);
} catch(e) { if(e.code==='P2002') return res.status(409).json({error:'Такой Nick_Name уже зарегистрирован'}); next(e); } });
router.post('/login', async (req,res,next) => { try {
  const data = z.object({gameNick:z.string().trim().min(1).max(32).optional(),identifier:z.string().trim().min(1).max(254).optional(),password:passwordSchema}).refine(v=>Boolean(v.gameNick||v.identifier)).parse(req.body);
  let user = data.gameNick ? await prisma.user.findUnique({where:{gameNick:data.gameNick}}) : null;
  // Email sign-in is retained only for the separate administrator panel.
  if(!user && data.identifier) user = await prisma.user.findFirst({where:{email:data.identifier.toLowerCase(),role:'admin'}});
  if(!user || !(await bcrypt.compare(data.password,user.passwordHash))) return res.status(401).json({error:'Неверный Nick_Name или пароль'});
  await issue(user,res);
} catch(e){next(e)} });
router.post('/refresh', async (req,res,next) => { try {
  const token = z.string().min(20).parse(req.body.refreshToken);
  const payload = jwt.verify(token,process.env.JWT_REFRESH_SECRET);
  const saved = await prisma.refreshToken.findUnique({where:{tokenHash:hashToken(token)},include:{user:true}});
  if(!saved || saved.userId!==payload.sub || saved.expiresAt < new Date()) return res.status(401).json({error:'Refresh token недействителен'});
  const consumed = await prisma.refreshToken.deleteMany({where:{id:saved.id,tokenHash:hashToken(token)}});
  if(consumed.count!==1) return res.status(401).json({error:'Refresh token уже использован'});
  await issue(saved.user,res);
} catch(e){ if(e.name==='JsonWebTokenError'||e.name==='TokenExpiredError') return res.status(401).json({error:'Refresh token недействителен'}); next(e); } });
router.post('/logout', async (req,res) => { const token=req.body?.refreshToken; if(token) await prisma.refreshToken.deleteMany({where:{tokenHash:hashToken(String(token))}}); res.json({ok:true}); });
router.get('/me',auth,(req,res)=>res.json({user:req.user}));
export default router;
