import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { HomePage } from '../HomePage'
import { ToastProvider } from '../../components/ui'
import type { AppointmentResponse, WorkWindowResponse } from '../../api'
import type { components } from '../../api/schema'

type SettingResponse = components['schemas']['SettingResponse']

const TEST_DATE = '2026-12-20'

const mockSettings: SettingResponse = {
  id: 1,
  business_name: 'Студия',
  timezone: 'Asia/Yekaterinburg',
  slot_step_minutes: 15,
  master_telegram: null,
  master_whatsapp: null,
  master_max: null,
}

function makeAppointment(overrides?: Partial<AppointmentResponse>): AppointmentResponse {
  return {
    id: 1,
    client: {
      id: 1,
      name: 'Анна',
      phone: '79991112233',
      telegram_user_id: null,
      telegram_username: null,
    },
    starts_at: '2026-12-20T10:00:00Z',
    ends_at: '2026-12-20T11:30:00Z',
    local_date: TEST_DATE,
    local_start_time: '15:00:00',
    local_end_time: '16:30:00',
    status: 'scheduled',
    source: 'manual',
    note: null,
    list_price: 2000,
    final_price: 2000,
    price_overridden: false,
    services: [
      {
        service_id: 1,
        name_snapshot: 'Маникюр',
        price_snapshot: 2000,
        duration_snapshot: 90,
        position: 0,
      },
    ],
    warnings: [],
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...overrides,
  }
}

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/json' },
    json: async () => body,
    text: async () => JSON.stringify(body),
  }
}

function renderHome(
  initialWindows: WorkWindowResponse[],
  appointments: AppointmentResponse[],
) {
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    const method = (init?.method ?? 'GET').toUpperCase()
    if (url === '/api/settings') {
      return Promise.resolve(jsonResponse(mockSettings))
    }
    if (url.startsWith('/api/calendar')) {
      return Promise.resolve(
        jsonResponse([
          {
            date: TEST_DATE,
            has_work_window: initialWindows.length > 0,
            appointments_count: appointments.length,
            completed_income: 0,
          },
        ]),
      )
    }
    if (url.startsWith('/api/days/')) {
      return Promise.resolve(
        jsonResponse({
          work_windows: initialWindows,
          appointments,
          visits_income: 0,
          expected_income: 0,
          other_income: 0,
          total_income: 0,
        }),
      )
    }
    if (url === '/api/appointments/next') {
      return Promise.resolve(jsonResponse(null))
    }
    if (url === `/api/work-windows/day/${TEST_DATE}` && method === 'PUT') {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as {
        windows: Array<{ start_time: string; end_time: string }>
      }
      return Promise.resolve(
        jsonResponse(
          parsed.windows.map((w, idx) => ({
            id: 100 + idx,
            date: TEST_DATE,
            start_time: w.start_time,
            end_time: w.end_time,
          })),
        ),
      )
    }
    return Promise.resolve(jsonResponse({ detail: `Unexpected ${method} ${url}` }, 500))
  })
  globalThis.fetch = fetchMock as unknown as typeof fetch

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })

  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/?date=${TEST_DATE}`]}>
        <ToastProvider>
          <HomePage />
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )

  return { fetchMock }
}

describe('HomePage work windows editing', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('confirms shifted windows, warns about affected scheduled appointments, and sends a single PUT', async () => {
    const { fetchMock } = renderHome(
      [
        { id: 1, date: TEST_DATE, start_time: '10:30:00', end_time: '13:30:00' },
        { id: 2, date: TEST_DATE, start_time: '14:30:00', end_time: '19:00:00' },
      ],
      [
        makeAppointment({ id: 1, client: { id: 1, name: 'Анна', phone: null, telegram_user_id: null, telegram_username: null } }),
        makeAppointment({
          id: 2,
          status: 'completed',
          client: { id: 2, name: 'Мария', phone: null, telegram_user_id: null, telegram_username: null },
        }),
      ],
    )

    const editBtn = await screen.findByRole('button', { name: 'Изменить рабочее время' })
    fireEvent.click(editBtn)

    const timeInputs = Array.from(document.querySelectorAll('input[type="time"]')) as HTMLInputElement[]
    expect(timeInputs).toHaveLength(4)

    fireEvent.change(timeInputs[1], { target: { value: '15:30' } })
    fireEvent.change(timeInputs[2], { target: { value: '16:30' } })

    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))

    expect(await screen.findByText('Вы действительно хотите изменить рабочее время?')).toBeTruthy()
    expect(screen.getByText('10:30–13:30, 14:30–19:00')).toBeTruthy()
    expect(screen.getByText('10:30–15:30, 16:30–19:00')).toBeTruthy()
    const warningTitle = screen.getByText(
      'Эти запланированные записи окажутся вне нового рабочего времени, но останутся в календаре:',
    )
    const warningBox = warningTitle.parentElement!
    expect(within(warningBox).getByText(/Анна/)).toBeTruthy()
    expect(within(warningBox).queryByText(/Мария/)).toBeNull()

    const putCallsBefore = fetchMock.mock.calls.filter(
      ([url, init]) => url === `/api/work-windows/day/${TEST_DATE}` && init?.method === 'PUT',
    )
    expect(putCallsBefore).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'Да, изменить' }))

    await waitFor(() => {
      const putCalls = fetchMock.mock.calls.filter(
        ([url, init]) => url === `/api/work-windows/day/${TEST_DATE}` && init?.method === 'PUT',
      )
      expect(putCalls).toHaveLength(1)
      expect(JSON.parse(String(putCalls[0][1]?.body))).toEqual({
        windows: [
          { start_time: '10:30:00', end_time: '15:30:00' },
          { start_time: '16:30:00', end_time: '19:00:00' },
        ],
      })
    })
  })

  it('keeps edited values when canceling confirmation', async () => {
    const { fetchMock } = renderHome(
      [{ id: 1, date: TEST_DATE, start_time: '10:00:00', end_time: '18:00:00' }],
      [],
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Изменить рабочее время' }))
    const timeInputs = Array.from(document.querySelectorAll('input[type="time"]')) as HTMLInputElement[]
    fireEvent.change(timeInputs[1], { target: { value: '19:00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))

    expect(await screen.findByText('Вы действительно хотите изменить рабочее время?')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Отмена' }))

    const inputsAfter = Array.from(document.querySelectorAll('input[type="time"]')) as HTMLInputElement[]
    expect(inputsAfter[1].value).toBe('19:00')
    expect(
      fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT'),
    ).toHaveLength(0)
  })

  it('rejects real overlap inside new windows without confirmation or PUT', async () => {
    const { fetchMock } = renderHome(
      [
        { id: 1, date: TEST_DATE, start_time: '10:30:00', end_time: '13:30:00' },
        { id: 2, date: TEST_DATE, start_time: '14:30:00', end_time: '19:00:00' },
      ],
      [],
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Изменить рабочее время' }))
    const timeInputs = Array.from(document.querySelectorAll('input[type="time"]')) as HTMLInputElement[]
    fireEvent.change(timeInputs[1], { target: { value: '15:30' } })

    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))

    expect(await screen.findByText('Рабочие окна одного дня не должны пересекаться')).toBeTruthy()
    expect(screen.queryByText('Вы действительно хотите изменить рабочее время?')).toBeNull()
    expect(
      fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT'),
    ).toHaveLength(0)
  })

  it('saves immediately without confirmation when adding windows to an empty day', async () => {
    const { fetchMock } = renderHome([], [])

    fireEvent.click(await screen.findByRole('button', { name: 'Изменить рабочее время' }))
    fireEvent.click(screen.getByRole('button', { name: '+ Добавить окно' }))
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))

    await waitFor(() => {
      const putCalls = fetchMock.mock.calls.filter(
        ([url, init]) => url === `/api/work-windows/day/${TEST_DATE}` && init?.method === 'PUT',
      )
      expect(putCalls).toHaveLength(1)
    })
    expect(screen.queryByText('Вы действительно хотите изменить рабочее время?')).toBeNull()
  })

  it('closes sheet without confirmation or PUT when nothing changed', async () => {
    const { fetchMock } = renderHome(
      [{ id: 1, date: TEST_DATE, start_time: '10:00:00', end_time: '18:00:00' }],
      [],
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Изменить рабочее время' }))
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))

    await waitFor(() => {
      expect(screen.queryByText('Вы действительно хотите изменить рабочее время?')).toBeNull()
      expect(document.querySelectorAll('input[type="time"]')).toHaveLength(0)
    })
    expect(
      fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT'),
    ).toHaveLength(0)
  })
})
