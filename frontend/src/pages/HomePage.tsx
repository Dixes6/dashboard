import React, { useState, useMemo } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { CalendarClock, ChevronRight, Pencil } from 'lucide-react'
import {
  useSettings,
  useCalendar,
  useDay,
  useNextAppointment,
  useReplaceDayWindows,
  useBulkCreateWindows,
  ApiError,
} from '../api'
import type { AppointmentResponse, WorkWindowResponse } from '../api'
import { Card, EmptyState, Button, BottomSheet, Spinner, ToastProvider, useToast } from '../components/ui'
import { Calendar } from '../components/Calendar'
import { WorkWindowsEditor } from '../components'
import { AppointmentFormSheet } from '../components/appointments/AppointmentFormSheet'
import { AppointmentDetailSheet } from '../components/appointments/AppointmentDetailSheet'
import { EntrySheet } from '../components/finance/EntrySheet'
import { useNotificationsDrawer } from '../components/notifications/NotificationsDrawerContext'
import { formatGroupedServices } from '../lib/appointments'
import {
  formatMoney,
  formatDate,
  formatTime,
  formatDuration,
  formatDayHeader,
  formatNextAppointmentHeader,
  getTodayInTimezone,
  calculateBulkWorkDates,
  validateWorkWindows,
  normalizeTimeToSeconds,
  areWorkWindowsEqual,
  formatWorkWindowsSummary,
  findAppointmentsOutsideWindows,
  type EditableWindow,
} from '../lib'

const WORK_WINDOW_STORAGE_KEY = 'last_work_window_time'

function getLastUsedWorkWindow(): { start_time: string; end_time: string } {
  try {
    const raw = localStorage.getItem(WORK_WINDOW_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (typeof parsed?.start_time === 'string' && typeof parsed?.end_time === 'string') {
        return { start_time: parsed.start_time, end_time: parsed.end_time }
      }
    }
  } catch {
    // ignore localStorage error
  }
  return { start_time: '10:00', end_time: '18:00' }
}

function saveLastUsedWorkWindow(start_time: string, end_time: string): void {
  try {
    localStorage.setItem(WORK_WINDOW_STORAGE_KEY, JSON.stringify({ start_time, end_time }))
  } catch {
    // ignore localStorage error
  }
}

const WEEKDAYS = [
  { id: 1, label: 'Пн' },
  { id: 2, label: 'Вт' },
  { id: 3, label: 'Ср' },
  { id: 4, label: 'Чт' },
  { id: 5, label: 'Пт' },
  { id: 6, label: 'Сб' },
  { id: 7, label: 'Вс' },
]

export const HomePage: React.FC = () => {
  const location = useLocation()
  const navigate = useNavigate()
  const { showToast } = useToast()
  const { openNotifications, pendingRequestsCount } = useNotificationsDrawer()

  const { data: settings, isLoading: settingsLoading, error: settingsError } = useSettings()
  const timezone = settings?.timezone ?? 'UTC'
  const slotStepMinutes = settings?.slot_step_minutes ?? 15
  const slotStepSeconds = slotStepMinutes * 60

  const today = getTodayInTimezone(timezone)

  const urlParams = new URLSearchParams(location.search)
  const [selectedDate, setSelectedDate] = useState<string>(
    urlParams.get('date') || today,
  )

  const monthKey = selectedDate.slice(0, 7) // YYYY-MM
  const [currentYear, currentMonthNum] = monthKey.split('-').map(Number)

  const { data: calendarDays, isLoading: calendarLoading } = useCalendar(monthKey)
  const { data: day, isLoading: dayLoading, error: dayError } = useDay(selectedDate)

  const { data: nextAppointment, isLoading: nextLoading, error: nextError } = useNextAppointment()

  const replaceDayWindows = useReplaceDayWindows()
  const bulkCreateWindows = useBulkCreateWindows()

  const [selectedAppointment, setSelectedAppointment] = useState<AppointmentResponse | null>(null)
  const [incomeSheetOpen, setIncomeSheetOpen] = useState(false)
  const [expenseSheetOpen, setExpenseSheetOpen] = useState(false)
  const [appointmentSheetOpen, setAppointmentSheetOpen] = useState(false)

  // Управление окнами выбранного дня
  const [workWindowsSheetOpen, setWorkWindowsSheetOpen] = useState(false)
  const [dayWindows, setDayWindows] = useState<EditableWindow[]>([])
  const [initialDayWindows, setInitialDayWindows] = useState<WorkWindowResponse[]>([])
  const [workWindowsError, setWorkWindowsError] = useState<string | null>(null)
  const [confirmChangeWindows, setConfirmChangeWindows] = useState(false)
  const [confirmDayOff, setConfirmDayOff] = useState(false)

  // Заполнить месяц
  const [bulkSheetOpen, setBulkSheetOpen] = useState(false)
  const [bulkWeekdays, setBulkWeekdays] = useState<number[]>([1, 2, 3, 4, 5])
  const [bulkWindows, setBulkWindows] = useState<EditableWindow[]>([])
  const [bulkOnlyFuture, setBulkOnlyFuture] = useState(true)
  const [bulkError, setBulkError] = useState<string | null>(null)

  // Sync selected date with URL
  React.useEffect(() => {
    const currentParams = new URLSearchParams(location.search)
    if (currentParams.get('date') !== selectedDate) {
      navigate(`?date=${selectedDate}`, { replace: true })
    }
  }, [selectedDate, navigate, location.search])

  const statusLabels: Record<string, string> = {
    scheduled: 'Запланирована',
    completed: 'Состоялась',
    cancelled: 'Отменена',
    no_show: 'Не пришёл',
  }

  // Открытие BottomSheet рабочего времени выбранного дня
  const handleOpenWorkWindowsSheet = () => {
    const current = day?.work_windows ?? []
    setInitialDayWindows(current)
    setDayWindows(
      current.map((w) => ({
        id: w.id,
        start_time: formatTime(w.start_time),
        end_time: formatTime(w.end_time),
      })),
    )
    setWorkWindowsError(null)
    setConfirmChangeWindows(false)
    setConfirmDayOff(false)
    setWorkWindowsSheetOpen(true)
  }

  const handleCloseWorkWindowsSheet = () => {
    setWorkWindowsSheetOpen(false)
    setConfirmChangeWindows(false)
    setConfirmDayOff(false)
    setWorkWindowsError(null)
  }

  const handleAddDayWindow = () => {
    const lastUsed = getLastUsedWorkWindow()
    setDayWindows((prev) => [
      ...prev,
      {
        start_time: lastUsed.start_time,
        end_time: lastUsed.end_time,
      },
    ])
    setWorkWindowsError(null)
  }

  const initialEditableWindows = useMemo<EditableWindow[]>(
    () =>
      initialDayWindows.map((w) => ({
        id: w.id,
        start_time: formatTime(w.start_time),
        end_time: formatTime(w.end_time),
      })),
    [initialDayWindows],
  )

  const performSaveDayWindows = async () => {
    setWorkWindowsError(null)
    try {
      await replaceDayWindows.mutateAsync({
        date: selectedDate,
        windows: dayWindows.map((w) => ({
          start_time: normalizeTimeToSeconds(w.start_time),
          end_time: normalizeTimeToSeconds(w.end_time),
        })),
      })

      if (dayWindows.length > 0) {
        const last = dayWindows[dayWindows.length - 1]
        saveLastUsedWorkWindow(last.start_time, last.end_time)
      }

      showToast('Рабочее время сохранено', 'success')
      handleCloseWorkWindowsSheet()
    } catch (err: unknown) {
      let msg = 'Не удалось сохранить рабочее время'
      if (err instanceof ApiError) {
        msg = err.detail
      } else if (err instanceof Error) {
        msg = err.message
      }
      setWorkWindowsError(msg)
    }
  }

  const handleSaveDayWindows = async () => {
    setWorkWindowsError(null)
    const validationError = validateWorkWindows(dayWindows)
    if (validationError) {
      setWorkWindowsError(validationError)
      return
    }

    if (initialDayWindows.length === 0) {
      await performSaveDayWindows()
      return
    }

    if (areWorkWindowsEqual(initialEditableWindows, dayWindows)) {
      handleCloseWorkWindowsSheet()
      return
    }

    setConfirmChangeWindows(true)
  }

  const handleMakeDayOff = async () => {
    setWorkWindowsError(null)
    try {
      await replaceDayWindows.mutateAsync({
        date: selectedDate,
        windows: [],
      })
      showToast('Рабочее время удалено', 'info')
      handleCloseWorkWindowsSheet()
    } catch (err: unknown) {
      let msg = 'Не удалось удалить рабочее время'
      if (err instanceof ApiError) {
        msg = err.detail
      } else if (err instanceof Error) {
        msg = err.message
      }
      setWorkWindowsError(msg)
    }
  }

  // Открытие BottomSheet «Заполнить месяц»
  const handleOpenBulkSheet = () => {
    const lastUsed = getLastUsedWorkWindow()
    setBulkWindows([{ start_time: lastUsed.start_time, end_time: lastUsed.end_time }])
    setBulkWeekdays([1, 2, 3, 4, 5])
    setBulkOnlyFuture(true)
    setBulkError(null)
    setBulkSheetOpen(true)
  }

  const handleAddBulkWindow = () => {
    const lastUsed = getLastUsedWorkWindow()
    setBulkWindows((prev) => [
      ...prev,
      {
        start_time: lastUsed.start_time,
        end_time: lastUsed.end_time,
      },
    ])
    setBulkError(null)
  }

  const toggleBulkWeekday = (dayId: number) => {
    setBulkWeekdays((prev) =>
      prev.includes(dayId) ? prev.filter((d) => d !== dayId) : [...prev, dayId].sort(),
    )
  }

  const existingWindowDates = useMemo(() => {
    return (calendarDays ?? []).filter((d) => d.has_work_window).map((d) => d.date)
  }, [calendarDays])

  const targetBulkDates = useMemo(() => {
    return calculateBulkWorkDates({
      year: currentYear,
      month: currentMonthNum,
      weekdays: bulkWeekdays,
      existingDates: existingWindowDates,
      onlyFuture: bulkOnlyFuture,
      todayStr: today,
    })
  }, [currentYear, currentMonthNum, bulkWeekdays, existingWindowDates, bulkOnlyFuture, today])

  const handleBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBulkError(null)

    if (targetBulkDates.length === 0) {
      return
    }

    if (bulkWindows.length === 0) {
      setBulkError('Добавьте хотя бы одно рабочее окно')
      return
    }

    const validationError = validateWorkWindows(bulkWindows)
    if (validationError) {
      setBulkError(validationError)
      return
    }

    try {
      const formattedWindows = bulkWindows.map((w) => ({
        start_time: w.start_time.length === 5 ? `${w.start_time}:00` : w.start_time,
        end_time: w.end_time.length === 5 ? `${w.end_time}:00` : w.end_time,
      }))

      await bulkCreateWindows.mutateAsync({
        dates: targetBulkDates,
        windows: formattedWindows,
      })

      if (bulkWindows.length > 0) {
        const last = bulkWindows[bulkWindows.length - 1]
        saveLastUsedWorkWindow(last.start_time, last.end_time)
      }
      showToast(`Рабочие окна добавлены: ${targetBulkDates.length} дн.`, 'success')
      setBulkSheetOpen(false)
    } catch (err: unknown) {
      let msg = 'Не удалось заполнить месяц'
      if (err instanceof ApiError) {
        msg = err.detail
      } else if (err instanceof Error) {
        msg = err.message
      }
      setBulkError(msg)
    }
  }

  if (settingsLoading || calendarLoading || dayLoading || nextLoading) {
    return (
      <div className="w-full max-w-[480px] mx-auto flex-1 flex flex-col gap-4">
        <Card className="flex-1 flex items-center justify-center p-6">
          <Spinner size="lg" />
        </Card>
      </div>
    )
  }

  if (settingsError || dayError || nextError) {
    return (
      <div className="w-full max-w-[480px] mx-auto flex-1 flex flex-col gap-4">
        <Card className="p-6">
          <h2 className="text-lg font-heading font-semibold text-text mb-2">Ошибка загрузки</h2>
          <Button onClick={() => window.location.reload()}>Повторить</Button>
        </Card>
      </div>
    )
  }

  const appointments = day?.appointments ?? []
  const workWindows = day?.work_windows ?? []

  const hasExpectedIncome = typeof day?.expected_income === 'number' && day.expected_income > 0

  const next = nextAppointment
  const nextTotalDuration = next?.services.reduce((sum, s) => sum + s.duration_snapshot, 0) ?? 0

  const isSavingDayWindows = replaceDayWindows.isPending
  const affectedScheduledAppointments = findAppointmentsOutsideWindows(appointments, dayWindows)

  return (
    <ToastProvider>
      <div className="w-full max-w-[480px] mx-auto flex flex-col gap-4 pb-28">
        {/* Баннер о новых заявках из Telegram Mini App */}
        {pendingRequestsCount > 0 ? (
          <button
            type="button"
            onClick={openNotifications}
            className="w-full min-h-[56px] p-3.5 rounded-card bg-primary-soft border border-primary/25 flex items-center justify-between gap-3 text-left hover:bg-primary-soft/80 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-btn bg-primary text-surface flex items-center justify-center shrink-0">
                <CalendarClock className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-primary-ink">
                  Новые заявки: {pendingRequestsCount} — открыть
                </div>
                <div className="text-sm text-muted truncate">Подтвердить или отклонить</div>
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-primary-ink shrink-0" />
          </button>
        ) : null}

        {/* Карточка «Ближайшая запись» */}
        {next ? (
          <button
            type="button"
            onClick={() => setSelectedAppointment(next)}
            className="w-full text-left bg-primary-soft rounded-card p-[14px_16px] transition-opacity hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary cursor-pointer flex flex-col gap-0.5 shadow-soft"
          >
            <span className="text-sm font-semibold text-primary-ink leading-normal">
              {formatNextAppointmentHeader(next.local_date, next.local_start_time, timezone)}
            </span>
            <div className="w-full flex items-center justify-between gap-3">
              <div className="flex-1 min-w-0 flex flex-col">
                <span className="text-[18px] font-extrabold text-text font-sans leading-tight truncate">
                  {next.client.name}
                </span>
                <span className="text-sm text-muted leading-normal mt-0.5 line-clamp-2 break-words">
                  {formatGroupedServices(next.services, ', ')} · {formatDuration(nextTotalDuration)}
                </span>
              </div>
              <div className="shrink-0 text-right">
                <span className="text-[20px] font-extrabold text-text font-sans">
                  {formatMoney(next.final_price)}
                </span>
              </div>
            </div>
          </button>
        ) : (
          <div className="w-full bg-primary-soft rounded-card p-[14px_16px]">
            <span className="text-sm font-semibold text-primary-ink">
              Ближайших записей нет
            </span>
          </div>
        )}

        {/* Календарь с кнопкой «Заполнить месяц» */}
        <Card className="px-3 py-4">
          <Calendar
            month={monthKey}
            selectedDate={selectedDate}
            days={calendarDays ?? []}
            today={today}
            onDateSelect={(date) => {
              setSelectedDate(date)
            }}
            onFillMonthClick={handleOpenBulkSheet}
          />
        </Card>

        {/* Блок выбранного дня */}
        <Card className="p-4 sm:p-5">
          <div className="flex flex-col gap-2.5 mb-3">
            <div className="grid grid-cols-[minmax(0,1fr)_8.25rem] gap-x-2.5 sm:gap-x-3 items-start">
              <h2 className="min-w-0 font-heading font-bold text-text text-[22px] leading-tight">
                {formatDayHeader(selectedDate, timezone)}
              </h2>
              <div className="min-w-0 flex flex-col items-end gap-0.5 text-right justify-self-end">
                <span className="text-sm font-extrabold text-text font-sans leading-tight">
                  Доход:{' '}
                  <span className="whitespace-nowrap">{formatMoney(day?.total_income ?? 0)}</span>
                </span>
                {hasExpectedIncome ? (
                  <span className="text-sm text-muted leading-tight">
                    Ожидается:{' '}
                    <span className="whitespace-nowrap">{formatMoney(day.expected_income)}</span>
                  </span>
                ) : null}
              </div>
            </div>

            {/* Нижняя строка шапки: Рабочее время и кнопка «Изменить» */}
            <div className="grid grid-cols-[minmax(0,1fr)_8.25rem] gap-x-2.5 sm:gap-x-3 items-center text-sm text-muted">
              <div className="min-w-0 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 leading-snug">
                {workWindows.length > 0 ? (
                  <>
                    <span className="font-semibold text-text">Рабочее время:</span>
                    {workWindows.map((w, idx) => (
                      <span key={w.id} className="whitespace-nowrap">
                        {formatTime(w.start_time)}–{formatTime(w.end_time)}
                        {idx < workWindows.length - 1 ? ',' : ''}
                      </span>
                    ))}
                  </>
                ) : (
                  <span className="font-semibold text-text">Рабочее время не задано</span>
                )}
              </div>

              <button
                type="button"
                onClick={handleOpenWorkWindowsSheet}
                className="relative justify-self-end inline-flex items-center justify-center gap-1.5 text-sm font-semibold text-primary-ink bg-surface border border-primary/30 hover:bg-primary-soft/50 hover:border-primary/50 h-8 px-3 rounded-btn transition-colors cursor-pointer whitespace-nowrap after:content-[''] after:absolute after:-inset-y-1.5 after:inset-x-0"
                aria-label="Изменить рабочее время"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Изменить</span>
              </button>
            </div>
          </div>

          {/* Список записей */}
          <div>
            {appointments.length === 0 ? (
              <EmptyState title="На этот день записей нет" />
            ) : (
              <ul className="divide-y divide-border border-t border-border mt-1">
                {appointments.map((apt) => {
                  const isCancelledOrNoShow = apt.status === 'cancelled' || apt.status === 'no_show'
                  const label = statusLabels[apt.status]

                  let statusChipClasses =
                    'inline-flex items-center text-sm font-semibold rounded-[8px] py-[3px] px-2 leading-none'
                  if (apt.status === 'scheduled') {
                    statusChipClasses += ' bg-primary-soft text-primary-ink'
                  } else if (apt.status === 'completed') {
                    statusChipClasses += ' bg-success-soft text-success-ink'
                  } else {
                    statusChipClasses += ' bg-border text-muted'
                  }

                  return (
                    <li key={apt.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedAppointment(apt)}
                        className="w-full py-3 grid grid-cols-[minmax(0,1fr)_8.25rem] gap-x-2.5 sm:gap-x-3 items-start text-left cursor-pointer transition-colors hover:bg-border/20 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary min-h-[44px]"
                      >
                        <div className="min-w-0 flex flex-col">
                          <span className="text-sm text-muted leading-tight">
                            {formatTime(apt.local_start_time)}
                          </span>
                          <span className="text-base font-extrabold text-text font-sans leading-tight mt-0.5 truncate">
                            {apt.client.name}
                          </span>
                          <span className="text-sm text-muted leading-snug mt-0.5 line-clamp-2 break-words">
                            {formatGroupedServices(apt.services, ', ')}
                          </span>
                        </div>

                        <div className="min-w-0 flex flex-col items-end gap-1.5 text-right justify-self-end">
                          <div className="flex flex-wrap items-baseline justify-end gap-x-2 gap-y-0.5">
                            {apt.price_overridden && (
                              <span className="text-sm text-muted line-through font-normal whitespace-nowrap">
                                {formatMoney(apt.list_price)}
                              </span>
                            )}
                            <span
                              className={`text-base font-extrabold font-sans whitespace-nowrap ${isCancelledOrNoShow ? 'text-muted' : 'text-text'}`}
                            >
                              {formatMoney(apt.final_price)}
                            </span>
                          </div>
                          <span className={statusChipClasses}>
                            {label}
                          </span>
                        </div>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </Card>
      </div>

      {/* Нижняя панель */}
      <footer className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[480px] border-t border-border bg-surface/95 backdrop-blur-md px-3 pt-2 pb-4 [padding-bottom:calc(1rem+env(safe-area-inset-bottom))] z-30">
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => setAppointmentSheetOpen(true)}
            className="flex-1 bg-primary text-surface h-12 min-h-[48px] px-2 rounded-btn font-semibold text-[15px] flex items-center justify-center gap-1 shadow-soft hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap"
          >
            <span className="text-lg leading-none">+</span>
            Запись
          </button>
          <button
            type="button"
            onClick={() => setIncomeSheetOpen(true)}
            className="flex-1 bg-surface border-[1.5px] border-primary text-primary-ink font-bold h-12 min-h-[48px] px-2 rounded-btn text-[15px] flex items-center justify-center gap-1 hover:bg-primary-soft/30 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span className="text-lg leading-none">+</span>
            Доход
          </button>
          <button
            type="button"
            onClick={() => setExpenseSheetOpen(true)}
            className="flex-1 bg-surface border-[1.5px] border-primary text-primary-ink font-bold h-12 min-h-[48px] px-2 rounded-btn text-[15px] flex items-center justify-center gap-1 hover:bg-primary-soft/30 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span className="text-lg leading-none">+</span>
            Расход
          </button>
        </div>
      </footer>

      {/* 2. BottomSheet: Рабочее время выбранного дня */}
      <BottomSheet
        isOpen={workWindowsSheetOpen}
        onClose={handleCloseWorkWindowsSheet}
        title={`Рабочее время, ${formatDate(selectedDate, 'd MMMM')}`}
      >
        <div className="space-y-4 text-text font-sans">
          {confirmChangeWindows ? (
            <div className="space-y-3">
              <p className="text-sm font-semibold text-text">
                Вы действительно хотите изменить рабочее время?
              </p>

              <div className="p-3 bg-primary-soft/50 border border-primary/20 rounded-btn space-y-2 text-sm">
                <div>
                  <span className="text-sm font-semibold text-text block">Было</span>
                  <span className="font-semibold text-text break-words">
                    {formatWorkWindowsSummary(initialEditableWindows)}
                  </span>
                </div>
                <div>
                  <span className="text-sm font-semibold text-text block">Стало</span>
                  <span className="font-bold text-primary-ink break-words">
                    {formatWorkWindowsSummary(dayWindows)}
                  </span>
                </div>
              </div>

              {affectedScheduledAppointments.length > 0 ? (
                <div className="p-3 bg-danger/10 border border-danger/30 rounded-btn space-y-2">
                  <p className="text-sm text-danger font-semibold leading-snug">
                    Эти запланированные записи окажутся вне нового рабочего времени, но останутся в календаре:
                  </p>
                  <ul className="space-y-1 text-sm text-text">
                    {affectedScheduledAppointments.map((apt) => (
                      <li key={apt.id} className="break-words">
                        <span className="font-semibold">
                          {formatTime(apt.local_start_time)}–{formatTime(apt.local_end_time)}
                        </span>
                        {' · '}
                        {apt.client.name}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {workWindowsError ? (
                <p className="text-sm text-danger font-medium">{workWindowsError}</p>
              ) : null}

              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="primary"
                  className="flex-1 min-h-[44px] text-sm"
                  onClick={performSaveDayWindows}
                  loading={isSavingDayWindows}
                >
                  Да, изменить
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="flex-1 min-h-[44px] text-sm"
                  onClick={() => {
                    setConfirmChangeWindows(false)
                    setWorkWindowsError(null)
                  }}
                  disabled={isSavingDayWindows}
                >
                  Отмена
                </Button>
              </div>
            </div>
          ) : (
            <>
              {appointments.length > 0 ? (
                <div className="p-3 rounded-btn bg-primary-soft/50 border border-primary/20 text-xs text-primary-ink">
                  На этот день уже есть записи ({appointments.length}), они останутся.
                </div>
              ) : null}

              <WorkWindowsEditor
                windows={dayWindows}
                onChange={(newWindows) => {
                  setDayWindows(newWindows)
                  setWorkWindowsError(null)
                }}
                slotStepSeconds={slotStepSeconds}
                emptyMessage="Рабочих окон нет (день свободный)"
                onAddWindow={handleAddDayWindow}
              />

              {workWindowsError ? (
                <p className="text-sm text-danger font-medium">{workWindowsError}</p>
              ) : null}

              {confirmDayOff ? (
                <div className="p-3 bg-danger/10 border border-danger/30 rounded-btn space-y-2.5">
                  <p className="text-sm text-danger font-semibold">
                    {appointments.length > 0
                      ? `На этот день уже есть записи (${appointments.length}), они останутся. Удалить все рабочие окна дня?`
                      : 'Удалить все рабочие окна этого дня?'}
                  </p>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="danger"
                      className="flex-1 text-sm min-h-[44px]"
                      onClick={handleMakeDayOff}
                      loading={isSavingDayWindows}
                    >
                      Да, сделать выходным
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      className="flex-1 text-sm min-h-[44px]"
                      onClick={() => setConfirmDayOff(false)}
                      disabled={isSavingDayWindows}
                    >
                      Отмена
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-2 pt-2">
                  <Button
                    type="button"
                    variant="primary"
                    className="w-full min-h-[44px]"
                    onClick={handleSaveDayWindows}
                    loading={isSavingDayWindows}
                  >
                    Сохранить
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    className="w-full border-danger/30 text-danger hover:bg-danger/10 min-h-[44px]"
                    onClick={() => setConfirmDayOff(true)}
                  >
                    Сделать выходным
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </BottomSheet>

      {/* 3. BottomSheet: Заполнить месяц */}
      <BottomSheet
        isOpen={bulkSheetOpen}
        onClose={() => setBulkSheetOpen(false)}
        title="Заполнить месяц"
      >
        <form onSubmit={handleBulkSubmit} className="space-y-4 text-text font-sans">
          {/* Семь кнопок-переключателей Пн–Вс */}
          <div>
            <p className="text-sm font-semibold text-text mb-2">Дни недели</p>
            <div className="flex gap-1">
              {WEEKDAYS.map((wd) => {
                const isSelected = bulkWeekdays.includes(wd.id)
                return (
                  <button
                    key={wd.id}
                    type="button"
                    onClick={() => toggleBulkWeekday(wd.id)}
                    className={`flex-1 h-11 min-h-[44px] rounded-btn font-semibold text-sm transition-colors cursor-pointer select-none ${
                      isSelected
                        ? 'bg-primary text-surface shadow-soft'
                        : 'bg-bg text-muted border border-border hover:border-primary/50'
                    }`}
                  >
                    {wd.label}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Рабочие часы */}
          <div>
            <p className="text-sm font-semibold text-text mb-2">Рабочие часы</p>
            <WorkWindowsEditor
              windows={bulkWindows}
              onChange={(newWindows) => {
                setBulkWindows(newWindows)
                setBulkError(null)
              }}
              slotStepSeconds={slotStepSeconds}
              emptyMessage="Добавьте хотя бы одно рабочее окно"
              onAddWindow={handleAddBulkWindow}
            />
          </div>

          {/* Переключатель «Только будущие дни» */}
          <label className="flex items-center justify-between p-3 rounded-btn bg-bg border border-border cursor-pointer select-none">
            <div>
              <span className="text-sm font-medium text-text block">Только будущие дни</span>
              <span className="text-xs text-muted">Не затронет прошедшие дни и сегодня</span>
            </div>
            <input
              type="checkbox"
              checked={bulkOnlyFuture}
              onChange={(e) => setBulkOnlyFuture(e.target.checked)}
              className="w-5 h-5 accent-primary rounded cursor-pointer"
            />
          </label>

          {/* Итог: Будет добавлено: N дн. */}
          <div className="p-3 rounded-btn bg-primary-soft/50 border border-primary/20 flex items-center justify-between">
            <span className="text-sm text-primary-ink font-semibold">
              Будет добавлено: {targetBulkDates.length} дн.
            </span>
          </div>

          {bulkError && <p className="text-sm text-danger font-medium">{bulkError}</p>}

          <Button
            type="submit"
            variant="primary"
            className="w-full disabled:opacity-100 disabled:bg-bg disabled:text-muted disabled:border disabled:border-border disabled:shadow-none"
            disabled={targetBulkDates.length === 0 || bulkWindows.length === 0 || bulkCreateWindows.isPending}
            loading={bulkCreateWindows.isPending}
          >
            {targetBulkDates.length === 0 ? 'Нечего добавлять' : 'Добавить'}
          </Button>
        </form>
      </BottomSheet>

      {/* Карточка записи (BottomSheet) */}
      {settings && (
        <AppointmentDetailSheet
          isOpen={!!selectedAppointment}
          onClose={() => setSelectedAppointment(null)}
          appointment={selectedAppointment}
          settings={settings}
          onUpdated={(updated) => {
            setSelectedAppointment(updated)
          }}
          onDeleted={() => {
            setSelectedAppointment(null)
          }}
        />
      )}

      {/* BottomSheet: Доход */}
      <EntrySheet
        isOpen={incomeSheetOpen}
        onClose={() => setIncomeSheetOpen(false)}
        type="income"
        defaultDate={today}
      />

      {/* BottomSheet: Расход */}
      <EntrySheet
        isOpen={expenseSheetOpen}
        onClose={() => setExpenseSheetOpen(false)}
        type="expense"
        defaultDate={today}
      />
      {/* BottomSheet: Форма создания записи */}
      {settings && (
        <AppointmentFormSheet
          isOpen={appointmentSheetOpen}
          onClose={() => setAppointmentSheetOpen(false)}
          selectedDate={selectedDate}
          settings={settings}
          dayAppointments={appointments}
          onSuccess={(localDate) => {
            setAppointmentSheetOpen(false)
            setSelectedDate(localDate)
            showToast('Запись добавлена', 'success')
          }}
        />
      )}
    </ToastProvider>
  )
}
