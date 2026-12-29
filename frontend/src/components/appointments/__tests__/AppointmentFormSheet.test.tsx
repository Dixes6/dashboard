import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AppointmentFormSheet } from '../AppointmentFormSheet'
import { ToastProvider } from '../../ui'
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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('AppointmentFormSheet', () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    vi.useFakeTimers()
    // 2026-12-29 06:00 UTC -> 09:00 Europe/Moscow
    vi.setSystemTime(new Date('2026-12-29T06:00:00Z'))
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockImplementation(() =>
      Promise.resolve(jsonResponse({ work_windows: [], appointments: [] })),
    )
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('keeps manually selected cancelled status when changing date backward or typing a year', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <AppointmentFormSheet
            isOpen
            onClose={vi.fn()}
            selectedDate="2026-12-29"
            settings={mockSettings}
            dayAppointments={[]}
            onSuccess={vi.fn()}
          />
        </ToastProvider>
      </QueryClientProvider>,
    )

    const cancelledBtn = screen.getByRole('button', { name: 'Отменена' })
    fireEvent.click(cancelledBtn)
    expect(cancelledBtn.className).toContain('bg-muted')

    const dateInput = document.querySelector('input[type="date"]') as HTMLInputElement

    // 29.12 -> 28.12: вручную выбранная «Отменена» не должна перетираться в «Состоялась»
    fireEvent.change(dateInput, { target: { value: '2026-12-28' } })
    expect(cancelledBtn.className).toContain('bg-muted')

    // Промежуточный ввод года (0002-12-31) -> финальный (2026-12-31): «Отменена» сохраняется
    fireEvent.change(dateInput, { target: { value: '0002-12-31' } })
    fireEvent.change(dateInput, { target: { value: '2026-12-31' } })
    expect(cancelledBtn.className).toContain('bg-muted')
  })
})
