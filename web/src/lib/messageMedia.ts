import { isObject } from '@hapi/protocol'
import type { ThreadAssistantMessagePart } from '@assistant-ui/react'
import type { GeneratedImageBlock } from '@/chat/types'
import type { VisibleChatBlock } from '@/chat/toolGroups'
import { resolveAbsoluteFilePath } from './file-path'
import { playableMimeType } from './generatedInlineMedia'
import { resolveMarkdownFileLink } from './markdown-file-assets'

export type MediaReference = { fileName: string; mimeType: string; path: string; remote?: boolean; inferred?: boolean }

export function resolveMedia(raw: string, workspacePath?: string | null, mime?: string, name?: string): MediaReference | null {
    const target = resolveMarkdownFileLink('.hapi-chat.md', raw, { workspacePath })
    if (target.kind !== 'local' && target.kind !== 'remote') return null
    const remote = target.kind === 'remote'
    const path = remote ? target.href : target.path
    let fileName = path.split(/[?#]/)[0].split(/[/\\]/).pop() ?? ''
    if (remote) {
        try {
            const url = new URL(path, 'https://localhost')
            if (url.username || url.password) return null
            fileName = decodeURIComponent(url.pathname.split('/').pop() ?? '')
        } catch { return null }
    }
    fileName = name || fileName
    if (!mime && /^\.[^.]+$/.test(fileName)) return null
    const mimeType = playableMimeType(fileName, mime)
    return mimeType ? { path, remote, fileName, mimeType } : null
}

function addMedia(refs: Map<string, MediaReference>, ref: MediaReference | null) {
    // An incidental mention must never downgrade an explicit attachment's errors.
    if (ref && (!ref.inferred || !refs.has(ref.path))) refs.set(ref.path, ref)
}

// A closing parenthesis in a filename isn't necessarily the end of the link.
function linkEnd(text: string, start: number) {
    let depth = 1
    for (let i = start; i < text.length; i++) {
        if (text[i] === '(') depth++
        if (text[i] === ')') depth--
        if (depth === 0) return i
    }
    return -1
}

// Treat a path on its own line as a unit, including any spaces. In prose,
// the last word of a longer filename is not a standalone reference.
function standalonePath(line: string) {
    if (/[<>"'«»\x60*\[\]]/.test(line) || !playableMimeType(line)) return false
    if (!/\s/.test(line)) return true
    const first = line.split(/\s/, 1)[0]
    return /^(?!https?:|\/\/)[^\s]*[/\\]/i.test(first) && !playableMimeType(first)
}

export function textMedia(
    text: string, workspacePath?: string | null, displayedNames?: ReadonlySet<string>, linksOnly = false,
): MediaReference[] {
    const media = new Map<string, MediaReference>()
    function mention(value: string) {
        if (linksOnly || !value.includes('.') || displayedNames?.has(value)) return
        const ref = resolveMedia(value, workspacePath)
        if (ref && !ref.remote) ref.inferred = true
        addMedia(media, ref)
    }

    const unfenced = text.replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)|~~~[\s\S]*?(?:~~~|$)/g, '\n')
    for (const raw of unfenced.split('\n')) {
        const line = raw.trim()
        if (!line.includes('.')) continue
        if (!linksOnly && standalonePath(line)) {
            mention(line)
            continue
        }
        // Consume marked-up names as a unit. Only the destination of a
        // Markdown link is an explicit reference, never its label.
        const tokens = /(?:\*\*)?!?\[[^\[\]]*\]\(|\x60([^\x60]+)\x60|"([^"]+)"|'([^']+)'|«([^»]+)»|\*\*([^*]+)\*\*|(?<![^\s(<])(?<bare>[^\s<>"'«»\x60]+)/g
        let match: RegExpExecArray | null
        while ((match = tokens.exec(line))) {
            if (match[0].endsWith('](')) {
                const end = linkEnd(line, tokens.lastIndex)
                if (end < 0) break
                const href = line.slice(tokens.lastIndex, end).trim().replace(/^<(.*)>$/, '$1')
                addMedia(media, resolveMedia(href, workspacePath))
                tokens.lastIndex = end + 1
            } else if (match.groups?.bare) {
                const bare = match.groups.bare
                if (/[/\\]/.test(bare)) mention(bare.replace(/[.,;:!?)}\]]+$/, ''))
            } else {
                const quoted = match.slice(1).find(Boolean)
                if (quoted) mention(quoted)
            }
        }
    }
    return [...media.values()]
}

// MCP may publish under a custom title. Only use the adjacent confirmed
// display call to suppress duplicates, never to initiate a file read.
export function confirmedDisplayPath(block: GeneratedImageBlock, previous: ThreadAssistantMessagePart | undefined) {
    const source = block.source
    if (source?.ingress !== 'mcp' || previous?.type !== 'tool-call'
        || (source.toolName !== 'display_video' && source.toolName !== 'display_media')) return
    const artifact = previous.artifact as VisibleChatBlock | undefined
    const call = artifact?.kind === 'tool-group' ? artifact.tools.at(-1) : artifact
    if (call?.kind !== 'tool-call') return
    const { tool } = call
    if (tool.state !== 'completed' || tool.name !== 'mcp__hapi__' + source.toolName
        || (source.toolCallId && source.toolCallId !== tool.id)
        || !isObject(tool.input) || typeof tool.input.path !== 'string'
        || !isObject(tool.result) || !Array.isArray(tool.result.content)
        || tool.result.content[0]?.text !== 'Displayed ' + source.toolName.slice('display_'.length) + ': ' + block.fileName) return
    return tool.input.path
}

// Tool cards can be grouped or moved into Show work. Surface returned files
// outside that disclosure, without scanning commands, arguments or logs.
export function assistantMedia(parts: readonly ThreadAssistantMessagePart[], workspacePath?: string | null) {
    const refs = new Map<string, MediaReference>()
    const legacyNames = new Set<string>()
    const displayedNames = new Set<string>()
    const displayedPaths = new Set<string>()
    for (const [index, part] of parts.entries()) {
        if (part.type !== 'tool-call') continue
        const block = part.artifact as VisibleChatBlock | undefined
        if (block?.kind !== 'generated-image') continue
        const path = confirmedDisplayPath(block, parts[index - 1])
        if (!path) {
            legacyNames.add(block.fileName)
            continue
        }
        displayedNames.add(block.fileName)
        displayedNames.add(path.split(/[/\\]/).pop() ?? '')
        displayedPaths.add(resolveAbsoluteFilePath(workspacePath, path))
    }
    const add = (ref: MediaReference | null) => addMedia(refs, ref)
    function result(value: unknown) {
        if (Array.isArray(value)) return value.forEach(result)
        if (!isObject(value) || value.isError === true) return
        const path = value.path ?? value.filePath ?? value.url ?? value.uri
        const mime = typeof value.mimeType === 'string' ? value.mimeType : undefined
        const filename = value.fileName ?? value.filename ?? value.name
        const name = typeof filename === 'string' ? filename : undefined
        const data = value.data ?? value.blob
        if (typeof data === 'string' && mime && /^(audio|video)\/[\w.+-]+$/i.test(mime) && /^[a-z0-9+/]+=*$/i.test(data)) {
            add({ path: `data:${mime};base64,${data}`, fileName: name ?? mime, mimeType: mime.toLowerCase(), remote: true })
        } else if (typeof path === 'string') {
            add(resolveMedia(path, workspacePath, mime, name))
        }
        // MCP text can contain entire transcripts, browser snapshots or JSON.
        // Keep explicit Markdown handoffs in short receipts, never mine logs.
        if (value.type === 'text' && typeof value.text === 'string'
            && value.text.includes('](') && !value.text.includes('\n')) {
            textMedia(value.text, workspacePath, undefined, true).forEach(add)
        }
        if (value.content) result(value.content)
        if (value.resource) result(value.resource)
        if (Array.isArray(value.files)) {
            for (const file of value.files) {
                if (typeof file === 'string') add(resolveMedia(file, workspacePath))
                else result(file)
            }
        } else if (value.files) result(value.files)
    }
    for (const part of parts) {
        if (part.type === 'text') textMedia(part.text, workspacePath, displayedNames).forEach(add)
        if (part.type !== 'tool-call') continue
        const block = part.artifact as VisibleChatBlock | undefined
        if (block?.kind === 'generated-image') continue
        if (block?.kind === 'tool-group') {
            for (const { tool } of block.tools) if (tool.state === 'completed') result(tool.result)
        } else if (!part.isError) result(part.result)
    }
    return [...refs.values()].filter(ref => ref.remote
        || (!legacyNames.has(ref.path) && !displayedPaths.has(resolveAbsoluteFilePath(workspacePath, ref.path))))
}
