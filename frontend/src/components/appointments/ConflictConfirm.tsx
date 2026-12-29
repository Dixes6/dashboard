import React from 'react'
import type { NeedsConfirmationDetail } from '../../api/appointments'
import type { DuplicateClientDetail, DuplicateClientMatch } from '../../api/clients'
import type { AppointmentResponse, WorkWindowResponse } from '../../api'
import { formatPhone, formatTime } from '../../lib'
import { formatGroupedServices } from '../../lib/appointments'

interface ConflictConfirmProps {
  detail?: NeedsConfirmationDetail
  duplicateDetail?: DuplicateClientDetail
  dayAppointments?: AppointmentResponse[]
  workWindows?: WorkWindowResponse[]
  onSelectExisting?: (match: DuplicateClientMatch) => void
  onConfirm: () => void
  onCancel: () => void
  confirmLabel?: string
  cancelLabel?: string
  isLoading?: boolean
}

function getDuplicateTitle(matches: DuplicateClientMatch[]): string {
  const hasNameMatch = matches.some((m) => m.matched_by === 'name' || m.matched_by === 'both')
  const hasPhoneMatch = matches.some((m) => m.matched_by === 'phone' || m.matched_by === 'both')

  if (hasNameMatch && hasPhoneMatch) {
    return 'Клиент с таким именем и номером уже есть'
  }
  if (hasPhoneMatch) {
    return 'Клиент с таким номером уже есть'
  }
  return 'Клиент с таким именем уже есть'
}

export const ConflictConfirm: React.FC<ConflictConfirmProps> = (props) => {
  if (props.duplicateDetail !== undefined) {
    const { duplicateDetail, onSelectExisting, onConfirm, onCancel, isLoading } = props
    const { matches } = duplicateDetail
    const title = getDuplicateTitle(matches)
    const showSingleSelectButton = Boolean(onSelectExisting) && matches.length === 1
    const showPerRowSelectButton = Boolean(onSelectExisting) && matches.length > 1

    return (
      <div className="space-y-4 font-sans text-text">
        <div className="p-3.5 bg-danger/10 border border-danger/30 rounded-btn space-y-3">
          <p className="text-sm font-bold text-danger leading-snug">{title}</p>

          <div className="max-h-[38dvh] overflow-y-auto space-y-2 pr-0.5">
            {matches.map((match) => (
              <div
                key={match.id}
                className="p-3 rounded-btn bg-surface border border-border flex items-center justify-between gap-2.5"
              >
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-text truncate">{match.name}</p>
                  {match.phone ? (
                    <p className="text-sm text-muted truncate">{formatPhone(match.phone)}</p>
                  ) : null}
                </div>

                {showPerRowSelectButton && onSelectExisting ? (
                  <button
                    type="button"
                    onClick={() => onSelectExisting(match)}
                    disabled={isLoading}
                    className="shrink-0 min-h-[44px] h-11 px-3.5 bg-primary text-surface rounded-btn text-sm font-semibold flex items-center justify-center transition-opacity hover:opacity-90 cursor-pointer disabled:opacity-60"
                  >
                    Это он
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          {showSingleSelectButton && onSelectExisting && matches[0] ? (
            <button
              type="button"
              onClick={() => onSelectExisting(matches[0])}
              disabled={isLoading}
              className="w-full h-11 min-h-[44px] bg-primary text-surface rounded-btn text-sm font-semibold flex items-center justify-center transition-opacity hover:opacity-90 cursor-pointer disabled:opacity-60"
            >
              Это он
            </button>
          ) : null}

          <button
            type="button"
            onClick={onCancel}
            disabled={isLoading}
            className="w-full h-11 min-h-[44px] bg-surface border border-border text-text rounded-btn text-sm font-semibold flex items-center justify-center transition-colors hover:bg-bg cursor-pointer disabled:opacity-60"
          >
            Изменить имя/телефон
          </button>

          <button
            type="button"
            onClick={onConfirm}
            disabled={isLoading}
            className="w-full h-11 min-h-[44px] bg-surface border border-border text-text rounded-btn text-sm font-semibold flex items-center justify-center transition-colors hover:bg-bg cursor-pointer disabled:opacity-60"
          >
            {isLoading ? 'Сохраняем…' : 'Оставить как есть'}
          </button>
        </div>
      </div>
    )
  }

  const {
    detail,
    dayAppointments = [],
    workWindows = [],
    onConfirm,
    onCancel,
    confirmLabel = 'Всё равно записать',
    cancelLabel = 'Изменить время',
    isLoading,
  } = props
  if (!detail) return null
  const hasWorkWindowWarning = detail.warnings.includes('outside_work_window')
  const hasOverlapWarning =
    detail.warnings.includes('overlaps_existing') || detail.overlapping_ids.length > 0

  const isDayOff = hasWorkWindowWarning && workWindows.length === 0
  const isOutsideHours = hasWorkWindowWarning && workWindows.length > 0

  // Заголовок карточки предупреждения в зависимости от конкретных причин
  let title = 'Предупреждение'
  if (isDayOff && !hasOverlapWarning) {
    title = 'Нерабочий день'
  } else if (isOutsideHours && !hasOverlapWarning) {
    title = 'Вне рабочего времени'
  } else if (hasOverlapWarning && !hasWorkWindowWarning) {
    title = 'Пересечение записей'
  } else if (hasWorkWindowWarning && hasOverlapWarning) {
    title = 'Запись вне графика и пересечение'
  }

  const getOverlapInfo = (id: number): string => {
    const apt = dayAppointments.find((a) => a.id === id)
    if (!apt) return `Запись #${id}`
    const services = formatGroupedServices(apt.services, ', ')
    const timeStr = `${formatTime(apt.local_start_time)}–${formatTime(apt.local_end_time)}`
    return `${apt.client.name}, ${timeStr}${services ? ` (${services})` : ''}`
  }

  // Нестандартные предупреждения (если бэкенд вернёт что-то новое)
  const unknownWarnings = detail.warnings.filter(
    (w) => w !== 'outside_work_window' && w !== 'overlaps_existing',
  )

  return (
    <div className="space-y-4 font-sans text-text">
      <div className="p-3.5 bg-danger/10 border border-danger/30 rounded-btn space-y-3">
        <p className="text-sm font-bold text-danger leading-tight">{title}</p>

        {/* 1. Случай: нерабочий день (нет окон вообще) */}
        {isDayOff ? (
          <p className="text-sm text-text leading-relaxed">
            На этот день не задано рабочее время (день отмечен как выходной).
          </p>
        ) : null}

        {/* 2. Случай: окна есть, но время сверх них */}
        {isOutsideHours ? (
          <div className="space-y-1 text-sm">
            <p className="text-text leading-relaxed">
              Время записи выходит за рамки рабочего времени мастера.
            </p>
            <p className="text-muted">
              Рабочее время дня:{' '}
              <span className="font-semibold text-text">
                {workWindows
                  .map((w) => `${formatTime(w.start_time)}–${formatTime(w.end_time)}`)
                  .join(', ')}
              </span>
            </p>
          </div>
        ) : null}

        {/* 3. Случай: пересечение с существующими записями */}
        {hasOverlapWarning ? (
          <div className="space-y-1.5 text-sm">
            <p className="text-text font-medium leading-relaxed">
              Время записи пересекается с другими записями:
            </p>
            <div className="space-y-1 pl-1">
              {detail.overlapping_ids.map((id) => (
                <div key={id} className="text-text leading-tight flex items-start gap-1.5">
                  <span className="text-danger font-bold select-none">•</span>
                  <span>{getOverlapInfo(id)}</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* 4. Неизвестные предупреждения на случай расширения бэкенда */}
        {unknownWarnings.length > 0 ? (
          <div className="space-y-1 text-sm text-muted">
            {unknownWarnings.map((w, i) => (
              <p key={i}>• {w}</p>
            ))}
          </div>
        ) : null}
      </div>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={onConfirm}
          disabled={isLoading}
          className="flex-1 h-11 min-h-[44px] bg-primary text-surface rounded-btn text-sm font-semibold flex items-center justify-center transition-opacity hover:opacity-90 cursor-pointer disabled:opacity-60"
        >
          {isLoading ? 'Сохраняем…' : confirmLabel}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={isLoading}
          className="flex-1 h-11 min-h-[44px] bg-surface border border-border text-text rounded-btn text-sm font-semibold flex items-center justify-center transition-colors hover:bg-bg cursor-pointer disabled:opacity-60"
        >
          {cancelLabel}
        </button>
      </div>
    </div>
  )
}
