import { formatTime } from './format'

export interface EditableWindow {
  id?: number
  start_time: string
  end_time: string
}

export interface SchedulableAppointment {
  status: string
  starts_at: string
  ends_at: string
  local_start_time: string
  local_end_time: string
}

const DAY_MS = 24 * 60 * 60 * 1000

export function normalizeTimeToSeconds(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length === 5) {
    return `${trimmed}:00`
  }
  return trimmed
}

export function sortWorkWindows(windows: EditableWindow[]): EditableWindow[] {
  return [...windows].sort((a, b) => {
    const startCmp = normalizeTimeToSeconds(a.start_time).localeCompare(
      normalizeTimeToSeconds(b.start_time),
    )
    if (startCmp !== 0) return startCmp
    return normalizeTimeToSeconds(a.end_time).localeCompare(normalizeTimeToSeconds(b.end_time))
  })
}

export function areWorkWindowsEqual(a: EditableWindow[], b: EditableWindow[]): boolean {
  if (a.length !== b.length) return false
  const sortedA = sortWorkWindows(a)
  const sortedB = sortWorkWindows(b)
  return sortedA.every(
    (w, idx) =>
      normalizeTimeToSeconds(w.start_time) === normalizeTimeToSeconds(sortedB[idx].start_time) &&
      normalizeTimeToSeconds(w.end_time) === normalizeTimeToSeconds(sortedB[idx].end_time),
  )
}

export function formatWorkWindowsSummary(windows: EditableWindow[]): string {
  if (windows.length === 0) return 'Выходной'
  return sortWorkWindows(windows)
    .map((w) => `${formatTime(w.start_time)}–${formatTime(w.end_time)}`)
    .join(', ')
}

function mergeContinuousWindows(windows: EditableWindow[]): Array<{ start: string; end: string }> {
  const sorted = sortWorkWindows(windows).map((w) => ({
    start: normalizeTimeToSeconds(w.start_time),
    end: normalizeTimeToSeconds(w.end_time),
  }))
  if (sorted.length === 0) return []

  const merged: Array<{ start: string; end: string }> = [sorted[0]]
  for (let i = 1; i < sorted.length; i++) {
    const current = sorted[i]
    const last = merged[merged.length - 1]
    if (current.start <= last.end) {
      if (current.end > last.end) {
        last.end = current.end
      }
    } else {
      merged.push(current)
    }
  }
  return merged
}

export function findAppointmentsOutsideWindows<T extends SchedulableAppointment>(
  appointments: T[],
  windows: EditableWindow[],
): T[] {
  const scheduled = appointments.filter((apt) => apt.status === 'scheduled')
  if (scheduled.length === 0) return []
  if (windows.length === 0) return scheduled

  const merged = mergeContinuousWindows(windows)

  return scheduled.filter((apt) => {
    const start = normalizeTimeToSeconds(apt.local_start_time)
    const end = normalizeTimeToSeconds(apt.local_end_time)
    const durationMs = Date.parse(apt.ends_at) - Date.parse(apt.starts_at)

    // Запись через полночь или длительностью ≥ суток не помещается в окна одного дня
    if (durationMs >= DAY_MS || (durationMs > 0 && end <= start)) {
      return true
    }

    return !merged.some((w) => w.start <= start && w.end >= end)
  })
}

export function validateWorkWindows(windows: EditableWindow[]): string | null {
  for (let i = 0; i < windows.length; i++) {
    const w = windows[i]
    if (!w.start_time || !w.end_time) {
      return 'Заполните время начала и окончания'
    }
    if (w.end_time <= w.start_time) {
      return 'Конец рабочего окна должен быть позже начала'
    }
  }

  for (let i = 0; i < windows.length; i++) {
    for (let j = i + 1; j < windows.length; j++) {
      const a = windows[i]
      const b = windows[j]
      // Два полуинтервала [s1, e1) и [s2, e2) пересекаются, если s1 < e2 && s2 < e1
      if (a.start_time < b.end_time && b.start_time < a.end_time) {
        return 'Рабочие окна одного дня не должны пересекаться'
      }
    }
  }

  return null
}
