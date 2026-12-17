import { describe, expect, it, vi } from 'vitest';
import { isOpencodeIdleForUpgrade } from './opencodeUpgrade';

const options = { baseUrl: 'http://127.0.0.1:1234', directory: '/tmp/my project', sessionId: 'ses_main', password: 'test' };
const paths = [
    '/experimental/job?sessionID=ses_main&descendants=true&status=running',
    '/shell?directory=%2Ftmp%2Fmy%20project',
    '/session/ses_main/inbox',
    '/session/active'
];
const job = { kind: 'shell', shellID: 'sh_1' };
const shell = { id: 'sh_1', metadata: { sessionID: 'ses_child' } };

function probe(jobs: unknown = [], shells: unknown = [], inbox: unknown = [], active: unknown = {}) {
    const data = [jobs, shells, inbox, active];
    const fetchImpl = vi.fn(async (url: string, _init?: RequestInit) =>
        Response.json({ data: data[paths.findIndex(path => url === options.baseUrl + '/api' + path)] }));
    return { fetchImpl, check: () => isOpencodeIdleForUpgrade({ ...options, fetchImpl }) };
}

describe('OpenCode automatic upgrade', () => {
    it('defers for a live shell after end_turn, then ignores its orphaned job record', async () => {
        const shells = [shell];
        const { check, fetchImpl } = probe([job], shells);
        expect(await check()).toBe(false);
        shells.pop();
        expect(await check()).toBe(true);
        expect(fetchImpl.mock.calls.slice(-4).map(([url]) => url)).toEqual(paths.map(p => options.baseUrl + '/api' + p));
        expect(fetchImpl.mock.calls[0][1]).toMatchObject({
            redirect: 'error', signal: expect.any(AbortSignal),
            headers: { authorization: 'Basic ' + Buffer.from('opencode:test').toString('base64') }
        });
    });

    it('detects an owned command even before its job is listed and ignores unrelated sessions', async () => {
        expect(await probe([], [{ ...shell, metadata: { sessionID: 'ses_main' } }]).check()).toBe(false);
        expect(await probe([], [shell], [], { ses_other: {} }).check()).toBe(true);
    });

    it('waits for other background jobs, follow-up delivery and native execution', async () => {
        expect(await probe([{ kind: 'subagent' }]).check()).toBe(false);
        expect(await probe([], [], [{ id: 'notification' }]).check()).toBe(false);
        expect(await probe([], [], [], { ses_main: {} }).check()).toBe(false);
    });

    it('does not authorize replacement on a failed or incomplete read', async () => {
        expect(await probe(null).check()).toBe(false);
        expect(await probe([], [{}]).check()).toBe(false);
        expect(await probe([], [], null).check()).toBe(false);
        expect(await probe([], [], [], []).check()).toBe(false);
        const { check, fetchImpl } = probe();
        fetchImpl.mockRejectedValueOnce(new Error('timeout'));
        expect(await check()).toBe(false);
        fetchImpl.mockResolvedValueOnce(new Response(null, { status: 503 }));
        expect(await check()).toBe(false);
    });
});
