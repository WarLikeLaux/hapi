import type { ProjectIdentity, ProjectPreference } from '@hapi/protocol/apiTypes'
import { parseMessageImageReference } from '@hapi/protocol'
import type { CodexServiceTier } from '@hapi/protocol/schemas'
import { HubClock } from '@/lib/hubClock'
import type { ReviewDecision, ReviewReport, ProjectReview, ProjectReviewResult, AttachedJob, LaunchSessionRequest, LaunchSessionResult, SessionGroup, SessionGroupLifecycleResult, UpdateSessionGroup } from '@hapi/protocol'
import { isAuthRejectionStatus } from '@/lib/authConnection'
import type {
    AttachmentMetadata,
    AbortChunkedUploadResponse,
    AuthResponse,
    InitChunkedUploadRequest,
    InitChunkedUploadResponse,
    UploadChunkResponse,
    CodexLocalSessionsResponse,
    CodexDuplicateSessionsResponse,
    CodexMergeDuplicateSessionsResponse,
    CodexDesktopScriptResponse,
    CodexDesktopSyncRequest,
    CodexDesktopStatusResponse,
    CodexArchiveSessionResponse,
    DecryptedMessage,
    ForkBoundary,
    ForkPreviewResponse,
    CodexCollaborationMode,
    CopilotAgentMode,
    EditorOpenRequest,
    EditorOpenResponse,
    FileSearchResponse,
    MachinesResponse,
    MessageSearchResponse,
    MessageContextResponse,
    MessagesResponse,
    ClaudeImportSessionsResponse,
    ClaudeLocalSessionsResponse,
    CursorImportSessionsResponse,
    CursorLocalSessionsResponse,
    OpencodeImportSessionsResponse,
    OpencodeLocalSessionsResponse,
    PermissionMode,
    PiImportSessionsResponse,
    PiLocalSessionsResponse,
    PushSubscriptionPayload,
    PushUnsubscribePayload,
    PushVapidPublicKeyResponse,
    SlashCommandsResponse,
    SkillsResponse,
    SpawnResponse,
    VisibilityPayload,
    HapiSessionExportResponse,
    HubHealthResponse,
    SessionResponse,
    SessionContentMatchesResponse,
    SessionTitleSuggestionResponse,
    ScratchlistSessionIdsResponse,
    SessionsResponse,
    SessionContentSearchResponse
} from '@/types/api'
import type {
    AgyModelsResponse,
    AgentAvailabilityResponse,
    AgentQuotasResponse,
    CodexModelsResponse,
    CursorMigrateOutcome,
    CursorMigrateToAcpRequest,
    CursorChatStoreStatus,
    CursorModelsResponse,
    DeleteUploadResponse,
    DshModelsResponse,
    FileReadResponse,
    GitCommandResponse,
    GitStatusResponse,
    GitComparisonResponse,
    GitComparisonScope,
    GrokModelsResponse,
    KimiModelsResponse,
    MinimaxModelsResponse,
    CopilotModelsResponse,
    GrokReasoningEffortResponse,
    CopilotReasoningEffortResponse,
    KimiReasoningEffortResponse,
    ListDirectoryResponse,
    MachineListDirectoryResponse,
    MachinePathsExistsResponse,
    OpencodeModelsResponse,
    OpencodeModelVariantsResponse,
    OpencodeReasoningEffortResponse,
    PiModelsResponse,
    ClaudeModelsResponse,
    QueuedStateResponse,
    ReopenSessionResponse,
    SqliteStorageUsageResponse,
    HubSettingsResponse,
    UpdateHubSettingsRequest,
    UpdateWorkspacePinsRequest,
    WorkspacePinsResponse,
    PopularModelsResponse,
    UsageSummaryResponse,
    UploadFileResponse,
    WorkspaceTurnDiffResponse
} from '@hapi/protocol/apiTypes'
import { fetchCredentialThroughAuthProxy, fetchThroughAuthProxy, isCleartextOrigin } from '@/api/authProxy'
import { FOLLOW_SESSION_REDIRECTS_HEADER } from '@hapi/protocol'
import type { SessionReadState, SessionReadStateRequest, AgentFlavor, MessageDeliveryMode } from '@hapi/protocol'
import type { QuotasResponse } from '@hapi/protocol/quotas'
import type { CancelMessageResponse, InterruptQueuedMessageResponse, SteerQueuedMessageResponse } from '@hapi/protocol/schemas'
import type { TranscriptionMode, TranscriptionProvider, TranscriptionProviderInfo } from '@hapi/protocol/voice'
import type { KlipyCategoriesResponse, KlipySearchResponse } from '@hapi/protocol/klipy'
import type {
    ConfigureTelegramRequest,
    ConfigureYandexRequest,
    ConfigureMaxRequest,
    ExternalConversation,
    ExternalConversationsResponse,
    ExternalMessagesResponse,
    SendExternalStickerRequest,
    YandexStickerPacksResponse,
    ExternalParticipant,
    MessengerConnection,
    MessengerConnectionsResponse,
    PressExternalMessageButtonResponse,
    SelectMessengerConversationsRequest,
    SubmitMessengerAuthRequest
} from '@hapi/protocol/messengers'

export type RetryIndeterminateMessageResponse =
    | { status: 'retried' | 'already-queued' | 'retry-unavailable'; localId: string | null }
    | { status: 'invoked'; message: DecryptedMessage }
    | { status: 'not-found' }

export type { ProjectIdentity, ProjectPreference } from '@hapi/protocol/apiTypes'

export type ProjectDeletionPreview = {
    sessionCount: number
    activeCount: number
    revision: string
}

export type ModelPreference = {
    agent: AgentFlavor
    modelId: string
    pinned: boolean
    alias: string | null
    hidden?: boolean
    reasoningEffort?: string | null
    speed?: CodexServiceTier | null
    showInAll?: boolean
}

export type ProviderCredentialSource = 'env' | 'settings' | 'none'

export interface MaskedCredentialStatus {
    configured: boolean
    source: ProviderCredentialSource
    hint: string | null
    editable: boolean
}

export interface TranscriptionCredentialStatus {
    openai: MaskedCredentialStatus
    elevenlabs: MaskedCredentialStatus
    deepgram: MaskedCredentialStatus
    groq: MaskedCredentialStatus
    openaiCompatible: {
        configured: boolean
        source: ProviderCredentialSource
        baseUrl: string | null
        model: string | null
        baseUrlEditable: boolean
        modelEditable: boolean
        apiKey: MaskedCredentialStatus
    }
    voiceBackends: {
        elevenlabs: MaskedCredentialStatus
        geminiLive: MaskedCredentialStatus
        qwenRealtime: MaskedCredentialStatus
    }
    /** Optional: older hub versions won't send this. */
    elevenLabsMaxDurationSeconds?: {
        value: number
        source: ProviderCredentialSource
        editable: boolean
    }
}

export interface TranscriptionCredentialsUpdate {
    openai?: string | null
    elevenlabs?: string | null
    deepgram?: string | null
    groq?: string | null
    openaiCompatible?: {
        baseUrl?: string | null
        model?: string | null
        apiKey?: string | null
    }
    geminiLive?: string | null
    qwenRealtime?: string | null
    /** null resets to the hub default (1800s) */
    elevenLabsMaxDurationSeconds?: number | null
}

export type GithubCredentialCheckResult = 'valid' | 'invalid' | 'expired' | 'rate_limited' | 'error'

export interface GithubCredentialCheck {
    result: GithubCredentialCheckResult
    login: string | null
    /** ISO 8601, or null when GitHub reported no expiry. */
    expiresAt: string | null
    /**
     * Only meaningful when `result === 'expired'`. 'confirmed' when
     * GitHub's own rejection message said so; 'inferred' when classified
     * purely by comparing the recorded expiry to the clock, with no
     * evidence of whether a rejection or the expiry happened first.
     */
    expiredReason: 'confirmed' | 'inferred' | null
    visibleRepoCount: number | null
    visibleRepos: string[]
    hasMoreRepos: boolean
    /** Set when identity succeeded but the repo-visibility probe itself failed (distinct from a confirmed zero). */
    visibleReposError: string | null
    classicScopes: string[] | null
    error: string | null
    checkedAt: string
}

export interface GithubCredentialStatus {
    configured: boolean
    hint: string | null
    broadScopeWarning: boolean
    check: GithubCredentialCheck | null
    /**
     * The date actually used to infer an `expired`/`inferred` result --
     * separate from `check.expiresAt`, which can carry a different,
     * fresher (but unconfirmed) date from the same response's own header.
     * `null` when nothing has ever been confirmed for this token.
     */
    confirmedExpiresAt: string | null
    /** Echo back as `expectedRevision` on the next setGithubCredential call. */
    revision: number
}

// Keep scoped content-search bodies comfortably below the Hub's 256 KiB
// request limit. The remaining space covers the query, limit, and JSON body
// framing; callers still get one merged result set for large visible scopes.
const CONTENT_SEARCH_SCOPE_CHUNK_BYTES = 192 * 1024

function chunkContentSearchSessionIds(sessionIds: readonly string[]): string[][] {
    if (sessionIds.length === 0) return []

    const encoder = new TextEncoder()
    const chunks: string[][] = []
    let current: string[] = []
    let currentBytes = 2 // []

    for (const sessionId of sessionIds) {
        const itemBytes = encoder.encode(JSON.stringify(sessionId)).byteLength
        const separatorBytes = current.length > 0 ? 1 : 0
        if (
            current.length > 0
            && currentBytes + separatorBytes + itemBytes > CONTENT_SEARCH_SCOPE_CHUNK_BYTES
        ) {
            chunks.push(current)
            current = []
            currentBytes = 2
        }

        current.push(sessionId)
        currentBytes += (current.length > 1 ? 1 : 0) + itemBytes
    }

    if (current.length > 0) chunks.push(current)
    return chunks
}

function mergeContentSearchResponses(
    responses: SessionContentSearchResponse[],
    limit: number
): SessionContentSearchResponse {
    const results = responses
        .flatMap(response => response.results)
        .sort((a, b) => (
            b.session.updatedAt - a.session.updatedAt
            || b.match.seq - a.match.seq
            || b.match.createdAt - a.match.createdAt
            || a.session.id.localeCompare(b.session.id)
        ))

    return {
        results: results.slice(0, limit),
        hasPotentiallyIncompleteResults: responses.some(response => response.hasPotentiallyIncompleteResults)
    }
}

type ApiClientOptions = {
    baseUrl?: string
    getToken?: () => string | null
    onUnauthorized?: () => Promise<string | null>
}

type ErrorPayload = {
    error?: unknown
    code?: unknown
}

function parseErrorCode(bodyText: string): string | undefined {
    try {
        const parsed = JSON.parse(bodyText) as ErrorPayload
        if (typeof parsed.code === 'string') return parsed.code
        if (typeof parsed.error === 'string') return parsed.error
        return undefined
    } catch {
        return undefined
    }
}

function parseErrorDisplay(bodyText: string): string | undefined {
    try {
        const parsed = JSON.parse(bodyText) as ErrorPayload
        if (typeof parsed.error === 'string' && parsed.error.trim().length > 0) return parsed.error
        return undefined
    } catch {
        return undefined
    }
}

const MAX_ERROR_BODY_IN_MESSAGE = 300
const HTML_ERROR_BODY_PLACEHOLDER = '(HTML error page omitted)'

/**
 * Error-body text that is safe to put in `Error.message`. A reverse proxy in
 * front of the hub can answer with its own HTML error page (e.g. a Cloudflare
 * 524); that page must not surface verbatim wherever the message is shown.
 * Short plain-text proxy errors (`error code: 502`) stay visible, and long
 * text is capped. Callers keep the raw body in `ApiError.body`.
 */
export function errorBodyForMessage(body: string, contentType: string | null): string {
    const trimmed = body.trim()
    if (!trimmed) return ''
    const head = trimmed.slice(0, 64).toLowerCase()
    if (
        contentType?.toLowerCase().includes('text/html')
        || head.startsWith('<!doctype html')
        || head.startsWith('<html')
    ) {
        return HTML_ERROR_BODY_PLACEHOLDER
    }
    return trimmed.length > MAX_ERROR_BODY_IN_MESSAGE
        ? `${trimmed.slice(0, MAX_ERROR_BODY_IN_MESSAGE)}…`
        : trimmed
}

/**
 * User-facing message for a failed API call: unwrap the hub's human error
 * string instead of leaking the raw `HTTP <status>: <body>` envelope.
 */
export function apiErrorMessage(error: unknown, fallback: string): string {
    if (!(error instanceof ApiError)) {
        return error instanceof Error && error.message.trim().length > 0 ? error.message : fallback
    }
    return parseErrorDisplay(error.body ?? '') ?? error.code?.trim() ?? fallback
}

export class ApiError extends Error {
    status: number
    code?: string
    body?: string

    constructor(message: string, status: number, code?: string, body?: string) {
        super(message)
        this.name = 'ApiError'
        this.status = status
        this.code = code
        this.body = body
    }
}

export class ApiClient {
    readonly hubClock = new HubClock()
    private readonly voiceListeningReceipts = new Map<string, Promise<void>>()
    private token: string
    private readonly baseUrl: string | null
    private readonly getToken: (() => string | null) | null
    private readonly onUnauthorized: (() => Promise<string | null>) | null
    private followUpDefaultSupport: Promise<boolean> | null = null

    constructor(token: string, options?: ApiClientOptions) {
        this.token = token
        this.baseUrl = options?.baseUrl ?? null
        this.getToken = options?.getToken ?? null
        this.onUnauthorized = options?.onUnauthorized ?? null
    }

    private buildUrl(path: string): string {
        if (!this.baseUrl) {
            return path
        }
        try {
            return new URL(path, this.baseUrl).toString()
        } catch {
            return path
        }
    }

    private async request<T>(path: string, init?: RequestInit): Promise<T> {
        const response = await this.requestResponse(path, init)
        return await response.json() as T
    }

    private async requestResponse(
        path: string,
        init?: RequestInit,
        attempt: number = 0,
        overrideToken?: string | null
    ): Promise<Response> {
        const headers = new Headers(init?.headers)
        const liveToken = this.getToken ? this.getToken() : null
        const authToken = overrideToken !== undefined
            ? (overrideToken ?? (liveToken ?? this.token))
            : (liveToken ?? this.token)
        if (authToken) {
            headers.set('authorization', `Bearer ${authToken}`)
        }
        // The session route rebinds to a survivor's id (getMergedSessionRedirectId).
        headers.set(FOLLOW_SESSION_REDIRECTS_HEADER, '1')
        if (init?.body !== undefined && !(init.body instanceof FormData) && !headers.has('content-type')) {
            headers.set('content-type', 'application/json')
        }

        const res = await fetchThroughAuthProxy(this.buildUrl(path), {
            ...init,
            headers
        })

        if (res.status === 401) {
            if (attempt === 0 && this.onUnauthorized) {
                const refreshed = await this.onUnauthorized()
                if (refreshed) {
                    this.token = refreshed
                    return await this.requestResponse(path, init, attempt + 1, refreshed)
                }
            }
            throw new Error('Session expired. Please sign in again.')
        }

        if (!res.ok) {
            const body = await res.text().catch(() => '')
            const code = parseErrorCode(body)
            throw new ApiError(
                `HTTP ${res.status} ${res.statusText}: ${errorBodyForMessage(body, res.headers.get('content-type'))}`,
                res.status,
                code,
                body || undefined
            )
        }

        return res
    }

    /**
     * Like {@link request}, but for a request that actually CARRIES the GitHub PAT in its body --
     * routes through {@link fetchCredentialThroughAuthProxy} instead of
     * {@link fetchThroughAuthProxy}, which refuses outright on any intercepted redirect rather
     * than retrying. Deliberately a separate, identically-shaped method rather than a parameter
     * on `request` itself: the choice of which method to call is the visible, reviewable
     * declaration that a credential-bearing body needs this protection, not a flag a future
     * caller could pass incorrectly or forget. See fetchCredentialThroughAuthProxy's own comment
     * for why this credential specifically warrants it where `request`'s other ~88 write call
     * sites don't. Only `setGithubCredential` (the PUT) qualifies -- clear/recheck carry no body
     * at all, so they stay on `request` like everything else.
     */
    private async requestCredential<T>(
        path: string,
        init?: RequestInit,
        attempt: number = 0,
        overrideToken?: string | null
    ): Promise<T> {
        // Same third-party-unrevocable-vs-hub-revocable asymmetry that justifies
        // fetchCredentialThroughAuthProxy's redirect refusal (see its own comment for the full
        // reasoning) -- its third appearance in this feature, now at the transport layer: the
        // documented cleartext-LAN browser/PWA path (docs/guide/faq.md) is an accepted tradeoff
        // for the hub's OWN session token, which the hub itself can revoke. Extending that same
        // unencrypted channel to also carry a GitHub PAT hands the identical exposure to a
        // credential the hub has no say over revoking. Loopback is exempt -- that traffic never
        // leaves the machine, so there is no network to observe it on. Unlike the redirect guard,
        // this is a constraint on a capability that doesn't exist anywhere else yet, not a
        // restriction on a flow people already depend on -- the two is-this-too-broad misses
        // earlier in this feature were both regressions against existing behavior; this isn't.
        if (isCleartextOrigin(new URL(this.buildUrl(path), window.location.href))) {
            throw new Error(
                'Saving a GitHub token requires HTTPS outside localhost. Run `hapi hub --relay`, or place an HTTPS reverse proxy/tunnel in front of the hub, then retry from its HTTPS URL.'
            )
        }

        const headers = new Headers(init?.headers)
        const liveToken = this.getToken ? this.getToken() : null
        const authToken = overrideToken !== undefined
            ? (overrideToken ?? (liveToken ?? this.token))
            : (liveToken ?? this.token)
        if (authToken) {
            headers.set('authorization', `Bearer ${authToken}`)
        }
        headers.set(FOLLOW_SESSION_REDIRECTS_HEADER, '1')
        if (init?.body !== undefined && !(init.body instanceof FormData) && !headers.has('content-type')) {
            headers.set('content-type', 'application/json')
        }

        const res = await fetchCredentialThroughAuthProxy(this.buildUrl(path), {
            ...init,
            headers
        })

        if (res.status === 401) {
            if (attempt === 0 && this.onUnauthorized) {
                const refreshed = await this.onUnauthorized()
                if (refreshed) {
                    this.token = refreshed
                    return await this.requestCredential<T>(path, init, attempt + 1, refreshed)
                }
            }
            throw new Error('Session expired. Please sign in again.')
        }

        if (!res.ok) {
            const body = await res.text().catch(() => '')
            const code = parseErrorCode(body)
            throw new ApiError(
                `HTTP ${res.status} ${res.statusText}: ${errorBodyForMessage(body, res.headers.get('content-type'))}`,
                res.status,
                code,
                body || undefined
            )
        }

        return await res.json() as T
    }

    async authenticate(
        auth: { initData: string } | { accessToken: string } | { cloudflareAccess: true },
        options?: { signal?: AbortSignal }
    ): Promise<AuthResponse> {
        const res = await fetchThroughAuthProxy(this.buildUrl('/api/auth'), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(auth),
            ...(options?.signal ? { signal: options.signal } : {})
        })

        if (!res.ok) {
            let body: string
            try { body = await res.text() }
            catch (error) {
                // Headers already establish a transient server failure. A partial
                // credential rejection must still remain retryable.
                if (!isAuthRejectionStatus(res.status)) {
                    throw new ApiError(`Auth failed: HTTP ${res.status} ${res.statusText}`, res.status)
                }
                throw error
            }
            const code = parseErrorCode(body)
            const shown = errorBodyForMessage(body, res.headers.get('content-type'))
            const detail = shown ? `: ${shown}` : ''
            throw new ApiError(`Auth failed: HTTP ${res.status} ${res.statusText}${detail}`, res.status, code, body || undefined)
        }

        return await res.json() as AuthResponse
    }

    async bind(auth: { initData: string; accessToken: string }): Promise<AuthResponse> {
        const res = await fetchThroughAuthProxy(this.buildUrl('/api/bind'), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(auth)
        })

        if (!res.ok) {
            const body = await res.text().catch(() => '')
            const code = parseErrorCode(body)
            const shown = errorBodyForMessage(body, res.headers.get('content-type'))
            const detail = shown ? `: ${shown}` : ''
            throw new ApiError(`Bind failed: HTTP ${res.status} ${res.statusText}${detail}`, res.status, code, body || undefined)
        }

        return await res.json() as AuthResponse
    }

    async getGroups(): Promise<{ groups: SessionGroup[] }> {
        return await this.request('/api/groups')
    }

    async createGroup(name: string, requestId?: string): Promise<{ group: SessionGroup }> {
        return await this.request('/api/groups', { method: 'POST', body: JSON.stringify({ name, requestId }) })
    }

    async updateGroup(id: string, input: UpdateSessionGroup): Promise<{ group: SessionGroup }> {
        return await this.request(`/api/groups/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(input) })
    }

    async changeGroupLifecycle(id: string, version: number, action: 'close' | 'reopen' | 'park'): Promise<SessionGroupLifecycleResult> {
        return await this.request(`/api/groups/${encodeURIComponent(id)}/${action}`, { method: 'POST', body: JSON.stringify({ version }) })
    }

    async addGroupChat(groupId: string, sessionId: string): Promise<void> {
        await this.request(`/api/groups/${encodeURIComponent(groupId)}/members`, { method: 'POST', body: JSON.stringify({ sessionId }) })
    }

    getReadStateScope(): string | null {
        try {
            const token = this.getToken?.() ?? this.token
            const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { ns?: unknown }
            if (typeof payload.ns !== 'string') return null
            return JSON.stringify([this.baseUrl ?? window.location.origin, payload.ns])
        } catch { return null }
    }

    async updateSessionReadState(sessionId: string, state: SessionReadStateRequest): Promise<{ readState: SessionReadState }> {
        return this.request(`/api/sessions/${encodeURIComponent(sessionId)}/read-state`, {
            method: 'PUT', body: JSON.stringify(state)
        })
    }

    async getSessions(view?: 'initial', signal?: AbortSignal): Promise<SessionsResponse> {
        const order = this.hubClock.beginSample()
        const response = await this.request<SessionsResponse>(view ? '/api/sessions?view=initial' : '/api/sessions', { signal })
        if (response.serverTime !== undefined) this.hubClock.observe(response.serverTime, order)
        return response
    }

    async getScratchlistSessionIds(): Promise<string[]> {
        const response = await this.request<ScratchlistSessionIdsResponse>('/api/sessions/scratchlist-status')
        return response.sessionIds
    }

    async getMessengerConnections(): Promise<MessengerConnectionsResponse> {
        return await this.request<MessengerConnectionsResponse>('/api/messengers/connections')
    }

    async configureTelegram(payload: ConfigureTelegramRequest): Promise<{ connection: MessengerConnection }> {
        return await this.request('/api/messengers/telegram/configure', {
            method: 'POST',
            body: JSON.stringify(payload)
        })
    }

    async configureYandex(payload: ConfigureYandexRequest): Promise<{ connection: MessengerConnection }> {
        return await this.request('/api/messengers/yandex/configure', {
            method: 'POST',
            body: JSON.stringify(payload)
        })
    }

    async configureMax(payload: ConfigureMaxRequest): Promise<{ connection: MessengerConnection }> {
        return await this.request('/api/messengers/max/configure', {
            method: 'POST', body: JSON.stringify(payload)
        })
    }

    async submitMessengerAuth(
        provider: string,
        payload: SubmitMessengerAuthRequest
    ): Promise<{ connection: MessengerConnection }> {
        return await this.request(`/api/messengers/${encodeURIComponent(provider)}/auth`, {
            method: 'POST',
            body: JSON.stringify(payload)
        })
    }

    async getMessengerCandidates(provider: string, options: { refresh?: boolean } = {}): Promise<ExternalConversationsResponse> {
        const query = options.refresh ? '?refresh=true' : ''
        return await this.request(`/api/messengers/${encodeURIComponent(provider)}/candidates${query}`)
    }

    /**
     * KLIPY GIF search. The hub attaches the partner key — we never see it.
     * `enabled` defaults to true; pass `false` for a cheap "is the hub
     * configured?" probe (a 503 means the operator has not set KLIPY_API_KEY yet).
     */
    async searchKlipyGifs(params: { q: string; page?: number; perPage?: number }): Promise<KlipySearchResponse> {
        const search = new URLSearchParams()
        search.set('q', params.q)
        if (params.page) search.set('page', String(params.page))
        if (params.perPage) search.set('per_page', String(params.perPage))
        return await this.request<KlipySearchResponse>(`/api/klipy/search?${search.toString()}`)
    }

    async getKlipyTrending(params: { page?: number; perPage?: number } = {}): Promise<KlipySearchResponse> {
        const search = new URLSearchParams()
        if (params.page) search.set('page', String(params.page))
        if (params.perPage) search.set('per_page', String(params.perPage))
        const query = search.toString()
        return await this.request<KlipySearchResponse>(`/api/klipy/trending${query ? `?${query}` : ''}`)
    }

    async getKlipyCategories(): Promise<KlipyCategoriesResponse> {
        return await this.request<KlipyCategoriesResponse>('/api/klipy/categories')
    }

    /**
     * Download a GIF by URL and return it as a `File` ready to feed into
     * `sendExternalMedia`. Used by the GIF picker so the user-selected media
     * flows down the exact same path as a clipboard paste or file-picker drop.
     *
     * GIF URLs point at the public KLIPY CDN, so the authorization header is
     * attached only for same-origin (hub) URLs: on a cross-origin fetch it
     * would trigger a CORS preflight, and the CDN rejects `OPTIONS` with 403,
     * which surfaces in the UI as "Failed to fetch".
     */
    async downloadKlipyGifAsFile(url: string, fileName: string): Promise<File> {
        const token = this.getToken ? this.getToken() : this.token
        const headers: Record<string, string> = {}
        const requestOrigin = typeof window === 'undefined' ? null : window.location.origin
        const isSameOrigin = requestOrigin !== null && new URL(url, requestOrigin).origin === requestOrigin
        if (token && isSameOrigin) headers.authorization = `Bearer ${token}`
        const response = await fetch(url, { headers })
        if (!response.ok) throw new Error(`Failed to download GIF (${response.status})`)
        const blob = await response.blob()
        const mimeType = blob.type || 'image/gif'
        return new File([blob], fileName, { type: mimeType })
    }

    async selectMessengerConversations(
        provider: string,
        payload: SelectMessengerConversationsRequest
    ): Promise<ExternalConversationsResponse> {
        return await this.request(`/api/messengers/${encodeURIComponent(provider)}/selection`, {
            method: 'PUT',
            body: JSON.stringify(payload)
        })
    }

    async getExternalConversations(): Promise<ExternalConversationsResponse> {
        return await this.request('/api/conversations?avatars=separate')
    }

    async getExternalConversationAvatar(id: string, version: string, signal?: AbortSignal): Promise<Blob> {
        const response = await this.requestResponse(
            `/api/conversations/${encodeURIComponent(id)}/avatar?v=${encodeURIComponent(version)}`,
            { signal, cache: 'force-cache' }
        )
        return await response.blob()
    }

    async getExternalParticipants(conversationId: string): Promise<{ participants: ExternalParticipant[] }> {
        return await this.request(`/api/conversations/${encodeURIComponent(conversationId)}/participants`)
    }

    async updateExternalConversationAlias(conversationId: string, name: string | null): Promise<{ conversation: ExternalConversation }> {
        return await this.request(`/api/conversations/${encodeURIComponent(conversationId)}/alias`, {
            method: 'PATCH',
            body: JSON.stringify({ name })
        })
    }

    async updateExternalParticipantAlias(
        conversationId: string,
        participantId: string,
        name: string | null
    ): Promise<{ participant: ExternalParticipant }> {
        return await this.request(`/api/conversations/${encodeURIComponent(conversationId)}/participants/${encodeURIComponent(participantId)}/alias`, {
            method: 'PATCH',
            body: JSON.stringify({ name })
        })
    }

    async getExternalMessages(
        conversationId: string,
        options: { markRead?: boolean; refresh?: boolean; limit?: number; before?: string } = {}
    ): Promise<ExternalMessagesResponse> {
        const params = new URLSearchParams()
        if (options.limit !== undefined) params.set('limit', String(options.limit))
        if (options.before !== undefined) params.set('before', options.before)
        if (options.markRead === false) params.set('markRead', 'false')
        if (options.refresh === false) params.set('refresh', 'false')
        const query = params.size > 0 ? `?${params.toString()}` : ''
        return await this.request(`/api/conversations/${encodeURIComponent(conversationId)}/messages${query}`)
    }

    async setConversationActive(conversationId: string, active: boolean): Promise<void> {
        await this.request(`/api/conversations/${encodeURIComponent(conversationId)}/active`, {
            method: 'POST',
            body: JSON.stringify({ active })
        })
    }

    async toggleWindowsMedia(): Promise<void> {
        await this.request('/api/windows-media/play-pause', { method: 'POST' })
    }

    markExternalVoiceListened(conversationId: string, providerMessageId: string): Promise<void> {
        const key = JSON.stringify([conversationId, providerMessageId])
        const existing = this.voiceListeningReceipts.get(key)
        if (existing) return existing
        const receipt = this.request(`/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(providerMessageId)}/voice-listened`, {
            method: 'POST'
        }).then(() => {}).catch((error: unknown) => {
            // A later real playback may retry a failed receipt; successful and
            // in-flight receipts stay deduplicated for this API client.
            this.voiceListeningReceipts.delete(key)
            throw error
        })
        this.voiceListeningReceipts.set(key, receipt)
        return receipt
    }

    async sendExternalMessage(
        conversationId: string,
        text: string,
        clientId?: string,
        replyToProviderMessageId?: string
    ): Promise<void> {
        await this.request(`/api/conversations/${encodeURIComponent(conversationId)}/messages`, {
            method: 'POST',
            body: JSON.stringify({ text, clientId, replyToProviderMessageId })
        })
    }

    async editExternalMessage(conversationId: string, providerMessageId: string, text: string): Promise<void> {
        await this.request(`/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(providerMessageId)}`, {
            method: 'PATCH',
            body: JSON.stringify({ text })
        })
    }

    async deleteExternalMessage(conversationId: string, providerMessageId: string): Promise<void> {
        await this.request(`/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(providerMessageId)}`, {
            method: 'DELETE'
        })
    }

    async getYandexStickerPack(): Promise<YandexStickerPacksResponse> {
        return await this.request('/api/messengers/yandex/stickers')
    }

    async sendExternalSticker(conversationId: string, input: SendExternalStickerRequest): Promise<void> {
        await this.request(`/api/conversations/${encodeURIComponent(conversationId)}/stickers`, {
            method: 'POST',
            body: JSON.stringify(input)
        })
    }

    async setExternalMessageReactions(
        conversationId: string,
        providerMessageId: string,
        reactions: string[]
    ): Promise<void> {
        await this.request(`/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(providerMessageId)}/reactions`, {
            method: 'PUT',
            body: JSON.stringify({ reactions })
        })
    }

    async pressExternalMessageButton(
        conversationId: string,
        providerMessageId: string,
        buttonId: string
    ): Promise<PressExternalMessageButtonResponse> {
        return await this.request(`/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(providerMessageId)}/buttons`, {
            method: 'POST',
            body: JSON.stringify({ buttonId })
        })
    }

    async sendExternalMedia(
        conversationId: string,
        file: File,
        caption: string,
        clientId?: string,
        replyToProviderMessageId?: string
    ): Promise<void> {
        const form = new FormData()
        form.set('file', file)
        if (caption.trim()) form.set('caption', caption.trim())
        if (clientId) form.set('clientId', clientId)
        if (replyToProviderMessageId) form.set('replyToProviderMessageId', replyToProviderMessageId)
        await this.request(`/api/conversations/${encodeURIComponent(conversationId)}/media`, {
            method: 'POST',
            body: form
        })
    }

    async getExternalMediaBlob(
        conversationId: string,
        providerMessageId: string,
        mediaIndex: number,
        options?: { forceReload?: boolean },
        attempt: number = 0,
        overrideToken?: string | null
    ): Promise<Blob> {
        const liveToken = this.getToken ? this.getToken() : null
        const authToken = overrideToken !== undefined ? (overrideToken ?? (liveToken ?? this.token)) : (liveToken ?? this.token)
        const headers = new Headers()
        if (authToken) headers.set('authorization', `Bearer ${authToken}`)
        const path = `/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(providerMessageId)}/media/${mediaIndex}`
        const response = await fetch(this.buildUrl(path), { headers, cache: options?.forceReload ? 'reload' : 'force-cache' })
        if (response.status === 401 && attempt === 0 && this.onUnauthorized) {
            const refreshed = await this.onUnauthorized()
            if (refreshed) {
                this.token = refreshed
                return await this.getExternalMediaBlob(conversationId, providerMessageId, mediaIndex, { forceReload: true }, attempt + 1, refreshed)
            }
        }
        if (!response.ok) {
            const body = await response.text().catch(() => '')
            let message = `HTTP ${response.status}`
            try {
                const parsed: unknown = JSON.parse(body)
                if (parsed && typeof parsed === 'object' && 'error' in parsed && typeof parsed.error === 'string') {
                    message = parsed.error
                }
            } catch {
                // A proxy may return HTML rather than the hub's JSON error.
            }
            throw new ApiError(message, response.status, parseErrorCode(body), body || undefined)
        }
        return await response.blob()
    }

    async getCustomEmojiBlob(conversationId: string, documentId: number): Promise<Blob> {
        const liveToken = this.getToken ? this.getToken() : null
        const authToken = liveToken ?? this.token
        const headers = new Headers()
        if (authToken) headers.set('authorization', `Bearer ${authToken}`)
        const path = `/api/conversations/${encodeURIComponent(conversationId)}/custom-emoji/${documentId}`
        const response = await fetch(this.buildUrl(path), { headers, cache: 'force-cache' })
        if (!response.ok) {
            const body = await response.text().catch(() => '')
            throw new ApiError(`HTTP ${response.status}`, response.status, parseErrorCode(body), body || undefined)
        }
        return await response.blob()
    }

    async getHealth(): Promise<HubHealthResponse> {
        return await this.request<HubHealthResponse>('/health')
    }

    async getPushVapidPublicKey(): Promise<PushVapidPublicKeyResponse> {
        return await this.request<PushVapidPublicKeyResponse>('/api/push/vapid-public-key')
    }

    async subscribePushNotifications(payload: PushSubscriptionPayload): Promise<void> {
        await this.request('/api/push/subscribe', {
            method: 'POST',
            body: JSON.stringify(payload)
        })
    }

    async syncCodexSession(payload?: CodexDesktopSyncRequest): Promise<CodexDesktopScriptResponse> {
        // 中文注释：当前按钮语义已改为“从 Codex 导入到 Hapi”；这里提交的是本地 transcript 对应的 Codex thread ID 列表。
        return await this.request<CodexDesktopScriptResponse>('/api/codex/sync-session', {
            method: 'POST',
            ...(payload ? { body: JSON.stringify(payload) } : {})
        })
    }

    async getCodexSessions(cwd?: string | null, machineId?: string | null): Promise<CodexLocalSessionsResponse> {
        const params = new URLSearchParams()
        if (cwd?.trim()) params.set('cwd', cwd.trim())
        if (machineId?.trim()) params.set('machineId', machineId.trim())
        const query = params.size ? `?${params.toString()}` : ''
        return await this.request<CodexLocalSessionsResponse>(`/api/codex/sessions${query}`)
    }

    async getPiSessions(cwd?: string | null, machineId?: string | null): Promise<PiLocalSessionsResponse> {
        const params = new URLSearchParams()
        if (cwd?.trim()) params.set('cwd', cwd.trim())
        if (machineId?.trim()) params.set('machineId', machineId.trim())
        const query = params.size ? `?${params.toString()}` : ''
        return await this.request<PiLocalSessionsResponse>(`/api/pi/sessions${query}`)
    }

    async importPiSessions(payload: { sessionIds: string[]; cwd?: string | null; machineId?: string | null }): Promise<PiImportSessionsResponse> {
        return await this.request<PiImportSessionsResponse>('/api/pi/import-sessions', {
            method: 'POST',
            body: JSON.stringify(payload)
        })
    }

    async getOpencodeSessions(cwd?: string | null, machineId?: string | null): Promise<OpencodeLocalSessionsResponse> {
        const params = new URLSearchParams()
        if (cwd?.trim()) params.set('cwd', cwd.trim())
        if (machineId?.trim()) params.set('machineId', machineId.trim())
        const query = params.size ? `?${params.toString()}` : ''
        return await this.request<OpencodeLocalSessionsResponse>(`/api/opencode/sessions${query}`)
    }

    async importOpencodeSessions(payload: { sessionIds: string[]; cwd?: string | null; machineId?: string | null; model?: string | null; modelReasoningEffort?: string | null; permissionMode?: PermissionMode }): Promise<OpencodeImportSessionsResponse> {
        return await this.request<OpencodeImportSessionsResponse>('/api/opencode/import-sessions', {
            method: 'POST',
            body: JSON.stringify(payload)
        })
    }

    async getClaudeSessions(cwd?: string | null, machineId?: string | null): Promise<ClaudeLocalSessionsResponse> {
        const params = new URLSearchParams()
        if (cwd?.trim()) params.set('cwd', cwd.trim())
        if (machineId?.trim()) params.set('machineId', machineId.trim())
        const query = params.size ? `?${params.toString()}` : ''
        return await this.request<ClaudeLocalSessionsResponse>(`/api/claude/sessions${query}`)
    }

    async importClaudeSessions(payload: { sessionIds: string[]; cwd?: string | null; machineId?: string | null; model?: string | null; effort?: string | null; permissionMode?: PermissionMode }): Promise<ClaudeImportSessionsResponse> {
        return await this.request<ClaudeImportSessionsResponse>('/api/claude/import-sessions', {
            method: 'POST',
            body: JSON.stringify(payload)
        })
    }

    async getCursorSessions(cwd?: string | null, machineId?: string | null): Promise<CursorLocalSessionsResponse> {
        const params = new URLSearchParams()
        if (cwd?.trim()) params.set('cwd', cwd.trim())
        if (machineId?.trim()) params.set('machineId', machineId.trim())
        const query = params.size ? `?${params.toString()}` : ''
        return await this.request<CursorLocalSessionsResponse>(`/api/cursor/sessions${query}`)
    }

    async importCursorSessions(payload: { sessionIds: string[]; cwd?: string | null; machineId?: string | null }): Promise<CursorImportSessionsResponse> {
        return await this.request<CursorImportSessionsResponse>('/api/cursor/import-sessions', {
            method: 'POST',
            body: JSON.stringify(payload)
        })
    }

    async archiveCodexSession(sessionId: string, machineId?: string | null): Promise<CodexArchiveSessionResponse> {
        return await this.request<CodexArchiveSessionResponse>('/api/codex/archive-session', {
            method: 'POST',
            body: JSON.stringify({ sessionId, machineId: machineId ?? undefined })
        })
    }

    async getCodexDesktopStatus(): Promise<CodexDesktopStatusResponse> {
        return await this.request<CodexDesktopStatusResponse>('/api/codex/status')
    }

    async getCodexDuplicateSessions(payload: CodexDesktopSyncRequest): Promise<CodexDuplicateSessionsResponse> {
        // 中文注释：重复会话检测只传本次用户勾选导入的 codexSessionId，避免把未选中的历史会话也纳入提示。
        return await this.request<CodexDuplicateSessionsResponse>('/api/codex/duplicate-sessions', {
            method: 'POST',
            body: JSON.stringify(payload)
        })
    }

    async mergeCodexDuplicateSessions(payload: CodexDesktopSyncRequest): Promise<CodexMergeDuplicateSessionsResponse> {
        // 中文注释：真正执行合并时沿用同一批选中 codexSessionId，保证检测范围与执行范围一致。
        return await this.request<CodexMergeDuplicateSessionsResponse>('/api/codex/merge-duplicate-sessions', {
            method: 'POST',
            body: JSON.stringify(payload)
        })
    }

    async restartCodexDesktop(): Promise<CodexDesktopScriptResponse> {
        return await this.request<CodexDesktopScriptResponse>('/api/codex/restart-desktop', {
            method: 'POST'
        })
    }

    async unsubscribePushNotifications(payload: PushUnsubscribePayload): Promise<void> {
        await this.request('/api/push/subscribe', {
            method: 'DELETE',
            body: JSON.stringify(payload)
        })
    }

    async setVisibility(payload: VisibilityPayload): Promise<void> {
        await this.request('/api/visibility', {
            method: 'POST',
            body: JSON.stringify(payload)
        })
    }

    async getSession(sessionId: string, signal?: AbortSignal): Promise<SessionResponse> {
        const controller = new AbortController()
        const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
        // Bound the whole request, including any authentication refresh after a 401.
        let timer: ReturnType<typeof setTimeout> | undefined
        const deadline = new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
                const error = new DOMException('Session loading timed out.', 'TimeoutError')
                reject(error)
                controller.abort(error)
            }, 15_000)
        })
        try {
            return await Promise.race([
                this.request<SessionResponse>(`/api/sessions/${encodeURIComponent(sessionId)}`, { signal: requestSignal }),
                deadline,
            ])
        } finally {
            clearTimeout(timer)
        }
    }

    async getSessionExport(
        sessionId: string,
        options?: { force?: boolean; signal?: AbortSignal }
    ): Promise<HapiSessionExportResponse> {
        const query = options?.force ? '?force=true' : ''
        return await this.request<HapiSessionExportResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/export${query}`,
            { signal: options?.signal }
        )
    }

    async getMessages(
        sessionId: string,
        options: {
            beforeSeq?: number | null
            beforeAt?: number | null
            afterSeq?: number | null
            afterAt?: number | null
            untilSeq?: number | null
            untilAt?: number | null
            signal?: AbortSignal
            epoch?: number | null
            limit?: number
        }
    ): Promise<MessagesResponse> {
        const params = new URLSearchParams({ imageRefs: '1', commandRefs: '1' })
        if (options.beforeAt !== undefined && options.beforeAt !== null) {
            params.set('beforeAt', `${options.beforeAt}`)
        }
        if (options.beforeSeq !== undefined && options.beforeSeq !== null) {
            params.set('beforeSeq', `${options.beforeSeq}`)
        }
        if (options.afterAt !== undefined && options.afterAt !== null) {
            params.set('afterAt', `${options.afterAt}`)
        }
        if (options.afterSeq !== undefined && options.afterSeq !== null) {
            params.set('afterSeq', `${options.afterSeq}`)
        }
        if (options.untilAt !== undefined && options.untilAt !== null) {
            params.set('untilAt', `${options.untilAt}`)
        }
        if (options.untilSeq !== undefined && options.untilSeq !== null) {
            params.set('untilSeq', `${options.untilSeq}`)
        }
        if (options.epoch !== undefined && options.epoch !== null) {
            params.set('epoch', `${options.epoch}`)
        }
        if (options.limit !== undefined && options.limit !== null) {
            params.set('limit', `${options.limit}`)
        }

        const qs = params.toString()
        const url = `/api/sessions/${encodeURIComponent(sessionId)}/messages${qs ? `?${qs}` : ''}`
        const controller = new AbortController()
        let timeout: ReturnType<typeof setTimeout> | undefined
        const deadline = new Promise<never>((_, reject) => {
            timeout = setTimeout(() => {
                const error = new Error('Message loading timed out. Please retry.')
                controller.abort(error)
                reject(error)
            }, 30_000)
        })
        try {
            // Bound the entire read, including body decoding and authentication refresh.
            // Racing also releases the caller if a suspended fetch ignores abort.
            return await Promise.race([
                this.request<MessagesResponse>(url, {
                    signal: options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal
                }),
                deadline
            ])
        } finally {
            clearTimeout(timeout)
        }
    }

    async getMessageCommand(sessionId: string, messageId: string, signal?: AbortSignal): Promise<string> {
        const { command } = await this.request<{ command: string }>(
            `/api/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}/command`,
            { signal }
        )
        return command
    }

    async getMessageContext(sessionId: string, messageId: string): Promise<MessageContextResponse | null> {
        return await this.request<MessageContextResponse | null>(
            `/api/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}/context?imageRefs=1`
        )
    }

    async getMessageImageBlob(sessionId: string, reference: string, signal?: AbortSignal): Promise<Blob> {
        const image = parseMessageImageReference(reference)
        if (!image) throw new Error('Invalid message image reference')
        const response = await this.requestResponse(
            `/api/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(image.messageId)}/images/${image.index}`,
            { signal }
        )
        return await response.blob()
    }

    async searchMessages(
        query: string,
        options: {
            limit?: number
            sessionId?: string
            beforeCreatedAt?: number
            beforeSeq?: number
            signal?: AbortSignal
        } = {}
    ): Promise<MessageSearchResponse> {
        const params = new URLSearchParams({ q: query })
        if (options.limit !== undefined) {
            params.set('limit', `${options.limit}`)
        }
        if (options.sessionId !== undefined) {
            params.set('sessionId', options.sessionId)
        }
        if (options.beforeCreatedAt !== undefined) {
            params.set('beforeCreatedAt', `${options.beforeCreatedAt}`)
        }
        if (options.beforeSeq !== undefined) {
            params.set('beforeSeq', `${options.beforeSeq}`)
        }
        return await this.request<MessageSearchResponse>(`/api/messages/search?${params.toString()}`, {
            signal: options.signal
        })
    }

    async getGitStatus(sessionId: string, branchOnly = false): Promise<GitStatusResponse> {
        return await this.request<GitStatusResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/git-status${branchOnly ? '?view=branch' : ''}`)
    }

    async getGitComparison(sessionId: string, scope: GitComparisonScope): Promise<GitComparisonResponse> {
        const params = new URLSearchParams({ scope })
        return await this.request<GitComparisonResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/git-comparison?${params.toString()}`)
    }

    async getGitDiffNumstat(sessionId: string, staged: boolean): Promise<GitCommandResponse> {
        const params = new URLSearchParams()
        params.set('staged', staged ? 'true' : 'false')
        return await this.request<GitCommandResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/git-diff-numstat?${params.toString()}`)
    }

    async getGitDiff(sessionId: string, comparison?: GitComparisonScope): Promise<GitCommandResponse> {
        const params = new URLSearchParams()
        if (comparison) params.set('comparison', comparison)
        const query = params.toString()
        return await this.request<GitCommandResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/git-diff${query ? `?${query}` : ''}`)
    }

    async getWorkspaceTurnChanges(sessionId: string): Promise<WorkspaceTurnDiffResponse> {
        return await this.request<WorkspaceTurnDiffResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/workspace-changes`)
    }

    async getGitDiffFile(sessionId: string, path: string, staged?: boolean, comparison?: GitComparisonScope): Promise<GitCommandResponse> {
        const params = new URLSearchParams()
        params.set('path', path)
        if (staged !== undefined) {
            params.set('staged', staged ? 'true' : 'false')
        }
        if (comparison !== undefined) {
            params.set('comparison', comparison)
        }
        return await this.request<GitCommandResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/git-diff-file?${params.toString()}`)
    }

    async searchSessionFiles(sessionId: string, query: string, limit?: number, signal?: AbortSignal): Promise<FileSearchResponse> {
        const params = new URLSearchParams()
        if (query) {
            params.set('query', query)
        }
        if (limit !== undefined) {
            params.set('limit', `${limit}`)
        }
        const qs = params.toString()
        return await this.request<FileSearchResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/files${qs ? `?${qs}` : ''}`, { signal })
    }

    async getGeneratedImageBlob(sessionId: string, imageId: string, messageId?: string, attempt: number = 0, overrideToken?: string | null): Promise<Blob> {
        const headers = new Headers()
        // Keep the original URL so old HTTP cache entries still work.
        if (messageId) headers.set('x-hapi-message-id', messageId)
        const liveToken = this.getToken ? this.getToken() : null
        const authToken = overrideToken !== undefined
            ? (overrideToken ?? (liveToken ?? this.token))
            : (liveToken ?? this.token)
        if (authToken) {
            headers.set('authorization', `Bearer ${authToken}`)
        }
        const url = this.buildUrl(`/api/sessions/${encodeURIComponent(sessionId)}/generated-images/${encodeURIComponent(imageId)}`)
        let res = await fetchThroughAuthProxy(url, { headers })
        // Hub returns ETag + immutable Cache-Control (#927). Default fetch cache stores 200
        // responses so remounts avoid RPC; on 304 the body is empty — read from cache.
        if (res.status === 304) {
            res = await fetchThroughAuthProxy(url, { headers, cache: 'force-cache' })
        }
        if (res.status === 401 && attempt === 0 && this.onUnauthorized) {
            const refreshed = await this.onUnauthorized()
            if (refreshed) {
                this.token = refreshed
                return await this.getGeneratedImageBlob(sessionId, imageId, messageId, attempt + 1, refreshed)
            }
        }
        if (!res.ok) {
            throw new ApiError(`HTTP ${res.status}`, res.status, undefined, await res.text().catch(() => undefined))
        }
        return await res.blob()
    }

    async readSessionFile(sessionId: string, path: string, maxBytes?: number, offset?: number, signal?: AbortSignal): Promise<FileReadResponse> {
        const params = new URLSearchParams()
        params.set('path', path)
        if (maxBytes !== undefined) params.set('maxBytes', String(maxBytes))
        if (offset !== undefined) params.set('offset', String(offset))
        return await this.request<FileReadResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/file?${params.toString()}`, { signal })
    }

    async openSessionFileInEditor(sessionId: string, payload: EditorOpenRequest): Promise<EditorOpenResponse> {
        return await this.request<EditorOpenResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/editor-open`, {
            method: 'POST',
            body: JSON.stringify(payload)
        })
    }

    async listSessionDirectory(sessionId: string, path?: string): Promise<ListDirectoryResponse> {
        const params = new URLSearchParams()
        if (path) {
            params.set('path', path)
        }

        const qs = params.toString()
        return await this.request<ListDirectoryResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/directory${qs ? `?${qs}` : ''}`
        )
    }

    async uploadFile(sessionId: string, filename: string, content: string, mimeType: string): Promise<UploadFileResponse> {
        return await this.request<UploadFileResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/upload`, {
            method: 'POST',
            body: JSON.stringify({ filename, content, mimeType })
        })
    }

    async initChunkedUpload(
        sessionId: string,
        payload: InitChunkedUploadRequest,
        options?: { signal?: AbortSignal }
    ): Promise<InitChunkedUploadResponse> {
        return await this.request<InitChunkedUploadResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/uploads`, {
            method: 'POST',
            body: JSON.stringify(payload),
            signal: options?.signal
        })
    }

    async uploadFileChunk(
        sessionId: string,
        uploadId: string,
        index: number,
        chunk: Blob | ArrayBuffer | Uint8Array,
        options?: { signal?: AbortSignal }
    ): Promise<UploadChunkResponse> {
        return await this.request<UploadChunkResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/uploads/${encodeURIComponent(uploadId)}/chunk?index=${index}`,
            {
                method: 'POST',
                headers: { 'content-type': 'application/octet-stream' },
                body: chunk as BodyInit,
                signal: options?.signal
            }
        )
    }

    async finalizeChunkedUpload(
        sessionId: string,
        uploadId: string,
        options?: { signal?: AbortSignal }
    ): Promise<UploadFileResponse> {
        return await this.request<UploadFileResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/uploads/${encodeURIComponent(uploadId)}/finalize`,
            {
                method: 'POST',
                signal: options?.signal
            }
        )
    }

    async abortChunkedUpload(sessionId: string, uploadId: string): Promise<AbortChunkedUploadResponse> {
        return await this.request<AbortChunkedUploadResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/uploads/${encodeURIComponent(uploadId)}/abort`,
            {
                method: 'POST'
            }
        )
    }

    async deleteUploadFile(sessionId: string, path: string): Promise<DeleteUploadResponse> {
        return await this.request<DeleteUploadResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/upload/delete`, {
            method: 'POST',
            body: JSON.stringify({ path })
        })
    }

    async resumeSession(sessionId: string, opts?: { permissionMode?: string }): Promise<string> {
        const response = await this.request<{ sessionId: string }>(
            `/api/sessions/${encodeURIComponent(sessionId)}/resume`,
            {
                method: 'POST',
                ...(opts?.permissionMode !== undefined && {
                    body: JSON.stringify({ permissionMode: opts.permissionMode })
                })
            }
        )
        return response.sessionId
    }

    async getCursorChatStoreStatus(sessionId: string): Promise<CursorChatStoreStatus> {
        return await this.request<CursorChatStoreStatus>(
            `/api/sessions/${encodeURIComponent(sessionId)}/cursor-chat-store`
        )
    }

    async sendMessage(
        sessionId: string,
        text: string,
        localId?: string | null,
        attachments?: AttachmentMetadata[],
        scheduledAt?: number | null,
        deliveryMode?: MessageDeliveryMode,
    ): Promise<void> {
        // No explicit mode: the hub applies its follow-up default. Hubs that do
        // not advertise one reject `default`, so ask those to queue instead.
        const resolvedDeliveryMode = deliveryMode
            ?? (await this.hubSupportsFollowUpDefault() ? 'default' : 'queue')
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/messages`, {
            method: 'POST',
            body: JSON.stringify({
                text,
                localId: localId ?? undefined,
                attachments: attachments ?? undefined,
                scheduledAt: scheduledAt ?? undefined,
                deliveryMode: resolvedDeliveryMode,
            })
        })
    }

    async regenerateSessionTitle(sessionId: string): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/title-regeneration`, {
            method: 'POST'
        })
    }

    async getQueuedState(sessionId: string, localIds: string[]): Promise<QueuedStateResponse> {
        return await this.request<QueuedStateResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/messages/queued-state`,
            {
                method: 'POST',
                body: JSON.stringify({ localIds })
            }
        )
    }

    async cancelMessage(sessionId: string, messageId: string): Promise<CancelMessageResponse> {
        const response = await this.request(
            `/api/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}`,
            { method: 'DELETE' }
        )
        return response as CancelMessageResponse
    }

    async steerMessage(sessionId: string, messageId: string): Promise<SteerQueuedMessageResponse> {
        const response = await this.request(
            `/api/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}/steer`,
            { method: 'POST' }
        )
        return response as SteerQueuedMessageResponse
    }

    async startCodexQueuedMessage(sessionId: string, messageId: string): Promise<void> {
        await this.request(
            `/api/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}/start`,
            { method: 'POST' }
        )
    }

    async interruptMessage(sessionId: string, messageId: string): Promise<InterruptQueuedMessageResponse> {
        return await this.request<InterruptQueuedMessageResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}/interrupt`,
            { method: 'POST' }
        )
    }

    async retryIndeterminateMessage(sessionId: string, messageId: string): Promise<RetryIndeterminateMessageResponse> {
        return await this.request<RetryIndeterminateMessageResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}/retry`,
            { method: 'POST' }
        )
    }

    async abortSession(sessionId: string): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/abort`, {
            method: 'POST',
            body: JSON.stringify({})
        })
    }

    async clearConversation(sessionId: string): Promise<{ sessionId: string }> {
        return await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/clear`, { method: 'POST' })
    }

    async implementCodexPlan(sessionId: string, planId: string): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/codex/plan/implement`, {
            method: 'POST', body: JSON.stringify({ planId })
        })
    }
    async answerCodexAsyncQuestion(sessionId: string, questionId: string, answers: Record<string, { answers: string[] }>): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/codex/async-question/answer`, {
            method: 'POST', body: JSON.stringify({ questionId, answers })
        })
    }
    async dismissCodexAsyncQuestion(sessionId: string, questionId: string): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/codex/async-question/dismiss`, {
            method: 'POST', body: JSON.stringify({ questionId })
        })
    }

    async forkConversation(sessionId: string, messageLocalId?: string, latestCompleted = false, boundary?: ForkBoundary): Promise<{ sessionId: string }> {
        return await this.request<{ sessionId: string }>(
            `/api/sessions/${encodeURIComponent(sessionId)}/fork`,
            {
                method: 'POST',
                body: JSON.stringify({
                    ...(latestCompleted ? { latestCompleted: true } : {}),
                    ...(messageLocalId ? { messageLocalId } : {}),
                    ...(boundary ? { boundary } : {})
                })
            }
        )
    }

    async forkPreview(sessionId: string, intent: 'current' | 'message' | 'rewind', messageLocalId?: string): Promise<ForkPreviewResponse> {
        return await this.request<ForkPreviewResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/fork-preview`,
            {
                method: 'POST',
                body: JSON.stringify({ intent, ...(messageLocalId ? { messageLocalId } : {}) })
            }
        )
    }

    async rewindConversation(sessionId: string, messageLocalId: string, boundary?: ForkBoundary): Promise<{ success: true }> {
        return await this.request<{ success: true }>(
            `/api/sessions/${encodeURIComponent(sessionId)}/rewind`,
            {
                method: 'POST',
                body: JSON.stringify({ messageLocalId, ...(boundary ? { boundary } : {}) })
            }
        )
    }

    private async stopSession(sessionId: string, action: 'archive' | 'park'): Promise<void> {
        try {
            await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/${action}`, {
                method: 'POST',
                body: JSON.stringify(action === 'archive' ? { source: 'user' } : {})
            })
        } catch (error) {
            if (error instanceof ApiError) {
                const detail = parseErrorDisplay(error.body ?? '')
                if (detail) {
                    throw new ApiError(detail, error.status, error.code, error.body)
                }
            }
            throw error
        }
    }

    async archiveSession(sessionId: string): Promise<void> {
        await this.stopSession(sessionId, 'archive')
    }

    async parkSession(sessionId: string): Promise<void> {
        await this.stopSession(sessionId, 'park')
    }

    async acknowledgeModelError(sessionId: string, eventId: string): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/model-error/acknowledge`, {
            method: 'POST',
            body: JSON.stringify({ eventId })
        })
    }

    async bridgeModelError(sessionId: string, eventId: string): Promise<{ ok: boolean; reason?: string }> {
        const path = `/api/sessions/${encodeURIComponent(sessionId)}/model-error/bridge`
        const tryOnce = async (overrideToken: string | null): Promise<Response> => {
            const headers = new Headers({ 'content-type': 'application/json' })
            const liveToken = this.getToken ? this.getToken() : null
            const authToken = overrideToken ?? liveToken ?? this.token
            if (authToken) {
                headers.set('authorization', `Bearer ${authToken}`)
            }
            return fetchThroughAuthProxy(this.buildUrl(path), {
                method: 'POST',
                headers,
                body: JSON.stringify({ eventId })
            })
        }

        let res = await tryOnce(null)
        if (res.status === 401 && this.onUnauthorized) {
            const refreshed = await this.onUnauthorized()
            if (refreshed) {
                this.token = refreshed
                res = await tryOnce(refreshed)
            }
        }
        if (res.status === 401) {
            throw new Error('Session expired. Please sign in again.')
        }

        const text = await res.text()
        let body: { ok?: boolean; reason?: string; error?: string } | null = null
        try {
            body = text ? JSON.parse(text) as { ok?: boolean; reason?: string; error?: string } : null
        } catch {
            body = null
        }

        if (res.status === 409 && body && typeof body.ok === 'boolean') {
            return { ok: body.ok, reason: body.reason }
        }

        if (!res.ok) {
            const detail = body?.error ?? text
            throw new ApiError(
                `HTTP ${res.status} ${res.statusText}: ${body?.error ?? errorBodyForMessage(text, res.headers.get('content-type'))}`,
                res.status,
                undefined,
                detail || undefined
            )
        }

        // A 2xx that is not the hub's `{ ok }` envelope never reached the hub:
        // an auth gateway can answer with an HTML sign-in page at status 200.
        // Reporting ok:true there makes SessionChat latch the event as pending,
        // leaving "Bridging…" disabled forever while no CLI request was made.
        if (!body || typeof body.ok !== 'boolean') {
            throw new ApiError(
                `HTTP ${res.status} ${res.statusText}: unexpected bridge response`,
                res.status,
                undefined,
                text || undefined
            )
        }

        return { ok: body.ok, reason: body.reason }
    }

    async setModelErrorAutoBridge(sessionId: string, enabled: boolean): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/model-error/auto-bridge-setting`, {
            method: 'POST',
            body: JSON.stringify({ enabled })
        })
    }

    async reopenSession(sessionId: string): Promise<ReopenSessionResponse> {
        return await this.request<ReopenSessionResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/reopen`,
            { method: 'POST', body: JSON.stringify({}) }
        )
    }

    /**
     * Migrate a legacy stream-json Cursor session to ACP. See tiann/hapi#824.
     *
     * Refusals (e.g. running session, missing on-disk store, target collision)
     * are returned as structured `{ok: false, reason, message}` outcomes
     * rather than thrown - the UI surfaces the reason to the operator and the
     * underlying state on disk is unchanged.
     *
     * 401s trigger the same onUnauthorized refresh path as the shared
     * `request()` helper so an expired JWT silently re-auths instead of
     * hard-failing the migration dialog (Codex review #34 P2).
     */
    async migrateCursorSessionToAcp(sessionId: string, body: CursorMigrateToAcpRequest = {}): Promise<CursorMigrateOutcome> {
        const path = `/api/sessions/${encodeURIComponent(sessionId)}/migrate-to-acp`
        const tryOnce = async (overrideToken: string | null): Promise<Response> => {
            const headers = new Headers({ 'content-type': 'application/json' })
            const liveToken = this.getToken ? this.getToken() : null
            const authToken = overrideToken ?? liveToken ?? this.token
            if (authToken) {
                headers.set('authorization', `Bearer ${authToken}`)
            }
            return fetchThroughAuthProxy(this.buildUrl(path), { method: 'POST', headers, body: JSON.stringify(body) })
        }

        let res = await tryOnce(null)
        if (res.status === 401 && this.onUnauthorized) {
            const refreshed = await this.onUnauthorized()
            if (refreshed) {
                this.token = refreshed
                res = await tryOnce(refreshed)
            }
        }
        if (res.status === 401) {
            throw new Error('Session expired. Please sign in again.')
        }
        const text = await res.text()
        let parsed: CursorMigrateOutcome | null = null
        try {
            parsed = text ? JSON.parse(text) as CursorMigrateOutcome : null
        } catch {
            parsed = null
        }
        if (parsed && typeof parsed === 'object' && 'ok' in parsed) {
            return parsed
        }
        throw new Error(`HTTP ${res.status} ${res.statusText}: ${errorBodyForMessage(text, res.headers.get('content-type'))}`)
    }

    async switchSession(sessionId: string): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/switch`, {
            method: 'POST',
            body: JSON.stringify({})
        })
    }

    async setPermissionMode(sessionId: string, mode: PermissionMode): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/permission-mode`, {
            method: 'POST',
            body: JSON.stringify({ mode })
        })
    }

    async setCollaborationMode(sessionId: string, mode: CodexCollaborationMode): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/collaboration-mode`, {
            method: 'POST',
            body: JSON.stringify({ mode })
        })
    }

    async setModel(
        sessionId: string,
        model: { provider: string; modelId: string } | string | null,
        options?: { effort: string | null }
    ): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/model`, {
            method: 'POST',
            body: JSON.stringify(options ? { model, effort: options.effort } : { model })
        })
    }

    async setModelReasoningEffort(sessionId: string, modelReasoningEffort: string | null): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/model-reasoning-effort`, {
            method: 'POST',
            body: JSON.stringify({ modelReasoningEffort })
        })
    }

    async setEffort(sessionId: string, effort: string | null): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/effort`, {
            method: 'POST',
            body: JSON.stringify({ effort })
        })
    }

    async setServiceTier(sessionId: string, serviceTier: string | null): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/service-tier`, {
            method: 'POST',
            body: JSON.stringify({ serviceTier })
        })
    }

    async approvePermission(
        sessionId: string,
        requestId: string,
        modeOrOptions?: 'default' | 'acceptEdits' | 'auto' | 'bypassPermissions' | 'plan' | {
            mode?: 'default' | 'acceptEdits' | 'auto' | 'bypassPermissions' | 'plan'
            allowTools?: string[]
            decision?: 'approved' | 'approved_for_session' | 'denied' | 'abort'
            answers?: Record<string, string[]> | Record<string, { answers: string[] }>
        }
    ): Promise<void> {
        const body = typeof modeOrOptions === 'string' || modeOrOptions === undefined
            ? { mode: modeOrOptions }
            : modeOrOptions
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/permissions/${encodeURIComponent(requestId)}/approve`, {
            method: 'POST',
            body: JSON.stringify(body)
        })
    }

    async denyPermission(
        sessionId: string,
        requestId: string,
        options?: {
            decision?: 'approved' | 'approved_for_session' | 'denied' | 'abort'
        }
    ): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/permissions/${encodeURIComponent(requestId)}/deny`, {
            method: 'POST',
            body: JSON.stringify(options ?? {})
        })
    }

    async getMachines(signal?: AbortSignal): Promise<MachinesResponse> {
        return await this.request<MachinesResponse>('/api/machines', { signal, cache: 'no-store' })
    }

    async getMachineOrder(signal?: AbortSignal): Promise<{ machineIds: string[] }> {
        return await this.request('/api/machine-order', { signal })
    }

    async saveMachineOrder(machineIds: string[]): Promise<void> {
        await this.requestResponse('/api/machine-order', {
            method: 'PUT',
            body: JSON.stringify({ machineIds })
        })
    }

    async getProjectMachineLabels(signal?: AbortSignal): Promise<Record<string, string>> {
        const { machines } = await this.request<{ machines: { machineId: string; machine: string }[] }>(
            '/api/project-preferences/inventory?checkFolders=false', { signal }
        )
        return Object.fromEntries(machines
            .filter(({ machineId, machine }) => machine && machine !== machineId)
            .map(({ machineId, machine }) => [machineId, machine]))
    }

    async getProjectPreferences(): Promise<{ projects: ProjectPreference[] }> {
        return await this.request('/api/project-preferences')
    }

    async saveProjectPreferences(projects: ProjectPreference[]): Promise<{ projects: ProjectPreference[] }> {
        return await this.request('/api/project-preferences', { method: 'PUT', body: JSON.stringify(projects) })
    }

    async previewProjectDeletion(project: ProjectIdentity, signal?: AbortSignal): Promise<ProjectDeletionPreview> {
        return await this.request('/api/project-preferences/delete-preview', {
            method: 'POST', body: JSON.stringify(project), signal,
        })
    }

    async deleteProject(project: ProjectIdentity, revision: string): Promise<{ projects: ProjectPreference[]; deletedSessionIds: string[] }> {
        return await this.request('/api/project-preferences/project', {
            method: 'DELETE', body: JSON.stringify({ ...project, revision }),
        })
    }

    async getModelPreferences(): Promise<{ preferences: ModelPreference[]; agentOrder: AgentFlavor[] }> {
        return await this.request('/api/model-preferences')
    }

    async saveModelPreference(preference: ModelPreference): Promise<{ preference: ModelPreference }> {
        return await this.request('/api/model-preferences', {
            method: 'PUT',
            body: JSON.stringify(preference)
        })
    }

    async reorderAgents(agents: AgentFlavor[]): Promise<{ agentOrder: AgentFlavor[] }> {
        return await this.request('/api/model-preferences/agent-order', { method: 'PUT', body: JSON.stringify({ agents }) })
    }

    async reorderModelPreferences(agent: AgentFlavor, modelIds: string[]): Promise<{ preferences: ModelPreference[] }> {
        return await this.request('/api/model-preferences/order', { method: 'PUT', body: JSON.stringify({ agent, modelIds }) })
    }

    async getQuotas(): Promise<QuotasResponse> {
        return await this.request<QuotasResponse>('/api/quotas')
    }

    /** Pass an empty string to clear the custom name and fall back to the hostname. */
    async renameMachine(machineId: string, displayName: string): Promise<void> {
        await this.request(`/api/machines/${encodeURIComponent(machineId)}`, {
            method: 'PATCH',
            body: JSON.stringify({ displayName })
        })
    }

    async getSqliteStorageUsage(): Promise<SqliteStorageUsageResponse> {
        return await this.request<SqliteStorageUsageResponse>('/api/storage/sqlite')
    }

    async getHubSettings(): Promise<HubSettingsResponse> {
        const settings = await this.request<HubSettingsResponse>('/api/hub-settings')
        this.followUpDefaultSupport = Promise.resolve(settings.followUpDefault !== undefined)
        return settings
    }

    /** Hubs before the follow-up default omit `followUpDefault` and reject `deliveryMode: 'default'`. */
    private hubSupportsFollowUpDefault(): Promise<boolean> {
        if (this.followUpDefaultSupport) return this.followUpDefaultSupport
        const probe: Promise<boolean> = this.getHubSettings()
            .then((settings) => settings.followUpDefault !== undefined)
            .catch(() => {
                // Another settings read may have succeeded meanwhile; use it.
                if (this.followUpDefaultSupport !== probe) return this.followUpDefaultSupport ?? false
                // Queue this send; ask again on the next one.
                this.followUpDefaultSupport = null
                return false
            })
        this.followUpDefaultSupport = probe
        return probe
    }

    async updateHubSettings(settings: UpdateHubSettingsRequest): Promise<HubSettingsResponse> {
        return await this.request<HubSettingsResponse>('/api/hub-settings', {
            method: 'PUT',
            body: JSON.stringify(settings)
        })
    }

    async getWorkspacePins(): Promise<WorkspacePinsResponse> {
        return await this.request<WorkspacePinsResponse>('/api/workspace-pins')
    }

    async updateWorkspacePins(settings: UpdateWorkspacePinsRequest): Promise<WorkspacePinsResponse> {
        return await this.request<WorkspacePinsResponse>('/api/workspace-pins', {
            method: 'PUT',
            body: JSON.stringify(settings)
        })
    }

    async getPopularModels(): Promise<PopularModelsResponse> {
        return this.request('/api/usage/popular-models')
    }

    async getUsageSummary(
        range: '7d' | '30d' | 'all' = '7d',
        timeZone: string = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    ): Promise<UsageSummaryResponse> {
        const params = new URLSearchParams({
            range,
            timeZone
        })
        return await this.request<UsageSummaryResponse>(`/api/usage/summary?${params.toString()}`)
    }

    async getMachineAgentQuotas(machineId: string, refresh?: boolean): Promise<AgentQuotasResponse> {
        return await this.request<AgentQuotasResponse>(
            `/api/machines/${encodeURIComponent(machineId)}/agent-quotas${refresh ? '?refresh=1' : ''}`
        )
    }

    async restartMachineRunner(machineId: string): Promise<{ message: string }> {
        return await this.request<{ message: string }>(
            `/api/machines/${encodeURIComponent(machineId)}/restart-runner`,
            { method: 'POST', body: '{}' }
        )
    }

    async getMachineGitBranch(machineId: string, path: string): Promise<GitCommandResponse> {
        return await this.request<GitCommandResponse>(`/api/machines/${encodeURIComponent(machineId)}/git-branch`, {
            method: 'POST',
            body: JSON.stringify({ path })
        })
    }

    async listMachineDirectory(
        machineId: string,
        path: string,
        options?: { includeHidden?: boolean }
    ): Promise<MachineListDirectoryResponse> {
        return await this.request<MachineListDirectoryResponse>(
            `/api/machines/${encodeURIComponent(machineId)}/list-directory`,
            {
                method: 'POST',
                body: JSON.stringify({ path, includeHidden: options?.includeHidden === true })
            }
        )
    }

    async getMachineAgentAvailability(machineId: string): Promise<AgentAvailabilityResponse> {
        return await this.request<AgentAvailabilityResponse>(
            `/api/machines/${encodeURIComponent(machineId)}/agent-availability`
        )
    }

    async checkMachinePathsExists(
        machineId: string,
        paths: string[]
    ): Promise<MachinePathsExistsResponse> {
        return await this.request<MachinePathsExistsResponse>(
            `/api/machines/${encodeURIComponent(machineId)}/paths/exists`,
            {
                method: 'POST',
                body: JSON.stringify({ paths })
            }
        )
    }

    async getReviewReport(id: string): Promise<ReviewReport> {
        return this.request(`/api/sessions/${encodeURIComponent(id)}/review-report`)
    }

    async decideReviewFinding(id: string, input: ReviewDecision): Promise<ReviewReport> {
        return this.request(`/api/sessions/${encodeURIComponent(id)}/review-report/decision`, {
            method: 'POST', body: JSON.stringify(input),
        })
    }

    async sendReviewFixes(id: string, version: number): Promise<ReviewReport> {
        return this.request(`/api/sessions/${encodeURIComponent(id)}/review-report/handoff`, {
            method: 'POST', body: JSON.stringify({ version }),
        })
    }

    async launchProjectReview(sessionId: string, input: ProjectReview): Promise<ProjectReviewResult> {
        return this.request(`/api/sessions/${encodeURIComponent(sessionId)}/project-review`, {
            method: 'POST', body: JSON.stringify(input),
        })
    }

    async launchSession(machineId: string, input: LaunchSessionRequest): Promise<LaunchSessionResult> {
        return this.request(`/api/machines/${encodeURIComponent(machineId)}/launch`, {
            method: 'POST', body: JSON.stringify(input),
        })
    }

    async spawnSession(
        machineId: string,
        directory: string,
        agent?: AgentFlavor,
        model?: string,
        modelReasoningEffort?: string,
        yolo?: boolean,
        sessionType?: 'simple' | 'worktree',
        worktreeName?: string,
        effort?: string,
        permissionMode?: PermissionMode,
        serviceTier?: CodexServiceTier,
        collaborationMode?: CodexCollaborationMode,
        copilotAgentMode?: CopilotAgentMode,
        startingMode?: 'remote' | 'pty',
        groupId?: string,
        muted?: boolean
    ): Promise<SpawnResponse> {
        return await this.request<SpawnResponse>(`/api/machines/${encodeURIComponent(machineId)}/spawn`, {
            method: 'POST',
            body: JSON.stringify({
                directory,
                agent,
                model,
                modelReasoningEffort,
                yolo,
                sessionType,
                worktreeName,
                effort,
                permissionMode,
                serviceTier,
                collaborationMode,
                copilotAgentMode,
                startingMode,
                groupId,
                muted
            })
        })
    }

    async getMachineAgyModels(
        machineId: string,
        options?: { refresh?: boolean }
    ): Promise<AgyModelsResponse> {
        // Without `refresh` the machine may answer from its cached catalog.
        const query = options?.refresh ? '?refresh=true' : ''
        return await this.request<AgyModelsResponse>(
            `/api/machines/${encodeURIComponent(machineId)}/agy-models${query}`
        )
    }

    async getMachineClaudeModels(machineId: string): Promise<ClaudeModelsResponse> {
        return await this.request<ClaudeModelsResponse>(
            `/api/machines/${encodeURIComponent(machineId)}/claude-models`
        )
    }

    async getMachineDshModels(machineId: string): Promise<DshModelsResponse> {
        return await this.request<DshModelsResponse>(
            `/api/machines/${encodeURIComponent(machineId)}/dsh-models`
        )
    }

    async getMachinePiModels(machineId: string): Promise<PiModelsResponse> {
        return await this.request<PiModelsResponse>(
            `/api/machines/${encodeURIComponent(machineId)}/pi-models`
        )
    }

    async getMachineCodexModels(machineId: string): Promise<CodexModelsResponse> {
        return await this.request<CodexModelsResponse>(
            `/api/machines/${encodeURIComponent(machineId)}/codex-models`,
            { signal: AbortSignal.timeout(15_000) }
        )
    }

    async getSessionCodexModels(sessionId: string): Promise<CodexModelsResponse> {
        return await this.request<CodexModelsResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/codex-models`,
            { signal: AbortSignal.timeout(15_000) }
        )
    }

    async getSessionOpencodeModels(sessionId: string): Promise<OpencodeModelsResponse> {
        return await this.request<OpencodeModelsResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/opencode-models`,
            { cache: 'no-store' }
        )
    }

    async getSessionOpencodeReasoningEffortOptions(sessionId: string): Promise<OpencodeReasoningEffortResponse> {
        return await this.request<OpencodeReasoningEffortResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/opencode-reasoning-effort-options`
        )
    }

    async getSessionCursorModels(sessionId: string): Promise<CursorModelsResponse> {
        return await this.request<CursorModelsResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/cursor-models`
        )
    }

    /** Generic Pi session endpoint — replaces per-method wrappers. */
    async callPiEndpoint<T = unknown>(sessionId: string, path: string, init?: RequestInit): Promise<T> {
        return await this.request<T>(
            `/api/sessions/${encodeURIComponent(sessionId)}/pi-${path}`,
            init
        )
    }

    async getMachineCursorModels(
        machineId: string,
        options?: { refresh?: boolean }
    ): Promise<CursorModelsResponse> {
        const query = options?.refresh ? '?refresh=true' : ''
        return await this.request<CursorModelsResponse>(
            `/api/machines/${encodeURIComponent(machineId)}/cursor-models${query}`
        )
    }

    async getMachineOpencodeModelsForCwd(machineId: string, cwd: string): Promise<OpencodeModelsResponse> {
        return await this.request<OpencodeModelsResponse>(
            `/api/machines/${encodeURIComponent(machineId)}/opencode-models?cwd=${encodeURIComponent(cwd)}`,
            { cache: 'no-store' }
        )
    }

    async getMachineOpencodeModelVariants(machineId: string, cwd?: string | null): Promise<OpencodeModelVariantsResponse> {
        return await this.request<OpencodeModelVariantsResponse>(
            `/api/machines/${encodeURIComponent(machineId)}/opencode-model-variants${cwd ? `?cwd=${encodeURIComponent(cwd)}` : ''}`
        )
    }

    async getMachineGrokModelsForCwd(machineId: string, cwd: string): Promise<GrokModelsResponse> {
        return await this.request<GrokModelsResponse>(
            `/api/machines/${encodeURIComponent(machineId)}/grok-models?cwd=${encodeURIComponent(cwd)}`
        )
    }

    async getMachineCopilotModelsForCwd(machineId: string, cwd: string): Promise<CopilotModelsResponse> {
        return await this.request<CopilotModelsResponse>(
            `/api/machines/${encodeURIComponent(machineId)}/copilot-models?cwd=${encodeURIComponent(cwd)}`
        )
    }

    async getMachineKimiModelsForCwd(machineId: string, cwd: string): Promise<KimiModelsResponse> {
        return await this.request<KimiModelsResponse>(
            `/api/machines/${encodeURIComponent(machineId)}/kimi-models?cwd=${encodeURIComponent(cwd)}`
        )
    }

    async getSessionKimiModels(sessionId: string): Promise<KimiModelsResponse> {
        return await this.request<KimiModelsResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/kimi-models`
        )
    }

    async getSessionMinimaxModels(sessionId: string): Promise<MinimaxModelsResponse> {
        return await this.request<MinimaxModelsResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/minimax-models`
        )
    }

    async getSessionDshModels(sessionId: string): Promise<DshModelsResponse> {
        return await this.request<DshModelsResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/dsh-models`
        )
    }

    async getSessionGrokModels(sessionId: string): Promise<GrokModelsResponse> {
        return await this.request<GrokModelsResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/grok-models`
        )
    }

    async getSessionCopilotModels(sessionId: string): Promise<CopilotModelsResponse> {
        return await this.request<CopilotModelsResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/copilot-models`
        )
    }

    async setCopilotAgentMode(sessionId: string, mode: CopilotAgentMode): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/copilot-agent-mode`, {
            method: 'POST',
            body: JSON.stringify({ mode })
        })
    }

    async getSessionCopilotReasoningEffortOptions(sessionId: string): Promise<CopilotReasoningEffortResponse> {
        return await this.request<CopilotReasoningEffortResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/copilot-reasoning-effort-options`
        )
    }

    async getSessionKimiReasoningEffortOptions(sessionId: string): Promise<KimiReasoningEffortResponse> {
        return await this.request<KimiReasoningEffortResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/kimi-reasoning-effort-options`
        )
    }

    async getSessionGrokReasoningEffortOptions(sessionId: string): Promise<GrokReasoningEffortResponse> {
        return await this.request<GrokReasoningEffortResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/grok-reasoning-effort-options`
        )
    }

    async getSlashCommands(sessionId: string): Promise<SlashCommandsResponse> {
        return await this.request<SlashCommandsResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/slash-commands`
        )
    }

    async getSkills(sessionId: string): Promise<SkillsResponse> {
        return await this.request<SkillsResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/skills`
        )
    }

    async setSessionMuted(sessionId: string, muted: boolean): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/mute`, {
            method: 'PUT', body: JSON.stringify({ muted })
        })
    }

    async setSessionAgentCloseProtected(sessionId: string, protectedFromAgent: boolean): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/agent-close-protection`, {
            method: 'PUT', body: JSON.stringify({ protected: protectedFromAgent })
        })
    }

    async renameSession(sessionId: string, name: string): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}`, {
            method: 'PATCH',
            body: JSON.stringify({ name })
        })
    }

    async setSessionTranslateInput(sessionId: string, enabled: boolean): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}`, {
            method: 'PATCH',
            body: JSON.stringify({ translateInput: enabled })
        })
    }

    async getFeatures(): Promise<{
        githubPrAwareness: { enabled: boolean; source: 'env' | 'file' | 'default' }
        prChipDisplay: import('@hapi/protocol').PrChipDisplayProfile
        inputTranslation?: { available: boolean }
    }> {
        return await this.request('/api/features')
    }

    async patchFeatures(patch: { githubPrAwareness?: boolean }): Promise<{
        githubPrAwareness: { enabled: boolean; source: 'env' | 'file' | 'default' }
        prChipDisplay: import('@hapi/protocol').PrChipDisplayProfile
        inputTranslation?: { available: boolean }
    }> {
        return await this.request('/api/features', {
            method: 'PATCH',
            body: JSON.stringify(patch)
        })
    }

    async setSessionExternalRefs(
        sessionId: string,
        externalRefs: import('@/types/api').ExternalRef[]
    ): Promise<{ ok: true; externalRefs: import('@/types/api').ExternalRef[] }> {
        return await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/external-refs`, {
            method: 'PUT',
            body: JSON.stringify({ externalRefs })
        })
    }

    async upsertSessionExternalRef(
        sessionId: string,
        ref: import('@/types/api').ExternalRef
    ): Promise<{ ok: true; externalRefs: import('@/types/api').ExternalRef[] }> {
        return await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/external-refs/upsert`, {
            method: 'POST',
            body: JSON.stringify({ ref })
        })
    }

    async removePrimarySessionExternalRef(
        sessionId: string
    ): Promise<{ ok: true; externalRefs: import('@/types/api').ExternalRef[] }> {
        return await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/external-refs/remove-primary`, {
            method: 'POST'
        })
    }

    async suggestSessionTitle(sessionId: string): Promise<SessionTitleSuggestionResponse> {
        return await this.request<SessionTitleSuggestionResponse>(
            `/api/sessions/${encodeURIComponent(sessionId)}/title-suggestion`,
            { method: 'POST' }
        )
    }

    async updateSessionSummary(sessionId: string, text: string): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/summary`, {
            method: 'PATCH',
            body: JSON.stringify({ text })
        })
    }

    async setSessionPinMode(sessionId: string, mode: 'none' | 'project' | 'global'): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/pin`, {
            method: 'PUT',
            body: JSON.stringify({ mode })
        })
    }

    /** #1717: manually mark a blocked session as not blocked, with a rationale. */
    async acknowledgeSessionBlocked(
        sessionId: string,
        reason: string,
        observed?: { at: number; key: string }
    ): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/blocked-ack`, {
            method: 'PUT',
            body: JSON.stringify(observed === undefined
                ? { reason }
                : { reason, observedAt: observed.at, observedKey: observed.key })
        })
    }

    async clearStaleSessionJob(sessionId: string, job: AttachedJob): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}/jobs/${encodeURIComponent(job.key)}/clear-stale`, {
            method: 'POST', body: JSON.stringify({ runId: job.runId, startedAt: job.startedAt, heartbeatAt: job.heartbeatAt })
        })
    }

    async deleteSession(sessionId: string): Promise<void> {
        await this.request(`/api/sessions/${encodeURIComponent(sessionId)}`, {
            method: 'DELETE'
        })
    }

    /*
     * Scratchlist v2 (tiann/hapi#893).
     *
     * The hub is the durable store; localStorage is demoted to an
     * offline cache. Mutations return the canonical entry so optimistic
     * updates can reconcile with the hub-stamped `updatedAt`.
     */

    async getScratchlist(sessionId: string): Promise<{
        entries: Array<{
            entryId: string
            text: string
            createdAt: number
            updatedAt: number
            attachments: import('@hapi/protocol').ScratchlistAttachmentMetadata[]
        }>
    }> {
        return await this.request(
            `/api/sessions/${encodeURIComponent(sessionId)}/scratchlist`
        )
    }

    async uploadScratchlistAttachment(
        sessionId: string,
        filename: string,
        content: string,
        mimeType: string
    ): Promise<{
        success: boolean
        attachment?: import('@hapi/protocol').ScratchlistAttachmentMetadata
        error?: string
        code?: string
    }> {
        return await this.request(
            `/api/sessions/${encodeURIComponent(sessionId)}/scratchlist/upload`,
            {
                method: 'POST',
                body: JSON.stringify({ filename, content, mimeType })
            }
        )
    }

    async fetchScratchlistAttachmentBlob(sessionId: string, attachmentId: string): Promise<Blob> {
        const headers = new Headers()
        const liveToken = this.getToken ? this.getToken() : null
        const authToken = liveToken ?? this.token
        if (authToken) {
            headers.set('authorization', `Bearer ${authToken}`)
        }
        const response = await fetchThroughAuthProxy(
            this.buildUrl(
                `/api/sessions/${encodeURIComponent(sessionId)}/scratchlist/attachments/${encodeURIComponent(attachmentId)}`
            ),
            { headers }
        )
        if (!response.ok) {
            throw new ApiError(`Failed to fetch scratchlist attachment (${response.status})`, response.status)
        }
        return await response.blob()
    }

    async deleteScratchlistAttachment(sessionId: string, attachmentId: string): Promise<void> {
        await this.request(
            `/api/sessions/${encodeURIComponent(sessionId)}/scratchlist/attachments/${encodeURIComponent(attachmentId)}`,
            { method: 'DELETE' }
        )
    }

    async createScratchlistEntry(
        sessionId: string,
        body: {
            text: string
            entryId?: string
            createdAt?: number
            attachments?: import('@hapi/protocol').ScratchlistAttachmentMetadata[]
        }
    ): Promise<{
        entry: {
            entryId: string
            text: string
            createdAt: number
            updatedAt: number
            attachments: import('@hapi/protocol').ScratchlistAttachmentMetadata[]
        }
    }> {
        return await this.request(
            `/api/sessions/${encodeURIComponent(sessionId)}/scratchlist`,
            {
                method: 'POST',
                body: JSON.stringify(body)
            }
        )
    }

    async updateScratchlistEntry(
        sessionId: string,
        entryId: string,
        text: string
    ): Promise<{
        entry: {
            entryId: string
            text: string
            createdAt: number
            updatedAt: number
            attachments: import('@hapi/protocol').ScratchlistAttachmentMetadata[]
        }
    }> {
        return await this.request(
            `/api/sessions/${encodeURIComponent(sessionId)}/scratchlist/${encodeURIComponent(entryId)}`,
            {
                method: 'PUT',
                body: JSON.stringify({ text })
            }
        )
    }

    async deleteScratchlistEntry(sessionId: string, entryId: string): Promise<void> {
        await this.request(
            `/api/sessions/${encodeURIComponent(sessionId)}/scratchlist/${encodeURIComponent(entryId)}`,
            { method: 'DELETE' }
        )
    }

    async fetchVoiceToken(options?: { customAgentId?: string; customApiKey?: string; voiceId?: string }): Promise<{
        allowed: boolean
        token?: string
        agentId?: string
        error?: string
    }> {
        return await this.request('/api/voice/token', {
            method: 'POST',
            body: JSON.stringify(options || {})
        })
    }

    async fetchVoices(): Promise<{ voices: Array<{ id: string; name: string; previewUrl: string; category: string }> }> {
        return await this.request('/api/voice/voices')
    }

    async sendVoiceTelemetry(event: {
        stage: string
        message: string
        sessionId?: string
        voiceId?: string
        language?: string
        details?: Record<string, unknown>
    }): Promise<void> {
        await this.request('/api/voice/telemetry', {
            method: 'POST',
            body: JSON.stringify(event)
        })
    }

    /** Return the current auth token (for WebSocket query-param auth). */
    getAuthToken(): string | null {
        return this.getToken ? this.getToken() : this.token
    }

    async fetchVoiceBackend(): Promise<{ backend: string | null; backends: string[] }> {
        return await this.request('/api/voice/backend')
    }

    async fetchTranscriptionProviders(): Promise<{ providers: TranscriptionProviderInfo[] }> {
        return await this.request('/api/voice/transcription/providers')
    }

    async fetchTranscriptionCredentials(): Promise<TranscriptionCredentialStatus> {
        return await this.request('/api/voice/transcription/credentials')
    }

    async updateTranscriptionCredentials(
        update: TranscriptionCredentialsUpdate
    ): Promise<TranscriptionCredentialStatus> {
        return await this.request('/api/voice/transcription/credentials', {
            method: 'PUT',
            body: JSON.stringify(update),
        })
    }

    async fetchGithubCredential(): Promise<GithubCredentialStatus> {
        return await this.request('/api/settings/github-credential')
    }

    async setGithubCredential(token: string, expectedRevision: number): Promise<GithubCredentialStatus> {
        return await this.requestCredential('/api/settings/github-credential', {
            method: 'PUT',
            body: JSON.stringify({ token, expectedRevision }),
        })
    }

    async clearGithubCredential(expectedRevision: number): Promise<GithubCredentialStatus> {
        // Unlike setGithubCredential, this carries no body at all -- the PAT stays on the hub,
        // never sent back in this request -- so it has nothing fetchCredentialThroughAuthProxy
        // protects and belongs on the ordinary path like every other write.
        return await this.request(`/api/settings/github-credential?expectedRevision=${expectedRevision}`, {
            method: 'DELETE',
        })
    }

    async recheckGithubCredential(): Promise<GithubCredentialStatus> {
        // Same reasoning as clearGithubCredential: no body, nothing the PAT guard protects here
        // -- this re-validates whatever token is already stored server-side.
        return await this.request('/api/settings/github-credential/recheck', {
            method: 'POST',
        })
    }

    async transcribeVoice(options: {
        file: File
        provider: TranscriptionProvider
        mode: TranscriptionMode
        language?: string
    }): Promise<{ text: string; language?: string }> {
        const form = new FormData()
        form.set('file', options.file)
        form.set('provider', options.provider)
        form.set('mode', options.mode)
        if (options.language) form.set('language', options.language)
        return await this.request('/api/voice/transcription', { method: 'POST', body: form })
    }

    async fetchRealtimeTranscriptionToken(
        provider: 'openai' | 'elevenlabs' | 'deepgram',
        language?: string,
        signal?: AbortSignal
    ): Promise<{ token: string }> {
        return await this.request('/api/voice/transcription/realtime-token', {
            method: 'POST',
            signal,
            body: JSON.stringify({ provider, language })
        })
    }

    async fetchQwenToken(): Promise<{
        allowed: boolean
        wsUrl?: string
        error?: string
    }> {
        return await this.request('/api/voice/qwen-token', {
            method: 'POST',
            body: JSON.stringify({})
        })
    }

    async fetchGeminiToken(): Promise<{
        allowed: boolean
        apiKey?: string
        wsUrl?: string
        baseUrl?: string
        error?: string
    }> {
        return await this.request('/api/voice/gemini-token', {
            method: 'POST',
            body: JSON.stringify({})
        })
    }
}
