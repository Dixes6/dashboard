import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ToastProvider } from '../../ui'
import { NotificationsSheet } from '../NotificationsSheet'
import { getClientTelegramHref } from '../../../lib/telegramLinks'
import type {
  MasterBookingRequestResponse,
  NotificationsListResponse,
} from '../../../api/masterNotifications'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function renderSheet() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <NotificationsSheet isOpen={true} onClose={vi.fn()} />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

function makeRequest(overrides: Partial<MasterBookingRequestResponse>): MasterBookingRequestResponse {
  return {
    id: 1,
    status: 'pending',
    starts_at: '2026-12-28T09:00:00Z',
    ends_at: '2026-12-28T10:30:00Z',
    local_date: '2026-12-28',
    local_start_time: '12:00:00',
    local_end_time: '13:30:00',
    client_name: 'Анна Тестова',
    client_phone: '+79991112233',
    note: 'Покрытие нюд',
    rejection_reason: null,
    list_price: 2200,
    appointment_id: null,
    reviewed_at: null,
    created_at: '2026-12-24T10:00:00Z',
    updated_at: '2026-12-24T10:00:00Z',
    telegram_account: {
      id: 10,
      telegram_user_id: 123456789,
      telegram_username: 'anna_test',
      first_name: 'Анна',
      name: 'Анна Тестова',
      phone: '+79991112233',
      client_id: 7,
    },
    services: [
      {
        service_id: 1,
        name_snapshot: 'Комплекс маникюр',
        price_snapshot: 2200,
        duration_snapshot: 90,
        position: 0,
      },
    ],
    client_match: {
      match_type: 'phone_single',
      suggested_client: {
        id: 7,
        name: 'Анна Тестова',
        phone: '+79991112233',
        notes: null,
      },
      candidate_clients: [],
    },
    ...overrides,
  }
}

describe('getClientTelegramHref', () => {
  it('prefers username link without leading @', () => {
    expect(getClientTelegramHref(123456, '@test_user')).toBe('https://t.me/test_user')
    expect(getClientTelegramHref(123456, 'test_user')).toBe('https://t.me/test_user')
  })

  it('falls back to tg://user?id= when username is absent', () => {
    expect(getClientTelegramHref(987654321, null)).toBe('tg://user?id=987654321')
    expect(getClientTelegramHref(987654321, '   ')).toBe('tg://user?id=987654321')
  })

  it('returns null when neither username nor id is available', () => {
    expect(getClientTelegramHref(null, null)).toBeNull()
    expect(getClientTelegramHref(undefined, '')).toBeNull()
  })
})

describe('NotificationsSheet', () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockReset()
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('renders matched pending request, approves it, and handles events tab cancellation notification', async () => {
    const matchedRequest = makeRequest({ id: 5 })
    const notificationsList: NotificationsListResponse = {
      items: [
        {
          id: 50,
          type: 'appointment_cancelled_by_client',
          title: 'Отмена записи: Ольга',
          body: '28.12.2026 в 15:00 · Маникюр',
          booking_request_id: null,
          appointment_id: 99,
          is_read: false,
          created_at: '2026-12-24T12:00:00Z',
        },
      ],
      unread_count: 1,
      pending_requests_count: 1,
    }

    let approvedBody: unknown = null

    fetchMock.mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.startsWith('/api/booking-requests?status=pending')) {
        return Promise.resolve(jsonResponse(approvedBody ? [] : [matchedRequest]))
      }
      if (url.startsWith('/api/notifications?')) {
        return Promise.resolve(jsonResponse(notificationsList))
      }
      if (url === '/api/booking-requests/5/approve' && init?.method === 'POST') {
        approvedBody = init.body ? JSON.parse(String(init.body)) : null
        return Promise.resolve(jsonResponse({ appointment: {}, booking_request: matchedRequest }))
      }
      return Promise.resolve(jsonResponse({ detail: 'Not found' }, 404))
    })

    renderSheet()

    expect(await screen.findByText('Совпадение по телефону')).toBeTruthy()
    expect(
      screen.getByText('Телефон введён вручную — убедитесь, что это именно этот клиент'),
    ).toBeTruthy()
    expect(screen.getByText('Покрытие нюд')).toBeTruthy()

    const approveButton = screen.getByRole('button', { name: 'Подтвердить' }) as HTMLButtonElement
    expect(approveButton.disabled).toBe(true)

    fireEvent.click(screen.getByLabelText('Подтверждаю, что это нужный клиент'))
    expect(approveButton.disabled).toBe(false)

    const masterNoteInput = screen.getByLabelText(/Личная заметка к записи/)
    fireEvent.change(masterNoteInput, { target: { value: 'Уточнить цвет базы' } })
    fireEvent.click(approveButton)

    await waitFor(() => {
      expect(approvedBody).toEqual({
        client_id: 7,
        master_note: 'Уточнить цвет базы',
        force: false,
        confirm_relink: false,
      })
    })

    // Переключаемся на вкладку «События»
    fireEvent.click(screen.getByRole('tab', { name: /События/ }))
    expect(await screen.findByText('Отмена записи: Ольга')).toBeTruthy()
    expect(screen.getByText('28.12.2026 в 15:00 · Маникюр')).toBeTruthy()
  })

  it('supports switching link/create for unmatched request and rejecting with visible reason label', async () => {
    const newClientRequest = makeRequest({
      id: 8,
      client_name: 'Мария Новая',
      client_phone: '+79994445566',
      telegram_account: {
        id: 20,
        telegram_user_id: 555666777,
        telegram_username: null,
        first_name: 'Мария',
        name: 'Мария Новая',
        phone: '+79994445566',
        client_id: null,
      },
      client_match: {
        match_type: 'none',
        suggested_client: null,
        candidate_clients: [],
      },
    })

    const notificationsList: NotificationsListResponse = {
      items: [],
      unread_count: 0,
      pending_requests_count: 1,
    }

    let rejectBody: unknown = null

    fetchMock.mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.startsWith('/api/booking-requests?status=pending')) {
        return Promise.resolve(jsonResponse(rejectBody ? [] : [newClientRequest]))
      }
      if (url.startsWith('/api/notifications?')) {
        return Promise.resolve(jsonResponse(notificationsList))
      }
      if (url === '/api/booking-requests/8/reject' && init?.method === 'POST') {
        rejectBody = init.body ? JSON.parse(String(init.body)) : null
        return Promise.resolve(jsonResponse({ ...newClientRequest, status: 'rejected' }))
      }
      return Promise.resolve(jsonResponse({ detail: 'Not found' }, 404))
    })

    renderSheet()

    expect(await screen.findByRole('button', { name: 'Создать нового' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Привязать' })).toBeTruthy()

    // Переключение между «Привязать» и «Создать нового»
    fireEvent.click(screen.getByRole('button', { name: 'Привязать' }))
    expect(screen.getByPlaceholderText('Поиск клиента по имени или телефону')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Создать нового' }))
    expect(screen.getByLabelText('Имя')).toBeTruthy()

    // Отклонение с причиной («Увидит клиент»)
    fireEvent.click(screen.getByRole('button', { name: 'Отклонить' }))
    expect(await screen.findByText('Увидит клиент')).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/Причина отказа/), {
      target: { value: 'Нет свободного окна' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Подтвердить отказ' }))

    await waitFor(() => {
      expect(rejectBody).toEqual({ reason: 'Нет свободного окна' })
    })
  })
})
