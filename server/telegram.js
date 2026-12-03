import dotenv from 'dotenv';
dotenv.config();

const BOT_TOKEN = process.env.BOT_TOKEN;
const API_URL = `https://api.telegram.org/bot${BOT_TOKEN}`;

/**
 * Отправляет сообщение через Telegram Bot API.
 * @param {string|number} chatId — ID чата
 * @param {string} text — текст сообщения
 * @returns {Promise<object>}
 */
export async function sendMessage(chatId, text) {
  if (!BOT_TOKEN || BOT_TOKEN === 'your_bot_token_here') {
    console.log(`[DEV MODE] Сообщение для ${chatId}: ${text}`);
    return { ok: true };
  }

  const res = await fetch(`${API_URL}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(`Telegram API ${res.status}: ${err.description || 'unknown'}`);
  }

  return res.json();
}
