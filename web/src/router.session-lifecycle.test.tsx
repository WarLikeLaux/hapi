import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, Outlet, RouterProvider } from '@tanstack/react-router'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toSessionSummary, type Session, type SessionGroup } from '@hapi/protocol'
import type { ApiClient } from '@/api/client'
import { AppContextProvider } from '@/lib/app-context'
import { I18nProvider } from '@/lib/i18n-context'
import { queryKeys } from '@/lib/query-keys'
import { ToastProvider, useToast } from '@/lib/toast-context'
import { createAppRouter } from './router'

vi.mock('@/App', () => ({ App: () => <Outlet /> }))
vi.mock('@/routes/sessions/terminal', () => ({ default: () => null }))
vi.mock('@/components/SessionChat', async () => {
    const { SessionHeader } = await import('@/components/SessionHeader')
    return { SessionChat: ({ session, api }: { session: Session; api: ApiClient }) =>
        <SessionHeader session={session} api={api} onBack={() => {}} /> }
})

beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn()
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})
afterEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
})

function Toasts() {
    return <>{useToast().toasts.map(toast => <p role="status" key={toast.id}>{toast.title} {toast.body}</p>)}</>
}

function mount(grouped: boolean) {
    const now = Date.now()
    const sessions: Session[] = ['worker', 'coordinator'].map(id => ({
        id, namespace: 'default', seq: 0, createdAt: now, updatedAt: now, active: true, activeAt: now,
        metadata: { name: id, path: '/repo', host: 'test', flavor: 'codex', lifecycleState: 'running' },
        metadataVersion: 1, agentState: null, agentStateVersion: 0, thinking: false, thinkingAt: 0,
        model: null, modelReasoningEffort: null, effort: null, serviceTier: null,
        hasConversationContent: true,
    }))
    const groups: SessionGroup[] = grouped ? [{
        id: 'group', name: 'Workspace', closed: false, parked: false, version: 1, updatedAt: now,
        members: [{ sessionId: 'coordinator', pinned: true }, { sessionId: 'worker', pinned: false }],
    }] : []
    let succeed!: () => void
    let fail!: (error: Error) => void
    const pending = new Promise<void>((resolve, reject) => { succeed = resolve; fail = reject })
    const api = {
        archiveSession: vi.fn(async () => {
            await pending
            sessions[0] = { ...sessions[0], active: false, metadata: { ...sessions[0].metadata!, lifecycleState: 'archived' } }
        }),
        parkSession: vi.fn(async () => {
            await pending
            sessions[0] = { ...sessions[0], active: false, metadata: { ...sessions[0].metadata!, lifecycleState: 'parked' } }
        }),
        getSession: async (id: string) => ({ session: sessions.find(session => session.id === id) }),
        getGroups: async () => ({ groups }),
        getSessions: async () => ({ sessions: sessions.map(session => toSessionSummary(session)) }),
        getMachines: async () => ({ machines: [] }),
        getMessages: async () => ({ messages: [], page: { direction: 'latest', hasMore: false } }),
        getScratchlist: async () => ({ entries: [] }),
        getFeatures: async () => ({ githubPrAwareness: { enabled: false } }),
    }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const history = createMemoryHistory({ initialEntries: ['/sessions/worker'] })
    const router = createAppRouter(history, '/')
    render(<QueryClientProvider client={client}><ToastProvider><I18nProvider>
        <AppContextProvider value={{ api: api as unknown as ApiClient, token: '', baseUrl: 'http://lifecycle.test' }}>
            <RouterProvider router={router} />
            <Toasts />
        </AppContextProvider>
    </I18nProvider></ToastProvider></QueryClientProvider>)
    return {
        api, history, succeed, fail,
        refreshList: async () => client.setQueryData(queryKeys.sessions, await api.getSessions()),
    }
}

async function confirmAction(action: 'Stop session' | 'Park session') {
    fireEvent.click(await screen.findByTitle('More actions'))
    fireEvent.click(screen.getByRole('menuitem', { name: action }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: action }))
}

it('hides the stopped tab during a pending request and restores it on failure without taking focus back', async () => {
    const { api, history, fail, refreshList } = mount(true)
    await screen.findByRole('tab', { name: /^worker/ })
    await confirmAction('Stop session')
    await waitFor(() => expect(api.archiveSession).toHaveBeenCalledWith('worker'))
    await waitFor(() => expect(history.location.pathname).toBe('/sessions/coordinator'))
    expect(screen.queryByRole('tab', { name: /^worker/ })).not.toBeInTheDocument()
    await act(refreshList)
    expect(screen.queryByRole('tab', { name: /^worker/ })).not.toBeInTheDocument()

    await act(() => fail(new Error('Runner is offline')))
    expect(await screen.findByRole('tab', { name: /^worker/ })).toBeVisible()
    expect(await screen.findByText(/Runner is offline/)).toBeVisible()
    expect(history.location.pathname).toBe('/sessions/coordinator')
})

it('returns from a standalone chat to the list immediately and keeps confirmed archives in history', async () => {
    const { api, history, succeed } = mount(false)
    await confirmAction('Stop session')
    await waitFor(() => expect(api.archiveSession).toHaveBeenCalledWith('worker'))
    await waitFor(() => expect(history.location.pathname).toBe('/sessions'))
    const active = within(screen.getByRole('region', { name: 'Active sessions' }))
    expect(active.queryByText('worker')).not.toBeInTheDocument()
    expect(active.getByText('coordinator')).toBeVisible()

    await act(succeed)
    const historyToggle = await screen.findByRole('button', { name: 'Toggle recent history' })
    if (historyToggle.getAttribute('aria-expanded') === 'false') fireEvent.click(historyToggle)
    expect(await within(historyToggle.parentElement!).findByText('worker')).toBeVisible()
})

it.each(['confirmed', 'failed'] as const)(
    'moves a session to Parked before the request returns (%s)',
    async outcome => {
        const { api, history, succeed, fail, refreshList } = mount(false)
        const active = within(await screen.findByRole('region', { name: 'Active sessions' }))
        expect(active.getByText('worker')).toBeVisible()
        await confirmAction('Park session')
        await waitFor(() => expect(api.parkSession).toHaveBeenCalledWith('worker'))
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        const parked = within(await screen.findByRole('region', { name: 'Parked' }))
        expect(parked.getByRole('button', { name: /worker.*Parking…/ })).toBeVisible()
        expect(active.queryByText('worker')).not.toBeInTheDocument()
        expect(history.location.pathname).toBe('/sessions/worker')

        await act(refreshList)
        expect(parked.getByText('worker')).toBeVisible()
        expect(active.queryByText('worker')).not.toBeInTheDocument()

        if (outcome === 'confirmed') {
            await act(succeed)
            await waitFor(() => expect(parked.queryByText('Parking…')).not.toBeInTheDocument())
            expect(parked.getByText('worker')).toBeVisible()
        } else {
            await act(() => fail(new Error('Runner is offline')))
            expect(await active.findByText('worker')).toBeVisible()
            expect(screen.queryByRole('region', { name: 'Parked' })).not.toBeInTheDocument()
            expect(await screen.findByText(/Could not park the session.*Runner is offline/)).toBeVisible()
        }
    },
)
