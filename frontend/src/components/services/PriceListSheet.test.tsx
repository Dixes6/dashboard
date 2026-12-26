import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react'
import type { ServiceResponse } from '../../api'
import { PriceListSheet } from './PriceListSheet'

const mockToBlob = vi.fn()

vi.mock('html-to-image', () => ({
  toBlob: (...args: unknown[]) => mockToBlob(...args),
}))

vi.mock('../../api', async () => {
  const actual = await vi.importActual<typeof import('../../api')>('../../api')
  return {
    ...actual,
    useSettings: () => ({ data: { timezone: 'UTC' } }),
  }
})

function makeServices(count: number): ServiceResponse[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: idx + 1,
    name:
      idx === 0
        ? 'Снятие старого покрытия + комбинированный маникюр + укрепление гелем'
        : `Услуга ${idx + 1}`,
    price: 1500 + idx * 100,
    duration_minutes: 60,
    is_active: true,
    allow_multiple: false,
    sort_order: idx,
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
  }))
}

describe('PriceListSheet and PriceListPoster', () => {
  const originalCreateObjectURL = URL.createObjectURL
  const originalRevokeObjectURL = URL.revokeObjectURL
  const originalCanShare = navigator.canShare
  const originalShare = navigator.share

  beforeEach(() => {
    mockToBlob.mockReset()
    mockToBlob.mockResolvedValue(new Blob(['png-bytes'], { type: 'image/png' }))
    URL.createObjectURL = vi.fn(() => 'blob:mock-price-url')
    URL.revokeObjectURL = vi.fn()
  })

  afterEach(() => {
    cleanup()
    URL.createObjectURL = originalCreateObjectURL
    URL.revokeObjectURL = originalRevokeObjectURL
    Object.defineProperty(navigator, 'canShare', {
      value: originalCanShare,
      configurable: true,
    })
    Object.defineProperty(navigator, 'share', {
      value: originalShare,
      configurable: true,
    })
  })

  it('показывает подсказку, если активных услуг нет', () => {
    render(<PriceListSheet isOpen={true} onClose={vi.fn()} services={[]} />)

    expect(screen.getByText('Нет активных услуг')).toBeTruthy()
    expect(mockToBlob).not.toHaveBeenCalled()
  })

  it.each([3, 8, 20])(
    'генерирует прайс шириной 1080px с pixelRatio=1 без длительности для %i услуг',
    async (count) => {
      const services = makeServices(count)
      render(<PriceListSheet isOpen={true} onClose={vi.fn()} services={services} />)

      await waitFor(() => {
        expect(mockToBlob).toHaveBeenCalledTimes(1)
      })

      const [node, options] = mockToBlob.mock.calls[0] as [
        HTMLElement,
        { width: number; height: number; pixelRatio: number },
      ]
      expect(node.style.width).toBe('1080px')
      expect(node.style.minHeight).toBe('1350px')
      expect(node.textContent).toContain('Прайс')
      expect(node.textContent).toContain(services[0].name)
      expect(node.textContent).toContain(services[count - 1].name)
      expect(node.textContent).not.toContain('60 мин')
      expect(options.width).toBe(1080)
      expect(options.height).toBeGreaterThanOrEqual(1350)
      expect(options.pixelRatio).toBe(1)

      const img = (await screen.findByAltText('Превью прайса')) as HTMLImageElement
      expect(img.src).toBe('blob:mock-price-url')
    },
  )

  it('скрывает Поделиться без Web Share API и показывает при поддержке', async () => {
    Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true })
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true })

    const { rerender } = render(
      <PriceListSheet isOpen={true} onClose={vi.fn()} services={makeServices(3)} />,
    )

    await screen.findByAltText('Превью прайса')
    expect(screen.getByRole('button', { name: 'Скачать' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Поделиться' })).toBeNull()

    const shareMock = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'canShare', {
      value: () => true,
      configurable: true,
    })
    Object.defineProperty(navigator, 'share', {
      value: shareMock,
      configurable: true,
    })

    rerender(<PriceListSheet isOpen={true} onClose={vi.fn()} services={makeServices(4)} />)
    await screen.findByAltText('Превью прайса')
    const shareBtn = screen.getByRole('button', { name: 'Поделиться' })
    fireEvent.click(shareBtn)
    await waitFor(() => {
      expect(shareMock).toHaveBeenCalledTimes(1)
    })
  })

  it('показывает понятную ошибку при сбое генерации', async () => {
    mockToBlob.mockRejectedValueOnce(new Error('canvas failure'))
    render(<PriceListSheet isOpen={true} onClose={vi.fn()} services={makeServices(3)} />)

    const errorEl = await screen.findByText(
      'Не удалось сформировать картинку-прайс. Попробуйте ещё раз.',
    )
    expect(errorEl).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeTruthy()
  })
})
