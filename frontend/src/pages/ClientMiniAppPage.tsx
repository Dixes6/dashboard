import React, { useEffect, useState } from 'react'
import { Send, Sparkles, UserCheck } from 'lucide-react'
import {
  useCancelBookingRequest,
  useCancelClientAppointment,
  useClientBookings,
  useClientConfig,
  useClientLogout,
  useClientMe,
  useTelegramAuth,
  useUpdateClientProfile,
  type ClientBookingItemResponse,
  type ClientProfileResponse,
} from '../api/clientPortal'
import { formatPhone } from '../lib/format'
import {
  getTelegramInitData,
  initTelegramWebApp,
  loadTelegramWebApp,
} from '../lib/telegramWebApp'
import { ClientBookingCard } from '../components/client/ClientBookingCard'
import { ClientBookingFlow } from '../components/client/ClientBookingFlow'
import { ClientContactBlock } from '../components/client/ClientContactBlock'
import { Button, Card, Input, Spinner, useToast } from '../components/ui'

interface OnboardingFormProps {
  profile: ClientProfileResponse
  businessName: string | null
}

const OnboardingForm: React.FC<OnboardingFormProps> = ({ profile, businessName }) => {
  const { showToast } = useToast()
  const updateProfileMutation = useUpdateClientProfile()
  const [name, setName] = useState(profile.name ?? profile.first_name ?? '')
  const [phone, setPhone] = useState(profile.phone ? formatPhone(profile.phone) : '')
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmedName = name.trim()
    const digits = phone.replace(/\D/g, '')

    if (!trimmedName) {
      setError('Укажите, как к вам обращаться')
      return
    }
    if (digits.length < 10) {
      setError('Введите номер телефона в формате +7 ...')
      return
    }

    setError(null)
    try {
      await updateProfileMutation.mutateAsync({
        name: trimmedName,
        phone: phone.trim(),
      })
      showToast('Профиль сохранён', 'success')
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Не удалось сохранить профиль')
    }
  }

  return (
    <div className="flex-1 flex flex-col justify-center py-6">
      <Card className="p-6 flex flex-col gap-5">
        <div className="flex flex-col items-center text-center gap-2">
          <div className="w-12 h-12 rounded-full bg-primary-soft text-primary flex items-center justify-center">
            <UserCheck className="w-6 h-6" />
          </div>
          {businessName ? (
            <span className="text-sm text-muted font-medium">{businessName}</span>
          ) : null}
          <h2 className="font-heading text-2xl font-bold text-text">Знакомство</h2>
          <p className="text-sm text-muted">
            Укажите имя и телефон — после этого можно сразу выбрать время визита.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <Input
            label="Имя"
            placeholder="Например, Анна"
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              if (error) setError(null)
            }}
            required
          />

          <Input
            label="Телефон"
            type="tel"
            placeholder="+7 (999) 000-00-00"
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value)
              if (error) setError(null)
            }}
            onBlur={() => {
              const digits = phone.replace(/\D/g, '')
              if (digits.length === 11 || digits.length === 10) {
                setPhone(formatPhone(phone))
              }
            }}
            required
          />

          {error ? (
            <p role="alert" className="text-sm text-danger font-medium text-center">
              {error}
            </p>
          ) : null}

          <Button
            type="submit"
            variant="primary"
            className="w-full mt-1"
            loading={updateProfileMutation.isPending}
          >
            Продолжить
          </Button>
        </form>
      </Card>
    </div>
  )
}

export const ClientMiniAppPage: React.FC = () => {
  const { showToast } = useToast()
  const [initData, setInitData] = useState<string>(() => getTelegramInitData())
  const [sdkReady, setSdkReady] = useState(false)
  const [mode, setMode] = useState<'cabinet' | 'booking'>('cabinet')
  const [historyTab, setHistoryTab] = useState<'upcoming' | 'past'>('upcoming')
  const [cancelConfirmKey, setCancelConfirmKey] = useState<string | null>(null)
  const [authError, setAuthError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    loadTelegramWebApp().then((webApp) => {
      if (!active) return
      initTelegramWebApp(webApp)
      setInitData(getTelegramInitData())
      setSdkReady(true)
    })
    return () => {
      active = false
    }
  }, [])

  const configQuery = useClientConfig()
  const meQuery = useClientMe()
  const authMutation = useTelegramAuth()
  const logoutMutation = useClientLogout()
  const cancelRequestMutation = useCancelBookingRequest()
  const cancelAppointmentMutation = useCancelClientAppointment()

  const businessName = configQuery.data?.business_name?.trim() || null
  const isAuthenticated = Boolean(meQuery.data)
  const isProfileComplete = Boolean(meQuery.data && !meQuery.data.needs_profile)

  const bookingsQuery = useClientBookings(isProfileComplete)

  const handleTelegramLogin = async () => {
    const currentInitData = getTelegramInitData() || initData
    if (!currentInitData) {
      setAuthError('Откройте запись через Telegram-бота')
      return
    }
    setAuthError(null)
    try {
      await authMutation.mutateAsync({ init_data: currentInitData })
    } catch (err) {
      setAuthError(
        err instanceof Error && err.message
          ? err.message
          : 'Не удалось войти через Telegram. Попробуйте открыть запись заново из бота.',
      )
    }
  }

  const getItemKey = (item: ClientBookingItemResponse) => `${item.kind}-${item.id}`

  const handleConfirmCancel = async (item: ClientBookingItemResponse) => {
    try {
      if (item.kind === 'request') {
        await cancelRequestMutation.mutateAsync(item.id)
        showToast('Заявка отменена', 'info')
      } else {
        await cancelAppointmentMutation.mutateAsync(item.id)
        showToast('Запись отменена', 'info')
      }
      setCancelConfirmKey(null)
    } catch (err) {
      const message =
        err instanceof Error && err.message ? err.message : 'Не удалось отменить запись'
      showToast(message, 'danger')
      setCancelConfirmKey(null)
    }
  }

  const isCancelling = cancelRequestMutation.isPending || cancelAppointmentMutation.isPending

  const renderShell = (content: React.ReactNode) => (
    <div className="min-h-[100dvh] bg-bg text-text flex justify-center">
      <main className="w-full max-w-[440px] min-h-[100dvh] px-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))] flex flex-col">
        {content}
      </main>
    </div>
  )

  if (meQuery.isLoading) {
    return renderShell(
      <div className="flex-1 flex items-center justify-center">
        <Spinner size="lg" />
      </div>,
    )
  }

  if (meQuery.isError && meQuery.error.status !== 401) {
    return renderShell(
      <div className="flex-1 flex flex-col justify-center py-8">
        <Card className="p-6 text-center flex flex-col items-center gap-4">
          <h1 className="font-heading text-2xl font-bold text-text">Не удалось загрузить запись</h1>
          <p className="text-sm text-muted">Проверьте подключение к интернету и попробуйте снова.</p>
          <Button type="button" variant="secondary" onClick={() => meQuery.refetch()}>
            Повторить
          </Button>
        </Card>
      </div>,
    )
  }

  // Экран входа (если 401 или нет данных профиля)
  if (!isAuthenticated || !meQuery.data) {
    const hasInitData = Boolean(initData)
    return renderShell(
      <div className="flex-1 flex flex-col justify-center py-8">
        <Card className="p-6 sm:p-7 text-center flex flex-col items-center gap-5">
          <div className="w-16 h-16 rounded-full bg-primary-soft border border-primary/25 flex items-center justify-center text-primary">
            <Sparkles className="w-8 h-8" />
          </div>

          <div className="flex flex-col gap-2">
            {businessName ? (
              <p className="text-sm text-muted font-medium">{businessName}</p>
            ) : null}
            <h1 className="font-heading text-3xl font-bold text-text leading-tight">
              Запись на маникюр
            </h1>
            {sdkReady && !hasInitData ? (
              <p className="text-sm text-muted leading-relaxed">
                Откройте запись через Telegram-бота
              </p>
            ) : (
              <p className="text-sm text-muted leading-relaxed">
                Выберите удобное время и оставьте заявку — мастер подтвердит визит.
              </p>
            )}
          </div>

          {authError ? (
            <p role="alert" className="text-sm text-danger font-medium text-center">
              {authError}
            </p>
          ) : null}

          <Button
            type="button"
            variant="primary"
            className="w-full"
            disabled={!hasInitData}
            loading={authMutation.isPending}
            onClick={handleTelegramLogin}
          >
            <span className="inline-flex items-center gap-2">
              <Send className="w-4 h-4 shrink-0" />
              <span>Войти с аккаунтом Telegram</span>
            </span>
          </Button>
        </Card>
      </div>,
    )
  }

  // Экран заполнения профиля
  if (meQuery.data.needs_profile) {
    return renderShell(
      <OnboardingForm profile={meQuery.data} businessName={businessName} />,
    )
  }

  // Пошаговая запись
  if (mode === 'booking') {
    return renderShell(
      <ClientBookingFlow
        onExit={() => setMode('cabinet')}
        onSubmitted={() => {
          setHistoryTab('upcoming')
          setMode('cabinet')
        }}
      />,
    )
  }

  // Личный кабинет
  const upcoming = bookingsQuery.data?.upcoming ?? []
  const past = bookingsQuery.data?.past ?? []
  const nearestBooking = upcoming[0] ?? null
  const displayedBookings = historyTab === 'upcoming' ? upcoming : past
  const greetingName = meQuery.data.name?.trim() || meQuery.data.first_name?.trim() || 'гость'

  return renderShell(
    <div className="flex-1 flex flex-col gap-4 pb-6">
      <div className="flex flex-col gap-0.5">
        {businessName ? (
          <span className="text-sm text-muted font-medium">{businessName}</span>
        ) : null}
        <h1 className="font-heading text-3xl font-bold text-text leading-tight">
          Здравствуйте, {greetingName}
        </h1>
      </div>

      {bookingsQuery.isLoading ? (
        <Card className="p-6 flex items-center justify-center">
          <Spinner size="md" />
        </Card>
      ) : bookingsQuery.isError ? (
        <Card className="p-5 flex flex-col items-center text-center gap-3">
          <p className="text-sm text-danger">Не удалось загрузить ваши записи.</p>
          <Button type="button" variant="secondary" onClick={() => bookingsQuery.refetch()}>
            Повторить
          </Button>
        </Card>
      ) : nearestBooking ? (
        <ClientBookingCard
          item={nearestBooking}
          variant="nearest"
          isConfirmingCancel={cancelConfirmKey === getItemKey(nearestBooking)}
          isCancelling={isCancelling}
          onRequestCancel={(item) => setCancelConfirmKey(getItemKey(item))}
          onConfirmCancel={handleConfirmCancel}
          onAbortCancel={() => setCancelConfirmKey(null)}
        />
      ) : (
        <Card className="p-5 text-center flex flex-col gap-1.5">
          <div className="font-heading text-xl font-semibold text-text">
            Нет активных записей
          </div>
          <p className="text-sm text-muted">
            Выберите удобное время и оставьте заявку на маникюр.
          </p>
        </Card>
      )}

      <Button type="button" variant="primary" className="w-full" onClick={() => setMode('booking')}>
        Записаться на маникюр
      </Button>

      <div className="flex flex-col gap-3 pt-1">
        <div
          className="grid grid-cols-2 p-1 rounded-btn bg-border/50 border border-border"
          role="tablist"
          aria-label="История записей"
        >
          <button
            type="button"
            role="tab"
            aria-selected={historyTab === 'upcoming'}
            onClick={() => setHistoryTab('upcoming')}
            className={`min-h-[44px] rounded-[10px] text-sm font-semibold transition-colors cursor-pointer ${
              historyTab === 'upcoming'
                ? 'bg-surface text-text shadow-soft'
                : 'text-muted hover:text-text'
            }`}
          >
            Актуальные ({upcoming.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={historyTab === 'past'}
            onClick={() => setHistoryTab('past')}
            className={`min-h-[44px] rounded-[10px] text-sm font-semibold transition-colors cursor-pointer ${
              historyTab === 'past'
                ? 'bg-surface text-text shadow-soft'
                : 'text-muted hover:text-text'
            }`}
          >
            Прошедшие ({past.length})
          </button>
        </div>

        {displayedBookings.length === 0 ? (
          <Card className="p-5 text-center text-sm text-muted">
            {historyTab === 'upcoming'
              ? 'Актуальных записей пока нет.'
              : 'Прошедших записей пока нет.'}
          </Card>
        ) : (
          <div className="flex flex-col gap-2.5">
            {displayedBookings.map((item) => {
              const key = getItemKey(item)
              return (
                <ClientBookingCard
                  key={key}
                  item={item}
                  variant="list"
                  isConfirmingCancel={cancelConfirmKey === key}
                  isCancelling={isCancelling}
                  onRequestCancel={(target) => setCancelConfirmKey(getItemKey(target))}
                  onConfirmCancel={handleConfirmCancel}
                  onAbortCancel={() => setCancelConfirmKey(null)}
                />
              )
            })}
          </div>
        )}
      </div>

      <ClientContactBlock
        masterTelegram={configQuery.data?.master_telegram}
        masterWhatsapp={configQuery.data?.master_whatsapp}
        masterMax={configQuery.data?.master_max}
      />

      <div className="flex justify-center pt-1">
        <button
          type="button"
          onClick={() => logoutMutation.mutate()}
          disabled={logoutMutation.isPending}
          className="min-h-[44px] px-4 rounded-btn text-sm text-muted hover:text-text transition-colors cursor-pointer disabled:opacity-50"
        >
          Выйти из аккаунта
        </button>
      </div>
    </div>,
  )
}

export default ClientMiniAppPage
