import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ToastProvider } from '../ui'
import { EntrySheet } from './EntrySheet'

describe('EntrySheet', () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockReset()
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('rejects negative amount instead of turning it into a positive number', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <EntrySheet isOpen onClose={vi.fn()} type="income" defaultDate="2026-12-29" />
        </ToastProvider>
      </QueryClientProvider>,
    )

    const amountInput = screen.getByLabelText('Сумма (₽)') as HTMLInputElement
    fireEvent.change(amountInput, { target: { value: '-100' } })
    expect(amountInput.value).toBe('-100')

    fireEvent.change(screen.getByLabelText('Источник'), { target: { value: 'Чаевые' } })
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))

    expect(screen.getByText('Сумма не может быть отрицательной')).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
