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

export const MAX_SERVICE_QUANTITY = 10
export const MAX_TOTAL_SERVICES = 50
export const QUICK_SERVICE_QUANTITIES = [1, 3, 5, 10] as const

export interface ServiceSnapshotLike {
  service_id: number
  name_snapshot: string
  price_snapshot: number
  duration_snapshot: number
}

export interface GroupedServiceSnapshot {
  service_id: number
  name_snapshot: string
  count: number
  unit_price: number
  unit_duration: number
  total_price: number
  total_duration: number
}

/**
 * Возвращает количество вхождений каждого service_id в списке.
 */
export function countServiceIds(ids: number[]): Map<number, number> {
  const counts = new Map<number, number>()
  for (const id of ids) {
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}

/**
 * Задаёт количество вхождений serviceId в массиве ids, сохраняя порядок первого появления.
 */
export function setServiceQuantity(ids: number[], serviceId: number, quantity: number): number[] {
  const safeQty = Math.max(0, Math.floor(quantity))
  const firstIndex = ids.indexOf(serviceId)
  const withoutTarget = ids.filter((id) => id !== serviceId)
  if (safeQty === 0) {
    return withoutTarget
  }
  const repeated = Array.from({ length: safeQty }, () => serviceId)
  if (firstIndex === -1) {
    return [...ids, ...repeated]
  }
  const result: number[] = []
  let inserted = false
  for (const id of ids) {
    if (id === serviceId) {
      if (!inserted) {
        result.push(...repeated)
        inserted = true
      }
      continue
    }
    result.push(id)
  }
  return result
}

/**
 * Группирует снимки услуг по service_id в порядке первого появления.
 */
export function groupServiceSnapshots(
  services: ServiceSnapshotLike[],
): GroupedServiceSnapshot[] {
  const map = new Map<number, GroupedServiceSnapshot>()
  for (const svc of services) {
    const existing = map.get(svc.service_id)
    if (existing) {
      existing.count += 1
      existing.total_price += svc.price_snapshot
      existing.total_duration += svc.duration_snapshot
    } else {
      map.set(svc.service_id, {
        service_id: svc.service_id,
        name_snapshot: svc.name_snapshot,
        count: 1,
        unit_price: svc.price_snapshot,
        unit_duration: svc.duration_snapshot,
        total_price: svc.price_snapshot,
        total_duration: svc.duration_snapshot,
      })
    }
  }
  return Array.from(map.values())
}

/**
 * Форматирует список услуг с группировкой дубликатов: «Ремонт 1 ногтя × 5, Маникюр».
 */
export function formatGroupedServices(
  services: Pick<ServiceSnapshotLike, 'service_id' | 'name_snapshot'>[],
  separator = ', ',
): string {
  const counts = new Map<number, { name: string; count: number }>()
  for (const svc of services) {
    const existing = counts.get(svc.service_id)
    if (existing) {
      existing.count += 1
    } else {
      counts.set(svc.service_id, { name: svc.name_snapshot, count: 1 })
    }
  }
  return Array.from(counts.values())
    .map(({ name, count }) => (count > 1 ? `${name} × ${count}` : name))
    .join(separator)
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

/**
 * Проверяет, находится ли локальная пара (dateStr, timeStr) в будущем
 * относительно текущего момента в указанном часовом поясе.
 */
export function isLocalDateTimeInFuture(
  dateStr: string,
  timeStr: string,
  timezone: string,
): boolean {
  if (!dateStr || !timeStr) return false
  const formatter = new Intl.DateTimeFormat('ru-RU', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  const parts = formatter.formatToParts(new Date())
  const year = parts.find((p) => p.type === 'year')?.value ?? '0000'
  const month = parts.find((p) => p.type === 'month')?.value ?? '01'
  const day = parts.find((p) => p.type === 'day')?.value ?? '01'
  const rawHour = parts.find((p) => p.type === 'hour')?.value ?? '00'
  const hour = rawHour === '24' ? '00' : rawHour
  const minute = parts.find((p) => p.type === 'minute')?.value ?? '00'
  const nowKey = `${year}-${month}-${day}T${hour}:${minute}`
  const match = /^(\d{2}):(\d{2})/.exec(timeStr.trim())
  if (!match) return false
  const targetTime = `${match[1]}:${match[2]}`
  return `${dateStr}T${targetTime}` > nowKey
}
