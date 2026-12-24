import React, { useEffect, useState } from 'react'
import { Bell, BellOff } from 'lucide-react'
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

interface SettingsFormInnerProps {
  settings: SettingResponse
  onSaved: () => void
}

const SettingsFormInner: React.FC<SettingsFormInnerProps> = ({ settings, onSaved }) => {
  const { showToast } = useToast()
  const updateSettingsMutation = useUpdateSettings()
  const [masterTelegram, setMasterTelegram] = useState(settings.master_telegram ?? '')
  const [masterWhatsapp, setMasterWhatsapp] = useState(settings.master_whatsapp ?? '')
  const [masterPhone, setMasterPhone] = useState(settings.master_phone ?? '')
  const [formError, setFormError] = useState<string | null>(null)

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError(null)
    try {
      await updateSettingsMutation.mutateAsync({
        master_telegram: masterTelegram.trim() ? masterTelegram.trim() : null,
        master_whatsapp: masterWhatsapp.trim() ? masterWhatsapp.trim() : null,
        master_phone: masterPhone.trim() ? masterPhone.trim() : null,
      })
      showToast('Контакты сохранены', 'success')
      onSaved()
    } catch (err) {
      setFormError(err instanceof Error && err.message ? err.message : 'Не удалось сохранить контакты')
    }
  }

  return (
    <form onSubmit={handleSave} className="flex flex-col gap-3">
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

      <div className="flex flex-col gap-1">
        <Input
          label="Телефон"
          type="tel"
          placeholder="+7 (999) 000-00-00"
          value={masterPhone}
          onChange={(e) => setMasterPhone(e.target.value)}
          maxLength={32}
        />
        <span className="text-sm text-muted">
          Сохраняется на будущее, клиентам сейчас не показывается
        </span>
      </div>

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
          <h3 className="font-heading text-xl font-semibold text-text">Контакты для клиентов</h3>
          {settingsQuery.isLoading ? (
            <div className="py-6 flex justify-center">
              <Spinner size="md" />
            </div>
          ) : settingsQuery.data ? (
            <SettingsFormInner
              key={`${settingsQuery.data.id}-${settingsQuery.data.master_telegram ?? ''}-${settingsQuery.data.master_whatsapp ?? ''}-${settingsQuery.data.master_phone ?? ''}`}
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
