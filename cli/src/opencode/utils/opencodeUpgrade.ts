import { isObject } from '@hapi/protocol';
import type { FetchLike } from './opencodeCompactBridge';

/** Called only when the runner has identified this CLI for automatic replacement. */
export async function isOpencodeIdleForUpgrade(opts: {
    baseUrl: string;
    password: string;
    directory: string;
    sessionId: string;
    fetchImpl?: FetchLike;
}): Promise<boolean> {
    const signal = AbortSignal.timeout(3_000);
    const read = async (path: string): Promise<unknown> => {
        const response = await (opts.fetchImpl ?? fetch)(opts.baseUrl + '/api/' + path, {
            headers: { authorization: 'Basic ' + Buffer.from('opencode:' + opts.password).toString('base64') },
            redirect: 'error',
            signal
        });
        if (!response.ok) return undefined;
        const body: unknown = await response.json();
        return isObject(body) ? body.data : undefined;
    };

    try {
        const id = encodeURIComponent(opts.sessionId);
        // A timed-out shell can still be running after ACP reports end_turn.
        // Persisted jobs can also outlive their process. Cross-check shell IDs
        // against the server's live list, including shells owned by subagents.
        const jobs = await read('experimental/job?sessionID=' + id + '&descendants=true&status=running');
        if (!Array.isArray(jobs)) return false;
        const shellIds = new Set<string>();
        for (const job of jobs) {
            if (!isObject(job) || job.kind !== 'shell' || typeof job.shellID !== 'string') return false;
            shellIds.add(job.shellID);
        }
        const shells = await read('shell?directory=' + encodeURIComponent(opts.directory));
        if (!Array.isArray(shells)) return false;
        for (const shell of shells) {
            if (!isObject(shell) || typeof shell.id !== 'string' || !isObject(shell.metadata)) return false;
            if (shellIds.has(shell.id) || shell.metadata.sessionID === opts.sessionId) return false;
        }

        // Completion can enqueue a native follow-up and start another execution
        // without a HAPI prompt. Check in delivery order.
        const inbox = await read('session/' + id + '/inbox');
        if (!Array.isArray(inbox) || inbox.length) return false;
        const active = await read('session/active');
        return isObject(active) && !Array.isArray(active) && !Object.hasOwn(active, opts.sessionId);
    } catch {
        // A transient disconnect/timeout is not evidence that the CLI is idle.
        return false;
    }
}
