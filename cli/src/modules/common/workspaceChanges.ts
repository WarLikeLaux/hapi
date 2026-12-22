import { execFile, execFileSync } from 'node:child_process'
import { lstatSync, mkdtempSync, rmSync } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { WorkspaceChanges } from '@hapi/protocol'

const SNAPSHOT_TIMEOUT_MS = 15_000
const MAX_DIFF_BYTES = 4 * 1024 * 1024

type WorkspaceTreeSnapshot = {
    repoRoot: string
    tree: string
    exclusions: string[]
}

function runGit(
    cwd: string,
    args: string[],
    options: { env?: NodeJS.ProcessEnv; maxBuffer?: number } = {}
): string {
    return execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        timeout: SNAPSHOT_TIMEOUT_MS,
        maxBuffer: options.maxBuffer ?? MAX_DIFF_BYTES,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: options.env,
    })
}

const execFileAsync = promisify(execFile)

// Async twin of runGit for the in-turn read paths (periodic stats, on-demand
// diff): these run while the agent keeps streaming, so they must not block
// the CLI's event loop the way the sync helpers do.
async function runGitAsync(
    cwd: string,
    args: string[],
    options: { env?: NodeJS.ProcessEnv; maxBuffer?: number } = {}
): Promise<string> {
    const { stdout } = await execFileAsync('git', args, {
        cwd,
        encoding: 'utf8',
        timeout: SNAPSHOT_TIMEOUT_MS,
        maxBuffer: options.maxBuffer ?? MAX_DIFF_BYTES,
        env: options.env,
    })
    return stdout
}

// A temporary index still writes blobs into the real object database. Filter
// before git add, using the same index and ignore rules as the snapshot.
const listPaths = ['ls-files', '-z', '--cached', '--others', '--exclude-standard']

function snapshotPaths(output: string): string[] {
    return output.split('\0').filter(Boolean)
}

function excludePath(path: string): string {
    return `:(top,exclude,literal)${path}`
}

// Deleted files (including a directory replaced with a file) must still be staged.
function missingFile(error: unknown): false {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return false
    throw error
}

function largeFiles(repoRoot: string, paths: string[]): string[] {
    return paths.filter(path => {
        try {
            const stat = lstatSync(join(repoRoot, path))
            return stat.isFile() && stat.size > MAX_DIFF_BYTES
        } catch (error) {
            return missingFile(error)
        }
    }).map(excludePath)
}

async function largeFilesAsync(repoRoot: string, paths: string[]): Promise<string[]> {
    const exclusions: string[] = []
    // Keep polling and on-demand reads off the event loop, with bounded fan-out.
    for (let i = 0; i < paths.length; i += 64) {
        await Promise.all(paths.slice(i, i + 64).map(async path => {
            try {
                const stat = await lstat(join(repoRoot, path))
                if (stat.isFile() && stat.size > MAX_DIFF_BYTES) exclusions.push(excludePath(path))
            } catch (error) {
                missingFile(error)
            }
        }))
    }
    return exclusions
}

// A file crossing the size limit must not appear as a deletion or a revert.
function diffPaths(before: WorkspaceTreeSnapshot, after: WorkspaceTreeSnapshot): string[] {
    return ['--', ...new Set([...before.exclusions, ...after.exclusions])]
}

function captureWorkspaceTree(cwd: string): WorkspaceTreeSnapshot | null {
    let repoRoot: string
    try {
        repoRoot = runGit(cwd, ['rev-parse', '--show-toplevel']).trim()
    } catch {
        return null
    }
    if (!repoRoot) return null

    const temporaryDirectory = mkdtempSync(join(tmpdir(), 'hapi-turn-diff-'))
    const temporaryIndex = join(temporaryDirectory, 'index')
    const env = { ...process.env, GIT_INDEX_FILE: temporaryIndex }

    try {
        try {
            runGit(repoRoot, ['read-tree', 'HEAD'], { env })
        } catch {
            runGit(repoRoot, ['read-tree', '--empty'], { env })
        }
        const exclusions = largeFiles(repoRoot, snapshotPaths(runGit(repoRoot, listPaths, { env })))
        runGit(repoRoot, ['add', '-A', '--', '.', ...exclusions], { env })
        const tree = runGit(repoRoot, ['write-tree'], { env }).trim()
        return tree ? { repoRoot, tree, exclusions } : null
    } catch {
        return null
    } finally {
        rmSync(temporaryDirectory, { recursive: true, force: true })
    }
}

function parseNumstat(output: string): Pick<WorkspaceChanges, 'additions' | 'deletions'> {
    let additions = 0
    let deletions = 0
    for (const line of output.split('\n')) {
        if (!line) continue
        const [added, deleted] = line.split('\t', 2)
        if (added !== '-') additions += Number.parseInt(added ?? '0', 10) || 0
        if (deleted !== '-') deletions += Number.parseInt(deleted ?? '0', 10) || 0
    }
    return { additions, deletions }
}

function isMaxBufferError(error: unknown): boolean {
    if (!(error instanceof Error)) return false
    const code = (error as NodeJS.ErrnoException).code
    return code === 'ENOBUFS' || error.message.includes('maxBuffer')
}

function compareWorkspaceTrees(
    before: WorkspaceTreeSnapshot,
    after: WorkspaceTreeSnapshot
): WorkspaceChanges | null {
    if (before.repoRoot !== after.repoRoot || before.tree === after.tree) return null

    try {
        const paths = diffPaths(before, after)
        const nameOutput = runGit(after.repoRoot, [
            'diff', '--name-only', '-z', '--no-ext-diff', '--find-renames', before.tree, after.tree, ...paths
        ])
        const filesChanged = nameOutput.split('\0').filter(Boolean).length
        if (filesChanged === 0) return null
        const stats = parseNumstat(runGit(after.repoRoot, [
            'diff', '--numstat', '--no-ext-diff', '--find-renames', before.tree, after.tree, ...paths
        ]))

        try {
            const diff = runGit(after.repoRoot, [
                'diff', '--no-ext-diff', '--find-renames', before.tree, after.tree, ...paths
            ], { maxBuffer: MAX_DIFF_BYTES })
            return { diff, filesChanged, ...stats }
        } catch (error) {
            if (!isMaxBufferError(error)) return null
            return { diff: null, filesChanged, ...stats, truncated: true }
        }
    } catch {
        return null
    }
}

async function captureWorkspaceTreeAsync(cwd: string): Promise<WorkspaceTreeSnapshot | null> {
    let repoRoot: string
    try {
        repoRoot = (await runGitAsync(cwd, ['rev-parse', '--show-toplevel'])).trim()
    } catch {
        return null
    }
    if (!repoRoot) return null

    const temporaryDirectory = mkdtempSync(join(tmpdir(), 'hapi-turn-diff-'))
    const temporaryIndex = join(temporaryDirectory, 'index')
    const env = { ...process.env, GIT_INDEX_FILE: temporaryIndex }

    try {
        try {
            await runGitAsync(repoRoot, ['read-tree', 'HEAD'], { env })
        } catch {
            await runGitAsync(repoRoot, ['read-tree', '--empty'], { env })
        }
        const exclusions = await largeFilesAsync(repoRoot, snapshotPaths(await runGitAsync(repoRoot, listPaths, { env })))
        await runGitAsync(repoRoot, ['add', '-A', '--', '.', ...exclusions], { env })
        const tree = (await runGitAsync(repoRoot, ['write-tree'], { env })).trim()
        return tree ? { repoRoot, tree, exclusions } : null
    } catch {
        return null
    } finally {
        rmSync(temporaryDirectory, { recursive: true, force: true })
    }
}

// Returns null for equal trees / different roots / git failure; callers map
// those to their own contract (stats tick skips, full diff reports zero).
async function compareTreesAsync(
    before: WorkspaceTreeSnapshot,
    after: WorkspaceTreeSnapshot,
    options: { includeDiff: boolean }
): Promise<WorkspaceChanges | null> {
    if (before.repoRoot !== after.repoRoot || before.tree === after.tree) return null

    try {
        const paths = diffPaths(before, after)
        const nameOutput = await runGitAsync(after.repoRoot, [
            'diff', '--name-only', '-z', '--no-ext-diff', '--find-renames', before.tree, after.tree, ...paths
        ])
        const filesChanged = nameOutput.split('\0').filter(Boolean).length
        if (filesChanged === 0) {
            return options.includeDiff ? { diff: '', filesChanged: 0, additions: 0, deletions: 0 } : null
        }
        const stats = parseNumstat(await runGitAsync(after.repoRoot, [
            'diff', '--numstat', '--no-ext-diff', '--find-renames', before.tree, after.tree, ...paths
        ]))

        if (!options.includeDiff) {
            return { diff: null, filesChanged, ...stats }
        }

        try {
            const diff = await runGitAsync(after.repoRoot, [
                'diff', '--no-ext-diff', '--find-renames', before.tree, after.tree, ...paths
            ], { maxBuffer: MAX_DIFF_BYTES })
            return { diff, filesChanged, ...stats }
        } catch (error) {
            if (!isMaxBufferError(error)) return null
            return { diff: null, filesChanged, ...stats, truncated: true }
        }
    } catch {
        return null
    }
}

export class WorkspaceChangesTracker {
    private snapshot: WorkspaceTreeSnapshot | null = null

    // Returns true only when a fresh snapshot was actually captured, so the
    // caller can start periodic polling exactly once per turn.
    begin(cwd: string | null | undefined): boolean {
        if (this.snapshot || !cwd) return false
        this.snapshot = captureWorkspaceTree(cwd)
        return this.snapshot !== null
    }

    hasSnapshot(): boolean {
        return this.snapshot !== null
    }

    // Non-destructive in-turn read: snapshot stays for the eventual finish().
    // Returns null when there is nothing to report (no snapshot, not a repo,
    // trees unchanged, capture failed, or the turn ended mid-capture).
    async currentStats(cwd: string | null | undefined): Promise<WorkspaceChanges | null> {
        const before = this.snapshot
        if (!before || !cwd) return null
        const after = await captureWorkspaceTreeAsync(cwd)
        if (!after || this.snapshot !== before) return null
        return compareTreesAsync(before, after, { includeDiff: false })
    }

    // Non-destructive full diff for the on-demand fetch. Equal trees yield a
    // zero-diff object (the turn is still live; the agent may have reverted
    // its edits), so null is reserved for "no snapshot to diff against".
    async currentFullDiff(cwd: string | null | undefined): Promise<WorkspaceChanges | null> {
        const before = this.snapshot
        if (!before || !cwd) return null
        const after = await captureWorkspaceTreeAsync(cwd)
        if (!after || this.snapshot !== before) return null
        if (before.repoRoot !== after.repoRoot) return null
        if (before.tree === after.tree) {
            return { diff: '', filesChanged: 0, additions: 0, deletions: 0 }
        }
        return compareTreesAsync(before, after, { includeDiff: true })
    }

    finish(cwd: string | null | undefined): WorkspaceChanges | null {
        const before = this.snapshot
        this.snapshot = null
        if (!before || !cwd) return null
        const after = captureWorkspaceTree(cwd)
        return after ? compareWorkspaceTrees(before, after) : null
    }
}
