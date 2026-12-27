import { ReferencedMedia } from './ReferencedMedia'
import { playableMimeType } from '@/lib/generatedInlineMedia'
import { textMedia } from '@/lib/messageMedia'
import { useState } from 'react'
import { getForkWhileRunning } from '@hapi/protocol'
import { MessagePrimitive, useAuiState, type TextMessagePart } from '@assistant-ui/react'
import { useHappyChatContext } from '@/components/AssistantChat/context'
import type { HappyChatMessageMetadata } from '@/lib/assistant-runtime'
import { MessageStatusIndicator } from '@/components/AssistantChat/messages/MessageStatusIndicator'
import { MessageAttachments } from '@/components/AssistantChat/messages/MessageAttachments'
import { sanitizeUserBubbleText, UserBubbleContent, getUserBubbleClassName, shouldShowMessageStatus } from '@/components/AssistantChat/messages/user-bubble'
import { CliOutputBlock } from '@/components/CliOutputBlock'
import { getConversationMessageAnchorId } from '@/chat/outline'
import { MessageActions, isConversationHistoryBlocked } from '@/components/AssistantChat/messages/MessageActions'
import { useTranslation } from '@/lib/use-translation'
import { isLongMessage } from '@/lib/longMessage'
import { MessageTimestamp } from '@/components/AssistantChat/messages/MessageTimestamp'

export function HappyUserMessage() {
    const ctx = useHappyChatContext()
    const { t } = useTranslation()
    const role = useAuiState((s) => s.message.role)
    const messageId = useAuiState((s) => s.message.id)
    const threadIsRunning = useAuiState((s) => s.thread.isRunning)
    const elementId = getConversationMessageAnchorId(messageId)
    const sourceMessageIds = useAuiState((s) => {
        const custom = s.message.metadata.custom as Partial<HappyChatMessageMetadata> | undefined
        return custom?.sourceMessageIds
    })
    const text = useAuiState((s) => {
        if (s.message.role !== 'user') return ''
        return s.message.content.find((part): part is TextMessagePart => part.type === 'text')?.text ?? ''
    })
    const status = useAuiState((s) => {
        if (s.message.role !== 'user') return undefined
        const custom = s.message.metadata.custom as Partial<HappyChatMessageMetadata> | undefined
        return custom?.status
    })
    const localId = useAuiState((s) => {
        if (s.message.role !== 'user') return null
        const custom = s.message.metadata.custom as Partial<HappyChatMessageMetadata> | undefined
        return custom?.localId ?? null
    })
    const invokedAt = useAuiState((s) => (
        s.message.metadata.custom as Partial<HappyChatMessageMetadata> | undefined
    )?.invokedAt)
    const isTranscriptEcho = useAuiState((s) => (
        s.message.metadata.custom as Partial<HappyChatMessageMetadata> | undefined
    )?.isTranscriptEcho === true)
    const attachments = useAuiState((s) => {
        if (s.message.role !== 'user') return undefined
        const custom = s.message.metadata.custom as Partial<HappyChatMessageMetadata> | undefined
        return custom?.attachments
    })
    const isCliOutput = useAuiState((s) => {
        const custom = s.message.metadata.custom as Partial<HappyChatMessageMetadata> | undefined
        return custom?.kind === 'cli-output'
    })
    const isSystemNote = useAuiState((s) => {
        const custom = s.message.metadata.custom as Partial<HappyChatMessageMetadata> | undefined
        return custom?.kind === 'system-note'
    })
    const translatedFrom = useAuiState((s) => (
        s.message.metadata.custom as Partial<HappyChatMessageMetadata> | undefined
    )?.translatedFrom)
    const translationFailed = useAuiState((s) => (
        s.message.metadata.custom as Partial<HappyChatMessageMetadata> | undefined
    )?.translationFailed === true)
    const [showSentText, setShowSentText] = useState(false)
    const [expanded, setExpanded] = useState(false)
    const steered = useAuiState(({ message }) => (
        message.metadata.custom as Partial<HappyChatMessageMetadata> | undefined
    )?.steered === true)
    const cliText = useAuiState((s) => {
        const custom = s.message.metadata.custom as Partial<HappyChatMessageMetadata> | undefined
        if (custom?.kind !== 'cli-output') return ''
        return s.message.content.find((part): part is TextMessagePart => part.type === 'text')?.text ?? ''
    })
    if (role !== 'user') return null
    if (isSystemNote) {
        return (
            <MessagePrimitive.Root
                id={elementId}
                data-hapi-message-role="system-note"
                className="happy-message scroll-mt-4 px-1"
            >
                <div className="mx-auto w-fit max-w-[92%] px-2 text-center text-xs text-[var(--app-hint)] opacity-80">
                    <span className="inline-flex items-center gap-1">
                        <span aria-hidden="true">•</span>
                        <span className="whitespace-pre-wrap text-left">{text}</span>
                        <MessageTimestamp className="text-[10px]" />
                    </span>
                </div>
            </MessagePrimitive.Root>
        )
    }
    const canRetry = status === 'failed' && typeof localId === 'string' && Boolean(ctx.onRetryMessage)
    const onRetry = canRetry ? () => ctx.onRetryMessage!(localId) : undefined
    const showStatus = shouldShowMessageStatus(status)

    const historyLocked = isConversationHistoryBlocked(ctx.metadata)
    const history = historyLocked
        ? undefined
        : ctx.allowInactiveFork
            ? { forkCurrent: true, forkAtMessage: true, rewindToMessage: false }
            : ctx.metadata?.capabilities?.conversationHistory
    const hasNativePoint = typeof localId === 'string'
        && localId.length > 0
        && ctx.metadata?.conversationHistoryPoints?.[localId] === true
    const isLatestBoundary = ctx.isLatestCompletedBoundary?.(messageId) === true
    const isForkBoundary = invokedAt !== null && !isTranscriptEcho
    const forkEnabled = isForkBoundary && (!ctx.disabled || ctx.allowInactiveFork === true)
    // A user-only finished turn can be the latest completed boundary while
    // another turn runs. Branch before that user turn, never from the live tail.
    const forksCompletedTurnsWhileRunning = getForkWhileRunning(ctx.metadata?.flavor) === 'codex-shared-turns'
    const runningForkAtCompletedTurn = threadIsRunning && forksCompletedTurnsWhileRunning
    const showCurrentFork = Boolean(
        history?.forkCurrent
        && isLatestBoundary
        && !runningForkAtCompletedTurn
        && forkEnabled
        && ctx.onForkConversation
    )
    const showHistoricalFork = Boolean(
        history?.forkAtMessage
        && hasNativePoint
        && (!isLatestBoundary || runningForkAtCompletedTurn)
        && forkEnabled
        && ctx.onForkConversation
    )
    const showFork = showCurrentFork || showHistoricalFork
    const showRewind = Boolean(
        history?.rewindToMessage
        && hasNativePoint
        && isForkBoundary
        && !ctx.disabled
        && ctx.onRewindConversation
    )

    if (isCliOutput) {
        return (
            <MessagePrimitive.Root
                id={elementId}
                data-hapi-message-role="user"
                data-hapi-source-message-ids={sourceMessageIds?.join(' ') || undefined}
                className="happy-message scroll-mt-4 px-1 min-w-0 max-w-full overflow-x-hidden"
            >
                <div className="ml-auto w-full max-w-[92%]">
                    <CliOutputBlock text={cliText} />
                </div>
            </MessagePrimitive.Root>
        )
    }

    const isTranslated = typeof translatedFrom === 'string'
    const visibleText = isTranslated && !showSentText ? translatedFrom : text
    const hasText = visibleText.length > 0
    const media = textMedia(sanitizeUserBubbleText(visibleText), ctx.metadata?.path)
        .filter(item => !attachments?.some(a => item.path === a.path || item.path === a.filename))
    const hasPlayer = media.length > 0 || attachments?.some(a => playableMimeType(a.filename, a.mimeType))
    const collapsible = isLongMessage(visibleText)
    const hasAttachments = attachments && attachments.length > 0

    return (
        <MessagePrimitive.Root
            id={elementId}
            data-hapi-message-role="user"
            data-hapi-source-message-ids={sourceMessageIds?.join(' ') || undefined}
            className="happy-message flex flex-col items-end scroll-mt-4"
        >
            <div className={getUserBubbleClassName(status)}>
                <div className={hasPlayer ? 'flex flex-col' : 'flex items-end gap-2'}>
                    <div className="min-w-0 flex-1">
                        {collapsible ? (
                            <>
                                {/* A search match or a link reached with the keyboard opens the preview, so neither stays hidden. */}
                                <div data-hapi-collapsible="true" className={expanded ? undefined : 'max-h-60 overflow-hidden has-[[data-hapi-source-search-match],:focus-visible]:max-h-none'}>
                                    <UserBubbleContent text={visibleText} />
                                </div>
                                <button
                                    type="button"
                                    aria-expanded={expanded}
                                    onClick={() => setExpanded((value) => !value)}
                                    className="mt-1 text-xs underline underline-offset-2"
                                >
                                    {t(expanded ? 'chat.longMessage.showLess' : 'chat.longMessage.showMore')}
                                </button>
                            </>
                        ) : hasText ? <UserBubbleContent text={visibleText} /> : null}
                        {media.map(item => <ReferencedMedia key={item.path} media={item} />)}
                        {hasAttachments ? <MessageAttachments attachments={attachments} /> : null}
                    </div>
                    <div className="flex shrink-0 items-center self-end gap-1 pb-0.5">
                        <MessageTimestamp className="text-[10px] leading-none opacity-60" />
                        {showStatus ? <MessageStatusIndicator status={status} onRetry={onRetry} /> : null}
                    </div>
                </div>
                {isTranslated ? (
                    <button
                        type="button"
                        aria-pressed={showSentText}
                        onClick={() => setShowSentText((value) => !value)}
                        className="mt-1 inline-flex items-center gap-1 text-[10px] leading-none text-[var(--app-hint)] hover:underline"
                    >
                        <span>{t('chat.translated.label')}</span>
                        <span aria-hidden="true">·</span>
                        <span>{t(showSentText ? 'chat.translated.showOriginal' : 'chat.translated.showSent')}</span>
                    </button>
                ) : translationFailed ? (
                    <span
                        title={t('chat.translated.failedTitle')}
                        className="mt-1 inline-flex items-center gap-1 text-[10px] leading-none text-[var(--app-hint)]"
                    >
                        {t('chat.translated.failed')}
                    </span>
                ) : status === 'sending' && ctx.inputTranslationEnabled && !text.trimStart().startsWith('/') ? (
                    <span
                        role="status"
                        className="mt-1 inline-flex items-center gap-1 text-[10px] leading-none text-[var(--app-hint)]"
                    >
                        {t('chat.translated.pending')}
                    </span>
                ) : null}
                {steered ? (
                    <span
                        title={t('queuedMessages.steeredBadgeTitle')}
                        className="mt-1 inline-flex items-center gap-0.5 text-[10px] leading-none text-[var(--app-hint)]"
                    >
                        {t('queuedMessages.steeredBadge')}
                    </span>
                ) : null}
            </div>
            <MessageActions
                align="end"
                copyText={hasText ? (isTranslated ? visibleText : text) : undefined}
                messageElementId={elementId}
                showFork={showFork}
                allowForkWhileRunning={showHistoricalFork && forksCompletedTurnsWhileRunning}
                showRewind={showRewind}
                historyActionPending={ctx.historyActionPending}
                onFork={showCurrentFork
                    ? () => ctx.onForkConversation!()
                    : showHistoricalFork && localId
                        ? () => ctx.onForkConversation!(localId)
                        : undefined}
                onRewind={showRewind && localId
                    ? () => ctx.onRewindConversation!(localId)
                    : undefined}
            />
        </MessagePrimitive.Root>
    )
}
