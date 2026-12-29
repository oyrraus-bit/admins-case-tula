import { randomUUID, randomBytes } from 'node:crypto';
import { prisma } from './db.js';

const API = 'https://api.telegram.org';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const escapeHtml = value => String(value ?? '').replace(/[&<>"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch]));

export async function notifyAdminCaseDrop({ player, caseName, reward, price = 0, currency = 'баллов', promoCode = null, openingId = null, batchIndex = null, batchCount = null }) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const admins = [...new Set((process.env.TELEGRAM_ADMIN_IDS || '').split(',').map(id => id.trim()).filter(Boolean))];
  if (!token || !admins.length) return;
  const safe = value => String(value ?? '').replace(/[&<>"]/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[ch]));
  const playerName = player?.gameNick || player?.email || 'Неизвестный игрок';
  const lines = [
    reward?.isLoss ? '🕳 <b>ПУСТОЕ ОТКРЫТИЕ</b>' : '🎉 <b>НОВЫЙ ВЫИГРЫШ</b>',
    '',
    '👤 Игрок: <b>' + safe(playerName) + '</b>',
    '🆔 Аккаунт: <code>' + safe(player?.id || '—') + '</code>',
    '🎁 Кейс: <b>' + safe(caseName || 'Кейс') + '</b>',
    (reward?.icon ? safe(reward.icon) + ' ' : '🏆 ') + 'Результат: <b>' + safe(reward?.name || 'Неизвестный приз') + '</b>',
    '💎 Редкость: <b>' + safe(reward?.rarity || '—') + '</b>',
    '💰 Цена: <b>' + Number(price || 0).toLocaleString('ru-RU') + ' ' + safe(currency) + '</b>'
  ];
  if (promoCode) lines.push('🎟 Промокод: <code>' + safe(promoCode) + '</code>');
  if (batchIndex && batchCount) lines.push('📦 Пакет: ' + batchIndex + '/' + batchCount);
  if (openingId) lines.push('🔖 Открытие: <code>' + safe(openingId) + '</code>');
  const text = lines.join('\n');
  await Promise.all(admins.map(async chatId => {
    try {
      const response = await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true }),
        signal: AbortSignal.timeout(10000)
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.description || 'Telegram notification failed');
    } catch (error) {
      console.error('Telegram admin case notification failed for', chatId, error.message);
    }
  }));
}


export function startTelegramBot() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    console.log('Telegram bot disabled: TELEGRAM_BOT_TOKEN is not configured');
    return { stop() {} };
  }

  let stopped = false;
  let offset = 0;
  let polling = false;
  const pollerId = randomUUID();
  const admins = new Set((process.env.TELEGRAM_ADMIN_IDS || '').split(',').map(x => x.trim()).filter(Boolean));
  const isAdmin = id => admins.has(String(id || ''));
  const kfLeaders = new Set(['1693725485']);
  const isKfManager = id => isAdmin(id) || kfLeaders.has(String(id || ''));
  const call = async (method, body = {}) => {
    const response = await fetch(`${API}/bot${token}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(35000)
    });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.description || `Telegram API ${response.status}`);
    return data.result;
  };
  const send = (chatId, text, extra = {}) => call('sendMessage', {
    chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra
  });
  const defaultWelcome = '🌙 <b>NIGHTSHIFT CASE ARENA</b>\n\nБот проекта подключён. Получай статистику и следи за активностью прямо здесь.';
  async function getWelcomeSettings() {
    const rows = await prisma.$queryRaw`SELECT key, value FROM bot_settings WHERE key IN ('welcome_text', 'welcome_button_text', 'welcome_button_url')`;
    return Object.fromEntries(rows.map(row => [row.key, row.value]));
  }
  async function sendWelcome(chatId, isPrivate = true) {
    const settings = await getWelcomeSettings();
    const text = settings.welcome_text
      ? '🌙 <b>NIGHTSHIFT CASE ARENA</b>\n\n' + escapeHtml(settings.welcome_text)
      : defaultWelcome;
    const reply_markup = settings.welcome_button_text && settings.welcome_button_url && isPrivate
      ? { keyboard: [[{ text: settings.welcome_button_text, web_app: { url: settings.welcome_button_url } }]], resize_keyboard: true, is_persistent: true }
      : undefined;
    return send(chatId, text, reply_markup ? { reply_markup } : {});
  }
  const adminOnly = async (chatId, telegramId) => {
    if (isAdmin(telegramId)) return true;
    await send(chatId, '⛔ Эта команда доступна только администраторам.');
    return false;
  };

  // Personal administrator case grants: codes can only be redeemed by the selected game account.
  const grantsReady = prisma.$executeRaw`CREATE TABLE IF NOT EXISTS admin_case_grants (id BIGSERIAL PRIMARY KEY, promo_id TEXT NOT NULL UNIQUE REFERENCES "PromoCode"(id) ON DELETE CASCADE, code TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE, granted_by TEXT NOT NULL, claimed_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;

  async function giveCases(chatId, telegramId, parts) {
    if (!await adminOnly(chatId, telegramId)) return;
    await grantsReady;
    const nick = String(parts[1] || '').trim();
    const slug = String(parts[2] || '').trim().toLowerCase();
    const count = Number(parts[3] || 1);
    if (!nick || !/^[a-z0-9-]{2,64}$/.test(slug) || !Number.isInteger(count) || count < 1 || count > 20) return send(chatId, 'Формат: <code>/givecase ИгровойНик slug количество</code>\nПример: <code>/givecase Player_Nick secret-case 2</code>\nКоличество: от 1 до 20.');
    const [user, selected] = await Promise.all([
      prisma.user.findFirst({ where: { gameNick: { equals: nick, mode: 'insensitive' } }, select: { id: true, gameNick: true } }),
      prisma.case.findFirst({ where: { slug, active: true }, select: { id: true, slug: true, name: true } })
    ]);
    if (!user) return send(chatId, '❌ Игрок с таким игровым ником не найден.');
    if (!selected) return send(chatId, '❌ Активный кейс с таким slug не найден. Посмотри список: /cases');
    const codes = [];
    await prisma.$transaction(async tx => {
      for (let i = 0; i < count; i++) {
        const code = 'NS-' + randomBytes(6).toString('hex').toUpperCase();
        const promo = await tx.promoCode.create({ data: { code, caseId: selected.id, maxUses: 1 } });
        await tx.$executeRaw`INSERT INTO admin_case_grants (promo_id, code, user_id, granted_by) VALUES (${promo.id}, ${code}, ${user.id}, ${telegramId})`;
        codes.push(code);
      }
    });
    const lines = codes.map((code, i) => (i + 1) + '. <code>' + escapeHtml(code) + '</code>');
    return send(chatId, '✅ <b>КЕЙСЫ ВЫДАНЫ</b>\n\n👤 Игрок: <b>' + escapeHtml(user.gameNick || nick) + '</b>\n🎁 Кейс: <b>' + escapeHtml(selected.name) + '</b>\n📦 Количество: <b>' + count + '</b>\n\n🎟 <b>Персональные коды:</b>\n' + lines.join('\n') + '\n\nКоды можно активировать только аккаунтом указанного игрока. Баллы не списываются.');
  }
  async function kfManagerOnly(chatId, telegramId) {
    if (isKfManager(telegramId)) return true;
    await send(chatId, '⛔ Команды выдачи доступны только руководителям КФ.');
    return false;
  }

  async function givePoints(chatId, telegramId, parts) {
    if (!await kfManagerOnly(chatId, telegramId)) return;
    const nick = String(parts[1] || '').trim();
    const amount = Number(parts[2]);
    if (!nick || !Number.isSafeInteger(amount) || amount < 1 || amount > 100000000) return send(chatId, 'Формат: <code>/givepoints ИгровойНик Количество</code>\nПример: <code>/givepoints Player_Nick 50</code>\nМожно выдать от 1 до 100 000 000 баллов.');
    const user = await prisma.user.findFirst({ where: { gameNick: { equals: nick, mode: 'insensitive' } }, select: { id: true, gameNick: true } });
    if (!user) return send(chatId, '❌ Игрок с таким игровым ником не найден.');
    const updated = await prisma.$transaction(async tx => {
      const result = await tx.user.update({ where: { id: user.id }, data: { balance: { increment: amount } }, select: { balance: true } });
      await tx.walletTransaction.create({ data: { userId: user.id, amount, type: 'kf_leader_grant', note: 'Выдача руководителем КФ через Telegram (' + telegramId + ')' } });
      await tx.$executeRawUnsafe('INSERT INTO kf_leader_actions (telegram_id, action, user_id, game_nick, amount) VALUES ($1,$2,$3,$4,$5)', telegramId, 'give_points', user.id, user.gameNick || nick, amount);
      return result;
    });
    return send(chatId, '✅ <b>БАЛЛЫ ВЫДАНЫ</b>\n\n👤 Игрок: <b>' + escapeHtml(user.gameNick || nick) + '</b>\n➕ Выдано: <b>' + amount.toLocaleString('ru-RU') + ' баллов</b>\n💰 Новый баланс: <b>' + Number(updated.balance).toLocaleString('ru-RU') + '</b>');
  }

  async function giveKfPoints(chatId, telegramId, parts) {
    if (!await kfManagerOnly(chatId, telegramId)) return;
    const nick = String(parts[1] || '').trim();
    const amount = Number(parts[2]);
    if (!nick || !Number.isSafeInteger(amount) || amount < 1 || amount > 100000000) return send(chatId, 'Формат: <code>/givekfpoints ИгровойНик Количество</code>\\nПример: <code>/givekfpoints Player_Nick 50</code>\\nВыдаёт отдельные баллы КФ, не обычные баллы сайта.');
    const user = await prisma.user.findFirst({ where: { gameNick: { equals: nick, mode: 'insensitive' } }, select: { id: true, gameNick: true } });
    if (!user) return send(chatId, '❌ Игрок с таким игровым ником не найден.');
    const updated = await prisma.user.update({ where: { id: user.id }, data: { kfBalance: { increment: amount } }, select: { kfBalance: true } });
    await prisma.$executeRawUnsafe('INSERT INTO kf_wallet_transactions (user_id,amount,type,note) VALUES ($1,$2,$3,$4)', user.id, amount, 'kf_leader_grant', 'Выдача руководителем КФ через Telegram (' + telegramId + ')');
    await prisma.$executeRawUnsafe('INSERT INTO kf_leader_actions (telegram_id, action, user_id, game_nick, amount) VALUES ($1,$2,$3,$4,$5)', telegramId, 'give_kf_points', user.id, user.gameNick || nick, amount);
    return send(chatId, '✅ <b>БАЛЛЫ КФ ВЫДАНЫ</b>\\n\\n👤 Игрок: <b>' + escapeHtml(user.gameNick || nick) + '</b>\\n➕ Выдано: <b>' + amount.toLocaleString('ru-RU') + ' баллов КФ</b>\\n🪙 Новый баланс КФ: <b>' + Number(updated.kfBalance).toLocaleString('ru-RU') + '</b>');
  }
  async function giveBotPoints(chatId, telegramId, parts) {
    if (!await kfManagerOnly(chatId, telegramId)) return;
    const nick = String(parts[1] || '').trim();
    const amount = Number(parts[2]);
    if (!nick || !Number.isSafeInteger(amount) || amount < 1 || amount > 100000000) return send(chatId, 'Формат: <code>/givebotpoints ИгровойНик Количество</code>\\nПример: <code>/givebotpoints Player_Nick 250</code>\\nВыдаёт отдельную валюту BOT для кейса «СМЕРТЬ БОТАМ».');
    const user = await prisma.user.findFirst({ where: { gameNick: { equals: nick, mode: 'insensitive' } }, select: { id: true, gameNick: true } });
    if (!user) return send(chatId, '❌ Игрок с таким игровым ником не найден.');
    const updated = await prisma.$transaction(async tx => {
      const result = await tx.user.update({ where: { id: user.id }, data: { botBalance: { increment: amount } }, select: { botBalance: true } });
      await tx.$executeRawUnsafe('INSERT INTO bot_wallet_transactions (user_id,amount,type,note) VALUES ($1,$2,$3,$4)', user.id, amount, 'manual_bot_grant', 'Ручная выдача BOT через Telegram (' + telegramId + ')');
      await tx.$executeRawUnsafe('INSERT INTO kf_leader_actions (telegram_id, action, user_id, game_nick, amount) VALUES ($1,$2,$3,$4,$5)', telegramId, 'give_bot_points', user.id, user.gameNick || nick, amount);
      return result;
    });
    return send(chatId, '✅ <b>BOT ВЫДАНЫ</b>\\n\\n👤 Игрок: <b>' + escapeHtml(user.gameNick || nick) + '</b>\\n➕ Выдано: <b>' + amount.toLocaleString('ru-RU') + ' BOT</b>\\n🤖 Новый баланс: <b>' + Number(updated.botBalance).toLocaleString('ru-RU') + ' BOT</b>');
  }

  async function listKfPurchases(chatId, telegramId, parts) {
    if (!await kfManagerOnly(chatId, telegramId)) return;
    const pageSize = 10;
    const requestedPage = Number.parseInt(parts[1] || '1', 10);
    const page = Number.isFinite(requestedPage) ? Math.max(1, Math.min(100000, requestedPage)) : 1;
    const [countRows, rows] = await Promise.all([
      prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM kf_shop_purchases`,
      prisma.$queryRaw`SELECT p.product_name, p.cost, p.reward, p.status, p.created_at, u."gameNick" AS game_nick
        FROM kf_shop_purchases p JOIN "User" u ON u.id = p.user_id
        ORDER BY p.created_at DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`
    ]);
    const total = Number(countRows[0]?.count || 0);
    const pages = Math.max(1, Math.ceil(total / pageSize));
    if (!total) return send(chatId, '📭 Покупок в магазине КФ пока нет.');
    if (!rows.length) return send(chatId, 'Такой страницы нет. Всего страниц: ' + pages + '.');
    const lines = rows.map((row, i) => {
      const reward = row.reward || {};
      const date = new Date(row.created_at).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const state = row.status === 'completed' ? 'Завершено' : row.status === 'rejected' ? 'Отклонено' : 'Ожидает выдачи';
      return '<b>' + ((page - 1) * pageSize + i + 1) + '.</b> 👤 <b>' + escapeHtml(row.game_nick || 'Игрок') + '</b>\n' +
        '🛍 ' + escapeHtml(row.product_name) + ' · −' + Number(row.cost || 0).toLocaleString('ru-RU') + ' баллов КФ\n' +
        '🎁 ' + escapeHtml(reward.icon || '🎁') + ' ' + escapeHtml(reward.name || '—') + '\n' +
        '📌 ' + state + ' · <i>' + escapeHtml(date) + ' МСК</i>';
    });
    return send(chatId, '🛍 <b>ПОКУПКИ МАГАЗИНА КФ</b>\nВсего: <b>' + total + '</b> · Страница <b>' + page + '/' + pages + '</b>\n\n' + lines.join('\n\n') +
      (page < pages ? '\n\nСледующая: /kfpurchases ' + (page + 1) : '') +
      (page > 1 ? '\nПредыдущая: /kfpurchases ' + (page - 1) : ''));
  }

  async function changeKfRole(chatId, telegramId, parts, enable) {
    if (!await kfManagerOnly(chatId, telegramId)) return;
    const nick = String(parts[1] || '').trim();
    if (!nick) return send(chatId, enable ? 'Формат: <code>/setkf ИгровойНик</code>' : 'Формат: <code>/removekf ИгровойНик</code>');
    const user = await prisma.user.findFirst({ where: { gameNick: { equals: nick, mode: 'insensitive' } }, select: { id: true, gameNick: true, role: true } });
    if (!user) return send(chatId, '❌ Игрок с таким игровым ником не найден.');
    if (user.role === 'admin') return send(chatId, '⛔ Нельзя менять роль администратора.');
    const role = enable ? 'kf' : 'user';
    if (user.role === role) return send(chatId, enable ? 'ℹ️ У игрока уже есть роль КФ.' : 'ℹ️ У игрока уже нет роли КФ.');
    await prisma.$transaction(async tx => {
      await tx.user.update({ where: { id: user.id }, data: { role } });
      await tx.$executeRawUnsafe('INSERT INTO kf_leader_actions (telegram_id, action, user_id, game_nick, previous_role, new_role) VALUES ($1,$2,$3,$4,$5,$6)', telegramId, enable ? 'set_kf' : 'remove_kf', user.id, user.gameNick || nick, user.role, role);
    });
    return send(chatId, (enable ? '✅ <b>РОЛЬ КФ ВЫДАНА</b>' : '✅ <b>РОЛЬ КФ СНЯТА</b>') + '\n\n👤 Игрок: <b>' + escapeHtml(user.gameNick || nick) + '</b>\n🔐 Роль: <b>' + (enable ? 'КФ' : 'Обычный пользователь') + '</b>');
  }

  async function handle(message) {
    if (!message?.text || !message.chat?.id) return;
    const chatId = message.chat.id;
    const telegramId = String(message.from?.id || '');
    const parts = message.text.trim().split(/\s+/);
    const command = parts[0];
    const cmd = command.split('@')[0].toLowerCase();

    if (cmd === '/start') {
      if (message.chat.type === 'private' && telegramId) {
        const firstName = String(message.from?.first_name || '').slice(0, 128);
        const lastName = String(message.from?.last_name || '').slice(0, 128);
        const username = String(message.from?.username || '').slice(0, 128);
        const inserted = await prisma.$queryRaw`INSERT INTO bot_visitors (telegram_id, username, first_name, last_name) VALUES (${telegramId}, ${username || null}, ${firstName}, ${lastName}) ON CONFLICT (telegram_id) DO UPDATE SET username = EXCLUDED.username, first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name WHERE bot_visitors.notified_at IS NULL RETURNING telegram_id`;
        if (inserted.length) {
          const displayName = [firstName, lastName].filter(Boolean).join(' ') || 'Без имени';
          const profile = username ? '@' + escapeHtml(username) : '<a href="tg://user?id=' + encodeURIComponent(telegramId) + '">Открыть профиль</a>';
          const notice = '👤 <b>НОВЫЙ ПОСЕТИТЕЛЬ БОТА</b>\n\n' +
            'Имя: <b>' + escapeHtml(displayName) + '</b>\n' +
            'Профиль: ' + profile + '\n' +
            'Telegram ID: <code>' + escapeHtml(telegramId) + '</code>';
          const recipients = [...admins].filter(id => id !== telegramId);
          let delivered = recipients.length > 0;
          for (const adminId of recipients) {
            try { await send(adminId, notice); }
            catch (error) { delivered = false; console.error('Telegram admin visitor notification failed for', adminId, error.message); }
          }
          if (delivered) {
            await prisma.$executeRaw`UPDATE bot_visitors SET notified_at = NOW() WHERE telegram_id = ${telegramId}`;
          } else {
            console.error('Telegram visitor notification not marked as delivered; it will retry on next /start.');
          }
        }
      }
      return sendWelcome(chatId, message.chat.type === 'private');
    }
    if (cmd === '/welcome') {
      if (!await adminOnly(chatId, telegramId)) return;
      const settings = await getWelcomeSettings();
      if (parts[1] === 'text') {
        const value = message.text.trim().slice('/welcome text'.length).trim();
        if (!value) return send(chatId, 'Укажи текст после команды: <code>/welcome text Добро пожаловать!</code>');
        if (value.length > 3000) return send(chatId, 'Текст слишком длинный. Максимум — 3000 символов.');
        await prisma.$executeRaw`INSERT INTO bot_settings (key, value) VALUES ('welcome_text', ${value}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
        return send(chatId, '✅ Приветствие сохранено. Проверь: /start');
      }
      if (parts[1] === 'button') {
        const value = message.text.trim().slice('/welcome button'.length).trim();
        if (value.toLowerCase() === 'off') {
          await prisma.$executeRaw`DELETE FROM bot_settings WHERE key IN ('welcome_button_text', 'welcome_button_url')`;
          return send(chatId, '✅ Нижняя кнопка отключена.');
        }
        const [label, url] = value.split('|').map(x => x.trim());
        if (!label || !url || label.length > 64 || !/^https:\/\//i.test(url)) {
          return send(chatId, 'Формат: <code>/welcome button Текст кнопки | https://example.com</code>\nОтключить: <code>/welcome button off</code>');
        }
        await prisma.$transaction([
          prisma.$executeRaw`INSERT INTO bot_settings (key, value) VALUES ('welcome_button_text', ${label}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
          prisma.$executeRaw`INSERT INTO bot_settings (key, value) VALUES ('welcome_button_url', ${url}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`
        ]);
        return send(chatId, '✅ Нижняя кнопка сохранена. Проверь: /start');
      }
      const buttonInfo = settings.welcome_button_text && settings.welcome_button_url
        ? `\nКнопка: <b>${escapeHtml(settings.welcome_button_text)}</b> → ${escapeHtml(settings.welcome_button_url)}`
        : '\nКнопка: не настроена';
      return send(chatId, '⚙️ <b>НАСТРОЙКА ПРИВЕТСТВИЯ</b>\n\n' +
        `Текст: ${settings.welcome_text ? escapeHtml(settings.welcome_text) : 'стандартный'}${buttonInfo}\n\n` +
        '<code>/welcome text Ваш текст</code> — изменить приветствие\n' +
        '<code>/welcome button Играть | https://site.example</code> — добавить обычную ссылку-кнопку\n' +
        '<code>/welcome button off</code> — убрать кнопку\n' +
        '/start — посмотреть результат');
    }
    if (cmd === '/help') {
      const publicHelp =
        '🌙 <b>NIGHTSHIFT CASE ARENA — ПОМОЩЬ</b>\n\n' +
        '<b>Основные команды</b>\n' +
        '/start — открыть приветствие и кнопку перехода на сайт.\n' +
        '/help — показать эту справку.\n' +
        '/cases — посмотреть активные кейсы и их цены.\n' +
        '/top — рейтинг игроков по опыту (XP).\n' +
        '/id — показать ваш Telegram ID.\n\n' +
        'Команды управления доступны только администраторам и руководителям КФ.';
      const kfHelp =
        '\n\n<b>🛡 Руководитель КФ</b>\n' +
        '/givepoints Ник Количество — начислить обычные баллы сайта.\n' +
        '/givekfpoints Ник Количество — начислить отдельные баллы КФ для магазина. Пример: <code>/givekfpoints Player_Nick 50</code>.\n' +
        '/givebotpoints Ник Количество — вручную начислить отдельную валюту BOT для кейса «СМЕРТЬ БОТАМ».\n' +
        '/setkf Ник — выдать игроку роль КФ.\n' +
        '/removekf Ник — снять роль КФ.\n' +
        '/kfpurchases — история покупок магазина КФ; добавьте номер страницы, например <code>/kfpurchases 2</code>.\n' +
        'Эти команды изменяют данные сайта. Проверяйте игровой ник и сумму перед отправкой.';
      const adminHelp =
        '\n\n<b>⚙️ Администратор</b>\n' +
        '/status — проверить доступность сервера и базы данных.\n' +
        '/stats — общая статистика сайта: игроки, открытия, промокоды и XP.\n' +
        '/users — список зарегистрированных игроков; <code>/users 2</code> — следующая страница.\n' +
        '/recent — последние 5 открытий кейсов.\n' +
        '/botstats — статистика пользователей, которые запускали Telegram-бота.\n' +
        '/botusers — список посетителей бота; <code>/botusers 2</code> — следующая страница.\n' +
        '/botrecent — последние 10 посетителей бота.\n' +
        '/welcome — показать настройки приветствия.\n' +
        '/welcome text Текст — изменить приветствие.\n' +
        '/welcome button Текст | https://site.example — добавить кнопку-ссылку; <code>/welcome button off</code> — убрать её.\n' +
        '/givecase Ник slug Количество — выдать персональные промокоды на кейс (1–20 шт.); пример: <code>/givecase Player_Nick secret-case 2</code>.\n' +
        'Администраторы также могут использовать все команды руководителя КФ.';
      return send(chatId, publicHelp + (isKfManager(telegramId) ? kfHelp : '') + (isAdmin(telegramId) ? adminHelp : ''));
    }
    if (cmd === '/botstats') {
      if (!await adminOnly(chatId, telegramId)) return;
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const [total, day, named, latest] = await Promise.all([
        prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM bot_visitors`,
        prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM bot_visitors WHERE first_seen_at >= ${since}`,
        prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM bot_visitors WHERE username IS NOT NULL AND username <> ''`,
        prisma.$queryRaw`SELECT first_name, last_name, username, first_seen_at FROM bot_visitors ORDER BY first_seen_at DESC LIMIT 1`
      ]);
      const last = latest[0];
      const lastName = last ? [last.first_name, last.last_name].filter(Boolean).join(' ') : '—';
      const lastAt = last ? new Date(last.first_seen_at).toLocaleString('ru-RU', { timeZone: 'Europe/Warsaw' }) : '—';
      return send(chatId, '🤖 <b>СТАТИСТИКА TELEGRAM-БОТА</b>\\n\\n' +
        '👥 Запустили бота: <b>' + Number(total[0]?.count || 0) + '</b>\\n' +
        '🆕 За последние 24 часа: <b>' + Number(day[0]?.count || 0) + '</b>\\n' +
        '🔗 С username: <b>' + Number(named[0]?.count || 0) + '</b>\\n' +
        '🕘 Последний: <b>' + escapeHtml(lastName || 'Без имени') + '</b> ' + (last?.username ? '@' + escapeHtml(last.username) : '') + '\\n' +
        'Время: <i>' + escapeHtml(lastAt) + '</i>\\n\\nСписок: /botusers');
    }
    if (cmd === '/botusers' || cmd === '/botrecent') {
      if (!await adminOnly(chatId, telegramId)) return;
      const pageSize = cmd === '/botrecent' ? 10 : 15;
      const requestedPage = Number.parseInt(parts[1] || '1', 10);
      const page = Number.isFinite(requestedPage) ? Math.max(1, Math.min(100000, requestedPage)) : 1;
      const [countRows, rows] = await Promise.all([
        prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM bot_visitors`,
        prisma.$queryRaw`SELECT telegram_id, username, first_name, last_name, first_seen_at FROM bot_visitors ORDER BY first_seen_at DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`
      ]);
      const total = Number(countRows[0]?.count || 0);
      const pages = Math.max(1, Math.ceil(total / pageSize));
      if (!total) return send(chatId, '📭 Пока никто не запускал бота через /start.');
      if (!rows.length) return send(chatId, 'Такой страницы нет. Всего страниц: ' + pages + '.');
      const lines = rows.map((row, i) => {
        const name = [row.first_name, row.last_name].filter(Boolean).join(' ') || 'Без имени';
        const username = row.username ? ' · @' + escapeHtml(row.username) : '';
        const date = new Date(row.first_seen_at).toLocaleString('ru-RU', { timeZone: 'Europe/Warsaw', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
        const profile = '<a href="tg://user?id=' + encodeURIComponent(row.telegram_id) + '">Профиль</a>';
        return '<b>' + ((page - 1) * pageSize + i + 1) + '.</b> ' + escapeHtml(name) + username + '\\n   ID: <code>' + escapeHtml(row.telegram_id) + '</code> · ' + profile + '\\n   <i>' + escapeHtml(date) + '</i>';
      });
      return send(chatId, '🤖 <b>ПОЛЬЗОВАТЕЛИ TELEGRAM-БОТА</b>\\nВсего: <b>' + total + '</b> · Страница <b>' + page + '/' + pages + '</b>\\n\\n' + lines.join('\\n\\n') +
        (page < pages ? '\\n\\nСледующая: /botusers ' + (page + 1) : '') +
        (page > 1 ? '\\nПредыдущая: /botusers ' + (page - 1) : ''));
    }
    if (cmd === '/id') {
      return send(chatId, `Ваш Telegram ID: <code>${escapeHtml(telegramId)}</code>\nДля назначения администратором передайте этот ID владельцу проекта.`);
    }
    if (cmd === '/givecase' || cmd === '/givecases') return giveCases(chatId, telegramId, parts);
    if (cmd === '/givepoints') return givePoints(chatId, telegramId, parts);
    if (cmd === '/givekfpoints') return giveKfPoints(chatId, telegramId, parts);
    if (cmd === '/givebotpoints') return giveBotPoints(chatId, telegramId, parts);
    if (cmd === '/setkf') return changeKfRole(chatId, telegramId, parts, true);
    if (cmd === '/removekf') return changeKfRole(chatId, telegramId, parts, false);
    if (cmd === '/kfpurchases') return listKfPurchases(chatId, telegramId, parts);
    if (cmd === '/cases') {
      const cases = await prisma.case.findMany({
        where: { active: true }, select: { name: true, icon: true, price: true },
        orderBy: { createdAt: 'asc' }, take: 30
      });
      if (!cases.length) return send(chatId, '🎁 Сейчас нет активных кейсов.');
      const lines = cases.map(c => `${escapeHtml(c.icon)} <b>${escapeHtml(c.name)}</b> — ${Number(c.price).toLocaleString('ru-RU')} ${c.name === 'СМЕРТЬ БОТАМ' ? 'BOT' : '🪙'}`);
      return send(chatId, `🎁 <b>АКТИВНЫЕ КЕЙСЫ (${cases.length})</b>\n\n${lines.join('\n')}`);
    }
    if (cmd === '/top' || cmd === '/leaderboard') {
      const leaders=await prisma.user.findMany({where:{role:'user'},select:{gameNick:true,xp:true},orderBy:{xp:'desc'},take:10});
      if(!leaders.length)return send(chatId,'🏆 Пока нет участников рейтинга.');
      const rows=leaders.map((u,i)=>String(i+1)+'. <b>'+escapeHtml(u.gameNick||'Игрок')+'</b> — '+Number(u.xp||0).toLocaleString('ru-RU')+' XP');
      return send(chatId,'🏆 <b>NIGHTSHIFT • ТОП ПО ОПЫТУ</b>\\n\\n'+rows.join('\\n'));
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
      const [users, activeCases, allOpenings, dayOpenings, dayUsers, promoRows, xpTotal, inventoryTotal, dailyClaims] = await Promise.all([
        prisma.user.count(),
        prisma.case.count({ where: { active: true } }),
        prisma.opening.count(),
        prisma.opening.count({ where: { createdAt: { gte: since } } }),
        prisma.user.count({ where: { createdAt: { gte: since } } }),
        prisma.promoCode.findMany({ where: { active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, select: { uses: true, maxUses: true } }),
        prisma.user.aggregate({ _sum: { xp: true } }), prisma.inventoryItem.count(), prisma.dailyClaim.count({ where: { createdAt: { gte: since } } })
      ]);
      const activePromos = promoRows.filter(p => p.uses < p.maxUses).length;
      return send(chatId,
        '📊 <b>NIGHTSHIFT — СТАТИСТИКА</b>\n\n' +
        `👥 Пользователей всего: <b>${users}</b>\n🆕 Регистраций за 24 ч: <b>${dayUsers}</b>\n🎁 Активных кейсов: <b>${activeCases}</b>\n\n` +
        `🎰 Открытий за 24 ч: <b>${dayOpenings}</b>\n📦 Открытий всего: <b>${allOpenings}</b>\n🎟 Активных промокодов: <b>${activePromos}</b>\nОпыт игроков: <b>${Number(xpTotal._sum.xp||0).toLocaleString('ru-RU')} XP</b>\nПризов в инвентарях: <b>${inventoryTotal}</b>\nЕжедневных бонусов за 24ч: <b>${dailyClaims}</b>\nРейтинг: /top`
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
    if (cmd === '/users') {
      if (!await adminOnly(chatId, telegramId)) return;
      const pageSize = 12;
      const requestedPage = Number.parseInt(parts[1] || '1', 10);
      const page = Number.isFinite(requestedPage) ? Math.max(1, Math.min(100000, requestedPage)) : 1;
      const [total, users] = await Promise.all([
        prisma.user.count(),
        prisma.user.findMany({
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: { gameNick: true, position: true, createdAt: true }
        })
      ]);
      const pages = Math.max(1, Math.ceil(total / pageSize));
      if (!total) return send(chatId, '👥 Пока никто не зарегистрировался.');
      if (!users.length) return send(chatId, `Такой страницы нет. Всего страниц: ${pages}. Используй /users ${pages}`);
      const lines = users.map((user, i) => {
        const nick = user.gameNick || 'Без ника';
        const position = user.position ? ` · ${escapeHtml(user.position)}` : '';
        const date = new Date(user.createdAt).toLocaleString('ru-RU', {
          timeZone: 'Europe/Warsaw', day: '2-digit', month: '2-digit',
          year: 'numeric', hour: '2-digit', minute: '2-digit'
        });
        return `<b>${(page - 1) * pageSize + i + 1}.</b> ${escapeHtml(nick)}${position}\n   <i>Регистрация: ${date}</i>`;
      });
      return send(chatId,
        `👥 <b>ЗАРЕГИСТРИРОВАННЫЕ ИГРОКИ</b>\nВсего: <b>${total}</b> · Страница <b>${page}/${pages}</b>\n\n${lines.join('\n\n')}\n\n` +
        (page < pages ? `Следующая: /users ${page + 1}` : 'Это последняя страница.') +
        (page > 1 ? `\nПредыдущая: /users ${page - 1}` : '')
      );
    }
    if (cmd.startsWith('/')) return send(chatId, 'Неизвестная команда. Отправьте /help.');
  }

  async function claimPollingLease() {
    const rows = await prisma.$queryRaw`INSERT INTO bot_runtime_lock (name, owner, lease_until) VALUES ('telegram-poller', ${pollerId}, NOW() + INTERVAL '60 seconds') ON CONFLICT (name) DO UPDATE SET owner = EXCLUDED.owner, lease_until = EXCLUDED.lease_until WHERE bot_runtime_lock.lease_until < NOW() OR bot_runtime_lock.owner = EXCLUDED.owner RETURNING owner`;
    return rows.length > 0;
  }

  async function poll() {
    if (polling || stopped) return;
    polling = true;
    try {
      const ownsLease = await claimPollingLease();
      if (!ownsLease) {
        await sleep(5000);
        return;
      }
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

  prisma.$executeRaw`CREATE TABLE IF NOT EXISTS kf_leader_actions (id BIGSERIAL PRIMARY KEY, telegram_id TEXT NOT NULL, action TEXT NOT NULL, user_id TEXT NOT NULL, game_nick TEXT NOT NULL DEFAULT '', amount INTEGER, previous_role TEXT, new_role TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`
    .then(() => prisma.$executeRaw`CREATE TABLE IF NOT EXISTS bot_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`)
    .then(() => prisma.$executeRaw`CREATE TABLE IF NOT EXISTS bot_visitors (telegram_id TEXT PRIMARY KEY, username TEXT, first_name TEXT NOT NULL DEFAULT '', last_name TEXT NOT NULL DEFAULT '', first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`)
    .then(() => prisma.$executeRaw`ALTER TABLE bot_visitors ADD COLUMN IF NOT EXISTS notified_at TIMESTAMPTZ`)
    .then(() => prisma.$executeRaw`CREATE TABLE IF NOT EXISTS bot_runtime_lock (name TEXT PRIMARY KEY, owner TEXT NOT NULL, lease_until TIMESTAMPTZ NOT NULL)`)
    .then(() => call('deleteWebhook', { drop_pending_updates: false }))
    .then(() => call('deleteMyCommands'))
    .then(() => call('getMe'))
    .then(me => {
      console.log(`Telegram bot connected: @${me.username}`);
      poll();
    })
    .catch(error => console.error('Telegram bot startup failed:', error.message));

  return { stop() {
    stopped = true;
    prisma.$executeRaw`DELETE FROM bot_runtime_lock WHERE name = 'telegram-poller' AND owner = ${pollerId}`
      .catch(error => console.error('Telegram polling lease release failed:', error.message));
  } };
}

export async function notifyAdminKfShopPurchase({ player, purchase }) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const admins = [...new Set((process.env.TELEGRAM_ADMIN_IDS || '').split(',').map(id => id.trim()).filter(Boolean))];
  const recipients = [...new Set([...admins, '1693725485'])];
  if (!token || !recipients.length) return;
  const safe = value => String(value ?? '').replace(/[&<>"]/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[ch]));
  const reward = purchase.reward || {};
  const purchasedAt = new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const lines = [
    '🛍 <b>ПОКУПКА В МАГАЗИНЕ КФ</b>',
    '',
    '👤 Игрок: <b>' + safe(player?.gameNick || 'Неизвестный игрок') + '</b>',
    '🆔 Аккаунт: <code>' + safe(player?.id || '—') + '</code>',
    '📦 Товар: <b>' + safe(purchase.productName) + '</b>',
    '💸 Списано: <b>' + Number(purchase.cost || 0).toLocaleString('ru-RU') + ' баллов КФ</b>',
    '🎁 Выпало: <b>' + safe(reward.icon || '🎁') + ' ' + safe(reward.name || '—') + '</b>',
    '📌 Статус: <b>' + (purchase.status === 'completed' ? 'Завершено автоматически' : 'Ожидает ручной выдачи') + '</b>',
    '🕒 Время покупки: <b>' + safe(purchasedAt) + ' МСК</b>',
    '💰 Баланс после покупки: <b>' + Number(purchase.balance || 0).toLocaleString('ru-RU') + ' баллов КФ</b>',
    '🔖 Покупка: <code>' + safe(purchase.id) + '</code>'
  ];
  await Promise.all(recipients.map(async chatId => {
    try {
      const response = await fetch(API + '/bot' + token + '/sendMessage', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: lines.join('\n'), parse_mode: 'HTML', disable_web_page_preview: true }),
        signal: AbortSignal.timeout(10000)
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.description || 'Telegram notification failed');
    } catch (error) {
      console.error('Telegram KF shop notification failed for', chatId, error.message);
    }
  }));
}
