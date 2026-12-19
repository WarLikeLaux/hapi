import { renderProjectIcon } from '@/components/projectIcon'
import type { ProjectPreference } from '@/api/client'
import { SessionRowLayout, SessionWorkingIcon } from '@/components/SessionRowLayout'
import { useMemo, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import type { SessionSummary } from '@/types/api'
import { AgentFlavorIcon } from '@/components/AgentFlavorIcon'
import { MachineDeviceIcon } from '@/components/MachineDeviceIcon'
import { ScheduleIcon } from '@/components/icons'
import { HoverTooltip, SESSION_ROW_TOOLTIP_FOCUS_CLASS, useSessionRowTooltipIds } from '@/components/HoverTooltip'
import { getAttentionLabel, SessionAttentionIndicator, SessionQuestionIcon } from '@/components/SessionAttentionIndicator'
import { classifyVisibleSessionAttention } from '@/lib/sessionAttention'
import { isWorkingSession } from '@/lib/navigationBadges'
import { getSessionLastSeenAt, getSessionManualUnreadAt } from '@/lib/sessionLastSeen'
import { formatRelativeTime } from '@/lib/relativeTime'
import { formatScheduledTooltipDetail } from '@/lib/scheduledTime'
import { getCodexImportedAt, subscribeCodexImportedSessions } from '@/lib/codexImportedSessions'
import { getSessionTitle } from '@/lib/sessionTitle'
import { getSessionProjectPath } from '@/lib/sessionProjectLabel'
import { useTranslation } from '@/lib/use-translation'
import { getWorktreeSessionLabel } from '@/lib/sessionWorktreeLabel'
import { useMinuteTick } from '@/hooks/useMinuteTick'
import { attachedJobFraction, formatAttachedJobProgress, isAttachedJobStale } from '@/lib/attachedJob'

function GitBranchIcon() {
    return (
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-3 w-3 shrink-0">
            <line x1="6" y1="3" x2="6" y2="15" />
            <circle cx="6" cy="18" r="3" />
            <circle cx="18" cy="6" r="3" />
            <path d="M18 9a9 9 0 0 1-9 9" />
        </svg>
    )
}

function BulbIcon(props: { className?: string }) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={props.className}
        >
            <path d="M9 18h6" />
            <path d="M10 22h4" />
            <path d="M12 2a7 7 0 0 0-4 12c.6.6 1 1.2 1 2h6c0-.8.4-1.4 1-2a7 7 0 0 0-4-12Z" />
        </svg>
    )
}

const ATTENTION_DOT_CLASS = {
    permission: 'bg-amber-500 animate-pulse',
    input: 'bg-blue-500',
    'async-input': 'bg-blue-500',
    unread: 'bg-[var(--app-link)]',
} as const

export const PROJECT_LABEL_HUES = [0, 30, 50, 90, 135, 170, 190, 210, 230, 260, 290, 325] as const

export function getProjectLabelHue(projectIdentity: string): number {
    let hash = 2_166_136_261
    for (let index = 0; index < projectIdentity.length; index += 1) {
        hash ^= projectIdentity.charCodeAt(index)
        hash = Math.imul(hash, 16_777_619)
    }
    hash += hash << 13
    hash ^= hash >>> 7
    hash += hash << 3
    hash ^= hash >>> 17
    hash += hash << 5
    return PROJECT_LABEL_HUES[(hash >>> 0) % PROJECT_LABEL_HUES.length]
}

export function projectIconColor(path: string, hue = getProjectLabelHue(path)) {
    return `light-dark(hsl(${hue} 75% 34%), hsl(${hue} 85% 72%))`
}

export function SessionProjectBadge({ label, path, testId, className, colorHue, icon, title = path }: {
    title?: string
    colorHue?: number | null
    icon?: ReactNode
    label: string
    path?: string
    testId: string
    className: string
}) {
    const hue = colorHue ?? getProjectLabelHue(path ?? label)
    return (
        <span
            data-testid={testId}
            title={title}
            className={`${className} truncate rounded-[5px] border border-[var(--session-project-border)] bg-[var(--session-project-bg)] px-1.5 py-px font-medium leading-tight text-[var(--session-project-fg)]`}
            style={{
                '--session-project-fg': `light-dark(hsl(${hue} 78% 27%), hsl(${hue} 95% 88%))`,
                '--session-project-bg': `light-dark(hsl(${hue} 92% 89%), hsl(${hue} 68% 30%))`,
                '--session-project-border': `light-dark(hsl(${hue} 70% 72%), hsl(${hue} 68% 45%))`,
            } as CSSProperties}
        >
            {icon}
            {label}
        </span>
    )
}

function getTodoProgress(session: SessionSummary): { completed: number; total: number } | null {
    if (!session.todoProgress) return null
    if (session.todoProgress.completed === session.todoProgress.total) return null
    return session.todoProgress
}

function formatCodexImportedRelativeTime(
    value: number,
    t: (key: string, params?: Record<string, string | number>) => string
): string | null {
    const ms = value < 1_000_000_000_000 ? value * 1000 : value
    if (!Number.isFinite(ms)) return null
    const delta = Date.now() - ms
    if (delta < 60_000) return t('session.time.importedFromCodex.justNow')
    const minutes = Math.floor(delta / 60_000)
    if (minutes < 60) return t('session.time.importedFromCodex.minutesAgo', { n: minutes })
    const hours = Math.floor(minutes / 60)
    if (hours < 24) return t('session.time.importedFromCodex.hoursAgo', { n: hours })
    const days = Math.floor(hours / 24)
    if (days < 7) return t('session.time.importedFromCodex.daysAgo', { n: days })
    return formatRelativeTime(value, t)
}

export type SessionActivityTimeBasis = 'default' | 'user' | 'agent'

export function getSessionActivityTime(
    session: SessionSummary,
    basis: SessionActivityTimeBasis = 'default'
): number | null {
    if (basis === 'user') {
        return session.lastUserMessageAt ?? session.createdAt ?? session.updatedAt ?? null
    }
    if (basis === 'agent') {
        return session.lastAgentMessageAt ?? session.lastMessageAt ?? session.updatedAt ?? session.createdAt ?? null
    }
    return session.lastMessageAt ?? null
}

function getSessionTimeLabel(
    session: SessionSummary,
    t: (key: string, params?: Record<string, string | number>) => string,
    basis: SessionActivityTimeBasis = 'default',
    importedAt: number | null = null
): string | null {
    const activityTime = getSessionActivityTime(session, basis)
    if (activityTime !== null && activityTime > 0) {
        return formatRelativeTime(activityTime, t)
    }
    if (importedAt !== null) {
        return formatCodexImportedRelativeTime(importedAt, t)
    }
    return formatRelativeTime(session.lastUserMessageAt ?? session.createdAt ?? session.updatedAt, t)
}

/**
 * Presentational session row — same chrome as the sidebar SessionItem body
 * (flavor, title, thinking/attention, schedule, todos, relative time, path).
 * Used by the session list and by rich-composer mention chip tooltips.
 */
export function SessionRowSummary(props: {
    blocked?: boolean
    session: SessionSummary
    isParking?: boolean
    showPath?: boolean
    showDetailedStatus?: boolean
    selected?: boolean
    /**
     * When false, attention is a bare colored dot (no nested HoverTooltip).
     * Use false inside an already-open chip tooltip portal.
     */
    nestedTooltips?: boolean
    /** Pass from parent when the parent owns `aria-describedby` (session list). */
    attentionTooltipId?: string
    /** Recompute local unread attention when the session-list watermark changes. */
    lastSeenVersion?: number
    scheduleTooltipId?: string
    className?: string
    /** Rows inside the pinned "in progress" section skip the text label (dot only). */
    inRunningSection?: boolean
    /** Short project name shown under the title (pinned "in progress" rows). */
    projectLabel?: string
    project?: ProjectPreference
    /** Full project path retained as hover/long-press context for a compact label. */
    projectPath?: string
    /** Machine name shown beside the project in mixed-machine lists. */
    machineLabel?: string
    /** Live Git branch shown with a branch icon in the metadata line. */
    branchLabel?: string
    /** Which activity timestamp this section is ordered by. */
    activityTimeBasis?: SessionActivityTimeBasis
}) {
    const {
        session: s,
        showPath = true,
        showDetailedStatus = true,
        selected = false,
        nestedTooltips = true,
        attentionTooltipId: attentionTooltipIdProp,
        lastSeenVersion,
        scheduleTooltipId: scheduleTooltipIdProp,
        className,
        inRunningSection = false,
        projectLabel,
        projectPath,
        machineLabel,
        branchLabel,
        activityTimeBasis = 'default',
    } = props
    const { t } = useTranslation()
    const iconPath = props.project?.path ?? projectPath ?? getSessionProjectPath(s.metadata)
    const projectIcon = renderProjectIcon(iconPath, props.project?.avatarDataUrl,
        props.project?.avatarDataUrl ? 'block size-full' : 'block size-7')
    const projectTitle = projectPath && projectLabel
        ? `${projectLabel} — ${projectPath}`
        : projectLabel
    const sessionName = getSessionTitle(s)
    const worktreeLabel = getWorktreeSessionLabel(s)
    const todoProgress = getTodoProgress(s)
    const attention = useMemo(
        () => classifyVisibleSessionAttention(s, {
            selected,
            lastSeenAt: getSessionLastSeenAt(s.id),
            manualUnreadAt: getSessionManualUnreadAt(s.id, s.readState),
            detailed: showDetailedStatus,
        }),
        [s, selected, showDetailedStatus, lastSeenVersion]
    )
    const attentionLabel = attention ? getAttentionLabel(attention, t) : null
    const working = isWorkingSession(s)
    const backgroundOnly = working && !s.thinking
    const urgentAttention = attention !== null
        && (attention.kind === 'permission' || attention.kind === 'input' || attention.kind === 'async-input')
    const questionAttention = attention?.kind === 'input' || attention?.kind === 'async-input'
    const scheduledLabel = s.futureScheduledMessageCount > 1
        ? t('session.item.scheduledMessages', { count: s.futureScheduledMessageCount })
        : t('session.item.scheduledMessage')
    const hasScheduleTooltip = showDetailedStatus && s.futureScheduledMessageCount > 0
    const ownedIds = useSessionRowTooltipIds(
        Boolean(attention) && nestedTooltips && !attentionTooltipIdProp,
        hasScheduleTooltip && nestedTooltips && !scheduleTooltipIdProp
    )
    const attentionId = attentionTooltipIdProp ?? ownedIds.attentionId
    const scheduleId = scheduleTooltipIdProp ?? ownedIds.scheduleId
    useMinuteTick(true)
    const importedAt = useSyncExternalStore(subscribeCodexImportedSessions, () => (
        s.metadata?.flavor === 'codex' ? getCodexImportedAt(s.metadata.agentSessionId) : null
    ), () => null)
    const timeLabel = getSessionTimeLabel(s, t, activityTimeBasis, importedAt)
    const activeJob = s.attachedJob?.status === 'running' ? s.attachedJob : null
    const jobFraction = activeJob ? attachedJobFraction(activeJob) : null
    const jobStale = activeJob ? isAttachedJobStale(activeJob) : false

    return (
        <SessionRowLayout
            className={className}
            active={s.active || props.isParking === true}
            title={sessionName}
            avatar={projectIcon ? (
                <span aria-hidden="true" className="relative block size-full"
                    style={{ color: projectIconColor(iconPath ?? '', props.project?.colorHue ?? undefined) }}>
                    {projectIcon}
                    <span className="absolute -bottom-0.5 -right-0.5 flex size-[17px] items-center justify-center rounded-full bg-[var(--app-bg)] p-[2px] text-[var(--app-fg)]">
                        <AgentFlavorIcon flavor={s.metadata?.flavor} className="h-full w-full" avatar />
                    </span>
                </span>
            ) : <span className="contents" aria-hidden="true"><AgentFlavorIcon flavor={s.metadata?.flavor} className="h-full w-full" avatar /></span>}
            titleIndicator={attention?.kind === 'background' && nestedTooltips && attentionId ? (
                <SessionAttentionIndicator
                    attention={attention}
                    summary={s}
                    label={attentionLabel ?? ''}
                    tooltipId={attentionId}
                />
            ) : working ? (
                <span className="inline-flex shrink-0" role="img" aria-label={t(backgroundOnly ? 'session.item.background' : 'session.item.running')}>
                    <SessionWorkingIcon background={backgroundOnly} />
                </span>
            ) : null}
            indicators={<>
                {attention?.kind === 'unread' && nestedTooltips && attentionId ? (
                    <SessionAttentionIndicator
                        attention={attention}
                        summary={s}
                        label={attentionLabel ?? ''}
                        tooltipId={attentionId}
                    />
                ) : attention?.kind === 'unread' ? (
                    <span
                        className={`inline-flex h-2 w-2 shrink-0 rounded-full ${ATTENTION_DOT_CLASS.unread}`}
                        title={attentionLabel ?? undefined}
                        aria-label={attentionLabel ?? undefined}
                    />
                ) : urgentAttention && nestedTooltips && attentionId ? (
                    <SessionAttentionIndicator
                        attention={attention}
                        summary={s}
                        label={attentionLabel ?? ''}
                        tooltipId={attentionId}
                    />
                ) : questionAttention ? (
                    <SessionQuestionIcon
                        label={(s.pendingAsyncQuestionsCount ?? 0) > 1 ? t('session.question.count', { count: s.pendingAsyncQuestionsCount! }) : attentionLabel ?? ''}
                        title={attentionLabel ?? undefined}
                    />
                ) : urgentAttention ? (
                    <span
                        className={`inline-flex h-2 w-2 shrink-0 rounded-full ${ATTENTION_DOT_CLASS[attention.kind]}`}
                        title={attentionLabel ?? undefined}
                        aria-label={attentionLabel ?? undefined}
                    />
                ) : backgroundOnly && !attention && !inRunningSection ? (
                    <span className="shrink-0 text-[11px] font-medium leading-none text-[var(--app-badge-success-text)]">
                        {t('session.item.running')}
                    </span>
                ) : !props.blocked && !working && s.active && (s.pendingRequestsCount ?? 0) > 0 ? (
                    <span
                        className="inline-flex shrink-0 items-center gap-1 text-[var(--app-badge-warning-text)]"
                        title={t('session.item.pending')}
                    >
                        <span className="h-1.5 w-1.5 rounded-full bg-current animate-pulse" aria-hidden="true" />
                        {!inRunningSection ? (
                            <span className="text-[11px] font-medium leading-none">{t('session.item.pending')}</span>
                        ) : null}
                    </span>
                ) : null}
                {hasScheduleTooltip && nestedTooltips && scheduleId ? (
                    <HoverTooltip
                        id={scheduleId}
                        target={<ScheduleIcon className="h-3.5 w-3.5 text-[var(--app-hint)]" />}
                        side="bottom"
                        align="start"
                        className="shrink-0"
                        revealOnParentFocusClass={SESSION_ROW_TOOLTIP_FOCUS_CLASS}
                    >
                        <span className="block">
                            <span className="block font-medium">{scheduledLabel}</span>
                            <span className="mt-1 block text-[var(--app-hint)]">
                                {formatScheduledTooltipDetail(s, t)}
                            </span>
                        </span>
                    </HoverTooltip>
                ) : hasScheduleTooltip ? (
                    <span className="shrink-0" aria-label={scheduledLabel} title={scheduledLabel}>
                        <ScheduleIcon className="h-3.5 w-3.5 text-[var(--app-hint)]" />
                    </span>
                ) : null}
            </>}
            trailing={props.isParking ? (
                <span role="status" className="whitespace-nowrap text-[var(--app-hint)]">{t('dialog.park.confirming')}</span>
            ) : <>
                {todoProgress ? (
                    <span className="flex shrink-0 items-center gap-1 text-[var(--app-hint)]">
                        <BulbIcon className="h-3 w-3" />
                        {todoProgress.completed}/{todoProgress.total}
                    </span>
                ) : null}
                {!props.blocked && !attention && s.pendingRequestsCount > 0 ? (
                    <span className="shrink-0 text-[var(--app-badge-warning-text)]">
                        {t('session.item.pending')} {s.pendingRequestsCount}
                    </span>
                ) : null}
                {timeLabel ? (
                    <span className="min-w-0 truncate whitespace-nowrap tabular-nums text-[var(--app-hint)]">{timeLabel}</span>
                ) : null}
            </>}
        >
            {projectLabel || machineLabel || branchLabel ? (
                <div className="flex min-w-0 items-center gap-2 text-xs text-[var(--app-hint)]" title={[projectTitle, machineLabel, branchLabel].filter(Boolean).join(' · ')}>
                    {projectLabel ? (
                        <SessionProjectBadge label={projectLabel} path={projectPath} title={projectTitle} colorHue={props.project?.colorHue}
                            testId="session-project-label" className="min-w-0 max-w-full" />
                    ) : null}
                    {machineLabel ? (
                        <span data-testid="session-machine-label" className="inline-flex min-w-0 max-w-[55%] shrink-0 items-center gap-1" title={machineLabel}>
                            <MachineDeviceIcon label={machineLabel} />
                            <span className="truncate">{machineLabel}</span>
                        </span>
                    ) : null}
                    {branchLabel ? (
                        <span className="inline-flex min-w-0 items-center gap-1" title={branchLabel}>
                            <GitBranchIcon />
                            <span className="truncate">{branchLabel}</span>
                        </span>
                    ) : null}
                </div>
            ) : showPath || worktreeLabel ? (
                <div
                    className="truncate text-xs text-[var(--app-hint)]"
                    title={worktreeLabel
                        ? s.metadata?.worktree?.worktreePath ?? s.metadata?.path
                        : undefined}
                >
                    {worktreeLabel ?? s.metadata?.path ?? s.id}
                </div>
            ) : null}
            {activeJob ? (
                <div
                    className={`flex min-w-0 items-center gap-2 text-xs ${jobStale ? 'text-[var(--app-badge-warning-text)]' : 'text-[var(--app-hint)]'}`}
                    title={activeJob.detail ?? activeJob.label}
                >
                    <span className="min-w-0 flex-1 truncate">
                        {activeJob.label} · {formatAttachedJobProgress(activeJob, Date.now(), {
                            left: t('session.item.attachedJob.left'),
                            running: t('session.item.attachedJob.running'),
                            noHeartbeat: t('session.item.attachedJob.noHeartbeat'),
                        })}
                    </span>
                    {jobFraction !== null ? (
                        <progress
                            aria-label={activeJob.label}
                            value={jobFraction}
                            max={1}
                            className="h-1 w-12 shrink-0 accent-[var(--app-link)]"
                        />
                    ) : null}
                </div>
            ) : null}
        </SessionRowLayout>
    )
}
