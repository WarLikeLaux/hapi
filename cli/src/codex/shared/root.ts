import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { CodexServiceTierSchema } from '@hapi/protocol/schemas';
import type { SessionBootstrapResult } from '@/agent/sessionFactory';
import type { ApiSessionClient } from '@/api/apiSession';
import { logger } from '@/ui/logger';
import { withRetry } from '@/utils/time';
import { listSlashCommands } from '@/modules/common/slashCommands';
import { listSkills, type ListSkillsResponse } from '@/modules/common/skills';
import { normalizeCodexModel } from '@/modules/common/codexModels';
import { readImageAttachments } from '@/modules/common/attachmentImages';
import { isAuthorizedUploadFile, isPathWithinUploadDir } from '@/modules/common/handlers/uploads';
import { formatMessageWithAttachments } from '@/utils/attachmentFormatter';
import { withNativeSessionId } from '@hapi/protocol';
import { RPC_METHODS } from '@hapi/protocol/rpcMethods';
import { ImplementCodexPlanRequestSchema, type ImplementCodexPlanResult } from '@hapi/protocol/apiTypes';
import type { CodexPermissionMode } from '@hapi/protocol/types';
import { CodexAppServerClient, isIndeterminateError } from '../codexAppServerClient';
import type { SkillMetadata } from '../appServerTypes';
import { buildHapiMcpBridge, type HapiMcpBridge } from '../utils/buildHapiMcpBridge';
import { buildUserInputFromMessage, toAppServerServiceTier } from '../utils/appServerConfig';
import { resolveCodexPermissionModeConfig } from '../utils/permissionModeConfig';
import { resolveCodexSlashCommand } from '../utils/slashCommands';
import { parseReasoningEffortValue } from '../utils/reasoningEffort';
import { SharedCodexPermissions } from './permissions';
import { SharedCodexQueue } from './queue';
import { SharedCodexProjection, inputText } from './projection';
import { getCodexSystemPrompt } from '../utils/systemPrompt';
import { stripHapiTitleReminder } from '@/modules/common/sessionTitlePrompt';
import { record, string } from './gateway';
import { initializeSharedClient, type SharedLaunchOptions } from './launch';
import { inheritedSandbox, settingsMatch } from './settings';
import type { NativeRecapTarget } from './recaps';
import { planImplementationMessageId, planProposalForItem, planProposalForTurn } from './plan';
import { AnswerCodexAsyncQuestionRequestSchema, type AnswerCodexAsyncQuestionRequest, DismissCodexAsyncQuestionRequestSchema } from '@hapi/protocol';
import { asyncQuestionForItem, asyncQuestionAnswerId, asyncQuestionAnswerText, asyncQuestionAnswerDisplay, parseAsyncQuestionAnswer } from './asyncQuestions';

type RuntimeSettings = NonNullable<Parameters<ApiSessionClient['keepAlive']>[2]>;
export type RootHost = {
    directory: string; generation: string; endpoint: string; token?: string;
    settingsFor(threadId: string): Record<string, unknown> | undefined;
    create(method: 'thread/start' | 'thread/fork', params: Record<string, unknown>, parent?: SharedCodexRoot): Promise<SharedCodexRoot>;
    confirmPendingArchive?(root: SharedCodexRoot): boolean;
    end(root: SharedCodexRoot, nativeArchive?: boolean): Promise<void>;
};
const SettingsSchema = z.object({
    permissionMode: z.enum(['default', 'read-only', 'autoReview', 'yolo']).optional(),
    model: z.string().min(1).optional(), modelReasoningEffort: z.string().nullable().optional(),
    collaborationMode: z.enum(['default', 'plan']).optional(),
    serviceTier: CodexServiceTierSchema.nullable().optional(),
    personality: z.enum(['friendly', 'pragmatic', 'none']).optional()
});

/** One immutable HAPI identity + independent subscription for one root. */
export class SharedCodexRoot {
    readonly client: CodexAppServerClient;
    readonly session: ApiSessionClient;
    bridge!: HapiMcpBridge;
    threadId = '';
    private permissions!: SharedCodexPermissions;
    private queue!: SharedCodexQueue;
    private projection!: SharedCodexProjection;
    private readonly children = new Map<string, SharedCodexProjection>();
    private readonly ancestry = new Map<string, string | null>();
    private heartbeat?: ReturnType<typeof setInterval>;
    private work: Promise<unknown> = Promise.resolve();
    private notifications = Promise.resolve();
    private currentTurn: string | undefined;
    // Receipt can run ahead of projection; keep the heartbeat busy until the
    // corresponding terminal events have been published.
    private readonly pendingTurnCompletions = new Set<string>();
    private capacityFailure?: { turnId: string; message: string; completed: boolean };
    private capacityAttempts = 0;
    private readonly finishedCapacityTurns = new Set<string>();
    private capacityTimer?: ReturnType<typeof setTimeout>;
    private capacityContinuation = false;
    private capacityNativeRetry = false;
    private capacityWork: Promise<void> = Promise.resolve();
    private pendingSystemError?: { params: unknown; timer: ReturnType<typeof setTimeout> };

    // Ephemeral observations only: dequeue/compaction never prove acceptance.
    private readonly dequeuedInputs = new Set<string>();
    private deliveryTurn?: string;
    private compactingTurn?: string;
    private publishedCompactionIds?: string;
    private latestTurn?: { id: string; status: string; planId?: string };
    private publishedPlanId: string | null | undefined;
    private submittingPlan = false;
    private steeringActive: boolean | undefined;
    private publishedPausedQueueHeadId: string | null | undefined;
    private turnRevision = 0;
    private settingsRevision = 0;
    private refreshing?: Promise<void>;
    private interrupted = false;
    private closed = false;
    private stopping = false;
    private closing?: Promise<void>;
    private readonly controls = new Set<Promise<unknown>>();
    private reconnecting = false;
    private settings: RuntimeSettings = {};
    private settingsNative: Record<string, unknown> = {};
    private settingsNotification?: Record<string, unknown>;
    private readonly settingsListeners = new Set<() => void>();
    private skillRequestId = 0;
    private readonly nativeSkillsByCwd = new Map<string, { requestId: number; skills: SkillMetadata[] }>();
    private ready!: () => void;
    private readonly bound = new Promise<void>(resolve => { this.ready = resolve; });

    private getPermissionMode = (): CodexPermissionMode | undefined => {
        const mode = this.settings.permissionMode;
        return mode === 'default' || mode === 'read-only' || mode === 'autoReview' || mode === 'yolo'
            ? mode
            : undefined;
    };

    constructor(readonly bootstrap: SessionBootstrapResult, private readonly host: RootHost,
        private readonly publishInitialHistory = true) {
        this.session = bootstrap.session;
        this.client = new CodexAppServerClient({ endpoint: host.endpoint, token: host.token, cwd: bootstrap.workingDirectory });
        // The Hub can cache the first picker request before activate() registers controls.
        this.session.rpcHandlerManager.registerHandler(RPC_METHODS.ListSkills, () => this.listSessionSkills());
        this.client.setNotificationHandler((method, params) => {
            if (this.closed) return;
            let completedTurnId: string | undefined;
            if (method === 'serverRequest/resolved') {
                this.permissions?.resolved(string(record(params).threadId) ?? '', record(params).requestId); return;
            }
            if (method === 'thread/settings/updated' && record(params).threadId === this.threadId) this.acceptSettings(record(record(params).threadSettings));
            if (record(params).threadId === this.threadId) {
                // An in-flight stop must not wait behind an unrelated projection RPC.
                // Standalone archives still follow the normal notification order.
                if (method === 'thread/archived' && this.threadId && this.host.confirmPendingArchive?.(this)) return;
                if (method === 'turn/started') {
                    this.turnRevision++; this.currentTurn = string(record(record(params).turn).id); this.interrupted = false;
                    if (this.currentTurn) this.latestTurn = { id: this.currentTurn, status: 'inProgress' };
                    this.publishSteering();
                }
                if (method === 'turn/completed' && this.currentTurn && record(record(params).turn).id === this.currentTurn) {
                    completedTurnId = this.currentTurn;
                    this.pendingTurnCompletions.add(completedTurnId);
                    this.turnRevision++; this.currentTurn = undefined; this.interrupted = record(record(params).turn).status === 'interrupted';
                    if (record(record(params).turn).status === 'completed') {
                        this.session.updateMetadata(metadata => ({
                            ...metadata,
                            capabilities: { ...metadata.capabilities, conversationHistory: {
                                ...metadata.capabilities?.conversationHistory, forkLatestCompleted: true
                            } }
                        }));
                    }
                    this.publishSteering();
                }
                const p = record(params);
                if (method === 'item/completed' && this.latestTurn && this.latestTurn.id === p.turnId) {
                    const planId = planProposalForItem(this.threadId, this.latestTurn.id, p.item);
                    if (planId) { this.turnRevision++; this.latestTurn.planId = planId; }
                }
                if (method === 'turn/completed') {
                    const turn = record(p.turn);
                    const id = string(turn.id);
                    if (id && (!this.latestTurn || this.latestTurn.id === id)) {
                        this.latestTurn = { id, status: string(turn.status) ?? 'unknown',
                            planId: planProposalForTurn(this.threadId, turn) ?? this.latestTurn?.planId };
                    }
                }
                this.publishPlan();
            }
            const receivedAt = Date.now();
            const modelAtReceipt = record(params).threadId === this.threadId ? this.settings.model ?? undefined : undefined;
            const tierAtReceipt = record(params).threadId === this.threadId ? this.settings.serviceTier ?? undefined : undefined;
            this.notifications = this.notifications.then(() => this.notification(method, params, modelAtReceipt, receivedAt, tierAtReceipt, completedTurnId)).catch(error => {
                if (completedTurnId) this.pendingTurnCompletions.delete(completedTurnId);
                logger.debug('[Codex shared] projection', error);
                this.alive();
            });
        });
        this.client.setTransportAbandonedHandler(() => { void this.reconnect(); });
        this.session.onUserMessage((message, localId) => {
            // A new user message takes precedence over an automatic continuation.
            this.cancelCapacityRecovery();
            this.work = this.work.catch(() => {}).then(async () => {
                await this.bound;
                if (this.closed || this.stopping) return;
                const id = localId ?? randomUUID();
                // Upload identities are process-local. A redelivery after restart
                // must use the previously authorized image bytes in the ledger.
                // enqueue still fences unknown/consumed IDs and only restores
                // released input after a confirmed native removal.
                const saved = this.queue.input(id);
                if (saved?.some(part => part.type === 'image' || part.type === 'localImage')
                    && ['released', 'unknown', 'queued', 'consumed'].includes(this.queue.state(id) ?? '')) {
                    await this.queue.enqueue(id, saved, this.interrupted);
                    return;
                }
                const preparation = await readImageAttachments(message.content.attachments, {
                    authorizeImagePath: path => isPathWithinUploadDir(path, this.session.sessionId),
                    authorizeOpenedImage: (path, identity) => isAuthorizedUploadFile(path, this.session.sessionId, identity),
                });
                if (preparation.imageReadErrors.length) throw new Error(preparation.imageReadErrors.join('\n'));
                const text = formatMessageWithAttachments(message.content.text,
                    message.content.attachments?.filter(attachment => !attachment.mimeType.toLowerCase().startsWith('image/')));
                // ApiSession.enqueueUserMessage prepends a hidden HAPI title-check
                // block to fresh remote prompts; strip it so slash commands like
                // /compact still match what the user actually typed.
                const stripped = stripHapiTitleReminder(text);
                const resolved = !preparation.images.length && stripped.trim().startsWith('/') ? await this.queue.command(id, () => this.command(stripped)) : stripped;
                if (resolved === null) { this.session.emitMessagesConsumed([id], { clearQueuedThinkingGrace: true }); return; }
                await this.queue.enqueue(id, [...buildUserInputFromMessage(resolved), ...preparation.images.map(({ image }) => ({
                    type: 'image' as const, url: `data:${image.mimeType};base64,${image.data}`,
                }))], this.interrupted);
            }).catch(error => this.notice(`Message not confirmed: ${error instanceof Error ? error.message : error}. Inspect the queue before retrying.`));
        });
        this.session.onCancelQueuedMessage(async id => { await this.bound; return this.stopping ? 'indeterminate' : this.queue.cancel(id); });
        // Absence from history is NOT proof an uncertain mutation failed.
        this.session.onRetryQueuedMessage(async id => {
            await this.bound;
            if (this.stopping) return false;
            await this.refresh();
            return ['rejected', 'canceled', 'released'].includes(this.queue.state(id) ?? '');
        });
        this.session.onReconnect(() => {
            if (!this.threadId || this.closed || this.stopping) return;
            const wasActivated = Boolean(this.heartbeat);
            // An emitted socket packet is not a durable hub acknowledgement.
            // Replay final native history with stable IDs after every reconnect.
            this.projection?.reset();
            this.steeringActive = undefined;
            this.publishedPausedQueueHeadId = undefined;
            this.publishedPlanId = undefined;
            this.publishedCompactionIds = undefined;
            void this.refresh().then(() => this.refreshChildren(false)).then(() => this.queue.replay())
                .then(() => {
                    // Hub restart loses its ephemeral readiness fence. Replay
                    // it only after native revalidation and completed activation.
                    if (wasActivated && this.heartbeat && !this.closed && !this.stopping && this.client.isInitialized()) this.session.emitSessionReady();
                })
                .catch(error => logger.debug('[Codex shared] hub resync', error));
        });
    }

    async prepare(): Promise<void> {
        // Descendants share this bridge. The projection applies successful
        // root title calls so a child cannot rename the parent session.
        this.bridge = await buildHapiMcpBridge(this.session, { exportSessionEnv: false, emitTitleSummary: false,
            skillLookup: { workingDirectory: this.bootstrap.workingDirectory, flavor: 'codex' } });
        // The MCP bridge above exposes the `change_title` tool by default
        // (buildHapiMcpBridge enableChangeTitle !== false). Tell ApiSession so
        // every fresh remote user prompt gets the hidden title-check block
        // prepended centrally.
        this.session.setHapiTitleToolAvailable(this.bridge.server != null);
        await initializeSharedClient(this.client);
        this.permissions = new SharedCodexPermissions(
            this.session,
            this.client,
            this.host.generation,
            this.getPermissionMode,
            this.beginUserWait
        );
        this.client.setServerRequestHandler(request => { void this.receiveRequest(request); });
    }
    private readonly beginUserWait = (threadId: string, turnId: string | undefined, startedAt: number) => {
        if (threadId !== this.threadId) return;
        // Keep approval windows ordered with the native turn and tool events.
        const wait = this.notifications.then(() => this.projection.beginUserWait(turnId, startedAt));
        return (endedAt: number) => {
            const prior = this.notifications;
            this.notifications = prior.then(async () => (await wait)?.(endedAt));
        };
    };

    private async receiveRequest(request: { id: string | number; method: string; params: unknown }): Promise<void> {
        await this.bound;
        if (this.closed || this.stopping) return;
        const threadId = string(record(request.params).threadId);
        // App-server automatically subscribes every initialized connection to
        // newly created threads, including siblings. Never answer their calls.
        if (threadId && await this.ownsThread(threadId)) this.permissions.receive(request);
    }
    private async ownsThread(threadId: string): Promise<boolean> {
        const visited = new Set<string>();
        let candidate: string | null = threadId;
        while (candidate && !visited.has(candidate)) {
            if (candidate === this.threadId) return true;
            visited.add(candidate);
            if (!this.ancestry.has(candidate)) {
                // During teardown only the cached parent chain can prove ownership.
                if (this.closed) return false;
                try {
                    const thread = record(record(await this.client.request('thread/read', { threadId: candidate, includeTurns: false })).thread);
                    this.ancestry.set(candidate, string(thread.parentThreadId) ?? null);
                } catch { return false; }
            }
            candidate = this.ancestry.get(candidate) ?? null;
        }
        return false;
    }
    config(params: Record<string, unknown>): Record<string, unknown> {
        return { ...params, cwd: params.cwd ?? this.bootstrap.workingDirectory,
            developerInstructions: params.developerInstructions ?? getCodexSystemPrompt(), config: {
            ...record(params.config), 'mcp_servers.hapi': this.bridge.mcpServers.hapi,
            'shell_environment_policy.set.HAPI_SESSION_ID': this.session.sessionId
        } };
    }
    async bind(threadId: string, response: Record<string, unknown>, subscribe: boolean, newThread = false): Promise<void> {
        if (this.threadId && this.threadId !== threadId) throw new Error('Cannot retarget a shared HAPI session');
        this.threadId = threadId;
        this.queue = new SharedCodexQueue(this.client, threadId, join(this.host.directory, `${this.session.sessionId}.queue.json`),
            (ids, steered, invokedAt, fromHistory) => {
                this.session.emitMessagesConsumed(ids, { steered, invokedAt, fromHistory });
                for (const id of ids) this.dequeuedInputs.delete(id);
                this.publishCompaction();
            }, ids => this.session.emitSteerIndeterminate(ids),
            (id, input) => this.session.syncNativeQueuedMessage(id, input === null ? null : asyncQuestionAnswerDisplay(inputText(input))),
            ids => this.session.setSteerDeliveryState(ids, 'queued'));
        await this.queue.load();
        this.projection = new SharedCodexProjection(this.session, threadId, (id, invokedAt, fromHistory) => this.queue.committed(id, invokedAt, fromHistory), undefined, id => {
            const answerId = asyncQuestionAnswerId(id);
            const state = this.queue.state(answerId);
            return state === 'queued' || state === 'consumed'
                ? parseAsyncQuestionAnswer(inputText(this.queue.input(answerId)))?.answers : undefined;
        }, async () => this.closed ? undefined : record(await this.client.request('thread/read', { threadId, includeTurns: false })).thread);
        if (newThread) this.projection.seedFreshUsage();
        this.session.updateMetadata(metadata => ({ ...withNativeSessionId(metadata, 'codex', threadId), capabilities: {
            ...metadata.capabilities, concurrentClients: true, terminal: true,
            // In-place rewind needs a native + hub commit barrier. Do not
            // advertise a destructive operation we cannot make atomic yet.
            conversationHistory: { forkCurrent: true, forkAtMessage: true, rewindToMessage: false, forkPreview: true,
                forkLatestCompleted: metadata.capabilities?.conversationHistory?.forkLatestCompleted ?? false }
        } }));
        this.session.updateAgentState(state => ({ ...state, controlledByUser: false, startingMode: undefined, codexPlanProposalId: null, codexCompactionPendingMessageIds: [], requests: {},
            completedRequests: { ...state.completedRequests, ...Object.fromEntries(Object.entries(state.requests ?? {}).map(([id, request]) =>
                [id, { ...request, completedAt: Date.now(), status: 'canceled' as const }])) }
        }));
        // Only thread/start guarantees an empty history. Let Codex initialize
        // its rollout lineage there; all existing threads resume metadata only.
        if (subscribe) response = record(await this.client.request('thread/resume', { threadId, excludeTurns: !newThread }));
        this.acceptSettings(response); this.acceptSettings(this.host.settingsFor(threadId) ?? {});
        await this.captureLegacyTurns();
        if (this.publishInitialHistory) {
            await this.projection.history(response.thread);
            await this.refresh();
        } else {
            // Durable chat history needs no replay, but controls and delivery
            // still need the latest native turn. Read its status without items
            // so an interrupted image-heavy thread resumes fresh input promptly.
            const revision = this.turnRevision;
            const page = record(await this.client.request('thread/turns/list', {
                threadId, sortDirection: 'desc', limit: 1, itemsView: 'notLoaded'
            }));
            if (!Array.isArray(page.data)) throw new Error('Invalid Codex latest turn');
            this.acceptLatestTurn(page.data.length ? record(page.data[0]) : undefined, revision);
            await this.queue.reconcile();
            this.alive();
        }
        await this.refreshChildren(true, this.publishInitialHistory);
    }
    /**
     * The pre-shared launcher stored its rows without stable replay ids, so
     * replaying those turns would insert them a second time (#2086). Record
     * once which turns already exist; the projection never replays them.
     */
    private async captureLegacyTurns(): Promise<void> {
        const legacy = this.session.getMetadata()?.codexLegacyTurns;
        if (!legacy || legacy[this.threadId]) return;
        const turnIds = async (id: string) => {
            const turns = (await this.readThread(id, true)).turns;
            return (Array.isArray(turns) ? turns : []).map(turn => string(record(turn).id)).filter(id => id !== undefined);
        };
        const captured: Record<string, string[]> = { [this.threadId]: await turnIds(this.threadId) };
        await this.discoverChildren();
        for (const id of this.children.keys()) {
            // Retry a transient failure. A child still unreadable keeps full stable-id replay:
            // it may duplicate its legacy rows once, but never hides its later turns.
            captured[id] = await withRetry(() => turnIds(id), { maxAttempts: 3, minDelay: 200 }).catch(error => {
                logger.warn('[Codex shared] legacy child history unreadable; it will be replayed in full', { id, error });
                return [];
            });
        }
        this.session.updateMetadata(metadata => ({ ...metadata, codexLegacyTurns: captured }));
        // Input opens after bind. A turn started before this is durable would be captured as stored on the next start.
        if (!await this.session.flushMetadata()) throw new Error('Cannot persist the legacy Codex history boundary');
    }
    async activate(options: SharedLaunchOptions = {}): Promise<void> {
        // Restored input cannot run before the cold-resume settings are applied.
        await this.initialSettings(options);
        if (this.stopping) throw new Error('Codex execution is stopping');
        this.registerControls(); this.ready();
        this.heartbeat = setInterval(() => this.alive(), 2_000); this.alive(); this.session.emitSessionReady();
    }
    private publishSteering(): void {
        this.publishCompaction();
        const available = !this.stopping && !this.closed && !this.reconnecting && this.client.isInitialized();
        const active = available && Boolean(this.currentTurn);
        const pausedHeadId = available && !active && this.interrupted ? this.queue?.headId ?? null : null;
        if (this.steeringActive === active && this.publishedPausedQueueHeadId === pausedHeadId) return;
        this.steeringActive = active;
        this.publishedPausedQueueHeadId = pausedHeadId;
        this.session.updateAgentState(state => ({ ...state, steeringActive: active, codexPausedQueueHeadId: pausedHeadId }));
    }
    private publishCompaction(): void {
        const active = this.compactingTurn && this.compactingTurn === this.currentTurn
            && !this.closed && !this.stopping && !this.reconnecting && this.client.isInitialized();
        const ids = active ? [...this.dequeuedInputs].filter(id => this.queue?.state(id) === 'unknown').sort() : [];
        const key = JSON.stringify(ids);
        if (key === this.publishedCompactionIds) return;
        this.publishedCompactionIds = key;
        this.session.updateAgentState(state => ({ ...state, codexCompactionPendingMessageIds: ids }));
    }
    private alive(): void {
        this.publishSteering();
        this.publishPlan();
        if (!this.closed) this.session.keepAlive(Boolean(this.currentTurn || this.pendingTurnCompletions.size), undefined, this.settings);
    }
    private availablePlanId(): string | null {
        if (this.currentTurn || this.latestTurn?.status !== 'completed' || this.settings.collaborationMode !== 'plan'
            || this.stopping || this.closed || this.reconnecting || this.submittingPlan || !this.client.isInitialized()) return null;
        const id = this.latestTurn.planId;
        // An uncertain/accepted submission must never become a fresh Execute button after reconnect.
        return id && !this.queue?.owns(planImplementationMessageId(id)) ? id : null;
    }
    private publishPlan(): void {
        const id = this.availablePlanId();
        if (id === this.publishedPlanId) return;
        this.publishedPlanId = id;
        this.session.updateAgentState(state => ({ ...state, codexPlanProposalId: id }));
    }
    acceptSettings(value: Record<string, unknown>): void {
        if (typeof value.model !== 'string') return;
        this.settingsRevision++;
        if ('collaborationMode' in value && 'sandboxPolicy' in value) this.settingsNotification = value;
        this.settingsNative = { ...this.settingsNative, ...value };
        const sandbox = record(value.sandboxPolicy ?? value.sandbox).type;
        this.settings = { ...this.settings, model: value.model,
            modelReasoningEffort: string(value.effort ?? value.reasoningEffort) ?? null,
            ...(sandbox ? { permissionMode: sandbox === 'dangerFullAccess' ? 'yolo' : sandbox === 'readOnly' ? 'read-only'
                : this.settingsNative.approvalsReviewer === 'auto_review' ? 'autoReview' : 'default' } : {}),
            ...('serviceTier' in value ? { serviceTier: value.serviceTier === 'priority' ? 'fast' : value.serviceTier === 'ultrafast' ? 'ultrafast' : 'standard' } : {}),
            ...('collaborationMode' in value ? { collaborationMode: record(value.collaborationMode).mode === 'plan' ? 'plan' as const : 'default' as const } : {})
        };
        for (const listener of this.settingsListeners) listener();
        this.publishPlan();
    }
    private async notification(method: string, params: unknown, modelAtReceipt?: string, receivedAt = Date.now(), tierAtReceipt?: string, completedTurnId?: string): Promise<void> {
        if (!this.threadId || !this.projection) return;
        const p = record(params);
        if (method === 'thread/started') {
            const thread = record(p.thread); const id = string(thread.id);
            if (id) this.ancestry.set(id, string(thread.parentThreadId) ?? null);
        }
        const eventThread = string(p.threadId) ?? string(record(p.thread).id);
        if (eventThread && eventThread !== this.threadId) {
            if (!await this.ownsThread(eventThread)) return;
            let projection = this.children.get(eventThread);
            if (!projection) {
                projection = new SharedCodexProjection(this.session, eventThread, async () => {}, this.threadId, undefined, async () => this.closed ? undefined : record(await this.client.request('thread/read', { threadId: eventThread, includeTurns: false })).thread);
                this.children.set(eventThread, projection);
            }
            if (!this.publishInitialHistory && !this.lazyHistory() && ['turn/started', 'turn/completed'].includes(method)) {
                // This snapshot may already contain later turns. Backfill
                // traces only; queued notifications own lifecycle ordering.
                try { await projection.history(await this.readThread(eventThread), true, false); }
                catch (error) { logger.debug('[Codex shared] child trace unavailable', { threadId: eventThread, error }); }
            }
            await projection.notification(method, params); return;
        }
        // Codex discards a prompt its UserPromptSubmit hook blocks. No native field
        // ties the turn to a queued submission, so the affected row keeps its
        // unknown outcome; show the hook's reason for the session instead.
        if (method === 'hook/completed') {
            const run = record(p.run);
            if (run.eventName === 'userPromptSubmit' && run.status === 'blocked') {
                const reason = hookRunReason(run);
                const blocked = 'A prompt hook blocked a Codex turn';
                this.notice(reason ? `${blocked}: ${reason}` : `${blocked}.`);
            }
        }
        if (this.closed) return this.projection.notification(method, params, modelAtReceipt, receivedAt, tierAtReceipt);
        const suppressCapacityError = await this.handleCapacityNotification(method, params);
        if (method === 'thread/name/updated' && (typeof p.threadName === 'string' || p.threadName === null)) {
            const name = p.threadName ?? undefined; this.session.updateMetadata(metadata => ({ ...metadata, name }));
        }
        if (method === 'thread/archived' && p.threadId === this.threadId) { await this.host.end(this, false); return; }
        // Process these in notification order: queue removal can precede turn/started.
        // Older unknown input must not acquire a later turn's compaction status.
        if (method === 'turn/started') {
            const id = string(record(p.turn).id);
            if (this.deliveryTurn && this.deliveryTurn !== id) this.dequeuedInputs.clear();
            this.deliveryTurn = id;
            this.compactingTurn = undefined;
        }
        if (method === 'turn/completed' && record(p.turn).id === this.deliveryTurn) {
            this.dequeuedInputs.clear(); this.deliveryTurn = undefined; this.compactingTurn = undefined;
        }
        if (p.turnId === this.currentTurn && record(p.item).type === 'contextCompaction') {
            if (method === 'item/started') this.compactingTurn = string(p.turnId);
            if (method === 'item/completed') { this.compactingTurn = undefined; this.dequeuedInputs.clear(); }
        }
        if (method === 'thread/queue/changed') {
            for (const id of await this.queue.reconcile(false)) this.dequeuedInputs.add(id);
        }
        if (!suppressCapacityError) await this.projection.notification(method, params, modelAtReceipt, receivedAt, tierAtReceipt);
        if (completedTurnId) {
            this.pendingTurnCompletions.delete(completedTurnId);
            if (!this.currentTurn && this.pendingTurnCompletions.size === 0 && this.latestTurn?.id === completedTurnId) {
                this.session.sendSessionEvent({ type: 'ready' });
            }
        }
        this.publishCompaction(); this.alive();
    }
    private cancelCapacityRecovery(): void {
        clearTimeout(this.capacityTimer);
        this.capacityTimer = undefined;
        this.capacityFailure = undefined;
        this.capacityAttempts = 0;
        this.capacityContinuation = false;
    }

    private capacityNotice(message: string, turnId: string): void {
        this.finishedCapacityTurns.add(turnId);
        const id = `codex:${this.threadId}:capacity-final:${turnId}`;
        this.session.sendAgentMessage({ type: 'message', message: `Codex error: ${message}`, id, turn_id: turnId }, id);
    }

    private async handleCapacityNotification(method: string, params: unknown): Promise<boolean> {
        const p = record(params);
        const turn = record(p.turn);
        const turnId = string(p.turnId) ?? string(turn.id) ?? this.deliveryTurn;
        if (method === 'thread/status/changed' && record(p.status).type === 'systemError') {
            if (this.capacityFailure || this.capacityNativeRetry || (this.latestTurn?.status === 'failed' && this.finishedCapacityTurns.has(this.latestTurn.id))) return true;
            // A more specific error usually follows. Keep the generic error if it does not.
            if (this.pendingSystemError) clearTimeout(this.pendingSystemError.timer);
            const timer = setTimeout(() => {
                const pending = this.pendingSystemError;
                this.pendingSystemError = undefined;
                if (pending && !this.closed) void this.projection.notification('thread/status/changed', pending.params);
            }, 1500);
            this.pendingSystemError = { params, timer };
            return true;
        }
        const error = method === 'error' ? record(p.error) : method === 'turn/completed' ? record(turn.error) : {};
        const message = string(error.message) ?? (method === 'error' ? string(p.message) : undefined);
        const capacity = message?.toLowerCase().includes('selected model is at capacity');
        if (capacity && turnId) {
            if (this.finishedCapacityTurns.has(turnId)) return true;
            if (this.pendingSystemError) clearTimeout(this.pendingSystemError.timer);
            this.pendingSystemError = undefined;
            if (method === 'error' && p.willRetry === true) { this.capacityNativeRetry = true; return true; }
            this.capacityNativeRetry = false;
            if (this.currentTurn && this.currentTurn !== turnId) return true;
            const completed = (method === 'turn/completed' && turn.status === 'failed')
                || (this.latestTurn?.id === turnId && this.latestTurn.status === 'failed');
            this.capacityFailure = { turnId, message: message!, completed: completed || (this.capacityFailure?.turnId === turnId && this.capacityFailure.completed) };
            if (this.capacityFailure.completed) this.scheduleCapacityRetry();
            else {
                // An error notification alone does not prove the turn has ended.
                clearTimeout(this.capacityTimer);
                this.capacityTimer = setTimeout(() => {
                    if (this.capacityFailure?.turnId === turnId && !this.capacityFailure.completed) {
                        this.capacityNotice(message!, turnId); this.cancelCapacityRecovery();
                    }
                }, 10000);
            }
            return true;
        }
        if (message) this.capacityNativeRetry = false;
        if (method === 'turn/completed') this.capacityNativeRetry = false;
        if (message && this.pendingSystemError) {
            clearTimeout(this.pendingSystemError.timer);
            this.pendingSystemError = undefined;
        }
        if (method === 'turn/completed' && turnId && this.capacityFailure?.turnId === turnId) {
            if (turn.status === 'failed' && !message) {
                this.capacityFailure.completed = true; this.scheduleCapacityRetry(); return true;
            }
            // A distinct terminal reason, cancellation or success takes precedence.
            this.cancelCapacityRecovery();
        }
        if (method === 'turn/completed' && turn.status !== 'failed' && !this.capacityFailure) this.capacityAttempts = 0;
        if (method === 'turn/started') {
            if (this.capacityContinuation) { this.capacityContinuation = false; this.capacityFailure = undefined; }
            else if (this.capacityFailure) this.cancelCapacityRecovery();
        }
        return false;
    }

    private scheduleCapacityRetry(): void {
        const failure = this.capacityFailure;
        if (!failure) return;
        clearTimeout(this.capacityTimer);
        if (this.capacityAttempts >= 3) {
            this.capacityNotice(failure.message, failure.turnId); this.cancelCapacityRecovery(); return;
        }
        this.capacityTimer = setTimeout(() => {
            this.capacityTimer = undefined;
            this.capacityWork = this.continueAfterCapacity(failure);
        }, 2000 * 2 ** this.capacityAttempts);
    }

    private async continueAfterCapacity(failure: { turnId: string; message: string; completed: boolean }): Promise<void> {
        if (this.capacityFailure !== failure || this.closed || this.stopping) return;
        if (this.reconnecting) { this.capacityNotice(failure.message, failure.turnId); this.cancelCapacityRecovery(); return; }
        try {
            // Native queue owns ordering; never insert a continuation ahead of user input.
            const queued = await this.queue.list();
            if (this.capacityFailure !== failure || this.currentTurn || queued.length) {
                if (this.capacityFailure === failure) { this.capacityNotice(failure.message, failure.turnId); this.cancelCapacityRecovery(); }
                return;
            }
            this.capacityAttempts++;
            this.finishedCapacityTurns.add(failure.turnId);
            this.capacityContinuation = true;
            const id = `capacity-continuation:${randomUUID()}`;
            await this.queue.enqueue(id, buildUserInputFromMessage('Continue the interrupted task from the current conversation and state. Check what has already been done before taking further actions.'));
            if (this.capacityFailure !== failure || this.closed || this.stopping) {
                await this.queue.cancel(id); return;
            }
            const entry = (await this.queue.list()).find(item => item.clientUserMessageId === id);
            if (entry && !this.currentTurn) {
                await this.client.request('thread/queue/start', { threadId: this.threadId, queuedSubmissionId: entry.id });
            } else if (entry && this.currentTurn) {
                await this.queue.cancel(id);
                if (this.capacityFailure === failure) {
                    this.capacityNotice(failure.message, failure.turnId); this.cancelCapacityRecovery();
                }
                return;
            } else if (this.queue.state(id) !== 'consumed') {
                throw new Error('continuation is absent from the queue and its delivery is unknown');
            }
            if (this.capacityFailure === failure) this.capacityFailure = undefined;
        } catch (error) {
            // A lost acknowledgement may mean the continuation was accepted. Never replay it blindly.
            this.capacityNotice(`${failure.message} (automatic continuation was not confirmed: ${error instanceof Error ? error.message : String(error)})`, failure.turnId);
            this.cancelCapacityRecovery();
        }
    }

    private lazyHistory(): boolean {
        if (!this.threadId) return false;
        const configured = (process.env.HAPI_CODEX_LAZY_HISTORY_IDS ?? '').trim();
        return configured === '*' || configured.split(',').some(id => id.trim() === this.threadId);
    }
    async readThread(threadId = this.threadId, fullHistory = false): Promise<Record<string, unknown>> {
        let thread = record(record(await this.client.request('thread/read', { threadId, includeTurns: false })).thread);
        if (thread.historyMode === 'paginated') {
            // 显式选择快速恢复时只回放最近一轮，原生上下文仍由 Codex 自己恢复。
            if (this.lazyHistory() && !fullHistory && threadId === this.threadId) {
                const page = record(await this.client.request('thread/turns/list', {
                    threadId, sortDirection: 'desc', itemsView: 'full', limit: 1
                }));
                if (!Array.isArray(page.data)) throw new Error('Invalid Codex history');
                thread.turns = [...page.data].reverse();
                return thread;
            }
            const turns: Record<string, unknown>[] = []; let cursor: string | undefined;
            do {
                const page = record(await this.client.request('thread/turns/list', { threadId, cursor, sortDirection: 'asc', itemsView: 'notLoaded' }));
                if (!Array.isArray(page.data)) throw new Error('Invalid Codex history');
                turns.push(...page.data.map(value => ({ ...record(value), items: [] }))); cursor = string(page.nextCursor);
            } while (cursor);
            // Newly created threads have no rollout items yet. Codex cannot
            // resolve an items cursor for them until the first turn exists.
            if (!turns.length) return { ...thread, turns };
            const byId = new Map(turns.map(turn => [turn.id, turn]));
            // A single turn can contain hundreds of generated images. Page
            // individual items rather than hydrating that turn in one frame.
            cursor = undefined;
            do {
                const page = record(await this.client.request('thread/items/list', { threadId, cursor, sortDirection: 'asc', limit: 1 }));
                if (!Array.isArray(page.data)) throw new Error('Invalid Codex history items');
                for (const value of page.data) {
                    const entry = record(value);
                    const turn = byId.get(entry.turnId);
                    if (turn) (turn.items as unknown[]).push(entry.item);
                }
                cursor = string(page.nextCursor);
            } while (cursor);
            thread.turns = turns;
        } else thread = record(record(await this.client.request('thread/read', { threadId, includeTurns: true })).thread);
        return thread;
    }
    refresh(publishHistory = true): Promise<void> {
        return this.refreshing ??= this.refreshNow(publishHistory).finally(() => { this.refreshing = undefined; });
    }
    private acceptLatestTurn(last: Record<string, unknown> | undefined, revision: number): void {
        if (revision !== this.turnRevision) return;
        // Only the newest turn can represent current work; an older interrupted
        // turn may still be marked inProgress in persisted native history.
        this.currentTurn = last?.status === 'inProgress' ? string(last.id) : undefined;
        this.interrupted = last?.status === 'interrupted';
        const id = string(last?.id);
        this.latestTurn = id && last ? { id, status: string(last.status) ?? 'unknown', planId: planProposalForTurn(this.threadId, last) } : undefined;
    }
    private async refreshNow(publishHistory: boolean): Promise<void> {
        if (!this.threadId || this.closed || !this.client.isInitialized()) return;
        const revision = this.turnRevision;
        const thread = await this.readThread();
        const turns = Array.isArray(thread.turns) ? thread.turns.map(record) : [];
        this.acceptLatestTurn(turns.at(-1), revision);
        await this.projection.history(thread, publishHistory); await this.queue.reconcile(); this.alive();
    }
    private async discoverChildren(): Promise<void> {
        let cursor: string | undefined;
        do {
            const page = record(await this.client.request('thread/list', { ancestorThreadId: this.threadId, cursor,
                sourceKinds: ['subAgent', 'subAgentReview', 'subAgentCompact', 'subAgentThreadSpawn', 'subAgentOther'] }));
            for (const value of Array.isArray(page.data) ? page.data : []) {
                const thread = record(value); const id = string(thread.id);
                if (id && id !== this.threadId) this.ancestry.set(id, string(thread.parentThreadId) ?? null);
                if (id && id !== this.threadId && await this.ownsThread(id) && !this.children.has(id)) {
                    this.children.set(id, new SharedCodexProjection(this.session, id, async () => {}, this.threadId));
                }
            }
            cursor = string(page.nextCursor);
        } while (cursor);
    }
    private async refreshChildren(subscribe: boolean, publishHistory = true): Promise<void> {
        const replayHistory = publishHistory && !this.lazyHistory();
        await this.discoverChildren();
        const loaded = new Set<string>(); let cursor: string | undefined;
        if (subscribe && this.children.size) do {
            const page = record(await this.client.request('thread/loaded/list', { cursor }));
            for (const id of Array.isArray(page.data) ? page.data : []) if (typeof id === 'string') loaded.add(id);
            cursor = string(page.nextCursor);
        } while (cursor);
        for (const [id, projection] of this.children) {
            // Replaying a completed/unloaded child must not start its engine.
            try {
                if (subscribe && loaded.has(id)) await this.client.request('thread/resume', { threadId: id, excludeTurns: true });
                if (replayHistory) {
                    projection.reset(); await projection.history(await this.readThread(id));
                }
            } catch (error) { logger.debug('[Codex shared] child history unavailable', { id, error }); }
        }
    }
    nativeQueueDeleted(nativeId: string): Promise<void> { return this.queue.deleted(nativeId); }
    replaySettings(): Array<{ method: string; params: unknown }> {
        return this.settingsNotification ? [{ method: 'thread/settings/updated', params: {
            threadId: this.threadId, threadSettings: this.settingsNotification
        } }] : [];
    }
    private async reconnect(): Promise<void> {
        if (this.closed || this.stopping || this.reconnecting || !this.threadId) return;
        this.reconnecting = true;
        this.notifications = this.notifications.then(() => this.projection.invalidateGeneration());
        this.dequeuedInputs.clear(); this.deliveryTurn = undefined; this.compactingTurn = undefined;
        this.publishSteering(); this.publishPlan(); this.permissions.close();
        try {
            while (!this.closed && !this.stopping) {
                try {
                    await initializeSharedClient(this.client);
                    if (this.stopping) return;
                    this.permissions = new SharedCodexPermissions(
                        this.session,
                        this.client,
                        `${this.host.generation}:${randomUUID()}`,
                        this.getPermissionMode,
                        this.beginUserWait
                    );
                    this.client.setServerRequestHandler(request => { void this.receiveRequest(request); });
                    const settingsRevision = this.settingsRevision;
                    const response = record(await this.client.request('thread/resume', { threadId: this.threadId, excludeTurns: true }));
                    const observedSettings = this.settingsRevision !== settingsRevision;
                    this.acceptSettings(response);
                    if (!observedSettings) this.acceptSettings(this.host.settingsFor(this.threadId) ?? {});
                    this.projection.reset(); await this.refresh(); this.queue.replay(); await this.refreshChildren(true);
                    return;
                } catch (error) {
                    this.permissions.close();
                    logger.debug('[Codex shared] reconnect', error); await new Promise(resolve => setTimeout(resolve, 1_000));
                }
            }
        } finally { this.reconnecting = false; this.publishSteering(); this.publishPlan(); }
    }
    async applySettings(raw: unknown): Promise<{ applied: RuntimeSettings }> {
        const config = SettingsSchema.parse(raw);
        if (Object.keys(config).length === 0) return { applied: this.settings };
        if (typeof config.modelReasoningEffort === 'string') config.modelReasoningEffort = parseReasoningEffortValue(config.modelReasoningEffort);
        if (config.modelReasoningEffort === null) {
            // Native public null means "leave effort alone", not reset. Resolve
            // the selected model's real default instead of publishing a false reset.
            let cursor: string | undefined;
            do {
                const page = await this.client.listModels({ cursor, includeHidden: true });
                const model = page.data?.find(model => (model.model ?? model.id) === (config.model ?? this.settingsNative.model));
                if (model?.defaultReasoningEffort) { config.modelReasoningEffort = model.defaultReasoningEffort; break; }
                cursor = page.nextCursor ?? undefined;
            } while (cursor);
            if (config.modelReasoningEffort === null) throw new Error('Codex did not report a default reasoning effort; choose an explicit effort');
        }
        const revision = this.settingsRevision;
        const permission = config.permissionMode && resolveCodexPermissionModeConfig(config.permissionMode);
        const params = { threadId: this.threadId,
            ...(config.model ? { model: config.model } : {}),
            ...(config.personality ? { personality: config.personality } : {}),
            ...(config.modelReasoningEffort !== undefined ? { effort: config.modelReasoningEffort } : {}),
            ...(config.serviceTier !== undefined ? { serviceTier: toAppServerServiceTier(config.serviceTier ?? 'standard') } : {}),
            ...(permission ? { approvalPolicy: permission.approvalPolicy, sandboxPolicy: permission.sandboxPolicy,
                approvalsReviewer: config.permissionMode === 'autoReview' ? 'auto_review' : 'user' } : {}),
            ...(config.collaborationMode ? { collaborationMode: { mode: config.collaborationMode, settings: {
                model: config.model ?? this.settings.model, reasoning_effort: config.modelReasoningEffort ?? this.settings.modelReasoningEffort,
                developer_instructions: null
            } } } : {})
        };
        // Codex 0.157 no longer emits thread/settings/updated for a no-op
        // update. When the native state already holds the requested settings
        // (e.g. re-applying the resumed mode after a cold resume), skip the
        // round trip entirely instead of stalling on a notification that will
        // never fire.
        if (settingsMatch(this.settingsNative, params)) return { applied: this.settings };
        let changed!: () => void;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const accepted = new Promise<void>((resolve, reject) => {
            changed = () => { if (this.settingsRevision > revision && settingsMatch(this.settingsNative, params)) resolve(); };
            this.settingsListeners.add(changed);
            timer = setTimeout(() => {
                // Lost confirmation: a state that already matches the request
                // (suppressed no-op echo) still satisfies it without a bump.
                if (settingsMatch(this.settingsNative, params)) resolve();
                else reject(new Error('Native settings update is not confirmed; reconnect before retrying'));
            }, 15_000);
        });
        void accepted.catch(() => {});
        try {
            await this.client.request('thread/settings/update', params);
            // The RPC only acknowledges queueing the settings operation. The
            // native notification, not our submitted candidate, establishes state.
            await accepted; this.alive(); return { applied: this.settings };
        } finally { clearTimeout(timer); this.settingsListeners.delete(changed); }
    }
    async initialSettings(options: SharedLaunchOptions): Promise<void> {
        const mode = options.collaborationMode;
        const nativeMode = record(this.settingsNative.collaborationMode).mode;
        // Codex may acknowledge a no-op without broadcasting a settings update.
        if (mode && mode !== nativeMode) await this.applySettings({ collaborationMode: mode });
    }
    private async implementPlan(planId: string): Promise<ImplementCodexPlanResult> {
        const unavailable = (): ImplementCodexPlanResult => ({ ok: false, code: 'unavailable', error: 'Codex is disconnected or stopping. Reconnect before implementing the plan.' });
        const stale = (): ImplementCodexPlanResult => ({ ok: false, code: 'stale_plan', error: 'This plan is no longer actionable. Refresh the conversation.' });
        const localId = planImplementationMessageId(planId);
        if (this.closed || this.stopping || this.reconnecting || !this.client.isInitialized()) return unavailable();
        try {
            // A reconnect snapshot may have started before this action arrived.
            await this.refreshing;
            await this.refresh();
            const prior = this.queue.state(localId);
            if (prior === 'queued' || prior === 'consumed') return { ok: true };
            if (prior) return { ok: false, code: 'indeterminate', error: 'This implementation was already submitted. Check the queue and conversation before sending again.' };
            const before = await this.queue.list();
            if (this.availablePlanId() !== planId || before.length) return stale();
            const revision = this.turnRevision;
            this.submittingPlan = true; this.publishPlan();
            await this.applySettings({ collaborationMode: 'default' });
            const queued = await this.queue.list();
            if (this.closed || this.stopping || this.reconnecting || !this.client.isInitialized()) return unavailable();
            if (this.turnRevision !== revision || this.currentTurn || this.latestTurn?.planId !== planId
                || this.settings.collaborationMode !== 'default' || queued.length) return stale();
            await this.queue.enqueue(localId, buildUserInputFromMessage('Implement the plan.'));
            return { ok: true };
        } catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            return { ok: false, code: isIndeterminateError(error) || this.queue.state(localId) === 'unknown' ? 'indeterminate' : 'failed',
                error: `Plan implementation was not confirmed: ${detail}. Check the mode, queue and conversation before retrying.` };
        } finally { this.submittingPlan = false; this.publishPlan(); }
    }
    private async listModels(includeHidden: boolean) {
        const models = [];
        let cursor: string | undefined;
        do {
            const response = await this.client.listModels({ includeHidden, cursor });
            models.push(...(response.data ?? []).map(normalizeCodexModel).filter(model => model !== null));
            cursor = response.nextCursor ?? undefined;
        } while (cursor);
        return models;
    }

    private async refreshNativeSkills(cwd: string): Promise<void> {
        const requestId = ++this.skillRequestId;
        const { data } = await this.client.listSkills({ cwds: [cwd], forceReload: true });
        const inventory = data?.find(entry => entry.cwd === cwd);
        if (!inventory || (!inventory.skills.length && inventory.errors?.length)) return;
        // A dispatched request can finish after the deadline. Keep only the newest success.
        if (requestId > (this.nativeSkillsByCwd.get(cwd)?.requestId ?? 0)) {
            this.nativeSkillsByCwd.set(cwd, { requestId, skills: inventory.skills });
        }
    }

    private async listSessionSkills(): Promise<ListSkillsResponse> {
        // Bound startup and discovery together, below the Hub's 8s cold-fetch deadline.
        let timer: ReturnType<typeof setTimeout> | undefined;
        const deadline = new Promise<void>(resolve => { timer = setTimeout(resolve, 5_000); });
        const scan = (directory: string) => listSkills(directory, { flavor: 'codex' }).catch(error => {
            logger.debug('[Codex shared] local skill scan unavailable', error);
        });
        // Start the local fallback immediately, but discard it if activation selects another directory.
        const initialCwd = string(this.settingsNative.cwd) ?? this.bootstrap.workingDirectory;
        const initialScan = scan(initialCwd);
        const ready = await Promise.race([this.bound.then(() => true), deadline]);
        const cwd = string(this.settingsNative.cwd) ?? this.bootstrap.workingDirectory;
        const localScan = cwd === initialCwd ? initialScan : scan(cwd);
        const refresh = ready && !this.stopping ? this.refreshNativeSkills(cwd).catch(error => {
            logger.debug('[Codex shared] skills/list unavailable', error);
        }) : undefined;
        const [local] = await Promise.all([
            Promise.race([localScan, deadline]),
            Promise.race([refresh, deadline])
        ]).finally(() => clearTimeout(timer));
        const native = this.nativeSkillsByCwd.get(cwd)?.skills;
        if (!local && !native) return { success: false, error: 'Failed to list Codex skills' };
        // Keep HAPI-only skills, but let Codex decide which native names are enabled.
        const skills = new Map((local ?? []).map(skill => [skill.name, skill]));
        for (const skill of native ?? []) skills.delete(skill.name);
        for (const { name, description, enabled } of native ?? []) {
            if (enabled && !skills.has(name)) skills.set(name, { name, description });
        }
        return { success: true, skills: [...skills.values()].sort((a, b) => a.name.localeCompare(b.name)) };
    }

    private registerControls(): void {
        const rpc = { registerHandler: (method: string, handler: (raw: unknown) => Promise<unknown>) => {
            this.session.rpcHandlerManager.registerHandler(method, async (raw: unknown) => {
                if (this.stopping) throw new Error('Codex execution is stopping; resume when inactive');
                const pending = handler(raw); this.controls.add(pending);
                try { return await pending; } finally { this.controls.delete(pending); }
            });
        } };
        rpc.registerHandler(RPC_METHODS.ListCodexModels, async raw => ({
            success: true, models: await this.listModels(record(raw).includeHidden === true)
        }));
        rpc.registerHandler(RPC_METHODS.Switch, async () => { throw new Error('control_mode_not_applicable'); });
        rpc.registerHandler(RPC_METHODS.HandoffLocal, async () => { throw new Error('control_mode_not_applicable'); });
        rpc.registerHandler(RPC_METHODS.Abort, async () => {
            const turnId = this.currentTurn;
            if (turnId) await this.client.request('turn/interrupt', { threadId: this.threadId, turnId });
        });
        rpc.registerHandler(RPC_METHODS.KillSession, async () => { await this.host.end(this); return { success: true }; });
        // #1911 C2 / AC6: Codex owns KillSession here and never calls
        // registerKillSessionHandler — still must EXIT on hub-archived metadata
        // (KillSession unreachable / map-miss). Latch covers bootstrap write
        // before bind/activate registers controls; B2 refuses tree-kill of the
        // shared wrapper so this subscribe is load-bearing.
        const exitFromHubArchive = () => {
            void this.host.end(this).catch(error => logger.debug('[CODEX] hub-archived end failed:', error));
        };
        if (this.session.hubArchived) {
            exitFromHubArchive();
        }
        this.session.on('hub-archived', exitFromHubArchive);
        rpc.registerHandler(RPC_METHODS.SetSessionConfig, raw => this.applySettings(raw));
        rpc.registerHandler(RPC_METHODS.ImplementCodexPlan, raw => {
            const { planId } = ImplementCodexPlanRequestSchema.parse(raw);
            const work = this.work.catch(() => {}).then(() => this.implementPlan(planId));
            this.work = work;
            return work;
        });
        rpc.registerHandler(RPC_METHODS.AnswerCodexAsyncQuestion, raw => {
            const request = AnswerCodexAsyncQuestionRequestSchema.parse(raw);
            const work = this.work.catch(() => {}).then(() => this.answerAsyncQuestion(request)).then(() => ({ ok: true }));
            this.work = work;
            return work;
        });
        rpc.registerHandler(RPC_METHODS.DismissCodexAsyncQuestion, async raw => {
            const request = DismissCodexAsyncQuestionRequestSchema.parse(raw);
            // Pure UI bookkeeping: no native delivery, so it also works while
            // Codex itself is unavailable. Metadata makes it survive relaunches.
            this.session.updateMetadata(metadata => ({
                ...metadata,
                codexDismissedAsyncQuestions: { ...metadata.codexDismissedAsyncQuestions, [request.questionId]: Date.now() }
            }));
            this.projection.dismissAsyncQuestion(request.questionId);
            return { ok: true };
        });
        rpc.registerHandler(RPC_METHODS.StartCodexQueuedMessage, async raw => {
            const { localId } = z.object({ localId: z.string().min(1) }).parse(raw);
            if (this.queue.state(localId) === 'consumed') return { ok: true };
            if (!this.interrupted || this.currentTurn || this.reconnecting) throw new Error('Codex queue is no longer paused');
            await this.queue.startHead(localId);
            return { ok: true };
        });
        rpc.registerHandler(RPC_METHODS.SteerQueuedMessage, async raw => {
            const { localId } = z.object({ localId: z.string().min(1) }).parse(raw);
            const expectedTurnId = this.currentTurn;
            if (!expectedTurnId) return { steered: false, error: 'No active turn' };
            return this.queue.steer(localId, expectedTurnId);
        });
        rpc.registerHandler(RPC_METHODS.ClearConversation, async () => {
            const child = await this.newConversation(); return { sessionId: child.session.sessionId };
        });
        rpc.registerHandler(RPC_METHODS.ForkConversation, async raw => {
            const { messageLocalId, latestCompleted, lastTurnId } = z.object({ messageLocalId: z.string().optional(), latestCompleted: z.boolean().optional(),
                lastTurnId: z.string().optional() })
                .refine(value => !(value.messageLocalId && value.latestCompleted))
                .refine(value => !(value.messageLocalId && value.lastTurnId)).parse(raw);
            if (latestCompleted || lastTurnId) {
                const thread = await this.readThread(this.threadId, true);
                const turns = (Array.isArray(thread.turns) ? thread.turns : []).map(record);
                // An explicit inclusive native cutoff remains fixed even if the source advances.
                // Shared children hydrate directly from native fork history, never a moving Hub tail.
                const cutoff = lastTurnId ? this.verifyPinnedTurn(turns, lastTurnId) : latestCompletedForkCutoff(turns);
                const child = await this.host.create('thread/fork', { ...this.freshParams(), threadId: this.threadId,
                    lastTurnId: cutoff }, this);
                try {
                    const expected = turns.slice(0, turns.findIndex(turn => turn.id === cutoff) + 1).map(turn => string(turn.id));
                    const inherited = await child.readThread(child.threadId, true);
                    const actual = (Array.isArray(inherited.turns) ? inherited.turns : []).map(value => string(record(value).id));
                    if (actual.length !== expected.length || actual.some((id, index) => id !== expected[index])) {
                        throw new Error('Native fork history does not match the completed-turn cutoff');
                    }
                    await child.initialSettings({ collaborationMode: this.settings.collaborationMode });
                    return { nativeSessionId: child.threadId, sessionId: child.session.sessionId, completedTurnId: cutoff };
                } catch (error) {
                    await this.host.end(child).catch(cleanup => logger.debug('[Codex shared] invalid fork cleanup failed', cleanup));
                    throw error;
                }
            }
            if (this.currentTurn && !messageLocalId) throw new Error('Session is busy');
            const beforeTurnId = messageLocalId ? this.projection.turnFor(messageLocalId) : undefined;
            if (messageLocalId && !beforeTurnId) throw new Error('No native history point for this message');
            if (messageLocalId) {
                const thread = await this.assertBoundary(messageLocalId, beforeTurnId!);
                const turns = (Array.isArray(thread.turns) ? thread.turns : []).map(record);
                const index = turns.findIndex(turn => turn.id === beforeTurnId);
                if (index < 0 || turns.slice(0, index + 1).some(turn =>
                    !['completed', 'interrupted', 'failed'].includes(string(turn.status) ?? ''))) {
                    throw new Error('Historical fork requires a completed turn and history prefix');
                }
            }
            const child = await this.host.create('thread/fork', { ...this.freshParams(), threadId: this.threadId,
                ...(beforeTurnId ? { beforeTurnId } : {}) }, this);
            await child.initialSettings({ collaborationMode: this.settings.collaborationMode });
            return { nativeSessionId: child.threadId, sessionId: child.session.sessionId };
        });
        rpc.registerHandler(RPC_METHODS.RewindConversation, async () => {
            throw new Error('In-place rewind is not supported for concurrent Codex clients; fork at the message instead');
        });
        rpc.registerHandler(RPC_METHODS.PreviewForkBoundary, async raw => {
            const { mode, messageLocalId } = z.object({ mode: z.enum(['current', 'message', 'latestCompleted']),
                messageLocalId: z.string().optional() })
                .refine(value => (value.mode === 'message') === Boolean(value.messageLocalId)).parse(raw);
            if (mode === 'latestCompleted' || (mode === 'current' && this.currentTurn)) {
                const thread = await this.readThread(this.threadId, true);
                const turns = (Array.isArray(thread.turns) ? thread.turns : []).map(record);
                // A plain current fork cannot run mid-turn: the honest answer is
                // the last completed turn, which is also what a pinned fork uses.
                const cutoff = latestCompletedForkCutoff(turns);
                const index = turns.findIndex(turn => turn.id === cutoff);
                return { nativeTurnId: cutoff, ...this.firstExcludedUserLocalId(turns, index + 1) };
            }
            if (mode === 'current') {
                const thread = await this.readThread(this.threadId, true);
                const turns = (Array.isArray(thread.turns) ? thread.turns : []).map(record);
                if (!turns.length) return {};
                // Confirm pins this turn and re-verifies its prefix, so offer
                // the pin only when the confirm would accept it; a non-terminal
                // prefix would otherwise preview a 200 that confirm always
                // rejects. Without a valid pin both sides fall back to the
                // unpinned whole-history cut the preview already showed.
                const pinned = string(turns.at(-1)?.id);
                if (!pinned) return {};
                try {
                    this.verifyPinnedTurn(turns, pinned);
                } catch {
                    return {};
                }
                return { nativeTurnId: pinned };
            }
            const beforeTurnId = this.projection.turnFor(messageLocalId!);
            if (!beforeTurnId) throw new Error('No native history point for this message');
            // Mirror ForkConversation's admission rule on the assertBoundary
            // snapshot: a historical cut may not run through an unfinished
            // turn, so the preview refuses exactly what the confirm would.
            const boundaryThread = await this.assertBoundary(messageLocalId!, beforeTurnId);
            const boundaryTurns = (Array.isArray(boundaryThread.turns) ? boundaryThread.turns : []).map(record);
            const index = boundaryTurns.findIndex(turn => turn.id === beforeTurnId);
            if (index < 0) throw new Error('No native history point for this message');
            if (boundaryTurns.slice(0, index + 1).some(turn =>
                !['completed', 'interrupted', 'failed'].includes(string(turn.status) ?? ''))) {
                throw new Error('Historical fork requires a completed turn and history prefix');
            }
            const previous = index > 0 ? string(boundaryTurns[index - 1]?.id) : undefined;
            return { ...(previous ? { nativeTurnId: previous } : {}), cutBeforeLocalId: messageLocalId };
        });
    }
    /** Re-validate a preview-pinned turn before forking through it. */
    private verifyPinnedTurn(turns: Record<string, unknown>[], pinnedTurnId: string): string {
        const index = turns.findIndex(turn => turn.id === pinnedTurnId);
        if (index < 0) throw new Error('The pinned fork turn is no longer part of the native history');
        if (turns.slice(0, index + 1).some(turn => !['completed', 'interrupted', 'failed'].includes(string(turn.status) ?? ''))) {
            throw new Error('The pinned fork turn no longer has a completed native history prefix');
        }
        return pinnedTurnId;
    }
    /** First hub localId at/after `startIndex`, the excluded side of the cut. */
    private firstExcludedUserLocalId(turns: Record<string, unknown>[], startIndex: number): { cutBeforeLocalId?: string } {
        for (const turn of turns.slice(Math.max(startIndex, 0))) {
            const items = Array.isArray(turn.items) ? turn.items.map(record) : [];
            const first = items.find(item => item.type === 'userMessage');
            // Empty-text user messages never reach the hub transcript
            // (projection.ts), so naming one as the cut would make the hub
            // resolve a boundary row that does not exist.
            if (!first || !inputText(first.content).trim()) continue;
            const id = string(first.clientId ?? first.clientUserMessageId) ?? (first.id ? `codex:${this.threadId}:user:${string(first.id)}` : undefined);
            if (id) return { cutBeforeLocalId: id };
            return {};
        }
        return {};
    }
    private async answerAsyncQuestion(request: AnswerCodexAsyncQuestionRequest): Promise<void> {
        if (this.closed || this.stopping || this.reconnecting || !this.client.isInitialized()) throw new Error('Codex is unavailable');
        await this.notifications;
        await this.refreshing;
        const thread = await this.readThread();
        const turns = Array.isArray(thread.turns) ? thread.turns.map(record) : [];
        const items = turns.flatMap(turn => Array.isArray(turn.items) ? turn.items : []);
        const question = items.map(item => asyncQuestionForItem(this.threadId, item)).find(value => value?.id === request.questionId);
        if (!question) throw new Error('Async question not found in this Codex thread');
        const id = asyncQuestionAnswerId(question.id);
        const prior = items.map(record).find(item => item.type === 'userMessage' && (item.clientId ?? item.clientUserMessageId) === id);
        const saved = parseAsyncQuestionAnswer(inputText(prior?.content ?? this.queue.input(id)));
        const state = this.queue.state(id);
        if (prior || state === 'queued' || state === 'consumed') {
            if (saved) this.projection.answerAsyncQuestion(question.id, saved.answers);
            return;
        }
        if (state === 'unknown') throw new Error('Previous answer delivery is uncertain. Check the queue before retrying.');
        if (Object.keys(request.answers).length !== question.questions.length || question.questions.some(q => !request.answers[q.id]?.answers.some(value => value.trim()))) {
            throw new Error('Answer every question');
        }
        const input = buildUserInputFromMessage(asyncQuestionAnswerText(request, question.questions));
        const last = turns.at(-1);
        const turnId = last?.status === 'inProgress' ? string(last.id) : undefined;
        if (turnId) {
            const result = await this.queue.steer(id, turnId, input);
            if (!result.steered) throw new Error(result.error ?? 'Answer delivery is uncertain. Check the queue before retrying.');
        } else await this.queue.enqueue(id, input, last?.status === 'interrupted');
        this.projection.answerAsyncQuestion(question.id, request.answers);
    }
    private async assertBoundary(localId: string, turnId: string): Promise<Record<string, unknown>> {
        const thread = await this.readThread(this.threadId, true);
        const turn = (Array.isArray(thread.turns) ? thread.turns.map(record) : []).find(turn => turn.id === turnId);
        const first = (Array.isArray(turn?.items) ? turn.items.map(record) : []).find(item => item.type === 'userMessage');
        const firstId = string(first?.clientId ?? first?.clientUserMessageId) ?? (first?.id ? `codex:${this.threadId}:user:${first.id}` : undefined);
        if (firstId !== localId) throw new Error('Cannot cut inside a steered native turn. Select its first message.');
        return thread;
    }
    freshParams(): Record<string, unknown> {
        const sandbox = inheritedSandbox(this.settingsNative);
        return { ...sandbox, cwd: this.settingsNative.cwd ?? this.bootstrap.workingDirectory, model: this.settingsNative.model, modelProvider: this.settingsNative.modelProvider,
            approvalPolicy: this.settingsNative.approvalPolicy, serviceTier: this.settingsNative.serviceTier,
            approvalsReviewer: this.settingsNative.approvalsReviewer, personality: this.settingsNative.personality,
            developerInstructions: getCodexSystemPrompt(),
            config: { ...record(sandbox.config), model_reasoning_effort: this.settings.modelReasoningEffort ?? undefined } };
    }
    private notice(message: string): void { this.session.sendSessionEvent({ type: 'message', message }); }
    captureNativeRecap(): NativeRecapTarget | undefined {
        if (this.closed || this.stopping) return undefined;
        const revision = this.turnRevision;
        return { publish: (text, id) => {
            if (!this.closed && !this.stopping && !this.currentTurn && this.turnRevision === revision) {
                this.session.sendSessionEvent({ type: 'recap', text, flavor: 'codex' }, id);
            }
        } };
    }
    private async newConversation(): Promise<SharedCodexRoot> {
        const child = await this.host.create('thread/start', this.freshParams());
        await child.initialSettings({ collaborationMode: this.settings.collaborationMode }); return child;
    }
    private async command(text: string): Promise<string | null> {
        const command = text.trim();
        if (command === '/clear' || command === '/new') {
            const child = await this.newConversation(); this.notice(`New conversation: /sessions/${child.session.sessionId}`); return null;
        }
        if (command === '/compact') {
            // Codex aborts the running task when compaction starts, so refuse
            // while it is busy, as its own terminal does. Reading the queue
            // first also catches a turn that is just starting. After an
            // interrupt Codex holds the queue, so waiting input is not work.
            const queued = await this.queue.list();
            if (this.currentTurn || (queued.length > 0 && !this.interrupted)) {
                this.notice('Codex is still working; /compact was not run. Send it again when the current turn and queued messages finish.');
                return null;
            }
            await this.client.request('thread/compact/start', { threadId: this.threadId });
            return null;
        }
        if (command === '/exit') { this.notice('/exit closes a native terminal, not this Web view. Use End session to archive this conversation.'); return null; }
        if (!command.startsWith('/')) return text;
        const slash = resolveCodexSlashCommand(text, { commands: await listSlashCommands('codex', this.bootstrap.workingDirectory),
            permissionMode: this.settings.permissionMode === 'yolo' || this.settings.permissionMode === 'read-only' || this.settings.permissionMode === 'autoReview' ? this.settings.permissionMode : 'default',
            collaborationMode: this.settings.collaborationMode ?? 'default', model: this.settings.model ?? undefined,
            modelReasoningEffort: parseReasoningEffortValue(this.settings.modelReasoningEffort), serviceTier: this.settings.serviceTier });
        if (slash.kind === 'passthrough') return text;
        if (slash.kind === 'goal') {
            const params = { threadId: this.threadId };
            const response = slash.action === 'show' ? await this.client.request('thread/goal/get', params)
                : slash.action === 'clear' ? await this.client.request('thread/goal/clear', params)
                : await this.client.request('thread/goal/set', { ...params, ...(slash.action === 'set' ? { objective: slash.objective } : { status: slash.action === 'pause' ? 'paused' : 'active' }) });
            this.notice(JSON.stringify(response)); return null;
        }
        if (slash.updates?.proactiveMultiAgent !== undefined) throw new Error('This Codex version uses Ultra reasoning effort instead of a multi-agent toggle');
        if (slash.updates?.model === null) throw new Error('Choose an explicit model in a shared thread');
        if (slash.updates?.serviceTier === 'ultrafast') {
            const models = await this.listModels(true);
            const model = models.find(entry => entry.id === this.settings.model);
            if (!model?.serviceTiers?.includes('ultrafast')) {
                this.notice('The active Codex model does not advertise Ultrafast.');
                return null;
            }
        }
        if (slash.updates) await this.applySettings(slash.updates);
        if (slash.message) this.notice(slash.message);
        return slash.kind === 'replace' ? slash.text : null;
    }
    stopAccepting(): void {
        this.stopping = true; this.ready();
        if (this.capacityFailure) this.capacityNotice(this.capacityFailure.message, this.capacityFailure.turnId);
        this.cancelCapacityRecovery();
        if (this.pendingSystemError) clearTimeout(this.pendingSystemError.timer);
        this.pendingSystemError = undefined;
        this.publishSteering();
        this.publishPlan();
        this.session.onReconnect(null); this.client.setTransportAbandonedHandler(null);
    }
    async suspend(): Promise<void> {
        this.stopAccepting();
        await this.work.catch(() => {}); await this.capacityWork.catch(() => {}); await Promise.allSettled([...this.controls]);
        await this.queue?.suspend();
        // Capture any dequeue/turn that won the race with native deletion.
        if (this.threadId && this.client.isInitialized()) await this.refresh();
    }
    close(archived: boolean): Promise<void> {
        return this.closing ??= (async () => {
            this.stopAccepting(); this.closed = true; clearInterval(this.heartbeat);
            this.permissions?.close();
            await this.capacityWork.catch(() => {}); await this.client.disconnect(); await this.notifications; await this.queue?.flush(); this.bridge?.server.stop();
            if (archived) this.session.updateMetadata(metadata => ({ ...metadata, lifecycleState: 'archived', lifecycleStateSince: Date.now() }));
            // Inactive is resumable; uploads referenced by pending input must survive.
            this.session.sendSessionDeath(undefined, { preserveUploads: !archived });
            await this.session.flush(); this.session.close();
        })();
    }
}

export function latestCompletedForkCutoff(turns: Record<string, unknown>[]): string {
    const ids = turns.map(turn => string(turn.id));
    if (ids.some(id => !id) || new Set(ids).size !== ids.length) throw new Error('Native turn history is ambiguous');
    let completed: string | undefined;
    for (const turn of turns) {
        if (turn.status === 'inProgress' || turn.status === 'in_progress') break;
        if (!['completed', 'interrupted', 'failed'].includes(string(turn.status) ?? '')) throw new Error('Native history prefix is not complete');
        if (turn.status === 'completed') completed = string(turn.id);
    }
    if (!completed) throw new Error('No completed turn is available to fork');
    return completed;
}

const HOOK_REASON_LIMIT = 1_000;
/** The block reason. Codex reports it as a feedback entry, after any warning or context entries. */
function hookRunReason(run: Record<string, unknown>): string | null {
    const entries = Array.isArray(run.entries) ? run.entries : [];
    const text = entries.filter(entry => record(entry).kind === 'feedback')
        .map(entry => string(record(entry).text)?.trim()).filter(Boolean).join('\n');
    if (!text) return null;
    return text.length > HOOK_REASON_LIMIT ? `${text.slice(0, HOOK_REASON_LIMIT)}…` : text;
}
