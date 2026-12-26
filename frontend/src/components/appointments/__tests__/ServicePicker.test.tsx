import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { ServicePicker } from '../ServicePicker'
import type { ServiceResponse } from '../../../api/services'

const mockServices: ServiceResponse[] = [
  {
    id: 1,
    name: 'Маникюр с покрытием',
    price: 2000,
    duration_minutes: 90,
    sort_order: 0,
    is_active: true,
    allow_multiple: false,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 2,
    name: 'Ремонт 1 ногтя',
    price: 250,
    duration_minutes: 10,
    sort_order: 1,
    is_active: true,
    allow_multiple: true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
]

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

function Harness({ onChangeSpy }: { onChangeSpy: (ids: number[]) => void }) {
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const handleChange = (ids: number[]) => {
    setSelectedIds(ids)
    onChangeSpy(ids)
  }
  return <ServicePicker selectedIds={selectedIds} onChange={handleChange} />
}

describe('ServicePicker', () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(mockServices)))
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('supports multiple quantities via stepper and quick presets', async () => {
    const onChangeSpy = vi.fn<(ids: number[]) => void>()
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    render(
      <QueryClientProvider client={queryClient}>
        <Harness onChangeSpy={onChangeSpy} />
      </QueryClientProvider>,
    )

    fireEvent.click(await screen.findByText('Ремонт 1 ногтя'))
    expect(onChangeSpy).toHaveBeenLastCalledWith([2])

    fireEvent.click(screen.getByRole('button', { name: 'Выбрать 3 шт. для Ремонт 1 ногтя' }))
    expect(onChangeSpy).toHaveBeenLastCalledWith([2, 2, 2])
    expect(screen.getAllByText('750 ₽').length).toBeGreaterThanOrEqual(1)

    fireEvent.click(screen.getByRole('button', { name: 'Увеличить количество: Ремонт 1 ногтя' }))
    expect(onChangeSpy).toHaveBeenLastCalledWith([2, 2, 2, 2])

    fireEvent.click(screen.getByRole('button', { name: 'Уменьшить количество: Ремонт 1 ногтя' }))
    expect(onChangeSpy).toHaveBeenLastCalledWith([2, 2, 2])

    fireEvent.click(screen.getByRole('button', { name: 'Выбрать 1 шт. для Ремонт 1 ногтя' }))
    expect(onChangeSpy).toHaveBeenLastCalledWith([2])

    fireEvent.click(screen.getByRole('button', { name: 'Убрать услугу: Ремонт 1 ногтя' }))
    expect(onChangeSpy).toHaveBeenLastCalledWith([])
  })
})
