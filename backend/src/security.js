import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { prisma } from './db.js';
export const hashToken = value => crypto.createHash('sha256').update(value).digest('hex');
export function signAccess(user) {
  return jwt.sign({ sub: user.id, role: user.role }, process.env.JWT_ACCESS_SECRET, { expiresIn: process.env.ACCESS_TOKEN_TTL || '15m' });
}
export function signRefresh(user) {
  return jwt.sign({ sub: user.id, typ: 'refresh' }, process.env.JWT_REFRESH_SECRET, { expiresIn: `${Number(process.env.REFRESH_TOKEN_DAYS || 30)}d` });
}
export async function auth(req,res,next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i,'');
  if (!token) return res.status(401).json({ error: 'Требуется авторизация' });
  let payload;
  try { payload = jwt.verify(token, process.env.JWT_ACCESS_SECRET); }
  catch { return res.status(401).json({ error: 'Сессия истекла или недействительна' }); }
  try {
    const user = await prisma.user.findUnique({ where: { id: payload.sub }, select: { id:true,email:true,gameNick:true,role:true,balance:true,kfBalance:true,botBalance:true,repBalance:true,cheatBalance:true } });
    if (!user) return res.status(401).json({ error: 'Аккаунт не найден' });
    req.user = user; return next();
  } catch (error) { return next(error); }
}
export const adminOnly = (req,res,next) => req.user?.role === 'admin' ? next() : res.status(403).json({ error: 'Недостаточно прав' });
