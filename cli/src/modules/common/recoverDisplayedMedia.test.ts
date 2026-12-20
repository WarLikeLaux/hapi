import { describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { MachinePathPolicy } from '@/api/machinePathPolicy'
import { recoverDisplayedMedia } from './recoverDisplayedMedia'

describe('recoverDisplayedMedia', () => {
    it('recovers unchanged originals, requiring local evidence outside the workspace', async () => {
        const root = await mkdtemp(join(tmpdir(), 'hapi-displayed-'))
        try {
            const cwd = join(root, 'project')
            await mkdir(cwd)
            const policy = new MachinePathPolicy({ workspaceRoots: [cwd] })
            const path = join(root, 'track.mp3')
            const inside = join(cwd, 'track.mp3')
            const bytes = Buffer.from('ID3-audio')
            await writeFile(path, bytes)
            await writeFile(inside, bytes)
            await symlink(path, join(cwd, 'link.mp3'))
            await new Promise(resolve => setTimeout(resolve, 10))
            const req = { cwd, sessionId: 'original', tool: 'display_media' as const, path, mimeType: 'audio/mpeg', displayedAt: Date.now() }
            const read = (changes: Partial<typeof req> = {}) => recoverDisplayedMedia({ ...req, ...changes }, policy, root)
            expect((await read()).success).toBe(false)
            expect((await read({ path: inside })).success).toBe(true)
            expect((await read({ path: join(cwd, 'link.mp3') })).success).toBe(false)
            await writeFile(join(root, '2026-01-01-12-00-00-pid-43.log'), [
                '[12:00:00.000] Starting hapi CLI with args:  ["codex","--existing-session-id","original"]',
                '[12:02:03.123] [hapiMCP] Display media: ' + path
            ].join('\n'))
            expect(await read()).toMatchObject({ success: true, content: bytes.toString('base64') })
            expect((await read({ sessionId: 'other' })).success).toBe(false)
            expect((await read({ mimeType: 'image/png' })).success).toBe(false)
            expect((await read({ path: inside, displayedAt: 1 })).success).toBe(false)
            await rm(path)
            expect((await read()).success).toBe(false)
        } finally {
            await rm(root, { force: true, recursive: true })
        }
    })
})
