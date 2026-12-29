import { describe, expect, it } from 'vitest'
import {
  areWorkWindowsEqual,
  findAppointmentsOutsideWindows,
  formatWorkWindowsSummary,
  validateWorkWindows,
  type SchedulableAppointment,
} from './workWindows'

function makeApt(overrides: Partial<SchedulableAppointment> & { id: number }): SchedulableAppointment & { id: number } {
  return {
    status: 'scheduled',
    starts_at: '2026-12-20T06:00:00Z',
    ends_at: '2026-12-20T07:00:00Z',
    local_start_time: '11:00:00',
    local_end_time: '12:00:00',
    ...overrides,
  }
}

describe('workWindows helpers', () => {
  it('areWorkWindowsEqual ignores order and seconds suffix', () => {
    expect(
      areWorkWindowsEqual(
        [
          { start_time: '14:30', end_time: '19:00' },
          { start_time: '10:30', end_time: '13:30' },
        ],
        [
          { start_time: '10:30:00', end_time: '13:30:00' },
          { start_time: '14:30:00', end_time: '19:00:00' },
        ],
      ),
    ).toBe(true)

    expect(
      areWorkWindowsEqual(
        [{ start_time: '10:30', end_time: '13:30' }],
        [{ start_time: '10:30', end_time: '15:30' }],
      ),
    ).toBe(false)
  })

  it('formatWorkWindowsSummary sorts windows and formats empty list as Выходной', () => {
    expect(formatWorkWindowsSummary([])).toBe('Выходной')
    expect(
      formatWorkWindowsSummary([
        { start_time: '16:30', end_time: '19:00' },
        { start_time: '10:30:00', end_time: '15:30:00' },
      ]),
    ).toBe('10:30–15:30, 16:30–19:00')
  })

  it('findAppointmentsOutsideWindows checks only scheduled appointments and handles gaps/midnight/adjacent', () => {
    const inside = makeApt({ id: 1, local_start_time: '11:00:00', local_end_time: '12:00:00' })
    const inGap = makeApt({ id: 2, local_start_time: '15:00:00', local_end_time: '16:30:00' })
    const completedInGap = makeApt({
      id: 3,
      status: 'completed',
      local_start_time: '15:00:00',
      local_end_time: '16:30:00',
    })
    const cancelledOutside = makeApt({
      id: 4,
      status: 'cancelled',
      local_start_time: '08:00:00',
      local_end_time: '09:00:00',
    })
    const midnightCross = makeApt({
      id: 5,
      starts_at: '2026-12-20T18:00:00Z',
      ends_at: '2026-12-20T19:30:00Z',
      local_start_time: '23:00:00',
      local_end_time: '00:30:00',
    })

    const outside = findAppointmentsOutsideWindows(
      [inside, inGap, completedInGap, cancelledOutside, midnightCross],
      [
        { start_time: '10:30', end_time: '15:30' },
        { start_time: '16:30', end_time: '19:00' },
      ],
    )
    expect(outside.map((a) => a.id)).toEqual([2, 5])

    // Adjacent windows merge into a continuous chain
    const spanning = makeApt({ id: 6, local_start_time: '12:30:00', local_end_time: '14:00:00' })
    expect(
      findAppointmentsOutsideWindows(
        [spanning],
        [
          { start_time: '10:00', end_time: '13:00' },
          { start_time: '13:00', end_time: '18:00' },
        ],
      ),
    ).toEqual([])

    // Empty windows mark all scheduled appointments as outside
    expect(findAppointmentsOutsideWindows([inside, completedInGap], []).map((a) => a.id)).toEqual([1])
  })

  it('validateWorkWindows still rejects real overlap', () => {
    expect(
      validateWorkWindows([
        { start_time: '10:30', end_time: '15:30' },
        { start_time: '14:30', end_time: '19:00' },
      ]),
    ).toBe('Рабочие окна одного дня не должны пересекаться')
  })
})
