import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import type { ApiSessionClient } from '@/api/apiSession';
import type { Metadata } from '@/api/types';
import { SharedCodexProjection, inputText } from './projection';
import { codexPlanProposalId } from './plan';
import { extractNotifySummary } from '@hapi/protocol/messages';

// Several tests read vi.fn() call history through the session client, so the
// cast must keep the mock visible instead of erasing it.
type SessionClient = ApiSessionClient & { updateAgentState: Mock };

describe('shared history projection', () => {
    it('folds backlog and repeated reconnects into one metadata write while preserving fork points', async () => {
        let metadata: Metadata = { path: '/tmp', host: 'fixture' };
        const updates: Array<(current: Metadata) => Metadata> = [];
        const sendUserMessage = vi.fn();
        const projection = new SharedCodexProjection({
            getMetadata: () => metadata, updateAgentState: vi.fn(),
            updateMetadata: (update: (current: Metadata) => Metadata) => updates.push(update),
            sendUserMessage
        } as unknown as ApiSessionClient, 'thread', async () => {});
        const turns = Array.from({ length: 1_000 }, (_, index) => ({
            id: `turn-${index}`, status: 'completed', items: [{
                id: `item-${index}`, clientId: `prompt-${index}`, type: 'userMessage',
                content: [{ type: 'text', text: `Prompt ${index}` }]
            }]
        }));
        await projection.history({ id: 'thread', turns });
        projection.reset();
        await projection.history({ id: 'thread', turns });
        expect(updates).toHaveLength(1);

        metadata = updates[0]!({ ...metadata, conversationHistoryTurns: { imported: 'other-thread' } });
        expect(Object.keys(metadata.conversationHistoryTurns ?? {})).toHaveLength(1_001);
        expect(metadata.conversationHistoryTurns?.['prompt-999']).toBe('turn-999');
        expect(metadata.conversationHistoryTurns?.imported).toBe('other-thread');
        expect(Object.keys(metadata.conversationHistoryPoints ?? {})).toHaveLength(1_000);
        expect(updates[0]!(metadata)).toBe(metadata);

        projection.reset();
        await projection.history({ id: 'thread', turns });
        expect(updates).toHaveLength(1);
        expect(sendUserMessage).toHaveBeenCalledWith('Prompt 999', undefined, 'prompt-999');
    });

    it('queues emitted fork points immediately during replay when a later item stalls, then coalesces the rest', async () => {
        let metadata: Metadata = { path: '/tmp', host: 'fixture' };
        const updates: Array<(current: Metadata) => Metadata> = [];
        const sentUsers = new Set<string>();
        let releaseSecond!: () => void;
        const secondCommitted = new Promise<void>(resolve => { releaseSecond = resolve; });
        const committed = vi.fn(async (id: string) => {
            if (id === 'u-2') await secondCommitted;
        });

        const projection = new SharedCodexProjection({
            getMetadata: () => metadata, updateAgentState: vi.fn(),
            updateMetadata: (update: (current: Metadata) => Metadata) => updates.push(update),
            sendUserMessage: (_text: string, _meta?: unknown, localId?: string) => {
                if (localId) sentUsers.add(localId);
            }
        } as unknown as ApiSessionClient, 'thread', committed);

        const turns = [
            { id: 'turn-1', status: 'completed', items: [{ id: 'i1', clientId: 'u-1', type: 'userMessage', content: [{ type: 'text', text: 'First' }] }] },
            { id: 'turn-2', status: 'completed', items: [{ id: 'i2', clientId: 'u-2', type: 'userMessage', content: [{ type: 'text', text: 'Second' }] }] },
            { id: 'turn-3', status: 'completed', items: [{ id: 'i3', clientId: 'u-3', type: 'userMessage', content: [{ type: 'text', text: 'Third' }] }] }
        ];

        const replayPromise = projection.history({ id: 'thread', turns });
        await vi.waitFor(() => expect(committed).toHaveBeenCalledWith('u-2', undefined, true));
        expect([...sentUsers]).toEqual(['u-1']);
        expect(updates).toHaveLength(1);

        metadata = updates[0]!(metadata);
        expect(metadata.conversationHistoryTurns).toEqual({ 'u-1': 'turn-1' });
        expect(metadata.conversationHistoryPoints).toEqual({ 'u-1': true });

        releaseSecond();
        await replayPromise;
        expect([...sentUsers]).toEqual(['u-1', 'u-2', 'u-3']);
        expect(updates).toHaveLength(2);

        metadata = updates[1]!(metadata);
        expect(metadata.conversationHistoryTurns).toEqual({ 'u-1': 'turn-1', 'u-2': 'turn-2', 'u-3': 'turn-3' });
        expect(metadata.conversationHistoryPoints).toEqual({ 'u-1': true, 'u-2': true, 'u-3': true });

        projection.reset();
        await projection.history({ id: 'thread', turns });
        expect(updates).toHaveLength(2);
    });

    it('does not publish cached history metadata on codexLegacyTurns early return', async () => {
        let metadata: Metadata = {
            path: '/tmp', host: 'fixture',
            conversationHistoryTurns: { seeded: 'seed-turn' },
            conversationHistoryPoints: { seeded: true }
        };
        const updateMetadata = vi.fn();
        const sendAgentMessage = vi.fn();
        const projection = new SharedCodexProjection({
            getMetadata: () => metadata, updateAgentState: vi.fn(),
            updateMetadata,
            sendUserMessage: vi.fn(),
            sendAgentMessage
        } as unknown as ApiSessionClient, 'thread', async () => {});

        metadata = { path: '/tmp', host: 'fixture', codexLegacyTurns: {} };
        await projection.history({ id: 'thread', turns: [{ id: 'old', status: 'completed', items: [{ id: 'a', type: 'agentMessage', text: 'old' }] }] });
        expect(sendAgentMessage).not.toHaveBeenCalled();
        expect(updateMetadata).not.toHaveBeenCalled();
    });

    it('saves one history map per replay and only marks the first user message in each turn', async () => {
        const updateMetadata = vi.fn();
        const session = {
            getMetadata: () => ({ conversationHistoryTurns: { old: 't0' } }),
            sendUserMessage: vi.fn(), sendAgentMessage: vi.fn(), updateMetadata, updateAgentState: vi.fn()
        } as unknown as ApiSessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {});
        const turns = Array.from({ length: 100 }, (_, i) => ({
            id: 't' + i, status: 'completed',
            items: ['first', 'second'].map(part => ({
                id: part + i, clientId: part + i, type: 'userMessage', content: [{ type: 'text', text: part }]
            }))
        }));
        await projection.history({ turns }, false);
        expect(updateMetadata).not.toHaveBeenCalled();
        await projection.history({ turns });
        expect(updateMetadata).toHaveBeenCalledOnce();
        const metadata = updateMetadata.mock.calls[0][0]({ conversationHistoryPoints: { old: true } });
        expect(Object.keys(metadata.conversationHistoryPoints)).toHaveLength(100);
        expect(metadata.conversationHistoryPoints).toMatchObject({ old: true, first1: true, first99: true });
        expect(metadata.conversationHistoryPoints.first0).toBeUndefined();
        expect(metadata.conversationHistoryTurns).toMatchObject({ old: 't0', first0: 't0', second99: 't99' });
        await projection.notification('item/started', { turnId: 'live', item: { ...turns[0].items[0], clientId: 'live' } });
        expect(updateMetadata).toHaveBeenCalledTimes(2);
    });

    it('projects viewed images as inline media tied to the view_image call', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'hapi-view-image-'));
        try {
            const path = join(dir, 'shot.png');
            await writeFile(path, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]));
            const send = vi.fn();
            const session = { getMetadata: () => ({}), sendAgentMessage: send } as unknown as ApiSessionClient;
            const projection = new SharedCodexProjection(session, 'thread', async () => {});
            const item = { id: 'exec-view', type: 'imageView', path };
            await projection.notification('item/started', { threadId: 'thread', turnId: 'turn', item });
            expect(send).not.toHaveBeenCalled();
            await projection.notification('item/completed', { threadId: 'thread', turnId: 'turn', item });
            expect(send).toHaveBeenCalledOnce();
            expect(send.mock.calls[0][0]).toMatchObject({
                type: 'generated-image', fileName: 'shot.png', mimeType: 'image/png',
                source: { ingress: 'tool_result', flavor: 'codex', toolName: 'view_image', toolCallId: 'exec-view' }
            });
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
    it.each([undefined, 'root'])('projects command outcomes for live output and replay (parent: %s)', async parentThreadId => {
        const send = vi.fn();
        const session = { getMetadata: () => ({}), sendAgentMessage: send, updateAgentState: vi.fn() } as unknown as ApiSessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {}, parentThreadId);
        const items = [
            { id: 'failed', type: 'commandExecution', command: 'sleep 100', status: 'failed', exitCode: -1, durationMs: 2000 },
            { id: 'cancelled', type: 'commandExecution', command: 'sleep 100', status: 'cancelled' },
            { id: 'exit', type: 'commandExecution', command: 'exit 2', status: 'completed', exitCode: 2 },
            { id: 'ok', type: 'commandExecution', command: 'echo ok', status: 'completed', exitCode: 0 }
        ];
        for (const item of items) await projection.notification('item/completed', { threadId: 'thread', turnId: 'turn', item });
        const results = () => send.mock.calls.map(([body]) => parentThreadId ? body.message : body).filter(body => body?.type === 'tool-call-result');
        expect(results().map(body => body.is_error)).toEqual([true, true, true, false]);
        expect(results()[0].output).toMatchObject({ command: 'sleep 100', exit_code: -1, duration_ms: 2000 });
        projection.reset(); send.mockClear();
        await projection.history({ turns: [{ id: 'turn', status: 'completed', items }] });
        expect(results().map(body => body.is_error)).toEqual([true, true, true, false]);
    });
    it.each([undefined, 'root'])('publishes only final summaries in live output and history replay (parent: %s)', async parentThreadId => {
        const send = vi.fn();
        const session = { getMetadata: () => ({}), sendAgentMessage: send, updateAgentState: vi.fn() } as unknown as ApiSessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {}, parentThreadId);
        const footer = 'AGENT_NOTIFY_SUMMARY {"status":"done","summary":"Finished"}';
        const items = [
            { id: 'progress', type: 'agentMessage', phase: 'commentary', text: `Still working.\n${footer}` },
            { id: 'partial', type: 'agentMessage', phase: 'partial_answer', text: `More work.\n${footer}` },
            { id: 'footer-only', type: 'agentMessage', phase: 'commentary', text: footer },
            { id: 'final', type: 'agentMessage', phase: 'final_answer', text: `Finished.\n${footer}` }
        ];
        for (const item of items) {
            await projection.notification('item/completed', { threadId: 'thread', turnId: 'turn', item });
        }
        const live = send.mock.calls.slice();
        const bodies = live.map(([body]) => parentThreadId ? body.message : body);
        expect(bodies.map(body => body.message)).toEqual(['Still working.', 'More work.', `Finished.\n${footer}`]);
        expect(bodies.map(body => body.phase)).toEqual(['commentary', 'partial_answer', 'final_answer']);
        expect(bodies.filter(body => extractNotifySummary(body.message))).toHaveLength(1);
        projection.reset(); send.mockClear();
        await projection.history({ turns: [{ id: 'turn', status: 'completed', items }] });
        expect(send.mock.calls.filter(([body]) => body.type !== 'agent-run-update')).toEqual(live);
    });

    it('keeps plan cards distinct across native turns and stable within each turn', async () => {
        const send = vi.fn();
        const session = { getMetadata: () => ({}), sendAgentMessage: send, updateAgentState: vi.fn() } as unknown as ApiSessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {});
        for (const turnId of ['first', 'second']) {
            for (const status of ['pending', 'completed']) {
                await projection.notification('turn/plan/updated', { threadId: 'thread', turnId,
                    plan: [{ step: 'work', status }] });
            }
        }
        for (const type of ['tool-call', 'tool-call-result']) {
            expect(send.mock.calls.map(([body]) => body).filter(body => body.type === type).map(body => body.callId)).toEqual([
                'codex-plan-state:first', 'codex-plan-state:first',
                'codex-plan-state:second', 'codex-plan-state:second'
            ]);
        }
    });

    it.each([undefined, 'root'])('persists proposals without approval and replays the same IDs (parent: %s)', async parentThreadId => {
        const send = vi.fn();
        const session = { getMetadata: () => ({}), updateAgentState: vi.fn(), sendAgentMessage: send } as unknown as SessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {}, parentThreadId);
        const item = { id: 'plan', type: 'plan', text: '# Final plan' };
        const params = { threadId: 'thread', turnId: 'turn', item };
        await projection.notification('item/completed', { ...params, item: { id: 'before', type: 'agentMessage', text: 'Preface' } });
        await projection.notification('item/started', params);
        await projection.notification('item/plan/delta', { ...params, itemId: 'plan', delta: '# Provisional' });
        await projection.notification('item/completed', params);
        await projection.notification('item/completed', params);
        await projection.notification('item/completed', { ...params, item: { id: 'after', type: 'agentMessage', text: 'Postscript' } });
        expect(send).toHaveBeenCalledTimes(4);
        const bodies = send.mock.calls.map(([body]) => parentThreadId ? body.message : body);
        const callId = codexPlanProposalId('thread', 'turn', 'plan');
        expect(bodies).toEqual([
            expect.objectContaining({ type: 'message', message: 'Preface' }),
            expect.objectContaining({ type: 'tool-call', name: 'ExitPlanMode', callId, input: { plan: '# Final plan' } }),
            expect.objectContaining({ type: 'tool-call-result', callId, output: null }),
            expect.objectContaining({ type: 'message', message: 'Postscript' })
        ]);
        const original = send.mock.calls.slice(1, 3);
        projection.reset(); send.mockClear();
        await projection.history({ turns: [{ id: 'turn', status: 'completed', items: [item] }] });
        expect(send.mock.calls.filter(([body]) => body.type !== 'agent-run-update')).toEqual(original);
    });

    it('waits for final proposal content after an active snapshot', async () => {
        const send = vi.fn();
        const session = { getMetadata: () => ({}), updateAgentState: vi.fn(), sendAgentMessage: send } as unknown as SessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {});
        await projection.history({ turns: [{ id: 'turn', status: 'inProgress', items: [{ id: 'plan', type: 'plan', text: 'partial' }] }] });
        expect(send).not.toHaveBeenCalled();
        await projection.notification('item/completed', { threadId: 'thread', turnId: 'turn', item: { id: 'plan', type: 'plan', text: 'final' } });
        expect(send.mock.calls[0][0]).toMatchObject({ input: { plan: 'final' } });
        expect(send.mock.calls[1][0]).toMatchObject({ output: null });
    });

    it.each([undefined, 'root'])('emits canonical error flags for tools (parent: %s)', async parentThreadId => {
        const send = vi.fn();
        const session = { getMetadata: () => ({}), updateAgentState: vi.fn(), sendAgentMessage: send } as unknown as SessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {}, parentThreadId);
        for (const failed of [true, false]) {
            for (const type of ['mcpToolCall', 'collabAgentToolCall']) {
                const item = { id: `${type}-${failed}`, type, server: 'test', tool: 'spawnAgent',
                    status: failed ? 'failed' : 'completed', error: failed ? { message: 'failed' } : null,
                    result: { Ok: 'done' } };
                await projection.notification('item/completed', { threadId: 'thread', turnId: 'turn', item });
                const body = send.mock.lastCall?.[0];
                const result = parentThreadId ? body.message : body;
                expect(result).toMatchObject({ type: 'tool-call-result', is_error: failed });
                expect(result).not.toHaveProperty('isError');
            }
        }
    });
    it('keeps a preseeded fork title when inherited history replays a successful rename', async () => {
        const summary = { text: 'Fork: Source title', updatedAt: 123 };
        let metadata: { name?: string; summary?: typeof summary } = { summary };
        const session = {
            getMetadata: () => metadata,
            updateMetadata: (fn: (value: typeof metadata) => typeof metadata) => { metadata = fn(metadata) },
            updateAgentState: vi.fn(),
            sendAgentMessage: vi.fn()
        } as unknown as ApiSessionClient;
        const projection = new SharedCodexProjection(session, 'child', async () => {});

        await projection.history({
            id: 'child',
            turns: [{
                id: 'turn',
                status: 'completed',
                items: [{
                    id: 'rename', type: 'mcpToolCall', server: 'hapi', tool: 'change_title',
                    status: 'completed', arguments: { title: 'Source title' }, result: { Ok: { title: 'Source title' } }
                }]
            }]
        });

        expect(metadata).toEqual({ summary });
    });

    it('persists a live duration once and never times history snapshots', async () => {
        const send = vi.fn();
        const session = { getMetadata: () => ({}), sendAgentMessage: send, updateAgentState: vi.fn() } as unknown as ApiSessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {});
        await projection.history({ turns: [{ id: 'old', status: 'completed', items: [{ id: 'old-answer', type: 'agentMessage', text: 'history' }] }] });
        await projection.notification('turn/completed', { threadId: 'thread', turn: { id: 'old', status: 'completed' } }, undefined, 5000);
        await projection.history({ turns: [{ id: 'already-running', status: 'inProgress', items: [] }] });
        await projection.notification('turn/completed', { threadId: 'thread', turn: { id: 'already-running', status: 'completed' } }, undefined, 6000);
        expect(send.mock.calls.map(([body]) => body).filter(body => body.type === 'turn_duration')).toEqual([]);
        await projection.notification('turn/started', { threadId: 'thread', turn: { id: 'live' } }, undefined, 10_000);
        projection.reset();
        await projection.history({ turns: [{ id: 'live', status: 'inProgress', items: [] }] });
        await projection.notification('turn/completed', { threadId: 'thread', turn: { id: 'old', status: 'completed' } }, undefined, 15_000);
        await projection.notification('turn/completed', { threadId: 'thread', turn: { id: 'live', status: 'completed' } }, undefined, 49_426);
        await projection.notification('turn/completed', { threadId: 'thread', turn: { id: 'live', status: 'completed' } }, undefined, 50_000);
        expect(send.mock.calls.map(([body]) => body).filter(body => body.type === 'turn_duration')).toEqual([
            expect.objectContaining({ durationMs: 39_426, turn_id: 'live' })
        ]);
    });

    it('measures a resumed turn from native first output through its final response without a usage baseline', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'codex-project-ttft-'));
        try {
            const path = join(directory, 'rollout.jsonl');
            const timestamp = (ms: number) => new Date(ms).toISOString();
            const nativeEvent = (type: string, turn_id: string, at: number, fields = {}) => ({
                type: 'event_msg', timestamp: timestamp(at), payload: { type, turn_id, ...fields }
            });
            await writeFile(path, [
                { type: 'session_meta', payload: { id: 'thread' } },
                nativeEvent('task_complete', 'old', 6000, { time_to_first_token_ms: 81 }),
                nativeEvent('task_started', 'turn', 10_000),
                { type: 'token_usage_record', timestamp: timestamp(13_492), payload: {
                    thread_id: 'thread', turn_id: 'turn', turn_token_usage: { output_tokens: 9, reasoning_output_tokens: 2 }
                } },
                nativeEvent('task_complete', 'turn', 16_297, { time_to_first_token_ms: 3120 })
            ].map(event => JSON.stringify(event) + '\n').join(''));
            const send = vi.fn();
            const session = { getMetadata: () => ({}), updateAgentState: vi.fn(), sendAgentMessage: send } as unknown as ApiSessionClient;
            const projection = new SharedCodexProjection(session, 'thread', async () => {}, undefined, undefined, async () => ({ id: 'thread', path }));
            await projection.notification('turn/started', { threadId: 'thread', turn: { id: 'turn' } }, undefined, 10_000);
            await projection.notification('thread/tokenUsage/updated', { threadId: 'thread', turnId: 'turn',
                tokenUsage: { total: { outputTokens: 101_262 }, last: { outputTokens: 9 } }
            }, undefined, 13_494);
            await projection.notification('turn/completed', { threadId: 'thread', turn: { id: 'turn', status: 'completed' } }, undefined, 16_297);
            expect(send.mock.calls.map(([body]) => body).filter(body => body.type === 'turn_duration')).toEqual([
                expect.objectContaining({ turn_id: 'turn', durationMs: 6297, timeToFirstTokenMs: 3120,
                    generationMs: 372, generationOutputTokens: 9 })
            ]);
        } finally { await rm(directory, { recursive: true, force: true }); }
    });

    it('splits the turn at a steered message but not at its own prompt', async () => {
        const send = vi.fn();
        const session = { getMetadata: () => ({}), sendAgentMessage: send, sendUserMessage: vi.fn(), updateMetadata: vi.fn() } as unknown as ApiSessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {});
        const notify = (method: string, params: object, at: number) =>
            projection.notification(method, { threadId: 'thread', turnId: 'turn', ...params }, undefined, at);
        const message = (id: string) => ({ item: { id: `native-${id}`, type: 'userMessage', clientId: id, content: [{ type: 'text', text: id }] } });
        projection.seedFreshUsage();
        await notify('turn/started', { turn: { id: 'turn' } }, 1_000);
        await notify('item/started', message('prompt'), 1_100);
        await notify('thread/tokenUsage/updated', { tokenUsage: { total: { outputTokens: 40 } } }, 3_000);
        await notify('item/started', message('steer'), 4_000);
        await notify('item/completed', message('steer'), 4_100);
        await notify('thread/tokenUsage/updated', { tokenUsage: { total: { outputTokens: 100 } } }, 5_000);
        await notify('turn/completed', { turn: { id: 'turn', status: 'completed' } }, 6_000);

        const duration = send.mock.calls.map(([body]) => body).find(body => body.type === 'turn_duration');
        expect(duration.segments).toEqual([
            expect.objectContaining({ duration_ms: 3_000, output_tokens: 40 }),
            expect.objectContaining({ steer_local_id: 'steer', duration_ms: 2_000, output_tokens: 60 })
        ]);
    });

    it('does not split a running turn at a steer it only finds in replayed history', async () => {
        const send = vi.fn();
        const session = { getMetadata: () => ({}), sendAgentMessage: send, sendUserMessage: vi.fn(), updateMetadata: vi.fn(), updateAgentState: vi.fn() } as unknown as ApiSessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {});
        const notify = (method: string, params: object, at: number) =>
            projection.notification(method, { threadId: 'thread', turnId: 'turn', ...params }, undefined, at);
        const item = (id: string) => ({ id: `native-${id}`, type: 'userMessage', clientId: id, content: [{ type: 'text', text: id }] });
        projection.seedFreshUsage();
        await notify('turn/started', { turn: { id: 'turn' } }, 1_000);
        await notify('item/started', { item: item('prompt') }, 1_100);
        await projection.history({ turns: [{ id: 'turn', status: 'inProgress', items: [item('prompt'), item('steer')] }] });
        await notify('thread/tokenUsage/updated', { tokenUsage: { total: { outputTokens: 100 } } }, 5_000);
        await notify('turn/completed', { turn: { id: 'turn', status: 'completed' } }, 6_000);

        const duration = send.mock.calls.map(([body]) => body).find(body => body.type === 'turn_duration');
        expect(duration).toMatchObject({ generationOutputTokens: 100 });
        expect(duration).not.toHaveProperty('segments');
    });

    it('emits a steered turn as segments without the pair when no usage baseline exists', async () => {
        const send = vi.fn();
        const session = { getMetadata: () => ({}), sendAgentMessage: send, sendUserMessage: vi.fn(), updateMetadata: vi.fn() } as unknown as ApiSessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {});
        const notify = (method: string, params: object, at: number) =>
            projection.notification(method, { threadId: 'thread', turnId: 'turn', ...params }, undefined, at);
        const message = (id: string) => ({ item: { id: `native-${id}`, type: 'userMessage', clientId: id, content: [{ type: 'text', text: id }] } });
        // A resumed thread: the first snapshot lands mid-turn, so no baseline.
        await notify('turn/started', { turn: { id: 'turn' } }, 1_000);
        await notify('item/started', message('prompt'), 1_100);
        await notify('thread/tokenUsage/updated', { tokenUsage: { total: { outputTokens: 500 } } }, 3_000);
        await notify('item/started', message('steer'), 4_000);
        await notify('thread/tokenUsage/updated', { tokenUsage: { total: { outputTokens: 550 } } }, 5_000);
        await notify('turn/completed', { turn: { id: 'turn', status: 'completed' } }, 6_000);

        const duration = send.mock.calls.map(([body]) => body).find(body => body.type === 'turn_duration');
        expect(duration).toMatchObject({ turn_id: 'turn', durationMs: 5_000 });
        expect(duration).not.toHaveProperty('generationMs');
        expect(duration).not.toHaveProperty('generationOutputTokens');
        expect(duration.segments).toEqual([
            { duration_ms: 3_000 },
            { steer_local_id: 'steer', duration_ms: 2_000, output_tokens: 50, generation_ms: 2_000, generation_output_tokens: 50 }
        ]);
    });

    it('publishes Codex throughput inputs from live cumulative usage and excludes tool and approval waits', async () => {
        const send = vi.fn();
        const session = { getMetadata: () => ({}), sendAgentMessage: send, updateAgentState: vi.fn() } as unknown as ApiSessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {});
        const notify = (method: string, params: Record<string, unknown>, at: number) =>
            projection.notification(method, { threadId: 'thread', ...params }, undefined, at);
        const usage = (turnId: string, outputTokens: number, reasoningOutputTokens: number) =>
            ({ turnId, tokenUsage: { total: { outputTokens, reasoningOutputTokens } } });

        await notify('thread/tokenUsage/updated', usage('previous-turn', 173, 48), 9_000);
        await notify('turn/started', { turn: { id: 'turn' } }, 10_000);
        const endWait = projection.beginUserWait('turn', 11_000);
        await notify('item/started', { turnId: 'turn', item: {
            id: 'tool', type: 'commandExecution', command: 'pwd', startedAtMs: 12_000
        } }, 12_300);
        endWait?.(13_000);
        projection.reset(); // Hub replay preserves the live generation clocks.
        await notify('item/completed', { turnId: 'turn', item: {
            id: 'tool', type: 'commandExecution', command: 'pwd', completedAtMs: 14_000, durationMs: 2_000
        } }, 14_800);
        await notify('thread/tokenUsage/updated', usage('turn', 353, 119), 15_900);
        await notify('turn/completed', { turn: { id: 'turn', status: 'completed' } }, 17_000);

        const durations = send.mock.calls.map(([body]) => body).filter(body => body.type === 'turn_duration');
        expect(durations).toEqual([expect.objectContaining({
            turn_id: 'turn', durationMs: 7_000, generationMs: 4_000, generationOutputTokens: 180
        })]);
    });

    it('keeps each turn model through settings changes, reconnect replay and rerouting', async () => {
        const send = vi.fn();
        const session = { getMetadata: () => ({}), updateAgentState: vi.fn(), sendAgentMessage: send } as unknown as SessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {});
        await projection.notification('turn/started', { threadId: 'thread', turn: { id: 'old' } }, 'model-a', 1000, 'fast');
        await projection.notification('turn/started', { threadId: 'thread', turn: { id: 'new' } }, 'model-b', 1000, 'standard');
        projection.reset();
        // A replayed start must not rewrite the executing model either.
        await projection.notification('turn/started', { threadId: 'thread', turn: { id: 'old' } }, 'model-b', 1000, 'standard');
        const usage = async (turnId: string) => projection.notification('thread/tokenUsage/updated', {
            threadId: 'thread', turnId, tokenUsage: { last: { inputTokens: 12, outputTokens: 3 } }
        }, 'model-b');
        await usage('old');
        await projection.notification('model/rerouted', { threadId: 'thread', turnId: 'new', fromModel: 'model-b', toModel: 'model-c', reason: 'test' });
        await usage('new');
        const events = send.mock.calls.map(([body]) => body).filter(body => body.type === 'token_count');
        expect(events.map(body => body.model)).toEqual(['model-a', 'model-c']);
        expect(events.map(body => body.service_tier)).toEqual(['fast', 'standard']);
    });
    it('keeps image-only native inputs visible without embedding data URLs', () => {
        expect(inputText([{ type: 'image', url: 'data:image/png;base64,large' }])).toBe('[Image]');
        expect(inputText([{ type: 'localImage', path: '/tmp/image.png' }])).toBe('[Image: /tmp/image.png]');
    });
    it('replays after hub reconnect using the same durable local id', async () => {
        const send = vi.fn(); const session = { getMetadata: () => ({}), updateAgentState: vi.fn(), sendAgentMessage: send } as unknown as SessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {});
        const snapshot = { turns: [{ id: 'turn', status: 'completed', items: [{ id: 'item', type: 'agentMessage', text: 'complete' }] }] };
        await projection.history(snapshot); projection.reset(); await projection.history(snapshot);
        expect(send).toHaveBeenCalledTimes(2); expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
    });
    it('uses the native receipt time when replaying a consumed user message', async () => {
        const committed = vi.fn(async (_id: string, _at?: number) => {});
        const session = { getMetadata: () => ({}), updateAgentState: vi.fn(), sendUserMessage: vi.fn(),
            updateMetadata: vi.fn(), sendAgentMessage: vi.fn() } as unknown as SessionClient;
        const projection = new SharedCodexProjection(session, 'thread', committed);
        await projection.history({ turns: [{ id: 'turn', status: 'completed', items: [
            { id: 'user', type: 'userMessage', clientId: 'prompt', startedAtMs: 1234, content: [{ type: 'text', text: 'hello' }] }
        ] }] });
        expect(committed).toHaveBeenCalledWith('prompt', 1234, true);
        await projection.notification('item/started', { threadId: 'thread', turnId: 'live',
            item: { id: 'next', type: 'userMessage', clientId: 'next', startedAtMs: 2345, content: [] } });
        expect(committed).toHaveBeenLastCalledWith('next', 2345, false);
    });

    it('primes existing history without publishing it, then emits only new events', async () => {
        const send = vi.fn(); const user = vi.fn(); const committed = vi.fn(async () => {});
        const session = { getMetadata: () => ({}), updateAgentState: vi.fn(), sendAgentMessage: send, sendUserMessage: user,
            updateMetadata: vi.fn() } as unknown as SessionClient;
        const projection = new SharedCodexProjection(session, 'thread', committed);
        const snapshot = { turns: [{ id: 'old-turn', status: 'completed', items: [
            { id: 'old-user', type: 'userMessage', clientId: 'old-client', content: [{ type: 'text', text: 'old prompt' }] },
            { id: 'old-answer', type: 'agentMessage', text: 'old answer' }
        ] }] };
        await projection.history(snapshot, false);
        expect(send).not.toHaveBeenCalled(); expect(user).not.toHaveBeenCalled(); expect(committed).not.toHaveBeenCalled();
        await projection.notification('item/completed', { threadId: 'thread', turnId: 'new-turn',
            item: { id: 'new-answer', type: 'agentMessage', text: 'new answer' } });
        expect(send).toHaveBeenCalledOnce();
        expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'message', message: 'new answer' }), expect.any(String));
    });
    it('does not settle an active snapshot under the final message id', async () => {
        const send = vi.fn();
        const session = { getMetadata: () => ({}), updateAgentState: vi.fn(), sendAgentMessage: send } as unknown as SessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {});
        await projection.history({ turns: [{ id: 'turn', status: 'inProgress', items: [{ id: 'item', type: 'agentMessage', text: 'partial' }] }] });
        expect(send).not.toHaveBeenCalled();
        await projection.notification('item/completed', { threadId: 'thread', turnId: 'turn', item: { id: 'item', type: 'agentMessage', text: 'complete' } });
        expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'message', message: 'complete' }), expect.any(String));
    });
    it('routes descendant answers into a scoped agent trace, not a root message', async () => {
        const send = vi.fn(); const user = vi.fn(); const committed = vi.fn(async () => {});
        const session = { getMetadata: () => ({}), updateAgentState: vi.fn(), sendAgentMessage: send, sendUserMessage: user } as unknown as SessionClient;
        const projection = new SharedCodexProjection(session, 'child', committed, 'root');
        await projection.notification('item/completed', { threadId: 'child', turnId: 'turn', item: { id: 'item', type: 'agentMessage', text: 'child answer' } });
        expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'agent-run-trace', agentId: 'child', message: expect.objectContaining({ message: 'child answer' }) }), expect.any(String));
        await projection.notification('item/completed', { threadId: 'child', turnId: 'turn', item: { id: 'prompt', type: 'userMessage', content: [{ type: 'text', text: 'child prompt' }], clientId: 'cid' } });
        expect(user).not.toHaveBeenCalled(); expect(committed).not.toHaveBeenCalled();
    });

    it('does not resurrect questions from older turns on replay', async () => {
        const send = vi.fn();
        const session = { getMetadata: () => ({}), updateAgentState: vi.fn(), sendAgentMessage: send } as unknown as SessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {});
        const old = { id: 'old-q', type: 'agentMessage', delivery: 'async', questions: [{ title: 'Old question' }] };
        const fresh = { id: 'fresh-q', type: 'agentMessage', delivery: 'async', questions: [{ title: 'Fresh question' }] };
        await projection.history({ turns: [
            { id: 'turn-1', status: 'completed', items: [old] },
            { id: 'turn-2', status: 'completed', items: [fresh] }
        ] });
        let state: { codexAsyncQuestions?: Record<string, unknown> } = {
            codexAsyncQuestions: { 'codex-async-question:thread:old-q': { tool: 'request_user_input_async' } }
        };
        for (const [handler] of session.updateAgentState.mock.calls) state = handler(state);
        expect(Object.keys(state.codexAsyncQuestions ?? {})).toEqual(['codex-async-question:thread:fresh-q']);
    });

    it('keeps the newest completed turn question pending until a newer turn exists', async () => {
        const send = vi.fn();
        const session = { getMetadata: () => ({}), updateAgentState: vi.fn(), sendAgentMessage: send } as unknown as SessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {});
        const only = { id: 'only-q', type: 'agentMessage', delivery: 'async', questions: [{ title: 'Only question' }] };
        await projection.history({ turns: [{ id: 'turn-1', status: 'completed', items: [only] }] });
        let state: { codexAsyncQuestions?: Record<string, unknown> } = {};
        for (const [handler] of session.updateAgentState.mock.calls) state = handler(state);
        expect(Object.keys(state.codexAsyncQuestions ?? {})).toEqual(['codex-async-question:thread:only-q']);
    });

    it('never re-adds a question dismissed in metadata', async () => {
        const send = vi.fn();
        const metadata = { codexDismissedAsyncQuestions: { 'codex-async-question:thread:q': 123 } };
        const session = { getMetadata: () => metadata, updateAgentState: vi.fn(), sendAgentMessage: send } as unknown as SessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {});
        const question = { id: 'q', type: 'agentMessage', delivery: 'async', questions: [{ title: 'Question' }] };
        await projection.history({ turns: [{ id: 'turn', status: 'completed', items: [question] }] });
        let state: { codexAsyncQuestions?: Record<string, unknown> } = {
            codexAsyncQuestions: { 'codex-async-question:thread:q': { tool: 'request_user_input_async' } }
        };
        for (const [handler] of session.updateAgentState.mock.calls) state = handler(state);
        expect(state.codexAsyncQuestions).toEqual({});
    });

    it('drops a question dismissed in-process and keeps it dropped after replay', async () => {
        const send = vi.fn();
        const session = { getMetadata: () => ({}), updateAgentState: vi.fn(), sendAgentMessage: send } as unknown as SessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {});
        const question = { id: 'q', type: 'agentMessage', delivery: 'async', questions: [{ title: 'Question' }] };
        const snapshot = { turns: [{ id: 'turn', status: 'completed', items: [question] }] };
        await projection.history(snapshot);
        projection.dismissAsyncQuestion('codex-async-question:thread:q');
        let state: { codexAsyncQuestions?: Record<string, unknown> } = {
            codexAsyncQuestions: { 'codex-async-question:thread:q': { tool: 'request_user_input_async' } }
        };
        for (const [handler] of session.updateAgentState.mock.calls) state = handler(state);
        expect(state.codexAsyncQuestions).toEqual({});
        projection.reset();
        session.updateAgentState.mockClear();
        await projection.history(snapshot);
        // The hub already dropped the entry at dismiss time; replay must not
        // call back with an add for the dismissed question.
        state = {};
        for (const [handler] of session.updateAgentState.mock.calls) state = handler(state);
        expect(state.codexAsyncQuestions?.['codex-async-question:thread:q']).toBeUndefined();
    });

    it('expires older-turn questions once a newer turn starts live', async () => {
        const send = vi.fn();
        const session = { getMetadata: () => ({}), updateAgentState: vi.fn(), sendAgentMessage: send } as unknown as SessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {});
        const question = { id: 'q', type: 'agentMessage', delivery: 'async', questions: [{ title: 'Question' }] };
        await projection.notification('item/completed', { threadId: 'thread', turnId: 'turn-1', item: question });
        let state: { codexAsyncQuestions?: Record<string, unknown> } = {};
        for (const [handler] of session.updateAgentState.mock.calls) state = handler(state);
        expect(Object.keys(state.codexAsyncQuestions ?? {})).toEqual(['codex-async-question:thread:q']);
        // A sibling-thread turn must not expire them.
        await projection.notification('turn/started', { threadId: 'child', turnId: 'turn-2' });
        state = {};
        for (const [handler] of session.updateAgentState.mock.calls) state = handler(state);
        expect(Object.keys(state.codexAsyncQuestions ?? {})).toEqual(['codex-async-question:thread:q']);
        await projection.notification('turn/started', { threadId: 'thread', turnId: 'turn-2' });
        state = {};
        for (const [handler] of session.updateAgentState.mock.calls) state = handler(state);
        expect(state.codexAsyncQuestions).toEqual({});
    });

    it('projects the exact durable summary as a replay-safe enrichment and leaves real output visible', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'codex-project-summary-'));
        try {
            const path = join(directory, 'rollout.jsonl');
            await writeFile(path, [
                { type: 'session_meta', payload: { id: 'thread' } },
                { type: 'event_msg', payload: { type: 'task_started', turn_id: 'turn' } },
                { type: 'compacted', payload: { message: 'Actual native checkpoint body', resume_metadata: { last_started_turn_id: 'turn' } } },
                { type: 'event_msg', payload: { type: 'item_completed', thread_id: 'thread', turn_id: 'turn', item: { type: 'ContextCompaction', id: 'compact' } } }
            ].map(x => JSON.stringify(x) + '\n').join(''));
            const send = vi.fn();
            const session = { getMetadata: () => ({}), updateAgentState: vi.fn(), sendAgentMessage: send, sendSessionEvent: vi.fn() } as unknown as ApiSessionClient;
            const source = { id: 'thread', path };
            const projection = new SharedCodexProjection(session, 'thread', async () => {}, undefined, undefined, async () => source);
            const item = { type: 'contextCompaction', id: 'compact' };
            await projection.notification('item/completed', { threadId: 'thread', turnId: 'turn', item });
            expect(send.mock.calls[0][0]).toMatchObject({ type: 'compact-summary', summary: 'Actual native checkpoint body', compactionId: 'codex:thread:turn:compact:context_compacted' });
            const live = send.mock.calls[0];
            projection.reset(); send.mockClear();
            await projection.history({ ...source, turns: [{ id: 'turn', status: 'completed', items: [item] }] });
            expect(send.mock.calls).toEqual([live]);
            await projection.notification('item/completed', { threadId: 'thread', turnId: 'turn', item });
            expect(send).toHaveBeenCalledTimes(1);
            await projection.notification('item/completed', { threadId: 'thread', turnId: 'turn', item: { type: 'agentMessage', id: 'final', text: 'Visible final', phase: 'final_answer' } });
            expect(send.mock.calls.at(-1)?.[0]).toMatchObject({ type: 'message', message: 'Visible final' });
        } finally { await rm(directory, { recursive: true, force: true }); }
    });
    it('projects a source-proven after estimate without inventing a summary or before delta', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'codex-project-context-'));
        try {
            const path = join(directory, 'rollout.jsonl');
            await writeFile(path, [
                { type: 'session_meta', payload: { id: 'thread' } },
                { type: 'event_msg', payload: { type: 'task_started', turn_id: 'turn' } },
                { type: 'compacted', payload: { message: '', resume_metadata: { last_started_turn_id: 'turn' } } },
                { type: 'turn_context', payload: { turn_id: 'turn' } },
                { type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { total_tokens: 99999 }, last_usage_includes_reasoning: true,
                    last_token_usage: { input_tokens: 0, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0, total_tokens: 0 } } } },
                { type: 'event_msg', payload: { type: 'item_completed', thread_id: 'thread', turn_id: 'turn', item: { type: 'ContextCompaction', id: 'compact' } } }
            ].map(x => JSON.stringify(x) + '\n').join(''));
            const send = vi.fn();
            const session = { getMetadata: () => ({}), updateAgentState: vi.fn(), sendAgentMessage: send, sendSessionEvent: vi.fn() } as unknown as ApiSessionClient;
            const projection = new SharedCodexProjection(session, 'thread', async () => {}, undefined, undefined, async () => ({ id: 'thread', path }));
            await projection.notification('item/completed', { threadId: 'thread', turnId: 'turn', item: { type: 'contextCompaction', id: 'compact' } });
            expect(send.mock.calls[0][0]).toMatchObject({ type: 'compact-summary', summary: '', estimatedTokensAfter: 0, compactionId: 'codex:thread:turn:compact:context_compacted' });
            expect(send.mock.calls[0][0]).not.toHaveProperty('tokensBefore');
            expect(send.mock.calls[0][0]).not.toHaveProperty('tokensAfter');
        } finally { await rm(directory, { recursive: true, force: true }); }
    });
    it('keeps native completion identity across duplicates, reset and history, preserving adjacent output', async () => {
        const send = vi.fn(); const sendEvent = vi.fn(); const user = vi.fn();
        const session = { getMetadata: () => ({}), updateAgentState: vi.fn(), sendAgentMessage: send, sendSessionEvent: sendEvent,
            sendUserMessage: user, updateMetadata: vi.fn() } as unknown as ApiSessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {});
        const item = { type: 'contextCompaction', id: 'compact', startedAtMs: 10, completedAtMs: 20 };
        const params = { threadId: 'thread', turnId: 'turn', item };
        await projection.notification('item/completed', params);
        await projection.notification('item/completed', params);
        expect(send).toHaveBeenCalledTimes(1);
        const live = send.mock.calls[0];
        expect(live[0]).toMatchObject({ type: 'context_compacted' });
        expect(live[0].summary).toBeUndefined();
        projection.reset(); send.mockClear();
        await projection.history({ turns: [{ id: 'turn', status: 'completed', items: [item] }] });
        expect(send.mock.calls).toEqual([live]);
        expect(sendEvent).not.toHaveBeenCalled();
        await projection.notification('item/completed', { threadId: 'thread', turnId: 'turn', item: {
            type: 'userMessage', id: 'user', content: [{ type: 'text', text: 'Synthetic context summary.' }]
        } });
        await projection.notification('item/completed', { threadId: 'thread', turnId: 'turn', item: {
            type: 'agentMessage', id: 'answer', text: 'Normal answer preserved.', phase: 'final_answer'
        } });
        expect(user).toHaveBeenCalledWith('Synthetic context summary.', undefined, expect.any(String));
        expect(send.mock.calls.at(-1)?.[0]).toMatchObject({ type: 'message', message: 'Normal answer preserved.' });
    });
    it.each(['failed', 'interrupted'])('does not turn a failed or interrupted compaction into a completion (%s)', async status => {
        const send = vi.fn(); const sendEvent = vi.fn();
        const session = { getMetadata: () => ({}), updateAgentState: vi.fn(), sendAgentMessage: send, sendSessionEvent: sendEvent } as unknown as ApiSessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {});
        await projection.notification('item/started', { threadId: 'thread', turnId: 'failed', item: { type: 'contextCompaction', id: 'attempt' } });
        await projection.notification('turn/completed', { threadId: 'thread', turn: { id: 'failed', status } });
        // Native thread/read omits unfinished compaction items from terminal turns.
        await projection.history({ turns: [{ id: 'failed', status, items: [] }] });
        expect(send.mock.calls.some(([body]) => body.type === 'context_compacted')).toBe(false);
        await projection.notification('item/completed', { threadId: 'thread', turnId: 'retry', item: { type: 'contextCompaction', id: 'retry' } });
        expect(send.mock.calls.filter(([body]) => body.type === 'context_compacted')).toHaveLength(1);
    });
    it('announces parent compaction start via session event, deduping repeats', async () => {
        const send = vi.fn(); const sendEvent = vi.fn();
        const session = { getMetadata: () => ({}), sendAgentMessage: send, sendSessionEvent: sendEvent, updateAgentState: vi.fn() } as unknown as ApiSessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {});
        const params = { threadId: 'thread', turnId: 'turn', item: { id: 'c1', type: 'contextCompaction' } };
        await projection.notification('item/started', params);
        await projection.notification('item/started', params);
        await projection.notification('item/started', { threadId: 'thread', turnId: 'turn', item: { id: 'c2', type: 'contextCompaction' } });
        expect(send).not.toHaveBeenCalled();
        expect(sendEvent.mock.calls).toEqual([
            [{ type: 'message', message: '📦 Compaction started' }],
            [{ type: 'message', message: '📦 Compaction started' }]
        ]);
    });
    it('keeps child compaction start as trace with statusText, never a parent status', async () => {
        const send = vi.fn(); const sendEvent = vi.fn();
        const session = { getMetadata: () => ({}), sendAgentMessage: send, sendSessionEvent: sendEvent, updateAgentState: vi.fn() } as unknown as ApiSessionClient;
        const projection = new SharedCodexProjection(session, 'child', async () => {}, 'root');
        await projection.notification('item/started', { threadId: 'child', turnId: 'turn', item: { id: 'c1', type: 'contextCompaction' } });
        expect(sendEvent).not.toHaveBeenCalled();
        expect(send).toHaveBeenCalledTimes(1);
        const [body] = send.mock.calls[0];
        expect(body.type).toBe('agent-run-trace');
        expect(body.message.type).toBe('compaction_started');
        expect(body.message.statusText).toBe('📦 Compaction started');
    });
    it('emits live compaction start but not for completed history replay', async () => {
        const send = vi.fn(); const sendEvent = vi.fn();
        const session = { getMetadata: () => ({}), sendAgentMessage: send, sendSessionEvent: sendEvent, updateAgentState: vi.fn() } as unknown as ApiSessionClient;
        const projection = new SharedCodexProjection(session, 'thread', async () => {});
        await projection.history({ turns: [{ id: 'turn', status: 'completed',
            items: [{ id: 'c1', type: 'contextCompaction' }] }] });
        expect(sendEvent).not.toHaveBeenCalled();
        expect(send.mock.calls.map(([b]) => b).some((b) => b.message === '📦 Compaction started')).toBe(false);
        expect(send.mock.calls.map(([b]) => b)).toContainEqual(expect.objectContaining({ type: 'context_compacted' }));
        send.mockClear();
        await projection.notification('item/started', { threadId: 'thread', turnId: 'live', item: { id: 'c9', type: 'contextCompaction' } });
        expect(send).not.toHaveBeenCalled();
        expect(sendEvent).toHaveBeenCalledWith({ type: 'message', message: '📦 Compaction started' });
    });
});
