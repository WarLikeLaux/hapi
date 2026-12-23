import { execFile } from 'child_process'
import { promisify } from 'util'
import { GithubRepoSlugSchema } from '@hapi/protocol/schemas'

const execFileAsync = promisify(execFile)
const CACHE_TTL_MS = 60_000
const MAX_CACHE_ENTRIES = 256

type ReviewTarget = {
    forge: 'github' | 'gitlab'
    projectPath: string
    branch: string
    createUrl: string
}

export function getReviewTarget(remoteUrl: string, branch: string, githubEnabled: boolean): ReviewTarget | null {
    const trimmedRemote = remoteUrl.trim()
    const trimmedBranch = branch.trim()
    if (!trimmedRemote || !trimmedBranch) return null

    let hostname: string
    let port = ''
    let projectPath: string
    let protocol = 'https:'

    const scpMatch = trimmedRemote.match(/^(?:[^@/\s]+@)?([^:/\s]+):(.+)$/)
    if (scpMatch && !trimmedRemote.includes('://')) {
        hostname = scpMatch[1]
        projectPath = scpMatch[2]
    } else {
        try {
            const parsed = new URL(trimmedRemote)
            if (!['http:', 'https:', 'ssh:', 'git:'].includes(parsed.protocol)) return null
            hostname = parsed.hostname
            projectPath = parsed.pathname
            if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
                protocol = parsed.protocol
                port = parsed.port ? `:${parsed.port}` : ''
            }
        } catch {
            return null
        }
    }

    const normalizedHost = hostname.toLowerCase()

    const normalizedPath = projectPath.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/i, '')
    if (!normalizedPath || normalizedPath.split('/').some((segment) => !segment)) return null

    if (normalizedHost === 'github.com' || normalizedHost === 'ssh.github.com') {
        if (!githubEnabled || !GithubRepoSlugSchema.safeParse(normalizedPath).success
            || normalizedPath.split('/').some(part => part === '.' || part === '..')) return null
        return {
            forge: 'github', projectPath: normalizedPath, branch: trimmedBranch,
            createUrl: `https://github.com/${normalizedPath}/compare/${encodeURIComponent(trimmedBranch)}?expand=1`,
        }
    }

    const url = new URL(`${protocol}//${hostname}${port}/${normalizedPath}/-/merge_requests/new`)
    url.searchParams.set('merge_request[source_branch]', trimmedBranch)
    return { forge: 'gitlab', projectPath: normalizedPath, branch: trimmedBranch, createUrl: url.toString() }
}

/** One cache per RPC owner; concurrent status polls share the same lookup. */
export function createReviewLookup(): (target: ReviewTarget, cwd: string) => Promise<string | null> {
    const cache = new Map<string, { expiresAt: number; result: Promise<string | null> }>()

    return (target, cwd) => {
        const { createUrl } = target
        const cached = cache.get(createUrl)
        if (cached && cached.expiresAt > Date.now()) return cached.result

        const result = findReview(target, cwd)
        cache.delete(createUrl)
        if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!)
        cache.set(createUrl, { expiresAt: Date.now() + CACHE_TTL_MS, result })
        return result
    }
}

async function findReview(target: ReviewTarget, cwd: string): Promise<string | null> {
    const { branch, projectPath, createUrl } = target
    const options = { cwd, timeout: 4_000, maxBuffer: 2 * 1024 * 1024 }
    try {
        if (target.forge === 'github') {
            const owner = projectPath.split('/')[0]
            const query = new URLSearchParams({ state: 'open', head: `${owner}:${branch}`, sort: 'updated', direction: 'desc' })
            const { stdout } = await execFileAsync('gh', [
                'api', `repos/${projectPath}/pulls?${query}`, '--hostname', 'github.com',
            ], options)
            const pulls: unknown = JSON.parse(stdout)
            if (!Array.isArray(pulls)) return null
            for (const pull of pulls) {
                if (pull?.state === 'open' && pull.head?.ref === branch
                    && pull.head.repo?.full_name?.toLowerCase() === projectPath.toLowerCase()
                    && Number.isSafeInteger(pull.number) && pull.number > 0) {
                    return `https://github.com/${projectPath}/pull/${pull.number}`
                }
            }
            return null
        }

        const projectUrl = new URL(createUrl)
        const query = new URLSearchParams({
            state: 'opened', source_branch: branch, scope: 'all',
            order_by: 'updated_at', sort: 'desc', per_page: '100',
        })
        const { stdout } = await execFileAsync('glab', [
            'api', `projects/${encodeURIComponent(projectPath)}/merge_requests?${query}`,
            '--hostname', projectUrl.host,
        ], options)
        const reviews: unknown = JSON.parse(stdout)
        if (!Array.isArray(reviews)) return null

        for (const review of reviews) {
            if (!review || typeof review !== 'object'
                || review.state !== 'opened' || review.source_branch !== branch
                || typeof review.source_project_id !== 'number'
                || review.source_project_id !== review.project_id
                || typeof review.web_url !== 'string') continue

            const url = new URL(review.web_url)
            const prefix = `/${projectPath}/-/merge_requests/`
            if (url.origin !== projectUrl.origin || url.username || url.password
                || !url.pathname.startsWith(prefix)
                || !/^\d+$/.test(url.pathname.slice(prefix.length))) continue
            return url.toString()
        }
    } catch {
        // Missing gh/glab, authentication, network and API errors must not break Git status.
    }
    return null
}
