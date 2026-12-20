import { act, cleanup, render, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '@/api/client'
import type { SessionSummary } from '@/types/api'
import { I18nProvider } from '@/lib/i18n-context'
import { ToastProvider } from '@/lib/toast-context'
import { SessionList } from './SessionList'

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
})

function makeSession(overrides: Partial<SessionSummary> & { id: string }): SessionSummary {
    return {
        active: true,
        thinking: false,
        activeAt: 0,
        updatedAt: Date.now(),
        metadata: { path: '/work/app', name: `Title ${overrides.id}` },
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
        attachedJob: null,
        attachedJobUpdatedAt: 0,
        ...overrides,
    }
}

function renderList(
    sessions: SessionSummary[],
    api: Partial<ApiClient>,
    client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
) {
    return {
        client,
        ...render(
            <QueryClientProvider client={client}>
                <ToastProvider>
                    <I18nProvider>
                        <SessionList
                            sessions={sessions}
                            selectedSessionId={null}
                            onSelect={vi.fn()}
                            onNewSession={vi.fn()}
                            onRefresh={vi.fn()}
                            isLoading={false}
                            renderHeader={false}
                            api={api as ApiClient}
                        />
                    </I18nProvider>
                </ToastProvider>
            </QueryClientProvider>
        ),
    }
}

describe('session list mutation cache subscriptions', () => {
    it('subscribes at list level instead of per rendered session row', () => {
        const singleClient = new QueryClient()
        const singleSubscribe = vi.spyOn(singleClient.getMutationCache(), 'subscribe')
        const singleView = renderList([makeSession({ id: 's1' })], {}, singleClient)
        const singleCount = singleSubscribe.mock.calls.length
        singleView.unmount()

        const multiClient = new QueryClient()
        const multiSubscribe = vi.spyOn(multiClient.getMutationCache(), 'subscribe')
        renderList(
            [
                makeSession({ id: 's1', globalPinned: true }),
                makeSession({ id: 's2', pinned: true }),
                makeSession({ id: 's3' }),
                makeSession({ id: 's4' }),
                makeSession({ id: 's5' }),
            ],
            {},
            multiClient
        )

        expect(multiSubscribe.mock.calls.length).toBe(singleCount)
        expect(multiSubscribe.mock.calls.length).toBeLessThanOrEqual(2)
    })

    it('shows parking only for the matching session until its mutation settles', async () => {
        const { client, container } = renderList([makeSession({ id: 'target' }), makeSession({ id: 'sibling' })], {})
        let complete!: () => void
        const mutation = client.getMutationCache().build(client, {
            mutationKey: ['session-park', 'target'],
            mutationFn: () => new Promise<void>(resolve => { complete = resolve }),
        })
        const pending = mutation.execute(undefined)
        const status = (id: string) => container.querySelector(`[data-session-id="${id}"] [role="status"]`)
        await waitFor(() => expect(status('target')).toBeTruthy())
        expect(status('sibling')).toBeNull()
        await act(async () => { complete(); await pending })
        await waitFor(() => expect(status('target')).toBeNull())
    })
})
