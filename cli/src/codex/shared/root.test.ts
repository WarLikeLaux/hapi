import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { ApiSessionClient } from '@/api/apiSession';
import type { AgentState, Metadata, UserMessage } from '@/api/types';
import type { SessionBootstrapResult } from '@/agent/sessionFactory';
import { registerSkillsHandlers } from '@/modules/common/handlers/skills';
import * as skills from '@/modules/common/skills';
import { createRootArchive } from './archive';
import { CodexAppServerClient } from '../codexAppServerClient';
import { SharedCodexRoot, type RootHost } from './root';
import { codexPlanProposalId } from './plan';
import { record } from './gateway';
import { registerUploadHandlers, cleanupUploadDir } from '@/modules/common/handlers/uploads';
import type { UploadFileResponse } from '@hapi/protocol';
import { RPC_METHODS } from '@hapi/protocol/rpcMethods';

type NativeTurn = { id: string; status: string; items: unknown[] };
type NativeRequest = { id: string | number; method: string; params: unknown };

vi.mock('../codexAppServerClient', () => ({
    CodexAppServerClient: class {
        initialized = false;
        thread = { id: 'thread', turns: [] as NativeTurn[] };
        settings: Record<string, unknown> = { model: 'mock', collaborationMode: { mode: 'default' } };
        queue: Array<{ id: string; clientUserMessageId: unknown; input: unknown }> = [];
        notify?: (method: string, params: unknown) => void;
        abandoned?: () => void;
        serverRequest?: (request: NativeRequest) => void;
        responses: Array<{ id: string | number; result: unknown }> = [];
        setNotificationHandler(handler: typeof this.notify) { this.notify = handler; }
        setTransportAbandonedHandler(handler: (() => void) | null) { this.abandoned = handler ?? undefined; }
        setServerRequestHandler(handler: (request: NativeRequest) => void) { this.serverRequest = handler; }
        respond(id: string | number, result: unknown) { this.responses.push({ id, result }); }
        async connect() {}
        async initialize() { this.initialized = true; }
        isInitialized() { return this.initialized; }
        listSkills = vi.fn<CodexAppServerClient['listSkills']>();
        async disconnect() { this.initialized = false; }
        async request(method: string, params: Record<string, unknown> = {}) {
            if (method === 'thread/read' || method === 'thread/resume') return { ...this.settings, thread: structuredClone(this.thread) };
            if (method === 'thread/items/list') {
                const all = this.thread.turns.flatMap(turn => turn.items.map(item => ({ turnId: turn.id, item })));
                const start = Number(params.cursor ?? 0);
                const end = start + (typeof params.limit === 'number' ? params.limit : all.length);
                return { data: all.slice(start, end), ...(end < all.length ? { nextCursor: String(end) } : {}) };
            }
            if (method === 'thread/list') return { data: [] };
            if (method === 'thread/turns/list') {
                const turns = params.sortDirection === 'asc' ? this.thread.turns : [...this.thread.turns].reverse();
                return { data: turns.slice(0, typeof params.limit === 'number' ? params.limit : turns.length)
                    .map(turn => ({ ...turn, items: params.itemsView === 'notLoaded' ? [] : turn.items })), nextCursor: null };
            }
            if (method === 'thread/queue/list') return { data: this.queue };
            if (method === 'thread/inject_items') return {};
            if (method === 'thread/settings/update') {
                this.settings = { ...this.settings, ...params };
                this.notify?.('thread/settings/updated', { threadId: 'thread', threadSettings: this.settings });
                return {};
            }
            if (method === 'thread/queue/add') {
                const entry = { id: `queued-${this.queue.length}`, clientUserMessageId: params.clientUserMessageId, input: params.input };
                this.queue.push(entry);
                return { queuedSubmission: entry };
            }
            if (method === 'thread/queue/start') {
                if (this.thread.turns.at(-1)?.status === 'inProgress') throw new Error('Turn is already active');
                const entry = this.queue.shift();
                if (!entry) throw new Error('Queue is empty');
                const item = { id: entry.id, type: 'userMessage', clientId: entry.clientUserMessageId, content: entry.input };
                const turn = { id: 'resumed-turn', status: 'inProgress', items: [item] };
                this.thread.turns.push(turn);
                this.notify?.('turn/started', { threadId: 'thread', turn });
                this.notify?.('item/completed', { threadId: 'thread', turnId: turn.id, item });
                return { turn };
            }
            if (method === 'turn/steer') {
                const turn = this.thread.turns.find(turn => turn.id === params.expectedTurnId);
                if (!turn || turn.status !== 'inProgress') throw new Error('Turn is no longer active');
                const item = { id: 'steered-answer', type: 'userMessage', clientId: params.clientUserMessageId, content: params.input };
                turn.items.push(item);
                this.notify?.('item/completed', { threadId: 'thread', turnId: turn.id, item });
                return { turnId: turn.id };
            }
            if (method === 'thread/compact/start') return {};
            throw new Error(`Unexpected request: ${method}`);
        }
    },
    isIndeterminateError: () => false
}));
vi.mock('../utils/buildHapiMcpBridge', () => ({ buildHapiMcpBridge: async () => ({
    mcpServers: {}, server: { stop() {} }
}) }));

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
    try { for (const cleanup of cleanups.splice(0)) await cleanup(); }
    finally { vi.useRealTimers(); }
});

async function fixture(opts?: { ledger?: Record<string, unknown>; hubArchived?: boolean; confirmPendingArchive?: RootHost['confirmPendingArchive']; end?: RootHost['end']; create?: RootHost['create']; initialState?: AgentState; publishInitialHistory?: boolean; newThread?: boolean; nativeTurns?: NativeTurn[]; nativeSettings?: Record<string, unknown>; metadata?: Partial<Metadata>; metadataFlushed?: boolean }) {
    const directory = await mkdtemp('/tmp/hapi-shared-root-');
    if (opts?.ledger) await writeFile(join(directory, 'sid.queue.json'), JSON.stringify(opts.ledger));
    let state: AgentState = opts?.initialState ?? { steeringActive: true };
    let metadata: Metadata = { path: directory, host: 'test', flavor: 'codex', ...opts?.metadata };
    let reconnect: (() => void) | null = null;
    let userMessage: ((message: UserMessage, localId?: string) => void) | null = null;
    const updateState = vi.fn((fn: (value: AgentState) => AgentState) => { state = fn(state); });
    const rpc = new Map<string, (raw: unknown) => Promise<unknown>>();
    const send = vi.fn();
    const events = vi.fn();
    const consumed = vi.fn();
    const uncertain = vi.fn();
    const sessionReady = vi.fn();
    const hubArchivedListeners: Array<() => void> = [];
    const session = {
        sessionId: 'sid', getMetadata: () => metadata,
        hubArchived: opts?.hubArchived ?? false,
        updateMetadata: (fn: (value: Metadata) => Metadata) => { metadata = fn(metadata); },
        updateAgentState: updateState, keepAlive() {},
        setHapiTitleToolAvailable: vi.fn(),
        onUserMessage: (fn: typeof userMessage) => { userMessage = fn; }, onCancelQueuedMessage() {}, onRetryQueuedMessage() {},
        onReconnect: (fn: (() => void) | null) => { reconnect = fn; },
        on(event: string, listener: () => void) {
            if (event === 'hub-archived') hubArchivedListeners.push(listener);
        },
        rpcHandlerManager: { registerHandler: (name: string, handler: (raw: unknown) => Promise<unknown>) => rpc.set(name, handler) },
        sendSessionEvent: events, sendAgentMessage: send, emitSessionReady: sessionReady,
        sendUserMessage: vi.fn(), emitMessagesConsumed: consumed, emitSteerIndeterminate: uncertain, syncNativeQueuedMessage() {}, async setSteerDeliveryState() { return true; },
        sendSessionDeath() {}, async flush() {}, async flushMetadata() { return opts?.metadataFlushed ?? true; }, close() {}
    } as unknown as ApiSessionClient;
    registerSkillsHandlers(session.rpcHandlerManager, directory);
    const end = opts?.end ?? (async () => { throw new Error('Unexpected root archive'); });
    const root = new SharedCodexRoot({ session, sessionInfo: { agentState: state }, workingDirectory: directory } as SessionBootstrapResult, {
        directory, generation: 'test', endpoint: 'mock', settingsFor: () => undefined,
        create: opts?.create ?? (async () => { throw new Error('Unexpected root creation'); }),
        end, confirmPendingArchive: opts?.confirmPendingArchive
    } satisfies RootHost, opts?.publishInitialHistory);
    cleanups.push(async () => { await root.close(false); await rm(directory, { recursive: true, force: true }); });
    await root.prepare();
    const native = root.client as unknown as {
        initialized: boolean;
        thread: { id: string; turns: NativeTurn[] };
        queue: Array<{ id: string; clientUserMessageId: string; input: unknown }>;
        notify(method: string, params: unknown): void;
        abandoned(): void;
        serverRequest(request: NativeRequest): void;
        responses: Array<{ id: string | number; result: unknown }>;
    };
    native.thread.turns = opts?.nativeTurns ?? [];
    await root.bind('thread', { model: 'mock', ...opts?.nativeSettings, thread: { turns: [] } }, false, opts?.newThread);
    return {
        root, native, rpc, send, events, consumed, uncertain, sessionReady, metadata: () => metadata, state: () => state, updateState,
        session,
        submit: (text: string, id: string) => userMessage?.({ role: 'user', content: { type: 'text', text } }, id),
        postUser: (message: UserMessage, localId?: string) => userMessage?.(message, localId),
        drain: () => (root as unknown as { notifications: Promise<void> }).notifications,
        reconnect: () => reconnect?.(),
        emitHubArchived: () => { for (const listener of hubArchivedListeners) listener(); },
        hubArchivedListenerCount: () => hubArchivedListeners.length,
        end,
    };
}

describe('generation telemetry', () => {
    it.each([true, false])('only assumes an empty usage baseline for a newly created thread (%s)', async newThread => {
        const f = await fixture({ newThread });
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(10_000);
        f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'first' } });
        await f.drain();
        f.native.notify('thread/tokenUsage/updated', {
            threadId: 'thread', turnId: 'first',
            tokenUsage: { total: { outputTokens: 90, reasoningOutputTokens: 30 } }
        });
        await f.drain();
        vi.setSystemTime(12_000);
        f.native.notify('turn/completed', { threadId: 'thread', turn: { id: 'first', status: 'completed' } });
        await f.drain();

        const [duration] = f.send.mock.calls.map(([body]) => body).filter(body => body.type === 'turn_duration');
        expect(duration).toMatchObject({ turn_id: 'first', durationMs: 2_000 });
        if (newThread) expect(duration).toMatchObject({ generationMs: 2_000, generationOutputTokens: 90 });
        else expect(duration).not.toHaveProperty('generationMs');
    });
});

describe('image attachment delivery', () => {
    it.each(['released', 'unknown', 'consumed'])('recovers %s photo input without reopening old upload paths', async state => {
        const input = [
            { type: 'text', text: 'Compare both pictures' },
            { type: 'image', url: 'data:image/jpeg;base64,YQ==' },
            { type: 'image', url: 'data:image/jpeg;base64,Yg==' }
        ];
        const f = await fixture({ ledger: { photos: { state, input } } });
        await f.root.activate();
        f.uncertain.mockClear();
        const message: UserMessage = { role: 'user', content: { type: 'text', text: 'Compare both pictures',
            attachments: ['first', 'second'].map(id => ({
                id, path: `/expired/${id}.jpg`, filename: `${id}.jpg`, mimeType: 'image/jpeg', size: 1
            }))
        } };
        f.postUser(message, 'photos');
        await f.root['work'];
        if (state === 'released') {
            expect(f.native.queue).toMatchObject([{ clientUserMessageId: 'photos', input }]);
        } else {
            expect(f.native.queue).toEqual([]);
        }
        expect(f.uncertain).toHaveBeenCalledTimes(state === 'unknown' ? 1 : 0);
        expect(f.consumed).toHaveBeenCalledTimes(state === 'consumed' ? 1 : 0);
    });

    it('reads the session upload and supplies image bytes alongside the original text to the native queue', async () => {
        const f = await fixture();
        await f.root.activate();
        registerUploadHandlers({ registerHandler: (name: string, handler: (raw: unknown) => Promise<unknown>) => f.rpc.set(name, handler) } as never);
        cleanups.push(() => cleanupUploadDir('sid'));
        const content = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=';
        const uploaded = await f.rpc.get(RPC_METHODS.UploadFile)!({ sessionId: 'sid', filename: 'clipboard.png', mimeType: 'image/png', content }) as UploadFileResponse;
        expect(uploaded.success).toBe(true);
        f.postUser({ role: 'user', content: { type: 'text', text: '  Read this picture.\n', attachments: [
            { id: 'initial-image', filename: 'clipboard.png', mimeType: 'image/png', size: Buffer.from(content, 'base64').length, path: uploaded.path! },
        ] } }, 'launch:request');
        await vi.waitFor(() => expect(f.native.queue).toHaveLength(1));
        expect(f.native.queue[0]).toMatchObject({ clientUserMessageId: 'launch:request', input: [
            { type: 'text', text: '  Read this picture.\n' },
            { type: 'image', url: `data:image/png;base64,${content}` },
        ] });
    });
});

describe('cold resume delivery', () => {
    it('starts fresh input after an interrupted turn without replaying old history', async () => {
        const f = await fixture({ publishInitialHistory: false, nativeTurns: [
            { id: 'older-turn', status: 'inProgress', items: [{ id: 'old-output', type: 'agentMessage', text: 'Old history' }] },
            { id: 'paused-turn', status: 'interrupted', items: [] }
        ] });
        await f.root.activate();
        const consumed = vi.spyOn(f.root.session, 'emitMessagesConsumed');
        f.postUser({ role: 'user', content: { type: 'text', text: 'Continue the chapter' } }, 'fresh-input');
        await vi.waitFor(() => expect(consumed.mock.calls.map(([ids]) => ids)).toContainEqual(['fresh-input']));
        expect(f.native.queue).toEqual([]);
        expect(f.native.thread.turns.at(-1)).toMatchObject({ status: 'inProgress', items: [
            { type: 'userMessage', clientId: 'fresh-input', content: [{ type: 'text', text: 'Continue the chapter' }] }
        ] });
        expect(f.state().steeringActive).toBe(true);
        expect(f.send).not.toHaveBeenCalledWith(expect.objectContaining({ message: 'Old history' }), expect.any(String));
    });
});
describe('native readiness after Hub reconnect', () => {
    it('replays readiness only after an activated root revalidates native history', async () => {
        const f = await fixture()
        f.reconnect()
        await vi.waitFor(() => expect(f.state().steeringActive).toBe(false))
        expect(f.sessionReady).not.toHaveBeenCalled()
        await f.root.activate()
        expect(f.sessionReady).toHaveBeenCalledTimes(1)
        f.reconnect()
        await vi.waitFor(() => expect(f.sessionReady).toHaveBeenCalledTimes(2))
    })

    it('does not replay readiness if native revalidation fails', async () => {
        const f = await fixture()
        await f.root.activate()
        const read = vi.spyOn(f.root.client, 'request').mockRejectedValue(new Error('native unavailable'))
        f.reconnect()
        await vi.waitFor(() => expect(read).toHaveBeenCalledWith('thread/read', expect.anything()))
        await new Promise(resolve => setTimeout(resolve, 10))
        expect(f.sessionReady).toHaveBeenCalledTimes(1)
    })
})

async function startCompaction(f: Awaited<ReturnType<typeof fixture>>, id = 'input', turnId = 'compacting-turn') {
    f.native.queue = [{ id: `native-${id}`, clientUserMessageId: id, input: [{ type: 'text', text: id }] }];
    await f.root.refresh();
    f.native.queue = [];
    // Native removes input before announcing the turn and before recording userMessage.
    f.native.notify('thread/queue/changed', { threadId: 'thread' });
    await f.drain();
    expect(f.uncertain).not.toHaveBeenCalledWith(expect.arrayContaining([id]));
    const turn = { id: turnId, status: 'inProgress', items: [] };
    f.native.thread.turns.push(turn);
    f.native.notify('turn/started', { threadId: 'thread', turn });
    f.native.notify('item/started', { threadId: 'thread', turnId, item: { id: 'compact', type: 'contextCompaction' } });
    return turn;
}

describe('history stored by the pre-shared launcher (#2086)', () => {
    const turn = (id: string, text = id): NativeTurn => ({ id, status: 'completed', items: [{ id: `${id}-answer`, type: 'agentMessage', text }] });
    const replayed = (f: Awaited<ReturnType<typeof fixture>>) => f.send.mock.calls.map(([body]) => body.message ?? body);

    it('captures the stored turns once and replays only later ones, also after a restart', async () => {
        const f = await fixture({ metadata: { codexLegacyTurns: {} }, nativeTurns: [turn('old-1', 'same text'), turn('old-2')] });
        expect(f.send).not.toHaveBeenCalled();
        expect(f.metadata().codexLegacyTurns).toEqual({ thread: ['old-1', 'old-2'] });

        f.native.thread.turns.push(turn('new', 'same text'));
        await f.root.refresh();
        expect(replayed(f)).toEqual(['same text']);
        expect(f.send.mock.calls[0][1]).toBe('codex:thread:new:new-answer:agent_message');

        const restarted = await fixture({ metadata: { codexLegacyTurns: f.metadata().codexLegacyTurns }, nativeTurns: f.native.thread.turns });
        expect(replayed(restarted)).toEqual(['same text']);
        expect(restarted.metadata().codexLegacyTurns).toEqual({ thread: ['old-1', 'old-2'] });
    });

    it('keeps the full stable-id replay for sessions the shared launcher created', async () => {
        const f = await fixture({ nativeTurns: [turn('old')] });
        expect(replayed(f)).toEqual(['old']);
        expect(f.metadata().codexLegacyTurns).toBeUndefined();
    });

    it('captures child threads per turn, retries a flaky read, and keeps replaying an unreadable one', async () => {
        const children: Record<string, NativeTurn[]> = { child: [turn('child-old')], flaky: [turn('flaky-old')], broken: [turn('broken-old')] };
        let readable = false; let flakyFailures = 1;
        const request = vi.spyOn(CodexAppServerClient.prototype, 'request').mockImplementation(async function (this: CodexAppServerClient, method, params) {
            const id = String((params as Record<string, unknown> | undefined)?.threadId);
            if (method === 'thread/list') return { data: Object.keys(children).map(id => ({ id, parentThreadId: 'thread' })) };
            if (method === 'thread/loaded/list') return { data: [] };
            if (method === 'thread/read' && id in children) {
                if (id === 'broken' && !readable) throw new Error('unreadable');
                if (id === 'flaky' && flakyFailures-- > 0) throw new Error('transient');
                return { thread: { id, parentThreadId: 'thread', turns: children[id] } };
            }
            return { model: 'mock', thread: { id: 'thread', turns: [] }, data: [] };
        });
        try {
            const f = await fixture({ metadata: { codexLegacyTurns: {} } });
            expect(f.send).not.toHaveBeenCalled();
            expect(f.metadata().codexLegacyTurns).toEqual({ thread: [], child: ['child-old'], flaky: ['flaky-old'], broken: [] });

            // A reply the Hub missed while disconnected must still be recoverable.
            readable = true;
            for (const id of Object.keys(children)) children[id].push(turn(`${id}-new`));
            await (f.root as unknown as { refreshChildren(subscribe: boolean): Promise<void> }).refreshChildren(false);
            expect(replayed(f).filter(body => body.type === 'message').map(body => body.message).sort())
                .toEqual(['broken-new', 'broken-old', 'child-new', 'flaky-new']);
        } finally { request.mockRestore(); }
    });

    it('fails the bind when the capture cannot be persisted', async () => {
        await expect(fixture({ metadata: { codexLegacyTurns: {} }, metadataFlushed: false })).rejects.toThrow('legacy Codex history boundary');
    });
});

describe('optional bounded history replay', () => {
    it.each([
        { configured: ' other, thread ', fullHistory: false, bounded: true },
        { configured: ' * ', fullHistory: false, bounded: true },
        { configured: '*', fullHistory: true, bounded: false },
        { configured: 'other', fullHistory: false, bounded: false },
        { configured: '', fullHistory: false, bounded: false },
    ])('reads the expected history window: %j', async ({ configured, fullHistory, bounded }) => {
        const f = await fixture();
        vi.stubEnv('HAPI_CODEX_LAZY_HISTORY_IDS', configured);
        const request = vi.spyOn(f.root.client, 'request');
        request.mockResolvedValueOnce({ thread: { id: 'thread', historyMode: 'paginated' } });
        if (bounded) request.mockResolvedValueOnce({ data: [{ id: 'new', items: [] }], nextCursor: 'older' });
        else request.mockResolvedValueOnce({ data: [{ id: 'old', items: [] }], nextCursor: 'next' })
            .mockResolvedValueOnce({ data: [{ id: 'new', items: [] }] });
        try {
            expect((await f.root.readThread('thread', fullHistory)).turns).toEqual(
                bounded ? [{ id: 'new', items: [] }] : [{ id: 'old', items: [] }, { id: 'new', items: [] }]);
            const calls = request.mock.calls.filter(([method]) => method === 'thread/turns/list');
            expect(calls).toHaveLength(bounded ? 1 : 2);
            expect(calls[0]?.[1]).toMatchObject(bounded
                ? { sortDirection: 'desc', limit: 1, itemsView: 'full' }
                : { sortDirection: 'asc', itemsView: 'notLoaded' });
        } finally { request.mockRestore(); vi.unstubAllEnvs(); }
    });

    it('retains legacy history reads when the native thread does not support pagination', async () => {
        const f = await fixture();
        vi.stubEnv('HAPI_CODEX_LAZY_HISTORY_IDS', '*');
        const request = vi.spyOn(f.root.client, 'request');
        request.mockResolvedValueOnce({ thread: { id: 'thread' } })
            .mockResolvedValueOnce({ thread: { id: 'thread', turns: [{ id: 'old', items: [] }] } });
        try {
            expect((await f.root.readThread()).turns).toEqual([{ id: 'old', items: [] }]);
            expect(request).toHaveBeenLastCalledWith('thread/read', { threadId: 'thread', includeTurns: true });
        } finally { request.mockRestore(); vi.unstubAllEnvs(); }
    });

    it.each([true, false])('preserves initial subscription and child discovery; selected root: %s', async selected => {
        const f = await fixture();
        vi.stubEnv('HAPI_CODEX_LAZY_HISTORY_IDS', selected ? 'thread' : 'other');
        const request = vi.spyOn(f.root.client, 'request');
        try {
            await f.root.bind('thread', {}, true);
            expect(request).toHaveBeenCalledWith('thread/resume', { threadId: 'thread', excludeTurns: true });
            expect(request.mock.calls.some(([method]) => method === 'thread/list')).toBe(true);
        } finally { request.mockRestore(); vi.unstubAllEnvs(); }
    });

    it('restores loaded child subscriptions, pending questions and live events after a lazy-root reconnect', async () => {
        const f = await fixture();
        vi.stubEnv('HAPI_CODEX_LAZY_HISTORY_IDS', 'thread');
        const question: NativeRequest = { id: 'native-question', method: 'item/tool/requestUserInput', params: {
            threadId: 'child', turnId: 'child-turn', itemId: 'question',
            questions: [{ id: 'choice', header: 'Choose', question: 'Which?', options: [{ label: 'A', description: 'A' }] }]
        } };
        const original = f.root.client.request.bind(f.root.client);
        const request = vi.spyOn(f.root.client, 'request').mockImplementation(async (method, params) => {
            const p = params as Record<string, unknown> | undefined;
            if (method === 'thread/list') return { data: [{ id: 'child', parentThreadId: 'thread' }, { id: 'unloaded', parentThreadId: 'thread' }] };
            if (method === 'thread/loaded/list') return { data: ['child', 'unrelated'] };
            if (method === 'thread/read' && p?.threadId === 'child') return { thread: { id: 'child', parentThreadId: 'thread' } };
            if (method === 'thread/resume' && p?.threadId === 'child') {
                f.native.serverRequest(question);
                f.native.notify('item/completed', { threadId: 'child', turnId: 'child-turn',
                    item: { id: 'answer', type: 'agentMessage', text: 'Child still connected' } });
                return { thread: { id: 'child' } };
            }
            return original(method, params);
        });
        try {
            await f.root.activate();
            f.native.serverRequest(question);
            await vi.waitFor(() => expect(Object.keys(f.state().requests ?? {})).toHaveLength(1));
            const oldKey = Object.keys(f.state().requests!)[0];
            f.native.initialized = false; f.native.abandoned();
            await vi.waitFor(() => expect(request).toHaveBeenCalledWith('thread/resume', { threadId: 'child', excludeTurns: true }));
            await vi.waitFor(() => {
                expect(f.state().completedRequests?.[oldKey]?.status).toBe('canceled');
                expect(Object.keys(f.state().requests ?? {})).toHaveLength(1);
                expect(Object.keys(f.state().requests!)[0]).not.toBe(oldKey);
            });
            const newKey = Object.keys(f.state().requests!)[0];
            await f.rpc.get(RPC_METHODS.Permission)!({ id: newKey, approved: true, answers: { choice: ['A'] } });
            await vi.waitFor(() => expect(f.native.responses).toContainEqual({
                id: 'native-question', result: { answers: { choice: { answers: ['A'] } } }
            }));
            await vi.waitFor(() => expect(f.send).toHaveBeenCalledWith(expect.objectContaining({
                type: 'agent-run-trace', agentId: 'child', message: expect.objectContaining({ type: 'message', message: 'Child still connected' })
            }), expect.any(String)));
            expect(request.mock.calls.some(([method, params]) => method === 'thread/resume'
                && ['unloaded', 'unrelated'].includes(String((params as Record<string, unknown>)?.threadId)))).toBe(false);
            expect(request.mock.calls.some(([method, params]) => method === 'thread/read'
                && (params as Record<string, unknown>)?.includeTurns === true
                && (params as Record<string, unknown>)?.threadId === 'child')).toBe(false);
            expect(request.mock.calls.some(([method, params]) => method === 'thread/turns/list'
                && (params as Record<string, unknown>)?.threadId === 'child')).toBe(false);
        } finally { request.mockRestore(); vi.unstubAllEnvs(); }
    });
});
describe('historical fork during generation', () => {
    it('rejects steered and unknown-status boundaries before creating a child', async () => {
        const create = vi.fn<RootHost['create']>()
        const f = await fixture({ create })
        f.native.thread.turns = [
            { id: 'earlier', status: 'completed', items: [
                { id: 'u1', type: 'userMessage', clientId: 'first' },
                { id: 'u2', type: 'userMessage', clientId: 'steer' }
            ] },
            { id: 'unknown', status: 'unknown', items: [{ id: 'u3', type: 'userMessage', clientId: 'unknown' }] },
            { id: 'running', status: 'inProgress', items: [] }
        ]
        await f.root.refresh()
        await f.root.activate()
        await expect(f.rpc.get(RPC_METHODS.ForkConversation)!({ messageLocalId: 'steer' })).rejects.toThrow('first message')
        await expect(f.rpc.get(RPC_METHODS.ForkConversation)!({ messageLocalId: 'unknown' })).rejects.toThrow('completed')
        expect(create).not.toHaveBeenCalled()
    })
    it('creates a child before a completed turn without interrupting the active source', async () => {
        const initialSettings = vi.fn(async () => {})
        const create = vi.fn<RootHost['create']>(async () => ({ threadId: 'child',
            session: { sessionId: 'child-session' }, initialSettings }) as unknown as SharedCodexRoot)
        const f = await fixture({ create })
        f.native.thread.turns = [
            { id: 'earlier', status: 'completed', items: [{ id: 'u1', type: 'userMessage', clientId: 'local-earlier' }] },
            { id: 'running', status: 'inProgress', items: [{ id: 'u2', type: 'userMessage', clientId: 'local-running' }] }
        ]
        await f.root.refresh()
        await f.root.activate()
        const request = vi.spyOn(f.root.client, 'request')
        const fork = f.rpc.get(RPC_METHODS.ForkConversation)!
        await expect(fork({ messageLocalId: 'local-earlier' })).resolves.toEqual({ nativeSessionId: 'child', sessionId: 'child-session' })
        expect(create).toHaveBeenCalledWith('thread/fork', expect.objectContaining({ threadId: 'thread', beforeTurnId: 'earlier' }), f.root)
        expect(f.state().steeringActive).toBe(true)
        expect(request.mock.calls.some(([method]) => method === 'turn/interrupt')).toBe(false)
        await expect(fork({})).rejects.toThrow('busy')
        await expect(fork({ messageLocalId: 'local-running' })).rejects.toThrow('completed')
        expect(create).toHaveBeenCalledTimes(1)
    })
})

describe('compaction delivery confirmation', () => {
    it('does not turn uncertainty discovered by a cold snapshot into live compaction evidence', async () => {
        const f = await fixture();
        f.native.queue = [{ id: 'old-native', clientUserMessageId: 'old', input: [] }];
        await f.root.refresh();
        f.native.queue = [];
        await f.root.refresh();
        expect(f.uncertain).toHaveBeenCalledWith(['old']);
        f.native.thread.turns.push({ id: 'later', status: 'inProgress', items: [] });
        f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'later' } });
        f.native.notify('item/started', { threadId: 'thread', turnId: 'later', item: { id: 'c', type: 'contextCompaction' } });
        await f.drain();
        expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: [] });
    });

    it('reports only freshly dequeued input as waiting, without acknowledging or replaying it', async () => {
        const f = await fixture();
        const request = vi.spyOn(f.root.client, 'request');
        const turn = await startCompaction(f);
        await vi.waitFor(() => expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: ['input'] }));
        expect(f.consumed).not.toHaveBeenCalled();
        expect(request.mock.calls.some(([method]) => method === 'thread/queue/add')).toBe(false);
        f.native.notify('item/started', { threadId: 'thread', turnId: turn.id,
            item: { id: 'user', type: 'userMessage', clientId: 'input', content: [] } });
        await vi.waitFor(() => expect(f.consumed).toHaveBeenCalledWith(['input'], expect.objectContaining({ steered: undefined, invokedAt: expect.any(Number) })));
        expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: [] });
    });

    it.each(['completed', 'interrupted', 'failed'])('restores uncertainty when the turn is %s without consumption', async status => {
        const f = await fixture();
        const turn = await startCompaction(f);
        await vi.waitFor(() => expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: ['input'] }));
        turn.status = status;
        f.native.notify('turn/completed', { threadId: 'thread', turn });
        await vi.waitFor(() => expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: [] }));
        expect(f.consumed).not.toHaveBeenCalled();
        await startCompaction(f, 'next', 'next-turn');
        await vi.waitFor(() => expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: ['next'] }));
    });

    it('withdraws waiting at compaction completion and ignores child and stale turn events', async () => {
        const f = await fixture();
        const turn = await startCompaction(f);
        await vi.waitFor(() => expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: ['input'] }));
        for (const [threadId, turnId] of [['child', turn.id], ['thread', 'stale']]) {
            f.native.notify('item/completed', { threadId, turnId, item: { id: 'other', type: 'contextCompaction' } });
        }
        await f.drain();
        expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: ['input'] });
        f.native.notify('item/completed', { threadId: 'thread', turnId: turn.id, item: { id: 'compact', type: 'contextCompaction' } });
        await vi.waitFor(() => expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: [] }));
        expect(f.consumed).not.toHaveBeenCalled();
    });

    it('does not keep waiting after native disconnect or stopping', async () => {
        const f = await fixture();
        await startCompaction(f);
        await vi.waitFor(() => expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: ['input'] }));
        f.native.initialized = false;
        f.native.abandoned();
        expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: [] });
        await vi.waitFor(() => expect(f.native.initialized).toBe(true));
        await f.root.refresh();
        expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: [] });
        f.root.stopAccepting();
        expect(f.state()).toMatchObject({ codexCompactionPendingMessageIds: [] });
    });
});

describe('/compact while Codex is busy', () => {
    /** An active turn, plus a spy on every native request the command makes. */
    async function busyFixture() {
        const f = await fixture();
        await f.root.activate();
        const request = vi.spyOn(f.root.client, 'request');
        f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'turn', status: 'inProgress' } });
        return { f, request };
    }
    const refusedNotices = (f: Awaited<ReturnType<typeof fixture>>) =>
        f.events.mock.calls.map(([event]) => event).filter(event => String(event.message ?? '').includes('/compact was not run'));

    it('compacts at once when the thread is idle with an empty queue', async () => {
        const f = await fixture();
        await f.root.activate();
        const request = vi.spyOn(f.root.client, 'request');
        f.submit('/compact', 'compact-idle');
        await vi.waitFor(() => expect(request.mock.calls.some(([method]) => method === 'thread/compact/start')).toBe(true));
        expect(f.consumed).toHaveBeenCalledWith(['compact-idle'], { clearQueuedThinkingGrace: true });
        expect(refusedNotices(f)).toEqual([]);
    });

    it('does not compact while a turn is running or submissions are queued', async () => {
        const { f, request } = await busyFixture();
        f.submit('/compact', 'compact-turn');
        await vi.waitFor(() => expect(f.consumed).toHaveBeenCalledWith(['compact-turn'], { clearQueuedThinkingGrace: true }));
        expect(request.mock.calls.some(([method]) => method === 'thread/compact/start')).toBe(false);
        expect(refusedNotices(f)).toHaveLength(1);
        // A queued submission blocks the command too, once the turn is gone.
        f.native.notify('turn/completed', { threadId: 'thread', turn: { id: 'turn', status: 'completed' } });
        f.submit('A', 'queued-a');
        await vi.waitFor(() => expect(f.native.queue).toHaveLength(1));
        f.submit('/compact', 'compact-queued');
        await vi.waitFor(() => expect(f.consumed).toHaveBeenCalledWith(['compact-queued'], { clearQueuedThinkingGrace: true }));
        expect(request.mock.calls.some(([method]) => method === 'thread/compact/start')).toBe(false);
        expect(refusedNotices(f)).toHaveLength(2);
    });

    it('compacts after an interrupt even though Codex still holds queued input', async () => {
        const { f, request } = await busyFixture();
        f.submit('A', 'held-a');
        await vi.waitFor(() => expect(f.native.queue).toHaveLength(1));
        f.native.notify('turn/completed', { threadId: 'thread', turn: { id: 'turn', status: 'interrupted' } });
        f.submit('/compact', 'compact-interrupted');
        await vi.waitFor(() => expect(f.consumed).toHaveBeenCalledWith(['compact-interrupted'], { clearQueuedThinkingGrace: true }));
        expect(request.mock.calls.some(([method]) => method === 'thread/compact/start')).toBe(true);
        expect(f.native.queue).toHaveLength(1);
        expect(refusedNotices(f)).toEqual([]);
    });

    it('refuses when a turn starts while the queue is read', async () => {
        const f = await fixture();
        await f.root.activate();
        const original = f.root.client.request.bind(f.root.client);
        const request = vi.spyOn(f.root.client, 'request').mockImplementation(async (method, params) => {
            if (method === 'thread/queue/list') {
                // The native drainer starts a turn while the queue is read.
                f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'late', status: 'inProgress' } });
            }
            return await original(method, params as Record<string, unknown>);
        });
        f.submit('/compact', 'compact-race');
        await vi.waitFor(() => expect(f.consumed).toHaveBeenCalledWith(['compact-race'], { clearQueuedThinkingGrace: true }));
        expect(request.mock.calls.some(([method]) => method === 'thread/compact/start')).toBe(false);
        expect(refusedNotices(f)).toHaveLength(1);
    });

    it('lets a message sent after a refused compaction queue normally', async () => {
        const { f, request } = await busyFixture();
        f.submit('/compact', 'compact-busy');
        await vi.waitFor(() => expect(f.consumed).toHaveBeenCalledWith(['compact-busy'], { clearQueuedThinkingGrace: true }));
        f.submit('C', 'later-c');
        await vi.waitFor(() => expect(f.native.queue).toHaveLength(1));
        // The later message stays an ordinary native queued submission.
        expect(f.consumed).not.toHaveBeenCalledWith(['later-c'], { clearQueuedThinkingGrace: true });
        expect(request.mock.calls.some(([method]) => method === 'thread/compact/start')).toBe(false);
    });

    it('does not replay a refused compaction redelivered after the turn ends', async () => {
        const { f, request } = await busyFixture();
        f.submit('/compact', 'compact-redelivered');
        await vi.waitFor(() => expect(f.consumed).toHaveBeenCalledWith(['compact-redelivered'], { clearQueuedThinkingGrace: true }));
        f.native.notify('turn/completed', { threadId: 'thread', turn: { id: 'turn', status: 'failed' } });
        const acked = f.consumed.mock.calls.length;
        // Hub redelivery of the same local id after the turn failed.
        f.submit('/compact', 'compact-redelivered');
        await vi.waitFor(() => expect(f.consumed.mock.calls.length).toBeGreaterThan(acked));
        expect(request.mock.calls.some(([method]) => method === 'thread/compact/start')).toBe(false);
    });

    it('refuses two compaction commands independently without compacting', async () => {
        const { f, request } = await busyFixture();
        f.submit('/compact', 'compact-1');
        f.submit('/compact', 'compact-2');
        await vi.waitFor(() => expect(f.consumed).toHaveBeenCalledWith(['compact-2'], { clearQueuedThinkingGrace: true }));
        expect(f.consumed).toHaveBeenCalledWith(['compact-1'], { clearQueuedThinkingGrace: true });
        expect(request.mock.calls.some(([method]) => method === 'thread/compact/start')).toBe(false);
        expect(refusedNotices(f)).toHaveLength(2);
    });

    it('leaves other slash commands unchanged while a turn is running', async () => {
        const { f, request } = await busyFixture();
        f.submit('/exit', 'exit-id');
        await vi.waitFor(() => expect(f.consumed).toHaveBeenCalledWith(['exit-id'], { clearQueuedThinkingGrace: true }));
        expect(f.events).toHaveBeenCalledWith({ type: 'message', message: expect.stringContaining('End session') });
        expect(request.mock.calls.some(([method]) => method === 'thread/compact/start')).toBe(false);
    });
});

async function completePlan(f: Awaited<ReturnType<typeof fixture>>, status = 'completed') {
    await f.root.applySettings({ collaborationMode: 'plan' });
    const turn = { id: 'plan-turn', status: 'inProgress', items: [{ id: 'plan-item', type: 'plan', text: '# Implement me' }] };
    f.native.thread.turns.push(turn);
    f.native.notify('turn/started', { threadId: 'thread', turn: { id: turn.id } });
    f.native.notify('item/completed', { threadId: 'thread', turnId: turn.id, item: turn.items[0] });
    expect(f.state().codexPlanProposalId).toBeNull();
    turn.status = status;
    f.native.notify('turn/completed', { threadId: 'thread', turn: { id: turn.id, status } });
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledWith(expect.objectContaining({ name: 'ExitPlanMode' }), expect.any(String)));
    return codexPlanProposalId('thread', turn.id, 'plan-item');
}

describe('turn completion ordering', () => {
    it.each(['completed', 'interrupted', 'failed'])('publishes %s completion before ready and never marks a newer turn ready', async status => {
        const f = await fixture();
        f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'first' } });
        await f.drain();
        f.native.notify('turn/completed', { threadId: 'thread', turn: { id: 'first', status } });
        await f.drain();
        const ready = f.events.mock.invocationCallOrder.at(-1)!;
        const terminal = f.send.mock.invocationCallOrder.at(-1)!;
        if (status !== 'interrupted') expect(terminal).toBeLessThan(ready);
        expect(f.events).toHaveBeenCalledWith({ type: 'ready' });
        f.events.mockClear();
        f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'second' } });
        f.native.notify('turn/completed', { threadId: 'thread', turn: { id: 'first', status } });
        await f.drain();
        expect(f.events).not.toHaveBeenCalledWith({ type: 'ready' });
    });

    it('does not publish ready when the next turn starts before completion is projected', async () => {
        const f = await fixture();
        f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'first' } });
        f.native.notify('turn/completed', { threadId: 'thread', turn: { id: 'first', status: 'completed' } });
        f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'second' } });
        await f.drain();
        expect(f.events).not.toHaveBeenCalledWith({ type: 'ready' });
        f.native.notify('turn/completed', { threadId: 'thread', turn: { id: 'second', status: 'completed' } });
        await f.drain();
        expect(f.events).toHaveBeenCalledWith({ type: 'ready' });
    });

    it('keeps the heartbeat busy until queued completion is projected', async () => {
        const f = await fixture();
        const heartbeat = vi.spyOn(f.root.session, 'keepAlive');
        f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'first' } });
        f.native.notify('turn/completed', { threadId: 'thread', turn: { id: 'first', status: 'completed' } });
        await f.drain();
        expect(heartbeat.mock.calls.map(call => call[0])).toEqual([true, false]);
        expect(f.events).toHaveBeenCalledWith({ type: 'ready' });
    });
});

describe('native recap freshness', () => {
    it('drops a recap captured before a new turn and rejects delivery after closure', async () => {
        const f = await fixture();
        await f.root.activate();
        const old = f.root.captureNativeRecap()!;
        f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'new-turn' } });
        old.publish('Outdated recap', 'old');
        f.native.notify('turn/completed', { threadId: 'thread', turn: { id: 'new-turn', status: 'completed' } });
        await vi.waitFor(() => expect(f.events).toHaveBeenCalledWith(expect.objectContaining({ type: 'ready' })));
        old.publish('Outdated recap', 'old');
        expect(f.events).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'recap' }), expect.any(String));
        const fresh = f.root.captureNativeRecap()!;
        fresh.publish('Current recap', 'fresh');
        expect(f.events).toHaveBeenCalledWith({ type: 'recap', text: 'Current recap', flavor: 'codex' }, 'fresh');
        f.events.mockClear();
        await f.root.close(false);
        fresh.publish('Closed recap', 'closed');
        expect(f.events).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'recap' }), expect.any(String));
        expect(f.root.captureNativeRecap()).toBeUndefined();
    });
});

describe('shared async questions', () => {
    it('clears a persisted question answered after resume without loading history', async () => {
        const questionId = 'codex-async-question:thread:ask';
        const f = await fixture({ publishInitialHistory: false, initialState: { codexAsyncQuestions: {
            [questionId]: { tool: 'request_user_input_async', arguments: { questions: [{ id: '0', question: 'Choose?' }] } }
        } } });
        await f.root.activate();
        f.native.thread.turns.push({ id: 'turn', status: 'completed', items: [
            { id: 'ask', type: 'agentMessage', delivery: 'async', questions: [{ title: 'Choose?', options: ['Chat'] }] }
        ] });
        await f.rpc.get('answer-codex-async-question')!({ questionId, answers: { '0': { answers: ['Chat'] } } });
        expect(f.state().codexAsyncQuestions).toEqual({});
    });

    it.each([false, true])('projects async questions and delivers exactly one reply (active turn: %s)', async active => {
        const f = await fixture();
        await f.root.activate();
        const item = { id: 'ask', type: 'agentMessage', delivery: 'async', text: 'Choose a workflow',
            questions: [{ title: 'Workflow?', options: ['Chat', 'Page'] }, { title: 'Details?', options: null }] };
        f.native.thread.turns.push({ id: 'turn', status: active ? 'inProgress' : 'completed', items: [item] });
        f.native.notify('item/completed', { threadId: 'thread', turnId: 'turn', item });
        await vi.waitFor(() => expect(f.send).toHaveBeenCalledWith(expect.objectContaining({
            type: 'tool-call', name: 'request_user_input_async', callId: 'codex-async-question:thread:ask',
            input: expect.objectContaining({ questions: [
                expect.objectContaining({ id: '0', question: 'Workflow?', options: [{ label: 'Chat' }, { label: 'Page' }] }),
                expect.objectContaining({ id: '1', question: 'Details?', options: [] })
            ] })
        }), expect.any(String)));
        expect(f.state()).toMatchObject({ codexAsyncQuestions: {
            'codex-async-question:thread:ask': { tool: 'request_user_input_async' }
        } });
        f.reconnect();
        await f.root.refresh();
        expect(Object.keys(f.state().codexAsyncQuestions ?? {})).toEqual(['codex-async-question:thread:ask']);
        const answer = f.rpc.get('answer-codex-async-question')!;
        const request = { questionId: 'codex-async-question:thread:ask', answers: {
            '0': { answers: ['Page'] }, '1': { answers: ['user_note: private diary'] }
        } };
        await expect(answer({ ...request, answers: {} })).rejects.toThrow('Answer every question');
        const nativeRequest = vi.spyOn(f.root.client, 'request');
        await answer(request);
        expect(f.state().codexAsyncQuestions).toEqual({});
        await answer({ ...request, answers: { '0': { answers: ['Chat'] }, '1': { answers: ['changed'] } } });
        const deliveries = nativeRequest.mock.calls.filter(([method]) => method === (active ? 'turn/steer' : 'thread/queue/add'));
        expect(deliveries).toHaveLength(1);
        expect(JSON.stringify(deliveries[0][1])).toContain('private diary');
        expect(f.send.mock.calls.filter(([body]) => body.type === 'tool-call-result' && body.output?.answers).at(-1)?.[0])
            .toMatchObject({ callId: request.questionId, output: { answers: request.answers } });
        if (active) await vi.waitFor(() => expect(f.root.session.sendUserMessage).toHaveBeenCalledWith(
            'Workflow?\nPage\n\nDetails?\nprivate diary', undefined, `${request.questionId}:answer`
        ));
        await expect(answer({ ...request, questionId: 'codex-async-question:other:ask' })).rejects.toThrow();
        f.send.mockClear();
        f.reconnect();
        await f.root.refresh();
        expect(f.send.mock.calls.some(([body]) => body.type === 'tool-call-result' && body.output?.answers)).toBe(true);
        await answer(request);
        expect(nativeRequest.mock.calls.filter(([method]) => method === (active ? 'turn/steer' : 'thread/queue/add'))).toHaveLength(1);
        expect(f.state().codexAsyncQuestions).toEqual({});
        expect(f.send.mock.calls.filter(([body]) => body.type === 'tool-call-result' && body.output?.answers).at(-1)?.[0])
            .toMatchObject({ callId: request.questionId, output: { answers: request.answers } });
    });

    it('keeps an uncertain reply unresolved and refuses a blind retry', async () => {
        const f = await fixture();
        await f.root.activate();
        const indeterminate = vi.spyOn(f.root.session, 'emitSteerIndeterminate');
        f.native.thread.turns.push({ id: 'turn', status: 'completed', items: [
            { id: 'ask', type: 'agentMessage', delivery: 'async', text: 'Choose', questions: [{ title: 'Choose', options: ['Chat'] }] }
        ] });
        const nativeRequest = f.root.client.request.bind(f.root.client);
        const request = vi.spyOn(f.root.client, 'request').mockImplementation(async (method, params) => {
            if (method === 'thread/queue/add') return {};
            return nativeRequest(method, params);
        });
        const answer = f.rpc.get('answer-codex-async-question')!;
        const payload = { questionId: 'codex-async-question:thread:ask', answers: { '0': { answers: ['Chat'] } } };
        await expect(answer(payload)).rejects.toThrow();
        expect(indeterminate).toHaveBeenCalledWith([`${payload.questionId}:answer`]);
        await expect(answer(payload)).rejects.toThrow('Previous answer delivery is uncertain');
        expect(request.mock.calls.filter(([method]) => method === 'thread/queue/add')).toHaveLength(1);
        expect(f.send.mock.calls.some(([body]) => body.type === 'tool-call-result' && body.output?.answers)).toBe(false);
    });
});

describe('shared settings confirmation', () => {
    it.each([['priority', 'fast'], ['default', 'standard'], ['ultrafast', 'ultrafast']] as const)('publishes the initial native %s tier as HAPI %s before any turn', async (nativeTier, hapiTier) => {
        const f = await fixture({ nativeSettings: { serviceTier: nativeTier } });
        const heartbeat = vi.spyOn(f.root.session, 'keepAlive');
        await f.root.activate();
        expect(heartbeat).toHaveBeenLastCalledWith(false, undefined, expect.objectContaining({ serviceTier: hapiTier }));
        expect(f.native.queue).toHaveLength(0);
    });
    it('reports Ultrafast and Standard after Codex confirms the requested tier', async () => {
        const f = await fixture({ nativeSettings: { serviceTier: 'priority' } });
        await f.root.activate();
        const request = f.root.client.request.bind(f.root.client);
        vi.spyOn(f.root.client, 'request').mockImplementation(async (method, params) => {
            if (method === 'thread/settings/update' && record(params).serviceTier === null) {
                f.native.notify('thread/settings/updated', { threadId: 'thread', threadSettings: {
                    model: 'mock', serviceTier: 'default'
                } });
                return {};
            }
            return request(method, params);
        });

        expect((await f.root.applySettings({ serviceTier: 'ultrafast' })).applied.serviceTier).toBe('ultrafast');
        expect((await f.root.applySettings({ serviceTier: 'standard' })).applied.serviceTier).toBe('standard');
    });
    it('skips the native round trip when the requested state already holds (Codex 0.157 no-op suppression)', async () => {
        const f = await fixture();
        // Cold-resume snapshot: thread/resume reports the active collaboration
        // mode with its built-in instructions expanded inline, and 0.157 emits
        // no thread/settings/updated when the same state is re-applied.
        f.native.notify('thread/settings/updated', { threadId: 'thread', threadSettings: {
            model: 'mock', effort: null,
            collaborationMode: { mode: 'plan', settings: { model: 'mock', reasoning_effort: null, developer_instructions: '# Expanded plan instructions' } }
        } });
        const request = vi.spyOn(f.root.client, 'request');
        const { applied } = await f.root.applySettings({ collaborationMode: 'plan' });
        expect(applied.collaborationMode).toBe('plan');
        expect(request.mock.calls.some(([method]) => method === 'thread/settings/update')).toBe(false);
    });
    it('confirms a lost notification when the native state already matches the request', async () => {
        const f = await fixture();
        const request = vi.spyOn(f.root.client, 'request').mockResolvedValue({});
        vi.useFakeTimers();
        try {
            // No notification will arrive for this update; the native snapshot
            // catching up must still resolve the wait instead of erroring.
            const pending = f.root.applySettings({ model: 'mock2' });
            await vi.advanceTimersByTimeAsync(0);
            const root = f.root as unknown as { settingsNative: Record<string, unknown> };
            root.settingsNative = { ...root.settingsNative, model: 'mock2' };
            await vi.advanceTimersByTimeAsync(15_000);
            await expect(pending).resolves.toHaveProperty('applied');
        } finally { vi.useRealTimers(); request.mockRestore(); }
    });
});

describe('shared permission modes', () => {
    it('switches native auto-review on and back to the human reviewer', async () => {
        const f = await fixture();
        expect((await f.root.applySettings({ permissionMode: 'autoReview' })).applied.permissionMode).toBe('autoReview');
        expect(f.root.client).toMatchObject({ settings: { approvalPolicy: 'on-request', approvalsReviewer: 'auto_review', sandboxPolicy: { type: 'workspaceWrite' } } });
        expect((await f.root.applySettings({ permissionMode: 'default' })).applied.permissionMode).toBe('default');
        expect(f.root.client).toMatchObject({ settings: { approvalsReviewer: 'user' } });
    });
});

describe('shared plan actions', () => {
    it('passes the user prompt through to native Codex with no extra reminder injection', async () => {
        // The hidden HAPI title-check block is now prepended centrally in
        // ApiSession.enqueueUserMessage so every flavor sees it. Codex must
        // therefore not inject its own duplicate `thread/inject_items` call —
        // the runner just forwards whatever text arrived on the user prompt.
        const f = await fixture();
        await f.root.activate();
        f.root.session.updateMetadata(metadata => ({ ...metadata, name: 'Current title' }));
        const request = vi.spyOn(f.root.client, 'request');
        f.postUser({ role: 'user', content: { type: 'text', text: 'A new objective' } }, 'local');
        await vi.waitFor(() => expect(f.native.queue).toHaveLength(1));
        const injectIndex = request.mock.calls.findIndex(([method]) => method === 'thread/inject_items');
        expect(injectIndex).toBe(-1);
    });

    it('applies remote change_title as metadata.name then lets native terminal rename win', async () => {
        const f = await fixture();
        const item = { id: 'title', type: 'mcpToolCall', server: 'hapi', tool: 'change_title',
            arguments: { title: 'Remote title' }, status: 'completed', result: { content: [], isError: false } };
        f.native.notify('item/completed', { threadId: 'thread', turnId: 'turn', item });
        await vi.waitFor(() => expect(f.metadata().name).toBe('Remote title'));
        f.native.notify('thread/name/updated', { threadId: 'thread', threadName: 'Terminal title' });
        await vi.waitFor(() => expect(f.metadata().name).toBe('Terminal title'));
        await f.root.refresh();
        expect(f.metadata().name).toBe('Terminal title');
    });

    it('preserves content while native turns, mode changes and disconnects withdraw controls', async () => {
        const f = await fixture();
        const id = await completePlan(f);
        expect(f.state().codexPlanProposalId).toBe(id);
        expect(f.state().requests).toEqual({});
        await f.root.applySettings({ collaborationMode: 'default' });
        expect(f.state().codexPlanProposalId).toBeNull();
        await f.root.applySettings({ collaborationMode: 'plan' });
        expect(f.state().codexPlanProposalId).toBe(id);
        f.native.initialized = false; f.native.abandoned();
        expect(f.state().codexPlanProposalId).toBeNull();
        await vi.waitFor(() => expect(f.state().codexPlanProposalId).toBe(id));
        f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'new' } });
        f.native.notify('turn/completed', { threadId: 'thread', turn: { id: 'plan-turn', status: 'completed' } });
        expect(f.state().codexPlanProposalId).toBeNull();
        expect(f.send.mock.calls.some(([message]) => message.input?.plan === '# Implement me')).toBe(true);
    });

    it.each(['failed', 'interrupted'])('does not offer a proposal from a %s turn', async status => {
        const f = await fixture();
        await completePlan(f, status);
        await f.root.refresh();
        expect(f.state().codexPlanProposalId).toBeNull();
    });

    it('uses only the latest root turn when replaying history', async () => {
        const f = await fixture();
        const id = await completePlan(f);
        f.reconnect();
        await f.root.refresh();
        await vi.waitFor(() => expect(f.state().codexPlanProposalId).toBe(id));
        f.native.thread.turns.push({ id: 'new', status: 'completed', items: [] });
        await f.root.refresh();
        expect(f.state().codexPlanProposalId).toBeNull();
        f.native.notify('item/completed', { threadId: 'child', turnId: 'child-turn', item: { id: 'p', type: 'plan', text: 'child' } });
        expect(f.state().codexPlanProposalId).toBeNull();
    });

    it('switches mode and submits once across repeated Web actions and lost replies', async () => {
        const f = await fixture();
        await f.root.activate();
        const id = await completePlan(f);
        const action = () => f.rpc.get(RPC_METHODS.ImplementCodexPlan)!({ planId: id });
        const request = vi.spyOn(f.root.client, 'request');
        expect(await Promise.all([action(), action()])).toEqual([{ ok: true }, { ok: true }]);
        f.reconnect();
        expect(await action()).toEqual({ ok: true });
        expect(request.mock.calls.filter(([method]) => method === 'thread/queue/add')).toHaveLength(1);
        const settingsIndex = request.mock.calls.findIndex(([method]) => method === 'thread/settings/update');
        const queueIndex = request.mock.calls.findIndex(([method]) => method === 'thread/queue/add');
        expect(settingsIndex).toBeLessThan(queueIndex);
        expect(request.mock.calls[settingsIndex][1]).toMatchObject({ collaborationMode: { mode: 'default' } });
        expect(f.native.queue[0]).toMatchObject({ input: [{ type: 'text', text: 'Implement the plan.' }] });
        expect(f.state().codexPlanProposalId).toBeNull();
    });

    it('does not let a slow history snapshot resurrect a plan after native continuation', async () => {
        const f = await fixture();
        await completePlan(f);
        const request = f.root.client.request.bind(f.root.client);
        let release!: () => void;
        const blocked = new Promise<void>(resolve => { release = resolve; });
        let reading!: () => void;
        const started = new Promise<void>(resolve => { reading = resolve; });
        vi.spyOn(f.root.client, 'request').mockImplementation(async (method, params) => {
            const result = await request(method, params);
            if (method === 'thread/read' && (params as { includeTurns?: boolean }).includeTurns) {
                reading(); await blocked;
            }
            return result;
        });
        const refresh = f.root.refresh();
        await started;
        f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'terminal-continued' } });
        release(); await refresh;
        expect(f.state().codexPlanProposalId).toBeNull();
    });

    it('does not change mode when native input appears during the action preflight', async () => {
        const f = await fixture();
        await f.root.activate();
        const id = await completePlan(f);
        const request = f.root.client.request.bind(f.root.client);
        const spy = vi.spyOn(f.root.client, 'request').mockImplementation(async (method, params) => {
            const result = await request(method, params);
            if (method === 'thread/queue/list') f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'terminal' } });
            return result;
        });
        expect(await f.rpc.get(RPC_METHODS.ImplementCodexPlan)!({ planId: id })).toMatchObject({ ok: false, code: 'stale_plan' });
        expect(spy.mock.calls.some(([method]) => method === 'thread/settings/update')).toBe(false);
        expect(f.native.queue).toHaveLength(0);
    });

    it('rejects stale proposals and native activity arriving during the mode switch', async () => {
        const f = await fixture();
        await f.root.activate();
        const id = await completePlan(f);
        const action = (planId = id) => f.rpc.get(RPC_METHODS.ImplementCodexPlan)!({ planId });
        expect(await action('old')).toMatchObject({ ok: false, code: 'stale_plan' });
        const request = f.root.client.request.bind(f.root.client);
        vi.spyOn(f.root.client, 'request').mockImplementation(async (method, params) => {
            const result = await request(method, params);
            if (method === 'thread/settings/update') f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'terminal' } });
            return result;
        });
        expect(await action()).toMatchObject({ ok: false, code: 'stale_plan' });
        expect(f.native.queue).toHaveLength(0);
    });

    it('does not resend an implementation with an unknown queue outcome', async () => {
        const f = await fixture();
        await f.root.activate();
        const id = await completePlan(f);
        const request = f.root.client.request.bind(f.root.client);
        const spy = vi.spyOn(f.root.client, 'request').mockImplementation(async (method, params) => {
            const result = await request(method, params);
            // An invalid response schema leaves delivery indeterminate even after acceptance.
            return method === 'thread/queue/add' ? {} : result;
        });
        const action = () => f.rpc.get(RPC_METHODS.ImplementCodexPlan)!({ planId: id });
        expect(await action()).toMatchObject({ ok: false, code: 'indeterminate' });
        f.native.queue = []; // Absence is not proof of cancellation or delivery.
        expect(await action()).toMatchObject({ ok: false, code: 'indeterminate' });
        expect(spy.mock.calls.filter(([method]) => method === 'thread/queue/add')).toHaveLength(1);
    });
});

describe('shared steering availability', () => {
    it('restores controls and tool history when whole-thread hydration exceeds the transport limit', async () => {
        const f = await fixture();
        await f.root.activate();
        const user = { id: 'prompt', type: 'userMessage', clientId: 'accepted', content: [{ type: 'text', text: 'Draw' }] };
        const command = { id: 'command', type: 'commandExecution', command: 'render', status: 'completed', aggregatedOutput: 'Rendered page' };
        f.native.thread.turns = [
            { id: 'old', status: 'completed', items: [user, command] },
            { id: 'busy', status: 'inProgress', items: [] }
        ];
        const original = f.root.client.request.bind(f.root.client);
        vi.spyOn(f.root.client, 'request').mockImplementation(async (method, raw) => {
            const params = raw as Record<string, unknown>;
            if (method === 'thread/resume' || method === 'thread/read') {
                if (method === 'thread/resume' ? !params.excludeTurns : params.includeTurns) {
                    throw new Error('Shared Codex connection closed: oversized history');
                }
                return { model: 'mock', thread: { id: 'thread', historyMode: 'paginated', turns: [] } };
            }
            if (method === 'thread/turns/list') {
                if (params.itemsView === 'full') throw new Error('Shared Codex connection closed: oversized turn');
                return params.cursor ? { data: [{ id: 'busy', status: 'inProgress', items: [] }] }
                    : { data: [{ id: 'old', status: 'completed', items: [] }], nextCursor: 'next-turn' };
            }
            if (method === 'thread/items/list') {
                if (params.limit !== 1) throw new Error('Shared Codex connection closed: oversized item batch');
                return params.cursor ? { data: [{ turnId: 'old', item: command }] }
                    : { data: [{ turnId: 'old', item: user }], nextCursor: 'next-item' };
            }
            return original(method, raw);
        });
        // Directly exercise refresh too: the old implementation fails here,
        // instead of merely timing out inside its reconnect retry loop.
        await f.root.refresh();
        f.native.initialized = false; f.native.abandoned();
        expect(f.state().steeringActive).toBe(false);
        await vi.waitFor(() => expect(f.state().steeringActive).toBe(true));
        expect(f.root.session.sendUserMessage).toHaveBeenCalledWith('Draw', undefined, 'accepted');
        expect(f.send).toHaveBeenCalledWith(expect.objectContaining({
            type: 'tool-call-result', output: expect.objectContaining({ stdout: 'Rendered page' })
        }), expect.any(String));
    });

    it('keeps idle sessions online without polling usage or publishing agent-state updates', async () => {
        const f = await fixture();
        const requests = vi.spyOn(f.root.client, 'request');
        const heartbeat = vi.spyOn(f.root.session, 'keepAlive');
        const updates = f.updateState.mock.calls.length;
        vi.useFakeTimers();

        await f.root.activate();
        await vi.advanceTimersByTimeAsync(5 * 60_000);

        expect(heartbeat).toHaveBeenCalled();
        expect(requests).not.toHaveBeenCalled();
        expect(f.updateState).toHaveBeenCalledTimes(updates);
    });

    it('does not revive an orphaned in-progress turn behind a completed latest turn', async () => {
        const f = await fixture();
        const heartbeat = vi.spyOn(f.root.session, 'keepAlive');
        f.native.thread.turns = [
            { id: 'orphaned', status: 'inProgress', items: [] },
            { id: 'latest', status: 'completed', items: [] }
        ];

        await f.root.refresh();

        expect(heartbeat).toHaveBeenLastCalledWith(false, undefined, expect.any(Object));
        expect(f.state().steeringActive).toBe(false);
    });

    it('publishes root turn transitions, ignores child turns, and clears on shutdown', async () => {
        const f = await fixture();
        expect(f.state().steeringActive).toBe(false);
        f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'turn' } });
        expect(f.state().steeringActive).toBe(true);
        f.native.notify('turn/completed', { threadId: 'thread', turn: { id: 'old-turn' } });
        expect(f.state().steeringActive).toBe(true);
        f.native.notify('turn/completed', { threadId: 'thread', turn: { id: 'turn', status: 'completed' } });
        expect(f.state().steeringActive).toBe(false);
        f.native.notify('turn/started', { threadId: 'child', turn: { id: 'child-turn' } });
        expect(f.state().steeringActive).toBe(false);
        f.native.notify('turn/started', { threadId: 'thread', turn: { id: 'next' } });
        f.root.stopAccepting();
        expect(f.state().steeringActive).toBe(false);
    });

    it('reconciles native and Hub reconnects without publishing on every refresh', async () => {
        const f = await fixture();
        const updates = f.updateState.mock.calls.length;
        await f.root.refresh(); await f.root.refresh();
        expect(f.updateState).toHaveBeenCalledTimes(updates);
        f.native.thread.turns = [{ id: 'busy', status: 'inProgress', items: [] }];
        f.reconnect();
        await vi.waitFor(() => expect(f.state().steeringActive).toBe(true));
        f.native.initialized = false; f.native.abandoned();
        expect(f.state().steeringActive).toBe(false);
        await vi.waitFor(() => expect(f.state().steeringActive).toBe(true));
        f.native.thread.turns = [{ id: 'busy', status: 'completed', items: [] }];
        f.reconnect();
        await vi.waitFor(() => expect(f.state().steeringActive).toBe(false));
    });

    it('confirms a pending stop before a stalled queue projection drains', async () => {
        const roots = new Map<string, SharedCodexRoot>();
        const finalize = vi.fn(async () => {});
        const archive = createRootArchive(roots, new WeakSet(), finalize);
        const f = await fixture(archive);
        roots.set(f.root.threadId, f.root);
        const queue = Promise.withResolvers<{ data: never[] }>();
        const started = Promise.withResolvers<void>();
        const reply = Promise.withResolvers<void>();
        vi.spyOn(f.root.client, 'request').mockImplementation(async method => {
            if (method === 'thread/queue/list') { started.resolve(); return queue.promise; }
            if (method === 'thread/archive') return reply.promise;
            throw new Error('Unexpected ' + method);
        });
        try {
            f.native.notify('thread/queue/changed', { threadId: 'thread' });
            await started.promise;
            const answer = { threadId: 'thread', turnId: 'turn', item: { type: 'agentMessage', id: 'answer', text: 'final reply' } };
            f.native.notify('item/completed', answer);
            f.native.notify('thread/started', { thread: { id: 'child', parentThreadId: 'thread' } });
            f.native.notify('item/completed', { ...answer, threadId: 'child', item: { ...answer.item, text: 'child reply' } });
            f.native.notify('item/completed', { ...answer, threadId: 'unrelated' });
            const stopping = archive.end(f.root);
            f.native.notify('thread/archived', { threadId: 'thread' });
            await new Promise(resolve => setImmediate(resolve));
            expect(finalize).toHaveBeenCalledExactlyOnceWith(f.root);
            await stopping;

            // Disconnect cancels outstanding native reads. Already received
            // transcript events must drain before the session closes.
            const death = vi.spyOn(f.session, 'sendSessionDeath');
            const closing = f.root.close(true);
            f.native.notify('item/completed', { ...answer, item: { ...answer.item, id: 'late' } });
            queue.reject(new Error('Shared Codex client detached'));
            await closing;
            expect(f.send.mock.calls.map(([body]) => body)).toMatchObject([
                { type: 'message', message: 'final reply' },
                { type: 'agent-run-trace', agentId: 'child', message: { message: 'child reply' } }
            ]);
            expect(f.root.client.request).not.toHaveBeenCalledWith('thread/read', expect.anything());
            expect(f.send.mock.invocationCallOrder.at(-1)).toBeLessThan(death.mock.invocationCallOrder[0]);
        } finally {
            queue.resolve({ data: [] });
            reply.resolve();
            await f.drain();
        }
    });

    it('only confirms an archive notification for the bound root', async () => {
        const end = vi.fn<RootHost['end']>(async () => {});
        const f = await fixture({ end });
        f.native.notify('thread/archived', {});
        f.native.notify('thread/archived', { threadId: 'other' });
        await f.drain();
        expect(end).not.toHaveBeenCalled();
        f.native.notify('thread/archived', { threadId: 'thread' });
        await f.drain();
        expect(end).toHaveBeenCalledExactlyOnceWith(f.root, false);
    });

    it('ends the shared root on hub-archived metadata (#1911 C2 / AC6)', async () => {
        const end = vi.fn<RootHost['end']>(async () => {});
        const f = await fixture({ end });
        await f.root.activate();
        expect(f.hubArchivedListenerCount()).toBe(1);
        f.emitHubArchived();
        await vi.waitFor(() => expect(end).toHaveBeenCalledTimes(1));
        expect(end.mock.calls[0]?.[0]).toBe(f.root);
    });

    it('ends when hubArchived was latched before activate (production order, #1911 AC6)', async () => {
        // Bootstrap may refuse CAS / noteHubArchived before Codex bind+activate
        // registers controls — same late-listener miss as other flavors.
        const end = vi.fn<RootHost['end']>(async () => {});
        const f = await fixture({ hubArchived: true, end });
        await f.root.activate();
        await vi.waitFor(() => expect(end).toHaveBeenCalledTimes(1));
    });
});

describe('capacity recovery', () => {
    it('continues a failed turn once without replaying the user message or showing repeated errors', async () => {
        const f = await fixture();
        await f.root.activate();
        vi.useFakeTimers();
        const turn = { id: 'original', status: 'inProgress', items: [] as unknown[] };
        f.native.thread.turns.push(turn);
        f.native.notify('turn/started', { threadId: 'thread', turn });
        f.native.notify('thread/status/changed', { threadId: 'thread', status: { type: 'systemError' } });
        const error = { message: 'Selected model is at capacity. Please try a different model.' };
        f.native.notify('error', { threadId: 'thread', turnId: turn.id, error, willRetry: false });
        turn.status = 'failed';
        f.native.notify('turn/completed', { threadId: 'thread', turn: { ...turn, error } });
        await f.drain();
        expect(f.send).not.toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('Codex error') }), expect.anything());
        await vi.advanceTimersByTimeAsync(2000);
        await (f.root as unknown as { capacityWork: Promise<void> }).capacityWork;
        await f.drain();
        expect(f.native.thread.turns).toHaveLength(2);
        expect(f.native.thread.turns[1].items).toEqual([expect.objectContaining({ type: 'userMessage', content: [expect.objectContaining({ text: expect.stringContaining('Continue the interrupted task') })] })]);
        expect(f.native.queue).toHaveLength(0);
    });

    it('keeps a queued user message and reports the failure instead of inserting a continuation', async () => {
        const f = await fixture();
        await f.root.activate();
        vi.useFakeTimers();
        const turn = { id: 'original', status: 'inProgress', items: [] as unknown[] };
        f.native.thread.turns.push(turn);
        f.native.notify('turn/started', { threadId: 'thread', turn });
        const error = { message: 'Selected model is at capacity' };
        turn.status = 'failed';
        f.native.notify('turn/completed', { threadId: 'thread', turn: { ...turn, error } });
        await f.drain();
        f.native.queue.push({ id: 'user-native', clientUserMessageId: 'user', input: [{ type: 'text', text: 'new instruction' }] });
        await vi.advanceTimersByTimeAsync(2000);
        await (f.root as unknown as { capacityWork: Promise<void> }).capacityWork;
        expect(f.native.queue).toHaveLength(1);
        expect(f.send).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('Selected model is at capacity') }), expect.anything());
    });
    it('stops after three continuations and shows the final failure once', async () => {
        const f = await fixture();
        await f.root.activate();
        vi.useFakeTimers();
        let turn = { id: 'original', status: 'inProgress', items: [] as unknown[] };
        f.native.thread.turns.push(turn);
        f.native.notify('turn/started', { threadId: 'thread', turn });
        const error = { message: 'Selected model is at capacity' };
        for (let attempt = 0; attempt < 4; attempt++) {
            turn.status = 'failed';
            f.native.notify('turn/completed', { threadId: 'thread', turn: { ...turn, error } });
            await f.drain();
            if (attempt === 3) break;
            await vi.advanceTimersByTimeAsync(2000 * 2 ** attempt);
            await (f.root as unknown as { capacityWork: Promise<void> }).capacityWork;
            await f.drain();
            turn = f.native.thread.turns.at(-1)!;
            turn.id = `retry-${attempt}`;
            // The mock turn id is replaced to model distinct native turns.
            f.native.notify('turn/started', { threadId: 'thread', turn });
            await f.drain();
        }
        expect(f.native.thread.turns).toHaveLength(4);
        expect(f.send.mock.calls.filter(([message]) => String(message.message).includes('Selected model is at capacity'))).toHaveLength(1);
        f.native.notify('error', { threadId: 'thread', turnId: turn.id, error, willRetry: false });
        await f.drain();
        await vi.advanceTimersByTimeAsync(20000);
        expect(f.native.thread.turns).toHaveLength(4);
        expect(f.send.mock.calls.filter(([message]) => String(message.message).includes('Selected model is at capacity'))).toHaveLength(1);
    });

    it('does not start another turn when Codex is already retrying', async () => {
        const f = await fixture();
        await f.root.activate();
        vi.useFakeTimers();
        const turn = { id: 'original', status: 'inProgress', items: [] as unknown[] };
        f.native.thread.turns.push(turn);
        f.native.notify('turn/started', { threadId: 'thread', turn });
        f.native.notify('thread/status/changed', { threadId: 'thread', status: { type: 'systemError' } });
        f.native.notify('error', { threadId: 'thread', turnId: turn.id, error: { message: 'Selected model is at capacity' }, willRetry: true });
        await f.drain();
        await vi.advanceTimersByTimeAsync(12000);
        expect(f.native.thread.turns).toHaveLength(1);
        expect(f.send).not.toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('Codex error') }), expect.anything());
    });

    it('reports an unconfirmed continuation without submitting a second one', async () => {
        const f = await fixture();
        await f.root.activate();
        vi.useFakeTimers();
        const original = f.root.client.request.bind(f.root.client);
        const request = vi.spyOn(f.root.client, 'request');
        request.mockImplementation((method, params) => method === 'thread/queue/start'
            ? Promise.reject(new Error('connection lost')) : original(method, params));
        const turn = { id: 'original', status: 'inProgress', items: [] as unknown[] };
        f.native.thread.turns.push(turn);
        f.native.notify('turn/started', { threadId: 'thread', turn });
        turn.status = 'failed';
        f.native.notify('turn/completed', { threadId: 'thread', turn: { ...turn, error: { message: 'Selected model is at capacity' } } });
        await f.drain();
        await vi.advanceTimersByTimeAsync(2000);
        await (f.root as unknown as { capacityWork: Promise<void> }).capacityWork;
        await vi.advanceTimersByTimeAsync(30000);
        expect(f.native.queue).toHaveLength(1);
        expect(request.mock.calls.filter(([method]) => method === 'thread/queue/add')).toHaveLength(1);
        expect(f.send).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('not confirmed') }), expect.anything());
    });

});

describe('prompt hook block', () => {
    const reason = 'Codex plan allowance at or below 1%. Wait for the limit to reset.';
    const run = (status: string, eventName = 'userPromptSubmit') => ({
        id: 'user-prompt-submit:0:/hooks.json', eventName, handlerType: 'command', executionMode: 'sync', scope: 'turn',
        status, statusMessage: 'Checking Codex quota', entries: status === 'blocked' ? [{ kind: 'feedback', text: reason }] : []
    });
    /** The observed Codex 0.177.3 order for a queued prompt its hook discards. */
    async function blockedTurn(f: Awaited<ReturnType<typeof fixture>>, hook: ReturnType<typeof run>) {
        f.native.queue = [];
        f.native.notify('thread/queue/changed', { threadId: 'thread' });
        const turn = { id: 't1', status: 'inProgress', items: [] };
        f.native.notify('turn/started', { threadId: 'thread', turn });
        f.native.notify('hook/completed', { threadId: 'thread', turnId: 't1', run: hook });
        f.native.notify('turn/completed', { threadId: 'thread', turn: { ...turn, status: 'completed' } });
        await f.drain();
    }

    it('shows the hook reason as a session notice and keeps the vanished input unresolved', async () => {
        const f = await fixture();
        await f.root.activate();
        f.postUser({ role: 'user', content: { type: 'text', text: 'A' } }, 'local-a');
        await vi.waitFor(() => expect(f.native.queue.length).toBe(1));
        await blockedTurn(f, run('blocked'));
        expect(f.events).toHaveBeenCalledWith({ type: 'message', message: `A prompt hook blocked a Codex turn: ${reason}` });
        // No native evidence ties the turn to this submission: never a guessed outcome.
        expect(f.consumed).not.toHaveBeenCalled();
    });

    it('reports only the feedback entry, not warnings or context that precede it', async () => {
        const f = await fixture();
        await f.root.activate();
        await blockedTurn(f, { ...run('blocked'), entries: [
            { kind: 'warning', text: 'w'.repeat(2_000) }, { kind: 'context', text: 'extra context' }, { kind: 'feedback', text: reason }
        ] });
        expect(f.events).toHaveBeenCalledWith({ type: 'message', message: `A prompt hook blocked a Codex turn: ${reason}` });
    });

    it.each([['an allowed prompt', run('completed')], ['a block from another hook event', run('blocked', 'stop')]])(
        'posts nothing for %s', async (_, hook) => {
            const f = await fixture();
            await f.root.activate();
            await blockedTurn(f, hook);
            expect(f.events.mock.calls.map(([event]) => event).filter(event => String(event.message ?? '').includes('prompt hook'))).toEqual([]);
        });
});

describe('shared Codex skills', () => {
    const plugin = { name: 'tools:review', description: 'Review code', enabled: true, scope: 'user',
        path: '/plugins/cache/tools/1.0/codex/skills/review/SKILL.md' };
    const local = { name: 'local-test-skill', description: 'Local' };
    const summary = { name: plugin.name, description: plugin.description };

    afterEach(() => { vi.restoreAllMocks(); });

    it('uses the activated directory for both skill sources on an early picker request', async () => {
        const f = await fixture();
        const cwd = join(f.metadata().path, 'activated');
        vi.spyOn(skills, 'listSkills').mockImplementation(async dir => dir === cwd ? [local] : [{ name: 'wrong-dir' }]);
        const list = vi.mocked(f.root.client.listSkills).mockResolvedValue({ data: [{ cwd, skills: [
            plugin, { ...plugin, path: '/duplicate/SKILL.md' }, { ...plugin, name: 'tools:disabled', enabled: false }
        ] }] });
        // The composer can request skills before the session-ready event.
        const response = f.rpc.get(RPC_METHODS.ListSkills)!({ flavor: 'codex' });
        f.root.acceptSettings({ model: 'mock', cwd });
        await f.root.activate();
        expect(await response).toEqual({ success: true, skills: [local, summary] });
        expect(list).toHaveBeenCalledWith(expect.objectContaining({ cwds: [cwd] }));
        expect(list).toHaveBeenCalledTimes(1);
    });

    it('keeps local skills when native listing fails and respects disabled matches after recovery', async () => {
        const f = await fixture();
        const cwd = f.metadata().path;
        vi.spyOn(skills, 'listSkills').mockResolvedValue([local]);
        vi.mocked(f.root.client.listSkills).mockRejectedValueOnce(new Error('unavailable'))
            .mockResolvedValue({ data: [{ cwd, skills: [{ ...plugin, name: 'local-test-skill', enabled: false }] }] });
        await f.root.activate();
        const list = f.rpc.get(RPC_METHODS.ListSkills)!;
        expect(await list({})).toEqual({ success: true, skills: [local] });
        expect(await list({})).toEqual({ success: true, skills: [] });
    });

    it('returns local skills before the Hub deadline if Codex stalls', async () => {
        const f = await fixture();
        vi.spyOn(skills, 'listSkills').mockResolvedValue([local]);
        vi.mocked(f.root.client.listSkills).mockImplementation(() => new Promise(() => {}));
        await f.root.activate();
        vi.useFakeTimers();
        const result = f.rpc.get(RPC_METHODS.ListSkills)!({});
        await vi.advanceTimersByTimeAsync(7_999);
        expect(await Promise.race([result, Promise.resolve('pending')])).toEqual({ success: true, skills: [local] });
    });

    it('retains enabled and disabled names across failures until a successful empty inventory', async () => {
        const f = await fixture();
        const cwd = f.metadata().path;
        vi.spyOn(skills, 'listSkills').mockResolvedValue([local]);
        vi.mocked(f.root.client.listSkills)
            .mockResolvedValueOnce({ data: [{ cwd, skills: [plugin, { ...plugin, name: local.name, enabled: false }] }] })
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce({ data: [{ cwd, skills: [], errors: ['unavailable'] }] })
            .mockResolvedValueOnce({ data: [{ cwd, skills: [] }] })
            .mockRejectedValue(new Error('offline'));
        await f.root.activate();
        const list = f.rpc.get(RPC_METHODS.ListSkills)!;
        const expected = { success: true, skills: [summary] };
        expect(await list({})).toEqual(expected);
        expect(await list({})).toEqual(expected);
        expect(await list({})).toEqual(expected);
        expect(await list({})).toEqual({ success: true, skills: [local] });
        expect(await list({})).toEqual({ success: true, skills: [local] });
    });

    it('isolates local scan errors and never falls back to another working directory', async () => {
        const f = await fixture();
        const cwd = f.metadata().path;
        vi.spyOn(skills, 'listSkills').mockRejectedValue(new Error('invalid manifest'));
        vi.mocked(f.root.client.listSkills).mockResolvedValueOnce({ data: [{ cwd, skills: [plugin] }] })
            .mockRejectedValue(new Error('offline'));
        await f.root.activate();
        const list = f.rpc.get(RPC_METHODS.ListSkills)!;
        expect(await list({})).toEqual({ success: true, skills: [summary] });
        f.root.acceptSettings({ model: 'mock', cwd: join(cwd, 'other') });
        expect(await list({})).toEqual({ success: false, error: expect.any(String) });
    });

    it('does not start a native request after the picker timed out waiting for activation', async () => {
        const f = await fixture();
        vi.spyOn(skills, 'listSkills').mockResolvedValue([local]);
        vi.useFakeTimers();
        const result = f.rpc.get(RPC_METHODS.ListSkills)!({});
        await vi.advanceTimersByTimeAsync(5_000);
        expect(await result).toEqual({ success: true, skills: [local] });
        await f.root.activate();
        await vi.advanceTimersByTimeAsync(0);
        expect(f.root.client.listSkills).not.toHaveBeenCalled();
    });

    it('uses late native results without letting an older response overwrite a newer one', async () => {
        const f = await fixture();
        const cwd = f.metadata().path;
        vi.spyOn(skills, 'listSkills').mockResolvedValue([]);
        type Response = Awaited<ReturnType<CodexAppServerClient['listSkills']>>;
        let finish!: (result: Response) => void;
        const slow = () => new Promise<Response>(resolve => { finish = resolve; });
        vi.mocked(f.root.client.listSkills).mockImplementationOnce(slow)
            .mockRejectedValueOnce(new Error('offline')).mockImplementationOnce(slow)
            .mockResolvedValueOnce({ data: [{ cwd, skills: [] }] }).mockRejectedValue(new Error('offline'));
        await f.root.activate();
        vi.useFakeTimers();
        const list = f.rpc.get(RPC_METHODS.ListSkills)!;
        const first = list({});
        await vi.advanceTimersByTimeAsync(5_000);
        expect(await first).toEqual({ success: true, skills: [] });
        finish({ data: [{ cwd, skills: [plugin] }] });
        await vi.advanceTimersByTimeAsync(0);
        expect(await list({})).toEqual({ success: true, skills: [summary] });
        const second = list({});
        await vi.advanceTimersByTimeAsync(5_000);
        expect(await second).toEqual({ success: true, skills: [summary] });
        expect(await list({})).toEqual({ success: true, skills: [] });
        finish({ data: [{ cwd, skills: [plugin] }] });
        await vi.advanceTimersByTimeAsync(0);
        expect(await list({})).toEqual({ success: true, skills: [] });
    });
});
