import React, { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  CalendarClock,
  Check,
  Search,
  Send,
  UserCheck,
  UserPlus,
} from 'lucide-react'
import { ApiError } from '../../api/client'
import { NeedsConfirmationError, type NeedsConfirmationDetail } from '../../api/appointments'
import { useClients } from '../../api/clients'
import {
  useApproveBookingRequest,
  useRejectBookingRequest,
  type ApproveBookingRequest,
  type MasterBookingRequestResponse,
  type MasterClientBrief,
} from '../../api/masterNotifications'
import { formatGroupedServices } from '../../lib/appointments'
import { formatDate, formatDuration, formatMoney, formatPhone, formatTime } from '../../lib/format'
import { formatClientTelegramLabel, getClientTelegramHref } from '../../lib/telegramLinks'
import { Button, Card, Input, useToast } from '../ui'

export interface PendingRequestCardProps {
  request: MasterBookingRequestResponse
}

export const PendingRequestCard: React.FC<PendingRequestCardProps> = ({ request }) => {
  const { showToast } = useToast()
  const approveMutation = useApproveBookingRequest()
  const rejectMutation = useRejectBookingRequest()

  const matchType = request.client_match?.match_type ?? 'none'
  const suggestedClient = request.client_match?.suggested_client ?? null
  const candidateClients = useMemo(
    () => request.client_match?.candidate_clients ?? [],
    [request.client_match],
  )
  const isAutoMatched = (matchType === 'linked' || matchType === 'phone_single') && suggestedClient !== null

  const [mode, setMode] = useState<'matched' | 'link' | 'create'>(
    isAutoMatched ? 'matched' : matchType === 'phone_multiple' ? 'link' : 'create',
  )
  const [selectedClient, setSelectedClient] = useState<MasterClientBrief | null>(
    isAutoMatched
      ? suggestedClient
      : candidateClients.length === 1
        ? candidateClients[0]
        : null,
  )

  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim())
    }, 250)
    return () => clearTimeout(timer)
  }, [searchInput])

  const isPhoneSearch = /^[0-9+\s()-]+$/.test(debouncedSearch) && debouncedSearch.length > 0
  const shouldSearchRemote = mode === 'link' && debouncedSearch.length >= 2

  const clientsQuery = useClients(
    isPhoneSearch
      ? { phone: debouncedSearch.replace(/\D/g, '') || undefined, limit: 10 }
      : { q: debouncedSearch || undefined, limit: 10 },
    { enabled: shouldSearchRemote },
  )

  const linkCandidates = useMemo(() => {
    if (shouldSearchRemote) {
      return (clientsQuery.data?.items ?? []).map((client) => ({
        id: client.id,
        name: client.name,
        phone: client.phone ?? null,
        notes: client.notes ?? null,
      }))
    }
    return candidateClients
  }, [shouldSearchRemote, clientsQuery.data, candidateClients])

  const [newName, setNewName] = useState(request.client_name)
  const [newPhone, setNewPhone] = useState(formatPhone(request.client_phone))
  const [newClientNotes, setNewClientNotes] = useState('')
  const [masterNote, setMasterNote] = useState('')

  const [isRejectOpen, setIsRejectOpen] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const [conflictDetail, setConflictDetail] = useState<NeedsConfirmationDetail | null>(null)
  const [relinkWarning, setRelinkWarning] = useState<string | null>(null)
  const [pendingApprovePayload, setPendingApprovePayload] = useState<ApproveBookingRequest | null>(
    null,
  )
  const [phoneMatchConfirmed, setPhoneMatchConfirmed] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const totalDuration = useMemo(
    () => request.services.reduce((sum, service) => sum + service.duration_snapshot, 0),
    [request.services],
  )
  const servicesLabel = formatGroupedServices(request.services, ' + ')

  const tgHref = getClientTelegramHref(
    request.telegram_account.telegram_user_id,
    request.telegram_account.telegram_username,
  )
  const tgLabel = formatClientTelegramLabel(
    request.telegram_account.telegram_user_id,
    request.telegram_account.telegram_username,
  )

  const buildApprovePayload = (force: boolean): ApproveBookingRequest | null => {
    const cleanMasterNote = masterNote.trim() ? masterNote.trim() : null

    if (mode === 'matched' || mode === 'link') {
      if (!selectedClient) {
        setActionError('Выберите клиента из списка или переключитесь на создание нового')
        return null
      }
      return {
        client_id: selectedClient.id,
        master_note: cleanMasterNote,
        force,
        confirm_relink: false,
      }
    }

    const trimmedName = newName.trim()
    if (!trimmedName) {
      setActionError('Укажите имя нового клиента')
      return null
    }

    return {
      new_client: {
        name: trimmedName,
        phone: newPhone.trim() ? newPhone.trim() : null,
        notes: newClientNotes.trim() ? newClientNotes.trim() : null,
      },
      master_note: cleanMasterNote,
      force,
      confirm_relink: false,
    }
  }

  const handleApprove = async (options?: { force?: boolean; confirmRelink?: boolean }) => {
    const force = options?.force ?? false
    const confirmRelink = options?.confirmRelink ?? false

    const payload =
      (force || confirmRelink) && pendingApprovePayload
        ? {
            ...pendingApprovePayload,
            force: pendingApprovePayload.force || force,
            confirm_relink: pendingApprovePayload.confirm_relink || confirmRelink,
          }
        : buildApprovePayload(force)

    if (!payload) return
    setActionError(null)

    try {
      await approveMutation.mutateAsync({ id: request.id, payload })
      setConflictDetail(null)
      setRelinkWarning(null)
      setPendingApprovePayload(null)
      showToast('Заявка подтверждена', 'success')
    } catch (err) {
      if (err instanceof NeedsConfirmationError) {
        setConflictDetail(err.detail)
        setRelinkWarning(null)
        setPendingApprovePayload(payload)
      } else if (
        err instanceof ApiError &&
        err.status === 409 &&
        err.rawDetail &&
        typeof err.rawDetail === 'object' &&
        'code' in err.rawDetail &&
        (err.rawDetail as { code?: unknown }).code === 'relink_confirmation_required'
      ) {
        setRelinkWarning(err.detail)
        setConflictDetail(null)
        setPendingApprovePayload(payload)
      } else {
        const message =
          err instanceof Error && err.message ? err.message : 'Не удалось подтвердить заявку'
        setActionError(message)
      }
    }
  }

  const handleConfirmReject = async () => {
    setActionError(null)
    try {
      await rejectMutation.mutateAsync({
        id: request.id,
        payload: {
          reason: rejectReason.trim() ? rejectReason.trim() : null,
        },
      })
      showToast('Заявка отклонена', 'info')
    } catch (err) {
      const message = err instanceof Error && err.message ? err.message : 'Не удалось отклонить заявку'
      setActionError(message)
    }
  }

  const isBusy = approveMutation.isPending || rejectMutation.isPending
  const isPhoneSingleMatch = mode === 'matched' && matchType === 'phone_single'
  const needsPhoneConfirmation = isPhoneSingleMatch && !phoneMatchConfirmed

  return (
    <Card className="p-4 flex flex-col gap-3 border-primary/30">
      <div className="flex items-start justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary-ink bg-primary-soft px-2.5 py-1 rounded-btn">
          <CalendarClock className="w-4 h-4 shrink-0" />
          <span>Новая заявка</span>
        </div>
        <span className="text-sm text-muted shrink-0">
          {formatDate(request.local_date, 'd MMM')}
        </span>
      </div>

      <div>
        <div className="text-base font-semibold text-text">
          {formatDate(request.local_date, 'd MMMM')}, {formatTime(request.local_start_time)} –{' '}
          {formatTime(request.local_end_time)}
        </div>
        <div className="text-sm text-muted mt-0.5">
          {servicesLabel} · {formatDuration(totalDuration)} ·{' '}
          <span className="font-semibold text-text">{formatMoney(request.list_price)}</span>
        </div>
      </div>

      {/* Данные отправителя из Telegram */}
      <div className="p-3 rounded-btn bg-bg border border-border flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-text truncate">{request.client_name}</div>
          <div className="text-sm text-muted">{formatPhone(request.client_phone)}</div>
          {tgLabel ? <div className="text-sm text-muted">{tgLabel}</div> : null}
        </div>
        {tgHref ? (
          <a
            href={tgHref}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Написать ${request.client_name} в Telegram`}
            className="min-h-[44px] min-w-[44px] px-3 rounded-btn border border-accent/50 bg-accent/15 text-text text-sm font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-accent/25 transition-colors shrink-0"
          >
            <Send className="w-4 h-4 shrink-0" />
            <span>Telegram</span>
          </a>
        ) : null}
      </div>

      {request.note ? (
        <div className="text-sm text-muted bg-bg border border-border rounded-btn px-3 py-2">
          <span className="font-semibold text-text">Комментарий клиента: </span>
          {request.note}
        </div>
      ) : null}

      {/* Привязка клиента */}
      {mode === 'matched' && selectedClient ? (
        matchType === 'linked' ? (
          <div className="p-3 rounded-btn bg-success-soft/60 border border-success/30 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-sm font-semibold text-success-ink inline-flex items-center gap-1.5">
                <UserCheck className="w-4 h-4 shrink-0" />
                <span>Привязан</span>
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMode('link')
                    setActionError(null)
                  }}
                  className="text-sm font-semibold text-primary-ink underline cursor-pointer min-h-[44px] px-1"
                >
                  Сменить
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('create')
                    setActionError(null)
                  }}
                  className="text-sm font-semibold text-muted underline cursor-pointer min-h-[44px] px-1"
                >
                  Новый
                </button>
              </div>
            </div>
            <div className="text-sm font-semibold text-text">{selectedClient.name}</div>
            {selectedClient.phone ? (
              <div className="text-sm text-muted">{formatPhone(selectedClient.phone)}</div>
            ) : null}
          </div>
        ) : (
          <div className="p-3 rounded-btn bg-accent/15 border border-accent/50 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-sm font-semibold text-text inline-flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-accent shrink-0" />
                <span>Совпадение по телефону</span>
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMode('link')
                    setPhoneMatchConfirmed(false)
                    setActionError(null)
                  }}
                  className="text-sm font-semibold text-primary-ink underline cursor-pointer min-h-[44px] px-1"
                >
                  Сменить
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('create')
                    setPhoneMatchConfirmed(false)
                    setActionError(null)
                  }}
                  className="text-sm font-semibold text-muted underline cursor-pointer min-h-[44px] px-1"
                >
                  Новый
                </button>
              </div>
            </div>
            <p className="text-sm text-muted leading-snug">
              Телефон введён вручную — убедитесь, что это именно этот клиент
            </p>
            <div className="text-sm font-semibold text-text">{selectedClient.name}</div>
            {selectedClient.phone ? (
              <div className="text-sm text-muted">{formatPhone(selectedClient.phone)}</div>
            ) : null}
            <label className="flex items-center gap-2.5 pt-1 min-h-[44px] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={phoneMatchConfirmed}
                onChange={(e) => setPhoneMatchConfirmed(e.target.checked)}
                className="w-5 h-5 accent-primary rounded shrink-0 cursor-pointer"
              />
              <span className="text-sm font-medium text-text">
                Подтверждаю, что это нужный клиент
              </span>
            </label>
          </div>
        )
      ) : (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 p-1 rounded-btn bg-border/50 border border-border">
            <button
              type="button"
              onClick={() => {
                setMode('link')
                setActionError(null)
              }}
              className={`min-h-[44px] px-2 rounded-[10px] text-sm font-semibold transition-colors cursor-pointer ${
                mode === 'link' ? 'bg-surface text-text shadow-soft' : 'text-muted'
              }`}
            >
              Привязать
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('create')
                setActionError(null)
              }}
              className={`min-h-[44px] px-2 rounded-[10px] text-sm font-semibold transition-colors cursor-pointer ${
                mode === 'create' ? 'bg-surface text-text shadow-soft' : 'text-muted'
              }`}
            >
              Создать нового
            </button>
          </div>

          {mode === 'link' ? (
            <div className="flex flex-col gap-2">
              <div className="relative">
                <Input
                  placeholder="Поиск клиента по имени или телефону"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  className="pr-10 h-11 min-h-[44px] text-sm"
                />
                <Search className="w-4 h-4 text-muted absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>

              {linkCandidates.length === 0 ? (
                <p className="text-sm text-muted text-center py-2">
                  {shouldSearchRemote
                    ? clientsQuery.isFetching
                      ? 'Поиск...'
                      : 'Совпадений не найдено'
                    : 'Введите имя или телефон для поиска по базе'}
                </p>
              ) : (
                <div className="flex flex-col gap-1.5 max-h-40 overflow-y-auto">
                  {linkCandidates.map((client) => {
                    const isPicked = selectedClient?.id === client.id
                    return (
                      <button
                        key={client.id}
                        type="button"
                        onClick={() => {
                          setSelectedClient(client)
                          setActionError(null)
                        }}
                        className={`min-h-[44px] px-3 py-2 rounded-btn border text-left flex items-center justify-between gap-2 cursor-pointer ${
                          isPicked
                            ? 'bg-primary-soft border-primary text-text'
                            : 'bg-surface border-border text-text'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-semibold truncate">{client.name}</div>
                          {client.phone ? (
                            <div className="text-sm text-muted">{formatPhone(client.phone)}</div>
                          ) : null}
                        </div>
                        {isPicked ? <Check className="w-4 h-4 text-primary shrink-0" /> : null}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              <div className="inline-flex items-center gap-1.5 text-sm font-semibold text-text">
                <UserPlus className="w-4 h-4 shrink-0 text-accent" />
                <span>Новый клиент</span>
              </div>
              <Input
                label="Имя"
                value={newName}
                onChange={(e) => {
                  setNewName(e.target.value)
                  if (actionError) setActionError(null)
                }}
                className="h-11 min-h-[44px] text-sm"
              />
              <Input
                label="Телефон"
                type="tel"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                className="h-11 min-h-[44px] text-sm"
              />
              <div className="flex flex-col gap-1">
                <label
                  htmlFor={`req-${request.id}-client-note`}
                  className="text-sm font-medium text-text"
                >
                  Заметка клиента
                </label>
                <textarea
                  id={`req-${request.id}-client-note`}
                  rows={2}
                  maxLength={2000}
                  value={newClientNotes}
                  onChange={(e) => setNewClientNotes(e.target.value)}
                  className="w-full p-2.5 rounded-btn bg-surface border border-border text-sm text-text placeholder:text-muted resize-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Личная заметка к записи */}
      <div className="flex flex-col gap-1">
        <label
          htmlFor={`req-${request.id}-master-note`}
          className="text-sm font-medium text-text"
        >
          Личная заметка к записи{' '}
          <span className="text-muted font-normal">(Только для вас)</span>
        </label>
        <textarea
          id={`req-${request.id}-master-note`}
          rows={2}
          maxLength={2000}
          placeholder="Внутренние пометки к визиту..."
          value={masterNote}
          onChange={(e) => setMasterNote(e.target.value)}
          className="w-full p-2.5 rounded-btn bg-surface border border-border text-sm text-text placeholder:text-muted resize-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        />
      </div>

      {/* Предупреждение о пересечении / конфликте (409 needs_confirmation) */}
      {conflictDetail ? (
        <div
          role="alert"
          className="p-3 rounded-btn bg-accent/15 border border-accent/50 flex flex-col gap-2.5"
        >
          <div className="flex items-start gap-2 text-sm text-text">
            <AlertTriangle className="w-4 h-4 text-accent shrink-0 mt-0.5" />
            <div className="flex flex-col gap-1">
              <span className="font-semibold">Обнаружено пересечение или выход за окна</span>
              {conflictDetail.warnings.map((warning) => (
                <span key={warning} className="text-sm text-muted">
                  {warning}
                </span>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="primary"
              loading={approveMutation.isPending}
              onClick={() => handleApprove({ force: true })}
              className="min-h-[44px] h-11 px-3 text-sm"
            >
              Всё равно подтвердить
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={approveMutation.isPending}
              onClick={() => {
                setConflictDetail(null)
                setPendingApprovePayload(null)
              }}
              className="min-h-[44px] h-11 px-3 text-sm"
            >
              Отмена
            </Button>
          </div>
        </div>
      ) : null}

      {/* Предупреждение о перепривязке Telegram-аккаунта (409 relink_confirmation_required) */}
      {relinkWarning ? (
        <div
          role="alert"
          className="p-3 rounded-btn bg-accent/15 border border-accent/50 flex flex-col gap-2.5"
        >
          <div className="flex items-start gap-2 text-sm text-text">
            <AlertTriangle className="w-4 h-4 text-accent shrink-0 mt-0.5" />
            <span>{relinkWarning}</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="primary"
              loading={approveMutation.isPending}
              onClick={() => handleApprove({ confirmRelink: true })}
              className="min-h-[44px] h-11 px-3 text-sm"
            >
              Перепривязать
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={approveMutation.isPending}
              onClick={() => {
                setRelinkWarning(null)
                setPendingApprovePayload(null)
              }}
              className="min-h-[44px] h-11 px-3 text-sm"
            >
              Отмена
            </Button>
          </div>
        </div>
      ) : null}

      {/* Форма отклонения с причиной */}
      {isRejectOpen ? (
        <div className="p-3 rounded-btn bg-danger/10 border border-danger/25 flex flex-col gap-2.5">
          <label
            htmlFor={`req-${request.id}-reject-reason`}
            className="text-sm font-medium text-text"
          >
            Причина отказа{' '}
            <span className="font-semibold text-danger">Увидит клиент</span>
          </label>
          <textarea
            id={`req-${request.id}-reject-reason`}
            rows={2}
            maxLength={1000}
            placeholder="Необязательно — например, мастер не работает в это время"
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            className="w-full p-2.5 rounded-btn bg-surface border border-border text-sm text-text placeholder:text-muted resize-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger"
          />
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="danger"
              loading={rejectMutation.isPending}
              onClick={handleConfirmReject}
              className="min-h-[44px] h-11 px-3 text-sm"
            >
              Подтвердить отказ
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={rejectMutation.isPending}
              onClick={() => setIsRejectOpen(false)}
              className="min-h-[44px] h-11 px-3 text-sm"
            >
              Отмена
            </Button>
          </div>
        </div>
      ) : null}

      {actionError ? (
        <p role="alert" className="text-sm text-danger font-medium">
          {actionError}
        </p>
      ) : null}

      {!conflictDetail && !relinkWarning && !isRejectOpen ? (
        <div className="grid grid-cols-2 gap-2 pt-1">
          <Button
            type="button"
            variant="primary"
            disabled={isBusy || needsPhoneConfirmation || (mode === 'link' && !selectedClient)}
            loading={approveMutation.isPending}
            onClick={() => handleApprove()}
            className="min-h-[44px] h-11 px-3 text-sm"
          >
            Подтвердить
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={isBusy}
            onClick={() => {
              setIsRejectOpen(true)
              setActionError(null)
            }}
            className="min-h-[44px] h-11 px-3 text-sm"
          >
            Отклонить
          </Button>
        </div>
      ) : null}
    </Card>
  )
}
