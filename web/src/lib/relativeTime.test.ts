import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatAbsoluteDateTime, formatRelativeTime, formatSessionListDate } from '@/lib/relativeTime'

type TFunc = (key: string, params?: Record<string, string | number>) => string

const t: TFunc = (key, params) => {
    if (!params) return key
    let s = key
    for (const [k, v] of Object.entries(params)) {
        s = s.replaceAll(`{${k}}`, String(v))
    }
    return s
}

afterEach(() => {
    vi.useRealTimers()
})

describe('formatSessionListDate', () => {
    it('zero-pads months and days', () => {
        expect(formatSessionListDate(new Date(2026, 6, 7))).toBe('2026/07/07')
    })
})

describe('formatRelativeTime', () => {
    const NOW = new Date('2026-06-13T17:00:00Z').getTime()

    beforeEach(() => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date(NOW))
    })

    it('returns just-now bucket for sub-minute deltas', () => {
        expect(formatRelativeTime(NOW - 30_000, t)).toBe('session.time.justNow')
        expect(formatRelativeTime(NOW - 59_000, t)).toBe('session.time.justNow')
    })

    it('returns minutes bucket for sub-hour deltas', () => {
        expect(formatRelativeTime(NOW - 5 * 60_000, t)).toBe('session.time.minutesAgo')
        expect(formatRelativeTime(NOW - 5 * 60_000, ((key, params) => {
            return `${key}:${params?.n ?? ''}`
        }) as TFunc)).toBe('session.time.minutesAgo:5')
    })

    it('returns hours bucket for sub-day deltas', () => {
        expect(formatRelativeTime(NOW - 3 * 60 * 60_000, ((key, params) => {
            return `${key}:${params?.n ?? ''}`
        }) as TFunc)).toBe('session.time.hoursAgo:3')
    })

    it('returns days bucket through 13 days', () => {
        const keyed: TFunc = (key, params) => `${key}:${params?.n ?? ''}`
        expect(formatRelativeTime(NOW - 4 * 24 * 60 * 60_000, keyed)).toBe('session.time.daysAgo:4')
        expect(formatRelativeTime(NOW - 13 * 24 * 60 * 60_000, keyed)).toBe('session.time.daysAgo:13')
    })

    it('returns weeks bucket between 2 weeks and under 2 months', () => {
        const keyed: TFunc = (key, params) => `${key}:${params?.n ?? ''}`
        expect(formatRelativeTime(NOW - 15 * 24 * 60 * 60_000, keyed)).toBe('session.time.weeksAgo:2')
        expect(formatRelativeTime(NOW - 45 * 24 * 60 * 60_000, keyed)).toBe('session.time.weeksAgo:6')
    })

    it('returns months bucket from ~2 months until almost a year', () => {
        const keyed: TFunc = (key, params) => `${key}:${params?.n ?? ''}`
        expect(formatRelativeTime(NOW - 70 * 24 * 60 * 60_000, keyed)).toBe('session.time.monthsAgo:2')
        expect(formatRelativeTime(NOW - 300 * 24 * 60 * 60_000, keyed)).toBe('session.time.monthsAgo:10')
    })

    it('returns almost-one-year for the final stretch under 365 days', () => {
        expect(formatRelativeTime(NOW - 340 * 24 * 60 * 60_000, t)).toBe('session.time.almostOneYearAgo')
        expect(formatRelativeTime(NOW - 364 * 24 * 60 * 60_000, t)).toBe('session.time.almostOneYearAgo')
    })

    it('falls back to the padded session-list date at >= 1 year', () => {
        const yearAgo = NOW - 400 * 24 * 60 * 60_000
        const out = formatRelativeTime(yearAgo, t)
        expect(out).toBe(formatSessionListDate(new Date(yearAgo)))
    })

    it('lands on the correct bucket at each exact threshold', () => {
        const keyed: TFunc = (key, params) => `${key}:${params?.n ?? ''}`
        expect(formatRelativeTime(NOW - 14 * 24 * 60 * 60_000, keyed)).toBe('session.time.weeksAgo:2')
        expect(formatRelativeTime(NOW - 60 * 24 * 60 * 60_000, keyed)).toBe('session.time.monthsAgo:2')
        expect(formatRelativeTime(NOW - 330 * 24 * 60 * 60_000, t)).toBe('session.time.almostOneYearAgo')
        const exactlyOneYearAgo = NOW - 365 * 24 * 60 * 60_000
        expect(formatRelativeTime(exactlyOneYearAgo, t)).toBe(formatSessionListDate(new Date(exactlyOneYearAgo)))
    })

    it('uses the padded date once a full year has passed', () => {
        vi.setSystemTime(new Date(2027, 6, 21, 12, 0))
        expect(formatRelativeTime(new Date(2026, 6, 7, 9, 0).getTime(), t)).toBe('2026/07/07')
    })

    it('treats Unix-second timestamps the same as ms (auto-detect)', () => {
        const secs = Math.floor((NOW - 30_000) / 1000)
        expect(formatRelativeTime(secs, t)).toBe('session.time.justNow')
    })

    it('returns null for non-finite values', () => {
        expect(formatRelativeTime(Number.NaN, t)).toBeNull()
        expect(formatRelativeTime(Number.POSITIVE_INFINITY, t)).toBeNull()
    })
})

describe('formatAbsoluteDateTime', () => {
    it('returns a non-null string for finite ms timestamps', () => {
        const out = formatAbsoluteDateTime(new Date('2026-06-13T17:00:00Z').getTime())
        expect(out).not.toBeNull()
        expect(typeof out).toBe('string')
    })

    it('returns null for non-finite values', () => {
        expect(formatAbsoluteDateTime(Number.NaN)).toBeNull()
        expect(formatAbsoluteDateTime(Number.POSITIVE_INFINITY)).toBeNull()
    })
})
