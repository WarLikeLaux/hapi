import { describe, expect, it } from 'vitest'
import type { SessionSummary } from '@/types/api'
import { getProjectPaths, WORK_PROJECT_PATHS_LIMIT } from './useProjectPaths'

function session(
    id: string,
    path: string,
    overrides: Partial<SessionSummary> = {}
): SessionSummary {
    return {
        id,
        active: false,
        thinking: false,
        activeAt: 0,
        updatedAt: 0,
        metadata: { path, machineId: 'm1', ...overrides.metadata },
        metadataVersion: 0,
        agentStateVersion: 0,
        todosUpdatedAt: 0,
        todoProgress: null,
        pendingRequestsCount: 0,
        pendingRequestKinds: [],
        pendingRequests: [],
        backgroundTaskCount: 0,
        futureScheduledMessageCount: 0,
        nextScheduledAt: null,
        model: null,
        effort: null,
        ...overrides,
    } as SessionSummary
}

describe('getProjectPaths', () => {
    it('keeps managed paths without sessions and prioritizes them within their chosen lists', () => {
        const sessions = [session('a', '/code/corp', { lastUserMessageAt: 100 }), session('b', '/code/corp'), session('c', '/code/corp'),
            session('d', '/code/recent', { lastUserMessageAt: 200 }), session('e', '/code/recent'), session('f', '/code/recent')]
        const base = { machineId: 'm1', alias: null, priority: true, isDefault: false } as const
        expect(getProjectPaths(sessions, 'm1', { workAliases: ['corp'], projects: [
            { ...base, path: '/code/personal', section: 'work' },
            { ...base, path: '/code/other', section: 'recent' },
        ] })).toEqual({ workPaths: ['/code/personal', '/code/corp'], recentPaths: ['/code/other', '/code/recent'] })
    })

    it('keeps manual order within each pin group ahead of session counts and activity', () => {
        const base = { machineId: 'm1', alias: null, priority: false, section: 'work', isDefault: false } as const
        const projects = [
            { ...base, path: '/pin', priority: true },
            { ...base, path: '/first', priority: true, manualOrder: 1 },
            { ...base, path: '/quiet', manualOrder: 0 },
            { ...base, path: '/busy' },
            { ...base, path: '/recent', section: 'recent' as const, manualOrder: 0 },
        ]
        expect(getProjectPaths([session('a', '/quiet'), session('b', '/busy'), session('c', '/busy'),
            session('d', '/recent'), session('e', '/new', { lastUserMessageAt: Date.now() })], 'm1', { projects }))
            .toEqual({ workPaths: ['/first', '/pin', '/quiet', '/busy'], recentPaths: ['/recent', '/new'] })
    })

    it('omits a hidden project even if its sessions would normally qualify', () => {
        const sessions = [session('a', '/code/hidden'), session('b', '/code/hidden'), session('c', '/code/hidden')]
        expect(getProjectPaths(sessions, 'm1', { projects: [{ machineId: 'm1', path: '/code/hidden', alias: null, section: 'auto', priority: false, isDefault: false, hidden: true }] })).toEqual({ workPaths: [], recentPaths: [] })
    })

    it('returns empty arrays when no machine is selected', () => {
        const sessions = [session('a', '/repo/x', { lastUserMessageAt: 100 })]
        expect(getProjectPaths(sessions, null)).toEqual({ workPaths: [], recentPaths: [] })
    })

    it('keeps saved paths after the last chat and drops unsaved ones', () => {
        const path = '/repo/moved'
        const sessions = [session('first', path)]
        expect(getProjectPaths(sessions, 'm1').recentPaths).toEqual([path])
        expect(getProjectPaths([], 'm1').recentPaths).toEqual([])

        const saved = { machineId: 'm1', path, alias: 'Moved', section: 'recent', priority: false, isDefault: true } as const
        expect(getProjectPaths(sessions, 'm1', { projects: [saved] }).recentPaths).toEqual([path])
        expect(getProjectPaths([], 'm1', { projects: [saved] }).recentPaths).toEqual([path])
        expect(getProjectPaths([], 'm1', { projects: [{ ...saved, priority: true }] }).recentPaths).toEqual([path])
        expect(getProjectPaths(sessions, 'm1', { projects: [{ ...saved, priority: true, isDefault: false, hidden: true }] }).recentPaths).toEqual([])
    })

    it('keeps visible unpinned shortcuts beyond the work limit and resolves auto even without history', () => {
        const base = { machineId: 'm1', alias: null, priority: false, section: 'auto', isDefault: false } as const
        expect(getProjectPaths([], 'm1', {
            workAliases: ['corp'],
            projectOverrides: { '/code/override': 'work' },
            projects: [
                { ...base, path: '/code/panel', section: 'work' },
                { ...base, path: '/code/corp', section: 'recent' },
                { ...base, path: '/code/corp-api' },
                { ...base, path: '/code/override' },
                { ...base, path: '/code/studrabot' },
                { ...base, path: '/code/hidden', hidden: true },
                { ...base, path: '/code/other', machineId: 'm2' },
            ],
        }, 1)).toEqual({
            workPaths: ['/code/panel', '/code/corp-api', '/code/override'],
            recentPaths: ['/code/corp', '/code/studrabot'],
        })
    })

    it('splits paths by work classification using the work alias list', () => {
        const sessions = [
            session('a', '/code/corp-api', { lastUserMessageAt: 100 }),
            session('a2', '/code/corp-api', { lastUserMessageAt: 110 }),
            session('a3', '/code/corp-api', { lastUserMessageAt: 120 }),
            session('b', '/code/side-thing', { lastUserMessageAt: 200 }),
            session('b2', '/code/side-thing', { lastUserMessageAt: 210 }),
            session('b3', '/code/side-thing', { lastUserMessageAt: 220 }),
        ]
        const result = getProjectPaths(
            sessions,
            'm1',
            { workAliases: ['corp'] }
        )
        expect(result.workPaths).toContain('/code/corp-api')
        expect(result.recentPaths).toContain('/code/side-thing')
        expect(result.workPaths).not.toContain('/code/side-thing')
        expect(result.recentPaths).not.toContain('/code/corp-api')
    })

    it('orders work paths by lifetime session count (most sessions first)', () => {
        const sessions = [
            // /code/heavy has 5 sessions — should win despite older activity.
            session('h1', '/code/heavy', { lastUserMessageAt: 50 }),
            session('h2', '/code/heavy', { lastUserMessageAt: 55 }),
            session('h3', '/code/heavy', { lastUserMessageAt: 60 }),
            session('h4', '/code/heavy', { lastUserMessageAt: 65 }),
            session('h5', '/code/heavy', { lastUserMessageAt: 70 }),
            // /code/light has 3 sessions but newer activity.
            session('l1', '/code/light', { lastUserMessageAt: 300 }),
            session('l2', '/code/light', { lastUserMessageAt: 310 }),
            session('l3', '/code/light', { lastUserMessageAt: 320 }),
        ]
        const { workPaths } = getProjectPaths(sessions, 'm1', { workAliases: ['heavy', 'light'] })
        expect(workPaths).toEqual(['/code/heavy', '/code/light'])
    })

    it('orders recent paths by the most recent session activity', () => {
        const sessions = [
            session('a', '/code/old', { lastUserMessageAt: 100 }),
            session('a2', '/code/old', { lastUserMessageAt: 105 }),
            session('a3', '/code/old', { lastUserMessageAt: 110 }),
            session('b', '/code/new', { lastUserMessageAt: 300 }),
            session('b2', '/code/new', { lastUserMessageAt: 310 }),
            session('b3', '/code/new', { lastUserMessageAt: 320 }),
        ]
        const { recentPaths } = getProjectPaths(sessions, 'm1')
        expect(recentPaths).toEqual(['/code/new', '/code/old'])
    })

    it('breaks session-count ties in work paths by the most recent activity', () => {
        const sessions = [
            session('a', '/code/stale', { lastUserMessageAt: 50 }),
            session('a2', '/code/stale', { lastUserMessageAt: 55 }),
            session('a3', '/code/stale', { lastUserMessageAt: 60 }),
            session('b', '/code/fresh', { lastUserMessageAt: 200 }),
            session('b2', '/code/fresh', { lastUserMessageAt: 205 }),
            session('b3', '/code/fresh', { lastUserMessageAt: 210 }),
        ]
        const { workPaths } = getProjectPaths(sessions, 'm1', { workAliases: ['stale', 'fresh'] })
        expect(workPaths).toEqual(['/code/fresh', '/code/stale'])
    })

    it('caps working projects while keeping recent projects available for responsive layout', () => {
        const sessions: SessionSummary[] = []
        // 12 work paths and 12 non-work paths, each with exactly 3 sessions.
        // Use letter-only suffixes so the TICKET_PATTERN heuristic does not
        // re-classify the side paths as work.
        const letters = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot',
            'golf', 'hotel', 'india', 'juliet', 'kilo', 'lima']
        for (let i = 0; i < 12; i += 1) {
            const path = `/code/corp-${letters[i]}`
            for (let j = 1; j <= 3; j += 1) {
                sessions.push(session(`${path}-${j}`, path, { lastUserMessageAt: i * 10 + j }))
            }
        }
        for (let i = 0; i < 12; i += 1) {
            const path = `/code/side-${letters[i]}`
            for (let j = 1; j <= 3; j += 1) {
                sessions.push(session(`${path}-${j}`, path, { lastUserMessageAt: i * 10 + j }))
            }
        }
        const { workPaths, recentPaths } = getProjectPaths(
            sessions,
            'm1',
            { workAliases: ['corp'] }
        )
        expect(workPaths).toHaveLength(WORK_PROJECT_PATHS_LIMIT)
        expect(recentPaths).toHaveLength(12)
    })

    it('ignores sessions from other machines', () => {
        const sessions = [
            session('a', '/code/x', { metadata: { path: '/code/x', machineId: 'm2' }, lastUserMessageAt: 100 }),
            session('b', '/code/x', { metadata: { path: '/code/x', machineId: 'm2' }, lastUserMessageAt: 200 }),
            session('c', '/code/x', { metadata: { path: '/code/x', machineId: 'm2' }, lastUserMessageAt: 300 }),
        ]
        expect(getProjectPaths(sessions, 'm1')).toEqual({ workPaths: [], recentPaths: [] })
    })

    it('applies projectOverrides before falling back to the alias heuristic', () => {
        const sessions = [
            session('a', '/code/side', { lastUserMessageAt: 100 }),
            session('b', '/code/side', { lastUserMessageAt: 110 }),
            session('c', '/code/side', { lastUserMessageAt: 120 }),
        ]
        const result = getProjectPaths(sessions, 'm1', {
            workAliases: ['corp'],
            projectOverrides: { '/code/side': 'work' },
        })
        expect(result.workPaths).toEqual(['/code/side'])
        expect(result.recentPaths).toEqual([])
    })

})
