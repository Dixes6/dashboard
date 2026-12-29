import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  computeTotals,
  computeEnd,
  countServiceIds,
  digitsOnly,
  formatGroupedServices,
  groupServiceSnapshots,
  isLocalDateTimeInFuture,
  setServiceQuantity,
  splitClientSearchInput,
} from './appointments'

describe('computeTotals', () => {
  it('возвращает нули для пустого списка', () => {
    expect(computeTotals([])).toEqual({ price: 0, minutes: 0 })
  })

  it('одна услуга', () => {
    expect(computeTotals([{ price: 1500, duration_minutes: 60 }])).toEqual({
      price: 1500,
      minutes: 60,
    })
  })

  it('несколько услуг суммируются', () => {
    const services = [
      { price: 1500, duration_minutes: 60 },
      { price: 500, duration_minutes: 30 },
      { price: 1000, duration_minutes: 90 },
    ]
    expect(computeTotals(services)).toEqual({ price: 3000, minutes: 180 })
  })

  it('одинаковые услуги (дубликаты) учитываются отдельно', () => {
    const services = [
      { price: 1500, duration_minutes: 60 },
      { price: 1500, duration_minutes: 60 },
    ]
    expect(computeTotals(services)).toEqual({ price: 3000, minutes: 120 })
  })
})

describe('computeEnd', () => {
  it('нормальный случай: 11:00 + 120 мин = 13:00', () => {
    expect(computeEnd('2026-11-12', '11:00', 120)).toBe('13:00')
  })

  it('нулевая длительность', () => {
    expect(computeEnd('2026-11-12', '10:30', 0)).toBe('10:30')
  })

  it('переход через полночь: 23:00 + 90 мин = 00:30', () => {
    expect(computeEnd('2026-11-12', '23:00', 90)).toBe('00:30')
  })

  it('30 минут', () => {
    expect(computeEnd('2026-11-12', '15:30', 30)).toBe('16:00')
  })
})

describe('digitsOnly', () => {
  it('убирает все нецифровые символы', () => {
    expect(digitsOnly('+7 (912) 345-67-89')).toBe('79123456789')
  })

  it('пустая строка', () => {
    expect(digitsOnly('')).toBe('')
  })

  it('только цифры остаются как есть', () => {
    expect(digitsOnly('12345')).toBe('12345')
  })

  it('только нецифровые символы → пустая строка', () => {
    expect(digitsOnly('abc-def')).toBe('')
  })

  it('null и undefined → пустая строка', () => {
    expect(digitsOnly(null)).toBe('')
    expect(digitsOnly(undefined)).toBe('')
  })
})

describe('splitClientSearchInput', () => {
  it('буквы переносит в имя', () => {
    expect(splitClientSearchInput('  Анна Смирнова  ')).toEqual({
      name: 'Анна Смирнова',
      phone: '',
    })
  })

  it('цифры и телефонные символы переносит в телефон', () => {
    expect(splitClientSearchInput('+7 (912) 345')).toEqual({
      name: '',
      phone: '+7 (912) 345',
    })
    expect(splitClientSearchInput('89123456789')).toEqual({
      name: '',
      phone: '89123456789',
    })
  })

  it('смешанный ввод раскладывает буквы в имя, цифры в телефон', () => {
    expect(splitClientSearchInput('Анна 8912345')).toEqual({
      name: 'Анна',
      phone: '8912345',
    })
  })

  it('пустая строка даёт пустые поля', () => {
    expect(splitClientSearchInput('   ')).toEqual({ name: '', phone: '' })
  })
})

describe('service quantities and grouping', () => {
  it('countServiceIds считает дубликаты', () => {
    const counts = countServiceIds([1, 2, 1, 1, 3])
    expect(counts.get(1)).toBe(3)
    expect(counts.get(2)).toBe(1)
    expect(counts.get(3)).toBe(1)
  })

  it('setServiceQuantity сохраняет порядок и удаляет при 0', () => {
    expect(setServiceQuantity([1, 2], 1, 3)).toEqual([1, 1, 1, 2])
    expect(setServiceQuantity([1, 2, 1], 1, 0)).toEqual([2])
    expect(setServiceQuantity([1, 2], 5, 2)).toEqual([1, 2, 5, 5])
  })

  it('groupServiceSnapshots и formatGroupedServices группируют повторы', () => {
    const items = [
      { service_id: 1, name_snapshot: 'Ремонт 1 ногтя', price_snapshot: 200, duration_snapshot: 10 },
      { service_id: 2, name_snapshot: 'Маникюр', price_snapshot: 2000, duration_snapshot: 90 },
      { service_id: 1, name_snapshot: 'Ремонт 1 ногтя', price_snapshot: 200, duration_snapshot: 10 },
    ]
    expect(groupServiceSnapshots(items)).toEqual([
      {
        service_id: 1,
        name_snapshot: 'Ремонт 1 ногтя',
        count: 2,
        unit_price: 200,
        unit_duration: 10,
        total_price: 400,
        total_duration: 20,
      },
      {
        service_id: 2,
        name_snapshot: 'Маникюр',
        count: 1,
        unit_price: 2000,
        unit_duration: 90,
        total_price: 2000,
        total_duration: 90,
      },
    ])
    expect(formatGroupedServices(items, ' + ')).toBe('Ремонт 1 ногтя × 2 + Маникюр')
  })
})

describe('isLocalDateTimeInFuture', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('корректно сравнивает дату и время в заданном часовом поясе', () => {
    vi.useFakeTimers()
    // 2026-12-29 12:00 UTC -> 15:00 Europe/Moscow
    vi.setSystemTime(new Date('2026-12-29T12:00:00Z'))

    expect(isLocalDateTimeInFuture('2026-12-29', '15:01', 'Europe/Moscow')).toBe(true)
    expect(isLocalDateTimeInFuture('2026-12-29', '15:00', 'Europe/Moscow')).toBe(false)
    expect(isLocalDateTimeInFuture('2026-12-29', '14:59', 'Europe/Moscow')).toBe(false)
    expect(isLocalDateTimeInFuture('2026-12-30', '09:00', 'Europe/Moscow')).toBe(true)
    expect(isLocalDateTimeInFuture('2026-12-28', '23:59', 'Europe/Moscow')).toBe(false)
  })
})
