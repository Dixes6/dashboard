import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ToastProvider } from '../../components/ui'
import { ClientMiniAppPage } from '../ClientMiniAppPage'
import type {
  ClientBookingItemResponse,
  ClientBookingsResponse,
  ClientConfigResponse,
  ClientProfileResponse,
  ClientServiceResponse,
  ClientSlotsResponse,
} from '../../api/clientPortal'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function createFutureDateKey(daysAhead: number): string {
  const date = new Date()
  date.setDate(date.getDate() + daysAhead)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function renderMiniApp() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
      mutations: {
        retry: false,
      },
    },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <ClientMiniAppPage />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

function installTelegramMock(initData: string) {
  const mock = {
    initData,
    ready: vi.fn(),
    expand: vi.fn(),
    openTelegramLink: vi.fn(),
    openLink: vi.fn(),
  }
  window.Telegram = { WebApp: mock }
  return mock
}

describe('ClientMiniAppPage', () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockReset()
    delete window.Telegram
    window.location.hash = ''
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    delete window.Telegram
    window.location.hash = ''
  })

  it('shows login screen with single button, no invented salon name, and hint when initData is missing', async () => {
    const config: ClientConfigResponse = {
      business_name: null,
      master_telegram: null,
      master_whatsapp: null,
    }

    fetchMock.mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/client/config') return Promise.resolve(jsonResponse(config))
      if (url === '/api/client/me') {
        return Promise.resolve(jsonResponse({ detail: 'Требуется авторизация' }, 401))
      }
      return Promise.resolve(jsonResponse({ detail: 'Not found' }, 404))
    })

    renderMiniApp()

    const heading = await screen.findByRole('heading', { name: 'Запись на маникюр' })
    expect(heading).toBeTruthy()
    expect(screen.queryByText(/Лини[яи] Нежности/i)).toBeNull()
    expect(await screen.findByText('Откройте запись через Telegram-бота')).toBeTruthy()

    const buttons = screen.getAllByRole('button')
    expect(buttons).toHaveLength(1)
    expect(buttons[0].textContent).toContain('Войти с аккаунтом Telegram')
    expect((buttons[0] as HTMLButtonElement).disabled).toBe(true)

    // Убеждаемся, что мастерский /api/auth/me не вызывался
    const calledUrls = fetchMock.mock.calls.map(([input]) =>
      typeof input === 'string' ? input : input.toString(),
    )
    expect(calledUrls).not.toContain('/api/auth/me')
  })

  it('renders onboarding form when needs_profile is true and submits profile update', async () => {
    const tg = installTelegramMock('query_id=test&user=123&hash=abc')
    const config: ClientConfigResponse = {
      business_name: 'Тестовая студия',
      master_telegram: null,
      master_whatsapp: null,
    }
    const incompleteProfile: ClientProfileResponse = {
      id: 1,
      telegram_user_id: 123456,
      telegram_username: 'anna',
      first_name: 'Анна',
      name: null,
      phone: null,
      needs_profile: true,
    }
    const completedProfile: ClientProfileResponse = {
      ...incompleteProfile,
      name: 'Анна',
      phone: '+79991234567',
      needs_profile: false,
    }
    const bookings: ClientBookingsResponse = { upcoming: [], past: [] }

    let patchBody: unknown = null
    fetchMock.mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/client/config') return Promise.resolve(jsonResponse(config))
      if (url === '/api/client/me' && (!init?.method || init.method === 'GET')) {
        return Promise.resolve(jsonResponse(incompleteProfile))
      }
      if (url === '/api/client/me' && init?.method === 'PATCH') {
        patchBody = init.body ? JSON.parse(String(init.body)) : null
        return Promise.resolve(jsonResponse(completedProfile))
      }
      if (url === '/api/client/bookings') return Promise.resolve(jsonResponse(bookings))
      return Promise.resolve(jsonResponse({ detail: 'Not found' }, 404))
    })

    renderMiniApp()

    const nameInput = (await screen.findByLabelText('Имя')) as HTMLInputElement
    expect(nameInput.value).toBe('Анна')
    expect(tg.ready).toHaveBeenCalled()
    expect(tg.expand).toHaveBeenCalled()

    const phoneInput = screen.getByLabelText('Телефон') as HTMLInputElement
    fireEvent.change(phoneInput, { target: { value: '+79991234567' } })
    fireEvent.click(screen.getByRole('button', { name: 'Продолжить' }))

    await waitFor(() => {
      expect(patchBody).toEqual({ name: 'Анна', phone: '+79991234567' })
    })

    expect(await screen.findByRole('heading', { name: 'Здравствуйте, Анна' })).toBeTruthy()
  })

  it('displays cabinet bookings, contact links, and cancels booking with confirmation', async () => {
    installTelegramMock('query_id=test&user=123&hash=abc')
    const futureDate = createFutureDateKey(3)
    const config: ClientConfigResponse = {
      business_name: 'Студия теста',
      master_telegram: '@test_master',
      master_whatsapp: null,
      master_max: 'https://max.ru/test_master',
    }
    const profile: ClientProfileResponse = {
      id: 2,
      telegram_user_id: 222,
      telegram_username: 'elena',
      first_name: 'Елена',
      name: 'Елена',
      phone: '+79990001122',
      needs_profile: false,
    }
    const pendingItem: ClientBookingItemResponse = {
      kind: 'request',
      id: 42,
      starts_at: `${futureDate}T09:00:00Z`,
      ends_at: `${futureDate}T10:30:00Z`,
      local_date: futureDate,
      local_start_time: '12:00:00',
      local_end_time: '13:30:00',
      status: 'pending',
      total_duration_minutes: 90,
      final_price: 2200,
      services: [
        {
          service_id: 1,
          name_snapshot: 'Комплекс маникюр',
          price_snapshot: 2200,
          duration_snapshot: 90,
          position: 0,
        },
      ],
      client_note: 'Нюдовый оттенок',
      rejection_reason: null,
      can_cancel: true,
      created_at: `${futureDate}T07:00:00Z`,
    }

    let cancelled = false
    let cancelCalled = false

    fetchMock.mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/client/config') return Promise.resolve(jsonResponse(config))
      if (url === '/api/client/me') return Promise.resolve(jsonResponse(profile))
      if (url === '/api/client/bookings') {
        const body: ClientBookingsResponse = cancelled
          ? { upcoming: [], past: [{ ...pendingItem, status: 'cancelled', can_cancel: false }] }
          : { upcoming: [pendingItem], past: [] }
        return Promise.resolve(jsonResponse(body))
      }
      if (url === '/api/client/booking-requests/42/cancel' && init?.method === 'POST') {
        cancelCalled = true
        cancelled = true
        return Promise.resolve(
          jsonResponse({ ...pendingItem, status: 'cancelled', can_cancel: false }),
        )
      }
      return Promise.resolve(jsonResponse({ detail: 'Not found' }, 404))
    })

    renderMiniApp()

    expect(await screen.findByRole('heading', { name: 'Здравствуйте, Елена' })).toBeTruthy()
    expect(await screen.findAllByText('Комплекс маникюр')).toHaveLength(2)
    expect(screen.getByText('Нюдовый оттенок')).toBeTruthy()

    // Рендерятся только заданные ссылки Telegram и MAX (WhatsApp отсутствует)
    expect(screen.getByRole('button', { name: 'Telegram' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'MAX' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'WhatsApp' })).toBeNull()

    // Отмена ближайшей записи с подтверждением
    const cancelButtons = screen.getAllByRole('button', { name: 'Отменить' })
    fireEvent.click(cancelButtons[0])
    fireEvent.click(screen.getByRole('button', { name: 'Да' }))

    await waitFor(() => {
      expect(cancelCalled).toBe(true)
    })

    expect(await screen.findByText('Нет активных записей')).toBeTruthy()
  })

  it('completes 3-step booking flow: select service, pick slot, submit request', async () => {
    installTelegramMock('query_id=test&user=123&hash=abc')
    const slotDate = createFutureDateKey(2)
    const config: ClientConfigResponse = {
      business_name: null,
      master_telegram: null,
      master_whatsapp: null,
    }
    const profile: ClientProfileResponse = {
      id: 3,
      telegram_user_id: 333,
      telegram_username: 'maria',
      first_name: 'Мария',
      name: 'Мария',
      phone: '+79995556677',
      needs_profile: false,
    }
    const services: ClientServiceResponse[] = [
      { id: 10, name: 'Маникюр с покрытием', price: 2000, duration_minutes: 90, allow_multiple: false },
      { id: 11, name: 'Снятие покрытия', price: 500, duration_minutes: 30, allow_multiple: false },
    ]
    const slotsResponse: ClientSlotsResponse = {
      total_duration_minutes: 90,
      total_price: 2000,
      timezone: 'Europe/Moscow',
      days: [
        {
          date: slotDate,
          slots: [
            {
              starts_at: `${slotDate}T08:00:00Z`,
              ends_at: `${slotDate}T09:30:00Z`,
              local_start_time: '11:00:00',
              local_end_time: '12:30:00',
            },
          ],
        },
      ],
    }

    let createdPayload: unknown = null
    let submitted = false

    fetchMock.mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/client/config') return Promise.resolve(jsonResponse(config))
      if (url === '/api/client/me') return Promise.resolve(jsonResponse(profile))
      if (url === '/api/client/services') return Promise.resolve(jsonResponse(services))
      if (url.startsWith('/api/client/slots?')) return Promise.resolve(jsonResponse(slotsResponse))
      if (url === '/api/client/booking-requests' && init?.method === 'POST') {
        createdPayload = init.body ? JSON.parse(String(init.body)) : null
        submitted = true
        const created: ClientBookingItemResponse = {
          kind: 'request',
          id: 99,
          starts_at: `${slotDate}T08:00:00Z`,
          ends_at: `${slotDate}T09:30:00Z`,
          local_date: slotDate,
          local_start_time: '11:00:00',
          local_end_time: '12:30:00',
          status: 'pending',
          total_duration_minutes: 90,
          final_price: 2000,
          services: [
            {
              service_id: 10,
              name_snapshot: 'Маникюр с покрытием',
              price_snapshot: 2000,
              duration_snapshot: 90,
              position: 0,
            },
          ],
          client_note: 'Френч',
          rejection_reason: null,
          can_cancel: true,
          created_at: `${slotDate}T06:00:00Z`,
        }
        return Promise.resolve(jsonResponse(created, 201))
      }
      if (url === '/api/client/bookings') {
        const body: ClientBookingsResponse = submitted
          ? {
              upcoming: [
                {
                  kind: 'request',
                  id: 99,
                  starts_at: `${slotDate}T08:00:00Z`,
                  ends_at: `${slotDate}T09:30:00Z`,
                  local_date: slotDate,
                  local_start_time: '11:00:00',
                  local_end_time: '12:30:00',
                  status: 'pending',
                  total_duration_minutes: 90,
                  final_price: 2000,
                  services: [
                    {
                      service_id: 10,
                      name_snapshot: 'Маникюр с покрытием',
                      price_snapshot: 2000,
                      duration_snapshot: 90,
                      position: 0,
                    },
                  ],
                  client_note: 'Френч',
                  rejection_reason: null,
                  can_cancel: true,
                  created_at: `${slotDate}T06:00:00Z`,
                },
              ],
              past: [],
            }
          : { upcoming: [], past: [] }
        return Promise.resolve(jsonResponse(body))
      }
      return Promise.resolve(jsonResponse({ detail: 'Not found' }, 404))
    })

    renderMiniApp()

    fireEvent.click(await screen.findByRole('button', { name: 'Записаться на маникюр' }))

    // Шаг 1: выбор услуги
    const serviceButton = await screen.findByText('Маникюр с покрытием')
    fireEvent.click(serviceButton)
    fireEvent.click(screen.getByRole('button', { name: 'Выбрать дату' }))

    // Шаг 2: выбор слота
    const slotButton = await screen.findByRole('button', { name: '11:00' })
    expect(
      screen.getByText('Запись день в день недоступна — выбрать можно только будущие дни.'),
    ).toBeTruthy()
    expect(
      screen.getByText('Если удобнее чуть другое время, укажите его в комментарии на следующем шаге.'),
    ).toBeTruthy()
    fireEvent.click(slotButton)
    expect(await screen.findByText('11:00 – 12:30')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Перейти к подтверждению' }))

    // Шаг 3: комментарий и отправка
    const commentField = (await screen.findByLabelText(/Комментарий мастеру/)) as HTMLTextAreaElement
    expect(commentField.placeholder).toContain('Смогу к 14:30')
    fireEvent.change(commentField, { target: { value: 'Френч' } })
    fireEvent.click(screen.getByRole('button', { name: 'Отправить заявку' }))

    await waitFor(() => {
      expect(createdPayload).toEqual({
        service_ids: [10],
        starts_at: `${slotDate}T08:00:00Z`,
        note: 'Френч',
      })
    })

    // Возврат в личный кабинет и отображение созданной заявки
    expect(await screen.findByRole('heading', { name: 'Здравствуйте, Мария' })).toBeTruthy()
    expect(await screen.findByText('Френч')).toBeTruthy()
  })

  it('supports quantity stepper and quick presets for allow_multiple services', async () => {
    installTelegramMock('query_id=test&user=123&hash=abc')
    const slotDate = createFutureDateKey(2)
    const config: ClientConfigResponse = {
      business_name: null,
      master_telegram: null,
      master_whatsapp: null,
    }
    const profile: ClientProfileResponse = {
      id: 4,
      telegram_user_id: 444,
      telegram_username: 'olga',
      first_name: 'Ольга',
      name: 'Ольга',
      phone: '+79994445566',
      needs_profile: false,
    }
    const services: ClientServiceResponse[] = [
      { id: 20, name: 'Ремонт 1 ногтя', price: 200, duration_minutes: 10, allow_multiple: true },
    ]
    const slotsResponse: ClientSlotsResponse = {
      total_duration_minutes: 50,
      total_price: 1000,
      timezone: 'Europe/Moscow',
      days: [
        {
          date: slotDate,
          slots: [
            {
              starts_at: `${slotDate}T08:00:00Z`,
              ends_at: `${slotDate}T08:50:00Z`,
              local_start_time: '11:00:00',
              local_end_time: '11:50:00',
            },
          ],
        },
      ],
    }

    let createdPayload: unknown = null
    fetchMock.mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/client/config') return Promise.resolve(jsonResponse(config))
      if (url === '/api/client/me') return Promise.resolve(jsonResponse(profile))
      if (url === '/api/client/services') return Promise.resolve(jsonResponse(services))
      if (url.startsWith('/api/client/slots?')) return Promise.resolve(jsonResponse(slotsResponse))
      if (url === '/api/client/bookings') return Promise.resolve(jsonResponse({ upcoming: [], past: [] }))
      if (url === '/api/client/booking-requests' && init?.method === 'POST') {
        createdPayload = init.body ? JSON.parse(String(init.body)) : null
        return Promise.resolve(
          jsonResponse(
            {
              kind: 'request',
              id: 101,
              starts_at: `${slotDate}T08:00:00Z`,
              ends_at: `${slotDate}T08:50:00Z`,
              local_date: slotDate,
              local_start_time: '11:00:00',
              local_end_time: '11:50:00',
              status: 'pending',
              total_duration_minutes: 50,
              final_price: 1000,
              services: Array.from({ length: 5 }, (_, idx) => ({
                service_id: 20,
                name_snapshot: 'Ремонт 1 ногтя',
                price_snapshot: 200,
                duration_snapshot: 10,
                position: idx,
              })),
              client_note: null,
              rejection_reason: null,
              can_cancel: true,
              created_at: `${slotDate}T06:00:00Z`,
            },
            201,
          ),
        )
      }
      return Promise.resolve(jsonResponse({ detail: 'Not found' }, 404))
    })

    renderMiniApp()

    fireEvent.click(await screen.findByRole('button', { name: 'Записаться на маникюр' }))
    fireEvent.click(await screen.findByText('Ремонт 1 ногтя'))
    fireEvent.click(await screen.findByRole('button', { name: 'Выбрать 5 шт. для Ремонт 1 ногтя' }))

    expect(screen.getAllByText('1 000 ₽').length).toBeGreaterThanOrEqual(1)
    fireEvent.click(screen.getByRole('button', { name: 'Выбрать дату' }))
    fireEvent.click(await screen.findByRole('button', { name: '11:00' }))
    fireEvent.click(screen.getByRole('button', { name: 'Перейти к подтверждению' }))

    expect(await screen.findByText('Ремонт 1 ногтя × 5')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Отправить заявку' }))

    await waitFor(() => {
      expect(createdPayload).toEqual({
        service_ids: [20, 20, 20, 20, 20],
        starts_at: `${slotDate}T08:00:00Z`,
        note: null,
      })
    })
  })
})
