import React from 'react'
import { Minus, Plus } from 'lucide-react'
import {
  MAX_SERVICE_QUANTITY,
  MAX_TOTAL_SERVICES,
  QUICK_SERVICE_QUANTITIES,
} from '../../lib/appointments'

export interface ServiceQuantityControlsProps {
  serviceName: string
  quantity: number
  totalSelectedCount: number
  maxQuantity?: number
  onChange: (nextQuantity: number) => void
}

export const ServiceQuantityControls: React.FC<ServiceQuantityControlsProps> = ({
  serviceName,
  quantity,
  totalSelectedCount,
  maxQuantity = MAX_SERVICE_QUANTITY,
  onChange,
}) => {
  const otherCount = totalSelectedCount - quantity
  const effectiveMax = Math.max(quantity, Math.min(maxQuantity, MAX_TOTAL_SERVICES - otherCount))
  const canIncrement = quantity < effectiveMax

  return (
    <div className="flex flex-col gap-2 pt-2.5 border-t border-primary/20">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm text-muted font-medium">Количество</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onChange(quantity - 1)}
            aria-label={
              quantity <= 1
                ? `Убрать услугу: ${serviceName}`
                : `Уменьшить количество: ${serviceName}`
            }
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-btn bg-surface border border-border text-text hover:border-primary/40 flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Minus className="w-4 h-4" />
          </button>

          <span
            className="min-w-[28px] text-center text-base font-bold text-text tabular-nums"
            aria-live="polite"
          >
            {quantity}
          </span>

          <button
            type="button"
            onClick={() => onChange(quantity + 1)}
            disabled={!canIncrement}
            aria-label={`Увеличить количество: ${serviceName}`}
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-btn bg-primary text-surface hover:bg-primary-ink disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-1.5">
        {QUICK_SERVICE_QUANTITIES.map((preset) => {
          const isActive = quantity === preset
          const isDisabled = preset > effectiveMax
          return (
            <button
              key={preset}
              type="button"
              disabled={isDisabled}
              aria-pressed={isActive}
              aria-label={`Выбрать ${preset} шт. для ${serviceName}`}
              onClick={() => onChange(preset)}
              className={`min-h-[44px] rounded-btn border text-sm font-semibold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                isActive
                  ? 'bg-primary text-surface border-primary shadow-soft'
                  : 'bg-surface text-text border-border hover:border-primary/40'
              }`}
            >
              {preset}
            </button>
          )
        })}
      </div>
    </div>
  )
}
