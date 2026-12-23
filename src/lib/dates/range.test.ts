import { describe, expect, it } from 'vitest'
import { localDayEnd, localDayStart } from './range'

const NY = 'America/New_York'

describe('local day range', () => {
  it('starts at local midnight', () => {
    expect(new Date(localDayStart('2026-03-01', NY)).toISOString()).toBe('2026-03-01T05:00:00.000Z')
    expect(new Date(localDayStart('2026-07-01', NY)).toISOString()).toBe('2026-07-01T04:00:00.000Z')
  })
  it('ends at the next local midnight, across DST', () => {
    expect(new Date(localDayEnd('2026-03-07', NY)).toISOString()).toBe('2026-03-08T05:00:00.000Z')
    expect(new Date(localDayEnd('2026-03-08', NY)).toISOString()).toBe('2026-03-09T04:00:00.000Z')
    expect(new Date(localDayEnd('2026-12-31', NY)).toISOString()).toBe('2027-01-01T05:00:00.000Z')
  })
  it('excludes 2026-03-01T02:00Z (Feb 28 local) from --since 2026-03-01', () => {
    expect(Date.parse('2026-03-01T02:00:00Z')).toBeLessThan(localDayStart('2026-03-01', NY))
  })
  it('handles zones east of UTC', () => {
    expect(new Date(localDayStart('2026-03-01', 'Asia/Tokyo')).toISOString()).toBe('2026-02-28T15:00:00.000Z')
  })
})
