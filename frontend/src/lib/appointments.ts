/**
 * Чистые функции для работы с записями.
 */

export interface SelectedService {
  price: number
  duration_minutes: number
}

export interface Totals {
  price: number
  minutes: number
}

/**
 * Вычисляет суммарную цену и длительность списка выбранных услуг.
 */
export function computeTotals(services: SelectedService[]): Totals {
  return services.reduce(
    (acc, svc) => ({
      price: acc.price + svc.price,
      minutes: acc.minutes + svc.duration_minutes,
    }),
    { price: 0, minutes: 0 },
  )
}

/**
 * Вычисляет время окончания записи в формате "HH:MM".
 * @param date - дата в формате "YYYY-MM-DD"
 * @param startTime - время начала в формате "HH:MM"
 * @param totalMinutes - продолжительность в минутах
 */
export function computeEnd(date: string, startTime: string, totalMinutes: number): string {
  const [hours, minutes] = startTime.split(':').map(Number)
  const startMs = new Date(`${date}T${startTime}:00`).getTime()
  const endMs = startMs + totalMinutes * 60 * 1000
  const endDate = new Date(endMs)
  // Используем локальные часы/минуты объекта Date (он построен из локальной строки)
  const h = endDate.getHours().toString().padStart(2, '0')
  const m = endDate.getMinutes().toString().padStart(2, '0')
  // Suppress unused variable warning
  void hours
  void minutes
  return `${h}:${m}`
}

/**
 * Возвращает строку, содержащую только цифры.
 */
export function digitsOnly(str: string | null | undefined): string {
  return (str ?? '').replace(/\D/g, '')
}

/**
 * Разбирает строку поиска клиента на имя и телефон при переходе к созданию нового клиента:
 * - цифры (и телефонные символы) -> phone;
 * - буквы -> name.
 */
export function splitClientSearchInput(raw: string): { name: string; phone: string } {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { name: '', phone: '' }
  }

  const digits = digitsOnly(trimmed)
  const hasLetters = /[a-zA-Zа-яА-ЯёЁ]/.test(trimmed)

  if (!hasLetters && digits.length > 0) {
    return { name: '', phone: trimmed }
  }

  if (hasLetters && digits.length > 0) {
    const phoneMatch = trimmed.match(/[+\d][\d\s()-]*/)
    const extractedPhone = phoneMatch ? phoneMatch[0].trim() : digits
    const extractedName = (phoneMatch
      ? trimmed.replace(phoneMatch[0], ' ')
      : trimmed.replace(/\d+/g, ' ')
    )
      .replace(/\s+/g, ' ')
      .trim()
    return { name: extractedName, phone: extractedPhone }
  }

  return { name: trimmed, phone: '' }
}
