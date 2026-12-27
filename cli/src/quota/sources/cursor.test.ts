import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { collectCursorQuota, parseCursorUsage, cursorAuthPaths } from './cursor'

const state = vi.hoisted(() => ({ home: '' }))
vi.mock('node:os', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:os')>()
    return { ...actual, homedir: () => state.home || actual.homedir() }
})

const NOW_SEC = 1_700_000_000
const CYCLE_END_MS = 1_700_200_000_000

describe('cursorAuthPaths', () => {
    it('uses the platform config location', () => {
        // The switch reads the live platform, so only the current branch is asserted.
        const expected = process.platform === 'darwin'
            ? join('/h', '.cursor', 'auth.json')
            : process.platform === 'win32'
                ? join('/h', 'AppData', 'Roaming', 'Cursor', 'auth.json')
                : join('/h', '.config', 'cursor', 'auth.json')
        expect(cursorAuthPaths({}, '/h')).toEqual([expected])
    })
})

describe('parseCursorUsage', () => {
    it('uses the entire seven-day cycle even when only hours remain', () => {
        expect(parseCursorUsage({
            billingCycleStart: '1798195731916', billingCycleEnd: '1798800531916',
            planUsage: { autoPercentUsed: 0.3900325 }
        }, 1798796931)).toEqual({
            source: 'cursor:weekly', usedPercent: 0.39, weightedPercent: 0.39,
            resetsAt: 1798800531, measuredAt: 1798796931
        })
    })

    it.each([28, 29, 30, 31])('keeps a %i-day period monthly even in its final week', (days) => {
        expect(parseCursorUsage({
            billingCycleStart: CYCLE_END_MS - days * 86_400_000, billingCycleEnd: CYCLE_END_MS,
            planUsage: { limit: 2000, remaining: 500 }
        }, NOW_SEC)).toMatchObject({ source: 'cursor:monthly', usedPercent: 75 })
    })

    it.each([undefined, 'invalid', CYCLE_END_MS - 14 * 86_400_000])('does not guess a period from start %s', (start) => {
        expect(parseCursorUsage({
            billingCycleStart: start, billingCycleEnd: CYCLE_END_MS, planUsage: { autoPercentUsed: 15 }
        }, NOW_SEC)).toMatchObject({ source: 'cursor', usedPercent: 15, resetsAt: CYCLE_END_MS / 1000 })
    })

    it('sends the raw percent from cents math', () => {
        expect(parseCursorUsage({
            billingCycleEnd: String(CYCLE_END_MS),
            planUsage: { limit: 2000, remaining: 500 }
        }, NOW_SEC)).toEqual({
            source: 'cursor',
            usedPercent: 75,
            usedCents: 1500,
            limitCents: 2000,
            resetsAt: CYCLE_END_MS / 1000,
            measuredAt: NOW_SEC
        })
    })

    it('calculates used cents from totalSpend when remaining is absent', () => {
        expect(parseCursorUsage({
            billingCycleEnd: String(CYCLE_END_MS),
            planUsage: { limit: 2000, totalSpend: 323 }
        }, NOW_SEC)).toEqual({
            source: 'cursor',
            usedPercent: 16.15,
            usedCents: 323,
            limitCents: 2000,
            resetsAt: CYCLE_END_MS / 1000,
            measuredAt: NOW_SEC
        })
    })

    it('matches user response with autoPercentUsed pool percentage', () => {
        expect(parseCursorUsage({
            billingCycleEnd: '1792523976000',
            planUsage: {
                totalSpend: 323,
                includedSpend: 323,
                remaining: 1677,
                limit: 2000,
                autoPercentUsed: 0.7177777777777777,
                totalPercentUsed: 0.6835978835978836
            }
        }, NOW_SEC)).toEqual({
            source: 'cursor',
            usedPercent: 0.72,
            weightedPercent: 0.72,
            usedCents: 323,
            limitCents: 2000,
            resetsAt: 1792523976,
            measuredAt: NOW_SEC
        })
    })

    it('omits cents fields in the percent fallback', () => {
        const quotaWindow = parseCursorUsage({ billingCycleEnd: '0', planUsage: { autoPercentUsed: 30 } }, NOW_SEC)
        expect(quotaWindow).toEqual({ source: 'cursor', usedPercent: 30, weightedPercent: 30, resetsAt: null, measuredAt: NOW_SEC })
        expect(quotaWindow?.usedCents).toBeUndefined()
        expect(quotaWindow?.limitCents).toBeUndefined()
    })

    it('treats the unlimited sentinel as unusable cents data', () => {
        const quotaWindow = parseCursorUsage({ planUsage: { limit: 2147483647, remaining: 1, autoPercentUsed: 10 } }, NOW_SEC)
        expect(quotaWindow?.usedPercent).toBe(10)
    })

    it('returns null on malformed payloads', () => {
        expect(parseCursorUsage(null, NOW_SEC)).toBeNull()
        expect(parseCursorUsage({}, NOW_SEC)).toBeNull()
        expect(parseCursorUsage({ planUsage: {} }, NOW_SEC)).toBeNull()
        expect(parseCursorUsage({ planUsage: { totalPercentUsed: 150 } }, NOW_SEC)).toBeNull()
    })
})

describe('collectCursorQuota', () => {
    it('follows CLI removal and return without deleting saved credentials or inventing quota', async () => {
        const directory = mkdtempSync(join(tmpdir(), 'hapi-cursor-quota-'))
        state.home = directory
        const env = { PATH: directory, APPDATA: directory }
        const executable = join(directory, process.platform === 'win32' ? 'agent.EXE' : 'agent')
        const authPath = cursorAuthPaths(env)[0]!
        const auth = JSON.stringify({ accessToken: 'test-cursor-token' })
        mkdirSync(dirname(authPath), { recursive: true })
        writeFileSync(authPath, auth)
        const install = () => {
            writeFileSync(executable, '#!/bin/sh\nexit 0\n')
            chmodSync(executable, 0o755)
        }
        const fetchMock = vi.fn().mockImplementation(async () => new Response(JSON.stringify({
            billingCycleStart: CYCLE_END_MS - 7 * 86_400_000, billingCycleEnd: String(CYCLE_END_MS), planUsage: { autoPercentUsed: 0 }
        })))
        vi.stubGlobal('fetch', fetchMock)
        try {
            install()
            expect(await collectCursorQuota(NOW_SEC, env)).toEqual({
                kind: 'ok', windows: [{ source: 'cursor:weekly', usedPercent: 0,
                    weightedPercent: 0, resetsAt: CYCLE_END_MS / 1000, measuredAt: NOW_SEC }]
            })
            rmSync(executable)
            fetchMock.mockClear()
            expect(await collectCursorQuota(NOW_SEC + 300, env)).toEqual({ kind: 'skipped' })
            expect(fetchMock).not.toHaveBeenCalled()
            expect(readFileSync(authPath, 'utf8')).toBe(auth)

            install()
            fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ planUsage: { autoPercentUsed: 27 } })))
            expect(await collectCursorQuota(NOW_SEC + 600, env)).toEqual({
                kind: 'ok', windows: [{ source: 'cursor', usedPercent: 27,
                    weightedPercent: 27, resetsAt: null, measuredAt: NOW_SEC + 600 }]
            })

            fetchMock.mockImplementationOnce(async () => {
                rmSync(executable)
                return new Response(JSON.stringify({ planUsage: { autoPercentUsed: 0 } }))
            })
            expect(await collectCursorQuota(NOW_SEC + 900, env)).toEqual({ kind: 'skipped' })
        } finally {
            vi.unstubAllGlobals()
            state.home = ''
            rmSync(directory, { recursive: true, force: true })
        }
    })
})
