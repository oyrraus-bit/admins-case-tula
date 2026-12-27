import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { prisma } from '../db.js';
import { auth, hashToken, signAccess, signRefresh } from '../security.js';
const router = Router();
const credentials = z.object({ email:z.string().email().max(254), password:z.string().min(10).max(128) });
const issue = async (user,res) => {
  const accessToken = signAccess(user), refreshToken = signRefresh(user);
  const decoded = jwt.decode(refreshToken);
  await prisma.refreshToken.create({ data:{ tokenHash:hashToken(refreshToken), userId:user.id, expiresAt:new Date(decoded.exp*1000) } });
  res.json({ accessToken, refreshToken, user:{ id:user.id,email:user.email,gameNick:user.gameNick,role:user.role,balance:user.balance } });
};
router.post('/register', async (req,res,next) => { try {
  const data = credentials.extend({ gameNick:z.string().regex(/^[A-Za-z0-9]+_[A-Za-z0-9]+$/).max(32) }).parse(req.body);
  const passwordHash = await bcrypt.hash(data.password,12);
  const user = await prisma.user.create({ data:{ email:data.email.toLowerCase(), passwordHash, gameNick:data.gameNick } });
  await issue(user,res);
} catch(e) { if(e.code==='P2002') return res.status(409).json({error:'Email или игровой ник уже зарегистрирован'}); next(e); } });
router.post('/login', async (req,res,next) => { try {
  const data = credentials.parse(req.body); const user = await prisma.user.findUnique({where:{email:data.email.toLowerCase()}});
  if(!user || !(await bcrypt.compare(data.password,user.passwordHash))) return res.status(401).json({error:'Неверный email или пароль'});
  await issue(user,res);
} catch(e){next(e)} });
router.post('/refresh', async (req,res,next) => { try {
  const token = z.string().min(20).parse(req.body.refreshToken);
  const payload = jwt.verify(token,process.env.JWT_REFRESH_SECRET);
  const saved = await prisma.refreshToken.findUnique({where:{tokenHash:hashToken(token)},include:{user:true}});
  if(!saved || saved.userId!==payload.sub || saved.expiresAt < new Date()) return res.status(401).json({error:'Refresh token недействителен'});
  await prisma.refreshToken.delete({where:{id:saved.id}}); await issue(saved.user,res);
} catch(e){ if(e.name==='JsonWebTokenError'||e.name==='TokenExpiredError') return res.status(401).json({error:'Refresh token недействителен'}); next(e); } });
router.post('/logout', async (req,res) => { const token=req.body?.refreshToken; if(token) await prisma.refreshToken.deleteMany({where:{tokenHash:hashToken(String(token))}}); res.json({ok:true}); });
router.get('/me',auth,(req,res)=>res.json({user:req.user}));
export default router;
