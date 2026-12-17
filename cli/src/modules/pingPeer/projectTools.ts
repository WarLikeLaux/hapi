import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { ProjectDeletionRevisionSchema, ProjectIdentitySchema, ProjectUpdateSchema } from '@hapi/protocol/apiTypes'
import { assertPeerToolsEnabled, connectPeerHub } from './pingPeer'
import { PROJECT_TOOL_NAMES } from '@/modules/common/peerTools'

const identitySchema = ProjectIdentitySchema.extend({
    machineId: ProjectIdentitySchema.shape.machineId.describe('Exact machineId from list_projects'),
    path: ProjectIdentitySchema.shape.path.describe('Absolute project directory on that machine'),
})
const shortcut = '/project-preferences/shortcut'

function projectTool<Schema extends z.ZodType>(
    name: typeof PROJECT_TOOL_NAMES[number],
    description: string,
    schema: Schema,
    call: (hub: Awaited<ReturnType<typeof connectPeerHub>>, args: z.output<Schema>) => Promise<{ data: unknown; isError?: boolean }>,
    annotations?: ToolAnnotations,
) {
    return {
        name, description, schema, annotations,
        async run(input: unknown): Promise<CallToolResult> {
            try {
                assertPeerToolsEnabled()
                const args = schema.parse(input)
                const { data, isError = false } = await call(await connectPeerHub(), args)
                return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], isError }
            } catch (error) {
                const identity = identitySchema.safeParse(input)
                return {
                    content: [{ type: 'text', text: JSON.stringify({
                        ...identity.data,
                        error: error instanceof Error ? error.message : String(error),
                    }) }],
                    isError: true,
                }
            }
        },
    }
}

export const projectTools = [
    projectTool('list_projects',
        'List HAPI projects grouped by machine, including hidden projects, saved shortcuts with zero chats, and projects inferred from chat history. Includes chat counts, display names, defaults, section, priority/pin, manualOrder (null for automatic) and folder status. Read-only.',
        z.object({
            machineId: identitySchema.shape.machineId.optional(),
            checkFolders: z.boolean().optional().describe('Check paths through online runners. Default true. Set false to skip checks.'),
        }),
        async (hub, { machineId, checkFolders }) => {
            const query = new URLSearchParams()
            if (machineId !== undefined) query.set('machineId', machineId)
            if (checkFolders === false) query.set('checkFolders', 'false')
            return { data: await hub.get(`/project-preferences/inventory?${query}`) }
        },
        { readOnlyHint: true },
    ),
    projectTool('add_project',
        'Save a project shortcut on the explicitly selected machine. Use update_project to pin it in the quick picker when it has zero chats. Does not create folders or chats.',
        identitySchema,
        async (hub, args) => ({ data: await hub.post(shortcut, args) }),
    ),
    projectTool('remove_project',
        'Remove the saved shortcut and its settings for a machine and path, preserving its chats and files. Projects with chats can still appear automatically. To keep the settings and hide the project from the picker, use update_project with hidden: true.',
        identitySchema,
        async (hub, args) => ({ data: await hub.delete(shortcut, args) }),
    ),
    projectTool('update_project',
        'Change a project display name (alias, null restores the folder name), section, visibility (hidden), pin/priority or manualOrder. Lower nonnegative integers come first within each section and pin group across machines. Use null to restore automatic order. Pin and priority are two names for the same setting. Hiding clears the default flag and preserves chats.',
        ProjectUpdateSchema,
        async (hub, args) => ({ data: await hub.patch(shortcut, args) }),
    ),
    projectTool('delete_project',
        'Permanently delete the selected project shortcut and all its HAPI chats, including history. Files stay on disk. First call without confirm to get the chat count and revision. After explicit user confirmation, call with confirm: true and that exact revision. If chats have changed, preview again.',
        identitySchema.extend({
            confirm: z.boolean().optional().describe('True only after the user approves permanent deletion of the previewed chats'),
            revision: ProjectDeletionRevisionSchema.optional().describe('Exact revision returned by the unconfirmed call'),
        }),
        async (hub, { machineId, path, confirm, revision }) => {
            const identity = { machineId, path }
            if (confirm !== true || revision === undefined) {
                const preview = await hub.post<{ sessionCount: number; activeCount: number; revision: string }>('/project-preferences/delete-preview', identity)
                return {
                    data: {
                        ...identity, chatCount: preview.sessionCount, activeChatCount: preview.activeCount,
                        revision: preview.revision,
                        error: 'Deletion requires explicit confirmation. Review the chat count, then pass confirm: true and this revision.',
                    },
                    isError: true,
                }
            }
            const result = await hub.delete<{ deletedSessionIds: string[] }>('/project-preferences/project', { ...identity, revision })
            return { data: { ...identity, deletedChatCount: result.deletedSessionIds.length, deletedSessionIds: result.deletedSessionIds } }
        },
        { destructiveHint: true },
    ),
]
