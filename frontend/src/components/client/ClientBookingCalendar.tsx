import React from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { formatMonthTitle } from '../../lib/format'

export interface ClientBookingCalendarProps {
  month: string // YYYY-MM
  minMonth: string // YYYY-MM
  maxMonth: string // YYYY-MM
  selectedDate: string | null // YYYY-MM-DD
  availableDates: Set<string>
  today: string // YYYY-MM-DD
  onMonthChange: (nextMonth: string) => void
  onDateSelect: (date: string) => void
}

function shiftMonth(monthKey: string, delta: number): string {
  const [year, monthNum] = monthKey.split('-').map(Number)
  const date = new Date(year, monthNum - 1 + delta, 1)
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

export const ClientBookingCalendar: React.FC<ClientBookingCalendarProps> = ({
  month,
  minMonth,
  maxMonth,
  selectedDate,
  availableDates,
  today,
  onMonthChange,
  onDateSelect,
}) => {
  const [year, monthNum] = month.split('-').map(Number)
  const firstDay = new Date(year, monthNum - 1, 1)
  const startOffset = (firstDay.getDay() + 6) % 7 // Monday = 0
  const daysInMonth = new Date(year, monthNum, 0).getDate()

  const allDates: (string | null)[] = []
  for (let i = 0; i < startOffset; i += 1) {
    allDates.push(null)
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    allDates.push(`${year}-${String(monthNum).padStart(2, '0')}-${String(d).padStart(2, '0')}`)
  }

  const prevMonthKey = shiftMonth(month, -1)
  const nextMonthKey = shiftMonth(month, 1)
  const canGoPrev = prevMonthKey >= minMonth
  const canGoNext = nextMonthKey <= maxMonth

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-1">
        <button
          type="button"
          onClick={() => onMonthChange(prevMonthKey)}
          disabled={!canGoPrev}
          className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center text-text hover:text-primary disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          aria-label="Предыдущий месяц"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>

        <h3 className="font-heading font-bold text-text text-[22px] select-none">
          {formatMonthTitle(month)}
        </h3>

        <button
          type="button"
          onClick={() => onMonthChange(nextMonthKey)}
          disabled={!canGoNext}
          className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center text-text hover:text-primary disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          aria-label="Следующий месяц"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      </div>

      <div className="grid grid-cols-[repeat(7,minmax(0,1fr))] text-center">
        {['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((dayName) => (
          <div key={dayName} className="text-sm leading-normal text-muted font-medium select-none">
            {dayName}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-[repeat(7,minmax(0,1fr))] gap-y-1">
        {allDates.map((date, index) => {
          if (!date) {
            return <div key={`empty-${index}`} className="min-h-[44px] w-full" />
          }

          const isAvailable = availableDates.has(date)
          const isSelected = date === selectedDate
          const isToday = date === today

          let markerClasses =
            'relative z-10 w-[min(36px,calc(100%-4px))] aspect-square rounded-full flex items-center justify-center text-sm font-medium transition-colors select-none'

          if (isSelected) {
            markerClasses += ' bg-primary text-surface border-2 border-primary font-semibold'
          } else if (isAvailable) {
            markerClasses += ' border-2 border-primary bg-surface text-text'
          } else {
            markerClasses += ' text-muted/45 bg-transparent'
          }

          if (isToday) {
            markerClasses += ' ring-2 ring-accent'
          }

          return (
            <button
              key={date}
              type="button"
              disabled={!isAvailable}
              onClick={() => onDateSelect(date)}
              aria-label={date}
              aria-pressed={isSelected}
              className={`relative flex items-center justify-center min-h-[44px] w-full rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                isAvailable ? 'cursor-pointer' : 'cursor-not-allowed'
              }`}
            >
              {isSelected ? (
                <span
                  className="absolute w-[min(42px,100%)] aspect-square rounded-full bg-primary-soft pointer-events-none"
                  aria-hidden="true"
                />
              ) : null}
              <span className={markerClasses}>{date.split('-')[2].replace(/^0/, '')}</span>
            </button>
          )
        })}
      </div>

      <div className="flex items-center justify-center gap-4 pt-1 text-sm text-muted flex-wrap">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-full border-2 border-primary inline-block" />
          <span>Есть окна</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-full bg-primary inline-block" />
          <span>Выбрано</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-full ring-2 ring-accent inline-block" />
          <span>Сегодня</span>
        </span>
      </div>
    </div>
  )
}
