import React from 'react'
import { X } from 'lucide-react'
import type { ClientBookingItemResponse } from '../../api/clientPortal'
import { formatGroupedServices } from '../../lib/appointments'
import { formatDate, formatDuration, formatMoney, formatTime } from '../../lib/format'
import { Button, Card } from '../ui'
import { getBookingStatusMeta } from './bookingStatus'

export interface ClientBookingCardProps {
  item: ClientBookingItemResponse
  variant?: 'nearest' | 'list'
  isConfirmingCancel: boolean
  isCancelling: boolean
  onRequestCancel: (item: ClientBookingItemResponse) => void
  onConfirmCancel: (item: ClientBookingItemResponse) => void
  onAbortCancel: () => void
}

export const ClientBookingCard: React.FC<ClientBookingCardProps> = ({
  item,
  variant = 'list',
  isConfirmingCancel,
  isCancelling,
  onRequestCancel,
  onConfirmCancel,
  onAbortCancel,
}) => {
  const statusMeta = getBookingStatusMeta(item.status)
  const servicesLabel = formatGroupedServices(item.services, ' + ')
  const startLabel = formatTime(item.local_start_time)
  const endLabel = formatTime(item.local_end_time)

  if (variant === 'nearest') {
    return (
      <Card className="p-5 flex flex-col gap-3 border-primary/30 bg-surface">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-sm text-muted font-medium">Ближайший визит</div>
            <div className="font-heading text-2xl font-bold text-text leading-tight mt-0.5">
              {formatDate(item.local_date, 'd MMMM')}, {startLabel}
            </div>
          </div>
          <span
            className={`px-2.5 py-1 rounded-btn border text-sm font-semibold shrink-0 text-center ${statusMeta.className}`}
          >
            {statusMeta.label}
          </span>
        </div>

        <div className="text-sm text-text leading-snug">{servicesLabel}</div>

        <div className="flex items-center justify-between gap-3 pt-2 border-t border-border">
          <div className="min-w-0">
            <span className="text-base font-bold text-text">{formatMoney(item.final_price)}</span>
            <span className="text-sm text-muted ml-2">
              {formatDuration(item.total_duration_minutes)}
            </span>
          </div>

          {item.can_cancel ? (
            isConfirmingCancel ? (
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  type="button"
                  variant="danger"
                  loading={isCancelling}
                  onClick={() => onConfirmCancel(item)}
                  className="min-h-[44px] h-11 px-3 text-sm"
                >
                  Да
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={isCancelling}
                  onClick={onAbortCancel}
                  aria-label="Не отменять"
                  className="min-h-[44px] min-w-[44px] h-11 px-3 text-sm"
                >
                  <X className="w-4 h-4" />
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                variant="secondary"
                onClick={() => onRequestCancel(item)}
                className="min-h-[44px] h-11 px-4 text-sm shrink-0"
              >
                Отменить
              </Button>
            )
          ) : null}
        </div>
      </Card>
    )
  }

  return (
    <Card className="p-4 flex flex-col gap-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-base font-semibold text-text">
            {formatDate(item.local_date, 'd MMMM yyyy')}
          </div>
          <div className="text-sm text-muted">
            {startLabel} – {endLabel} · {formatDuration(item.total_duration_minutes)}
          </div>
        </div>
        <span
          className={`px-2.5 py-1 rounded-btn border text-sm font-semibold shrink-0 text-center ${statusMeta.className}`}
        >
          {statusMeta.label}
        </span>
      </div>

      <div className="text-sm text-text leading-snug">{servicesLabel}</div>

      {item.client_note ? (
        <div className="text-sm text-muted bg-bg border border-border rounded-btn px-3 py-2">
          <span className="font-semibold text-text">Комментарий: </span>
          {item.client_note}
        </div>
      ) : null}

      {item.rejection_reason ? (
        <div className="text-sm text-danger bg-danger/10 border border-danger/25 rounded-btn px-3 py-2">
          <span className="font-semibold">Причина отказа: </span>
          {item.rejection_reason}
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-2 pt-2 border-t border-border">
        <span className="text-base font-bold text-text">{formatMoney(item.final_price)}</span>
        {item.can_cancel ? (
          isConfirmingCancel ? (
            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                type="button"
                variant="danger"
                loading={isCancelling}
                onClick={() => onConfirmCancel(item)}
                className="min-h-[44px] h-11 px-3 text-sm"
              >
                Подтвердить
              </Button>
              <button
                type="button"
                disabled={isCancelling}
                onClick={onAbortCancel}
                aria-label="Не отменять"
                className="min-h-[44px] min-w-[44px] rounded-btn border border-border text-muted flex items-center justify-center cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onRequestCancel(item)}
              className="min-h-[44px] px-3 rounded-btn text-sm font-semibold text-danger hover:bg-danger/10 transition-colors cursor-pointer"
            >
              Отменить
            </button>
          )
        ) : null}
      </div>
    </Card>
  )
}
