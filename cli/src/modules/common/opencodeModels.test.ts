import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const previousHapiHome = process.env.HAPI_HOME
const testHapiHome = mkdtempSync(join(tmpdir(), 'hapi-opencode-models-'))
process.env.HAPI_HOME = testHapiHome

afterAll(() => {
    if (previousHapiHome === undefined) delete process.env.HAPI_HOME
    else process.env.HAPI_HOME = previousHapiHome
    rmSync(testHapiHome, { recursive: true, force: true })
})

const sendRequestMock = vi.fn()
const closeMock = vi.fn().mockResolvedValue(undefined)
const transportCreate = vi.fn()

vi.mock('@/agent/backends/acp/AcpStdioTransport', () => {
    class MockAcpStdioTransport {
        sendRequest = sendRequestMock
        close = closeMock
        static async create(opts: { command: string; args?: string[] }) {
            transportCreate(opts)
            return new MockAcpStdioTransport()
        }
    }
    return { AcpStdioTransport: MockAcpStdioTransport }
})

import { listOpencodeModelsForCwd, _resetOpencodeModelsCacheForTests } from './opencodeModels'

describe('listOpencodeModelsForCwd', () => {
    beforeEach(() => {
        _resetOpencodeModelsCacheForTests()
        rmSync(join(testHapiHome, 'cache'), { recursive: true, force: true })
        sendRequestMock.mockReset()
        closeMock.mockClear()
        transportCreate.mockClear()
    })

    afterEach(() => {
        _resetOpencodeModelsCacheForTests()
        vi.restoreAllMocks()
    })

    it('returns success false when cwd is empty', async () => {
        const result = await listOpencodeModelsForCwd('')
        expect(result).toEqual({ success: false, error: 'cwd is required' })
        expect(sendRequestMock).not.toHaveBeenCalled()
    })

    it('spawns opencode acp, runs initialize and session/new, returns availableModels', async () => {
        sendRequestMock
            .mockResolvedValueOnce({ protocolVersion: 1 })
            .mockResolvedValueOnce({
                sessionId: 'sess-1',
                models: {
                    availableModels: [
                        { modelId: 'ollama/exaone:4.5-33b-q8', name: 'Ollama/EXAONE 4.5 33B Q8' },
                        { modelId: 'mlx/qwen3:32b', name: 'MLX/Qwen 3.6 32B Q8' }
                    ],
                    currentModelId: 'ollama/exaone:4.5-33b-q8'
                }
            })

        const result = await listOpencodeModelsForCwd('/home/user/project')

        expect(transportCreate).toHaveBeenCalledWith(
            expect.objectContaining({ command: 'opencode', args: ['acp'], cwd: '/home/user/project' })
        )
        expect(sendRequestMock).toHaveBeenNthCalledWith(
            1,
            'initialize',
            expect.objectContaining({ protocolVersion: 1 }),
            expect.any(Object)
        )
        expect(sendRequestMock).toHaveBeenNthCalledWith(
            2,
            'session/new',
            expect.objectContaining({ cwd: '/home/user/project', mcpServers: [] }),
            expect.any(Object)
        )
        expect(result.success).toBe(true)
        expect(result.availableModels).toEqual([
            { modelId: 'ollama/exaone:4.5-33b-q8', name: 'Ollama/EXAONE 4.5 33B Q8' },
            { modelId: 'mlx/qwen3:32b', name: 'MLX/Qwen 3.6 32B Q8' }
        ])
        expect(result.currentModelId).toBe('ollama/exaone:4.5-33b-q8')
        expect(closeMock).toHaveBeenCalled()
    })

    it('reads availableModels from configOptions when session/new omits the models block', async () => {
        sendRequestMock
            .mockResolvedValueOnce({ protocolVersion: 1 })
            .mockResolvedValueOnce({
                sessionId: 'sess-2',
                configOptions: [
                    {
                        id: 'model',
                        category: 'model',
                        currentValue: 'opencode/big-pickle',
                        options: [
                            { value: 'opencode/big-pickle', name: 'OpenCode Zen/Big Pickle' },
                            { value: 'deepseek/deepseek-chat', name: 'DeepSeek/DeepSeek Chat' }
                        ]
                    }
                ]
            })

        const result = await listOpencodeModelsForCwd('/tmp/proj')

        expect(result.success).toBe(true)
        expect(result.availableModels).toEqual([
            { modelId: 'opencode/big-pickle', name: 'OpenCode Zen/Big Pickle' },
            { modelId: 'deepseek/deepseek-chat', name: 'DeepSeek/DeepSeek Chat' }
        ])
        expect(result.currentModelId).toBe('opencode/big-pickle')
    })

    it('reads availableModels from top-level fields too (alternate response shape)', async () => {
        sendRequestMock
            .mockResolvedValueOnce({ protocolVersion: 1 })
            .mockResolvedValueOnce({
                sessionId: 'sess-3',
                availableModels: [
                    { modelId: 'opencode/big-pickle', name: 'OpenCode Zen/Big Pickle' }
                ],
                currentModelId: 'opencode/big-pickle'
            })

        const result = await listOpencodeModelsForCwd('/p/another')

        expect(result.success).toBe(true)
        expect(result.availableModels).toEqual([
            { modelId: 'opencode/big-pickle', name: 'OpenCode Zen/Big Pickle' }
        ])
    })

    it('caches the result for the same cwd within the TTL', async () => {
        sendRequestMock
            .mockResolvedValueOnce({ protocolVersion: 1 })
            .mockResolvedValueOnce({
                models: { availableModels: [{ modelId: 'a/b', name: 'A/B' }], currentModelId: 'a/b' }
            })

        await listOpencodeModelsForCwd('/cache/cwd')
        await listOpencodeModelsForCwd('/cache/cwd')

        expect(transportCreate).toHaveBeenCalledTimes(1)
        expect(sendRequestMock).toHaveBeenCalledTimes(2)
    })

    it('reuses the project catalog after the runner loses its in-memory cache', async () => {
        sendRequestMock
            .mockResolvedValueOnce({ protocolVersion: 1 })
            .mockResolvedValueOnce({ models: { availableModels: [{ modelId: 'a/b' }], currentModelId: 'a/b' } })
        const first = await listOpencodeModelsForCwd('/persist/cwd')
        _resetOpencodeModelsCacheForTests()
        sendRequestMock.mockRejectedValue(new Error('database is locked'))

        expect(await listOpencodeModelsForCwd('/persist/cwd')).toEqual(first)
        expect(transportCreate.mock.calls.length).toBe(1)
        // Another project's configuration must not reuse this catalog.
        expect((await listOpencodeModelsForCwd('/different/cwd')).success).toBe(false)
    })

    it('replaces a fresh v1 cache and filters the retired Go ID without filtering Zen', async () => {
        const cwd = '/persist/ember'
        const old = 'opencode-go/muse-ember-1.1-free'
        const replacement = 'opencode-go/muse-ember-1.1'
        const zen = 'opencode/muse-ember-1.1-free'
        const dir = join(testHapiHome, 'cache', 'opencode-models')
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, `${createHash('sha256').update(cwd).digest('hex')}.json`), JSON.stringify({
            version: 1,
            cwd,
            expiresAt: Date.now() + 30 * 60_000,
            response: { success: true, availableModels: [{ modelId: old }] }
        }))
        sendRequestMock
            .mockResolvedValueOnce({ protocolVersion: 1 })
            .mockResolvedValueOnce({
                configOptions: [{ category: 'model', currentValue: replacement, options: [
                    { value: old }, { value: zen }, { value: replacement }
                ] }]
            })

        const fresh = await listOpencodeModelsForCwd(cwd)
        expect(fresh.availableModels).toEqual([{ modelId: zen }, { modelId: replacement }])
        _resetOpencodeModelsCacheForTests()
        expect(await listOpencodeModelsForCwd(cwd)).toEqual(fresh)
        expect(transportCreate).toHaveBeenCalledTimes(1)
    })

    it('discovers a changed catalog after the cache expires', async () => {
        const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
        sendRequestMock
            .mockResolvedValueOnce({ protocolVersion: 1 })
            .mockResolvedValueOnce({ availableModels: [{ modelId: 'provider/previous' }] })
            .mockResolvedValueOnce({ protocolVersion: 1 })
            .mockResolvedValueOnce({ availableModels: [{ modelId: 'provider/current' }] })

        const cwd = '/cache/expiry'
        expect((await listOpencodeModelsForCwd(cwd)).availableModels).toEqual([{ modelId: 'provider/previous' }])
        now.mockReturnValue(1_000_000 + 5 * 60_000)
        expect((await listOpencodeModelsForCwd(cwd)).availableModels).toEqual([{ modelId: 'provider/current' }])
        expect(transportCreate).toHaveBeenCalledTimes(2)
    })

    it('coalesces concurrent probes for the same cwd into a single transport spawn', async () => {
        let resolveSecond: (value: unknown) => void = () => undefined
        sendRequestMock
            .mockResolvedValueOnce({ protocolVersion: 1 })
            .mockImplementationOnce(() => new Promise((res) => { resolveSecond = res }))

        const inflight1 = listOpencodeModelsForCwd('/inflight/cwd')
        const inflight2 = listOpencodeModelsForCwd('/inflight/cwd')

        // Allow microtasks to schedule the second sendRequest
        await new Promise((resolve) => setImmediate(resolve))
        resolveSecond({
            models: { availableModels: [{ modelId: 'a/b' }], currentModelId: 'a/b' }
        })

        const [r1, r2] = await Promise.all([inflight1, inflight2])

        expect(transportCreate).toHaveBeenCalledTimes(1)
        expect(r1).toEqual(r2)
        expect(r1.success).toBe(true)
    })

    it('reports a failure when the spawn rejects', async () => {
        sendRequestMock.mockRejectedValueOnce(new Error('Failed to spawn opencode: ENOENT'))

        const result = await listOpencodeModelsForCwd('/missing/binary')

        expect(result.success).toBe(false)
        expect(result.error).toContain('Failed to spawn opencode')
        expect(closeMock).toHaveBeenCalled()
    })
})
