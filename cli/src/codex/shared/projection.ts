import { CodexGenerationLedger } from '../utils/codexGenerationLedger';
import { CodexRoundDuration } from '../utils/roundDuration';
import { createHash } from 'node:crypto';
import type { ApiSessionClient } from '@/api/apiSession';
import type { Metadata } from '@/api/types';
import { applySessionDisplayRename, normalizeSessionDisplayTitle } from '@/agent/sessionDisplayRename';
import { registerGeneratedImageFromPath } from '@/modules/common/generatedImages';
import { AppServerEventConverter } from '../utils/appServerEventConverter';
import { record, string } from './gateway';
import { codexPlanProposalId } from './plan';
import { asyncQuestionForItem, asyncQuestionAnswerId, asyncQuestionAnswerDisplay, parseAsyncQuestionAnswer } from './asyncQuestions';
import { CodexRolloutLookup } from '../utils/codexRolloutLookup';

export function inputText(input: unknown): string {
    if (!Array.isArray(input)) return '';
    return input.map(part => {
        const value = record(part);
        return string(value.text) ?? (value.type === 'mention' ? `@"${value.path}"` : value.type === 'skill' ? `$${value.name}`
            : value.type === 'localImage' ? `[Image: ${value.path}]` : value.type === 'image' ? '[Image]' : '');
    }).filter(Boolean).join('\n');
}

type RequestedTitle = { title: string; pin: boolean };

function requestedTitle(item: Record<string, unknown>): RequestedTitle | undefined {
    if (item.type !== 'mcpToolCall' || item.server !== 'hapi' || item.tool !== 'change_title') return;
    const args = record(item.arguments);
    const title = normalizeSessionDisplayTitle(string(args.title));
    return title ? { title, pin: args.pin === true } : undefined;
}

function successfulTitle(item: Record<string, unknown>, pending?: RequestedTitle): RequestedTitle | undefined {
    if (item.type !== 'mcpToolCall' || (item.status !== undefined && item.status !== 'completed')
        || item.error != null || item.result == null) return;
    const result = record(item.result);
    if ('Err' in result || result.isError === true || record(result.Ok).isError === true) return;
    return requestedTitle(item) ?? pending;
}

function metadataHasDisplayTitle(metadata: { name?: string; summary?: { text: string } } | null | undefined): boolean {
    return Boolean(metadata?.name?.trim() || metadata?.summary?.text?.trim());
}

function nativeTimestamp(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/** Native turn timestamps are Unix seconds; agent-run events use milliseconds. */
function turnTimestamp(value: unknown): number | undefined {
    return typeof value === 'number' && value > 0 && Number.isSafeInteger(value * 1000) ? value * 1000 : undefined;
}

/** Canonical V2 stream only. Stable message IDs also deduplicate snapshot replay at the hub. */
export class SharedCodexProjection {
    private converter = new AppServerEventConverter();
    private readonly roundDuration = new CodexRoundDuration();
    private generation = new CodexGenerationLedger();
    private readonly emitted = new Set<string>();
    private readonly turns = new Map<string, string>();
    private readonly firstUserByTurn = new Map<string, string>();
    private readonly historyPoints = new Set<string>();
    private historyUpdateQueued = false;
    private readonly turnModels = new Map<string, string>();
    private readonly turnServiceTiers = new Map<string, string>();
    // Unlike transcript emission, title side effects survive reset/replay.
    private readonly pendingTitles = new Map<string, RequestedTitle>();
    private readonly completedTitles = new Set<string>();
    private readonly completedCloseRequests = new Set<string>();
    private titleRevision = 0;
    private readonly answeredAsyncQuestions = new Map<string, Record<string, { answers: string[] }>>();
    private readonly dismissedAsyncQuestions = new Set<string>();
    private readonly turnOfQuestion = new Map<string, string>();
    /** Questions dropped only because their turn is no longer current. Rebuilt
     *  by every history pre-scan so the replay loop cannot re-add them. */
    private turnStaleAsyncQuestionIds = new Set<string>();
    private pendingAsyncQuestionIds = new Set<string>();
    private asyncQuestionsInitialized = false;
    private readonly rollout: CodexRolloutLookup;
    private latestChildTurnId?: string;
    private readonly supersededChildTurns = new Set<string>();
    private readonly terminalChildTurns = new Map<string, string>();
    private summaryThread?: { id: string | undefined; path: string | undefined };
    constructor(private readonly session: ApiSessionClient, readonly threadId: string,
        private readonly committed: (id: string, invokedAt: number | undefined, fromHistory: boolean) => Promise<void>, private readonly parentThreadId?: string,
        private readonly acceptedAsyncAnswer: (questionId: string) => Record<string, { answers: string[] }> | undefined = () => undefined,
        private readonly readSummaryThread?: () => Promise<unknown>) {
        this.rollout = new CodexRolloutLookup(threadId);
        if (!parentThreadId) {
            const metadata = session.getMetadata();
            for (const [id, turn] of Object.entries(metadata?.conversationHistoryTurns ?? {})) {
                this.turns.set(id, turn);
                if (!this.firstUserByTurn.has(turn)) this.firstUserByTurn.set(turn, id);
            }
            for (const [id, enabled] of Object.entries(metadata?.conversationHistoryPoints ?? {})) {
                if (enabled) this.historyPoints.add(id);
            }
        }
    }

    turnFor(id: string): string | undefined { return this.turns.get(id); }
    /** Metadata-dismissals survive relaunch; the in-memory set covers the window
     *  before the metadata write round-trips. */
    private isDismissedAsyncQuestion(questionId: string): boolean {
        return this.dismissedAsyncQuestions.has(questionId)
            || Object.prototype.hasOwnProperty.call(this.session.getMetadata()?.codexDismissedAsyncQuestions ?? {}, questionId);
    }
    /** Operator dismissed the card without answering. Recorded durably by the
     *  caller (metadata) so replay never resurrects the question. */
    dismissAsyncQuestion(questionId: string): void {
        this.dismissedAsyncQuestions.add(questionId);
        this.pendingAsyncQuestionIds.delete(questionId);
        if (!this.parentThreadId) this.session.updateAgentState(state => {
            if (!state.codexAsyncQuestions?.[questionId]) return state;
            const questions = { ...state.codexAsyncQuestions };
            delete questions[questionId];
            return { ...state, codexAsyncQuestions: questions };
        });
    }
    /** A question is only attention-worthy while its turn is the newest one (or
     *  still running). Codex keeps working after an async question; once it
     *  moves on to a later turn the question is stale by construction. */
    private expireAsyncQuestionsBeforeTurn(turnId: string): void {
        const stale = [...this.pendingAsyncQuestionIds].filter(id => this.turnOfQuestion.get(id) !== turnId);
        if (!stale.length) return;
        for (const id of stale) this.pendingAsyncQuestionIds.delete(id);
        this.session.updateAgentState(state => {
            const questions = { ...state.codexAsyncQuestions };
            let changed = false;
            for (const id of stale) {
                if (questions[id] === undefined) continue;
                delete questions[id];
                changed = true;
            }
            return changed ? { ...state, codexAsyncQuestions: questions } : state;
        });
    }
    answerAsyncQuestion(questionId: string, answers: Record<string, { answers: string[] }>): void {
        this.answeredAsyncQuestions.set(questionId, answers);
        this.pendingAsyncQuestionIds.delete(questionId);
        if (!this.parentThreadId) this.session.updateAgentState(state => {
            if (!state.codexAsyncQuestions?.[questionId]) return state;
            const questions = { ...state.codexAsyncQuestions };
            delete questions[questionId];
            return { ...state, codexAsyncQuestions: questions };
        });
        this.send({ type: 'tool-call-result', callId: questionId, output: { answers } }, `async-answer:${questionId}`);
    }
    seedFreshUsage(): void { this.generation.noteTokenUsage(0); }

    beginUserWait(turnId: string | undefined, startedAt: number): ((endedAt: number) => void) | undefined {
        return turnId && turnId === this.roundDuration.turnId ? this.generation.beginUserWait(startedAt) : undefined;
    }

    // Native reconnect can miss both tool windows and usage snapshots.
    invalidateGeneration(): void { this.generation = new CodexGenerationLedger(); }

    reset(): void { this.converter = new AppServerEventConverter(); this.emitted.clear(); }

    private hasUnpublishedHistory(metadata: Metadata | null): boolean {
        for (const [id, turn] of this.turns) {
            if (metadata?.conversationHistoryTurns?.[id] !== turn) return true;
        }
        for (const id of this.historyPoints) {
            if (metadata?.conversationHistoryPoints?.[id] !== true) return true;
        }
        return false;
    }

    private publishHistoryMetadata(knownUnpublished = false): void {
        if (this.historyUpdateQueued || (!knownUnpublished && !this.hasUnpublishedHistory(this.session.getMetadata()))) return;

        // Fold new mappings into one updater while it is waiting for the metadata lock.
        this.historyUpdateQueued = true;
        let started = false;
        this.session.updateMetadata(current => {
            if (!started) {
                this.historyUpdateQueued = false;
                started = true;
            }
            if (!this.hasUnpublishedHistory(current)) return current;
            return {
                ...current,
                conversationHistoryTurns: { ...current.conversationHistoryTurns, ...Object.fromEntries(this.turns) },
                conversationHistoryPoints: {
                    ...current.conversationHistoryPoints,
                    ...Object.fromEntries([...this.historyPoints].map(id => [id, true as const]))
                }
            };
        }, { skipUnchanged: true });
    }

    private setSummaryThread(thread: unknown): void {
        const { id, path } = record(thread);
        this.summaryThread = { id: string(id), path: string(path) };
    }

    private send(body: Record<string, unknown>, key: string, publish = true): void {
        if (this.emitted.has(key)) return;
        this.emitted.add(key);
        if (!publish) return;
        const id = `codex:${this.threadId}:${key}`;
        this.session.sendAgentMessage(this.parentThreadId && !String(body.type).startsWith('agent-run-') ? {
            type: 'agent-run-trace', agentId: this.threadId, cardId: `codex-agent:${this.threadId}`, message: { ...body, id }, id,
            scope: { role: 'child', threadId: this.threadId, parentThreadId: this.parentThreadId }, scope_role: 'child'
        } : { ...body, id }, id);
    }

    private applyDisplayRename(request: RequestedTitle, revision: number): void {
        // Preserve the order of pin requests even if a later ordinary rename
        // arrives before the metadata queue drains.
        applySessionDisplayRename({ updateMetadata: (handler, options) => this.session.updateMetadata(metadata => {
            if (!request.pin && revision !== this.titleRevision) return metadata;
            return handler(metadata);
        }, options) }, request.title, { pin: request.pin });
    }

    private projectChildLifecycle(method: 'turn/started' | 'turn/completed', turn: Record<string, unknown>, turnId: string | undefined, fromHistory: boolean): void {
        // Recovery is a watermark: queued older turns cannot replace it,
        // and a terminal snapshot cannot be reopened by its delayed start.
        // Native completion remains eligible to enrich the recovered turn.
        if (turnId && this.supersededChildTurns.has(turnId)) return;
        const startedAt = turnTimestamp(turn.startedAt);
        const completedAt = turnTimestamp(turn.completedAt);
        const terminalStatus = turnId ? this.terminalChildTurns.get(turnId) : undefined;
        const delayedStart = method === 'turn/started' && terminalStatus !== undefined;
        if (delayedStart && !fromHistory && startedAt === undefined && completedAt === undefined) return;
        if (turnId) this.latestChildTurnId = turnId;
        const status = method === 'turn/started' ? terminalStatus ?? 'running' : turn.status === 'completed' ? 'completed' : 'failed';
        if (turnId && method === 'turn/completed') this.terminalChildTurns.set(turnId, status);
        // Snapshot recovery must not consume a queued native completion's
        // ID: that later event may add native timing or result details.
        // Repeated snapshots deduplicate, but newly available native timing
        // must append a correction rather than return the hub's older row.
        const revision = fromHistory ? `:${JSON.stringify([status, startedAt ?? null, completedAt ?? null])}` : '';
        const key = `${fromHistory ? 'history:' : ''}lifecycle:${turnId}:${method}${revision}`;
        this.send({ ...(turnId ? { turn_id: turnId } : {}), type: 'agent-run-update', agentId: this.threadId, cardId: `codex-agent:${this.threadId}`, agentTurnId: turnId,
            status, startedAt: startedAt ?? (fromHistory ? null : undefined),
            // Older snapshots may lack timing. Explicit null restores
            // status without substituting the time of history import.
            ...(completedAt !== undefined ? { completedAt } : fromHistory && !delayedStart ? { completedAt: null } : {})
        }, key);
    }

    async notification(method: string, params: unknown, modelAtReceipt?: string, receivedAt = Date.now(), tierAtReceipt?: string): Promise<void> {
        const p = record(params);
        const item = record(p.item);
        if (!this.parentThreadId && p.threadId === this.threadId && string(item.id)) {
            const key = `${string(p.turnId) ?? 'thread'}:${item.id}`;
            if (method === 'item/completed' && item.type === 'mcpToolCall' && item.server === 'hapi'
                && item.tool === 'close_session' && item.status === 'completed' && item.error == null
                && item.result != null && !('Err' in record(item.result))
                && record(item.result).isError !== true && record(record(item.result).Ok).isError !== true
                && !this.completedCloseRequests.has(key)) {
                this.completedCloseRequests.add(key);
                try {
                    await this.session.requestCloseAfterTurn();
                } catch (error) {
                    this.session.sendSessionEvent({ type: 'error', message: `Failed to request session close: ${error instanceof Error ? error.message : String(error)}` });
                }
            }
            if (!this.completedTitles.has(key)) {
                const title = requestedTitle(item);
                if (method === 'item/started' && title) this.pendingTitles.set(key, title);
                if (method === 'item/completed') {
                    const completedTitle = successfulTitle(item, this.pendingTitles.get(key));
                    this.pendingTitles.delete(key);
                    if (completedTitle) {
                        this.completedTitles.add(key);
                        const revision = ++this.titleRevision;
                        this.applyDisplayRename(completedTitle, revision);
                    }
                }
            }
        }
        const liveRoot = p.threadId === this.threadId && !this.parentThreadId;
        const turn = record(p.turn);
        const turnId = string(turn.id);
        if (liveRoot && method === 'turn/started' && turnId !== this.roundDuration.turnId) {
            this.roundDuration.start(turnId, receivedAt);
            this.generation.startTurn(turnId, receivedAt);
        }
        await this.project(method, params, modelAtReceipt, true, undefined, tierAtReceipt, liveRoot ? receivedAt : undefined);
        if (liveRoot && method === 'turn/completed') {
            const completed = turn.status === 'completed';
            const duration = this.roundDuration.finish(turnId, receivedAt, completed);
            let timing;
            if (duration) {
                if (!string(record(this.summaryThread).path) && this.readSummaryThread) {
                    try { this.setSummaryThread(await this.readSummaryThread()); } catch { this.summaryThread = undefined; }
                }
                timing = await this.rollout.turnTiming(this.summaryThread, duration.turn_id);
            }
            const generation = this.generation.settle(turnId, receivedAt, completed, timing ?? undefined);
            if (duration) {
                const timeToFirstTokenMs = timing?.timeToFirstTokenMs;
                this.send({ ...duration, ...generation, ...(timeToFirstTokenMs === undefined ? {} : { timeToFirstTokenMs }) }, `duration:${turnId}`);
            }
        }
    }

    private async project(method: string, params: unknown, modelAtReceipt?: string, publish = true, fromHistory = false, tierAtReceipt?: string, receivedAt?: number): Promise<void> {
        if (method.startsWith('codex/event/')) return;
        const p = record(params);
        const item = record(p.item);
        const turnId = string(p.turnId) ?? string(record(p.turn).id);
        const send = (body: Record<string, unknown>, key: string, publishMessage = publish) => this.send({
            ...body, ...(turnId ? { turn_id: turnId } : {})
        }, key, publishMessage);
        // Settings may already describe the next turn by the time queued
        // notifications are projected. Never attribute usage to that model.
        if (turnId && method === 'turn/started' && modelAtReceipt && !this.turnModels.has(turnId)) {
            this.turnModels.set(turnId, modelAtReceipt);
        }
        if (turnId && method === 'turn/started' && tierAtReceipt && !this.turnServiceTiers.has(turnId)) {
            this.turnServiceTiers.set(turnId, tierAtReceipt);
        }
        if (turnId && method === 'model/rerouted' && string(p.toModel)) {
            this.turnModels.set(turnId, string(p.toModel)!);
        }
        const itemId = string(item.id) ?? string(p.itemId);
        if (!this.parentThreadId && (method === 'item/started' || method === 'item/completed') && item.type === 'userMessage') {
            const id = string(item.clientId ?? item.clientUserMessageId) ?? (itemId ? `codex:${this.threadId}:user:${itemId}` : undefined);
            if (id) {
                if (publish) await this.committed(id, typeof item.startedAtMs === 'number' ? item.startedAtMs : undefined, fromHistory);
                const text = inputText(item.content);
                const answer = parseAsyncQuestionAnswer(text);
                if (answer && id === asyncQuestionAnswerId(answer.questionId) && publish) {
                    this.answerAsyncQuestion(answer.questionId, answer.answers);
                }
                if (publish && text) this.session.sendUserMessage(answer ? asyncQuestionAnswerDisplay(text) : text, undefined, id);
                if (turnId) {
                    if (!this.firstUserByTurn.has(turnId)) this.firstUserByTurn.set(turnId, id);
                    this.turns.set(id, turnId);
                    if (publish) {
                        const isPoint = this.firstUserByTurn.get(turnId) === id;
                        if (isPoint) this.historyPoints.add(id);
                        const metadata = this.session.getMetadata();
                        if (metadata?.conversationHistoryTurns?.[id] !== turnId
                            || (isPoint && metadata?.conversationHistoryPoints?.[id] !== true)) {
                            this.publishHistoryMetadata(true);
                        }
                        if (receivedAt !== undefined && !fromHistory && !isPoint) this.generation.noteSteer(turnId, id, receivedAt);
                    }
                }
            }
        }
        if (this.parentThreadId && (method === 'turn/started' || method === 'turn/completed')) {
            if (publish) this.projectChildLifecycle(method, record(p.turn), turnId, fromHistory);
        }
        if (!this.parentThreadId && method === 'turn/started' && turnId && (string(p.threadId) ?? this.threadId) === this.threadId) {
            this.expireAsyncQuestionsBeforeTurn(turnId);
        }
        const question = method === 'item/completed' ? asyncQuestionForItem(this.threadId, item) : undefined;
        if (question) {
            if (turnId) this.turnOfQuestion.set(question.id, turnId);
            if (!this.parentThreadId && !this.pendingAsyncQuestionIds.has(question.id)
                && !this.answeredAsyncQuestions.has(question.id) && !this.acceptedAsyncAnswer(question.id)
                && !this.isDismissedAsyncQuestion(question.id) && !this.turnStaleAsyncQuestionIds.has(question.id)) {
                this.pendingAsyncQuestionIds.add(question.id);
                this.session.updateAgentState(state => state.codexAsyncQuestions?.[question.id] ? state : ({ ...state,
                    codexAsyncQuestions: { ...state.codexAsyncQuestions, [question.id]: {
                        tool: 'request_user_input_async', toolCallId: question.id,
                        arguments: { questions: question.questions }, createdAt: Date.now()
                    } }
                }));
            }
            const key = `${turnId ?? 'thread'}:${itemId}:async-question`;
            this.send({ type: 'tool-call', name: 'request_user_input_async', callId: question.id,
                input: { questions: question.questions, readOnly: Boolean(this.parentThreadId) } }, key, publish);
            const answers = this.answeredAsyncQuestions.get(question.id) ?? this.acceptedAsyncAnswer(question.id);
            this.send({ type: 'tool-call-result', callId: question.id, output: answers ? { answers } : null }, `${key}:result`, publish);
            return;
        }
        const events = this.converter.handleNotification(method, params);
        for (const event of events) {
            if (receivedAt !== undefined) this.observeGeneration(event, turnId, receivedAt);
            const callId = string(event.call_id);
            const key = `${turnId ?? 'thread'}:${itemId ?? callId ?? createHash('sha256').update(JSON.stringify(event)).digest('hex')}:${event.type}`;
            if (event.type === 'agent_message') send({ type: 'message', message: event.message, ...(typeof event.phase === 'string' ? { phase: event.phase } : {}) }, key);
            else if (event.type === 'agent_reasoning') send({ type: 'reasoning', message: event.text }, key);
            else if (event.type === 'exec_command_begin' && callId) {
                send({ type: 'tool-call', name: 'CodexBash', callId, input: event }, key);
            } else if (event.type === 'exec_command_end' && callId) {
                const failed = ['failed', 'cancelled', 'canceled', 'declined', 'interrupted'].includes(String(event.status))
                    || (typeof event.exit_code === 'number' && event.exit_code !== 0)
                    || Boolean(event.error);
                send({ type: 'tool-call-result', callId, output: { ...event, stdout: event.output }, is_error: failed }, key);
            } else if (event.type === 'patch_apply_begin' && callId) {
                send({ type: 'tool-call', name: 'CodexPatch', callId, input: { changes: event.changes, auto_approved: event.auto_approved } }, key);
            } else if (event.type === 'patch_apply_end' && callId) {
                send({ type: 'tool-call-result', callId, output: { stdout: event.stdout, stderr: event.stderr, success: event.success, changes: event.changes }, is_error: event.success === false }, key);
            } else if (event.type === 'mcp_tool_call_begin' && callId) {
                const invocation = record(event.invocation);
                send({ type: 'tool-call', name: `mcp__${invocation.server}__${invocation.tool}`, callId, input: invocation.arguments ?? {} }, key);
            } else if (event.type === 'mcp_tool_call_end' && callId) {
                const result = record(event.result);
                send({ type: 'tool-call-result', callId, output: result.Ok ?? result.Err ?? event.result, is_error: 'Err' in result }, key);
            } else if (event.type === 'codex_tool_call_begin' && callId) {
                send({ type: 'tool-call', name: event.name, callId, input: event.input ?? event.arguments }, key);
            } else if (event.type === 'codex_tool_call_end' && callId) {
                send({ type: 'tool-call-result', callId, output: event.output, is_error: event.is_error }, key);
            } else if (event.type === 'compaction_started') {
                // History replay re-projects every completed item's start;
                // a finished compaction must not announce a live status.
                if (fromHistory) continue;
                if (this.parentThreadId) {
                    send({ type: 'compaction_started', statusText: '📦 Compaction started' }, key);
                } else {
                    // Status UI listens on session events; an agent message
                    // would render as a normal assistant bubble instead.
                    // Dedup is in-memory only (this.emitted set).
                    if (this.emitted.has(key)) continue;
                    this.emitted.add(key);
                    this.session.sendSessionEvent({ type: 'message', message: '📦 Compaction started' });
                }
            } else if (event.type === 'context_compacted') {
                if (!fromHistory && this.readSummaryThread) {
                    try { this.setSummaryThread(await this.readSummaryThread()); } catch { this.summaryThread = undefined; }
                }
                const compact = turnId && itemId ? await this.rollout.find(this.summaryThread, turnId, itemId, fromHistory ? { attempts: 1 } : undefined) : null;
                if (compact) {
                    // A distinct durable ID can enrich a previously stored boundary.
                    // Clients fold it back into that exact compaction's original position.
                    send({ type: 'compact-summary', ...compact, summary: compact.summary ?? '', compactionId: `codex:${this.threadId}:${key}` }, `${key}:summary`);
                } else {
                    send({ ...event, flavor: 'codex', scope: { role: 'parent', threadId: this.threadId }, scope_role: 'parent', thread_id: this.threadId }, key);
                }
            } else if (event.type === 'token_count' || event.type.startsWith('thread_goal_')) {
                const model = event.type === 'token_count' && turnId ? this.turnModels.get(turnId) : undefined;
                const serviceTier = event.type === 'token_count' && turnId ? this.turnServiceTiers.get(turnId) : undefined;
                send({ ...event, ...(model ? { model } : {}), ...(serviceTier ? { service_tier: serviceTier } : {}), flavor: 'codex', scope: { role: 'parent', threadId: this.threadId }, scope_role: 'parent', thread_id: this.threadId }, key);
            } else if (event.type === 'proposed_plan' && turnId && itemId) {
                const planId = codexPlanProposalId(this.threadId, turnId, itemId);
                send({ type: 'tool-call', name: 'ExitPlanMode', callId: planId, input: { plan: event.plan } }, key);
                // A proposal is durable content, not a native approval request.
                send({ type: 'tool-call-result', callId: planId, output: null }, `${key}:result`);
            } else if (event.type === 'plan_update') {
                const callId = turnId ? `codex-plan-state:${turnId}` : 'codex-plan-state';
                send({ type: 'tool-call', name: 'update_plan', callId, input: { plan: event.plan, source: 'codex' } }, key);
                send({ type: 'tool-call-result', callId, output: { plan: event.plan, source: 'codex', status: 'updated' } }, `${key}:result`);
            } else if (event.type === 'generated_image' && typeof event.saved_path === 'string') {
                if (!publish) this.emitted.add(key);
                else {
                    const image = await registerGeneratedImageFromPath({ path: event.saved_path, id: createHash('sha256').update(`${this.threadId}:${key}`).digest('hex'), fileName: string(event.file_name) });
                    if (image) this.send({ type: 'generated-image', imageId: image.id, fileName: image.fileName, mimeType: image.mimeType }, key);
                }
            } else if (event.type === 'viewed_image' && typeof event.path === 'string') {
                if (!publish) this.emitted.add(key);
                else {
                    const image = await registerGeneratedImageFromPath({ path: event.path, id: createHash('sha256').update(`${this.threadId}:${key}`).digest('hex') });
                    if (image) this.send({ type: 'generated-image', imageId: image.id, fileName: image.fileName, mimeType: image.mimeType,
                        source: { ingress: 'tool_result', flavor: 'codex', toolName: 'view_image', ...(callId ? { toolCallId: callId } : {}) } }, key);
                }
            } else if (event.type === 'task_failed') {
                // A status-only snapshot should not add a generic error before
                // the queued native completion supplies the actual failure.
                if (fromHistory && !event.error && !event.message) continue;
                const message = `Codex error: ${event.error ?? event.message ?? 'Turn failed'}`;
                // Native error and turn/completed differ in converter metadata,
                // but identical rendered child failures are one transcript row.
                const errorKey = this.parentThreadId
                    ? `error:${turnId ?? 'thread'}:${createHash('sha256').update(message).digest('hex')}` : key;
                send({ type: 'message', message }, errorKey);
            }
        }
        if (item.type === 'collabAgentToolCall') {
            const states = record(item.agentsStates);
            for (const [agentId, state] of Object.entries(states)) {
                const status = string(record(state).status) ?? 'running';
                send({ type: 'agent-run-update', agentId, cardId: `codex-agent:${agentId}`,
                    status: status === 'completed' ? 'completed' : status === 'errored' ? 'failed' : 'running',
                    summary: record(state).message, input: item, scope: { role: 'child', threadId: agentId, parentThreadId: this.threadId }, scope_role: 'child', thread_id: agentId
                }, `agent:${agentId}:${itemId}:${method}:${JSON.stringify(state)}`, publish);
            }
        }
    }

    private observeGeneration(event: Record<string, unknown>, turnId: string | undefined, receivedAt: number): void {
        if (event.type === 'token_count') {
            const info = record(event.info);
            const total = record(info.total ?? info.totalTokenUsage ?? info.total_token_usage);
            const output = total.outputTokens ?? total.output_tokens;
            if (typeof output === 'number') this.generation.noteTokenUsage(output);
            return;
        }
        const callId = string(event.call_id);
        if (!callId || !turnId || turnId !== this.roundDuration.turnId) return;
        switch (event.type) {
            case 'exec_command_begin':
            case 'mcp_tool_call_begin':
            case 'patch_apply_begin':
            case 'codex_tool_call_begin':
                this.generation.beginTool(callId, nativeTimestamp(event.started_at_ms) ?? receivedAt);
                break;
            case 'exec_command_end':
            case 'mcp_tool_call_end':
            case 'patch_apply_end':
            case 'codex_tool_call_end':
                this.generation.endTool(callId, nativeTimestamp(event.completed_at_ms) ?? receivedAt,
                    typeof event.duration_ms === 'number' ? event.duration_ms : undefined);
                break;
        }
    }

    async history(thread: unknown, publish = true, replayChildLifecycle = true): Promise<void> {
        if (record(thread).id === this.threadId) this.setSummaryThread(thread);
        const turns = record(thread).turns;
        if (!Array.isArray(turns)) return;
        if (!this.parentThreadId) {
            const questionIds = new Set<string>();
            const questionTurns = new Map<string, { turnId: string; status: string }>();
            for (const value of turns) {
                const turn = record(value);
                const turnId = string(turn.id);
                for (const item of Array.isArray(turn.items) ? turn.items as unknown[] : []) {
                    const question = asyncQuestionForItem(this.threadId, item);
                    if (question) {
                        questionIds.add(question.id);
                        if (turnId) {
                            questionTurns.set(question.id, { turnId, status: string(turn.status) ?? 'unknown' });
                            this.turnOfQuestion.set(question.id, turnId);
                        }
                    }
                    const receipt = record(item);
                    if (receipt.type !== 'userMessage') continue;
                    const answer = parseAsyncQuestionAnswer(inputText(receipt.content));
                    if (answer && (receipt.clientId ?? receipt.clientUserMessageId) === asyncQuestionAnswerId(answer.questionId)) {
                        this.answeredAsyncQuestions.set(answer.questionId, answer.answers);
                    }
                }
            }
            // Only the newest turn's questions (or a still-running turn's) stay
            // pending after a replay; earlier ones were passed over by the agent.
            const latestTurnId = string(record(turns.at(-1) ?? {}).id);
            const pendingIds = new Set([...questionIds].filter(id => {
                if (this.answeredAsyncQuestions.has(id) || this.acceptedAsyncAnswer(id) || this.isDismissedAsyncQuestion(id)) return false;
                const turn = questionTurns.get(id);
                if (!turn) return true;
                return turn.turnId === latestTurnId || turn.status === 'inProgress';
            }));
            this.turnStaleAsyncQuestionIds = new Set([...questionIds].filter(id =>
                !pendingIds.has(id) && !this.answeredAsyncQuestions.has(id)
                && !this.acceptedAsyncAnswer(id) && !this.isDismissedAsyncQuestion(id)));
            const changed = !this.asyncQuestionsInitialized || [...this.pendingAsyncQuestionIds].some(id => !pendingIds.has(id));
            this.asyncQuestionsInitialized = true;
            this.pendingAsyncQuestionIds = new Set([...this.pendingAsyncQuestionIds].filter(id => pendingIds.has(id)));
            if (changed) this.session.updateAgentState(state => {
                const pending = Object.entries(state.codexAsyncQuestions ?? {}).filter(([id]) =>
                    pendingIds.has(id));
                if (pending.length === Object.keys(state.codexAsyncQuestions ?? {}).length) return state;
                return { ...state, codexAsyncQuestions: Object.fromEntries(pending) };
            });
        }
        const titleRevision = this.titleRevision;
        let latestTitle: RequestedTitle | undefined;
        const legacy = this.session.getMetadata()?.codexLegacyTurns;
        // Until bind captures the legacy turns, any replay (e.g. a hub reconnect) would re-insert them (#2086).
        if (legacy && !legacy[this.parentThreadId ?? this.threadId]) return;
        const stored = legacy?.[this.threadId];
        try {
            for (const value of turns) {
                const turn = record(value);
                if (!Array.isArray(turn.items)) continue;
                // The legacy launcher already stored this turn without stable ids (#2086).
                if (stored?.includes(string(turn.id) ?? '')) continue;
                for (const item of turn.items) {
                    const params = { threadId: this.threadId, turnId: turn.id, item };
                    const titleKey = `${string(turn.id) ?? 'thread'}:${record(item).id}`;
                    const pendingTitle = requestedTitle(record(item));
                    if (!this.parentThreadId && string(record(item).id) && pendingTitle && !this.completedTitles.has(titleKey)) {
                        this.pendingTitles.set(titleKey, pendingTitle);
                    }
                    await this.project('item/started', params, undefined, publish, true);
                    // Active snapshots can contain partial assistant text. Do not
                    // settle it under the final stable id and suppress completion.
                    if (turn.status !== 'inProgress' || record(item).status === 'completed' || record(item).type === 'userMessage'
                        || asyncQuestionForItem(this.threadId, item)) {
                        if (!this.parentThreadId) {
                            const title = successfulTitle(record(item));
                            if (title && string(record(item).id)) {
                                if (!latestTitle?.pin) latestTitle = title;
                                this.completedTitles.add(titleKey);
                            }
                            this.pendingTitles.delete(titleKey);
                        }
                        await this.project('item/completed', params, undefined, publish, true);
                    }
                }
            }
        } finally {
            if (publish) this.publishHistoryMetadata();
        }
        // Trace replay creates an agent card even when its engine is unloaded.
        // Restore the latest active/terminal state without overriding newer live events.
        if (publish && replayChildLifecycle && this.parentThreadId) {
            const last = record(turns.at(-1));
            const lastId = string(last.id);
            // A snapshot containing the observed turn is at least as recent as
            // that turn's start. An absent ID means newer work has already arrived.
            const includesCurrent = !this.latestChildTurnId || turns.some(turn => record(turn).id === this.latestChildTurnId);
            // Do not re-emit lifecycle updates for a legacy turn already skipped above (#2086).
            if (includesCurrent && lastId && !stored?.includes(lastId) && ['inProgress', 'completed', 'failed', 'interrupted'].includes(String(last.status))) {
                for (const previous of turns.slice(0, -1)) {
                    const id = string(record(previous).id);
                    if (id) this.supersededChildTurns.add(id);
                }
                await this.project(last.status === 'inProgress' ? 'turn/started' : 'turn/completed',
                    { threadId: this.threadId, turn: last }, undefined, true, true);
            }
        }
        // Repair sessions created while remote title projection was missing.
        // Recheck inside the metadata lock: live updates may still be queued,
        // and a replay must never replace an existing or newer display title.
        if (latestTitle && titleRevision === this.titleRevision && !metadataHasDisplayTitle(this.session.getMetadata())) {
            const title = latestTitle;
            this.session.updateMetadata(metadata => {
                if (titleRevision !== this.titleRevision || metadataHasDisplayTitle(metadata)) {
                    return metadata;
                }
                return { ...metadata, name: title.title, ...(title.pin ? { nameLock: 'agent' as const } : {}) };
            }, title.pin ? { pinTitle: true } : undefined);
        }
    }
}
