import { createHmac } from 'node:crypto';

/**
 * Проверяет подпись initData от Telegram WebApp.
 * @param {string} botToken — токен бота
 * @param {string} initData — строка initData из URL
 * @returns {{ valid: boolean, user: Record<string, unknown> }}
 */
export function verifyInitData(botToken, initData) {
  if (!botToken || botToken === 'your_bot_token_here') {
    // Dev mode — пропускаем без проверки
    return { valid: true, user: { id: 'dev-user' } };
  }

  if (!initData) return { valid: false, user: null };

  try {
    const params = new URLSearchParams(initData);
    const hash = params.get('hash');
    params.delete('hash');

    // Сортируем параметры по ключу и формируем data check string
    const sorted = Array.from(params.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');

    // Ключ — HMAC-SHA256 от токена с префиксом "WebAppData"
    const secret = createHmac('sha256', 'WebAppData')
      .update(botToken)
      .digest();

    const computedHash = createHmac('sha256', secret)
      .update(sorted)
      .digest('hex');

    const user = JSON.parse(params.get('user') || '{}');
    const valid = computedHash === hash;

    return { valid, user };
  } catch {
    return { valid: false, user: null };
  }
}
