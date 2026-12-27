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

  async function handle(message) {
    if (!message?.text || !message.chat?.id) return;
    const chatId = message.chat.id;
    const telegramId = String(message.from?.id || '');
    const [command] = message.text.trim().split(/\\s+/, 1);
    const cmd = command.split('@')[0].toLowerCase();

    if (cmd === '/start') {
      return send(chatId,
        '🌙 <b>NIGHTSHIFT CASE ARENA</b>\\n\\nБот проекта успешно запущен. Здесь будут доступны уведомления и полезные команды.\\n\\n/help — список команд\\n/id — ваш Telegram ID');
    }
    if (cmd === '/help') {
      return send(chatId,
        '📡 <b>Команды NIGHTSHIFT</b>\\n/start — запуск бота\\n/help — помощь\\n/id — ваш Telegram ID\\n/cases — количество активных кейсов\\n/status — состояние сервера (только администраторам)');
    }
    if (cmd === '/id') {
      return send(chatId, `Ваш Telegram ID: <code>${escapeHtml(telegramId)}</code>\\nДля назначения администратором передайте этот ID владельцу проекта.`);
    }
    if (cmd === '/cases') {
      const count = await prisma.case.count({ where: { active: true } });
      return send(chatId, `🎁 Сейчас доступно активных кейсов: <b>${count}</b>`);
    }
    if (cmd === '/status') {
      if (!admins.has(telegramId)) return send(chatId, '⛔ Эта команда доступна только администраторам.');
      await prisma.$queryRaw`SELECT 1`;
      const [users, cases, openings] = await Promise.all([
        prisma.user.count(), prisma.case.count({ where: { active: true } }), prisma.opening.count()
      ]);
      return send(chatId, `🟢 <b>Сервер работает</b>\\nБаза данных: подключена\\nПользователей: <b>${users}</b>\\nАктивных кейсов: <b>${cases}</b>\\nВсего открытий: <b>${openings}</b>`);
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
