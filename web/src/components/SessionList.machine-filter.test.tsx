import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('@/hooks/useShowProjectGroups', () => ({ useShowProjectGroups: () => ({ showProjectGroups: true }) }))
import type { ReactNode } from 'react'
import type { SessionSummary, Machine } from '@/types/api'
import type { ProjectPreference } from '@/api/client'
import { I18nProvider } from '@/lib/i18n-context'
import { AppContextTestProvider } from '@/test/app-context'
import { ToastProvider } from '@/lib/toast-context'
import { SessionList, SessionListSearch } from './SessionList'

const SEARCH_LABEL = 'Search sessions (title, path, Agent, machine name, ID, and more)'
const SEARCH_PLACEHOLDER = 'Search title/path/Agent/machine/ID…'
const EXCLUDE_LABEL = 'Exclude'

afterEach(() => cleanup())

function makeSession(overrides: Partial<SessionSummary> & { id: string }): SessionSummary {
    return {
        active: false,
        thinking: false,
        activeAt: 0,
        updatedAt: 0,
        metadata: null,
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
        attachedJob: null,
        attachedJobUpdatedAt: 0,
        model: null,
        effort: null,
        ...overrides
    }
}

function renderWithProviders(children: ReactNode, projects?: ProjectPreference[]) {
    const queryClient = new QueryClient({
        defaultOptions: {
            queries: { retry: false },
            mutations: { retry: false },
        }
    })
    if (projects) queryClient.setQueryData(['project-preferences'], { projects })

    return render(children, { wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
            <ToastProvider>
                <I18nProvider>
                    <AppContextTestProvider>{children}</AppContextTestProvider>
                </I18nProvider>
            </ToastProvider>
        </QueryClientProvider>
    ) })
}

function makeMachine(overrides: Partial<Machine> & { id: string }): Machine {
    return {
        namespace: 'default',
        seq: 1,
        createdAt: 0,
        updatedAt: 0,
        active: true,
        activeAt: 0,
        metadata: null,
        metadataVersion: 0,
        runnerState: null,
        runnerStateVersion: 0,
        health: null,
        ...overrides
    }
}

function renderSessionList(
    sessions: SessionSummary[],
    machinesById?: Record<string, Machine>,
    machineLabelsById: Record<string, string> = { 'machine-1': 'Mint', 'machine-2': 'Teemo' },
    projects?: ProjectPreference[]
) {
    const list = (rows: SessionSummary[]) => (
        <SessionList
            sessions={rows}
            selectedSessionId={null}
            onSelect={vi.fn()}
            onNewSession={vi.fn()}
            onRefresh={vi.fn()}
            isLoading={false}
            renderHeader={false}
            api={null}
            machineLabelsById={machineLabelsById}
            machinesById={machinesById}
        />
    )
    const view = renderWithProviders(list(sessions), projects)
    return (rows: SessionSummary[]) => view.rerender(list(rows))
}

const multiMachineSessions = [
    makeSession({
        id: 'session-m1',
        updatedAt: 100,
        metadata: { path: '/work/hapi', machineId: 'machine-1', agentSessionId: 'thread-1' }
    }),
    makeSession({
        id: 'session-m2',
        updatedAt: 90,
        metadata: { path: '/work/docs', machineId: 'machine-2', agentSessionId: 'thread-2' }
    })
]

describe('SessionList machine filter', () => {
    beforeEach(() => {
        window.localStorage.clear()
    })

    it('filters by machine presence independently of the session activity', () => {
        window.localStorage.setItem('hapi-session-list-online-machines-only', 'true')
        renderSessionList([
            makeSession({ id: 'one', active: true, metadata: { name: 'Visible chat', path: '/work', machineId: 'one' } }),
            makeSession({ id: 'two', active: true, metadata: { name: 'Offline chat', path: '/work', machineId: 'two' } })
        ], { one: makeMachine({ id: 'one', active: true }), two: makeMachine({ id: 'two', active: false }) })
        expect(screen.getByText('Visible chat')).toBeInTheDocument()
        expect(screen.queryByText('Offline chat')).toBeNull()
        expect(screen.queryByRole('group', { name: 'Filter sessions by machine' })).toBeNull()
    })

    it('omits the single-machine summary while keeping sessions visible', () => {
        renderSessionList(
            [makeSession({
                id: 'session-1',
                updatedAt: 100,
                metadata: { path: '/work/hapi', machineId: 'machine-1', agentSessionId: 'thread-1' }
            })],
            { 'machine-1': makeMachine({ id: 'machine-1', health: { collectedAt: 100, cpuPercent: 12, memoryPercent: 88 } }) }
        )

        expect(screen.queryByText('Mint')).toBeNull()
        expect(screen.queryByText('CPU 12% · RAM 88%')).toBeNull()
        expect(screen.queryByRole('group', { name: 'Filter sessions by machine' })).toBeNull()
        expect(screen.getByTitle('/work/hapi')).toBeTruthy()
    })

    it('shows the filter bar and machine-suffixed group titles with multiple machines', () => {
        renderSessionList(multiMachineSessions)

        const filter = within(screen.getByRole('group', { name: 'Filter sessions by machine' }))
        expect(filter.getAllByRole('button', { pressed: false })).toHaveLength(2)
        expect(filter.queryByRole('button', { name: /^All/ })).toBeNull()
        expect(screen.getByText('hapi · Mint')).toBeTruthy()
        expect(screen.getByText('docs · Teemo')).toBeTruthy()
    })

    it('keeps project badges and group headings compact across machines', () => {
        const lenovo = { path: '/home/shandori/code', machineId: 'machine-1' }
        const r3 = { path: '/home/warlikelaux/code', machineId: 'machine-2' }
        renderSessionList([
            makeSession({ id: 'lenovo-active', active: true, metadata: { ...lenovo, name: 'LENOVO chat' } }),
            makeSession({ id: 'r3-active', active: true, metadata: { ...r3, name: 'R3 chat' } }),
            makeSession({ id: 'lenovo-inactive', metadata: { ...lenovo, name: 'LENOVO previous chat' } }),
            makeSession({ id: 'r3-inactive', metadata: { ...r3, name: 'R3 previous chat' } }),
        ], undefined, { 'machine-1': 'LENOVO', 'machine-2': 'R3' })

        for (const [label, { path }] of [['LENOVO', lenovo], ['R3', r3]] as const) {
            const row = within(screen.getByRole('button', { name: new RegExp(`^${label} chat`) }))
            const badge = row.getByTestId('session-project-label')
            expect(badge.textContent).toBe('code')
            expect(badge.parentElement).toHaveAttribute('title', `code — ${path} · ${label}`)
            expect(row.getByTestId('session-machine-label')).toHaveTextContent(label)
            expect(screen.getByText(`code · ${label}`)).toBeVisible()
        }
    })

    it('includes the distinguishing parent for different projects on the same machine', () => {
        renderSessionList([
            makeSession({ id: 'work', active: true, metadata: { name: 'Work chat', path: '/work/code', machineId: 'machine-1' } }),
            makeSession({ id: 'archive', active: true, metadata: { name: 'Archive chat', path: '/archive/code', machineId: 'machine-1' } }),
            makeSession({ id: 'remote', active: true, metadata: { name: 'Remote chat', path: '/home/user/code', machineId: 'machine-2' } }),
        ])

        for (const [name, path] of [['Work', 'work/code'], ['Archive', 'archive/code'], ['Remote', 'code']]) {
            const row = within(screen.getByRole('button', { name: new RegExp(`^${name} chat`) }))
            expect(row.getByTestId('session-project-label').textContent).toBe(path)
        }
    })

    it('applies a project alias to its machine when another machine has the same path', () => {
        const path = '/work/code'
        renderSessionList([
            makeSession({ id: 'mint', active: true, metadata: { name: 'Mint chat', path, machineId: 'machine-1' } }),
            makeSession({ id: 'teemo', active: true, metadata: { name: 'Teemo chat', path, machineId: 'machine-2' } }),
        ], undefined, undefined, [
            { machineId: 'machine-1', path, alias: 'Work projects', section: 'auto', priority: false, isDefault: false },
        ])

        const mint = within(screen.getByRole('button', { name: /^Mint chat/ }))
        const teemo = within(screen.getByRole('button', { name: /^Teemo chat/ }))
        expect(mint.getByTestId('session-project-label').textContent).toBe('Work projects')
        expect(mint.getByTestId('session-project-label')).toHaveAttribute('title', `Work projects — ${path}`)
        expect(teemo.getByTestId('session-project-label').textContent).toBe('code')
    })

    it('shows each machine alias beside the project in All and hides it when filtered', () => {
        renderSessionList([
            makeSession({
                id: 'mint-chat', active: true, updatedAt: 100,
                metadata: { name: 'API chat', path: '/work/api', machineId: 'machine-1' }
            }),
            makeSession({
                id: 'teemo-chat', active: true, globalPinned: true, updatedAt: 90,
                metadata: { name: 'Web chat', path: '/work/web', machineId: 'machine-2' }
            })
        ])

        const apiRow = within(screen.getByRole('button', { name: /API chat/ }))
        const webRow = within(screen.getByRole('button', { name: /Web chat/ }))
        expect(apiRow.getByTestId('session-machine-label')).toHaveTextContent('Mint')
        expect(webRow.getByTestId('session-machine-label')).toHaveTextContent('Teemo')
        expect(webRow.getByTestId('session-project-label').nextElementSibling).toBe(webRow.getByTestId('session-machine-label'))

        fireEvent.click(screen.getByRole('button', { name: /^Teemo / }))
        expect(screen.queryByRole('button', { name: /API chat/ })).toBeNull()
        expect(webRow.queryByTestId('session-machine-label')).toBeNull()

        fireEvent.click(screen.getByRole('button', { name: /^Teemo /, pressed: true }))
        expect(webRow.getByTestId('session-machine-label')).toHaveTextContent('Teemo')
    })

    it('does not count sessions without a machine as another machine for row labels', () => {
        renderSessionList([
            makeSession({
                id: 'known-machine', active: true, updatedAt: 100,
                metadata: { name: 'Known machine chat', path: '/work/api', machineId: 'machine-1' }
            }),
            makeSession({
                id: 'unknown-machine', active: true, updatedAt: 90,
                metadata: { name: 'Unknown machine chat', path: '/work/web' }
            })
        ])

        expect(screen.getByRole('button', { name: /^Mint 1 / })).toBeVisible()
        expect(screen.queryByTestId('session-machine-label')).toBeNull()
    })

    it('uses the same decorative device icons in row labels and machine filters', () => {
        const machines = [
            { label: 'MAIN', device: 'laptop' },
            { label: 'LENOVO', device: 'laptop' },
            { label: 'R3', device: 'mini-pc' },
            { label: 'Another machine with a long alias', device: null },
        ]
        renderSessionList(machines.map(({ label }, index) => makeSession({
            id: `chat-${index}`,
            active: true,
            updatedAt: 100 - index,
            metadata: { name: `Chat ${index}`, path: '/work/hapi', machineId: `machine-${index}` },
        })), undefined, Object.fromEntries(machines.map(({ label }, index) => [`machine-${index}`, label])))

        const filter = within(screen.getByRole('group', { name: 'Filter sessions by machine' }))
        machines.forEach(({ label, device }, index) => {
            const chip = filter.getByRole('button', { name: `${label} 1 Working + active` })
            const row = within(screen.getByRole('button', { name: new RegExp(`^Chat ${index}`) }))
            const rowLabel = row.getByTestId('session-machine-label')
            expect(rowLabel).toHaveTextContent(label)

            for (const container of [chip, rowLabel]) {
                const icon = container.querySelector('[data-machine-device]')
                if (device) {
                    expect(icon).toHaveAttribute('data-machine-device', device)
                    expect(icon).toHaveAttribute('aria-hidden', 'true')
                } else {
                    expect(icon).toBeNull()
                }
            }
            expect(rowLabel.querySelector('svg')).toBeNull()
        })
    })

    it('filters directory groups when a machine chip is selected', () => {
        renderSessionList(multiMachineSessions)

        fireEvent.click(screen.getByRole('button', { name: /^Teemo / }))

        expect(screen.queryByTitle('/work/hapi')).toBeNull()
        const docsGroupTitle = screen.getByTitle('/work/docs')
        // Suffix disappears once a single machine is selected
        expect(docsGroupTitle).toHaveTextContent('docs')
        expect(docsGroupTitle).not.toHaveTextContent('Teemo')
        expect(window.localStorage.getItem('hapi-session-list-machine-filter')).toBe('machine-2')
    })

    it('toggles both machines and switches directly between them', () => {
        renderSessionList(multiMachineSessions)

        const storageKey = 'hapi-session-list-machine-filter'
        const mint = screen.getByRole('button', { name: /^Mint 0 / })
        const teemo = screen.getByRole('button', { name: /^Teemo 0 / })
        const visibleProjects = () => [
            screen.queryByTitle('/work/hapi') !== null,
            screen.queryByTitle('/work/docs') !== null,
        ]

        expect(visibleProjects()).toEqual([true, true])
        fireEvent.click(mint)
        expect(visibleProjects()).toEqual([true, false])
        fireEvent.click(mint)
        expect(visibleProjects()).toEqual([true, true])
        expect(window.localStorage.getItem(storageKey)).toBeNull()
        fireEvent.click(mint)
        fireEvent.click(teemo)
        expect(mint).toHaveAttribute('aria-pressed', 'false')
        expect(teemo).toHaveAttribute('aria-pressed', 'true')
        expect(visibleProjects()).toEqual([false, true])
        expect(window.localStorage.getItem(storageKey)).toBe('machine-2')
        fireEvent.click(teemo)
        expect(visibleProjects()).toEqual([true, true])
        expect(window.localStorage.getItem(storageKey)).toBeNull()
    })

    it('counts the Working and Active sections per machine as sessions change', () => {
        const worker = makeSession({
            id: 'worker', active: true, backgroundTaskCount: 1,
            metadata: { name: 'Worker chat', path: '/work/hapi', machineId: 'machine-1' },
        })
        const active = makeSession({
            id: 'active', active: true,
            metadata: { name: 'Ready chat', path: '/work/hapi', machineId: 'machine-1' },
        })
        const parked = makeSession({
            id: 'parked', active: true,
            metadata: { name: 'Parked chat', path: '/work/hapi', machineId: 'machine-1', lifecycleState: 'parked' },
        })
        const pinned = makeSession({
            id: 'pinned', active: true, globalPinned: true,
            metadata: { name: 'Pinned chat', path: '/work/hapi', machineId: 'machine-1' },
        })
        const sessions = [...multiMachineSessions, worker, active, parked, pinned]
        const update = renderSessionList(sessions)
        const filter = within(screen.getByRole('group', { name: 'Filter sessions by machine' }))

        expect(filter.getByRole('button', { name: /^Teemo 0 / })).toBeVisible()
        fireEvent.click(filter.getByRole('button', { name: /^Mint 2 / }))
        expect(screen.getByTitle('Working sessions')).toHaveTextContent('(1)')
        expect(screen.getByTitle('Active sessions')).toHaveTextContent('(1)')

        update(sessions.map(session => session.id === worker.id
            ? { ...worker, active: false, backgroundTaskCount: 0 }
            : session.id === active.id ? { ...active, thinking: true } : session))
        expect(filter.getByRole('button', { name: /^Mint 1 /, pressed: true })).toBeVisible()
        expect(screen.getByTitle('Working sessions')).toHaveTextContent('(1)')
        expect(screen.queryByTitle('Active sessions')).toBeNull()

        fireEvent.click(screen.getByRole('button', { name: SEARCH_LABEL }))
        fireEvent.change(screen.getByPlaceholderText(SEARCH_PLACEHOLDER), { target: { value: 'parked' } })
        expect(filter.getByRole('button', { name: /^Mint 0 /, pressed: true })).toBeVisible()
        expect(screen.queryByTitle('Working sessions')).toBeNull()
        expect(screen.getByRole('button', { name: /Parked chat/ })).toBeVisible()
    })

    it('falls back to All when the persisted machine no longer has sessions', () => {
        window.localStorage.setItem('hapi-session-list-machine-filter', 'gone-machine')
        renderSessionList(multiMachineSessions)

        expect(screen.getByTitle('/work/hapi')).toBeTruthy()
        expect(screen.getByTitle('/work/docs')).toBeTruthy()
        expect(within(screen.getByRole('group', { name: 'Filter sessions by machine' })).queryByRole('button', { pressed: true })).toBeNull()
    })

    it('shows an empty state when the search only matches sessions on another machine', () => {
        renderSessionList([
            makeSession({
                id: 'session-alpha',
                updatedAt: 100,
                metadata: { path: '/work/hapi', machineId: 'machine-1', agentSessionId: 'thread-1', name: 'Alpha task' }
            }),
            makeSession({
                id: 'session-beta',
                updatedAt: 90,
                metadata: { path: '/work/docs', machineId: 'machine-2', agentSessionId: 'thread-2', name: 'Beta task' }
            })
        ])

        fireEvent.click(screen.getByRole('button', { name: SEARCH_LABEL }))
        fireEvent.change(screen.getByPlaceholderText(SEARCH_PLACEHOLDER), { target: { value: 'alpha' } })
        fireEvent.click(screen.getByRole('button', { name: /^Teemo / }))

        expect(screen.getByText('No sessions match your filters.')).toBeTruthy()
        expect(screen.queryByTitle('/work/hapi')).toBeNull()
        expect(screen.queryByTitle('/work/docs')).toBeNull()
    })

    it('uses the exclusion toggle to hide matching sessions', () => {
        renderSessionList([
            makeSession({
                id: 'session-match',
                updatedAt: 100,
                metadata: { path: '/work/archive', machineId: 'machine-1', name: 'Archive task' }
            }),
            makeSession({
                id: 'session-keep',
                updatedAt: 90,
                metadata: { path: '/work/hapi', machineId: 'machine-1', name: 'Current task' }
            })
        ])

        fireEvent.click(screen.getByRole('button', { name: SEARCH_LABEL }))
        const exclude = screen.getByRole('button', { name: EXCLUDE_LABEL })
        expect(exclude).toHaveAttribute('aria-pressed', 'false')
        fireEvent.click(exclude)
        expect(exclude).toHaveAttribute('aria-pressed', 'true')
        expect(screen.getByTitle('/work/archive')).toBeTruthy()
        expect(screen.getByTitle('/work/hapi')).toBeTruthy()

        fireEvent.change(screen.getByPlaceholderText(SEARCH_PLACEHOLDER), { target: { value: 'archive' } })

        expect(screen.queryByTitle('/work/archive')).toBeNull()
        expect(screen.getByTitle('/work/hapi')).toBeTruthy()
    })

    it('keeps the reusable search component inclusion-only without the mode callback', () => {
        renderWithProviders(
            <SessionListSearch
                value=""
                onChange={vi.fn()}
                expanded
                onExpandedChange={vi.fn()}
            />
        )

        expect(screen.queryByRole('button', { name: EXCLUDE_LABEL })).toBeNull()
    })

    it('returns focus to the input so an outside blur still collapses search', () => {
        renderSessionList([
            makeSession({
                id: 'session-focus',
                updatedAt: 100,
                metadata: { path: '/work/focus', machineId: 'machine-1', name: 'Focus test' }
            })
        ])

        fireEvent.click(screen.getByRole('button', { name: SEARCH_LABEL }))
        const input = screen.getByPlaceholderText(SEARCH_PLACEHOLDER)
        fireEvent.click(screen.getByRole('button', { name: EXCLUDE_LABEL }))

        expect(input).toHaveFocus()
        fireEvent.blur(input, { relatedTarget: document.body })

        expect(screen.queryByPlaceholderText(SEARCH_PLACEHOLDER)).toBeNull()
        expect(screen.getByRole('button', { name: SEARCH_LABEL })).toBeTruthy()
    })

})
