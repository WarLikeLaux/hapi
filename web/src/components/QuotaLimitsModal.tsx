import { useEffect } from 'react'
import type { MachineQuotaSnapshot, QuotaWindow, QuotaUnavailable } from '@hapi/protocol/quotas'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useQuotas } from '@/hooks/queries/useQuotas'
import { useAppContext } from '@/lib/app-context'
import { useTranslation } from '@/lib/use-translation'
import { QuotaRow, UnavailableRow, quotaSourceParts, sortQuotaWindows } from '@/routes/settings/limits'

type LimitRow = (QuotaWindow | QuotaUnavailable) & { online: boolean }

function limitKey(source: string): string {
    // Cursor reports a single current cycle. Its duration may change between
    // measurements, while OpenCode reports independent simultaneous windows.
    const { provider, account } = quotaSourceParts(source)
    return provider === 'cursor' && !account ? provider : source
}

function latestLimits(snapshots: MachineQuotaSnapshot[]): LimitRow[] {
    const rows = new Map<string, LimitRow>()
    for (const snapshot of [...snapshots].sort((a, b) => b.receivedAt - a.receivedAt)) {
        for (const quota of snapshot.quotas) {
            const key = limitKey(quota.source)
            const previous = rows.get(key)
            if (!previous || !('measuredAt' in previous)
                || quota.measuredAt > previous.measuredAt
                || (quota.measuredAt === previous.measuredAt && snapshot.online && !previous.online)) {
                rows.set(key, { ...quota, online: snapshot.online })
            }
        }
        for (const failure of snapshot.unavailable) {
            const key = limitKey(failure.source)
            if (!rows.has(key)) {
                rows.set(key, { ...failure, online: snapshot.online })
            }
        }
    }
    // A failed OpenCode request applies to the whole provider.
    if ([...rows.values()].some(row => 'measuredAt' in row && row.source.startsWith('opencode:'))) {
        rows.delete('opencode')
    }
    return sortQuotaWindows([...rows.values()])
}

/** Quick limits glance from the sidebar header gauge button. */
export function QuotaLimitsModal(props: { isOpen: boolean; onClose: () => void }) {
    const { t } = useTranslation()
    const { api } = useAppContext()
    const { snapshots, isLoading, error, refetch } = useQuotas({ api })

    useEffect(() => {
        if (props.isOpen) {
            refetch()
        }
    }, [props.isOpen, refetch])

    const limits = latestLimits(snapshots)

    return (
        <Dialog open={props.isOpen} onOpenChange={(open) => { if (!open) props.onClose() }}>
            <DialogContent className="max-w-md sm:flex sm:max-h-[calc(100dvh-48px)] sm:flex-col">
                <DialogHeader className="sm:shrink-0">
                    <DialogTitle>{t('settings.limits.title')}</DialogTitle>
                    <DialogDescription>{t('settings.limits.summary')}</DialogDescription>
                </DialogHeader>
                <div className="mt-2 max-h-[70vh] overflow-y-auto sm:min-h-0 sm:max-h-none">
                    {isLoading ? (
                        <div className="px-1 py-4 text-sm text-[var(--app-hint)]">{t('settings.limits.loading')}</div>
                    ) : error ? (
                        <div className="px-1 py-4 text-sm text-[var(--app-hint)]">{t('settings.limits.error')}</div>
                    ) : limits.length === 0 ? (
                        <div className="px-1 py-4 text-sm text-[var(--app-hint)]">{t('settings.limits.empty')}</div>
                    ) : (
                        <div className="divide-y divide-[var(--app-divider)] overflow-hidden rounded-lg border border-[var(--app-border)]">
                            {limits.map((limit) => (
                                <div key={limit.source}>
                                    {'measuredAt' in limit
                                        ? <QuotaRow quotaWindow={limit} />
                                        : <UnavailableRow unavailable={limit} />}
                                    {!limit.online ? (
                                        <div className="-mt-2 px-3 pb-3 text-xs text-[var(--app-hint)]">{t('settings.limits.offline')}</div>
                                    ) : null}
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    )
}
