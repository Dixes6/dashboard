import { describe, it, expect, vi, afterEach } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { PriceField } from './PriceField'

describe('PriceField', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('syncs listPrice changes to parent via effect without render-phase warning', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const onChange = vi.fn()

    const { rerender } = render(
      <PriceField listPrice={0} value={0} onChange={onChange} />,
    )

    rerender(<PriceField listPrice={1500} value={0} onChange={onChange} />)

    expect(onChange).toHaveBeenCalledWith(1500, false)
    const input = screen.getByLabelText('Итого, ₽') as HTMLInputElement
    expect(input.value).toBe('1500')
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('keeps manual price override when listPrice changes', () => {
    const onChange = vi.fn()

    const { rerender } = render(
      <PriceField listPrice={1500} value={1200} onChange={onChange} />,
    )

    rerender(<PriceField listPrice={2200} value={1200} onChange={onChange} />)

    expect(onChange).not.toHaveBeenCalled()
    const input = screen.getByLabelText('Итого, ₽') as HTMLInputElement
    expect(input.value).toBe('1200')
  })
})
