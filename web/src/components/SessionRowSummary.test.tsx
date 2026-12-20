import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionSummary } from '@/types/api'
import { I18nProvider } from '@/lib/i18n-context'
import { getProjectLabelHue, getSessionActivityTime, SessionRowSummary } from './SessionRowSummary'
import { defaultProjectPreference } from '@/lib/sessionProjectLabel'
import { markCodexSessionsImported } from '@/lib/codexImportedSessions'
import { configureSessionReadState, getUnreadSessionCount, markSessionSeen, markSessionUnread } from '@/lib/sessionLastSeen'

afterEach(() => cleanup())

function makeSummary(overrides: Partial<SessionSummary> = {}): SessionSummary {
    return {
        id: 'background-demo',
        active: true,
        thinking: false,
        activeAt: 0,
        updatedAt: 0,
        metadata: { path: '/demo/status', name: 'Background demo', flavor: 'claude' },
        metadataVersion: 0,
        agentStateVersion: 0,
        todosUpdatedAt: 0,
        todoProgress: null,
        attachedJob: null,
        attachedJobUpdatedAt: 0,
        pendingRequestsCount: 0,
        pendingRequestKinds: [],
        pendingRequests: [],
        backgroundTaskCount: 2,
        futureScheduledMessageCount: 0,
        nextScheduledAt: null,
        model: null,
        effort: null,
        contentRevision: overrides.updatedAt ?? 0,
        ...overrides
    }
}

function renderSummary(showDetailedStatus: boolean) {
    return render(
        <I18nProvider>
            <SessionRowSummary
                session={makeSummary()}
                showDetailedStatus={showDetailedStatus}
            />
        </I18nProvider>
    )
}

describe('SessionRowSummary activity time', () => {
    it('uses the last user message for Working rows instead of agent churn', () => {
        const session = makeSummary({
            createdAt: 100,
            updatedAt: 900,
            lastUserMessageAt: 200,
            lastMessageAt: 800,
            lastAgentMessageAt: 800,
        })

        expect(getSessionActivityTime(session, 'user')).toBe(200)
        expect(getSessionActivityTime(session, 'agent')).toBe(800)
        expect(getSessionActivityTime(session)).toBe(800)
    })
})

describe('SessionRowSummary background status', () => {
    beforeEach(() => {
        localStorage.clear()
        configureSessionReadState('row-summary-test', async () => { throw new Error('offline') })()
    })

    it.each([false, true])('keeps approval yellow until resolved without consuming unread (detailed: %s)', (showDetailedStatus) => {
        const session = makeSummary({ thinking: true, backgroundTaskCount: 0, pendingRequestKinds: ['permission'], pendingRequestsCount: 1 })
        markSessionUnread(session.id)
        const row = (summary: SessionSummary) => <I18nProvider>
            <SessionRowSummary session={summary} selected blocked showDetailedStatus={showDetailedStatus} />
        </I18nProvider>
        const view = render(row(session))
        expect(screen.getByTitle('Background demo')).toHaveClass('text-[var(--app-badge-warning-text)]')
        expect(screen.getByLabelText('Permission required')).toHaveClass('bg-[var(--app-badge-warning-text)]')
        expect(screen.queryByLabelText('Running')).toBeNull()
        expect(screen.queryByLabelText('New activity')).toBeNull()
        expect(getUnreadSessionCount([session])).toBe(1)

        view.rerender(row({ ...session, pendingRequestKinds: [], pendingRequestsCount: 0 }))
        expect(screen.getByLabelText('Running')).toBeVisible()
        expect(screen.getByLabelText('New activity')).toBeVisible()
        expect(screen.getByTitle('Background demo')).not.toHaveClass('text-[var(--app-badge-warning-text)]')
        expect(screen.queryByLabelText('Permission required')).toBeNull()
    })

    it.each([{ thinking: true }, { thinking: false }, { contentRevision: 10 }])('keeps ordinary rows neutral (%o)', (state) => {
        render(<I18nProvider><SessionRowSummary session={makeSummary({ backgroundTaskCount: 0, ...state })} /></I18nProvider>)
        expect(screen.getByTitle('Background demo')).not.toHaveClass('text-[var(--app-badge-warning-text)]')
        expect(screen.queryByLabelText('Permission required')).toBeNull()
    })

    it.each([false, true])('shows questions in a selected Working session (detailed: %s)', (showDetailedStatus) => {
        render(<I18nProvider><SessionRowSummary
            session={makeSummary({ thinking: true, pendingRequestsCount: 2, pendingAsyncQuestionsCount: 2,
                pendingRequestKinds: ['input'], backgroundTaskCount: 0 })}
            selected={true} showDetailedStatus={showDetailedStatus} nestedTooltips={false}
        /></I18nProvider>)
        expect(screen.getByRole('img', { name: 'Questions · 2' })).toBeVisible()
    })

    it('shows background activity next to the title in Basic mode', () => {
        renderSummary(false)

        expect(screen.getByRole('img', { name: 'Background tasks running' }).previousElementSibling)
            .toBe(screen.getByTitle('Background demo'))
        expect(screen.getByText('Running', { exact: true })).toBeInTheDocument()
        expect(screen.queryByRole('tooltip', { hidden: true })).not.toBeInTheDocument()
    })

    it('shows project and Git branch together in top-list metadata', () => {
        render(
            <I18nProvider>
                <SessionRowSummary
                    session={makeSummary()}
                    projectLabel="hapi"
                    projectPath="/workspace/hapi"
                    branchLabel="custom"
                />
            </I18nProvider>
        )

        const metadata = screen.getByTitle('hapi — /workspace/hapi · custom')
        expect(metadata).toHaveTextContent('hapi')
        expect(metadata).toHaveTextContent('custom')
        expect(metadata).not.toHaveTextContent('·')
        const projectLabel = screen.getByTestId('session-project-label')
        expect(projectLabel).toHaveTextContent('hapi')
        expect(projectLabel.style.getPropertyValue('--session-project-bg')).toContain(
            `${getProjectLabelHue('/workspace/hapi')}`
        )
        expect(projectLabel).toHaveClass('bg-[var(--session-project-bg)]')
        expect(projectLabel).toHaveClass('rounded-[5px]')
        expect(projectLabel.parentElement).toHaveClass('text-[var(--app-hint)]')
    })

    it('overlays the agent only for a custom avatar and respects a zero hue', () => {
        const path = '/demo/status'
        const avatarDataUrl = 'data:image/png;base64,test'
        const row = (avatar: string | null) => <I18nProvider>
            <SessionRowSummary session={makeSummary()} projectPath={path} projectLabel="Rem"
                project={{ ...defaultProjectPreference('r3', path), avatarDataUrl: avatar, colorHue: 0 }} />
        </I18nProvider>
        const { container, rerender } = render(row(avatarDataUrl))
        const image = container.querySelector('img')
        expect(image).toHaveAttribute('src', avatarDataUrl)
        expect(image?.nextElementSibling).toHaveClass('absolute', '-bottom-0.5', '-right-0.5')
        expect(screen.getByTestId('session-project-label').style.getPropertyValue('--session-project-bg')).toContain('hsl(0 ')
        rerender(row(null))
        expect(container.querySelector('img')).toBeNull()
    })

    it('uses the project icon once beside the agent, preserving the plain label and custom override', () => {
        const path = '/code/suno'
        const row = (avatarDataUrl: string | null) => <I18nProvider>
            <SessionRowSummary session={makeSummary()} projectLabel="Music" projectPath={path}
                project={{ ...defaultProjectPreference('r3', path), avatarDataUrl }} />
        </I18nProvider>
        const { container, rerender } = render(row(null))
        expect(container.querySelector('.lucide-music')?.nextElementSibling).toHaveClass('absolute')
        expect(screen.getByTestId('session-project-label').querySelector('svg')).toBeNull()
        rerender(row('data:image/png;base64,test'))
        expect(container.querySelector('.lucide-music')).toBeNull()
        expect(container.querySelector('img')).toHaveAttribute('src', 'data:image/png;base64,test')
    })

    it('assigns stable distinct colors from full project paths', () => {
        const apiHue = getProjectLabelHue('/workspace/project-api')
        const php8Hue = getProjectLabelHue('/workspace/project-api-v2')

        expect(apiHue).toBe(getProjectLabelHue('/workspace/project-api'))
        expect(apiHue).not.toBe(php8Hue)
    })

    it('shows a detailed background dot with the task-count tooltip in Extended mode', () => {
        renderSummary(true)

        expect(screen.queryByText('Running', { exact: true })).not.toBeInTheDocument()
        const tooltip = screen.getByRole('tooltip', { hidden: true })
        expect(tooltip).toHaveTextContent('Background tasks running')
        expect(tooltip).toHaveTextContent('2 tasks running')
    })

    it('refreshes unread attention when the local watermark version changes', () => {
        const session = makeSummary({
            active: false,
            backgroundTaskCount: 0,
            updatedAt: 2_000,
        })
        markSessionSeen(session.id, 2_000)
        const view = render(
            <I18nProvider>
                <SessionRowSummary
                    session={session}
                    showDetailedStatus={true}
                    lastSeenVersion={0}
                />
            </I18nProvider>
        )

        expect(screen.queryByRole('tooltip', { hidden: true })).not.toBeInTheDocument()

        markSessionUnread(session.id)
        view.rerender(
            <I18nProvider>
                <SessionRowSummary
                    session={session}
                    showDetailedStatus={true}
                    lastSeenVersion={1}
                />
            </I18nProvider>
        )

        expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent('New activity')
    })

    it('keeps an explicit unread dot across newer activity', () => {
        const session = makeSummary({
            id: 'selected-unread',
            active: false,
            backgroundTaskCount: 0,
            updatedAt: 2_000,
        })
        markSessionSeen(session.id, 2_000)
        markSessionUnread(session.id)

        const view = render(
            <I18nProvider>
                <SessionRowSummary
                    session={session}
                    selected={true}
                    showDetailedStatus={true}
                    lastSeenVersion={0}
                />
            </I18nProvider>
        )

        expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent('New activity')

        view.rerender(
            <I18nProvider>
                <SessionRowSummary
                    session={{ ...session, updatedAt: 2_001 }}
                    selected={true}
                    showDetailedStatus={true}
                    lastSeenVersion={1}
                />
            </I18nProvider>
        )

        expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent('New activity')
    })

    it('keeps the title-side spinner visible alongside explicit unread status', () => {
        const session = makeSummary({
            id: 'selected-thinking-unread',
            thinking: true,
            updatedAt: 2_000,
        })
        markSessionSeen(session.id, 2_000)
        markSessionUnread(session.id)

        render(
            <I18nProvider>
                <SessionRowSummary
                    session={session}
                    selected={true}
                    showDetailedStatus={true}
                    lastSeenVersion={0}
                />
            </I18nProvider>
        )

        expect(screen.getByRole('img', { name: 'Running' }).previousElementSibling)
            .toBe(screen.getByTitle('Background demo'))
        expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent('New activity')
    })
})

describe('SessionRowSummary time label', () => {
    beforeEach(() => {
        localStorage.clear()
        configureSessionReadState('row-summary-test', async () => { throw new Error('offline') })()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('advances the relative time without a parent render', () => {
        vi.useFakeTimers()
        vi.setSystemTime(1_800_000_000_000)
        render(
            <I18nProvider>
                <SessionRowSummary session={makeSummary({ updatedAt: 1_800_000_000_000, backgroundTaskCount: 0 })} />
            </I18nProvider>
        )
        expect(screen.getByText('just now')).toBeInTheDocument()

        act(() => { vi.advanceTimersByTime(2 * 60_000) })
        expect(screen.getByText('2m ago')).toBeInTheDocument()
    })

    it('shows a Codex import marker set after the first render', () => {
        render(
            <I18nProvider>
                <SessionRowSummary session={makeSummary({
                    updatedAt: Date.now() - 3 * 60 * 60_000,
                    backgroundTaskCount: 0,
                    metadata: { path: '/demo', name: 'Imported', flavor: 'codex', agentSessionId: 'codex-thread' },
                })} />
            </I18nProvider>
        )
        expect(screen.queryByText('just imported from Codex')).toBeNull()

        act(() => { markCodexSessionsImported(['codex-thread']) })
        expect(screen.getByText('just imported from Codex')).toBeInTheDocument()
    })
})
