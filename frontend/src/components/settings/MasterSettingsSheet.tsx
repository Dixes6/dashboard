import React, { useEffect, useState } from 'react'
import { Bell, BellOff, ChevronDown } from 'lucide-react'
import {
  usePushSubscribe,
  usePushUnsubscribe,
  useSettings,
  useUpdateSettings,
  useVapidPublicKey,
  type SettingResponse,
} from '../../api/masterSettings'
import {
  getExistingPushSubscription,
  isWebPushSupported,
  subscribeBrowserToPush,
  unsubscribeBrowserFromPush,
} from '../../lib/webPush'
import { BottomSheet, Button, Card, Input, Spinner, useToast } from '../ui'

export interface MasterSettingsSheetProps {
  isOpen: boolean
  onClose: () => void
}

interface TimezoneOption {
  value: string
  label: string
}

const TIMEZONE_OPTIONS: TimezoneOption[] = [
  { value: 'Europe/Kaliningrad', label: 'Калининград (UTC+2)' },
  { value: 'Europe/Moscow', label: 'Москва (UTC+3)' },
  { value: 'Europe/Samara', label: 'Самара (UTC+4)' },
  { value: 'Asia/Yekaterinburg', label: 'Екатеринбург (UTC+5)' },
  { value: 'Asia/Omsk', label: 'Омск (UTC+6)' },
  { value: 'Asia/Krasnoyarsk', label: 'Красноярск (UTC+7)' },
  { value: 'Asia/Irkutsk', label: 'Иркутск (UTC+8)' },
  { value: 'Asia/Yakutsk', label: 'Якутск (UTC+9)' },
  { value: 'Asia/Vladivostok', label: 'Владивосток (UTC+10)' },
  { value: 'Asia/Magadan', label: 'Магадан (UTC+11)' },
  { value: 'Asia/Kamchatka', label: 'Камчатка (UTC+12)' },
  { value: 'Europe/Minsk', label: 'Минск (UTC+3)' },
  { value: 'Asia/Tbilisi', label: 'Тбилиси (UTC+4)' },
  { value: 'Asia/Yerevan', label: 'Ереван (UTC+4)' },
  { value: 'Asia/Almaty', label: 'Алматы (UTC+5)' },
  { value: 'Asia/Tashkent', label: 'Ташкент (UTC+5)' },
  { value: 'Europe/Berlin', label: 'Берлин (Europe/Berlin)' },
  { value: 'UTC', label: 'UTC' },
]

interface SettingsFormInnerProps {
  settings: SettingResponse
  onSaved: () => void
}

const SettingsFormInner: React.FC<SettingsFormInnerProps> = ({ settings, onSaved }) => {
  const { showToast } = useToast()
  const updateSettingsMutation = useUpdateSettings()
  const [timezone, setTimezone] = useState(settings.timezone)
  const [masterTelegram, setMasterTelegram] = useState(settings.master_telegram ?? '')
  const [masterWhatsapp, setMasterWhatsapp] = useState(settings.master_whatsapp ?? '')
  const [masterMax, setMasterMax] = useState(settings.master_max ?? '')
  const [formError, setFormError] = useState<string | null>(null)

  const timezoneChanged = timezone !== settings.timezone
  const options = TIMEZONE_OPTIONS.some((item) => item.value === settings.timezone)
    ? TIMEZONE_OPTIONS
    : [{ value: settings.timezone, label: settings.timezone }, ...TIMEZONE_OPTIONS]

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError(null)
    try {
      await updateSettingsMutation.mutateAsync({
        ...(timezoneChanged ? { timezone } : {}),
        master_telegram: masterTelegram.trim() ? masterTelegram.trim() : null,
        master_whatsapp: masterWhatsapp.trim() ? masterWhatsapp.trim() : null,
        master_max: masterMax.trim() ? masterMax.trim() : null,
      })
      showToast('Настройки сохранены', 'success')
      onSaved()
    } catch (err) {
      setFormError(err instanceof Error && err.message ? err.message : 'Не удалось сохранить настройки')
    }
  }

  return (
    <form onSubmit={handleSave} className="flex flex-col gap-3">
      <div className="w-full flex flex-col gap-1.5">
        <label htmlFor="settings-timezone" className="text-sm font-medium text-text">
          Часовой пояс
        </label>
        <div className="relative flex items-center justify-between gap-2 h-12 min-h-[48px] px-4 rounded-btn bg-surface border border-border transition-colors duration-150 focus-within:ring-2 focus-within:ring-primary focus-within:ring-offset-1 focus-within:ring-offset-surface">
          <span className="text-sm text-text truncate pointer-events-none">
            {options.find((option) => option.value === timezone)?.label ?? timezone}
          </span>
          <ChevronDown
            className="w-4 h-4 text-muted shrink-0 pointer-events-none"
            aria-hidden="true"
          />
          <select
            id="settings-timezone"
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          >
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        {timezoneChanged ? (
          <p
            role="status"
            className="p-3 rounded-btn bg-accent/15 border border-accent/40 text-sm text-text leading-snug"
          >
            Существующие записи и заявки сохранят текущие дату и время — они будут пересчитаны под
            новый часовой пояс.
          </p>
        ) : null}
      </div>

      <h3 className="font-heading text-xl font-semibold text-text pt-2">Контакты для клиентов</h3>

      <Input
        label="Telegram (username или ссылка)"
        placeholder="@username или https://t.me/username"
        value={masterTelegram}
        onChange={(e) => setMasterTelegram(e.target.value)}
        maxLength={128}
      />

      <Input
        label="WhatsApp (номер или ссылка)"
        placeholder="+7 999 000-00-00 или https://wa.me/..."
        value={masterWhatsapp}
        onChange={(e) => setMasterWhatsapp(e.target.value)}
        maxLength={64}
      />

      <Input
        label="MAX"
        type="url"
        placeholder="https://max.ru/..."
        value={masterMax}
        onChange={(e) => setMasterMax(e.target.value)}
        maxLength={255}
      />

      {formError ? (
        <p role="alert" className="text-sm text-danger font-medium">
          {formError}
        </p>
      ) : null}

      <Button
        type="submit"
        variant="primary"
        loading={updateSettingsMutation.isPending}
        className="w-full"
      >
        Сохранить
      </Button>
    </form>
  )
}

export const MasterSettingsSheet: React.FC<MasterSettingsSheetProps> = ({ isOpen, onClose }) => {
  const { showToast } = useToast()
  const settingsQuery = useSettings()
  const vapidQuery = useVapidPublicKey(isOpen)
  const pushSubscribeMutation = usePushSubscribe()
  const pushUnsubscribeMutation = usePushUnsubscribe()

  const [pushSupported] = useState(() => isWebPushSupported())
  const [isSubscribed, setIsSubscribed] = useState(false)
  const [pushError, setPushError] = useState<string | null>(null)

  useEffect(() => {
    if (!isOpen || !pushSupported) return
    let active = true
    getExistingPushSubscription()
      .then((sub) => {
        if (active) setIsSubscribed(Boolean(sub))
      })
      .catch(() => {
        if (active) setIsSubscribed(false)
      })
    return () => {
      active = false
    }
  }, [isOpen, pushSupported])

  const handleEnablePush = async () => {
    const publicKey = vapidQuery.data?.public_key
    if (!publicKey) return
    setPushError(null)
    try {
      const subscriptionPayload = await subscribeBrowserToPush(publicKey)
      await pushSubscribeMutation.mutateAsync(subscriptionPayload)
      setIsSubscribed(true)
      showToast('Уведомления включены', 'success')
    } catch (err) {
      setPushError(
        err instanceof Error && err.message ? err.message : 'Не удалось включить уведомления',
      )
    }
  }

  const handleDisablePush = async () => {
    setPushError(null)
    try {
      const endpoint = await unsubscribeBrowserFromPush()
      if (endpoint) {
        await pushUnsubscribeMutation.mutateAsync({ endpoint })
      }
      setIsSubscribed(false)
      showToast('Уведомления отключены', 'info')
    } catch (err) {
      setPushError(
        err instanceof Error && err.message ? err.message : 'Не удалось отключить уведомления',
      )
    }
  }

  const isPushBusy = pushSubscribeMutation.isPending || pushUnsubscribeMutation.isPending
  const serverPushEnabled = Boolean(vapidQuery.data?.enabled && vapidQuery.data?.public_key)

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Настройки"
      className="max-h-[92vh]"
    >
      <div className="flex flex-col gap-5 pb-2">
        <section className="flex flex-col gap-3">
          <h3 className="font-heading text-xl font-semibold text-text">Регион и время</h3>
          {settingsQuery.isLoading ? (
            <div className="py-6 flex justify-center">
              <Spinner size="md" />
            </div>
          ) : settingsQuery.data ? (
            <SettingsFormInner
              key={`${settingsQuery.data.id}-${settingsQuery.data.timezone}-${settingsQuery.data.master_telegram ?? ''}-${settingsQuery.data.master_whatsapp ?? ''}-${settingsQuery.data.master_max ?? ''}`}
              settings={settingsQuery.data}
              onSaved={() => {}}
            />
          ) : (
            <p className="text-sm text-danger">Не удалось загрузить настройки.</p>
          )}
        </section>

        <section className="flex flex-col gap-3 pt-4 border-t border-border">
          <h3 className="font-heading text-xl font-semibold text-text">Пуш-уведомления</h3>

          {!pushSupported ? (
            <Card className="p-4 text-sm text-muted">
              Этот браузер не поддерживает Web Push уведомления.
            </Card>
          ) : vapidQuery.isLoading ? (
            <div className="py-4 flex justify-center">
              <Spinner size="md" />
            </div>
          ) : !serverPushEnabled ? (
            <Card className="p-4 text-sm text-muted">
              Пуш-уведомления пока не настроены на сервере.
            </Card>
          ) : (
            <Card className="p-4 flex flex-col gap-3">
              <div className="flex items-center gap-2 text-sm font-medium text-text">
                {isSubscribed ? (
                  <>
                    <Bell className="w-4 h-4 text-success shrink-0" />
                    <span>Уведомления на этом устройстве включены</span>
                  </>
                ) : (
                  <>
                    <BellOff className="w-4 h-4 text-muted shrink-0" />
                    <span>Уведомления на этом устройстве выключены</span>
                  </>
                )}
              </div>

              {pushError ? (
                <p role="alert" className="text-sm text-danger font-medium">
                  {pushError}
                </p>
              ) : null}

              {isSubscribed ? (
                <Button
                  type="button"
                  variant="secondary"
                  loading={isPushBusy}
                  onClick={handleDisablePush}
                  className="w-full"
                >
                  Отключить уведомления
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="primary"
                  loading={isPushBusy}
                  onClick={handleEnablePush}
                  className="w-full"
                >
                  Включить уведомления
                </Button>
              )}
            </Card>
          )}
        </section>
      </div>
    </BottomSheet>
  )
}
