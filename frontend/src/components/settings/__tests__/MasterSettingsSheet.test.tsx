import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ToastProvider } from '../../ui'
import { MasterSettingsSheet } from '../MasterSettingsSheet'
import type { SettingResponse } from '../../../api/masterSettings'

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
        <MasterSettingsSheet isOpen onClose={vi.fn()} />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

describe('MasterSettingsSheet', () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockReset()
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('shows timezone warning on change and saves updated timezone', async () => {
    const initial: SettingResponse = {
      id: 1,
      business_name: '',
      timezone: 'Europe/Moscow',
      slot_step_minutes: 15,
      master_telegram: '@master',
      master_whatsapp: null,
      master_max: null,
    }
    let putBody: unknown = null

    fetchMock.mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/settings' && (!init?.method || init.method === 'GET')) {
        return Promise.resolve(jsonResponse(initial))
      }
      if (url === '/api/settings' && init?.method === 'PUT') {
        putBody = init.body ? JSON.parse(String(init.body)) : null
        return Promise.resolve(jsonResponse({ ...initial, timezone: 'Asia/Yekaterinburg' }))
      }
      if (url === '/api/push/vapid-public-key') {
        return Promise.resolve(jsonResponse({ enabled: false, public_key: null }))
      }
      return Promise.resolve(jsonResponse({ detail: 'Not found' }, 404))
    })

    renderSheet()

    const select = (await screen.findByLabelText('Часовой пояс')) as HTMLSelectElement
    expect(select.value).toBe('Europe/Moscow')
    expect(screen.queryByRole('status')).toBeNull()

    fireEvent.change(select, { target: { value: 'Asia/Yekaterinburg' } })
    expect(
      screen.getByText(/Смена часового пояса изменит локальную дату существующих записей/),
    ).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))

    await waitFor(() => {
      expect(putBody).toEqual({
        timezone: 'Asia/Yekaterinburg',
        master_telegram: '@master',
        master_whatsapp: null,
        master_max: null,
      })
    })
  })

  it('preserves custom timezone option not in preset list', async () => {
    const initial: SettingResponse = {
      id: 1,
      business_name: '',
      timezone: 'Pacific/Auckland',
      slot_step_minutes: 15,
      master_telegram: null,
      master_whatsapp: null,
      master_max: null,
    }

    fetchMock.mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/settings') return Promise.resolve(jsonResponse(initial))
      if (url === '/api/push/vapid-public-key') {
        return Promise.resolve(jsonResponse({ enabled: false, public_key: null }))
      }
      return Promise.resolve(jsonResponse({ detail: 'Not found' }, 404))
    })

    renderSheet()

    const select = (await screen.findByLabelText('Часовой пояс')) as HTMLSelectElement
    expect(select.value).toBe('Pacific/Auckland')
    expect(screen.getByRole('option', { name: 'Pacific/Auckland' })).toBeTruthy()
  })

  it('omits timezone from payload when only contacts change', async () => {
    const initial: SettingResponse = {
      id: 1,
      business_name: '',
      timezone: 'Europe/Moscow',
      slot_step_minutes: 15,
      master_telegram: '@master',
      master_whatsapp: null,
      master_max: null,
    }
    let putBody: unknown = null

    fetchMock.mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/settings' && (!init?.method || init.method === 'GET')) {
        return Promise.resolve(jsonResponse(initial))
      }
      if (url === '/api/settings' && init?.method === 'PUT') {
        putBody = init.body ? JSON.parse(String(init.body)) : null
        return Promise.resolve(jsonResponse({ ...initial, master_telegram: '@new_master' }))
      }
      if (url === '/api/push/vapid-public-key') {
        return Promise.resolve(jsonResponse({ enabled: false, public_key: null }))
      }
      return Promise.resolve(jsonResponse({ detail: 'Not found' }, 404))
    })

    renderSheet()

    const tgInput = await screen.findByLabelText('Telegram (username или ссылка)')
    fireEvent.change(tgInput, { target: { value: '@new_master' } })
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))

    await waitFor(() => {
      expect(putBody).toEqual({
        master_telegram: '@new_master',
        master_whatsapp: null,
        master_max: null,
      })
    })
  })
})
