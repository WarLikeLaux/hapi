import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ToastProvider } from '@/lib/toast-context'
import type { ApiClient } from '@/api/client'
import type { ReactElement } from 'react'
import { act, cleanup, fireEvent, render as renderComponent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import type { SessionGroup } from '@hapi/protocol'
import type { SessionSummary } from '@/types/api'
import { I18nProvider } from '@/lib/i18n-context'
import { configureSessionReadState, getSessionLastSeenAt, markSessionSeen, markSessionUnread } from '@/lib/sessionLastSeen'
import { SessionGroupWorkspace } from './SessionGroups'

function render(ui: ReactElement) {
    const client = new QueryClient()
    return renderComponent(ui, { wrapper: ({ children }) => <QueryClientProvider client={client}><ToastProvider>{children}</ToastProvider></QueryClientProvider> })
}

const group: SessionGroup = { id: 'group', name: 'HAPI', closed: false, parked: false, version: 1, updatedAt: 1,
    members: [{ sessionId: 'first', pinned: true }, { sessionId: 'worker', pinned: false }] }
const chats = (thinking: boolean, extra: Partial<SessionSummary> = {}): SessionSummary[] => ['first', 'worker'].map(id => ({
    id, active: true, thinking: id === 'worker' && thinking, lastAgentMessageAt: 2000, updatedAt: 2000,
    contentRevision: extra.contentRevision ?? 2000,
    metadata: { path: '/work', name: id, flavor: 'codex' }, metadataVersion: 1, agentStateVersion: 1,
    activeAt: 1, todosUpdatedAt: 0, todoProgress: null, attachedJob: null, attachedJobUpdatedAt: 0, pendingRequestsCount: 0, pendingRequestKinds: [], pendingRequests: [],
    backgroundTaskCount: 0, futureScheduledMessageCount: 0, nextScheduledAt: null, model: null, effort: null,
    ...(id === 'worker' ? extra : {}),
}))
function Workspace({ sessions, workspaceGroup = group }: { sessions: SessionSummary[]; workspaceGroup?: SessionGroup }) {
    const [selected, select] = useState('first')
    return <I18nProvider><SessionGroupWorkspace group={workspaceGroup} groups={[workspaceGroup]} sessions={sessions} selectedSessionId={selected}
        onSelect={select} onBack={vi.fn()} onNew={vi.fn()} onUpdate={vi.fn()} pending={false} /></I18nProvider>
}
const worker = () => screen.getByRole('tab', { name: /^worker/ })
beforeEach(() => {
    localStorage.clear()
    configureSessionReadState('group-test', async () => { throw new Error('offline') })()
    markSessionSeen('first', 2000)
    markSessionSeen('worker', 1000)
    Element.prototype.scrollIntoView = vi.fn()
})
afterEach(cleanup)

describe('group tab attention', () => {
    it('preserves unread history across work, completion and tab selection until a transcript read arrives', () => {
        const view = render(<Workspace sessions={chats(true)} />)
        expect(within(worker()).queryByLabelText('New activity')).toBeNull()
        expect(getSessionLastSeenAt('worker')).toBe(1000)
        view.unmount()
        const reopened = render(<Workspace sessions={chats(true)} />)
        expect(within(worker()).queryByLabelText('New activity')).toBeNull()
        reopened.rerender(<Workspace sessions={chats(false)} />)
        expect(within(worker()).getAllByLabelText('New activity').length).toBeGreaterThan(0)
        reopened.unmount()
        render(<Workspace sessions={chats(false)} />)
        expect(within(worker()).getAllByLabelText('New activity').length).toBeGreaterThan(0)
        fireEvent.click(worker())
        expect(getSessionLastSeenAt('worker')).toBe(1000)
        // The group consumes read state; the rendered transcript owns the receipt.
        act(() => markSessionSeen('worker', 2000))
        expect(getSessionLastSeenAt('worker')).toBe(2000)
        expect(within(worker()).queryByLabelText('New activity')).toBeNull()
    })

    it('keeps an open tab read through work and completion, while preserving an explicit mark unread', () => {
        const view = render(<Workspace sessions={chats(true)} />)
        fireEvent.click(worker())
        view.rerender(<Workspace sessions={chats(false, { lastAgentMessageAt: 3000, contentRevision: 3000 })} />)
        act(() => markSessionSeen('worker', 3000))
        expect(getSessionLastSeenAt('worker')).toBe(3000)
        expect(within(worker()).queryByLabelText('New activity')).toBeNull()
        act(() => markSessionUnread('worker'))
        expect(within(worker()).getAllByLabelText('New activity').length).toBeGreaterThan(0)
    })

    it.each([
        ['input', 0, 'Waiting for answer'], ['input', 1, 'Question'], ['permission', 0, 'Permission required'],
    ] as const)('keeps %s attention visible during work and in the selected tab', (kind, asyncCount, label) => {
        render(<Workspace sessions={chats(true, { pendingRequestKinds: [kind], pendingRequestsCount: 1, pendingAsyncQuestionsCount: asyncCount })} />)
        expect(within(worker()).getByLabelText(label)).toBeVisible()
        fireEvent.click(worker())
        expect(within(worker()).getByLabelText(label)).toBeVisible()
        if (kind === 'permission') {
            expect(within(worker()).getByText('worker')).toHaveClass('text-[var(--app-badge-warning-text)]')
            expect(within(worker()).queryByLabelText('Agent working')).toBeNull()
            expect(within(worker()).queryByLabelText('New activity')).toBeNull()
        }
    })
})

describe('group chat switcher', () => {
    afterEach(() => vi.restoreAllMocks())

    it('opens archived history from the Manage tabs without an active tab or a session summary', () => {
        const closedAt = Date.UTC(2026, 11, 14, 14, 35)
        const closedChats = [{ sessionId: 'archived', title: 'Archived review', closedAt }]
        const onSelect = vi.fn()
        const workspaceGroup = { ...group, closedChats }
        const ui = (currentGroup: SessionGroup) => <I18nProvider>
            <SessionGroupWorkspace group={currentGroup} groups={[currentGroup]} sessions={chats(false)}
                selectedSessionId="first" onSelect={onSelect} onBack={vi.fn()} onNew={vi.fn()} onUpdate={vi.fn()} pending={false} />
        </I18nProvider>
        const view = render(ui(workspaceGroup))
        const groupTabs = screen.getByRole('tablist', { name: 'Group chats' })
        expect(within(groupTabs).getAllByRole('tab').map(tab => tab.textContent)).toEqual(['first', 'worker'])
        expect(screen.queryByRole('tab', { name: /Closed chats/ })).toBeNull()
        const manage = screen.getByRole('button', { name: 'Manage' })
        fireEvent.click(manage)
        const manageTabs = screen.getByRole('tablist', { name: 'Manage' })
        const chatsTab = within(manageTabs).getByRole('tab', { name: 'Chats', selected: true })
        fireEvent.keyDown(chatsTab, { key: 'ArrowRight' })
        const addTab = within(manageTabs).getByRole('tab', { name: 'Add', selected: true })
        expect(addTab).toHaveFocus()
        fireEvent.keyDown(addTab, { key: 'ArrowRight' })
        const closedTab = within(manageTabs).getByRole('tab', { name: /Closed chats/, selected: true })
        expect(closedTab).toHaveFocus()
        const section = screen.getByRole('tabpanel', { name: /Closed chats/ })
        const archivedChat = within(section).getByRole('button', { name: /Archived review/ })
        expect(archivedChat.querySelector('time')).toHaveAttribute('datetime', new Date(closedAt).toISOString())
        fireEvent.click(archivedChat)
        expect(onSelect).toHaveBeenCalledWith('archived')
        expect(manage).toHaveAttribute('aria-expanded', 'false')
        expect(manage).toHaveFocus()
        view.rerender(ui(group))
        fireEvent.click(manage)
        expect(screen.getByRole('tab', { name: 'Closed chats', selected: true })).toBeVisible()
        expect(screen.getByText('No closed chats yet.')).toBeVisible()
    })

    it('opens the Add tab from an empty group and filters its existing chats', () => {
        const emptyGroup = { ...group, members: [] }
        const onUpdate = vi.fn().mockResolvedValue(true)
        render(<I18nProvider><SessionGroupWorkspace group={emptyGroup} groups={[emptyGroup]} sessions={chats(false)}
            selectedSessionId={null} onSelect={vi.fn()} onBack={vi.fn()} onNew={vi.fn()} onUpdate={onUpdate} pending={false} /></I18nProvider>)
        fireEvent.click(screen.getByRole('button', { name: 'Add existing chats' }))
        const panel = screen.getByRole('tabpanel', { name: 'Add' })
        expect(screen.getByRole('tab', { name: 'Add', selected: true })).toBeVisible()
        expect(screen.queryByRole('textbox', { name: 'Group name' })).toBeNull()
        fireEvent.change(within(panel).getByRole('textbox', { name: 'Find a chat by title' }), { target: { value: 'worker' } })
        const result = within(panel).getByRole('listitem')
        expect(result).toHaveTextContent('worker')
        fireEvent.click(within(result).getByRole('button', { name: 'Add' }))
        expect(onUpdate).toHaveBeenCalledWith(emptyGroup, expect.objectContaining({ members: [{ sessionId: 'worker', pinned: false }] }))
    })

    it('opens management directly and dismisses it outside without saving a draft', () => {
        const onUpdate = vi.fn()
        render(<I18nProvider><SessionGroupWorkspace group={group} groups={[group]} sessions={chats(false)} selectedSessionId="first"
            onSelect={vi.fn()} onBack={vi.fn()} onNew={vi.fn()} onUpdate={onUpdate} pending={false} /></I18nProvider>)
        fireEvent.click(screen.getByRole('button', { name: 'Manage' }))
        fireEvent.change(screen.getByRole('textbox', { name: 'Group name' }), { target: { value: 'Draft' } })
        fireEvent.pointerDown(document.body)
        expect(screen.queryByTestId('group-manager')).toBeNull()
        expect(onUpdate).not.toHaveBeenCalled()
    })

    it('reorders the intended visible chats when an archived member remains in stored manual order', () => {
        const workspaceGroup = { ...group, members: [
            { sessionId: 'closed', pinned: false }, { sessionId: 'first', pinned: false }, { sessionId: 'worker', pinned: false },
        ] }
        const onUpdate = vi.fn().mockResolvedValue(undefined)
        render(<I18nProvider><SessionGroupWorkspace group={workspaceGroup} groups={[workspaceGroup]}
            sessions={[...chats(false), { ...chats(false)[0], id: 'closed', metadata: { path: '/work', lifecycleState: 'archived' } }]}
            selectedSessionId="worker" onSelect={vi.fn()} onBack={vi.fn()} onNew={vi.fn()} onUpdate={onUpdate} pending={false} /></I18nProvider>)
        fireEvent.click(screen.getByRole('button', { name: 'Manage' }))
        const row = screen.getAllByTestId('group-member').find(row => within(row).queryByTitle('worker'))!
        fireEvent.click(within(row).getByRole('button', { name: 'Move tab left' }))
        expect(onUpdate).toHaveBeenCalledWith(workspaceGroup, expect.objectContaining({ members: [
            { sessionId: 'worker', pinned: false }, { sessionId: 'first', pinned: false },
        ] }))
    })

    it('keeps the active chat while priority changes and uses the same order for menu and keyboard', async () => {
        const workspaceGroup = { ...group, members: [...group.members, { sessionId: 'other', pinned: false }] }
        const sessions = [...chats(false), { ...chats(false)[1], id: 'other', metadata: { path: '/work', name: 'other' } }]
        const view = render(<Workspace sessions={sessions} workspaceGroup={workspaceGroup} />)
        fireEvent.click(worker())
        view.rerender(<Workspace sessions={sessions.map(session => session.id === 'other'
            ? { ...session, pendingRequestsCount: 1, pendingRequestKinds: ['input'] } : session)} workspaceGroup={workspaceGroup} />)
        expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['first', 'other', 'worker'])
        expect(worker()).toHaveAttribute('aria-selected', 'true')
        fireEvent.keyDown(worker(), { key: 'ArrowLeft' })
        expect(screen.getByRole('tab', { name: /^other/ })).toHaveAttribute('aria-selected', 'true')
        fireEvent.click(screen.getByRole('button', { name: 'Switch chat' }))
        const menu = await screen.findByRole('menu')
        expect(within(menu).getAllByRole('menuitemradio').map(item => item.title)).toEqual(['first', 'other', 'worker'])
    })

    it('opens the desktop menu at the current chat and selects with keyboard navigation', async () => {
        render(<Workspace sessions={chats(true)} />)
        const trigger = screen.getByRole('button', { name: 'Switch chat' })
        fireEvent.keyDown(trigger, { key: 'ArrowDown' })
        const menu = await screen.findByRole('menu', { name: 'Switch chat' })
        const [first, second] = within(menu).getAllByRole('menuitemradio')
        expect(first).toHaveAttribute('aria-checked', 'true')
        expect(second).toHaveAttribute('aria-checked', 'false')
        expect(first).toHaveFocus()

        fireEvent.keyDown(first, { key: 'ArrowDown' })
        expect(second).toHaveFocus()
        // Moving around the menu must not change the workspace tab yet.
        expect(screen.getByRole('tab', { name: /^first/ })).toHaveAttribute('aria-selected', 'true')
        fireEvent.keyDown(second, { key: 'Home' })
        expect(first).toHaveFocus()
        fireEvent.keyDown(first, { key: 'End' })
        expect(second).toHaveFocus()
        fireEvent.click(second)

        expect(screen.queryByRole('menu')).toBeNull()
        expect(worker()).toHaveAttribute('aria-selected', 'true')
        await waitFor(() => expect(trigger).toHaveFocus())
        fireEvent.click(trigger)
        expect(await screen.findByRole('menuitemradio', { checked: true })).toHaveTextContent('worker')
        expect(screen.getByRole('menuitemradio', { checked: true })).toHaveFocus()
    })

    it('dismisses the desktop menu with Escape and restores trigger focus without changing chat', async () => {
        render(<Workspace sessions={chats(false)} />)
        const trigger = screen.getByRole('button', { name: 'Switch chat' })
        fireEvent.click(trigger)
        fireEvent.keyDown(await screen.findByRole('menuitemradio', { checked: true }), { key: 'Escape' })
        await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
        await waitFor(() => expect(trigger).toHaveFocus())
        expect(screen.getByRole('tab', { name: /^first/ })).toHaveAttribute('aria-selected', 'true')
    })

    it.each(['narrow', 'touch'])('retains native selection on a %s device', device => {
        const originalMatchMedia = window.matchMedia.bind(window)
        vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
            ...originalMatchMedia(query),
            matches: device === 'narrow' ? query.includes('max-width') : query === '(pointer: coarse)',
        }))
        render(<Workspace sessions={chats(false)} />)
        const select = screen.getByRole('combobox', { name: 'Switch chat' })
        expect(screen.queryByRole('button', { name: 'Switch chat' })).toBeNull()
        fireEvent.change(select, { target: { value: 'worker' } })
        expect(worker()).toHaveAttribute('aria-selected', 'true')
        expect(screen.queryByRole('menu')).toBeNull()
    })
})

describe('group tab session actions', () => {
    it.each([
        { active: true, lifecycleState: 'running' },
        { active: true, lifecycleState: 'idle' },
        { active: false, lifecycleState: 'idle' },
        { active: false, lifecycleState: 'parked' },
    ])('copies and stops the intended $lifecycleState tab (active=$active) without switching chat', async ({ active, lifecycleState }) => {
        const writeText = vi.fn().mockResolvedValue(undefined)
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
        const archiveSession = vi.fn().mockResolvedValue(undefined)
        const select = vi.fn()
        render(<I18nProvider><SessionGroupWorkspace group={group} groups={[group]} sessions={chats(false, { active, metadata: { path: "/work", name: "worker", flavor: "codex", lifecycleState } })}
            api={{ archiveSession } as unknown as ApiClient} selectedSessionId="first" onSelect={select}
            onBack={vi.fn()} onNew={vi.fn()} onUpdate={vi.fn()} pending={false} /></I18nProvider>)
        fireEvent.contextMenu(worker(), { clientX: 300, clientY: 40 })
        fireEvent.click(await screen.findByRole('menuitem', { name: 'Copy reference' }))
        await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('See session "worker" (/sessions/worker)')))
        expect(select).not.toHaveBeenCalled()
        expect(worker()).toHaveFocus()
        expect(screen.queryByRole('menu')).toBeNull()
        fireEvent.keyDown(worker(), { key: 'F10', shiftKey: true })
        fireEvent.click(await screen.findByRole('menuitem', { name: 'Stop session' }))
        expect(archiveSession).not.toHaveBeenCalled()
        const dialog = await screen.findByRole('dialog')
        expect(within(dialog).getByText(/worker/)).toBeVisible()
        fireEvent.click(within(dialog).getByRole('button', { name: 'Stop session' }))
        await waitFor(() => expect(archiveSession).toHaveBeenCalledWith('worker'))
        expect(select).not.toHaveBeenCalled()
    })

    it('keeps cursor reopen unavailable when the inactive tab has no chat store', async () => {
        const sessions = chats(false).map(s => s.id === 'worker' ? { ...s, active: false,
            metadata: { ...s.metadata!, flavor: 'cursor' as const, agentSessionId: 'native-worker' } } : s)
        const getCursorChatStoreStatus = vi.fn().mockResolvedValue({ onDisk: false })
        render(<I18nProvider><SessionGroupWorkspace group={group} groups={[group]} sessions={sessions}
            api={{ getCursorChatStoreStatus } as unknown as ApiClient} selectedSessionId="first" onSelect={vi.fn()}
            onBack={vi.fn()} onNew={vi.fn()} onUpdate={vi.fn()} pending={false} /></I18nProvider>)
        fireEvent.contextMenu(worker())
        await waitFor(() => expect(getCursorChatStoreStatus).toHaveBeenCalledWith('worker'))
        const reopen = screen.getByRole('menuitem', { name: 'Reopen' })
        await waitFor(() => expect(reopen).toHaveAccessibleDescription('Cursor chat data is no longer available on the recorded machine.'))
        expect(reopen).toHaveAttribute('aria-disabled', 'true')
        expect(screen.queryByRole('menuitem', { name: 'Restart session' })).toBeNull()
    })
})

describe('parked group workspace', () => {
    it('restores the entire group while retaining its tabs and pin, and disables restore while saving', async () => {
        const onUpdate = vi.fn(async () => true)
        const changeGroupLifecycle = vi.fn(async () => ({ group, failures: [] }))
        const ui = (pending: boolean) => <I18nProvider><SessionGroupWorkspace group={{ ...group, parked: true }} groups={[group]}
            sessions={chats(false, { active: false })} api={{ changeGroupLifecycle } as unknown as ApiClient} selectedSessionId="first" onSelect={vi.fn()} onNew={vi.fn()} onBack={vi.fn()} onUpdate={onUpdate} pending={pending} /></I18nProvider>
        const view = render(ui(false))
        expect(screen.getByText('This group is parked. Agents are stopped. Restore group resumes all chats.')).toBeVisible()
        expect(screen.getAllByRole('tab').map(tab => tab.title)).toEqual(['first · codex', 'worker · codex'])
        fireEvent.click(screen.getByRole('button', { name: 'Restore group' }))
        await waitFor(() => expect(changeGroupLifecycle).toHaveBeenCalledWith(group.id, group.version, 'reopen'))
        expect(onUpdate).not.toHaveBeenCalled()
        view.rerender(ui(true))
        expect(screen.getByRole('button', { name: 'Restore group' })).toBeDisabled()
    })
})
