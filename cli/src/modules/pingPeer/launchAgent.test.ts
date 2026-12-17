import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { ApiSessionClient } from '@/api/apiSession'

const config = vi.hoisted(() => ({ apiUrl: '' }))
vi.mock('@/configuration', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/configuration')>()
    return { ...actual, configuration: { ...actual.configuration, get apiUrl() { return config.apiUrl } } }
})
vi.mock('@/api/auth', () => ({ getAuthToken: () => 'test-cli:team' }))

import { startHappyServer } from '@/claude/utils/startHappyServer'

type ToolReply = { isError?: boolean; content: Array<{ type: string; text?: string }> }

describe('HAPI caller tools over HTTP MCP', () => {
    let hub: Server
    let stopMcp: () => void
    let mcpUrl: string
    let clients: Client[]
    let groupBodies: Record<string, unknown>[]
    let loseGroupResponse: boolean
    let spawnBodies: Record<string, unknown>[]
    let messageBodies: Record<string, unknown>[]
    let loseSpawnResponse: boolean
    let rejectMessageOnce: boolean
    let available: boolean
    let projectCalls: { method: string | undefined; path: string; body: Record<string, unknown> }[]
    const project = { machineId: 'runner-one', path: '/code/project' }
    const revision = 'a'.repeat(64)

    beforeEach(async () => {
        clients = []
        spawnBodies = []
        groupBodies = []
        loseGroupResponse = false
        messageBodies = []
        loseSpawnResponse = false
        rejectMessageOnce = false
        available = true
        projectCalls = []
        const machine = { id: 'runner-one', metadata: { host: 'dev', workspaceRoots: ['/code'] } }
        const sessions = [
            { id: 'caller', active: true, metadata: { machineId: machine.id, path: '/code/project', flavor: 'codex' } },
            { id: 'spawned', active: true, metadata: { machineId: machine.id, path: '/code/project', flavor: 'codex' } },
        ]
        hub = createServer(async (req, res) => {
            let raw = ''
            for await (const chunk of req) raw += chunk
            const body = raw ? JSON.parse(raw) : {}
            const reply = (value: unknown, status = 200) => {
                res.writeHead(status, { 'Content-Type': 'application/json' })
                res.end(JSON.stringify(value))
            }
            const path = req.url
            if (path === '/api/auth') {
                if (body.accessToken !== 'test-cli:team') return reply({ error: 'wrong namespace' }, 401)
                return reply({ token: 'test-jwt' })
            }
            if (req.headers.authorization !== 'Bearer test-jwt') return reply({ error: 'unauthorized' }, 401)
            if (path?.startsWith('/api/project-preferences/')) {
                projectCalls.push({ method: req.method, path, body })
                if (path.startsWith('/api/project-preferences/inventory')) {
                    return reply({ machines: [{ machineId: project.machineId, projects: [{ ...project, manualOrder: 3, chatCount: 2 }] }] })
                }
                if (path === '/api/project-preferences/shortcut') {
                    if (req.method === 'POST') return reply({ project: body, added: true })
                    if (req.method === 'PATCH') return reply({ project: body })
                    if (req.method === 'DELETE') return reply({ ...body, removed: true })
                }
                if (path === '/api/project-preferences/delete-preview' && req.method === 'POST') {
                    return reply({ sessionCount: 2, activeCount: 1, revision })
                }
                if (path === '/api/project-preferences/project' && req.method === 'DELETE' && body.revision === revision) {
                    return reply({ deletedSessionIds: ['one', 'two'] })
                }
            }
            const group = { id: 'group-hapi', name: 'HAPI', version: 2, updatedAt: 100, members: [{ sessionId: 'caller', pinned: true }, { sessionId: 'spawned', pinned: false }] }
            if (path === '/api/groups' && req.method === 'POST') {
                groupBodies.push(body)
                if (loseGroupResponse) { loseGroupResponse = false; return req.socket.destroy() }
                return reply({ group }, 201)
            }
            if (path === '/api/groups') return reply({ groups: [group] })
            if (path === '/api/sessions/caller/group') return reply({ group })
            if (path === '/api/groups/group-hapi/members' && req.method === 'POST') { groupBodies.push(body); return reply({ ok: true }) }
            if (path === '/api/sessions/caller/unlock-title' && req.method === 'POST') { groupBodies.push(body); return reply({ ok: true }) }
            if (path === '/api/groups/group-hapi' && req.method === 'PUT') { groupBodies.push(body); return reply({ group: body }) }
            if (path === '/api/groups/group-hapi') return reply({ group, sessions })
            if (path === '/api/groups/foreign') return reply({ error: 'Group not found' }, 404)
            if (path === '/api/machines') return reply({ machines: [machine] })
            if (path === '/api/sessions') return reply({ sessions })
            if (path === '/api/sessions/caller') return reply({ session: sessions[0] })
            if (path === '/api/sessions/spawned') return reply({ session: sessions[1] })
            if (path === '/api/machines/runner-one/list-directory') return reply({ success: true, entries: [{ name: 'project', type: 'directory' }, { name: 'other', type: 'directory' }, { name: 'readme', type: 'file' }] })
            if (path === '/api/machines/runner-one/agent-availability') return reply({ agents: [{ agent: 'codex', available, defaultModelName: 'Configured Codex' }, { agent: 'claude', available: true }, { agent: 'gemini', available: true }] })
            if (path === '/api/machines/runner-one/paths/exists') return reply({ exists: { '/code/project': true } })
            if (path === '/api/machines/runner-one/spawn') {
                spawnBodies.push(body)
                if (loseSpawnResponse) return req.socket.destroy()
                return reply({ type: 'success', sessionId: 'spawned' })
            }
            if (path === '/api/sessions/spawned/messages') {
                messageBodies.push(body)
                if (rejectMessageOnce) {
                    rejectMessageOnce = false
                    return reply({ error: 'temporary disconnect' }, 503)
                }
                return reply({ ok: true })
            }
            return reply({ error: `Unexpected route ${path}` }, 404)
        })
        await new Promise<void>((resolve) => hub.listen(0, '127.0.0.1', resolve))
        config.apiUrl = `http://127.0.0.1:${(hub.address() as AddressInfo).port}`
        const mcp = await startHappyServer({ sessionId: 'caller', updateMetadata: vi.fn() } as unknown as ApiSessionClient)
        stopMcp = mcp.stop
        mcpUrl = mcp.url
    })

    afterEach(async () => {
        await Promise.all(clients.map((client) => client.close()))
        stopMcp()
        hub.closeAllConnections()
        await new Promise<void>((resolve) => hub.close(() => resolve()))
    })

    async function connect(url = mcpUrl) {
        const client = new Client({ name: 'launch-test', version: '1' })
        clients.push(client)
        await client.connect(new StreamableHTTPClientTransport(new URL(url)))
        return client
    }

    const task = { project: 'project', message: 'Implement the task', requestId: 'task-1' }
    async function launch(client: Client, args = task) {
        return await client.callTool({ name: 'launch_agent', arguments: args }) as ToolReply
    }

    it('manages existing group chats and rejects stale or incomplete tab lists', async () => {
        const client = await connect()
        const added = await client.callTool({ name: 'add_group_chat', arguments: { groupId: 'group-hapi' } }) as ToolReply
        expect(added.isError).toBeFalsy()
        expect(groupBodies.at(-1)).toEqual({ sessionId: 'caller' })
        const members = [{ sessionId: 'spawned', pinned: true }, { sessionId: 'caller', pinned: false }]
        const arranged = await client.callTool({ name: 'arrange_group_tabs', arguments: { groupId: 'group-hapi', version: 2, members } }) as ToolReply
        expect(arranged.isError).toBeFalsy()
        expect(groupBodies.at(-1)).toMatchObject({ version: 2, members })
        expect((await client.callTool({ name: 'arrange_group_tabs', arguments: { groupId: 'group-hapi', version: 1, members } }) as ToolReply).isError).toBe(true)
        expect((await client.callTool({ name: 'arrange_group_tabs', arguments: { groupId: 'group-hapi', version: 2, members: members.slice(0, 1) } }) as ToolReply).isError).toBe(true)
        const unlocked = await client.callTool({ name: 'unlock_title', arguments: { expectedName: 'Protected', expectedLock: 'agent' } }) as ToolReply
        expect(unlocked.isError).toBeFalsy()
        expect(groupBodies.at(-1)).toEqual({ expectedName: 'Protected', expectedLock: 'agent' })
    })

    it('discovers workspace and recent project paths with launchable native defaults', async () => {
        const client = await connect()
        const result = await client.callTool({ name: 'list_launch_options', arguments: {} }) as ToolReply
        expect(result.isError).toBe(false)
        const options = JSON.parse(result.content[0]!.text!)
        expect(options.machines[0]).toMatchObject({ id: 'runner-one', projects: ['/code', '/code/other', '/code/project'], agents: [{ agent: 'codex', available: true, defaultModelName: 'Configured Codex' }, { agent: 'claude', available: true }], discoveryErrors: [] })
    })

    it('lists project data read-only and routes shortcut changes independently of chat deletion', async () => {
        const client = await connect()
        const listed = (await client.listTools()).tools.find(tool => tool.name === 'list_projects')
        expect(listed?.annotations?.readOnlyHint).toBe(true)
        const call = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args }) as Promise<ToolReply>
        const list = await call('list_projects', { machineId: project.machineId, checkFolders: false })
        expect(list.isError).toBe(false)
        expect(JSON.parse(list.content[0]!.text!)).toEqual({ machines: [{ machineId: project.machineId, projects: [{ ...project, manualOrder: 3, chatCount: 2 }] }] })
        expect((await call('add_project', { path: project.path })).isError).toBe(true)
        expect((await call('add_project', project)).isError).toBe(false)
        const update = { ...project, manualOrder: 1, alias: 'Renamed', pinned: true, hidden: true }
        const reset = { ...project, manualOrder: null }
        expect((await call('update_project', update)).isError).toBe(false)
        expect((await call('update_project', reset)).isError).toBe(false)
        expect((await call('remove_project', project)).isError).toBe(false)
        expect(projectCalls).toEqual([
            { method: 'GET', path: '/api/project-preferences/inventory?machineId=runner-one&checkFolders=false', body: {} },
            { method: 'POST', path: '/api/project-preferences/shortcut', body: project },
            { method: 'PATCH', path: '/api/project-preferences/shortcut', body: update },
            { method: 'PATCH', path: '/api/project-preferences/shortcut', body: reset },
            { method: 'DELETE', path: '/api/project-preferences/shortcut', body: project },
        ])
    })

    it('reports the deletion count and requires both confirmation and the reviewed revision', async () => {
        const client = await connect()
        const call = (args: Record<string, unknown>) => client.callTool({ name: 'delete_project', arguments: args }) as Promise<ToolReply>
        for (const args of [project, { ...project, confirm: false, revision }, { ...project, confirm: true }]) {
            const refused = await call(args)
            expect(refused.isError).toBe(true)
            expect(JSON.parse(refused.content[0]!.text!)).toMatchObject({ ...project, chatCount: 2, activeChatCount: 1, revision })
        }
        expect(projectCalls.every(call => call.method === 'POST' && call.path.endsWith('/delete-preview'))).toBe(true)
        expect(projectCalls).toHaveLength(3)
        const deleted = await call({ ...project, confirm: true, revision })
        expect(deleted.isError).toBe(false)
        expect(JSON.parse(deleted.content[0]!.text!)).toEqual({ ...project, deletedChatCount: 2, deletedSessionIds: ['one', 'two'] })
        expect(projectCalls.at(-1)).toEqual({ method: 'DELETE', path: '/api/project-preferences/project', body: { ...project, revision } })
    })

    it('launches with native model/effort, maximum permissions and delivers the initial task', async () => {
        const result = await launch(await connect())
        expect(result.isError).toBe(false)
        expect(JSON.parse(result.content[0]!.text!)).toEqual({ sessionId: 'spawned', url: '/sessions/spawned', messageDelivered: true })
        expect(spawnBodies).toEqual([{ directory: '/code/project', agent: 'codex', permissionMode: 'yolo', yolo: true, startingMode: 'remote', sessionType: 'simple' }])
        expect(messageBodies).toEqual([{ text: task.message, localId: 'launch:caller:task-1' }])
    })

    it('forwards mute when launching a session', async () => {
        const client = await connect()
        const result = await client.callTool({ name: 'launch_agent', arguments: { ...task, muted: true } }) as ToolReply
        expect(result.isError).toBe(false)
        expect(spawnBodies[0]?.muted).toBe(true)
    })

    it.each(['fast', 'standard', 'ultrafast'])('launches Codex with explicit %s tier and protects retries from tier changes', async (serviceTier) => {
        const client = await connect()
        const args = { ...task, serviceTier }
        expect((await client.callTool({ name: 'launch_agent', arguments: args })).isError).toBe(false)
        expect(spawnBodies[0]?.serviceTier).toBe(serviceTier)
        const changed = await client.callTool({ name: 'launch_agent', arguments: { ...args, serviceTier: serviceTier === 'fast' ? 'standard' : 'fast' } }) as ToolReply
        expect(changed.isError).toBe(true)
        expect(changed.content[0]?.text).toContain('different arguments')
        expect(spawnBodies).toHaveLength(1)
    })

    it('rejects unsupported executors and invalid tiers before spawning', async () => {
        const client = await connect()
        const unsupported = await client.callTool({ name: 'launch_agent', arguments: { ...task, agent: 'claude', serviceTier: 'standard' } }) as ToolReply
        expect(unsupported.isError).toBe(true)
        expect(unsupported.content[0]?.text).toContain('only supported for codex')
        expect((await client.callTool({ name: 'launch_agent', arguments: { ...task, serviceTier: 'priority' } })).isError).toBe(true)
        expect(spawnBodies).toHaveLength(0)
    })

    it('reads the caller group with ordered independent chats and launches explicitly in it', async () => {
        const client = await connect()
        const result = await client.callTool({ name: 'get_group', arguments: {} }) as ToolReply
        expect(result.isError).toBe(false)
        const info = JSON.parse(result.content[0]!.text!)
        expect(info.group).toMatchObject({ id: 'group-hapi', name: 'HAPI', members: [{ sessionId: 'caller', pinned: true }, { sessionId: 'spawned', pinned: false }] })
        expect(info.sessions.map((s: { id: string }) => s.id)).toEqual(['caller', 'spawned'])
        expect(info.contextTool).toBe('inspect_peer')
        const listed = await client.callTool({ name: 'list_groups', arguments: {} }) as ToolReply
        expect(JSON.parse(listed.content[0]!.text!).groups[0].id).toBe('group-hapi')
        expect((await client.callTool({ name: 'launch_agent', arguments: { ...task, groupId: info.group.id } })).isError).toBe(false)
        expect(spawnBodies[0]?.groupId).toBe('group-hapi')
        expect((await client.callTool({ name: 'launch_agent', arguments: { ...task, requestId: 'foreign', groupId: 'foreign' } })).isError).toBe(true)
        expect(spawnBodies).toHaveLength(1)
    })

    it('pins the current group through MCP without changing its tabs', async () => {
        const client = await connect()
        const result = await client.callTool({ name: 'pin_group', arguments: { pinned: true } }) as ToolReply
        expect(result.isError).toBe(false)
        expect(JSON.parse(result.content[0]!.text!).group).toMatchObject({ pinned: true, members: [{ sessionId: 'caller', pinned: true }, { sessionId: 'spawned', pinned: false }] })
        expect(groupBodies[0]).toMatchObject({ id: 'group-hapi', version: 2, pinned: true })
        expect((await client.callTool({ name: 'pin_group', arguments: { groupId: 'foreign', pinned: true } }) as ToolReply).isError).toBe(true)
    })

    it('creates a group through MCP and retries an uncertain response with the same caller-scoped ID', async () => {
        const client = await connect()
        const args = { name: '  HAPI  ', requestId: 'new-workspace' }
        loseGroupResponse = true
        expect((await client.callTool({ name: 'create_group', arguments: args }) as ToolReply).isError).toBe(true)
        const result = await client.callTool({ name: 'create_group', arguments: args }) as ToolReply
        expect(result.isError).toBe(false)
        const info = JSON.parse(result.content[0]!.text!)
        expect(info).toMatchObject({ groupId: 'group-hapi', group: { id: 'group-hapi', name: 'HAPI' } })
        expect(groupBodies).toEqual(Array(2).fill({ name: 'HAPI', requestId: expect.stringMatching(/^mcp:[a-f0-9]{64}$/) }))
        expect(groupBodies[1]).toEqual(groupBodies[0])
        expect((await client.callTool({ name: 'launch_agent', arguments: { ...task, groupId: info.groupId } }) as ToolReply).isError).toBe(false)
        expect(spawnBodies[0]?.groupId).toBe(info.groupId)
        expect((await client.callTool({ name: 'create_group', arguments: { name: '   ', requestId: 'invalid' } }) as ToolReply).isError).toBe(true)
        expect(groupBodies).toHaveLength(2)
        const otherServer = await startHappyServer({ sessionId: 'other-caller', updateMetadata: vi.fn() } as unknown as ApiSessionClient)
        try {
            const other = await connect(otherServer.url)
            expect((await other.callTool({ name: 'create_group', arguments: args }) as ToolReply).isError).toBe(false)
            expect(groupBodies[2]?.requestId).not.toBe(groupBodies[0]?.requestId)
        } finally { otherServer.stop() }
    })

    it('coalesces concurrent launches across MCP clients and returns the receipt on retry', async () => {
        const first = await connect()
        const second = await connect()
        const results = await Promise.all([launch(first), launch(second)])
        expect(results.every((result) => !result.isError)).toBe(true)
        expect(await launch(second)).toEqual(results[0])
        expect(spawnBodies).toHaveLength(1)
        expect(messageBodies).toHaveLength(1)
        expect((await launch(first, { ...task, message: 'Different task' })).isError).toBe(true)
        expect(spawnBodies).toHaveLength(1)
    })

    it('retries failed task delivery using the existing session and same message ID', async () => {
        rejectMessageOnce = true
        const client = await connect()
        expect((await launch(client)).isError).toBe(true)
        expect((await launch(client)).isError).toBe(false)
        expect(spawnBodies).toHaveLength(1)
        expect(messageBodies).toHaveLength(2)
        expect(messageBodies[0]).toEqual(messageBodies[1])
    })

    it('never respawns after a lost spawn response', async () => {
        loseSpawnResponse = true
        const client = await connect()
        expect((await launch(client)).isError).toBe(true)
        const retry = await launch(client)
        expect(retry.isError).toBe(true)
        expect(retry.content[0]!.text).toContain('Spawn outcome is uncertain')
        expect(spawnBodies).toHaveLength(1)
        expect(messageBodies).toHaveLength(0)
    })

    it('rejects unavailable agents and missing project directories before spawning', async () => {
        const client = await connect()
        available = false
        expect((await launch(client)).content[0]!.text).toContain('unavailable')
        available = true
        expect((await launch(client, { ...task, requestId: 'task-2', project: '/missing' })).content[0]!.text).toContain('does not exist')
        expect(spawnBodies).toHaveLength(0)
    })

    it('passes explicit model, reasoning effort, permission and worktree overrides to the runner', async () => {
        const client = await connect()
        const result = await client.callTool({ name: 'launch_agent', arguments: { ...task, model: 'model-id', effort: 'xhigh', permissionMode: 'read-only', worktreeName: 'feature' } }) as ToolReply
        expect(result.isError).toBe(false)
        expect(spawnBodies[0]).toMatchObject({ model: 'model-id', modelReasoningEffort: 'xhigh', permissionMode: 'read-only', yolo: false, sessionType: 'worktree', worktreeName: 'feature' })
    })

    it('forwards a stable caller-scoped request ID for peer message retries', async () => {
        const client = await connect()
        const result = await client.callTool({ name: 'ping_peer', arguments: { sessionIdPrefix: 'spawned', message: 'Follow up', requestId: 'follow-1' } }) as ToolReply
        expect(result.isError).toBe(false)
        expect(messageBodies).toEqual([{ text: 'Follow up', localId: 'peer:caller:follow-1' }])
    })
})
