import { usesSessionModelReasoningEffort } from '@hapi/protocol'

/** Labels shared by SessionHeader and composer StatusBar for supported reasoning providers. */

export function formatCompactReasoningLabel(effort?: string | null): string {
    const normalized = effort?.trim().toLowerCase()
    if (!normalized || normalized === 'default') return 'default'
    return normalized
}

export function formatReasoningLabel(effort?: string | null, showLabel = true): string {
    const value = formatCompactReasoningLabel(effort)
    return showLabel ? `reasoning ${value}` : value
}

/**
 * Status metadata comes from different session fields by agent protocol:
 * Codex publishes model reasoning effort, while Pi publishes effort.
 * OpenCode also publishes model reasoning effort; an empty value is unknown.
 */
export function getReasoningEffortForFlavor(
    agentFlavor: string | null | undefined,
    modelReasoningEffort?: string | null,
    effort?: string | null
): string | null {
    if (usesSessionModelReasoningEffort(agentFlavor)) {
        return modelReasoningEffort?.trim() || null
    }
    if (agentFlavor === 'pi') {
        return effort?.trim() || null
    }
    return null
}

export function shouldShowReasoningStatusLabel(
    agentFlavor: string | null | undefined,
    reasoningEffort?: string | null
): boolean {
    if (usesSessionModelReasoningEffort(agentFlavor)) return true
    return agentFlavor === 'pi' && Boolean(reasoningEffort?.trim())
}
