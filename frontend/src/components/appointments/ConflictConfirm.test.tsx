import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { ConflictConfirm } from './ConflictConfirm'

describe('ConflictConfirm duplicate client mode', () => {
  afterEach(() => {
    cleanup()
  })

  it('показывает правильный заголовок для совпадения по имени, телефону и обоим', () => {
    const { rerender } = render(
      <ConflictConfirm
        duplicateDetail={{
          code: 'duplicate_client',
          matches: [{ id: 1, name: 'Анна', phone: null, matched_by: 'name' }],
        }}
        onSelectExisting={vi.fn()}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    )
    expect(screen.getByText('Клиент с таким именем уже есть')).toBeTruthy()

    rerender(
      <ConflictConfirm
        duplicateDetail={{
          code: 'duplicate_client',
          matches: [{ id: 1, name: 'Ольга', phone: '79061112233', matched_by: 'phone' }],
        }}
        onSelectExisting={vi.fn()}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    )
    expect(screen.getByText('Клиент с таким номером уже есть')).toBeTruthy()
    expect(screen.getByText('+7 (906) 111-22-33')).toBeTruthy()

    rerender(
      <ConflictConfirm
        duplicateDetail={{
          code: 'duplicate_client',
          matches: [{ id: 1, name: 'Анна', phone: '79061112233', matched_by: 'both' }],
        }}
        onSelectExisting={vi.fn()}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    )
    expect(screen.getByText('Клиент с таким именем и номером уже есть')).toBeTruthy()
  })

  it('при одном клиенте показывает одну кнопку Это он, при нескольких — в каждой строке', () => {
    const onSelect = vi.fn()
    const { rerender } = render(
      <ConflictConfirm
        duplicateDetail={{
          code: 'duplicate_client',
          matches: [{ id: 7, name: 'Мария', phone: null, matched_by: 'name' }],
        }}
        onSelectExisting={onSelect}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    )

    const singleButtons = screen.getAllByRole('button', { name: 'Это он' })
    expect(singleButtons).toHaveLength(1)
    fireEvent.click(singleButtons[0])
    expect(onSelect).toHaveBeenCalledWith({
      id: 7,
      name: 'Мария',
      phone: null,
      matched_by: 'name',
    })

    rerender(
      <ConflictConfirm
        duplicateDetail={{
          code: 'duplicate_client',
          matches: [
            { id: 7, name: 'Мария', phone: null, matched_by: 'name' },
            { id: 8, name: 'Елена', phone: '79061112233', matched_by: 'phone' },
          ],
        }}
        onSelectExisting={onSelect}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    )

    const rowButtons = screen.getAllByRole('button', { name: 'Это он' })
    expect(rowButtons).toHaveLength(2)
    fireEvent.click(rowButtons[1])
    expect(onSelect).toHaveBeenLastCalledWith({
      id: 8,
      name: 'Елена',
      phone: '79061112233',
      matched_by: 'phone',
    })
  })

  it('на странице Клиенты (без onSelectExisting) показывает только Изменить имя/телефон и Оставить как есть', () => {
    const onCancel = vi.fn()
    const onConfirm = vi.fn()

    render(
      <ConflictConfirm
        duplicateDetail={{
          code: 'duplicate_client',
          matches: [{ id: 1, name: 'Анна', phone: '79061112233', matched_by: 'both' }],
        }}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    )

    expect(screen.queryByRole('button', { name: 'Это он' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Изменить имя/телефон' }))
    expect(onCancel).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Оставить как есть' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })
})
