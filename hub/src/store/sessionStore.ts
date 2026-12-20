import type { Database } from 'bun:sqlite'
import type { SessionReadStateRequest } from '@hapi/protocol'
import { prepareCached } from './statementCache'
import { updateSessionReadState } from './sessionReadState'

import type { StoredSession, VersionedUpdateResult } from './types'
import {
    clearSessionBlockedAck,
    clearSessionLastNotify,
    deleteSession,
    getOrCreateSession,
    adoptPreallocatedSession,
    getSession,
    getSessionByNamespace,
    getSessions,
    getSessionsByNamespace,
    setSessionEffort,
    setSessionModel,
    setSessionModelReasoningEffort,
    setSessionServiceTier,
    setSessionActive,
    setSessionPinned,
    setSessionPinMode,
    type SessionPinMode,
    type SessionMetadataUpdateOptions,
    type SessionStopMode,
    setSessionBlockedAck,
    setSessionLastNotify,
    setSessionTeamState,
    setSessionTodos,
    replaceSessionTodos,
    touchSessionUpdatedAt,
    setImportedSessionActivity,
    recordSessionUserActivity,
    updateSessionAgentState,
    updateSessionMetadata,
    compactAnsweredRequestInputs,
    replaceSessionNotifyAfterTruncate
} from './sessions'

export class SessionStore {
    private readonly db: Database
    private readonly stopModes = new Map<string, SessionStopMode>()

    constructor(db: Database) {
        this.db = db
    }

    deferAutoRestore(id: string, metadataVersion: number, retryAt: number): void {
        prepareCached(this.db, `
            INSERT OR REPLACE INTO session_restore_backoff (session_id, metadata_version, last_seq, epoch, retry_at)
            SELECT id, metadata_version,
                COALESCE((SELECT MAX(seq) FROM messages WHERE session_id = sessions.id), 0),
                COALESCE((SELECT epoch FROM message_epochs WHERE session_id = sessions.id), 0), ?
            FROM sessions WHERE id = ? AND metadata_version = ?
        `).run(retryAt, id, metadataVersion)
    }

    autoRestoreDeferred(id: string, now: number): boolean {
        return !!prepareCached(this.db, `
            SELECT 1 FROM session_restore_backoff b JOIN sessions s ON s.id = b.session_id
            WHERE b.session_id = ? AND b.retry_at > ? AND b.metadata_version = s.metadata_version
              AND b.last_seq = COALESCE((SELECT MAX(seq) FROM messages WHERE session_id = s.id), 0)
              AND b.epoch = COALESCE((SELECT epoch FROM message_epochs WHERE session_id = s.id), 0)
        `).get(id, now)
    }

    clearAutoRestoreBackoff(id: string): void {
        prepareCached(this.db, 'DELETE FROM session_restore_backoff WHERE session_id = ?').run(id)
    }

    updateReadState(id: string, namespace: string, request: SessionReadStateRequest) {
        return updateSessionReadState(this.db, id, namespace, request)
    }

    getOrCreateSession(
        tag: string,
        metadata: unknown,
        agentState: unknown,
        namespace: string,
        model?: string,
        effort?: string,
        modelReasoningEffort?: string,
        requestedId?: string
    ): StoredSession {
        return getOrCreateSession(this.db, tag, metadata, agentState, namespace, model, effort, modelReasoningEffort, requestedId)
    }

    adoptPreallocatedSession(
        id: string,
        tag: string,
        metadata: unknown,
        agentState: unknown,
        namespace: string,
        model?: string,
        effort?: string,
        modelReasoningEffort?: string
    ): StoredSession {
        return adoptPreallocatedSession(
            this.db, id, tag, metadata, agentState, namespace, model, effort, modelReasoningEffort
        )
    }

    async whileStoppingSession<T>(id: string, mode: SessionStopMode, stop: () => Promise<T>): Promise<T> {
        this.stopModes.set(id, mode)
        try {
            return await stop()
        } finally {
            this.stopModes.delete(id)
        }
    }

    updateSessionMetadata(
        id: string,
        metadata: unknown,
        expectedVersion: number,
        namespace: string,
        options?: SessionMetadataUpdateOptions
    ): VersionedUpdateResult<unknown | null> {
        return updateSessionMetadata(this.db, id, metadata, expectedVersion, namespace, options, this.stopModes.get(id))
    }

    updateSessionAgentState(
        id: string,
        agentState: unknown,
        expectedVersion: number,
        namespace: string
    ): VersionedUpdateResult<unknown | null> {
        return updateSessionAgentState(this.db, id, agentState, expectedVersion, namespace)
    }

    compactAnsweredRequestInputs(id: string, agentState: unknown): unknown {
        return compactAnsweredRequestInputs(this.db, id, agentState)
    }

    setSessionTodos(id: string, todos: unknown, todosUpdatedAt: number, namespace: string): boolean {
        return setSessionTodos(this.db, id, todos, todosUpdatedAt, namespace)
    }

    replaceSessionTodos(
        id: string,
        todos: unknown,
        namespace: string
    ): boolean {
        return replaceSessionTodos(this.db, id, todos, namespace)
    }

    setSessionLastNotify(
        id: string,
        signal: { status: string; at: number; note: string | null; receivedAt?: number | null },
        namespace: string
    ): boolean {
        return setSessionLastNotify(this.db, id, signal, namespace)
    }

    setSessionBlockedAck(
        id: string,
        ack: { at: number; reason: string; keys?: string[] | null; livePendingKeys?: ReadonlySet<string> },
        namespace: string
    ): boolean {
        return setSessionBlockedAck(this.db, id, ack, namespace)
    }

    clearSessionBlockedAck(id: string, namespace: string, at?: number): boolean {
        return clearSessionBlockedAck(this.db, id, namespace, at)
    }

    clearSessionLastNotify(
        id: string,
        namespace: string,
        clearedAt: number = Date.now()
    ): boolean {
        return clearSessionLastNotify(this.db, id, namespace, clearedAt)
    }

    replaceNotifyAfterTruncate(
        id: string,
        namespace: string,
        signal: { status: string; at: number; note: string | null; receivedAt?: number | null } | null,
        clearedAt: number = Date.now(),
        clearedAuthorAt: number | null = null
    ): boolean {
        return replaceSessionNotifyAfterTruncate(this.db, id, namespace, signal, clearedAt, clearedAuthorAt)
    }

    setSessionTeamState(id: string, teamState: unknown, updatedAt: number, namespace: string): boolean {
        return setSessionTeamState(this.db, id, teamState, updatedAt, namespace)
    }

    setSessionModel(id: string, model: string | null, namespace: string, options?: { touchUpdatedAt?: boolean }): boolean {
        return setSessionModel(this.db, id, model, namespace, options)
    }

    setSessionModelReasoningEffort(
        id: string,
        modelReasoningEffort: string | null,
        namespace: string,
        options?: { touchUpdatedAt?: boolean }
    ): boolean {
        return setSessionModelReasoningEffort(this.db, id, modelReasoningEffort, namespace, options)
    }

    setSessionEffort(id: string, effort: string | null, namespace: string, options?: { touchUpdatedAt?: boolean }): boolean {
        return setSessionEffort(this.db, id, effort, namespace, options)
    }

    setSessionServiceTier(id: string, serviceTier: string | null, namespace: string, options?: { touchUpdatedAt?: boolean }): boolean {
        return setSessionServiceTier(this.db, id, serviceTier, namespace, options)
    }

    setSessionActive(id: string, active: boolean, activeAt: number, namespace: string): boolean {
        return setSessionActive(this.db, id, active, activeAt, namespace)
    }

    setSessionPinned(id: string, pinned: boolean, namespace: string): boolean {
        return setSessionPinned(this.db, id, pinned, namespace)
    }

    setSessionPinMode(id: string, mode: SessionPinMode, namespace: string): boolean {
        return setSessionPinMode(this.db, id, mode, namespace)
    }

    touchSessionUpdatedAt(id: string, updatedAt: number, namespace: string): boolean {
        return touchSessionUpdatedAt(this.db, id, updatedAt, namespace)
    }

    setImportedSessionActivity(id: string, updatedAt: number, lastUserMessageAt: number | null, namespace: string): boolean {
        return setImportedSessionActivity(this.db, id, updatedAt, lastUserMessageAt, namespace)
    }

    recordSessionUserActivity(id: string, activityAt: number, namespace: string): boolean {
        return recordSessionUserActivity(this.db, id, activityAt, namespace)
    }

    getSession(id: string): StoredSession | null {
        return getSession(this.db, id)
    }

    getSessionByNamespace(id: string, namespace: string): StoredSession | null {
        return getSessionByNamespace(this.db, id, namespace)
    }

    getSessions(): StoredSession[] {
        return getSessions(this.db)
    }

    getSessionsByNamespace(namespace: string): StoredSession[] {
        return getSessionsByNamespace(this.db, namespace)
    }

    deleteSession(id: string, namespace: string): boolean {
        return deleteSession(this.db, id, namespace)
    }
}
