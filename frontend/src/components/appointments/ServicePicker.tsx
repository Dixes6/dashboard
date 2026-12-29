import React, { useMemo } from 'react'
import { Check, Plus } from 'lucide-react'
import { useServices } from '../../api/services'
import type { ServiceResponse } from '../../api/services'
import { formatMoney, formatDuration } from '../../lib'
import {
  MAX_TOTAL_SERVICES,
  computeTotals,
  countServiceIds,
  setServiceQuantity,
} from '../../lib/appointments'
import { ServiceQuantityControls } from '../ui/ServiceQuantityControls'

interface ServicePickerProps {
  selectedIds: number[]
  onChange: (ids: number[]) => void
  error?: string | null
}

export const ServicePicker: React.FC<ServicePickerProps> = ({ selectedIds, onChange, error }) => {
  const { data: services, isLoading } = useServices({ includeArchived: true })

  const visibleServices = (services ?? []).filter(
    (s: ServiceResponse) => s.is_active || selectedIds.includes(s.id),
  )

  const counts = useMemo(() => countServiceIds(selectedIds), [selectedIds])
  const canAddMore = selectedIds.length < MAX_TOTAL_SERVICES

  const toggle = (id: number) => {
    const current = counts.get(id) ?? 0
    if (current > 0) {
      onChange(setServiceQuantity(selectedIds, id, 0))
    } else if (canAddMore) {
      onChange(setServiceQuantity(selectedIds, id, 1))
    }
  }

  const updateQuantity = (id: number, nextQuantity: number) => {
    onChange(setServiceQuantity(selectedIds, id, nextQuantity))
  }

  const selectedServices = selectedIds
    .map((id) => {
      const svc = (services ?? []).find((s) => s.id === id)
      return svc ? { price: svc.price, duration_minutes: svc.duration_minutes } : null
    })
    .filter(Boolean) as { price: number; duration_minutes: number }[]

  const totals = computeTotals(selectedServices)

  if (isLoading) {
    return <div className="text-sm text-muted py-2">Загрузка услуг…</div>
  }

  return (
    <div className="space-y-2">
      <label className="text-sm font-semibold text-text">Услуги</label>

      {visibleServices.length === 0 ? (
        <p className="text-sm text-muted py-2">Нет доступных услуг</p>
      ) : (
        <div className="space-y-2">
          {visibleServices.map((svc: ServiceResponse) => {
            const count = counts.get(svc.id) ?? 0
            const isSelected = count > 0
            const showMultipleControls = isSelected && (svc.allow_multiple || count > 1)
            const totalLinePrice = svc.price * Math.max(1, count)

            if (showMultipleControls) {
              return (
                <div
                  key={svc.id}
                  className="w-full p-3 rounded-btn border bg-primary-soft border-primary/50 text-text flex flex-col gap-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex-1 min-w-0">
                      <span className="text-sm font-semibold block leading-snug line-clamp-2 break-words">
                        {svc.name}
                      </span>
                      <span className="text-sm text-muted">
                        {formatDuration(svc.duration_minutes * count)}
                        {count > 1 ? ` · ${formatMoney(svc.price)} × ${count}` : ''}
                      </span>
                    </div>
                    <span className="text-sm font-bold text-text shrink-0">
                      {formatMoney(totalLinePrice)}
                    </span>
                  </div>

                  <ServiceQuantityControls
                    serviceName={svc.name}
                    quantity={count}
                    totalSelectedCount={selectedIds.length}
                    onChange={(nextQty) => updateQuantity(svc.id, nextQty)}
                  />
                </div>
              )
            }

            return (
              <button
                key={svc.id}
                type="button"
                aria-pressed={isSelected}
                disabled={!isSelected && !canAddMore}
                onClick={() => toggle(svc.id)}
                className={`w-full text-left p-3 rounded-btn border transition-colors cursor-pointer min-h-[52px] flex items-center justify-between gap-2 disabled:opacity-50 disabled:cursor-not-allowed ${
                  isSelected
                    ? 'bg-primary-soft border-primary/50 text-text'
                    : 'bg-surface border-border hover:border-primary/30 hover:bg-primary-soft/20 text-text'
                }`}
              >
                <div className="flex-1 min-w-0">
                  <span className="text-sm font-semibold block leading-snug line-clamp-2 break-words">
                    {svc.name}
                  </span>
                  <span className="text-sm text-muted">
                    {formatDuration(svc.duration_minutes)}
                    {svc.allow_multiple ? ' · можно несколько' : ''}
                  </span>
                </div>
                <div className="shrink-0 flex items-center gap-2">
                  <span className="text-sm font-bold text-text">{formatMoney(svc.price)}</span>
                  {svc.allow_multiple ? (
                    <span
                      className="w-7 h-7 rounded-full bg-primary-soft text-primary flex items-center justify-center"
                      aria-hidden="true"
                    >
                      <Plus className="w-4 h-4" />
                    </span>
                  ) : isSelected ? (
                    <span className="w-5 h-5 rounded-full bg-primary text-surface text-xs flex items-center justify-center font-bold leading-none">
                      <Check className="w-3.5 h-3.5" />
                    </span>
                  ) : null}
                </div>
              </button>
            )
          })}
        </div>
      )}

      {error ? <p className="text-sm text-danger font-medium">{error}</p> : null}

      {selectedIds.length > 0 ? (
        <div className="p-3 rounded-btn bg-bg border border-border text-sm text-text font-medium">
          Итого по прайсу:{' '}
          <span className="font-bold">{formatMoney(totals.price)}</span>
          {totals.minutes > 0 ? (
            <span className="text-muted"> · {formatDuration(totals.minutes)}</span>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
