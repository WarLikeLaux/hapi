import { isAbsolute, join, relative, sep } from 'node:path'
import { readdir } from 'node:fs/promises'
import type { GeneratedImageResponse, RecoverDisplayedMediaRequest } from '@hapi/protocol/apiTypes'
import { configuration } from '@/configuration'
import { detectDisplayMediaMimeType, detectVideoMimeType, isInlineMediaMimeType, MAX_GENERATED_IMAGE_BYTES, readRegularFileRange } from './generatedImages'
import type { WorkspaceFilePathPolicy } from './workspaceFileHandlers'

// Old MCP displays could be outside the workspace (e.g. on an external drive).
// For those files require independent evidence on the original machine. Never
// accept a browser-supplied path, a basename search or just a matching title.
async function recordedDisplay(request: RecoverDisplayedMediaRequest, logs: string): Promise<boolean> {
    const marker = ' [hapiMCP] Display ' + request.tool.slice('display_'.length) + ': ' + request.path
    const entries = await readdir(logs, { withFileTypes: true })
    for (const entry of entries) {
        if (!entry.isFile() || !/^\d{4}(-\d\d){5}-pid-\d+\.log$/.test(entry.name)) continue
        try {
            const logPath = join(logs, entry.name)
            const { bytes: header, info } = await readRegularFileRange(logPath, 4096, 0)
            if (info.mtimeMs + 60_000 < request.displayedAt) continue
            const start = header.toString().split('\n')[0]
            if (!/^\[\d\d:\d\d:\d\d\.\d{3}\] Starting hapi CLI with args:/.test(start)) continue
            const args: unknown = JSON.parse(start.slice(start.indexOf('args:') + 5))
            if (!Array.isArray(args) || !args.some((arg, i) =>
                (arg === '--hapi-session-id' || arg === '--existing-session-id') && args[i + 1] === request.sessionId)) continue
            const { bytes } = await readRegularFileRange(logPath, 8 * 1024 * 1024, 0)
            const lines = bytes.toString().split('\n')
            if (lines.some(line => /^\[\d\d:\d\d:\d\d\.\d{3}\]/.test(line) && line.slice(14) === marker)) return true
        } catch { /* Missing, rotated or malformed log. */ }
    }
    return false
}

export async function recoverDisplayedMedia(
    request: RecoverDisplayedMediaRequest, policy: WorkspaceFilePathPolicy, logs = configuration.logsDir
): Promise<GeneratedImageResponse> {
    const unavailable = { success: false, error: 'Displayed media unavailable' }
    try {
        if (!request.sessionId || !isAbsolute(request.path) || !isAbsolute(request.cwd)
            || /[\r\n\0]/.test(request.path) || !Number.isSafeInteger(request.displayedAt)
            || request.displayedAt > Date.now() || !isInlineMediaMimeType(request.mimeType)) return unavailable
        const cwd = await policy.resolveForCheck(request.cwd)
        const path = await policy.resolveForCheck(request.path)
        if (!policy.isWithinBrowseRoots(cwd) || path !== request.path) return unavailable
        const child = relative(cwd, path)
        const inside = policy.isWithinBrowseRoots(path) && !isAbsolute(child) && child !== '..' && !child.startsWith('..' + sep)
        if (!inside && !await recordedDisplay(request, logs)) return unavailable

        const { bytes, info } = await readRegularFileRange(path, MAX_GENERATED_IMAGE_BYTES, 0,
            stat => stat.size <= MAX_GENERATED_IMAGE_BYTES && Math.max(stat.mtimeMs, stat.ctimeMs) <= request.displayedAt)
        const mimeType = request.tool === 'display_video' ? detectVideoMimeType(bytes) : detectDisplayMediaMimeType(bytes)
        if (info.size !== bytes.length || mimeType !== request.mimeType) return unavailable
        return { success: true, mimeType, content: bytes.toString('base64') }
    } catch {
        return unavailable
    }
}
