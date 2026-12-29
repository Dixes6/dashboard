import React, { useState, useCallback } from 'react'
import { Plus } from 'lucide-react'
import { BottomSheet } from '../ui/BottomSheet'
import { ClientPicker, type SelectedClient } from './ClientPicker'
import { ServicePicker } from './ServicePicker'
import { PriceField } from './PriceField'
import { ConflictConfirm } from './ConflictConfirm'
import { useCreateAppointment, NeedsConfirmationError, type NeedsConfirmationDetail } from '../../api/appointments'
import { DuplicateClientError, type DuplicateClientDetail, type DuplicateClientMatch } from '../../api/clients'
import { useDay, type AppointmentResponse } from '../../api/home'
import { useServices } from '../../api/services'
import type { components } from '../../api/schema'
import { formatDate, formatDuration, getTodayInTimezone } from '../../lib'
import { computeTotals, computeEnd, digitsOnly, isLocalDateTimeInFuture } from '../../lib/appointments'

type SettingResponse = components['schemas']['SettingResponse']
type AppointmentStatus = components['schemas']['AppointmentStatus']

const STATUS_OPTIONS: { id: AppointmentStatus; label: string; activeClass: string }[] = [
  {
    id: 'scheduled',
    label: 'Запланирована',
    activeClass: 'bg-primary text-surface shadow-soft border-primary',
  },
  {
    id: 'completed',
    label: 'Состоялась',
    activeClass: 'bg-success text-surface shadow-soft border-success',
  },
  {
    id: 'cancelled',
    label: 'Отменена',
    activeClass: 'bg-muted text-surface shadow-soft border-muted',
  },
  {
    id: 'no_show',
    label: 'Не пришёл',
    activeClass: 'bg-muted text-surface shadow-soft border-muted',
  },
]

interface AppointmentFormSheetProps {
  isOpen: boolean
  onClose: () => void
  selectedDate: string
  settings: SettingResponse
  dayAppointments: AppointmentResponse[]
  onSuccess: (localDate: string) => void
}

interface ValidationErrors {
  client?: string
  clientName?: string
  clientPhone?: string
  services?: string
  date?: string
  time?: string
}

// Внутренний компонент: получает key и полностью сбрасывается при изменении isOpen
const AppointmentFormInner: React.FC<AppointmentFormSheetProps> = ({
  isOpen,
  onClose,
  selectedDate,
  settings,
  dayAppointments,
  onSuccess,
}) => {
  const slotStepSeconds = settings.slot_step_minutes * 60
  const today = getTodayInTimezone(settings?.timezone ?? 'UTC')
  const isInitialPast = Boolean(selectedDate && selectedDate < today)

  const [client, setClient] = useState<SelectedClient | null>(null)
  const [selectedServiceIds, setSelectedServiceIds] = useState<number[]>([])
  const [date, setDate] = useState(selectedDate)
  const [time, setTime] = useState('10:00')
  const [status, setStatus] = useState<AppointmentStatus>(isInitialPast ? 'completed' : 'scheduled')
  const [finalPrice, setFinalPrice] = useState(0)
  const [priceOverridden, setPriceOverridden] = useState(false)
  const [note, setNote] = useState('')
  const [showNote, setShowNote] = useState(false)
  const [validationErrors, setValidationErrors] = useState<ValidationErrors>({})
  const [duplicateDetail, setDuplicateDetail] = useState<DuplicateClientDetail | null>(null)
  const [confirmDuplicate, setConfirmDuplicate] = useState(false)
  const [conflictDetail, setConflictDetail] = useState<NeedsConfirmationDetail | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)

  const isDateTimeInFuture = isLocalDateTimeInFuture(date, time, settings.timezone)

  const handleDateChange = (newDate: string) => {
    setDate(newDate)
    // Пропускаем промежуточный ввод года в <input type="date"> (например, 0002-12-31)
    if (!/^(19|20|21)\d{2}-\d{2}-\d{2}$/.test(newDate)) {
      return
    }
    if (isLocalDateTimeInFuture(newDate, time, settings.timezone)) {
      if (status === 'completed' || status === 'no_show') {
        setStatus('scheduled')
      }
    } else if (newDate < today && date >= today && status === 'scheduled') {
      setStatus('completed')
    }
  }

  const handleTimeChange = (newTime: string) => {
    setTime(newTime)
    if (
      isLocalDateTimeInFuture(date, newTime, settings.timezone) &&
      (status === 'completed' || status === 'no_show')
    ) {
      setStatus('scheduled')
    }
  }

  const createAppointment = useCreateAppointment()
  const { data: services } = useServices()
  const { data: dayData } = useDay(date || selectedDate)
  const currentWorkWindows = dayData?.work_windows ?? []
  const currentDayAppointments = dayData?.appointments ?? dayAppointments

  const selectedServices = selectedServiceIds.map((id) => {
    const svc = (services ?? []).find((s) => s.id === id)
    return svc ? { price: svc.price, duration_minutes: svc.duration_minutes } : null
  }).filter(Boolean) as { price: number; duration_minutes: number }[]

  const totals = computeTotals(selectedServices)
  const endTime = time ? computeEnd(date || selectedDate, time, totals.minutes) : null

  const handlePriceChange = useCallback((val: number, isOverridden: boolean) => {
    setFinalPrice(val)
    setPriceOverridden(isOverridden)
  }, [])

  const validate = (): ValidationErrors => {
    const errors: ValidationErrors = {}
    if (!client) {
      errors.client = 'Выберите клиента или добавьте нового'
    } else if (client.mode === 'new') {
      if (!client.name.trim()) {
        errors.clientName = 'Введите имя клиента'
      }
      const trimmedPhone = (client.phone ?? '').trim()
      if (trimmedPhone) {
        const phoneDigits = digitsOnly(trimmedPhone)
        if (phoneDigits.length < 10 || phoneDigits.length > 11) {
          errors.clientPhone = 'Введите корректный номер или оставьте поле пустым'
        }
      }
    } else if (!client.id) {
      errors.client = 'Выберите клиента из списка'
    }
    if (selectedServiceIds.length === 0) {
      errors.services = 'Выберите хотя бы одну услугу'
    }
    if (!date) errors.date = 'Укажите дату'
    if (!time) errors.time = 'Укажите время'
    return errors
  }

  const buildPayload = (
    force: boolean,
    confirmDup: boolean,
  ): Parameters<typeof createAppointment.mutateAsync>[0] => {
    const timeFormatted = time.length === 5 ? `${time}:00` : time
    const startsAt = `${date}T${timeFormatted}`

    const payload: Parameters<typeof createAppointment.mutateAsync>[0] = {
      starts_at: startsAt,
      service_ids: selectedServiceIds,
      status,
      force,
      confirm_duplicate: confirmDup,
    }

    if (client?.mode === 'existing' && client.id) {
      payload.client_id = client.id
    } else if (client?.mode === 'new') {
      const trimmedPhone = (client.phone ?? '').trim()
      payload.client = {
        name: client.name.trim(),
        phone: trimmedPhone ? trimmedPhone : null,
      }
    }

    if (priceOverridden) {
      payload.final_price = finalPrice
    }

    if (note.trim()) {
      payload.note = note.trim()
    }

    return payload
  }

  const submitWithFlags = async (force: boolean, confirmDup: boolean) => {
    setSubmitError(null)
    try {
      const result = await createAppointment.mutateAsync(buildPayload(force, confirmDup))
      setDuplicateDetail(null)
      setConflictDetail(null)
      onSuccess(result.local_date)
    } catch (err) {
      if (err instanceof DuplicateClientError) {
        setConflictDetail(null)
        setDuplicateDetail(err.detail)
      } else if (err instanceof NeedsConfirmationError) {
        setDuplicateDetail(null)
        setConflictDetail(err.detail)
      } else if (err instanceof Error) {
        setSubmitError(err.message)
        setDuplicateDetail(null)
        setConflictDetail(null)
      } else {
        setSubmitError('Не удалось создать запись')
        setDuplicateDetail(null)
        setConflictDetail(null)
      }
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitError(null)
    setDuplicateDetail(null)
    setConflictDetail(null)

    const errors = validate()
    if (Object.keys(errors).length > 0) {
      setValidationErrors(errors)
      return
    }
    setValidationErrors({})

    await submitWithFlags(false, confirmDuplicate)
  }

  const handleConfirmDuplicate = async () => {
    setConfirmDuplicate(true)
    await submitWithFlags(false, true)
  }

  const handleSelectExistingFromDuplicate = (match: DuplicateClientMatch) => {
    setClient({
      mode: 'existing',
      id: match.id,
      name: match.name,
      phone: match.phone,
    })
    setConfirmDuplicate(false)
    setDuplicateDetail(null)
    setValidationErrors((prev) => ({
      ...prev,
      client: undefined,
      clientName: undefined,
      clientPhone: undefined,
    }))
  }

  const handleForceConfirm = async () => {
    await submitWithFlags(true, confirmDuplicate)
  }

  const isLoading = createAppointment.isPending
  const titleDate = formatDate(date || selectedDate, 'd MMMM')

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title={`Новая запись, ${titleDate}`}
      className="max-h-[92dvh]"
    >
      {duplicateDetail ? (
        <ConflictConfirm
          duplicateDetail={duplicateDetail}
          onSelectExisting={handleSelectExistingFromDuplicate}
          onConfirm={handleConfirmDuplicate}
          onCancel={() => {
            setConfirmDuplicate(false)
            setDuplicateDetail(null)
          }}
          isLoading={isLoading}
        />
      ) : conflictDetail ? (
        <ConflictConfirm
          detail={conflictDetail}
          dayAppointments={currentDayAppointments}
          workWindows={currentWorkWindows}
          onConfirm={handleForceConfirm}
          onCancel={() => setConflictDetail(null)}
          isLoading={isLoading}
        />
      ) : (
        <form onSubmit={handleSubmit} className="space-y-5 text-text font-sans pb-2">
          {/* 1. Клиент */}
          <ClientPicker
            value={client}
            onChange={(nextClient) => {
              setClient(nextClient)
              setConfirmDuplicate(false)
              setValidationErrors((prev) => ({
                ...prev,
                client: undefined,
                clientName: undefined,
                clientPhone: undefined,
              }))
            }}
            error={validationErrors.client}
            nameError={validationErrors.clientName}
            phoneError={validationErrors.clientPhone}
          />

          {/* 2. Услуги */}
          <ServicePicker
            selectedIds={selectedServiceIds}
            onChange={(ids) => {
              setSelectedServiceIds(ids)
              setValidationErrors((prev) => ({ ...prev, services: undefined }))
            }}
            error={validationErrors.services}
          />

          {/* 3. Дата и время */}
          <div className="space-y-2">
            <label className="text-sm font-semibold text-text">Дата и время</label>
            <div className="flex gap-2">
              <input
                type="date"
                value={date}
                onChange={(e) => handleDateChange(e.target.value)}
                className={`flex-1 h-11 px-3 rounded-btn border bg-surface text-text text-sm focus:outline-none focus:ring-2 focus:ring-primary ${
                  validationErrors.date ? 'border-danger' : 'border-border'
                }`}
              />
              <input
                type="time"
                value={time}
                step={slotStepSeconds}
                onChange={(e) => handleTimeChange(e.target.value)}
                className={`flex-1 h-11 px-3 rounded-btn border bg-surface text-text text-sm focus:outline-none focus:ring-2 focus:ring-primary ${
                  validationErrors.time ? 'border-danger' : 'border-border'
                }`}
              />
            </div>
            {validationErrors.date || validationErrors.time ? (
              <p className="text-sm text-danger font-medium">
                {validationErrors.date || validationErrors.time}
              </p>
            ) : null}
            {endTime && totals.minutes > 0 ? (
              <p className="text-sm text-muted">
                Окончание:{' '}
                <span className="font-semibold text-text">{endTime}</span>
                {' · '}
                {formatDuration(totals.minutes)}
              </p>
            ) : null}
          </div>

          {/* 4. Статус: сетка 2×2 для читаемых кнопок на узких экранах */}
          <div className="space-y-1.5">
            <label className="text-sm font-semibold text-text">Статус</label>
            <div className="grid grid-cols-2 gap-2">
              {STATUS_OPTIONS.map((st) => {
                const isActive = status === st.id
                const isDisabled =
                  isDateTimeInFuture && (st.id === 'completed' || st.id === 'no_show')
                return (
                  <button
                    key={st.id}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => setStatus(st.id)}
                    className={`min-h-[44px] h-11 py-2 px-3 rounded-btn text-sm font-semibold leading-tight flex items-center justify-center text-center transition-all border select-none ${
                      isDisabled
                        ? 'opacity-40 bg-bg text-muted border-border cursor-not-allowed'
                        : isActive
                          ? `${st.activeClass} cursor-pointer`
                          : 'bg-bg text-muted border-border hover:border-primary/40 cursor-pointer'
                    }`}
                  >
                    {st.label}
                  </button>
                )
              })}
            </div>
            {isDateTimeInFuture ? (
              <p className="text-[11px] text-muted leading-tight mt-1">
                Статусы «Состоялась» и «Не пришёл» доступны после начала записи.
              </p>
            ) : null}
          </div>

          {/* 5. Цена */}
          <PriceField
            listPrice={totals.price}
            value={finalPrice}
            onChange={handlePriceChange}
          />

          {/* 6. Заметка */}
          {showNote ? (
            <div className="p-3 bg-bg rounded-btn border border-border space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="apt-note" className="text-sm font-semibold text-text">
                  Заметка к записи
                </label>
                {note.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setNote('')}
                    className="text-sm font-semibold text-muted hover:text-text px-2 py-1 rounded-btn hover:bg-border/40 transition-colors cursor-pointer min-h-[44px]"
                  >
                    Очистить
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowNote(false)}
                    className="text-sm font-semibold text-muted hover:text-text px-2 py-1 rounded-btn hover:bg-border/40 transition-colors cursor-pointer min-h-[44px]"
                  >
                    Скрыть
                  </button>
                )}
              </div>
              <textarea
                id="apt-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                maxLength={2000}
                autoFocus
                placeholder="Пожелания, особенности…"
                className="w-full px-3 py-2.5 rounded-btn border border-border bg-surface text-text text-sm resize-none focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowNote(true)}
              className="w-full min-h-[44px] h-11 px-3 rounded-btn border border-dashed border-border bg-bg/60 text-sm font-medium text-muted hover:text-text hover:border-primary/40 hover:bg-primary-soft/30 transition-colors cursor-pointer flex items-center justify-center gap-1.5"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>Добавить заметку к этой записи</span>
            </button>
          )}

          {submitError ? (
            <p className="text-sm text-danger font-medium">{submitError}</p>
          ) : null}

          <button
            type="submit"
            disabled={isLoading}
            className="w-full h-12 min-h-[48px] bg-primary text-surface rounded-btn text-base font-semibold flex items-center justify-center transition-opacity hover:opacity-90 cursor-pointer disabled:opacity-60"
          >
            {isLoading ? 'Сохраняем…' : 'Создать запись'}
          </button>
        </form>
      )}
    </BottomSheet>
  )
}

/**
 * Обёртка: пересоздаём компонент при каждом открытии через key,
 * чтобы стейт сбрасывался без useEffect + setState.
 */
export const AppointmentFormSheet: React.FC<AppointmentFormSheetProps> = (props) => {
  return <AppointmentFormInner key={props.isOpen ? `open-${props.selectedDate}` : 'closed'} {...props} />
}
