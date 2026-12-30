import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prisma } from './db.js';
import authRoutes from './routes/auth.js';
import gameRoutes from './routes/game.js';
import adminRoutes from './routes/admin.js';
import kfShopRoutes from './routes/kf-shop.js';
import { startTelegramBot } from './telegram.js';

for (const key of ['DATABASE_URL','JWT_ACCESS_SECRET','JWT_REFRESH_SECRET']) {
  if (!process.env[key]) throw new Error(`Missing env ${key}`);
}
if (process.env.JWT_ACCESS_SECRET.length < 32 || process.env.JWT_REFRESH_SECRET.length < 32) {
  throw new Error('JWT secrets must be at least 32 characters');
}

const app = express();
// Serialize PostgreSQL BIGINT values from raw queries as JSON-safe strings.
app.set('json replacer', (_key, value) => typeof value === 'bigint' ? value.toString() : value);
const serverDir = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(serverDir, '../public');
const frontendDir = path.join(serverDir, '../../frontend');
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: { directives: { connectSrc: ["'self'", 'https://admins-case-tula-api.onrender.com'] } } }));
// Normalize configured and incoming origins consistently (scheme + host + port).
// Keep an explicit allowlist: never use "*" for an authenticated game API.
function normalizeOrigin(value) {
  try {
    const parsed = new URL(value);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}
const configuredOrigins = (process.env.FRONTEND_ORIGINS || '')
  .split(',')
  .map(value => value.trim())
  .filter(Boolean);
const trustedFrontendOrigins = ['https://nightshift-case-arena.onrender.com'];
const allowedOrigins = new Set([...configuredOrigins, ...trustedFrontendOrigins].map(normalizeOrigin).filter(Boolean));
const invalidOrigins = configuredOrigins.filter(value => !normalizeOrigin(value));
if (invalidOrigins.length) {
  console.warn(`Ignoring ${invalidOrigins.length} invalid FRONTEND_ORIGINS entr(y/ies)`);
}
if (!allowedOrigins.size) {
  console.error('FRONTEND_ORIGINS is empty: browser requests with an Origin header will be rejected');
}
app.use(cors({
  origin(origin, callback) {
    // Requests without Origin are server-to-server/health checks and remain allowed.
    if (!origin) return callback(null, true);
    const normalized = normalizeOrigin(origin);
    if (normalized && allowedOrigins.has(normalized)) return callback(null, true);
    const error = new Error('Origin not allowed');
    error.status = 403;
    console.warn('CORS rejected request origin:', origin);
    return callback(error);
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  optionsSuccessStatus: 204,
  maxAge: 600
}));
app.use(express.static(publicDir, { index: false }));
app.use(express.static(frontendDir));
app.use(express.json({ limit: '32kb' }));
app.get('/health', async (_req,res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true, service: 'admins-case-api', database: 'connected' });
  } catch (error) {
    console.error('Health check database failure:', error);
    res.status(503).json({ ok: false, service: 'admins-case-api', database: 'unavailable' });
  }
});
app.use('/api', rateLimit({ windowMs: 15*60*1000, limit: 300, standardHeaders: true, legacyHeaders: false }));
app.use('/api/auth', rateLimit({ windowMs: 15*60*1000, limit: 20, standardHeaders: true, legacyHeaders: false }), authRoutes);
app.use('/api', gameRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/kf-shop', kfShopRoutes);
app.use((err,_req,res,_next) => {
  if (err instanceof z.ZodError) return res.status(400).json({ error: 'Проверьте введённые данные', details: err.issues.map(i => ({ path: i.path, message: i.message })) });
  if (err?.message === 'Origin not allowed') return res.status(403).json({ error: 'Запрос с этого адреса не разрешён. Проверьте FRONTEND_ORIGINS.' });
  if (err?.code === 'P2002') return res.status(409).json({ error: 'Такая запись уже существует' });
  if (err?.code === 'P2025') return res.status(404).json({ error: 'Запись не найдена' });
  console.error(err);
  return res.status(err.status || 500).json({ error: err.status ? err.message : 'Внутренняя ошибка сервера' });
});
const port = Number(process.env.PORT || 3000);
// Bind all interfaces so cloud hosts and containers can reach the API.
const server = app.listen(port, '0.0.0.0', () => console.log(`API listening on port ${port}`));
const telegramBot = startTelegramBot();
async function shutdown() {
  telegramBot.stop();
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
