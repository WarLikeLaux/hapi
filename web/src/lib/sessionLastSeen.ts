import { randomId } from '@/lib/randomId'
import { useSyncExternalStore } from 'react'
import { EMPTY_READ_STATE, mergeReadState, type SessionReadState, type SessionReadStateRequest } from '@hapi/protocol'

type SessionInput = {
    id: string; contentRevision?: number; readState?: SessionReadState; active?: boolean; thinking?: boolean
    lastAgentMessageAt?: number; updatedAt?: number
    metadata?: { muted?: boolean; readThrough?: number } | null
}
type ReadRequest = Extract<SessionReadStateRequest, { type: 'read' }>
type Pending = { id: string; request: SessionReadStateRequest; onUnreadConflict?: ReadRequest; manualReadFrom?: number }
type Entry = { server: SessionReadState; pending?: Pending; legacyMigrated?: boolean }
type Store = Record<string, Entry>
type Sender = (id: string, request: SessionReadStateRequest) => Promise<{ readState: SessionReadState }>
const CHANGE_EVENT = 'hapi.sessionReadState.changed'
const PREFIX = 'hapi.sessionReadState.v1:'
const tailFollowers = new Map<string, number>()
let scope = 'unconfigured'
let sender: Sender | null = null
let changeVersion = 0
let running = false
let retry: ReturnType<typeof setTimeout> | undefined
let cachedStore: { key: string; raw: string | null; value: Store } | undefined
let trustCache = false
function trustUntilNextCheckpoint(): void {
    if (trustCache) return
    trustCache = true
    queueMicrotask(() => { trustCache = false })
}

function readStore(key = scope, refresh = false): Store {
    if (!refresh && trustCache && cachedStore?.key === key) return cachedStore.value
    try {
        const raw = localStorage.getItem(PREFIX + key)
        trustUntilNextCheckpoint()
        if (cachedStore?.key === key && cachedStore.raw === raw) return cachedStore.value
        const value: unknown = JSON.parse(raw ?? '{}')
        const store = value && typeof value === 'object' && !Array.isArray(value) ? value as Store : {}
        cachedStore = { key, raw, value: store }
        return store
    } catch { return {} }
}
// Writers replace entries in this shallow copy; entries that need nested
// mutation are copied separately before persistence.
function writableStore(key = scope): Store { return { ...readStore(key, true) } }
function save(store: Store, key = scope): boolean {
    try {
        const raw = JSON.stringify(store)
        localStorage.setItem(PREFIX + key, raw)
        cachedStore = { key, raw, value: store }
        return true
    } catch { return false }
}
function notify(): void {
    changeVersion += 1
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGE_EVENT))
}
function effective(entry?: Entry, incoming?: SessionReadState): SessionReadState {
    const pending = entry?.pending?.request
    const state = mergeReadState(entry?.server, incoming) ?? EMPTY_READ_STATE
    if (!pending) return state
    return {
        ...state,
        readRevision: pending.type === 'read' ? Math.max(state.readRevision, pending.readRevision) : state.readRevision,
        manualUnread: pending.expectedVersion === state.version ? pending.type === 'unread' : state.manualUnread
    }
}

/** Scope includes the authenticated namespace; never re-use another hub's outbox. */
export function configureSessionReadState(key: string, send: Sender): () => void {
    scope = key
    cachedStore = undefined
    trustCache = false
    sender = send
    cachedStore = undefined
    notify()
    void flushSessionReadState()
    const retryNow = () => { void flushSessionReadState() }
    window.addEventListener('online', retryNow)
    window.addEventListener('focus', retryNow)
    return () => {
        window.removeEventListener('online', retryNow)
        window.removeEventListener('focus', retryNow)
        if (sender === send) { sender = null; clearTimeout(retry) }
    }
}

/** Durable operations survive refresh/offline. A stale request is never rebased
 * onto a newer manual choice; only a new viewing action can clear that choice. */
export async function flushSessionReadState(): Promise<void> {
    if (running || !sender) return
    running = true
    const key = scope
    const send = sender
    let failed = false
    try {
        for (const id of Object.keys(readStore(key, true))) {
            if (sender !== send || scope !== key) break
            // A user or another tab may replace this operation while an
            // earlier session awaits the Hub. Only send the current intent.
            const entry = readStore(key, true)[id]
            const pending = entry?.pending
            if (!pending) continue
            try {
                const response = await send(id, pending.request)
                const store = writableStore(key)
                const current = structuredClone(store[id] ?? entry)
                current.server = mergeReadState(current.server, response.readState)!
                if (current.pending?.manualReadFrom !== undefined && pending.request.type === 'read'
                    && response.readState.manualUnread && response.readState.version === current.server.version
                    && response.readState.version === current.pending.request.expectedVersion + 1
                    && response.readState.readRevision > current.pending.manualReadFrom) {
                    // The single intervening write advanced the watermark without
                    // changing the manual flag the newer read intended to clear.
                    current.pending = {
                        ...current.pending, id: randomId(), manualReadFrom: response.readState.readRevision,
                        request: { ...current.pending.request, expectedVersion: response.readState.version }
                    }
                } else if (current.pending?.id === pending.id) delete current.pending
                else if (current.pending?.request.expectedVersion === pending.request.expectedVersion
                    && response.readState.version <= pending.request.expectedVersion + 1
                    && response.readState.manualUnread === (pending.request.type === 'unread')) {
                    // A newer local intent follows our own acknowledged write.
                    // Do not rebase across another client's manual-unread change.
                    current.pending.request.expectedVersion = response.readState.version
                }
                store[id] = current
                if (!save(store, key)) failed = true
                if (scope === key) notify()
            } catch (error) {
                const failure = error as { status?: number; body?: string }
                if ([400, 403, 404, 409].includes(failure.status ?? 0)) {
                    const store = writableStore(key)
                    const current = store[id] ? structuredClone(store[id]) : undefined
                    if (current?.pending?.id === pending.id) {
                        let restore: ReadRequest | undefined
                        // A replacement also returns 409, but never includes readState.
                        try {
                            const body = JSON.parse(failure.body ?? '{}') as { readState?: SessionReadState }
                            current.server = mergeReadState(current.server, body.readState)!
                            const fallback = current.pending.onUnreadConflict
                            if (failure.status === 409 && body.readState && !current.server.manualUnread
                                && fallback && fallback.readRevision > current.server.readRevision) restore = fallback
                        } catch { /* a removed/replaced session has no read state */ }
                        if (restore) current.pending = { id: randomId(), request: restore }
                        else delete current.pending
                        store[id] = current
                        if (!save(store, key)) failed = true
                        if (scope === key) notify()
                    }
                } else {
                    failed = true
                    // One session failing on the Hub must not starve unrelated
                    // receipts. Back off immediately on transport or gateway errors.
                    if (failure.status !== 500) break
                }
            }
        }
    } finally {
        running = false
        clearTimeout(retry)
        if (Object.values(readStore(scope, true)).some(entry => entry.pending)) {
            retry = setTimeout(() => { void flushSessionReadState() }, failed ? 5_000 : 0)
        }
    }
}

export function observeSessionReadStates(sessions: Iterable<SessionInput>, legacyScope?: string): void {
    if (scope === 'unconfigured') return
    let store = readStore(scope, true)
    const legacy = legacyScope === undefined ? undefined : readLegacyReadState(legacyScope)
    let changed = false
    let migratedUnread = false
    for (const session of sessions) {
        if (!session.readState) continue
        const current = store[session.id]
        const server = mergeReadState(current?.server, session.readState)!
        const entry: Entry = { ...current, server }
        if (legacy && !entry.legacyMigrated) {
            entry.legacyMigrated = true
            // Shared choices made after the upgrade take precedence over an old
            // browser coming online. Never rebase an old mark over that choice.
            if (server.version === 0 && !entry.pending && legacyIsUnread(session, legacy)) {
                entry.pending = { id: randomId(), request: { type: 'unread', expectedVersion: 0 } }
                migratedUnread = true
            }
        }
        if (!current
            || current.server?.readRevision !== server.readRevision
            || current.server?.manualUnread !== server.manualUnread
            || current.server?.version !== server.version
            || current.legacyMigrated !== entry.legacyMigrated
            || current.pending !== entry.pending) {
            if (!changed) store = { ...store }
            store[session.id] = entry
            changed = true
        }
    }
    if (changed && save(store)) {
        notify()
        if (migratedUnread) void flushSessionReadState()
    }
}

function readLegacyReadState(legacyScope: string) {
    const read = (key: string): Record<string, number> => {
        try {
            const value: unknown = JSON.parse(localStorage.getItem(key) ?? '{}')
            return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, number> : {}
        } catch { return {} }
    }
    return {
        seen: read('hapi.sessionLastSeen.v1'),
        manual: read('hapi.sessionManualUnread.v1'),
        applied: read(`hapi.sessionAppliedRead.v1:${legacyScope}`)
    }
}

function legacyIsUnread(session: SessionInput, legacy: ReturnType<typeof readLegacyReadState>): boolean {
    const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
    const seen = legacy.seen[session.id]
    const manual = legacy.manual[session.id]
    const readThrough = session.metadata?.readThrough
    const freshHubRead = finite(readThrough) && readThrough > (legacy.applied[session.id] ?? 0)
    if (finite(manual) && !(freshHubRead && manual <= readThrough)) return true
    if (!finite(seen)) return false // A new browser retains upstream's historical baseline.
    const activity = session.lastAgentMessageAt ?? session.updatedAt ?? 0
    return activity > Math.max(seen, freshHubRead ? readThrough : 0)
}

function enqueue(sessionId: string, request: SessionReadStateRequest): void {
    if (!sessionId) return
    const store = writableStore()
    const entry = store[sessionId] ?? { server: EMPTY_READ_STATE }
    const previous = entry.pending?.request
    if (request.type === 'read' && previous?.type === 'read') {
        // Coalesce independent monotonic observations: the furthest rendered
        // revision and the newest manual choice either read actually observed.
        request = { type: 'read', readRevision: Math.max(request.readRevision, previous.readRevision),
            expectedVersion: Math.max(request.expectedVersion, previous.expectedVersion) }
    }
    const manualReadFrom = request.type === 'read' && entry.server.manualUnread && request.expectedVersion === entry.server.version
        ? entry.server.readRevision : undefined
    store[sessionId] = { ...entry, pending: { id: randomId(), request, manualReadFrom } }
    // Persistence failure must not claim a successful local read.
    if (save(store)) { notify(); void flushSessionReadState() }
}

/** A visible chat following its tail acknowledges output as it renders. Until
 * that lands, hide the session's ordinary dot rather than flash it per message. */
export function followSessionTail(sessionId: string): () => void {
    tailFollowers.set(sessionId, (tailFollowers.get(sessionId) ?? 0) + 1)
    notify()
    return () => {
        const remaining = (tailFollowers.get(sessionId) ?? 1) - 1
        if (remaining > 0) tailFollowers.set(sessionId, remaining)
        else tailFollowers.delete(sessionId)
        notify()
    }
}
/** Display only; running sessions count too. Never acknowledges content. */
export function hasUnseenContent(session: SessionInput, readRevision: number): boolean {
    return !tailFollowers.has(session.id) && (session.contentRevision ?? 0) > readRevision
}

export function getSessionLastSeenAt(sessionId: string): number { return effective(readStore()[sessionId]).readRevision }
export function getSessionManualUnreadAt(sessionId: string, serverState?: SessionReadState): number | null {
    return effective(readStore()[sessionId], serverState).manualUnread ? 0 : null
}
export function getSessionLastSeenSnapshot(): Readonly<Record<string, number>> {
    return Object.fromEntries(Object.entries(readStore()).map(([id, entry]) => [id, effective(entry).readRevision]))
}
export function getSessionManualUnreadSnapshot(sessions: readonly SessionInput[] = []): Readonly<Record<string, number | null>> {
    const store = readStore()
    return Object.fromEntries(sessions.map(session => [session.id, effective(store[session.id], session.readState).manualUnread ? 0 : null]))
}
/** A local unread choice can be newer than the Hub version while its write is queued. */
export function pendingUnreadId(sessionId: string): string | undefined {
    const pending = readStore()[sessionId]?.pending
    return pending?.request.type === 'unread' ? pending.id : undefined
}

/** The receipt was already rendered and visible. If a later local unread is
 * in flight, keep its precedence; recover the read only on authoritative conflict. */
export function markRenderedSessionSeen(id: string, revision: number, version: number | undefined, observedUnread: string | undefined): void {
    const store = readStore()
    const pending = store[id]?.pending
    if (pending?.request.type === 'unread' && pending.id !== observedUnread) {
        if (revision > (pending.onUnreadConflict?.readRevision ?? -1)) {
            pending.onUnreadConflict = { type: 'read', readRevision: revision, expectedVersion: version ?? store[id].server.version }
            save(store)
        }
    } else markSessionSeen(id, revision, version)
}

export function sessionNeedsReadAction(session: SessionInput): boolean {
    const state = effective(readStore()[session.id], session.readState)
    return state.manualUnread || (session.contentRevision ?? 0) > state.readRevision
}

export function markListedSessionSeen(session: SessionInput): void {
    observeSessionReadStates([session])
    markSessionSeen(session.id, session.contentRevision ?? 0)
}

export function markSessionSeen(sessionId: string, readRevision: number, observedVersion?: number): void {
    if (!Number.isSafeInteger(readRevision) || readRevision < 0) return
    const entry = readStore(scope, true)[sessionId]
    const current = effective(entry)
    if (current.readRevision >= readRevision && !current.manualUnread) return
    enqueue(sessionId, { type: 'read', readRevision, expectedVersion: observedVersion ?? entry?.server.version ?? 0 })
}
export function markSessionUnread(sessionId: string, observedState?: SessionReadState): void {
    if (observedState) observeSessionReadStates([{ id: sessionId, readState: observedState }])
    enqueue(sessionId, { type: 'unread', expectedVersion: readStore(scope, true)[sessionId]?.server.version ?? 0 })
}
export function markAllSessionsSeen(sessions: Iterable<SessionInput>): number {
    const list = uniqueSessions(sessions).filter(s => !s.metadata?.muted)
    observeSessionReadStates(list)
    const store = writableStore()
    let count = 0
    for (const session of list) {
        const entry = store[session.id] ?? { server: session.readState ?? EMPTY_READ_STATE }
        const state = effective(entry, session.readState)
        if (state.manualUnread || (session.contentRevision ?? 0) > state.readRevision) {
            store[session.id] = { ...entry, pending: { id: randomId(), request: {
                type: 'read', readRevision: Math.max(state.readRevision, session.contentRevision ?? 0),
                expectedVersion: entry.server.version
            } } }
            count += 1
        }
    }
    if (count > 0) {
        if (!save(store)) return 0
        notify()
        void flushSessionReadState()
    }
    return count
}
function uniqueSessions(sessions: Iterable<SessionInput>): SessionInput[] {
    const unique = new Map<string, SessionInput>()
    for (const session of sessions) {
        const prior = unique.get(session.id)
        unique.set(session.id, prior ? {
            ...((session.contentRevision ?? 0) >= (prior.contentRevision ?? 0) ? session : prior),
            contentRevision: Math.max(prior.contentRevision ?? 0, session.contentRevision ?? 0),
            readState: mergeReadState(prior.readState, session.readState)
        } : session)
    }
    return [...unique.values()]
}
export function getUnreadSessionCount(sessions: Iterable<SessionInput>): number {
    const store = readStore()
    return uniqueSessions(sessions).filter(session => {
        const state = effective(store[session.id], session.readState)
        return !session.metadata?.muted && (state.manualUnread
            || hasUnseenContent(session, Math.max(state.readRevision, session.readState?.readRevision ?? 0)))
    }).length
}
function subscribe(listener: () => void): () => void {
    const storage = (event: StorageEvent) => {
        if (event.key === PREFIX + scope || event.key === null) { changeVersion += 1; listener(); void flushSessionReadState() }
    }
    window.addEventListener(CHANGE_EVENT, listener)
    window.addEventListener('storage', storage)
    return () => { window.removeEventListener(CHANGE_EVENT, listener); window.removeEventListener('storage', storage) }
}

// Storage events arrive even when no read-state component is mounted. Writers
// also refresh synchronously, so a pending event cannot hide another tab's edit.
if (typeof window !== 'undefined') {
    window.addEventListener('storage', (event) => {
        if (cachedStore && (event.key === null || event.key === PREFIX + cachedStore.key)) {
            cachedStore = undefined
        }
    })
}
export function useSessionLastSeenVersion(): number {
    return useSyncExternalStore(subscribe, () => changeVersion, () => 0)
}
