import React, { useState } from 'react'
import { Pencil, Trash2, Phone, MessageCircle, Send, Plus } from 'lucide-react'
import { BottomSheet } from '../ui/BottomSheet'
import { Button } from '../ui/Button'
import { ServicePicker } from './ServicePicker'
import { PriceField } from './PriceField'
import { ConflictConfirm } from './ConflictConfirm'
import {
  useUpdateAppointment,
  useDeleteAppointment,
  NeedsConfirmationError,
  type NeedsConfirmationDetail,
  type AppointmentUpdate,
} from '../../api/appointments'
import { useDay, type AppointmentResponse } from '../../api/home'
import { useServices } from '../../api/services'
import type { components } from '../../api/schema'
import { useToast } from '../ui'
import {
  formatMoney,
  formatPhone,
  formatDate,
  formatTime,
  formatDuration,
} from '../../lib'
import {
  computeEnd,
  digitsOnly,
  formatGroupedServices,
  groupServiceSnapshots,
  type ServiceSnapshotLike,
} from '../../lib/appointments'
import { getClientTelegramHref } from '../../lib/telegramLinks'

type SettingResponse = components['schemas']['SettingResponse']
type AppointmentStatus = components['schemas']['AppointmentStatus']
type EditingSection = 'datetime' | 'services' | 'price' | 'note' | null

interface AppointmentDetailSheetProps {
  isOpen: boolean
  onClose: () => void
  appointment: AppointmentResponse | null
  settings: SettingResponse
  onUpdated?: (updated: AppointmentResponse) => void
  onDeleted?: () => void
}

const STATUSES: { id: AppointmentStatus; label: string; activeClass: string }[] = [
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

const EDIT_BTN_CLASS =
  "relative shrink-0 inline-flex items-center justify-center gap-1.5 text-sm font-semibold text-primary-ink bg-surface border border-primary/30 hover:bg-primary-soft/50 hover:border-primary/50 h-8 px-3 rounded-btn transition-colors cursor-pointer whitespace-nowrap after:content-[''] after:absolute after:-inset-y-1.5 after:inset-x-0"

const SECONDARY_ACTION_BTN_CLASS =
  "relative shrink-0 inline-flex items-center justify-center text-sm font-semibold text-muted bg-surface border border-border hover:text-text hover:bg-bg hover:border-primary/30 h-8 px-3 rounded-btn transition-colors cursor-pointer whitespace-nowrap after:content-[''] after:absolute after:-inset-y-1.5 after:inset-x-0"

function isLocalDateTimeInFuture(dateStr: string, timeStr: string, timezone: string): boolean {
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
  const targetTime = formatTime(timeStr)
  if (!targetTime) return false
  return `${dateStr}T${targetTime}` > nowKey
}

// Внутренний компонент: сбрасывает все локальные состояния при переключении записи через key
const AppointmentDetailInner: React.FC<{
  appointment: AppointmentResponse
  settings: SettingResponse
  onClose: () => void
  onUpdated?: (updated: AppointmentResponse) => void
  onDeleted?: () => void
}> = ({ appointment, settings, onClose, onUpdated, onDeleted }) => {
  const { showToast } = useToast()
  const slotStepSeconds = settings.slot_step_minutes * 60

  const updateAppointment = useUpdateAppointment()
  const deleteAppointment = useDeleteAppointment()

  const origDate = appointment.local_date
  const origTime = formatTime(appointment.local_start_time)
  const origEndTime = formatTime(appointment.local_end_time)
  const origServiceIds = appointment.services.map((s) => s.service_id)
  const origNote = appointment.note ?? ''

  // Активный режим редактирования (одновременно открыта не более одной секции)
  const [editingSection, setEditingSection] = useState<EditingSection>(null)
  const [confirmReschedule, setConfirmReschedule] = useState(false)
  const [confirmServices, setConfirmServices] = useState(false)
  const [confirmResetPrice, setConfirmResetPrice] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  // Поля редактирования секций
  const [editDate, setEditDate] = useState(origDate)
  const [editTime, setEditTime] = useState(origTime)
  const [editServiceIds, setEditServiceIds] = useState<number[]>(origServiceIds)
  const [editedPrice, setEditedPrice] = useState(appointment.final_price)
  const [editNote, setEditNote] = useState(origNote)
  const [editErrors, setEditErrors] = useState<{
    services?: string
    date?: string
    time?: string
  }>({})

  // Конфликт (409 needs_confirmation)
  const [conflictDetail, setConflictDetail] = useState<NeedsConfirmationDetail | null>(null)
  const [pendingPayload, setPendingPayload] = useState<AppointmentUpdate | null>(null)

  // Загружаем данные дня для контекста конфликтов (рабочие окна и записи)
  const { data: dayData } = useDay(editingSection === 'datetime' ? editDate : origDate)
  const currentWorkWindows = dayData?.work_windows ?? []
  const currentDayAppointments = dayData?.appointments ?? []

  const { data: allServices } = useServices({ includeArchived: true })

  // Телефон и Telegram для быстрых ссылок
  const phoneDigits = digitsOnly(appointment.client.phone)
  const telegramHref = getClientTelegramHref(
    appointment.client.telegram_user_id,
    appointment.client.telegram_username,
  )

  const currentDurationMinutes = appointment.services.reduce(
    (sum, s) => sum + s.duration_snapshot,
    0,
  )
  const editRescheduleEndTime = editTime && editDate
    ? computeEnd(editDate, formatTime(editTime), currentDurationMinutes)
    : ''

  // Снимки, цена и длительность набора услуг при редактировании
  // (для уже присутствующих в записи услуг сохраняем их snapshot, как на бэкенде)
  const existingSnapshotMap = new Map(
    appointment.services.map((s) => [s.service_id, s]),
  )
  const editServiceSnapshots: ServiceSnapshotLike[] = editServiceIds.map((id) => {
    const existing = existingSnapshotMap.get(id)
    if (existing) {
      return existing
    }
    const svc = (allServices ?? []).find((s) => s.id === id)
    return {
      service_id: id,
      name_snapshot: svc ? svc.name : `Услуга #${id}`,
      price_snapshot: svc ? svc.price : 0,
      duration_snapshot: svc ? svc.duration_minutes : 0,
    }
  })
  const editServicesPrice = editServiceSnapshots.reduce((sum, s) => sum + s.price_snapshot, 0)
  const editServicesDuration = editServiceSnapshots.reduce(
    (sum, s) => sum + s.duration_snapshot,
    0,
  )
  const editServicesEndTime = editServicesDuration > 0
    ? computeEnd(origDate, origTime, editServicesDuration)
    : ''
  const origServicesSummary = formatGroupedServices(appointment.services, ', ')
  const editServicesSummary = formatGroupedServices(editServiceSnapshots, ', ')
  const durationChanged = editServicesDuration !== currentDurationMinutes

  const servicesChanged =
    origServiceIds.length !== editServiceIds.length ||
    origServiceIds.some((id, idx) => id !== editServiceIds[idx])

  const dateTimeChanged = editDate !== origDate || formatTime(editTime) !== origTime
  const willNotifyTelegramOnReschedule =
    appointment.client.telegram_user_id !== null &&
    appointment.status === 'scheduled' &&
    dateTimeChanged &&
    isLocalDateTimeInFuture(editDate, editTime, settings.timezone)

  const openSection = (section: Exclude<EditingSection, null>) => {
    setEditErrors({})
    setConfirmReschedule(false)
    setConfirmServices(false)
    setConfirmResetPrice(false)
    setConfirmDelete(false)

    if (section === 'datetime') {
      setEditDate(origDate)
      setEditTime(origTime)
    } else if (section === 'services') {
      setEditServiceIds(origServiceIds)
    } else if (section === 'price') {
      setEditedPrice(appointment.final_price)
    } else if (section === 'note') {
      setEditNote(origNote)
    }

    setEditingSection(section)
  }

  const closeSection = () => {
    setEditingSection(null)
    setConfirmReschedule(false)
    setConfirmServices(false)
    setEditErrors({})
  }

  // Смена статуса (нажатие сразу отправляет PATCH status)
  const handleStatusChange = async (newStatus: AppointmentStatus) => {
    if (newStatus === appointment.status || updateAppointment.isPending) return
    try {
      const updated = await updateAppointment.mutateAsync({
        id: appointment.id,
        payload: { status: newStatus },
      })
      onUpdated?.(updated)
      showToast('Статус обновлён', 'success')
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Не удалось обновить статус'
      showToast(msg, 'danger')
    }
  }

  // Шаг 1 переноса: валидация и показ плашки подтверждения «Было → Стало»
  const handleRequestReschedule = () => {
    if (!editDate) {
      setEditErrors({ date: 'Укажите дату' })
      return
    }
    if (!editTime) {
      setEditErrors({ time: 'Укажите время' })
      return
    }
    setEditErrors({})

    if (!dateTimeChanged) {
      closeSection()
      return
    }

    setConfirmReschedule(true)
  }

  // Шаг 2 переноса: подтверждение и отправка PATCH starts_at
  const handleConfirmReschedule = async () => {
    const normalizedTime = formatTime(editTime)
    const timeFormatted = normalizedTime.length === 5 ? `${normalizedTime}:00` : normalizedTime
    const payload: AppointmentUpdate = {
      starts_at: `${editDate}T${timeFormatted}`,
      force: false,
    }

    try {
      const updated = await updateAppointment.mutateAsync({
        id: appointment.id,
        payload,
      })
      setConfirmReschedule(false)
      setEditingSection(null)
      setConflictDetail(null)
      setPendingPayload(null)
      onUpdated?.(updated)
      showToast('Запись перенесена', 'success')
    } catch (err) {
      if (err instanceof NeedsConfirmationError) {
        setConflictDetail(err.detail)
        setPendingPayload(payload)
      } else {
        const msg = err instanceof Error ? err.message : 'Не удалось перенести запись'
        showToast(msg, 'danger')
      }
    }
  }

  // Шаг 1 изменения услуг: валидация и показ плашки подтверждения «Было → Стало»
  const handleRequestServicesChange = () => {
    if (editServiceIds.length === 0) {
      setEditErrors({ services: 'Выберите хотя бы одну услугу' })
      return
    }
    setEditErrors({})

    if (!servicesChanged) {
      closeSection()
      return
    }

    setConfirmServices(true)
  }

  // Шаг 2 изменения услуг: подтверждение и отправка PATCH service_ids
  const handleConfirmServicesChange = async () => {
    const payload: AppointmentUpdate = {
      service_ids: editServiceIds,
      force: false,
    }

    try {
      const updated = await updateAppointment.mutateAsync({
        id: appointment.id,
        payload,
      })
      setConfirmServices(false)
      setEditingSection(null)
      setConflictDetail(null)
      setPendingPayload(null)
      onUpdated?.(updated)
      showToast('Услуги обновлены', 'success')
    } catch (err) {
      if (err instanceof NeedsConfirmationError) {
        setConflictDetail(err.detail)
        setPendingPayload(payload)
      } else {
        const msg = err instanceof Error ? err.message : 'Не удалось обновить услуги'
        showToast(msg, 'danger')
      }
    }
  }

  // Сохранение отредактированной вручную цены (PATCH final_price)
  const handleSavePrice = async () => {
    try {
      const updated = await updateAppointment.mutateAsync({
        id: appointment.id,
        payload: { final_price: editedPrice },
      })
      setEditingSection(null)
      onUpdated?.(updated)
      showToast('Цена обновлена', 'success')
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Не удалось сохранить цену'
      showToast(msg, 'danger')
    }
  }

  // Сброс цены к цене по прайсу (PATCH reset_price: true)
  const handleResetPrice = async () => {
    try {
      const updated = await updateAppointment.mutateAsync({
        id: appointment.id,
        payload: { reset_price: true },
      })
      setConfirmResetPrice(false)
      onUpdated?.(updated)
      showToast('Цена сброшена к прайсу', 'success')
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Не удалось сбросить цену'
      showToast(msg, 'danger')
    }
  }

  // Сохранение или очистка заметки (PATCH note)
  const handleSaveNote = async () => {
    const trimmed = editNote.trim()
    if (trimmed === origNote) {
      closeSection()
      return
    }

    try {
      const updated = await updateAppointment.mutateAsync({
        id: appointment.id,
        payload: { note: trimmed ? trimmed : null },
      })
      setEditingSection(null)
      onUpdated?.(updated)
      showToast(trimmed ? 'Заметка сохранена' : 'Заметка удалена', 'success')
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Не удалось сохранить заметку'
      showToast(msg, 'danger')
    }
  }

  // Принудительное сохранение при конфликте (force=true)
  const handleForceSave = async () => {
    if (!pendingPayload) return
    const isReschedule = pendingPayload.starts_at !== undefined
    try {
      const updated = await updateAppointment.mutateAsync({
        id: appointment.id,
        payload: { ...pendingPayload, force: true },
      })
      setEditingSection(null)
      setConfirmReschedule(false)
      setConfirmServices(false)
      setConflictDetail(null)
      setPendingPayload(null)
      onUpdated?.(updated)
      showToast(isReschedule ? 'Запись перенесена' : 'Услуги обновлены', 'success')
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Не удалось сохранить запись'
      showToast(msg, 'danger')
    }
  }

  // Удаление записи (DELETE)
  const handleDelete = async () => {
    try {
      await deleteAppointment.mutateAsync(appointment.id)
      setConfirmDelete(false)
      onClose()
      onDeleted?.()
      showToast('Запись удалена', 'info')
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Не удалось удалить запись'
      showToast(msg, 'danger')
    }
  }

  const conflictCancelLabel =
    editingSection === 'services' ? 'Изменить услуги' : 'Изменить время'

  return (
    <div className="space-y-4 text-text font-sans pb-2">
      {conflictDetail ? (
        <ConflictConfirm
          detail={conflictDetail}
          dayAppointments={currentDayAppointments}
          workWindows={currentWorkWindows}
          onConfirm={handleForceSave}
          onCancel={() => setConflictDetail(null)}
          cancelLabel={conflictCancelLabel}
          isLoading={updateAppointment.isPending}
        />
      ) : (
        <div className="space-y-4">
          {/* Клиент */}
          <div className="min-w-0">
            <h3 className="text-lg font-extrabold text-text font-sans truncate">
              {appointment.client.name}
            </h3>
            {appointment.client.phone ? (
              <p className="text-sm text-muted">
                {formatPhone(appointment.client.phone)}
              </p>
            ) : null}
          </div>

          {/* Быстрые действия с клиентом: Telegram, WhatsApp и Позвонить */}
          {telegramHref || phoneDigits ? (
            <div className="flex items-center gap-2 flex-wrap">
              {telegramHref ? (
                <a
                  href={telegramHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 min-w-[100px] min-h-[44px] h-11 px-3 rounded-btn border border-accent/50 bg-accent/15 text-text text-sm font-semibold flex items-center justify-center gap-1.5 hover:bg-accent/25 transition-colors"
                >
                  <Send className="w-4 h-4 shrink-0" />
                  <span>Telegram</span>
                </a>
              ) : null}

              {phoneDigits ? (
                <>
                  <a
                    href={`https://wa.me/${phoneDigits}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 min-w-[100px] min-h-[44px] h-11 px-3 rounded-btn border border-success/30 bg-success-soft text-success-ink text-sm font-semibold flex items-center justify-center gap-1.5 hover:bg-success/20 transition-colors"
                  >
                    <MessageCircle className="w-4 h-4 shrink-0" />
                    <span>WhatsApp</span>
                  </a>

                  <a
                    href={`tel:+${phoneDigits}`}
                    className="flex-1 min-w-[100px] min-h-[44px] h-11 px-3 rounded-btn border border-primary/30 bg-primary-soft text-primary-ink text-sm font-semibold flex items-center justify-center gap-1.5 hover:bg-primary-soft/70 transition-colors"
                  >
                    <Phone className="w-4 h-4 shrink-0" />
                    <span>Позвонить</span>
                  </a>
                </>
              ) : null}
            </div>
          ) : null}

          {/* Статус: сетка 2×2 для читаемых кнопок на узких экранах */}
          <div className="space-y-1.5">
            <label className="text-sm font-semibold text-text">Статус записи</label>
            <div className="grid grid-cols-2 gap-2">
              {STATUSES.map((st) => {
                const isActive = appointment.status === st.id
                return (
                  <button
                    key={st.id}
                    type="button"
                    disabled={updateAppointment.isPending}
                    onClick={() => handleStatusChange(st.id)}
                    className={`min-h-[44px] h-11 py-2 px-3 rounded-btn text-sm font-semibold leading-tight flex items-center justify-center text-center transition-all cursor-pointer border select-none ${
                      isActive
                        ? st.activeClass
                        : 'bg-bg text-muted border-border hover:border-primary/40'
                    }`}
                  >
                    {st.label}
                  </button>
                )
              })}
            </div>
            <p className="text-[11px] text-muted leading-tight mt-1">
              В доход идут только состоявшиеся записи.
            </p>
          </div>

          {/* 1. Дата и время */}
          <div className="p-3 bg-bg rounded-btn border border-border space-y-3">
            {editingSection === 'datetime' ? (
              confirmReschedule ? (
                <div className="space-y-3">
                  <p className="text-sm font-semibold text-text">
                    Вы действительно хотите перенести запись?
                  </p>
                  <div className="p-3 bg-primary-soft/50 border border-primary/20 rounded-btn space-y-2 text-sm">
                    <div>
                      <span className="text-sm font-semibold text-text block">Было</span>
                      <span className="font-semibold text-text">
                        {formatDate(origDate, 'd MMMM yyyy')}, {origTime}–{origEndTime}
                      </span>
                    </div>
                    <div>
                      <span className="text-sm font-semibold text-text block">Стало</span>
                      <span className="font-bold text-primary-ink">
                        {formatDate(editDate, 'd MMMM yyyy')}, {formatTime(editTime)}–{formatTime(editRescheduleEndTime)}
                      </span>
                    </div>
                  </div>
                  {willNotifyTelegramOnReschedule ? (
                    <p className="text-xs text-muted leading-relaxed">
                      Клиенту придёт уведомление в Telegram о переносе записи.
                    </p>
                  ) : null}
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="primary"
                      className="flex-1 min-h-[44px] text-sm"
                      onClick={handleConfirmReschedule}
                      loading={updateAppointment.isPending}
                    >
                      Да, перенести
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      className="flex-1 min-h-[44px] text-sm"
                      onClick={() => setConfirmReschedule(false)}
                      disabled={updateAppointment.isPending}
                    >
                      Отмена
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <label className="text-sm font-semibold text-text block">Дата и время</label>
                  <div className="flex gap-2">
                    <input
                      type="date"
                      value={editDate}
                      onChange={(e) => {
                        setEditDate(e.target.value)
                        setEditErrors((prev) => ({ ...prev, date: undefined }))
                      }}
                      aria-label="Новая дата записи"
                      className={`flex-1 min-w-0 h-11 px-3 rounded-btn border bg-surface text-text text-sm focus:outline-none focus:ring-2 focus:ring-primary ${
                        editErrors.date ? 'border-danger' : 'border-border'
                      }`}
                    />
                    <input
                      type="time"
                      value={editTime}
                      step={slotStepSeconds}
                      onChange={(e) => {
                        setEditTime(e.target.value)
                        setEditErrors((prev) => ({ ...prev, time: undefined }))
                      }}
                      aria-label="Новое время записи"
                      className={`flex-1 min-w-0 h-11 px-3 rounded-btn border bg-surface text-text text-sm focus:outline-none focus:ring-2 focus:ring-primary ${
                        editErrors.time ? 'border-danger' : 'border-border'
                      }`}
                    />
                  </div>
                  {editErrors.date || editErrors.time ? (
                    <p className="text-sm text-danger font-medium">
                      {editErrors.date || editErrors.time}
                    </p>
                  ) : null}
                  {editRescheduleEndTime && currentDurationMinutes > 0 ? (
                    <p className="text-sm text-muted">
                      Окончание:{' '}
                      <span className="font-semibold text-text">
                        {formatTime(editRescheduleEndTime)}
                      </span>
                      {' · '}
                      {formatDuration(currentDurationMinutes)}
                    </p>
                  ) : null}
                  <div className="flex gap-2 pt-1">
                    <Button
                      type="button"
                      variant="primary"
                      className="flex-1 min-h-[44px] text-sm"
                      onClick={handleRequestReschedule}
                      disabled={updateAppointment.isPending}
                    >
                      Сохранить
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      className="flex-1 min-h-[44px] text-sm"
                      onClick={closeSection}
                      disabled={updateAppointment.isPending}
                    >
                      Отмена
                    </Button>
                  </div>
                </div>
              )
            ) : (
              <div className="flex items-center justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-text mb-1">Дата и время</p>
                  <p className="text-base font-bold text-text leading-snug">
                    {formatDate(origDate, 'd MMMM yyyy')}, {origTime}–{origEndTime}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openSection('datetime')}
                  aria-label="Изменить дату и время"
                  className={EDIT_BTN_CLASS}
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Изменить</span>
                </button>
              </div>
            )}
          </div>

          {/* 2. Услуги */}
          <div>
            {editingSection === 'services' ? (
              confirmServices ? (
                <div className="p-3 bg-bg rounded-btn border border-border space-y-3">
                  <p className="text-sm font-semibold text-text">
                    Вы действительно хотите изменить услуги?
                  </p>
                  <div className="p-3 bg-primary-soft/50 border border-primary/20 rounded-btn space-y-2.5 text-sm">
                    <div className="space-y-0.5">
                      <span className="text-sm font-semibold text-text block">Было</span>
                      <p className="font-semibold text-text leading-snug">
                        {origServicesSummary}
                      </p>
                      <p className="text-sm text-muted">
                        По прайсу: {formatMoney(appointment.list_price)}
                        {durationChanged
                          ? ` · ${origTime}–${origEndTime} (${formatDuration(currentDurationMinutes)})`
                          : ''}
                      </p>
                    </div>
                    <div className="space-y-0.5 pt-2 border-t border-primary/15">
                      <span className="text-sm font-semibold text-text block">Стало</span>
                      <p className="font-bold text-primary-ink leading-snug">
                        {editServicesSummary}
                      </p>
                      <p className="text-sm text-text">
                        По прайсу: <span className="font-semibold">{formatMoney(editServicesPrice)}</span>
                        {durationChanged && editServicesEndTime
                          ? ` · ${origTime}–${formatTime(editServicesEndTime)} (${formatDuration(editServicesDuration)})`
                          : ''}
                      </p>
                    </div>
                  </div>
                  {appointment.price_overridden ? (
                    <p className="text-xs text-primary-ink leading-relaxed">
                      Итоговая цена останется прежней ({formatMoney(appointment.final_price)}). Чтобы вернуть цену по прайсу, нажмите «Сбросить цену».
                    </p>
                  ) : null}
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="primary"
                      className="flex-1 min-h-[44px] text-sm"
                      onClick={handleConfirmServicesChange}
                      loading={updateAppointment.isPending}
                    >
                      Да, изменить
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      className="flex-1 min-h-[44px] text-sm"
                      onClick={() => setConfirmServices(false)}
                      disabled={updateAppointment.isPending}
                    >
                      Отмена
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="p-3 bg-bg rounded-btn border border-border space-y-3">
                  <ServicePicker
                    selectedIds={editServiceIds}
                    onChange={(ids) => {
                      setEditServiceIds(ids)
                      setEditErrors((prev) => ({ ...prev, services: undefined }))
                    }}
                    error={editErrors.services}
                  />

                  {editServicesEndTime && editServicesDuration > 0 ? (
                    <p className="text-sm text-muted">
                      Окончание:{' '}
                      <span className="font-semibold text-text">
                        {formatTime(editServicesEndTime)}
                      </span>
                      {' · '}
                      {formatDuration(editServicesDuration)}
                    </p>
                  ) : null}

                  {appointment.price_overridden && servicesChanged ? (
                    <div className="p-2.5 rounded-btn bg-primary-soft/50 border border-primary/20 text-xs text-primary-ink leading-relaxed">
                      Итоговая цена останется прежней. Чтобы вернуть цену по прайсу, нажмите «Сбросить цену».
                    </div>
                  ) : null}

                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="primary"
                      className="flex-1 min-h-[44px] text-sm"
                      onClick={handleRequestServicesChange}
                      disabled={updateAppointment.isPending}
                    >
                      Сохранить
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      className="flex-1 min-h-[44px] text-sm"
                      onClick={closeSection}
                      disabled={updateAppointment.isPending}
                    >
                      Отмена
                    </Button>
                  </div>
                </div>
              )
            ) : (
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <p className="text-sm font-semibold text-text">Услуги</p>
                  <button
                    type="button"
                    onClick={() => openSection('services')}
                    aria-label="Изменить услуги"
                    className={EDIT_BTN_CLASS}
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Изменить</span>
                  </button>
                </div>
                <ul className="divide-y divide-border border border-border rounded-btn overflow-hidden">
                  {groupServiceSnapshots(appointment.services).map((svc) => (
                    <li
                      key={svc.service_id}
                      className="p-3 flex justify-between items-center text-sm bg-surface"
                    >
                      <div>
                        <p className="font-semibold text-text">
                          {svc.count > 1 ? `${svc.name_snapshot} × ${svc.count}` : svc.name_snapshot}
                        </p>
                        <p className="text-sm text-muted">
                          {formatDuration(svc.total_duration)}
                          {svc.count > 1 ? ` · ${formatMoney(svc.unit_price)} × ${svc.count}` : ''}
                        </p>
                      </div>
                      <span className="font-bold text-text">{formatMoney(svc.total_price)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Блок цены */}
          <div className="space-y-2 pt-2 border-t border-border">
            {editingSection === 'price' ? (
              <div className="p-3 bg-bg rounded-btn border border-border space-y-3">
                <PriceField
                  listPrice={appointment.list_price}
                  value={editedPrice}
                  onChange={(val) => setEditedPrice(val)}
                />
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="primary"
                    className="flex-1 min-h-[44px] text-sm"
                    onClick={handleSavePrice}
                    loading={updateAppointment.isPending}
                  >
                    Сохранить
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    className="flex-1 min-h-[44px] text-sm"
                    onClick={closeSection}
                    disabled={updateAppointment.isPending}
                  >
                    Отмена
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="space-y-0.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-semibold text-text">Итого к оплате</span>
                    <span className="text-xl font-extrabold text-text font-sans whitespace-nowrap">
                      {formatMoney(appointment.final_price)}
                    </span>
                  </div>
                  {appointment.price_overridden || appointment.final_price !== appointment.list_price ? (
                    <span className="text-sm text-muted line-through block">
                      По прайсу: {formatMoney(appointment.list_price)}
                    </span>
                  ) : (
                    <span className="text-sm text-muted block">
                      По прайсу: {formatMoney(appointment.list_price)}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openSection('price')}
                    className={`${EDIT_BTN_CLASS} flex-1`}
                  >
                    Изменить цену
                  </button>

                  {appointment.price_overridden ? (
                    <button
                      type="button"
                      onClick={() => setConfirmResetPrice(true)}
                      className={`${SECONDARY_ACTION_BTN_CLASS} flex-1`}
                    >
                      Сбросить цену
                    </button>
                  ) : null}
                </div>
              </div>
            )}

            {/* Подтверждение сброса цены */}
            {confirmResetPrice ? (
              <div className="p-3 bg-primary-soft/50 border border-primary/20 rounded-btn space-y-2.5">
                <p className="text-sm text-text font-medium">
                  Сбросить цену к цене по прайсу ({formatMoney(appointment.list_price)})?
                </p>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="primary"
                    className="flex-1 text-sm h-11 min-h-[44px]"
                    onClick={handleResetPrice}
                    loading={updateAppointment.isPending}
                  >
                    Да, сбросить
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    className="flex-1 text-sm h-11 min-h-[44px]"
                    onClick={() => setConfirmResetPrice(false)}
                  >
                    Отмена
                  </Button>
                </div>
              </div>
            ) : null}
          </div>

          {/* 3. Заметка к записи */}
          {editingSection === 'note' ? (
            <div className="p-3 bg-bg rounded-btn border border-border space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="edit-apt-note" className="text-sm font-semibold text-text">
                  Заметка к записи
                </label>
                {editNote.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setEditNote('')}
                    className="text-sm font-semibold text-muted hover:text-text px-2 py-1 rounded-btn hover:bg-border/40 transition-colors cursor-pointer min-h-[44px]"
                  >
                    Очистить
                  </button>
                ) : null}
              </div>
              <textarea
                id="edit-apt-note"
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
                rows={3}
                maxLength={2000}
                autoFocus
                placeholder="Пожелания, особенности…"
                className="w-full px-3 py-2.5 rounded-btn border border-border bg-surface text-text text-sm resize-none focus:outline-none focus:ring-2 focus:ring-primary"
              />
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="primary"
                  className="flex-1 min-h-[44px] text-sm"
                  onClick={handleSaveNote}
                  loading={updateAppointment.isPending}
                >
                  Сохранить
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="flex-1 min-h-[44px] text-sm"
                  onClick={closeSection}
                  disabled={updateAppointment.isPending}
                >
                  Отмена
                </Button>
              </div>
            </div>
          ) : appointment.note ? (
            <div className="p-3 bg-bg rounded-btn border border-border text-sm text-text">
              <div className="flex items-center justify-between gap-2 mb-1">
                <p className="text-sm font-semibold text-text">Заметка</p>
                <button
                  type="button"
                  onClick={() => openSection('note')}
                  aria-label="Изменить заметку"
                  className={EDIT_BTN_CLASS}
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Изменить</span>
                </button>
              </div>
              <p className="whitespace-pre-wrap text-text leading-relaxed">{appointment.note}</p>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => openSection('note')}
              className="w-full min-h-[44px] h-11 px-3 rounded-btn border border-dashed border-border bg-bg/60 text-sm font-medium text-muted hover:text-text hover:border-primary/40 hover:bg-primary-soft/30 transition-colors cursor-pointer flex items-center justify-center gap-1.5"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>Добавить заметку к этой записи</span>
            </button>
          )}

          {/* Удаление записи */}
          {confirmDelete ? (
            <div className="p-3.5 bg-danger/10 border border-danger/30 rounded-btn space-y-2.5">
              <p className="text-sm text-danger font-semibold">
                Запись будет убрана из календаря и статистики.
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="danger"
                  className="flex-1 text-sm h-11 min-h-[44px]"
                  onClick={handleDelete}
                  loading={deleteAppointment.isPending}
                >
                  Да, удалить
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="flex-1 text-sm h-11 min-h-[44px]"
                  onClick={() => setConfirmDelete(false)}
                >
                  Отмена
                </Button>
              </div>
            </div>
          ) : (
            <div className="pt-2 flex flex-col gap-2">
              <Button
                type="button"
                variant="secondary"
                className="w-full min-h-[44px]"
                onClick={onClose}
              >
                Закрыть
              </Button>
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="w-full py-2.5 text-sm font-semibold text-danger hover:text-danger/80 transition-colors cursor-pointer min-h-[44px] flex items-center justify-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Удалить запись</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Обертка для BottomSheet с key для чистого сброса локальных состояний при смене записи
 */
export const AppointmentDetailSheet: React.FC<AppointmentDetailSheetProps> = ({
  isOpen,
  onClose,
  appointment,
  settings,
  onUpdated,
  onDeleted,
}) => {
  return (
    <BottomSheet
      isOpen={isOpen && !!appointment}
      onClose={onClose}
      title="Карточка записи"
      className="max-h-[92vh]"
    >
      {appointment ? (
        <AppointmentDetailInner
          key={`${appointment.id}-${appointment.updated_at}`}
          appointment={appointment}
          settings={settings}
          onClose={onClose}
          onUpdated={onUpdated}
          onDeleted={onDeleted}
        />
      ) : null}
    </BottomSheet>
  )
}
