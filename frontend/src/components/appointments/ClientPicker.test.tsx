import React, { useState } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react'
import { ClientPicker, type SelectedClient } from './ClientPicker'

const mockUseClients = vi.fn()

vi.mock('../../api/clients', () => ({
  useClients: (...args: unknown[]) => mockUseClients(...args),
}))

const Harness: React.FC<{
  initialValue?: SelectedClient | null
  onValueChange?: (val: SelectedClient | null) => void
}> = ({ initialValue = null, onValueChange }) => {
  const [value, setValue] = useState<SelectedClient | null>(initialValue)
  return (
    <ClientPicker
      value={value}
      onChange={(next) => {
        setValue(next)
        onValueChange?.(next)
      }}
    />
  )
}

describe('ClientPicker', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockUseClients.mockReset()
    mockUseClients.mockReturnValue({ data: { items: [] }, isLoading: false })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('показывает выпадающий список только после 2 символов и всегда первым пунктом Добавить нового клиента', () => {
    render(<Harness />)

    const input = screen.getByLabelText('Клиент') as HTMLInputElement
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: 'А' } })
    expect(screen.queryByRole('listbox')).toBeNull()

    fireEvent.change(input, { target: { value: 'Ан' } })
    const listbox = screen.getByRole('listbox')
    expect(listbox).toBeTruthy()
    expect(screen.getByText('Добавить нового клиента')).toBeTruthy()
    expect(screen.queryByText('Клиент не найден')).toBeNull()
  })

  it('показывает найденных клиентов ниже кнопки добавления (с телефоном и без)', () => {
    mockUseClients.mockReturnValue({
      data: {
        items: [
          { id: 1, name: 'Анна Смирнова', phone: '79123456789' },
          { id: 2, name: 'Алена Безномерова', phone: null },
        ],
      },
      isLoading: false,
    })

    render(<Harness />)
    const input = screen.getByLabelText('Клиент')
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: 'Ан' } })
    act(() => {
      vi.advanceTimersByTime(300)
    })

    const buttons = screen.getByRole('listbox').querySelectorAll('button')
    expect(buttons[0].textContent).toContain('Добавить нового клиента')
    expect(buttons[1].textContent).toContain('Анна Смирнова')
    expect(buttons[1].textContent).toContain('+7 (912) 345-67-89')
    expect(buttons[2].textContent).toContain('Алена Безномерова')
  })

  it('подставляет буквы в Имя, цифры в Телефон и по Отменить возвращает прежний поиск', () => {
    const onValueChange = vi.fn()
    render(<Harness onValueChange={onValueChange} />)

    const searchInput = screen.getByLabelText('Клиент') as HTMLInputElement
    fireEvent.focus(searchInput)
    fireEvent.change(searchInput, { target: { value: 'Олеся 8912' } })
    fireEvent.click(screen.getByText('Добавить нового клиента'))

    // Поле поиска заменено на Имя и Телефон (необязательно)
    expect(screen.queryByLabelText('Клиент')).toBeNull()
    const nameInput = screen.getByLabelText('Имя') as HTMLInputElement
    const phoneInput = screen.getByLabelText(/Телефон/) as HTMLInputElement
    expect(nameInput.value).toBe('Олеся')
    expect(phoneInput.value).toBe('8912')

    // Нажатие Отменить возвращает прежний текст поиска и сбрасывает выбранного клиента
    fireEvent.click(screen.getByRole('button', { name: 'Отменить' }))
    const restoredInput = screen.getByLabelText('Клиент') as HTMLInputElement
    expect(restoredInput.value).toBe('Олеся 8912')
    expect(onValueChange).toHaveBeenLastCalledWith(null)
  })

  it('выбор существующего клиента и его сброс работают корректно', () => {
    const onValueChange = vi.fn()
    mockUseClients.mockReturnValue({
      data: {
        items: [{ id: 10, name: 'Мария', phone: null }],
      },
      isLoading: false,
    })

    render(<Harness onValueChange={onValueChange} />)
    const searchInput = screen.getByLabelText('Клиент')
    fireEvent.focus(searchInput)
    fireEvent.change(searchInput, { target: { value: 'Мар' } })
    act(() => {
      vi.advanceTimersByTime(300)
    })
    fireEvent.click(screen.getByText('Мария'))

    expect(onValueChange).toHaveBeenLastCalledWith({
      mode: 'existing',
      id: 10,
      name: 'Мария',
      phone: null,
    })

    fireEvent.click(screen.getByRole('button', { name: 'Сбросить клиента' }))
    expect(onValueChange).toHaveBeenLastCalledWith(null)
    expect(screen.getByLabelText('Клиент')).toBeTruthy()
  })

  it('закрывает выпадающий список по тапу вне его', () => {
    render(<Harness />)
    const searchInput = screen.getByLabelText('Клиент')
    fireEvent.focus(searchInput)
    fireEvent.change(searchInput, { target: { value: 'Ан' } })
    expect(screen.getByRole('listbox')).toBeTruthy()

    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('listbox')).toBeNull()
  })
})
