import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AppointmentDetailSheet } from '../AppointmentDetailSheet'
import { ToastProvider } from '../../ui'
import type { AppointmentResponse } from '../../../api/home'
import type { ServiceResponse } from '../../../api/services'
import type { components } from '../../../api/schema'

type SettingResponse = components['schemas']['SettingResponse']

const mockSettings: SettingResponse = {
  id: 1,
  business_name: 'Студия',
  timezone: 'Europe/Moscow',
  slot_step_minutes: 15,
  master_telegram: null,
  master_whatsapp: null,
  master_max: null,
}

const mockServices: ServiceResponse[] = [
  {
    id: 1,
    name: 'Маникюр',
    price: 1800,
    duration_minutes: 60,
    sort_order: 0,
    is_active: true,
    allow_multiple: false,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 2,
    name: 'Снятие',
    price: 400,
    duration_minutes: 30,
    sort_order: 1,
    is_active: true,
    allow_multiple: false,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
]

function makeAppointment(overrides?: Partial<AppointmentResponse>): AppointmentResponse {
  return {
    id: 10,
    client: {
      id: 5,
      name: 'Анна',
      phone: '79991112233',
      telegram_user_id: 123456,
      telegram_username: 'anna_tg',
    },
    starts_at: '2030-05-10T07:00:00Z',
    ends_at: '2030-05-10T08:00:00Z',
    local_date: '2030-05-10',
    local_start_time: '10:00:00',
    local_end_time: '11:00:00',
    status: 'scheduled',
    source: 'online',
    note: null,
    list_price: 1800,
    final_price: 1800,
    price_overridden: false,
    services: [
      {
        service_id: 1,
        name_snapshot: 'Маникюр',
        price_snapshot: 1800,
        duration_snapshot: 60,
        position: 0,
      },
    ],
    warnings: [],
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function renderSheet(
  appointment: AppointmentResponse,
  onUpdated = vi.fn(),
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AppointmentDetailSheet
          isOpen
          onClose={vi.fn()}
          appointment={appointment}
          settings={mockSettings}
          onUpdated={onUpdated}
        />
      </ToastProvider>
    </QueryClientProvider>,
  )
  return { onUpdated, unmount: view.unmount }
}

describe('AppointmentDetailSheet', () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    fetchMock.mockReset()
  })

  it('hides edit button next to client and shows separate edit controls for date/time, services, and note', () => {
    fetchMock.mockImplementation((input) => {
      const url = String(input)
      if (url.includes('/api/services')) return Promise.resolve(jsonResponse(mockServices))
      return Promise.resolve(jsonResponse({ work_windows: [], appointments: [] }))
    })

    renderSheet(makeAppointment())

    expect(screen.queryByRole('button', { name: 'Редактировать запись' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Изменить дату и время' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Изменить услуги' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Добавить заметку к этой записи' })).toBeTruthy()
  })

  it('asks for reschedule confirmation with old/new time and sends PATCH on confirm', async () => {
    const patchCalls: { url: string; body: Record<string, unknown> }[] = []
    const appointment = makeAppointment()
    const updatedAppointment = makeAppointment({
      local_date: '2030-05-12',
      local_start_time: '14:30:00',
      local_end_time: '15:30:00',
      updated_at: '2026-01-02T00:00:00Z',
    })

    fetchMock.mockImplementation((input, init) => {
      const url = String(input)
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>
        patchCalls.push({ url, body })
        return Promise.resolve(jsonResponse(updatedAppointment))
      }
      if (url.includes('/api/services')) return Promise.resolve(jsonResponse(mockServices))
      return Promise.resolve(jsonResponse({ work_windows: [], appointments: [] }))
    })

    const { onUpdated } = renderSheet(appointment)

    fireEvent.click(screen.getByRole('button', { name: 'Изменить дату и время' }))
    fireEvent.change(screen.getByLabelText('Новая дата записи'), {
      target: { value: '2030-05-12' },
    })
    fireEvent.change(screen.getByLabelText('Новое время записи'), {
      target: { value: '14:30' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))

    expect(screen.getByText('Вы действительно хотите перенести запись?')).toBeTruthy()
    expect(screen.getByText(/10 мая 2030, 10:00–11:00/)).toBeTruthy()
    expect(screen.getByText(/12 мая 2030, 14:30–15:30/)).toBeTruthy()
    expect(
      screen.getByText('Клиенту придёт уведомление в Telegram о переносе записи.'),
    ).toBeTruthy()
    expect(patchCalls).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'Да, перенести' }))

    await waitFor(() => {
      expect(patchCalls).toHaveLength(1)
    })
    expect(patchCalls[0]).toEqual({
      url: '/api/appointments/10',
      body: { starts_at: '2030-05-12T14:30:00', force: false },
    })
    expect(onUpdated).toHaveBeenCalledWith(updatedAppointment)
  })

  it('edits services separately and handles conflict cancel label', async () => {
    const patchBodies: Record<string, unknown>[] = []
    fetchMock.mockImplementation((input, init) => {
      const url = String(input)
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>
        patchBodies.push(body)
        if (!body.force) {
          return Promise.resolve(
            jsonResponse(
              {
                detail: {
                  code: 'needs_confirmation',
                  warnings: ['outside_work_window'],
                  overlapping_ids: [],
                },
              },
              409,
            ),
          )
        }
        return Promise.resolve(
          jsonResponse(
            makeAppointment({
              updated_at: '2026-01-03T00:00:00Z',
              services: [
                {
                  service_id: 1,
                  name_snapshot: 'Маникюр',
                  price_snapshot: 1800,
                  duration_snapshot: 60,
                  position: 0,
                },
                {
                  service_id: 2,
                  name_snapshot: 'Снятие',
                  price_snapshot: 400,
                  duration_snapshot: 30,
                  position: 1,
                },
              ],
            }),
          ),
        )
      }
      if (url.includes('/api/services')) return Promise.resolve(jsonResponse(mockServices))
      return Promise.resolve(jsonResponse({ work_windows: [], appointments: [] }))
    })

    renderSheet(makeAppointment())

    fireEvent.click(screen.getByRole('button', { name: 'Изменить услуги' }))
    fireEvent.click(await screen.findByText('Снятие'))
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))

    expect(screen.getByText('Вы действительно хотите изменить услуги?')).toBeTruthy()
    expect(screen.getByText('Маникюр, Снятие')).toBeTruthy()
    expect(screen.getByText(/10:00–11:30 \(1 ч 30 мин\)/)).toBeTruthy()
    expect(patchBodies).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'Да, изменить' }))

    expect(await screen.findByRole('button', { name: 'Изменить услуги' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Всё равно изменить' }))

    await waitFor(() => {
      expect(patchBodies).toHaveLength(2)
    })
    expect(patchBodies[0]).toEqual({ service_ids: [1, 2], force: false })
    expect(patchBodies[1]).toEqual({ service_ids: [1, 2], force: true })
  })

  it('adds and clears note through dedicated controls', async () => {
    const patchBodies: Record<string, unknown>[] = []
    fetchMock.mockImplementation((input, init) => {
      const url = String(input)
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>
        patchBodies.push(body)
        return Promise.resolve(
          jsonResponse(
            makeAppointment({
              note: (body.note as string | null) ?? null,
              updated_at: '2026-01-04T00:00:00Z',
            }),
          ),
        )
      }
      if (url.includes('/api/services')) return Promise.resolve(jsonResponse(mockServices))
      return Promise.resolve(jsonResponse({ work_windows: [], appointments: [] }))
    })

    const { unmount } = renderSheet(makeAppointment({ note: null }))

    fireEvent.click(screen.getByRole('button', { name: 'Добавить заметку к этой записи' }))
    fireEvent.change(screen.getByLabelText('Заметка к записи'), {
      target: { value: 'Аллергия на праймер' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))

    await waitFor(() => {
      expect(patchBodies).toEqual([{ note: 'Аллергия на праймер' }])
    })

    unmount()
    patchBodies.length = 0

    renderSheet(makeAppointment({ note: 'Аллергия на праймер' }))
    fireEvent.click(screen.getByRole('button', { name: 'Изменить заметку' }))
    fireEvent.click(screen.getByRole('button', { name: 'Очистить' }))
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))

    await waitFor(() => {
      expect(patchBodies).toEqual([{ note: null }])
    })
  })

  it('shows price_overridden hint inside services confirmation without changing duration text when duration is unchanged', async () => {
    fetchMock.mockImplementation((input) => {
      const url = String(input)
      if (url.includes('/api/services')) {
        return Promise.resolve(
          jsonResponse([
            ...mockServices,
            {
              id: 3,
              name: 'Японский маникюр',
              price: 2200,
              duration_minutes: 60,
              sort_order: 2,
              is_active: true,
              allow_multiple: false,
              created_at: '2026-01-01T00:00:00Z',
              updated_at: '2026-01-01T00:00:00Z',
            },
          ]),
        )
      }
      return Promise.resolve(jsonResponse({ work_windows: [], appointments: [] }))
    })

    renderSheet(
      makeAppointment({
        list_price: 1800,
        final_price: 1500,
        price_overridden: true,
      }),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Изменить услуги' }))
    fireEvent.click(await screen.findByText('Маникюр'))
    fireEvent.click(screen.getByText('Японский маникюр'))
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))

    expect(screen.getByText('Вы действительно хотите изменить услуги?')).toBeTruthy()
    expect(screen.getByText(/Итоговая цена останется прежней/)).toBeTruthy()
    expect(screen.queryByText(/10:00–11:00 \(1 ч\)/)).toBeNull()
  })

  it('disables completed and no_show statuses while keeping cancelled enabled for future appointments', () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(jsonResponse({ work_windows: [], appointments: [] })),
    )

    renderSheet(
      makeAppointment({
        local_date: '2030-05-10',
        local_start_time: '10:00:00',
      }),
    )

    expect(
      (screen.getByRole('button', { name: 'Запланирована' }) as HTMLButtonElement).disabled,
    ).toBe(false)
    expect(
      (screen.getByRole('button', { name: 'Отменена' }) as HTMLButtonElement).disabled,
    ).toBe(false)
    expect(
      (screen.getByRole('button', { name: 'Состоялась' }) as HTMLButtonElement).disabled,
    ).toBe(true)
    expect(
      (screen.getByRole('button', { name: 'Не пришёл' }) as HTMLButtonElement).disabled,
    ).toBe(true)
    expect(
      screen.getByText(/Статусы «Состоялась» и «Не пришёл» доступны после начала записи/),
    ).toBeTruthy()
  })

  it('shows reschedule-specific confirm label on 409 conflict', async () => {
    fetchMock.mockImplementation((input, init) => {
      const url = String(input)
      if (url.includes('/api/appointments/10') && init?.method === 'PATCH') {
        return Promise.resolve(
          jsonResponse(
            {
              detail: {
                code: 'needs_confirmation',
                warnings: ['outside_work_window'],
                overlapping_ids: [],
              },
            },
            409,
          ),
        )
      }
      return Promise.resolve(jsonResponse({ work_windows: [], appointments: [] }))
    })

    renderSheet(makeAppointment())

    fireEvent.click(screen.getByRole('button', { name: 'Изменить дату и время' }))
    fireEvent.change(screen.getByLabelText('Новое время записи'), {
      target: { value: '12:00' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    fireEvent.click(screen.getByRole('button', { name: 'Да, перенести' }))

    expect(await screen.findByRole('button', { name: 'Всё равно перенести' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Всё равно записать' })).toBeNull()

    // «Изменить время» возвращает сразу к полям даты и времени, а не к подтверждению
    fireEvent.click(screen.getByRole('button', { name: 'Изменить время' }))
    expect(screen.getByLabelText('Новое время записи')).toBeTruthy()
    expect(screen.queryByText('Вы действительно хотите перенести запись?')).toBeNull()
  })
})
