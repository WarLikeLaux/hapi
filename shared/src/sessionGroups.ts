import { z } from 'zod'

export const SessionGroupMemberSchema = z.object({
    sessionId: z.string().min(1),
    pinned: z.boolean(),
})
export const SessionGroupSchema = z.object({
    id: z.string(),
    name: z.string(),
    version: z.number().int().positive(),
    updatedAt: z.number(),
    pinned: z.boolean().optional(),
    parked: z.boolean(),
    closed: z.boolean(),
    members: z.array(SessionGroupMemberSchema),
    closedChats: z.array(z.object({
        sessionId: z.string(),
        title: z.string(),
        closedAt: z.number().nullable(),
    })).optional(),
})
export const CreateSessionGroupSchema = z.object({ name: z.string().trim().min(1).max(120) })
export const UpdateSessionGroupSchema = CreateSessionGroupSchema.extend({
    version: z.number().int().positive(),
    pinned: z.boolean().optional(),
    parked: z.boolean().optional(),
    members: z.array(SessionGroupMemberSchema).max(2000),
}).refine(value => new Set(value.members.map(member => member.sessionId)).size === value.members.length, 'Duplicate chats')
export type SessionGroup = z.infer<typeof SessionGroupSchema>
export type UpdateSessionGroup = z.infer<typeof UpdateSessionGroupSchema>

export type SessionGroupLifecycleResult = {
    group: SessionGroup
    failures: { sessionId: string; message: string }[]
}
