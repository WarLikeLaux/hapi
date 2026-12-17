// Deep component imports on purpose: the package root re-exports ./features,
// which pulls in uninstalled peer deps (@lobehub/ui, antd). The Mono/Color
// components only depend on react and es-toolkit.
import AntigravityMono from '@lobehub/icons/es/Antigravity/components/Mono'
import ClaudeColor from '@lobehub/icons/es/Claude/components/Color'
import CursorMono from '@lobehub/icons/es/Cursor/components/Mono'
import DeepSeekColor from '@lobehub/icons/es/DeepSeek/components/Color'
import GeminiColor from '@lobehub/icons/es/Gemini/components/Color'
import GlmvMono from '@lobehub/icons/es/GLMV/components/Mono'
import GrokMono from '@lobehub/icons/es/Grok/components/Mono'
import KimiMono from '@lobehub/icons/es/Kimi/components/Mono'
import MinimaxMono from '@lobehub/icons/es/Minimax/components/Mono'
import OpenAIMono from '@lobehub/icons/es/OpenAI/components/Mono'
import SparkMono from '@lobehub/icons/es/Spark/components/Mono'
import type { IconType } from '@lobehub/icons/es/types'
import { CopilotIcon } from '@/components/icons/CopilotIcon'
import { useClaudeGlmBranding } from '@/lib/claudeGlmBranding'

// Brand logos per agent flavor. Color variant where it stays visible on both
// light and dark surfaces (claude/gemini); Mono (currentColor) where the
// package ships no Color variant — or where, like KimiColor, the main glyph is
// hard-coded #fff and would vanish on the default light theme. Codex wears the
// OpenAI flower (fork hook: the Codex CLI talks to ChatGPT). OpenCode wears
// the Spark flame as Mono so it follows the theme; Spark Color is iFlytek
// cyan/red and would not match the other marks. Antigravity wears its Mono
// arch for the same reason.
const FLAVOR_LOGOS: Record<string, IconType> = {
    agy: AntigravityMono,
    claude: ClaudeColor,
    codex: OpenAIMono,
    dsh: DeepSeekColor,
    cursor: CursorMono,
    gemini: GeminiColor,
    grok: GrokMono,
    kimi: KimiMono,
    minimax: MinimaxMono,
    opencode: SparkMono,
}

// Fork hook: with the hub's `claudeBrandedAsGlm` setting on, the claude
// flavor (wired to GLM models via z.ai) wears the GLM-V mark instead
// (Mono, so it follows the theme like the codex OpenAI flower).
const GLM_BRANDED_LOGOS: Record<string, IconType> = {
    claude: GlmvMono,
}

function PiLogo({ avatar }: { avatar: boolean }) {
    return (
        <svg viewBox={avatar ? '165.29 165.29 469.43 469.43' : '0 0 800 800'} width="100%" height="100%" fill="currentColor">
            <path fillRule="evenodd" d="M165.29 165.29h352.07V400H400v117.36H282.65v117.36H165.29zM282.65 282.65V400H400V282.65z" />
            <path d="M517.36 400h117.36v234.72H517.36z" />
        </svg>
    )
}

const UNKNOWN_FLAVOR_BADGE = {
    label: 'Un',
    colors: 'bg-[var(--app-secondary-bg)] text-[var(--app-hint)]',
}

export function AgentFlavorIcon({ flavor, className, avatar = false, 'data-testid': dataTestId }: {
    flavor?: string | null
    className?: string
    /** Fill the session avatar with the mark and use its theme foreground. */
    avatar?: boolean
    'data-testid'?: string
}) {
    const normalized = (flavor ?? '').trim().toLowerCase()
    const claudeGlmBranded = useClaudeGlmBranding()
    const sizeClass = className ?? 'h-4 w-4'
    if (normalized === 'copilot') {
        return (
            <span
                aria-hidden="true"
                data-testid={dataTestId}
                className={`inline-flex items-center justify-center leading-none ${avatar ? 'text-[var(--app-fg)]' : 'text-[#24292f] dark:text-[#e6edf3]'} ${sizeClass}`}
            >
                <CopilotIcon size="100%" />
            </span>
        )
    }

    const Logo = (claudeGlmBranded ? GLM_BRANDED_LOGOS[normalized] : undefined) ?? FLAVOR_LOGOS[normalized]

    if (Logo) {
        return (
            <span
                aria-hidden="true"
                data-testid={dataTestId}
                className={`inline-flex items-center justify-center leading-none ${sizeClass}`}
            >
                <Logo size="100%" />
            </span>
        )
    }

    if (normalized === 'pi') {
        return (
            <span
                aria-hidden="true"
                data-testid={dataTestId}
                className={`inline-flex items-center justify-center leading-none text-[var(--app-fg)] ${sizeClass}`}
            >
                <PiLogo avatar={avatar} />
            </span>
        )
    }

    const badge = UNKNOWN_FLAVOR_BADGE
    return (
        <span
            aria-hidden="true"
            data-testid={dataTestId}
            className={`inline-flex items-center justify-center rounded-sm text-[8px] font-semibold leading-none ${badge.colors} ${sizeClass}`}
        >
            {badge.label}
        </span>
    )
}
