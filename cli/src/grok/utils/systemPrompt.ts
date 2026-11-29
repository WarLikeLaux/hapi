import { SKILL_LOOKUP_INSTRUCTION } from '@/modules/common/skillLookupInstruction'
import { withSessionJobInstruction } from '@/modules/common/sessionJobInstruction'
import { withSessionSummaryInstruction } from '@/modules/common/sessionSummaryInstruction'
import { buildTitleInstruction } from '@/modules/common/titleInstruction'

export const GROK_TITLE_INSTRUCTION =
    `${buildTitleInstruction('hapi_change_title')}\n${SKILL_LOOKUP_INSTRUCTION}`

export function getGrokTitleInstruction(env: NodeJS.ProcessEnv = process.env): string {
    return withSessionSummaryInstruction(withSessionJobInstruction(GROK_TITLE_INSTRUCTION), env)
}
