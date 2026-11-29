import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { useState } from 'react'
import { usePwaUpdateContext } from '@/lib/pwa-update-context'
import { useTranslation } from '@/lib/use-translation'
import { useVoiceOptional } from '@/lib/voice-context'
import { resetAppCaches } from '@/lib/appCacheReset'

export function PwaUpdateBanner({ topClassName, inStatusStack = false }: { topClassName?: string; inStatusStack?: boolean } = {}) {
    const { t } = useTranslation()
    const isOnline = useOnlineStatus()
    const { updating, updateFailed } = usePwaUpdateContext()
    const [resetting, setResetting] = useState(false)

    if (!updating && !updateFailed) {
        return null
    }

    const topClass = topClassName ?? (isOnline
        ? 'top-[calc(env(safe-area-inset-top)+0.5rem)]'
        : 'top-[calc(env(safe-area-inset-top)+2.5rem)]')
    const placement = inStatusStack ? 'mx-4 mt-2 shrink-0' : `fixed left-4 right-4 z-50 ${topClass}`

    return (
        <div
            data-testid="pwa-update-banner"
            role="status"
            aria-live="polite"
            className={`${placement} bg-[var(--app-secondary-bg)] border border-[var(--app-border)] rounded-lg p-4 shadow-lg`}
        >
            <p className="text-sm font-medium text-[var(--app-fg)]">
                {t(updateFailed ? 'pwa.updateFailed.title' : 'pwa.updating.title')}
            </p>
            <p className="text-xs text-[var(--app-hint)] mt-0.5">
                {t(updateFailed ? 'pwa.updateFailed.body' : 'pwa.updating.body')}
            </p>
            {updateFailed ? (
                <button
                    type="button"
                    disabled={resetting}
                    onClick={() => {
                        setResetting(true)
                        const fallback = window.setTimeout(() => window.location.reload(), 15_000)
                        void resetAppCaches()
                            .catch((error) => console.error('App cache reset failed:', error))
                            .finally(() => {
                                window.clearTimeout(fallback)
                                window.location.reload()
                            })
                    }}
                    className="mt-3 min-h-11 rounded-lg bg-[var(--app-fg)] px-3 py-2 text-sm font-medium text-[var(--app-bg)] disabled:opacity-50"
                >
                    {t(resetting ? 'settings.about.resetCache.busy' : 'pwa.updateFailed.reload')}
                </button>
            ) : null}
        </div>
    )
}

export function PwaUpdateBannerWithStatusOffset({
    isSyncing,
    isReconnecting,
    inStatusStack,
}: {
    isSyncing: boolean
    isReconnecting: boolean
    inStatusStack?: boolean
}) {
    const voice = useVoiceOptional()
    const hasTopStatusBanner =
        isSyncing ||
        isReconnecting ||
        Boolean(voice && voice.status === 'error' && voice.errorMessage)

    return (
        <PwaUpdateBanner
            inStatusStack={inStatusStack}
            topClassName={hasTopStatusBanner
                ? 'top-[calc(env(safe-area-inset-top)+3rem)]'
                : undefined}
        />
    )
}
