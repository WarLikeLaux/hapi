import { z } from 'zod'
import { CodexServiceTierSchema } from './schemas'
import { AgentFlavorSchema, CREATABLE_AGENT_FLAVORS } from './modes'

export const REVIEW_SCOPES = ['task', 'changes', 'branch', 'project'] as const
// These providers support the judge's inspect_peer and ping_peer with hub receipts.
export const REVIEW_JUDGES = ['codex', 'claude'] as const

const level = z.string().regex(/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,63}$/)
const ReviewSeatSchema = z.object({
    modelReasoningEffort: level.optional(),
    effort: level.optional(),
    serviceTier: CodexServiceTierSchema.optional(),
    agent: AgentFlavorSchema.refine(agent => CREATABLE_AGENT_FLAVORS.includes(agent)),
    model: z.string().trim().min(1).max(256).regex(/^[^-\s][^\s\x00-\x1f]*$/).optional(),
}).strict()

export const ProjectReviewSchema = z.object({
    requestId: z.string().uuid(),
    scope: z.enum(REVIEW_SCOPES),
    base: z.string().trim().min(1).max(256).regex(/^[\w][\w./-]*$/).optional(),
    prompt: z.string().trim().min(1).max(12000),
    judge: ReviewSeatSchema.extend({ agent: z.enum(REVIEW_JUDGES) }),
    reviewers: z.array(ReviewSeatSchema).min(2).max(5),
    language: z.enum(['ru', 'en']),
}).strict().refine(input => [input.judge, ...input.reviewers].every(seat =>
    (!seat.serviceTier || seat.agent === 'codex')
    && (!seat.effort || seat.agent === 'claude')
    && (!seat.modelReasoningEffort || seat.agent === 'codex' || seat.agent === 'opencode')
)).refine(input => input.scope !== 'branch' || Boolean(input.base))

export type ReviewSeat = z.infer<typeof ReviewSeatSchema>
export type ProjectReview = z.infer<typeof ProjectReviewSchema>
export type ProjectReviewResult = {
    groupId: string
    judgeId?: string
    failures: string[]
    started: boolean
}
