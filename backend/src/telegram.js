import { prisma } from './db.js';

const API = 'https://api.telegram.org';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const escapeHtml = value => String(value ?? '').replace(/[&<>"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch]));

export function startTelegramBot() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    console.log('Telegram bot disabled: TELEGRAM_BOT_TOKEN is not configured');
    return { stop() {} };
  }

  let stopped = false;
  let offset = 0;
  let polling = false;
  const admins = new Set((process.env.TELEGRAM_ADMIN_IDS || '').split(',').map(x => x.trim()).filter(Boolean));
  const isAdmin = id => admins.has(String(id || ''));
  const call = async (method, body = {}) => {
    const response = await fetch(`${API}/bot${token}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(35000)
    });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.description || `Telegram API ${response.status}`);
    return data.result;
  };
  const send = (chatId, text) => call('sendMessage', {
    chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true
  });
  const adminOnly = async (chatId, telegramId) => {
    if (isAdmin(telegramId)) return true;
    await send(chatId, '⛔ Эта команда доступна только администраторам.');
    return false;
  };

  async function handle(message) {
    if (!message?.text || !message.chat?.id) return;
    const chatId = message.chat.id;
    const telegramId = String(message.from?.id || '');
    const [command] = message.text.trim().split(/\s+/, 1);
    const cmd = command.split('@')[0].toLowerCase();

    if (cmd === '/start') {
      return send(chatId,
        '🌙 <b>NIGHTSHIFT CASE ARENA</b>\n\nБот проекта подключён. Получай статистику и следи за активностью прямо здесь.\n\n/help — все команды\n/id — ваш Telegram ID\n/cases — доступные кейсы');
    }
    if (cmd === '/help') {
      return send(chatId,
        '📡 <b>КОМАНДЫ NIGHTSHIFT</b>\n\n/start — запуск бота\n/help — помощь\n/id — ваш Telegram ID\n/cases — список активных кейсов\n\n<b>АДМИНИСТРАТОРУ</b>\n/status — состояние сервера и БД\n/stats — расширенная статистика за 24 часа\n/recent — последние 5 открытий\n/promos — активные промокоды');
    }
    if (cmd === '/id') {
      return send(chatId, `Ваш Telegram ID: <code>${escapeHtml(telegramId)}</code>\nДля назначения администратором передайте этот ID владельцу проекта.`);
    }
    if (cmd === '/cases') {
      const cases = await prisma.case.findMany({
        where: { active: true }, select: { name: true, icon: true, price: true },
        orderBy: { createdAt: 'asc' }, take: 30
      });
      if (!cases.length) return send(chatId, '🎁 Сейчас нет активных кейсов.');
      const lines = cases.map(c => `${escapeHtml(c.icon)} <b>${escapeHtml(c.name)}</b> — ${Number(c.price).toLocaleString('ru-RU')} 🪙`);
      return send(chatId, `🎁 <b>АКТИВНЫЕ КЕЙСЫ (${cases.length})</b>\n\n${lines.join('\n')}`);
    }
    if (cmd === '/status') {
      if (!await adminOnly(chatId, telegramId)) return;
      await prisma.$queryRaw`SELECT 1`;
      const [users, cases, openings] = await Promise.all([
        prisma.user.count(), prisma.case.count({ where: { active: true } }), prisma.opening.count()
      ]);
      return send(chatId, `🟢 <b>СЕРВЕР РАБОТАЕТ</b>\nБаза данных: подключена\nПользователей: <b>${users}</b>\nАктивных кейсов: <b>${cases}</b>\nВсего открытий: <b>${openings}</b>`);
    }
    if (cmd === '/stats') {
      if (!await adminOnly(chatId, telegramId)) return;
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const [users, activeCases, allOpenings, dayOpenings, dayUsers, promoRows] = await Promise.all([
        prisma.user.count(),
        prisma.case.count({ where: { active: true } }),
        prisma.opening.count(),
        prisma.opening.count({ where: { createdAt: { gte: since } } }),
        prisma.user.count({ where: { createdAt: { gte: since } } }),
        prisma.promoCode.findMany({ where: { active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, select: { uses: true, maxUses: true } })
      ]);
      const activePromos = promoRows.filter(p => p.uses < p.maxUses).length;
      return send(chatId,
        '📊 <b>NIGHTSHIFT — СТАТИСТИКА</b>\n\n' +
        `👥 Пользователей всего: <b>${users}</b>\n🆕 Регистраций за 24 ч: <b>${dayUsers}</b>\n🎁 Активных кейсов: <b>${activeCases}</b>\n\n' +
        `🎰 Открытий за 24 ч: <b>${dayOpenings}</b>\n📦 Открытий всего: <b>${allOpenings}</b>\n🎟 Активных промокодов: <b>${activePromos}</b>`
      );
    }
    if (cmd === '/recent') {
      if (!await adminOnly(chatId, telegramId)) return;
      const rows = await prisma.opening.findMany({
        take: 5, orderBy: { createdAt: 'desc' },
        select: {
          createdAt: true, rewardSnapshot: true,
          user: { select: { gameNick: true } },
          case: { select: { name: true } }
        }
      });
      if (!rows.length) return send(chatId, '📭 Открытий пока нет.');
      const lines = rows.map((row, i) => {
        const reward = row.rewardSnapshot || {};
        const nick = row.user?.gameNick || 'Игрок';
        const date = new Date(row.createdAt).toLocaleString('ru-RU', { timeZone: 'Europe/Warsaw', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        return `${i + 1}. ${escapeHtml(nick)} — ${escapeHtml(row.case.name)}\n   ${escapeHtml(reward.icon || '🎁')} ${escapeHtml(reward.name || 'Приз')} · <i>${date}</i>`;
      });
      return send(chatId, `🕘 <b>ПОСЛЕДНИЕ 5 ОТКРЫТИЙ</b>\n\n${lines.join('\n\n')}`);
    }
    if (cmd === '/promos') {
      if (!await adminOnly(chatId, telegramId)) return;
      const now = new Date();
      const promoRows = await prisma.promoCode.findMany({
        where: { active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        include: { case: { select: { name: true } } },
        orderBy: { createdAt: 'desc' }, take: 50
      });
      const promos = promoRows.filter(p => p.uses < p.maxUses).slice(0, 20);
      if (!promos.length) return send(chatId, '🎟 Активных промокодов нет.');
      const lines = promos.map(p => {
        const expiry = p.expiresAt ? new Date(p.expiresAt).toLocaleDateString('ru-RU', { timeZone: 'Europe/Warsaw' }) : 'без срока';
        return `<code>${escapeHtml(p.code)}</code> — ${p.uses}/${p.maxUses}\n   ${escapeHtml(p.case.name)} · до ${expiry}`;
      });
      return send(chatId, `🎟 <b>АКТИВНЫЕ ПРОМОКОДЫ (${promos.length})</b>\n\n${lines.join('\n\n')}`);
    }
    if (cmd.startsWith('/')) return send(chatId, 'Неизвестная команда. Отправьте /help.');
  }

  async function poll() {
    if (polling || stopped) return;
    polling = true;
    try {
      const updates = await call('getUpdates', { offset, timeout: 25, allowed_updates: ['message'] });
      for (const update of updates) {
        offset = update.update_id + 1;
        try { await handle(update.message); }
        catch (error) { console.error('Telegram update handler failed:', error.message); }
      }
    } catch (error) {
      if (!stopped) {
        console.error('Telegram polling error:', error.message);
        await sleep(4000);
      }
    } finally {
      polling = false;
      if (!stopped) setImmediate(poll);
    }
  }

  call('deleteWebhook', { drop_pending_updates: false })
    .then(() => call('getMe'))
    .then(me => {
      console.log(`Telegram bot connected: @${me.username}`);
      poll();
    })
    .catch(error => console.error('Telegram bot startup failed:', error.message));

  return { stop() { stopped = true; } };
}
