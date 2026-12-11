import { useMemo } from 'react'
import type { Session } from '@/types/api'
import type { ApiClient } from '@/api/client'
import { resolveSessionModelLabel, type SessionCodexModelOption, type SessionModelLabel } from '@/lib/sessionModelLabel'
import { useMinimaxModelsForSession } from '@/hooks/queries/useMinimaxModelsForSession'
import { useOpencodeSessionModels } from '@/hooks/queries/useOpencodeModels'

export function useSessionModelLabel(args: {
    session: Session
    api: ApiClient | null
    codexModelOption?: SessionCodexModelOption
}): SessionModelLabel | null {
    const agentFlavor = args.session.metadata?.flavor ?? null
    const isMinimax = agentFlavor === 'minimax'

    const minimaxState = useMinimaxModelsForSession({
        api: args.api,
        sessionId: args.session.id,
        enabled: isMinimax && args.session.active,
    })

    const opencode = useOpencodeSessionModels({
        api: args.api,
        sessionId: args.session.id,
        enabled: agentFlavor === 'opencode',
        active: args.session.active,
        model: agentFlavor === 'opencode' ? args.session.model : undefined,
    })

    return useMemo(
        () => agentFlavor === 'opencode'
            ? (opencode.label ? { key: 'session.item.model', value: opencode.label } : null)
            : resolveSessionModelLabel({
                session: args.session,
                agentFlavor,
                currentModelId: minimaxState.currentModelId,
                availableModels: minimaxState.availableModels,
                catalogEnabled: isMinimax && args.session.active,
                codexModelOption: args.codexModelOption,
            }),
        [args.session, args.codexModelOption, agentFlavor, isMinimax, minimaxState.currentModelId, minimaxState.availableModels, opencode.label]
    )
}
