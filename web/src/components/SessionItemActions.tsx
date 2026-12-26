import { ForkPreviewDialog } from '@/components/AssistantChat/ForkPreviewDialog'
import { useForkFlow } from '@/hooks/useForkFlow'
import { useGroupPin } from '@/hooks/useGroupPin'
import { getArchivedFork, getSessionListFork, isSessionBusy } from '@hapi/protocol'
import { useIsMutating } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ApiClient } from '@/api/client'
import type { SessionSummary } from '@/types/api'
import type { SessionContextId } from '@/lib/sessionContexts'
import { useTranslation } from '@/lib/use-translation'
import { useToast } from '@/lib/toast-context'
import { usePlatform } from '@/hooks/usePlatform'
import { useLongPress } from '@/hooks/useLongPress'
import { useCursorChatStoreStatus } from '@/hooks/queries/useCursorChatStoreStatus'
import { resolveCursorReopenGate } from '@/lib/sessionResume'
import { sessionArchiveMutationKey, useIsSessionParking, useSessionActions } from '@/hooks/mutations/useSessionActions'
import { retargetSharePendingTransfer } from '@/lib/sharePendingState'
import { transferComposerDraftThenNavigate } from '@/lib/composer-draft-transfer'
import { formatReopenError } from '@/lib/reopenError'
import { getSessionTitle } from '@/lib/sessionTitle'
import { markSessionUnread } from '@/lib/sessionLastSeen'
import { SessionActionMenu } from '@/components/SessionActionMenu'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { RenameSessionDialog } from '@/components/RenameSessionDialog'
import { SessionExportDialog } from '@/components/SessionExportDialog'
import { ArchiveSessionDialog } from '@/components/ArchiveSessionDialog'
import { ParkSessionDialog } from '@/components/ParkSessionDialog'
import { DeleteSessionDialog } from '@/components/DeleteSessionDialog'

type TriggerHandlers = ReturnType<typeof useLongPress>

/** Shared action ownership for sidebar previews and group tabs. */
type SessionItemActionsProps = {
    session: SessionSummary
    api: ApiClient | null
    onSelect: (id: string) => void
    interaction?: 'legacy' | 'touch-only-native-click'
    titleSuggestionAvailable?: boolean
    currentContext?: SessionContextId
    onSetContext?: (context: SessionContextId | null) => void
    onMarkUnblocked?: () => void
    onOpenOverlayChange?: (held: boolean) => void
    children: (handlers: TriggerHandlers, isParking: boolean) => ReactNode
}

export function SessionItemActions(props: SessionItemActionsProps) {
    const isArchiving = useIsMutating({ mutationKey: sessionArchiveMutationKey(props.session.id), exact: true }) > 0
    const isParking = useIsSessionParking(props.session.id)
    return <SessionListItemActions {...props} isArchiving={isArchiving} isParking={isParking} />
}

export function SessionListItemActions(props: SessionItemActionsProps & { isArchiving: boolean; isParking: boolean }) {
    const { session: s, api, onSelect, titleSuggestionAvailable = false } = props
    const groupPin = useGroupPin(api, s.id)
    const { t } = useTranslation()
    const { addToast } = useToast()
    const triggerRef = useRef<HTMLButtonElement | null>(null)
    const { haptic } = usePlatform()
    const [menuOpen, setMenuOpen] = useState(false)
    const [menuAnchorPoint, setMenuAnchorPoint] = useState<{ x: number; y: number }>({ x: 0, y: 0 })
    const [renameOpen, setRenameOpen] = useState(false)
    const [exportOpen, setExportOpen] = useState(false)
    const [archiveOpen, setArchiveOpen] = useState(false)
    const [parkOpen, setParkOpen] = useState(false)
    const [restartOpen, setRestartOpen] = useState(false)
    const [deleteOpen, setDeleteOpen] = useState(false)
    const forkFlow = useForkFlow({ session: s, api, onForked: onSelect })
    const overlayOpen = menuOpen || renameOpen || exportOpen || archiveOpen || parkOpen || restartOpen || deleteOpen || forkFlow.flowOpen
    useEffect(() => {
        if (!overlayOpen) return
        props.onOpenOverlayChange?.(true)
        return () => props.onOpenOverlayChange?.(false)
    }, [overlayOpen, props.onOpenOverlayChange])
    const {
        status: cursorChatStoreStatus,
        isApplicable: cursorChatStoreApplicable,
        error: cursorChatStoreError,
        isLoading: cursorChatStoreLoading,
    } = useCursorChatStoreStatus({
        api,
        session: s,
        enabled: menuOpen
    })
    const cursorReopenGate = resolveCursorReopenGate({
        applicable: cursorChatStoreApplicable,
        onDisk: cursorChatStoreStatus?.onDisk,
        error: cursorChatStoreError,
        isLoading: cursorChatStoreLoading,
    })
    const cursorReopenDisabledReason = cursorReopenGate.disabledReason === 'missing'
        ? t('session.action.reopenCursorMissing')
        : cursorReopenGate.disabledReason === 'checking'
            ? t('session.action.reopenCursorChecking')
            : undefined
    const cursorReopenUnverifiedHint = cursorReopenGate.probeUnverified
        ? t('session.action.reopenCursorUnverified')
            : undefined
    const { archiveSession, parkSession, reopenSession, restartSession, renameSession, suggestSessionTitle, updateSessionSummary, deleteSession, setMuted, setPinMode, isPending } = useSessionActions(
        api,
        s.id,
        s.metadata?.flavor ?? null
    )
    const { isArchiving, isParking } = props
    const lifecyclePending = isPending || isArchiving || isParking
    const [reopenError, setReopenError] = useState<string | null>(null)

    const handleSetMuted = async (muted: boolean) => {
        try {
            await setMuted(muted)
        } catch (error) {
            addToast({ title: t('session.action.muteFailed'), body: error instanceof Error ? error.message : t('dialog.error.default'), sessionId: s.id, url: `/sessions/${s.id}` })
        }
    }

    const handleSetPinMode = async (mode: 'none' | 'project' | 'global') => {
        try {
            await setPinMode(mode)
        } catch (error) {
            addToast({
                title: t('session.action.pinFailed'),
                body: error instanceof Error ? error.message : t('dialog.error.default'),
                sessionId: s.id,
                url: `/sessions/${s.id}`
            })
        }
    }

    const followReopenedSession = async (result: Awaited<ReturnType<typeof reopenSession>>) => {
        // resumeSession may merge the row into a freshly-spawned sessionId.
        // Follow it so the operator lands on the live session.
        if (result.sessionId && result.sessionId !== s.id) {
            retargetSharePendingTransfer(s.id, result.sessionId)
            await transferComposerDraftThenNavigate(
                s.id,
                result.sessionId,
                () => onSelect(result.sessionId),
            )
        }
    }

    const handleReopen = async () => {
        setReopenError(null)
        try {
            await followReopenedSession(await reopenSession())
        } catch (error) {
            setReopenError(formatReopenError(error))
        }
    }

    const handleRestart = async () => {
        await followReopenedSession(await restartSession())
    }

    const longPressHandlers = useLongPress({
        onLongPress: (point) => {
            haptic.impact('medium')
            setMenuAnchorPoint(point)
            setMenuOpen(true)
        },
        onClick: () => {
            if (!menuOpen) {
                onSelect(s.id)
            }
        },
        interaction: props.interaction,
        threshold: 500
    })

    const supportsCurrentFork = s.active && getSessionListFork(s.metadata?.flavor) === 'current'
        && s.metadata?.conversationHistory?.forkCurrent === true
    const supportsArchivedFork = !s.active && getArchivedFork(s.metadata?.flavor) === 'codex-runner'
        && s.metadata?.lifecycleState === 'archived'
        && Boolean(s.metadata.agentSessionId && s.metadata.machineId)
    const supportsCompletedFork = s.metadata?.conversationHistory?.forkLatestCompleted === true
    const forkDisabledReason = supportsCurrentFork && s.thinking && !supportsCompletedFork
        ? t(s.metadata?.conversationHistory?.forkLatestCompleted === false ? 'session.action.forkNoCompleted' : 'session.action.forkRunning')
        : undefined
    const sessionName = getSessionTitle(s)
    const closeMenu = () => {
        setMenuOpen(false)
        triggerRef.current?.focus()
    }
    const handlers: TriggerHandlers = {
        ...longPressHandlers,
        onMouseDown: event => {
            triggerRef.current = event.currentTarget as HTMLButtonElement
            longPressHandlers.onMouseDown(event)
        },
        onTouchStart: event => {
            triggerRef.current = event.currentTarget as HTMLButtonElement
            longPressHandlers.onTouchStart(event)
        },
        onContextMenu: event => {
            triggerRef.current = event.currentTarget as HTMLButtonElement
            if (props.interaction === 'touch-only-native-click') {
                event.preventDefault()
                haptic.impact('medium')
                setMenuAnchorPoint({ x: event.clientX, y: event.clientY })
                setMenuOpen(true)
            } else {
                longPressHandlers.onContextMenu(event)
            }
        },
        onKeyDown: event => {
            if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) {
                longPressHandlers.onKeyDown(event)
                return
            }
            event.preventDefault()
            event.stopPropagation()
            triggerRef.current = event.currentTarget as HTMLButtonElement
            const rect = event.currentTarget.getBoundingClientRect()
            setMenuAnchorPoint({ x: rect.left + rect.width / 2, y: rect.bottom })
            setMenuOpen(true)
        },
    }
    return <>
        {props.children(handlers, isParking)}
        <SessionActionMenu
            isOpen={menuOpen}
            onClose={closeMenu}
            sessionId={s.id}
            sessionTitle={sessionName}
            onMarkUnblocked={props.onMarkUnblocked}
            sessionActive={s.active}
            sessionLifecycleState={s.metadata?.lifecycleState}
            sessionMuted={Boolean(s.metadata?.muted)}
            onSetMuted={api ? (muted) => void handleSetMuted(muted) : undefined}
            sessionPinned={Boolean(s.pinned)}
            sessionGroupPinned={groupPin.pinned}
            onToggleGroupPin={groupPin.toggle}
            sessionGlobalPinned={Boolean(s.globalPinned)}
            currentContext={props.currentContext}
            onSetContext={props.onSetContext}
            onSetPinMode={(mode) => void handleSetPinMode(mode)}
            onRename={() => setRenameOpen(true)}
            onExport={() => setExportOpen(true)}
            onMarkUnread={() => markSessionUnread(s.id, s.readState)}
            onForkSession={api && ((supportsCurrentFork && (!s.thinking || supportsCompletedFork)) || supportsArchivedFork) ? () => forkFlow.openFork() : undefined}
            forkDisabledReason={forkDisabledReason}
            onRestart={cursorReopenDisabledReason ? undefined : () => setRestartOpen(true)}
            parkDisabledReason={isParking ? t('dialog.park.confirming') : isSessionBusy(s) ? t('session.park.busy') : undefined}
            onPark={s.active && !cursorReopenDisabledReason ? () => setParkOpen(true) : undefined}
            onArchive={() => setArchiveOpen(true)}
            onReopen={cursorReopenDisabledReason ? undefined : handleReopen}
            reopenDisabledReason={isParking ? t('dialog.park.confirming') : cursorReopenDisabledReason}
            reopenHint={cursorReopenUnverifiedHint}
            onDelete={() => setDeleteOpen(true)}
            anchorPoint={menuAnchorPoint}
        />

        {forkFlow.preview ? (
            <ForkPreviewDialog
                isOpen={true}
                view={forkFlow.preview.view}
                prefixMayHaveMore={forkFlow.preview.view.prefixTruncated}
                stale={forkFlow.stale}
                loading={forkFlow.loading}
                onCancel={forkFlow.closePreview}
                onConfirm={forkFlow.confirmPreview}
            />
        ) : null}

        {forkFlow.legacyFallback ? (
            <ConfirmDialog
                isOpen={true}
                onClose={() => { if (!forkFlow.confirming) forkFlow.closePreview() }}
                title={t('dialog.sessionFork.title')}
                description={t(s.thinking && supportsCompletedFork ? 'dialog.sessionFork.completedDescription' : 'dialog.sessionFork.description')}
                confirmLabel={t('dialog.sessionFork.confirm')}
                confirmingLabel={t('dialog.sessionFork.confirming')}
                isPending={forkFlow.confirming}
                centerTitle
                onConfirm={forkFlow.confirmLegacy}
            />
        ) : null}

        {forkFlow.errorMessage && !forkFlow.preview ? (
            <ConfirmDialog
                isOpen={true}
                onClose={forkFlow.closePreview}
                title={t('dialog.sessionFork.title')}
                description={forkFlow.errorMessage}
                confirmLabel={t(forkFlow.errorWasConnectFailure ? 'button.retry' : 'dialog.reopen.dismiss')}
                confirmingLabel={t(forkFlow.errorWasConnectFailure ? 'button.retry' : 'dialog.reopen.dismiss')}
                isPending={forkFlow.loading}
                hideCancel
                keepOpenAfterConfirm={forkFlow.errorWasConnectFailure}
                onConfirm={async () => {
                    if (forkFlow.errorWasConnectFailure) forkFlow.retryPreview()
                    else forkFlow.closePreview()
                }}
            />
        ) : null}

        {reopenError ? (
            <ConfirmDialog
                isOpen={true}
                onClose={() => setReopenError(null)}
                title={t('dialog.reopen.errorTitle')}
                description={reopenError}
                confirmLabel={t('dialog.reopen.dismiss')}
                confirmingLabel={t('dialog.reopen.dismiss')}
                onConfirm={async () => setReopenError(null)}
                isPending={false}
                centerTitle
            />
        ) : null}

        {renameOpen ? (
            <RenameSessionDialog
                isOpen={true}
                onClose={() => setRenameOpen(false)}
                currentName={sessionName}
                onRename={renameSession}
                onSuggestTitle={api && titleSuggestionAvailable ? suggestSessionTitle : undefined}
                onUpdateSummary={api && titleSuggestionAvailable ? updateSessionSummary : undefined}
                isPending={isPending}
            />
        ) : null}

        {exportOpen ? (
            <SessionExportDialog
                isOpen={true}
                onClose={() => setExportOpen(false)}
                sessionId={s.id}
                api={api}
            />
        ) : null}

        {archiveOpen ? (
            <ArchiveSessionDialog
                isOpen={true}
                onClose={() => setArchiveOpen(false)}
                sessionId={s.id}
                sessionName={sessionName}
                active={s.active}
                onConfirm={archiveSession}
                isPending={lifecyclePending}
            />
        ) : null}

        {parkOpen ? (
            <ParkSessionDialog
                isOpen={true}
                onClose={() => setParkOpen(false)}
                sessionId={s.id}
                sessionName={sessionName}
                onConfirm={parkSession}
                isPending={lifecyclePending}
            />
        ) : null}

        {restartOpen ? (
            <ConfirmDialog
                isOpen={true}
                onClose={() => setRestartOpen(false)}
                title={t('dialog.restart.title')}
                description={t('dialog.restart.description', { name: sessionName })}
                confirmLabel={t('dialog.restart.confirm')}
                confirmingLabel={t('dialog.restart.confirming')}
                onConfirm={handleRestart}
                isPending={lifecyclePending}
                centerTitle
            />
        ) : null}

        {deleteOpen ? (
            <DeleteSessionDialog
                isOpen={true}
                sessionId={s.id}
                onClose={() => setDeleteOpen(false)}
                description={t('dialog.delete.description', { name: sessionName })}
                onConfirm={() => deleteSession(s.active)}
                isPending={lifecyclePending}
            />
        ) : null}
    </>
}
