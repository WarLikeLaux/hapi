import type { Database } from 'bun:sqlite'

import { hasConversationMessageContent, unwrapRoleWrappedRecordEnvelope } from '@hapi/protocol/messages'
import { decodeMessageContent } from './contentCodec'
import { prepareCached } from './statementCache'
import { MessageSearchQueue } from './messageSearchQueue'

import type { StoredMessage } from './types'
import {
    addMessage,
    addMessageWithStatus,
    upsertToolCallMessage,
    getLiveToolWork,
    syncNativeQueuedMessage,
    addImportedMessage,
    cancelQueuedMessage,
    deleteLiveReasoningSnapshots,
    deleteQueuedMessageById,
    claimIndeterminateMessage,
    lookupQueuedMessage,
    getMessages,
    getFirstMessages,
    getDeliverableMessagesAfter,
    searchMessages,
    type MessageSearchOptions,
    type MessageSearchResult,
    getMessagesByPosition,
    getMessagesAfterPosition,
    getNewestMessagePosition,
    getMessageEpoch,
    getMessageRewriteEpoch,
    bumpMessageEpoch,
    getLocalMessageStates,
    getUninvokedLocalMessages,
    getUninvokedLocalMessagesByIds,
    getMatureScheduledMessages,
    getImmediateQueuedLocalMessages,
    countFutureScheduledBySessionIds,
    countFutureScheduledLocalMessages,
    minFutureScheduledAtBySessionIds,
    countMessages,
    markMessagesInvoked,
    markMessagesSwept,
    markMessagesIndeterminate,
    markDispatchingMessagesIndeterminate,
    setMessagesDeliveryState,
    markUninvokedImmediateMessages,
    mergeSessionMessages,
    moveUninvokedScheduledMessages,
    moveUninvokedMessages,
    type CopyStoredMessageInput,
    copyMessageToSession as copyStoredMessageToSession,
    copyMessagesToSession as copyStoredMessagesToSession,
    addMessageSweepingLiveSnapshots,
    deleteLiveTextSnapshots,
    getAllMessages,
    getInvokedMessages,
    getMessagesAfterSeq,
    getMessagesPage,
    getMaxSeq,
    getMinSeq,
    getMessageSeqById,
    getMessageById,
    truncateMessagesFromLocalId,
    truncateOpenCodeRewind,
    type CancelQueuedMessageResult,
    type LookupQueuedMessageResult,
    type LocalMessageState,
    type MessagePosition,
    type UpsertToolCallResult,
    type AddMessageSweepResult,
} from './messages'
export class MessageStore {
    private readonly db: Database
    private readonly searchQueue: MessageSearchQueue | undefined

    constructor(db: Database) {
        this.db = db
        const path = db.filename
        if (path && path !== ':memory:' && !path.startsWith('file::memory:')) {
            this.searchQueue = new MessageSearchQueue(path)
        }
    }

    close(): void {
        this.searchQueue?.close()
    }

    truncateOpenCodeRewind(sessionId: string, cutoffSeq: number, boundaryId: string): number {
        return truncateOpenCodeRewind(this.db, sessionId, cutoffSeq, boundaryId)
    }

    addMessage(sessionId: string, content: unknown, localId?: string, scheduledAt?: number | null, createdAt?: number, receivedAt?: number): StoredMessage {
        return addMessage(this.db, sessionId, content, localId, scheduledAt, createdAt, receivedAt)
    }
    addMessageSweepingLiveSnapshots(
        sessionId: string,
        content: unknown,
        localId?: string,
        scheduledAt?: number | null,
        createdAt?: number
    ): AddMessageSweepResult {
        return addMessageSweepingLiveSnapshots(this.db, sessionId, content, localId, scheduledAt, createdAt)
    }

    deleteLiveTextSnapshots(sessionId: string, streamId: string, keepMessageId?: string): number {
        return deleteLiveTextSnapshots(this.db, sessionId, streamId, keepMessageId)
    }

    addMessageWithStatus(
        sessionId: string,
        content: unknown,
        localId?: string,
        scheduledAt?: number | null,
        createdAt?: number
    ): { message: StoredMessage; inserted: boolean } {
        return addMessageWithStatus(this.db, sessionId, content, localId, scheduledAt, createdAt)
    }

    upsertToolCallMessage(sessionId: string, content: unknown, callId: string, localId?: string, createdAt?: number): UpsertToolCallResult {
        return upsertToolCallMessage(this.db, sessionId, content, callId, localId, createdAt)
    }

    /** Whether the session tail still holds unsettled tool work (see
     *  getLiveToolWork in messages.ts for the liveness contract). */
    getLiveToolWork(sessionId: string): boolean {
        // TEMP triggers cover this connection. A commit from another
        // connection changes data_version and forces a fresh scan.
        const { data_version } = prepareCached(this.db, 'PRAGMA data_version').get() as { data_version: number }
        const cached = prepareCached(this.db,
            'SELECT pending FROM live_tool_work WHERE session_id = ? AND data_version = ?'
        ).get(sessionId, data_version) as { pending: number } | null
        if (cached) return cached.pending === 1
        const pending = getLiveToolWork(this.db, sessionId)
        prepareCached(this.db, 'INSERT OR REPLACE INTO live_tool_work VALUES (?, ?, ?)')
            .run(sessionId, Number(pending), data_version)
        return pending
    }

    syncNativeQueuedMessage(sessionId: string, localId: string, text: string): StoredMessage {
        return syncNativeQueuedMessage(this.db, sessionId, localId, text)
    }

    deleteLiveReasoningSnapshots(sessionId: string, streamId: string, keepMessageId?: string): number {
        return deleteLiveReasoningSnapshots(this.db, sessionId, streamId, keepMessageId)
    }

    addImportedMessage(sessionId: string, content: unknown, localId: string, createdAt: number): { message: StoredMessage; inserted: boolean } {
        return addImportedMessage(this.db, sessionId, content, localId, createdAt)
    }

    copyMessageToSession(
        sessionId: string,
        message: CopyStoredMessageInput
    ): StoredMessage {
        // 中文注释：重复会话合并时需要保留源消息的时间戳和排队信息，因此走专门的复制入口而不是普通 addMessage。
        return copyStoredMessageToSession(this.db, sessionId, message)
    }

    copyMessagesToSession(
        sessionId: string,
        messages: CopyStoredMessageInput[]
    ): number {
        return copyStoredMessagesToSession(this.db, sessionId, messages)
    }

    getAllMessages(sessionId: string): StoredMessage[] {
        return getAllMessages(this.db, sessionId)
    }

    getInvokedMessages(sessionId: string): StoredMessage[] {
        return getInvokedMessages(this.db, sessionId)
    }

    getMessagesAfterSeq(sessionId: string, afterSeq: number, limit?: number): StoredMessage[] {
        return getMessagesAfterSeq(this.db, sessionId, afterSeq, limit)
    }

    getMessagesPage(sessionId: string, afterSeq: number, limit: number): StoredMessage[] {
        return getMessagesPage(this.db, sessionId, afterSeq, limit)
    }

    getMaxSeq(sessionId: string): number {
        return getMaxSeq(this.db, sessionId)
    }

    getMinSeq(sessionId: string): number | null {
        return getMinSeq(this.db, sessionId)
    }

    getSeqById(sessionId: string, messageId: string): number | null {
        return getMessageSeqById(this.db, sessionId, messageId)
    }

    getMessageById(sessionId: string, messageId: string): StoredMessage | null {
        return getMessageById(this.db, sessionId, messageId)
    }

    getMessages(sessionId: string, limit: number = 200): StoredMessage[] {
        return getMessages(this.db, sessionId, limit)
    }

    searchMessages(query: string, options?: MessageSearchOptions): MessageSearchResult {
        return searchMessages(this.db, query, options)
    }

    async searchMessagesAsync(query: string, options?: MessageSearchOptions, signal?: AbortSignal): Promise<MessageSearchResult> {
        signal?.throwIfAborted()
        if (this.searchQueue) return await this.searchQueue.search(query, options, signal)
        return this.searchMessages(query, options)
    }

    getFirstMessages(sessionId: string, limit: number = 50): StoredMessage[] {
        return getFirstMessages(this.db, sessionId, limit)
    }

    getDeliverableMessagesAfter(sessionId: string, afterSeq: number, now: number, limit: number = 200): StoredMessage[] {
        return getDeliverableMessagesAfter(this.db, sessionId, afterSeq, now, limit)
    }

    getMessagesByPosition(sessionId: string, limit: number, before?: { at: number; seq: number }): StoredMessage[] {
        return getMessagesByPosition(this.db, sessionId, limit, before)
    }

    getMessagesAfterPosition(
        sessionId: string,
        limit: number,
        after: MessagePosition,
        until?: MessagePosition
    ): StoredMessage[] {
        return getMessagesAfterPosition(this.db, sessionId, limit, after, until)
    }

    getNewestMessagePosition(sessionId: string): MessagePosition | null {
        return getNewestMessagePosition(this.db, sessionId)
    }

    getMessageEpoch(sessionId: string): number {
        return getMessageEpoch(this.db, sessionId)
    }

    getMessageRewriteEpoch(sessionId: string, messageEpoch: number): number {
        return getMessageRewriteEpoch(this.db, sessionId, messageEpoch)
    }

    bumpMessageEpoch(sessionId: string): number {
        return bumpMessageEpoch(this.db, sessionId)
    }

    getLocalMessageStates(sessionId: string, localIds: string[]): LocalMessageState[] {
        return getLocalMessageStates(this.db, sessionId, localIds)
    }

    getUninvokedLocalMessagesByIds(sessionId: string, localIds: string[]): StoredMessage[] {
        return getUninvokedLocalMessagesByIds(this.db, sessionId, localIds)
    }

    getUninvokedLocalMessages(sessionId: string, options?: { deliverableOnly?: boolean }): StoredMessage[] {
        return getUninvokedLocalMessages(this.db, sessionId, options)
    }

    getMatureScheduledMessages(beforeTime: number): StoredMessage[] {
        return getMatureScheduledMessages(this.db, beforeTime)
    }

    getImmediateQueuedLocalMessages(sessionId: string): StoredMessage[] {
        return getImmediateQueuedLocalMessages(this.db, sessionId)
    }

    countFutureScheduledLocalMessages(sessionId: string, now: number = Date.now()): number {
        return countFutureScheduledLocalMessages(this.db, sessionId, now)
    }

    countFutureScheduledBySessionIds(sessionIds: string[], now: number = Date.now()): Map<string, number> {
        return countFutureScheduledBySessionIds(this.db, sessionIds, now)
    }

    minFutureScheduledAtBySessionIds(sessionIds: string[], now: number = Date.now()): Map<string, number> {
        return minFutureScheduledAtBySessionIds(this.db, sessionIds, now)
    }

    // ponytail: scans through leading bookkeeping; index content if that prefix becomes costly.
    hasConversationContent(sessionId: string): boolean {
        const statement = prepareCached(
            this.db,
            'SELECT seq, content FROM messages WHERE session_id = ? AND seq > ? ORDER BY seq ASC LIMIT 16'
        )
        let afterSeq = -1
        while (true) {
            const rows = statement.all(sessionId, afterSeq) as Array<{ seq: number; content: string | Uint8Array }>
            if (rows.length === 0) {
                return false
            }
            for (const row of rows) {
                if (hasConversationMessageContent(decodeMessageContent(row.content))) {
                    return true
                }
            }
            if (rows.length < 16) {
                return false
            }
            afterSeq = rows[rows.length - 1]!.seq
        }
    }

    /** Stable chat activity, excluding keepalives, lifecycle events and sync bookkeeping. */
    getConversationActivity(sessionId: string): {
        hasContent: boolean
        lastMessageAt?: number
        lastAgentMessageAt?: number
    } {
        const cached = prepareCached(this.db, `
            SELECT last_message_at, last_agent_message_at
            FROM session_conversation_activity WHERE session_id = ?
        `).get(sessionId) as { last_message_at: number | null; last_agent_message_at: number | null } | null
        if (cached) {
            return {
                hasContent: cached.last_message_at !== null,
                lastMessageAt: cached.last_message_at ?? undefined,
                lastAgentMessageAt: cached.last_agent_message_at ?? undefined
            }
        }

        return this.db.transaction(() => {
            const query = this.db.prepare<{ content: string | Uint8Array; created_at: number }, [string]>(
                'SELECT content, created_at FROM messages WHERE session_id = ? ORDER BY created_at DESC'
            )
            let lastMessageAt: number | undefined
            let lastAgentMessageAt: number | undefined
            try {
                for (const row of query.iterate(sessionId)) {
                    const content = decodeMessageContent(row.content)
                    if (!hasConversationMessageContent(content)) continue
                    if (lastMessageAt === undefined) lastMessageAt = Math.max(0, row.created_at)
                    if (lastAgentMessageAt === undefined && unwrapRoleWrappedRecordEnvelope(content)?.role === 'agent') {
                        lastAgentMessageAt = Math.max(0, row.created_at)
                    }
                    if (lastMessageAt !== undefined && lastAgentMessageAt !== undefined) break
                }
            } finally {
                query.finalize()
            }
            // The triggers invalidate this snapshot in the same transaction as
            // inserts, rewinds, edits and moves between sessions.
            prepareCached(this.db, `
                INSERT OR IGNORE INTO session_conversation_activity
                    (session_id, last_message_at, last_agent_message_at)
                SELECT id, ?, ? FROM sessions WHERE id = ?
            `).run(lastMessageAt ?? null, lastAgentMessageAt ?? null, sessionId)
            return {
                hasContent: lastMessageAt !== undefined,
                lastMessageAt,
                lastAgentMessageAt,
            }
        }).immediate()
    }

    countMessages(sessionId: string): number {
        return countMessages(this.db, sessionId)
    }

    cancelQueuedMessage(sessionId: string, messageId: string): CancelQueuedMessageResult {
        return cancelQueuedMessage(this.db, sessionId, messageId)
    }

    lookupQueuedMessage(sessionId: string, messageId: string): LookupQueuedMessageResult {
        return lookupQueuedMessage(this.db, sessionId, messageId)
    }

    deleteQueuedMessageById(sessionId: string, messageId: string): boolean {
        return deleteQueuedMessageById(this.db, sessionId, messageId)
    }

    claimIndeterminateMessage(sessionId: string, messageId: string): StoredMessage | null {
        return claimIndeterminateMessage(this.db, sessionId, messageId)
    }

    markMessagesSwept(sessionId: string, localIds: string[], sweptAt: number): number {
        return markMessagesSwept(this.db, sessionId, localIds, sweptAt)
    }

    markMessagesInvoked(
        sessionId: string,
        localIds: string[],
        invokedAt: number,
        options?: { agentDelivered?: boolean }
    ): number {
        return markMessagesInvoked(this.db, sessionId, localIds, invokedAt, options)
    }

    markDispatchingMessagesIndeterminate(sessionId: string): string[] {
        return markDispatchingMessagesIndeterminate(this.db, sessionId)
    }

    markMessagesIndeterminate(sessionId: string, localIds: string[]): number {
        return markMessagesIndeterminate(this.db, sessionId, localIds)
    }

    setMessagesDeliveryState(sessionId: string, localIds: string[], state: 'queued' | 'dispatching' | 'indeterminate'): number {
        return setMessagesDeliveryState(this.db, sessionId, localIds, state)
    }

    markUninvokedImmediateMessages(sessionId: string, invokedAt: number): string[] {
        return markUninvokedImmediateMessages(this.db, sessionId, invokedAt)
    }

    moveUninvokedScheduledMessages(fromSessionId: string, toSessionId: string): number {
        return moveUninvokedScheduledMessages(this.db, fromSessionId, toSessionId)
    }

    moveUninvokedMessages(fromSessionId: string, toSessionId: string): number {
        return moveUninvokedMessages(this.db, fromSessionId, toSessionId)
    }

    mergeSessionMessages(fromSessionId: string, toSessionId: string): { moved: number; oldMaxSeq: number; newMaxSeq: number } {
        return mergeSessionMessages(this.db, fromSessionId, toSessionId)
    }

    truncateMessagesFromLocalId(
        sessionId: string,
        localId: string,
        replacement: Array<{
            content: unknown
            localId?: string | null
            createdAt?: number
            invokedAt?: number | null
        }> = [],
        upToSeq?: number
    ): { deleted: number; inserted: number; epoch: number } {
        return truncateMessagesFromLocalId(this.db, sessionId, localId, replacement, upToSeq)
    }
}
