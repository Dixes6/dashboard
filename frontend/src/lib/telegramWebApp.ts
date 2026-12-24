export interface TelegramWebAppInstance {
  initData: string
  ready: () => void
  expand: () => void
  openTelegramLink?: (url: string) => void
  openLink?: (url: string, options?: { try_instant_view?: boolean }) => void
}

interface TelegramGlobal {
  WebApp?: TelegramWebAppInstance
}

declare global {
  interface Window {
    Telegram?: TelegramGlobal
  }
}

const TELEGRAM_SCRIPT_SRC = 'https://telegram.org/js/telegram-web-app.js'
let sdkLoadPromise: Promise<TelegramWebAppInstance | null> | null = null

export function getTelegramWebApp(): TelegramWebAppInstance | null {
  if (typeof window === 'undefined') return null
  return window.Telegram?.WebApp ?? null
}

function getInitDataFromHash(): string {
  if (typeof window === 'undefined' || !window.location.hash) return ''
  const rawHash = window.location.hash.startsWith('#')
    ? window.location.hash.slice(1)
    : window.location.hash
  if (!rawHash) return ''
  const params = new URLSearchParams(rawHash)
  return params.get('tgWebAppData') ?? ''
}

function isLikelyInsideTelegram(): boolean {
  if (typeof window === 'undefined') return false
  if (window.Telegram?.WebApp) return true
  if (getInitDataFromHash()) return true
  return 'TelegramWebviewProxy' in window
}

export function loadTelegramWebApp(): Promise<TelegramWebAppInstance | null> {
  if (typeof window === 'undefined') return Promise.resolve(null)

  const existing = getTelegramWebApp()
  if (existing) {
    return Promise.resolve(existing)
  }

  // В обычном браузере вне Telegram не загружаем внешний скрипт.
  if (!isLikelyInsideTelegram()) {
    return Promise.resolve(null)
  }

  if (sdkLoadPromise) {
    return sdkLoadPromise
  }

  sdkLoadPromise = new Promise<TelegramWebAppInstance | null>((resolve) => {
    const script = document.createElement('script')
    script.src = TELEGRAM_SCRIPT_SRC
    script.async = true
    script.onload = () => {
      resolve(getTelegramWebApp())
    }
    script.onerror = () => {
      sdkLoadPromise = null
      resolve(null)
    }
    document.head.appendChild(script)
  })

  return sdkLoadPromise
}

export function getTelegramInitData(): string {
  const webApp = getTelegramWebApp()
  if (webApp && typeof webApp.initData === 'string' && webApp.initData.length > 0) {
    return webApp.initData
  }
  return getInitDataFromHash()
}

export function initTelegramWebApp(webApp: TelegramWebAppInstance | null): void {
  if (!webApp) return
  try {
    webApp.ready()
  } catch {
    // ignore SDK errors in unsupported environments
  }
  try {
    webApp.expand()
  } catch {
    // ignore SDK errors in unsupported environments
  }
}

export function openTelegramUrl(url: string): void {
  if (typeof window === 'undefined' || !url) return
  const webApp = getTelegramWebApp()
  if (webApp?.openTelegramLink) {
    try {
      webApp.openTelegramLink(url)
      return
    } catch {
      // fallback to window.open below
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}

export function openExternalUrl(url: string): void {
  if (typeof window === 'undefined' || !url) return
  const webApp = getTelegramWebApp()
  if (webApp?.openLink) {
    try {
      webApp.openLink(url)
      return
    } catch {
      // fallback to window.open below
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}

const ALLOWED_TELEGRAM_HOSTS = new Set(['t.me', 'telegram.me'])
const ALLOWED_WHATSAPP_HOSTS = new Set(['wa.me', 'api.whatsapp.com', 'chat.whatsapp.com'])
const ALLOWED_MAX_HOSTS = new Set(['max.ru', 'www.max.ru'])

function sanitizeHttpsContactUrl(
  raw: string,
  allowedHosts: Set<string>,
  requireScheme = false,
): string | null {
  try {
    const candidate = requireScheme || raw.includes('://') ? raw : `https://${raw}`
    const parsed = new URL(candidate)
    if (parsed.protocol !== 'https:') return null
    if (parsed.username || parsed.password) return null
    if (parsed.port && parsed.port !== '443') return null
    const host = parsed.hostname.replace(/\.+$/, '').toLowerCase()
    if (!allowedHosts.has(host)) return null
    return parsed.toString()
  } catch {
    return null
  }
}

export function buildMaxContactUrl(value: string | null | undefined): string | null {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed) return null
  return sanitizeHttpsContactUrl(trimmed, ALLOWED_MAX_HOSTS, true)
}

export function buildTelegramContactUrl(value: string | null | undefined): string | null {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed) return null

  const lower = trimmed.toLowerCase()
  if (trimmed.includes(':') || lower.startsWith('t.me/') || lower.startsWith('telegram.me/')) {
    return sanitizeHttpsContactUrl(trimmed, ALLOWED_TELEGRAM_HOSTS)
  }

  const username = trimmed.replace(/^@+/, '').replace(/[^a-zA-Z0-9_]/g, '')
  if (!username) return null
  return `https://t.me/${username}`
}

export function buildWhatsAppContactUrl(value: string | null | undefined): string | null {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed) return null

  const lower = trimmed.toLowerCase()
  if (
    trimmed.includes(':') ||
    lower.startsWith('wa.me/') ||
    lower.startsWith('api.whatsapp.com/') ||
    lower.startsWith('chat.whatsapp.com/')
  ) {
    return sanitizeHttpsContactUrl(trimmed, ALLOWED_WHATSAPP_HOSTS)
  }

  let digits = trimmed.replace(/\D/g, '')
  if (!digits) return null
  if (digits.length === 11 && digits.startsWith('8')) {
    digits = `7${digits.slice(1)}`
  } else if (digits.length === 10) {
    digits = `7${digits}`
  }
  return `https://wa.me/${digits}`
}
