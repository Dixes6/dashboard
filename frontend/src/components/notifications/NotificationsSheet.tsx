import React, { useState } from 'react'
import { AlertCircle, Bell, CheckCheck } from 'lucide-react'
import {
  useBookingRequests,
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotifications,
} from '../../api/masterNotifications'
import { formatDate, formatTime } from '../../lib/format'
import { BottomSheet, Button, Card, Spinner, useToast } from '../ui'
import { PendingRequestCard } from './PendingRequestCard'

export interface NotificationsSheetProps {
  isOpen: boolean
  onClose: () => void
}

export const NotificationsSheet: React.FC<NotificationsSheetProps> = ({ isOpen, onClose }) => {
  const { showToast } = useToast()
  const [activeTab, setActiveTab] = useState<'requests' | 'events'>('requests')

  const requestsQuery = useBookingRequests('pending', { enabled: isOpen })
  const notificationsQuery = useNotifications({ enabled: isOpen })
  const markReadMutation = useMarkNotificationRead()
  const markAllReadMutation = useMarkAllNotificationsRead()

  const pendingRequests = requestsQuery.data ?? []
  const notifications = notificationsQuery.data?.items ?? []
  const unreadCount = notificationsQuery.data?.unread_count ?? 0

  const handleMarkAllRead = async () => {
    try {
      await markAllReadMutation.mutateAsync()
      showToast('Все уведомления отмечены прочитанными', 'info')
    } catch {
      showToast('Не удалось обновить уведомления', 'danger')
    }
  }

  const handleMarkOneRead = async (notificationId: number) => {
    try {
      await markReadMutation.mutateAsync(notificationId)
    } catch {
      showToast('Не удалось отметить уведомление', 'danger')
    }
  }

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Заявки и уведомления"
      className="max-h-[92vh]"
    >
      <div className="flex flex-col gap-3 pb-2">
        <div
          className="grid grid-cols-2 p-1 rounded-btn bg-border/50 border border-border"
          role="tablist"
          aria-label="Разделы уведомлений"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'requests'}
            onClick={() => setActiveTab('requests')}
            className={`min-h-[44px] rounded-[10px] text-sm font-semibold transition-colors cursor-pointer ${
              activeTab === 'requests'
                ? 'bg-surface text-text shadow-soft'
                : 'text-muted hover:text-text'
            }`}
          >
            Заявки ({pendingRequests.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'events'}
            onClick={() => setActiveTab('events')}
            className={`min-h-[44px] rounded-[10px] text-sm font-semibold transition-colors cursor-pointer ${
              activeTab === 'events'
                ? 'bg-surface text-text shadow-soft'
                : 'text-muted hover:text-text'
            }`}
          >
            События ({unreadCount})
          </button>
        </div>

        {activeTab === 'requests' ? (
          requestsQuery.isLoading ? (
            <div className="py-10 flex justify-center">
              <Spinner size="lg" />
            </div>
          ) : requestsQuery.isError ? (
            <Card className="p-5 flex flex-col items-center gap-3 text-center">
              <p className="text-sm text-danger">Не удалось загрузить заявки.</p>
              <Button type="button" variant="secondary" onClick={() => requestsQuery.refetch()}>
                Повторить
              </Button>
            </Card>
          ) : pendingRequests.length === 0 ? (
            <Card className="p-6 text-center flex flex-col items-center gap-2">
              <Bell className="w-8 h-8 text-muted" />
              <p className="text-sm text-muted">Новых заявок на подтверждение нет.</p>
            </Card>
          ) : (
            <div className="flex flex-col gap-3">
              {pendingRequests.map((req) => (
                <PendingRequestCard key={req.id} request={req} />
              ))}
            </div>
          )
        ) : notificationsQuery.isLoading ? (
          <div className="py-10 flex justify-center">
            <Spinner size="lg" />
          </div>
        ) : notificationsQuery.isError ? (
          <Card className="p-5 flex flex-col items-center gap-3 text-center">
            <p className="text-sm text-danger">Не удалось загрузить события.</p>
            <Button type="button" variant="secondary" onClick={() => notificationsQuery.refetch()}>
              Повторить
            </Button>
          </Card>
        ) : (
          <div className="flex flex-col gap-3">
            {unreadCount > 0 ? (
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="secondary"
                  loading={markAllReadMutation.isPending}
                  onClick={handleMarkAllRead}
                  className="min-h-[44px] h-11 px-3.5 text-sm"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCheck className="w-4 h-4 shrink-0" />
                    <span>Прочитать все</span>
                  </span>
                </Button>
              </div>
            ) : null}

            {notifications.length === 0 ? (
              <Card className="p-6 text-center text-sm text-muted">Событий пока нет.</Card>
            ) : (
              notifications.map((item) => {
                const isCancellation = item.type.includes('cancelled')
                return (
                  <Card
                    key={item.id}
                    className={`p-4 flex flex-col gap-2.5 ${
                      item.is_read ? 'opacity-75 bg-bg/60' : isCancellation ? 'border-danger/30' : 'border-primary/30'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div
                        className={`inline-flex items-center gap-1.5 text-sm font-semibold px-2.5 py-1 rounded-btn ${
                          isCancellation
                            ? 'text-danger bg-danger/10'
                            : 'text-primary-ink bg-primary-soft'
                        }`}
                      >
                        {isCancellation ? (
                          <AlertCircle className="w-4 h-4 shrink-0" />
                        ) : (
                          <Bell className="w-4 h-4 shrink-0" />
                        )}
                        <span>{isCancellation ? 'Отмена' : 'Событие'}</span>
                      </div>
                      <span className="text-sm text-muted shrink-0">
                        {formatDate(item.created_at, 'd MMM')}, {formatTime(item.created_at)}
                      </span>
                    </div>

                    <div className="text-sm font-semibold text-text leading-snug">{item.title}</div>
                    {item.body ? (
                      <div className="text-sm text-muted leading-snug">{item.body}</div>
                    ) : null}

                    {!item.is_read ? (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={markReadMutation.isPending}
                        onClick={() => handleMarkOneRead(item.id)}
                        className="w-full min-h-[44px] h-11 text-sm"
                      >
                        Отметить прочитанным
                      </Button>
                    ) : null}
                  </Card>
                )
              })
            )}
          </div>
        )}
      </div>
    </BottomSheet>
  )
}
