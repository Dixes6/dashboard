import React, { useMemo, useState } from 'react'
import { CalendarDays, Check, ChevronLeft, Clock, Plus } from 'lucide-react'
import {
  useClientServices,
  useClientSlots,
  useCreateBookingRequest,
  type ClientServiceResponse,
  type SlotItemResponse,
} from '../../api/clientPortal'
import { getApiErrorCode } from '../../api/clientPortalClient'
import {
  MAX_TOTAL_SERVICES,
  countServiceIds,
  setServiceQuantity,
} from '../../lib/appointments'
import { formatDate, formatDuration, formatMoney, formatTime } from '../../lib/format'
import { Button, Card, ServiceQuantityControls, Spinner, useToast } from '../ui'
import { ClientBookingCalendar } from './ClientBookingCalendar'

export type BookingStep = 1 | 2 | 3

export interface ClientBookingFlowProps {
  onExit: () => void
  onSubmitted: () => void
}

const BOOKING_RANGE_DAYS = 60

function formatLocalDateKey(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function addDays(date: Date, days: number): Date {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  copy.setDate(copy.getDate() + days)
  return copy
}

function getBookingDateRange() {
  const now = new Date()
  const startKey = formatLocalDateKey(now)
  const endKey = formatLocalDateKey(addDays(now, BOOKING_RANGE_DAYS - 1))
  return {
    dateFrom: startKey,
    dateTo: endKey,
    minMonth: startKey.slice(0, 7),
    maxMonth: endKey.slice(0, 7),
    todayKey: startKey,
  }
}

export const ClientBookingFlow: React.FC<ClientBookingFlowProps> = ({
  onExit,
  onSubmitted,
}) => {
  const { showToast } = useToast()
  const [step, setStep] = useState<BookingStep>(1)
  const [selectedServiceIds, setSelectedServiceIds] = useState<number[]>([])
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [selectedSlot, setSelectedSlot] = useState<SlotItemResponse | null>(null)
  const [comment, setComment] = useState('')
  const [submitError, setSubmitError] = useState<string | null>(null)

  const [{ dateFrom, dateTo, minMonth, maxMonth, todayKey }] = useState(getBookingDateRange)

  const [selectedMonth, setSelectedMonth] = useState<string | null>(null)

  const servicesQuery = useClientServices(true)
  const slotsQuery = useClientSlots(selectedServiceIds, dateFrom, dateTo, step >= 2)
  const createRequestMutation = useCreateBookingRequest()

  const services = useMemo(() => servicesQuery.data ?? [], [servicesQuery.data])

  const selectedServices = useMemo(
    () =>
      selectedServiceIds
        .map((id) => services.find((service) => service.id === id))
        .filter((service): service is ClientServiceResponse => Boolean(service)),
    [selectedServiceIds, services],
  )

  const totalPrice = useMemo(() => {
    if (step >= 2 && slotsQuery.data) {
      return slotsQuery.data.total_price
    }
    return selectedServices.reduce((sum, s) => sum + s.price, 0)
  }, [step, slotsQuery.data, selectedServices])

  const totalDuration = useMemo(() => {
    if (step >= 2 && slotsQuery.data) {
      return slotsQuery.data.total_duration_minutes
    }
    return selectedServices.reduce((sum, s) => sum + s.duration_minutes, 0)
  }, [step, slotsQuery.data, selectedServices])

  const slotsByDate = useMemo(() => {
    const map = new Map<string, SlotItemResponse[]>()
    for (const day of slotsQuery.data?.days ?? []) {
      if (day.slots.length > 0) {
        map.set(day.date, day.slots)
      }
    }
    return map
  }, [slotsQuery.data])

  const availableDates = useMemo(() => new Set<string>(slotsByDate.keys()), [slotsByDate])

  const effectiveSelectedDate = useMemo(() => {
    if (selectedDate && availableDates.has(selectedDate)) {
      return selectedDate
    }
    const sorted = Array.from(availableDates).sort()
    return sorted[0] ?? null
  }, [selectedDate, availableDates])

  const calendarMonth = useMemo(() => {
    if (selectedMonth) return selectedMonth
    if (effectiveSelectedDate) return effectiveSelectedDate.slice(0, 7)
    return minMonth
  }, [selectedMonth, effectiveSelectedDate, minMonth])

  const currentDaySlots = useMemo(() => {
    if (!effectiveSelectedDate) return []
    return slotsByDate.get(effectiveSelectedDate) ?? []
  }, [effectiveSelectedDate, slotsByDate])

  const effectiveSelectedSlot = useMemo(() => {
    if (!selectedSlot) return null
    return currentDaySlots.find((slot) => slot.starts_at === selectedSlot.starts_at) ?? null
  }, [selectedSlot, currentDaySlots])

  const serviceCounts = useMemo(
    () => countServiceIds(selectedServiceIds),
    [selectedServiceIds],
  )

  const groupedSelectedServices = useMemo(() => {
    const result: { service: ClientServiceResponse; count: number }[] = []
    const seen = new Set<number>()
    for (const id of selectedServiceIds) {
      if (seen.has(id)) continue
      seen.add(id)
      const service = services.find((item) => item.id === id)
      if (service) {
        result.push({ service, count: serviceCounts.get(id) ?? 1 })
      }
    }
    return result
  }, [selectedServiceIds, services, serviceCounts])

  const canAddMoreServices = selectedServiceIds.length < MAX_TOTAL_SERVICES

  const toggleService = (serviceId: number) => {
    const current = serviceCounts.get(serviceId) ?? 0
    if (current > 0) {
      setSelectedServiceIds((prev) => setServiceQuantity(prev, serviceId, 0))
    } else if (canAddMoreServices) {
      setSelectedServiceIds((prev) => setServiceQuantity(prev, serviceId, 1))
    }
    setSelectedSlot(null)
    setSubmitError(null)
  }

  const updateServiceQuantity = (serviceId: number, nextQuantity: number) => {
    setSelectedServiceIds((prev) => setServiceQuantity(prev, serviceId, nextQuantity))
    setSelectedSlot(null)
    setSubmitError(null)
  }

  const handleGoToStep2 = () => {
    if (selectedServiceIds.length === 0) return
    setSubmitError(null)
    setStep(2)
  }

  const handleSubmitRequest = async () => {
    if (!effectiveSelectedSlot || selectedServiceIds.length === 0) return
    setSubmitError(null)

    try {
      await createRequestMutation.mutateAsync({
        service_ids: selectedServiceIds,
        starts_at: effectiveSelectedSlot.starts_at,
        note: comment.trim() ? comment.trim() : null,
      })
      showToast('Заявка отправлена мастеру', 'success')
      onSubmitted()
    } catch (err) {
      const code = getApiErrorCode(err)
      const fallbackMessage = 'Не удалось отправить заявку. Попробуйте ещё раз.'
      const message = err instanceof Error && err.message ? err.message : fallbackMessage

      if (code === 'slot_unavailable') {
        const text = `${message}. Мы обновили список свободного времени — выберите другой слот.`
        setSubmitError(text)
        showToast('Выбранное время уже недоступно', 'danger')
      } else {
        setSubmitError(message)
        showToast(message, 'danger')
      }
    }
  }

  if (step === 1) {
    return (
      <div className="flex-1 flex flex-col gap-4 pb-24">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onExit}
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-btn flex items-center justify-center text-text hover:bg-primary-soft transition-colors cursor-pointer"
            aria-label="Назад в кабинет"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div>
            <p className="text-sm text-muted font-medium">Шаг 1 из 3</p>
            <h2 className="font-heading text-2xl font-bold text-text leading-tight">
              Выберите услуги
            </h2>
          </div>
        </div>

        {servicesQuery.isLoading ? (
          <Card className="p-8 flex items-center justify-center">
            <Spinner size="lg" />
          </Card>
        ) : servicesQuery.isError ? (
          <Card className="p-5 flex flex-col items-center text-center gap-3">
            <p className="text-sm text-danger">Не удалось загрузить список услуг.</p>
            <Button type="button" variant="secondary" onClick={() => servicesQuery.refetch()}>
              Повторить
            </Button>
          </Card>
        ) : services.length === 0 ? (
          <Card className="p-5 text-center text-sm text-muted">
            Пока нет доступных услуг для онлайн-записи.
          </Card>
        ) : (
          <div className="flex flex-col gap-2.5" role="list" aria-label="Список услуг">
            {services.map((service) => {
              const count = serviceCounts.get(service.id) ?? 0
              const isSelected = count > 0

              if (isSelected && service.allow_multiple) {
                return (
                  <div
                    key={service.id}
                    role="listitem"
                    className="w-full text-left p-4 rounded-card border bg-primary-soft/60 border-primary shadow-soft flex flex-col gap-2.5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold text-text leading-snug">
                          {service.name}
                        </div>
                        <div className="flex items-center gap-2 mt-1.5 text-sm flex-wrap">
                          <span className="font-bold text-text">
                            {formatMoney(service.price * count)}
                          </span>
                          {count > 1 ? (
                            <span className="text-muted">
                              ({formatMoney(service.price)} × {count})
                            </span>
                          ) : null}
                          <span className="text-border">·</span>
                          <span className="text-muted inline-flex items-center gap-1">
                            <Clock className="w-4 h-4" />
                            {formatDuration(service.duration_minutes * count)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <ServiceQuantityControls
                      serviceName={service.name}
                      quantity={count}
                      totalSelectedCount={selectedServiceIds.length}
                      onChange={(nextQty) => updateServiceQuantity(service.id, nextQty)}
                    />
                  </div>
                )
              }

              return (
                <button
                  key={service.id}
                  type="button"
                  role="listitem"
                  aria-pressed={isSelected}
                  disabled={!isSelected && !canAddMoreServices}
                  onClick={() => toggleService(service.id)}
                  className={`w-full text-left p-4 rounded-card border transition-colors cursor-pointer min-h-[68px] flex items-start justify-between gap-3 disabled:opacity-50 disabled:cursor-not-allowed ${
                    isSelected
                      ? 'bg-primary-soft/60 border-primary shadow-soft'
                      : 'bg-surface border-border hover:border-primary/40 shadow-soft'
                  }`}
                >
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-text leading-snug">
                      {service.name}
                    </div>
                    <div className="flex items-center gap-2 mt-1.5 text-sm flex-wrap">
                      <span className="font-bold text-text">{formatMoney(service.price)}</span>
                      <span className="text-border">·</span>
                      <span className="text-muted inline-flex items-center gap-1">
                        <Clock className="w-4 h-4" />
                        {formatDuration(service.duration_minutes)}
                      </span>
                      {service.allow_multiple ? (
                        <span className="text-muted">· можно несколько</span>
                      ) : null}
                    </div>
                  </div>

                  {service.allow_multiple ? (
                    <div
                      className="w-8 h-8 min-w-[32px] rounded-full bg-primary-soft text-primary flex items-center justify-center mt-0.5"
                      aria-hidden="true"
                    >
                      <Plus className="w-4 h-4" />
                    </div>
                  ) : (
                    <div
                      className={`w-7 h-7 min-w-[28px] rounded-full border-2 flex items-center justify-center mt-0.5 transition-colors ${
                        isSelected
                          ? 'bg-primary border-primary text-surface'
                          : 'border-border bg-surface text-transparent'
                      }`}
                      aria-hidden="true"
                    >
                      <Check className="w-4 h-4" />
                    </div>
                  )}
                </button>
              )
            })}
          </div>
        )}

        <div className="sticky bottom-0 z-20 -mx-4 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] bg-surface/95 backdrop-blur-md border-t border-border shadow-soft flex items-center justify-between gap-3 mt-auto">
          <div className="min-w-0">
            <div className="text-sm text-muted font-medium">
              {selectedServices.length > 0
                ? formatDuration(totalDuration)
                : 'Услуги не выбраны'}
            </div>
            <div className="text-lg font-bold text-text leading-tight">
              {formatMoney(totalPrice)}
            </div>
          </div>

          <Button
            type="button"
            variant="primary"
            disabled={selectedServices.length === 0}
            onClick={handleGoToStep2}
            className="shrink-0 px-4"
          >
            Выбрать дату
          </Button>
        </div>
      </div>
    )
  }

  if (step === 2) {
    const selectedRangeLabel =
      effectiveSelectedSlot !== null
        ? `${formatTime(effectiveSelectedSlot.local_start_time)} – ${formatTime(effectiveSelectedSlot.local_end_time)}`
        : null

    return (
      <div className="flex-1 flex flex-col gap-4 pb-6">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setStep(1)}
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-btn flex items-center justify-center text-text hover:bg-primary-soft transition-colors cursor-pointer"
            aria-label="Назад к услугам"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div>
            <p className="text-sm text-muted font-medium">
              Шаг 2 из 3 · {formatDuration(totalDuration)} · {formatMoney(totalPrice)}
            </p>
            <h2 className="font-heading text-2xl font-bold text-text leading-tight">
              Дата и время
            </h2>
          </div>
        </div>

        {slotsQuery.isLoading ? (
          <Card className="p-8 flex items-center justify-center">
            <Spinner size="lg" />
          </Card>
        ) : slotsQuery.isError ? (
          <Card className="p-5 flex flex-col items-center text-center gap-3">
            <p className="text-sm text-danger">Не удалось загрузить свободные окна.</p>
            <Button type="button" variant="secondary" onClick={() => slotsQuery.refetch()}>
              Повторить
            </Button>
          </Card>
        ) : (
          <>
            <Card className="p-4 flex flex-col gap-2">
              <ClientBookingCalendar
                month={calendarMonth}
                minMonth={minMonth}
                maxMonth={maxMonth}
                selectedDate={effectiveSelectedDate}
                availableDates={availableDates}
                today={todayKey}
                onMonthChange={setSelectedMonth}
                onDateSelect={(date) => {
                  setSelectedDate(date)
                  setSelectedSlot(null)
                }}
              />
              <p className="text-sm text-muted text-center">
                Запись день в день недоступна — выбрать можно только будущие дни.
              </p>
            </Card>

            <Card className="p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-heading text-xl font-semibold text-text">
                  {effectiveSelectedDate
                    ? formatDate(effectiveSelectedDate, 'd MMMM, EEEE')
                    : 'Свободные даты'}
                </h3>
              </div>

              {!effectiveSelectedDate ? (
                <p className="text-sm text-muted">
                  На ближайшие {BOOKING_RANGE_DAYS} дней нет свободных окон для выбранных услуг.
                </p>
              ) : currentDaySlots.length === 0 ? (
                <p className="text-sm text-muted">
                  В этот день выбранная длительность не помещается. Выберите другую дату.
                </p>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {currentDaySlots.map((slot) => {
                    const isActive = effectiveSelectedSlot?.starts_at === slot.starts_at
                    const startLabel = formatTime(slot.local_start_time)
                    return (
                      <button
                        key={slot.starts_at}
                        type="button"
                        onClick={() => setSelectedSlot(slot)}
                        aria-pressed={isActive}
                        className={`min-h-[44px] rounded-btn border text-sm font-semibold transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-primary text-surface border-primary shadow-soft'
                            : 'bg-bg/60 text-text border-border hover:border-primary/40 hover:bg-primary-soft/50'
                        }`}
                      >
                        {startLabel}
                      </button>
                    )
                  })}
                </div>
              )}

              {effectiveSelectedDate && currentDaySlots.length > 0 ? (
                <p className="text-sm text-muted">
                  Если удобнее чуть другое время, укажите его в комментарии на следующем шаге.
                </p>
              ) : null}

              {selectedRangeLabel ? (
                <div className="p-3 rounded-btn bg-primary-soft/60 border border-primary/25 flex items-center justify-between gap-2">
                  <span className="text-sm text-muted font-medium">Время визита</span>
                  <span className="text-sm font-bold text-primary-ink">{selectedRangeLabel}</span>
                </div>
              ) : null}
            </Card>
          </>
        )}

        <Button
          type="button"
          variant="primary"
          className="w-full"
          disabled={!effectiveSelectedDate || !effectiveSelectedSlot}
          onClick={() => {
            setSubmitError(null)
            setStep(3)
          }}
        >
          Перейти к подтверждению
        </Button>
      </div>
    )
  }

  const slotStartLabel = effectiveSelectedSlot
    ? formatTime(effectiveSelectedSlot.local_start_time)
    : ''
  const slotEndLabel = effectiveSelectedSlot
    ? formatTime(effectiveSelectedSlot.local_end_time)
    : ''
  const dateLabel = effectiveSelectedDate
    ? formatDate(effectiveSelectedDate, 'd MMMM yyyy, EEEE')
    : 'Дата не выбрана'

  return (
    <div className="flex-1 flex flex-col gap-4 pb-6">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setStep(2)}
          className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-btn flex items-center justify-center text-text hover:bg-primary-soft transition-colors cursor-pointer"
          aria-label="Назад к выбору времени"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
        <div>
          <p className="text-sm text-muted font-medium">Шаг 3 из 3</p>
          <h2 className="font-heading text-2xl font-bold text-text leading-tight">
            Проверьте заявку
          </h2>
        </div>
      </div>

      <Card className="p-5 flex flex-col gap-4">
        <div className="flex items-start gap-3 pb-3 border-b border-border">
          <div className="w-10 h-10 rounded-btn bg-primary-soft text-primary flex items-center justify-center shrink-0">
            <CalendarDays className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-base font-semibold text-text capitalize">{dateLabel}</div>
            {slotStartLabel && slotEndLabel ? (
              <div className="text-sm text-primary-ink font-semibold mt-0.5">
                {slotStartLabel} – {slotEndLabel} ({formatDuration(totalDuration)})
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex flex-col gap-2 pb-3 border-b border-border">
          <div className="text-sm text-muted font-medium">Выбранные услуги</div>
          {groupedSelectedServices.map(({ service, count }) => (
            <div key={service.id} className="flex items-start justify-between gap-3 text-sm">
              <span className="text-text">
                {count > 1 ? `${service.name} × ${count}` : service.name}
              </span>
              <span className="font-semibold text-text shrink-0">
                {formatMoney(service.price * count)}
              </span>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium text-muted">Итоговая сумма</span>
          <span className="text-2xl font-bold text-text">{formatMoney(totalPrice)}</span>
        </div>
      </Card>

      <Card className="p-4 flex flex-col gap-2">
        <label htmlFor="client-booking-comment" className="text-sm font-medium text-text">
          Комментарий мастеру <span className="text-muted font-normal">(необязательно)</span>
        </label>
        <textarea
          id="client-booking-comment"
          rows={3}
          maxLength={1000}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder="Пожелания по дизайну или удобному времени (например, «Смогу к 14:30»)"
          className="w-full p-3 rounded-btn bg-surface border border-border text-text placeholder:text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary resize-none text-sm"
        />
      </Card>

      {submitError ? (
        <div
          role="alert"
          className="p-3.5 rounded-btn border border-danger/30 bg-danger/10 text-danger text-sm flex flex-col gap-2"
        >
          <span>{submitError}</span>
          <button
            type="button"
            onClick={() => {
              setSelectedSlot(null)
              setSubmitError(null)
              setStep(2)
            }}
            className="self-start text-sm font-semibold underline cursor-pointer min-h-[44px] inline-flex items-center"
          >
            Выбрать другое время
          </button>
        </div>
      ) : null}

      <p className="text-sm text-muted text-center px-2">
        После отправки заявка получит статус «Ожидает подтверждения». Мастер подтвердит её в
        ближайшее время.
      </p>

      <Button
        type="button"
        variant="primary"
        className="w-full"
        loading={createRequestMutation.isPending}
        disabled={!effectiveSelectedDate || !effectiveSelectedSlot}
        onClick={handleSubmitRequest}
      >
        Отправить заявку
      </Button>
    </div>
  )
}
