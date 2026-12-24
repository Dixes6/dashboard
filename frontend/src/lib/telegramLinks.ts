/**
 * Формирует ссылку на Telegram клиента:
 * - если есть username -> https://t.me/<username>
 * - иначе если есть telegram_user_id -> tg://user?id=<id>
 * - иначе null
 */
export function getClientTelegramHref(
  telegramUserId?: number | null,
  telegramUsername?: string | null,
): string | null {
  if (telegramUsername) {
    const clean = telegramUsername.trim().replace(/^@+/, '')
    if (clean) {
      return `https://t.me/${clean}`
    }
  }

  if (typeof telegramUserId === 'number' && Number.isFinite(telegramUserId) && telegramUserId > 0) {
    return `tg://user?id=${telegramUserId}`
  }

  return null
}

/**
 * Короткая подпись о привязанном Telegram-аккаунте клиента.
 */
export function formatClientTelegramLabel(
  telegramUserId?: number | null,
  telegramUsername?: string | null,
): string | null {
  if (telegramUsername) {
    const clean = telegramUsername.trim().replace(/^@+/, '')
    if (clean) {
      return `@${clean}`
    }
  }
  if (typeof telegramUserId === 'number' && Number.isFinite(telegramUserId) && telegramUserId > 0) {
    return 'Telegram привязан'
  }
  return null
}
