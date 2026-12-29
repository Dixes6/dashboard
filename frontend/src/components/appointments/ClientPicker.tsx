import React, { useState, useEffect, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { UserPlus, X } from 'lucide-react'
import { useClients } from '../../api/clients'
import { splitClientSearchInput } from '../../lib/appointments'
import { formatPhone } from '../../lib'
import { Button, Input } from '../ui'

export interface SelectedClient {
  mode: 'existing' | 'new'
  id?: number
  name: string
  phone: string | null
}

interface ClientPickerProps {
  value: SelectedClient | null
  onChange: (client: SelectedClient | null) => void
  error?: string | null
  nameError?: string | null
  phoneError?: string | null
}

interface DropdownPosition {
  left: number
  width: number | null
  top?: number
  bottom?: number
  maxHeight: number
}

export const ClientPicker: React.FC<ClientPickerProps> = ({
  value,
  onChange,
  error,
  nameError,
  phoneError,
}) => {
  const [queryInput, setQueryInput] = useState('')
  const [savedSearchQuery, setSavedSearchQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [showDropdown, setShowDropdown] = useState(false)
  const [dropdownPos, setDropdownPos] = useState<DropdownPosition>({
    left: 16,
    width: null,
    top: 64,
    maxHeight: 260,
  })

  const containerRef = useRef<HTMLDivElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const newNameInputRef = useRef<HTMLInputElement>(null)

  const isSearching = value === null
  const trimmedInput = queryInput.trim()

  // Debounce ~250ms
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(queryInput.trim())
    }, 250)
    return () => clearTimeout(timer)
  }, [queryInput])

  const debouncedTrimmed = debouncedQuery.trim()
  const isDebouncedPhone = debouncedTrimmed.startsWith('+') || /^\d/.test(debouncedTrimmed)
  const isSearchEnabled = debouncedTrimmed.length >= 2 && isSearching

  const searchParams = isDebouncedPhone
    ? { phone: debouncedTrimmed, limit: 5 }
    : { q: debouncedTrimmed, limit: 5 }

  const { data: clientsData } = useClients(searchParams, { enabled: isSearchEnabled })
  const suggestions = isSearchEnabled ? (clientsData?.items ?? []) : []

  const isDropdownOpen = isSearching && showDropdown && trimmedInput.length >= 2

  const updateDropdownPosition = useCallback(() => {
    const el = inputRef.current
    if (!el) return

    const rect = el.getBoundingClientRect()
    if (rect.width === 0) {
      setDropdownPos({ left: 16, width: null, top: 64, maxHeight: 260 })
      return
    }

    const vv = window.visualViewport
    const vvTop = vv?.offsetTop ?? 0
    const vvHeight = vv?.height ?? window.innerHeight
    const viewportBottom = vvTop + vvHeight

    const spaceBelow = viewportBottom - rect.bottom - 8
    const spaceAbove = rect.top - vvTop - 8

    if (spaceBelow >= 132 || spaceBelow >= spaceAbove) {
      setDropdownPos({
        left: rect.left,
        width: rect.width,
        top: rect.bottom + 4,
        maxHeight: Math.min(260, Math.max(110, spaceBelow)),
      })
    } else {
      setDropdownPos({
        left: rect.left,
        width: rect.width,
        bottom: window.innerHeight - rect.top + 4,
        maxHeight: Math.min(260, Math.max(110, spaceAbove)),
      })
    }
  }, [])

  // Отслеживаем положение инпута и размер видимой области (клавиатура Android / прокрутка)
  useEffect(() => {
    if (!isDropdownOpen) return

    const raf = requestAnimationFrame(() => {
      updateDropdownPosition()
    })

    const handleViewportChange = () => {
      updateDropdownPosition()
    }

    window.addEventListener('scroll', handleViewportChange, true)
    window.addEventListener('resize', handleViewportChange)
    window.visualViewport?.addEventListener('resize', handleViewportChange)
    window.visualViewport?.addEventListener('scroll', handleViewportChange)

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('scroll', handleViewportChange, true)
      window.removeEventListener('resize', handleViewportChange)
      window.visualViewport?.removeEventListener('resize', handleViewportChange)
      window.visualViewport?.removeEventListener('scroll', handleViewportChange)
    }
  }, [isDropdownOpen, updateDropdownPosition])

  // Закрытие списка по тапу/клику вне его и инпута
  useEffect(() => {
    if (!isDropdownOpen) return

    const handlePointerDownOutside = (e: PointerEvent) => {
      const target = e.target as Node
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!dropdownRef.current || !dropdownRef.current.contains(target))
      ) {
        setShowDropdown(false)
      }
    }

    document.addEventListener('pointerdown', handlePointerDownOutside)
    return () => document.removeEventListener('pointerdown', handlePointerDownOutside)
  }, [isDropdownOpen])

  const handleInputFocus = () => {
    setShowDropdown(true)
    inputRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
    setTimeout(() => {
      updateDropdownPosition()
    }, 150)
  }

  const handleInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value
    setQueryInput(val)
    setShowDropdown(true)
  }, [])

  const handleSelectSuggestion = useCallback(
    (client: { id: number; name: string; phone: string | null }) => {
      onChange({
        mode: 'existing',
        id: client.id,
        name: client.name,
        phone: client.phone,
      })
      setShowDropdown(false)
    },
    [onChange],
  )

  const handleOpenCreateNew = useCallback(() => {
    setSavedSearchQuery(queryInput)
    setShowDropdown(false)
    const { name, phone } = splitClientSearchInput(queryInput)
    onChange({
      mode: 'new',
      name,
      phone: phone || null,
    })
    setTimeout(() => newNameInputRef.current?.focus(), 0)
  }, [onChange, queryInput])

  const handleCancelNew = useCallback(() => {
    setQueryInput(savedSearchQuery)
    setShowDropdown(false)
    onChange(null)
    setTimeout(() => inputRef.current?.focus(), 0)
  }, [onChange, savedSearchQuery])

  const handleClearExisting = useCallback(() => {
    onChange(null)
    setQueryInput('')
    setSavedSearchQuery('')
    setDebouncedQuery('')
    setShowDropdown(false)
    setTimeout(() => inputRef.current?.focus(), 50)
  }, [onChange])

  // Режим 1: Выбран существующий клиент
  if (value?.mode === 'existing') {
    return (
      <div className="space-y-1.5">
        <span className="text-sm font-semibold text-text block">Клиент</span>
        <div className="flex items-center gap-2 p-3 bg-primary-soft rounded-btn border border-primary/30">
          <div className="flex-1 min-w-0">
            <span className="text-sm font-bold text-text block truncate">{value.name}</span>
            {value.phone ? (
              <span className="text-sm text-muted block">{formatPhone(value.phone)}</span>
            ) : null}
          </div>
          <button
            type="button"
            onClick={handleClearExisting}
            className="shrink-0 w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center text-muted hover:text-danger rounded-btn transition-colors cursor-pointer"
            aria-label="Сбросить клиента"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>
    )
  }

  // Режим 2: Ввод данных нового клиента (создаётся при сохранении записи)
  if (value?.mode === 'new') {
    return (
      <div className="space-y-3 p-3.5 rounded-card bg-bg border border-border">
        <Input
          ref={newNameInputRef}
          id="new-client-name"
          label="Имя"
          placeholder="Например, Анна Смирнова"
          value={value.name}
          onChange={(e) =>
            onChange({
              ...value,
              name: e.target.value,
            })
          }
          error={nameError || undefined}
          maxLength={200}
          className="text-sm"
          required
        />

        <div className="w-full flex flex-col gap-1.5">
          <label htmlFor="new-client-phone" className="text-sm font-medium text-text">
            Телефон <span className="text-muted font-normal">(необязательно)</span>
          </label>
          <Input
            id="new-client-phone"
            type="tel"
            placeholder="+7 (999) 000-00-00"
            value={value.phone ?? ''}
            onChange={(e) =>
              onChange({
                ...value,
                phone: e.target.value || null,
              })
            }
            error={phoneError || undefined}
            maxLength={32}
            className="text-sm"
          />
        </div>

        <Button
          type="button"
          variant="secondary"
          onClick={handleCancelNew}
          className="w-full min-h-[44px] h-11 text-sm"
        >
          Отменить
        </Button>
      </div>
    )
  }

  // Режим 3: Поиск клиента (одно поле)
  const dropdownNode =
    isDropdownOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={dropdownRef}
            role="listbox"
            aria-label="Результаты поиска клиентов"
            style={{
              position: 'fixed',
              left: `${dropdownPos.left}px`,
              width: dropdownPos.width !== null ? `${dropdownPos.width}px` : undefined,
              right: dropdownPos.width === null ? '16px' : undefined,
              top: dropdownPos.top !== undefined ? `${dropdownPos.top}px` : undefined,
              bottom: dropdownPos.bottom !== undefined ? `${dropdownPos.bottom}px` : undefined,
              maxHeight: `${dropdownPos.maxHeight}px`,
            }}
            className="z-[60] bg-surface border border-border rounded-btn shadow-soft overflow-y-auto"
          >
            <button
              type="button"
              onClick={handleOpenCreateNew}
              className="w-full px-3.5 py-3 text-left text-sm font-semibold bg-primary-soft text-primary-ink hover:opacity-90 transition-opacity cursor-pointer border-b border-border flex items-center gap-2 min-h-[44px]"
            >
              <UserPlus className="w-4 h-4 shrink-0" />
              <span>Добавить нового клиента</span>
            </button>

            {suggestions.map((client) => (
              <button
                key={client.id}
                type="button"
                onClick={() => handleSelectSuggestion(client)}
                className="w-full px-3.5 py-2.5 text-left text-sm hover:bg-primary-soft/50 transition-colors cursor-pointer border-b border-border last:border-b-0 min-h-[44px]"
              >
                <span className="font-semibold text-text block truncate">{client.name}</span>
                {client.phone ? (
                  <span className="text-sm text-muted block">{formatPhone(client.phone)}</span>
                ) : null}
              </button>
            ))}
          </div>,
          document.body,
        )
      : null

  return (
    <div className="space-y-1.5" ref={containerRef}>
      <label htmlFor="client-search" className="text-sm font-semibold text-text block">
        Клиент
      </label>
      <input
        ref={inputRef}
        id="client-search"
        type="text"
        value={queryInput}
        onChange={handleInputChange}
        onFocus={handleInputFocus}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setShowDropdown(false)
          }
        }}
        placeholder="Имя или телефон"
        autoComplete="off"
        className={`w-full h-12 min-h-[48px] px-4 rounded-btn border bg-surface text-text text-sm placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary ${
          error ? 'border-danger' : 'border-border'
        }`}
      />
      {error ? <p className="text-sm text-danger font-medium">{error}</p> : null}
      {dropdownNode}
    </div>
  )
}
