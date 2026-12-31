import { parse } from 'jsonc-parser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const constructorCalls: Array<{ command: string; args?: string[]; env?: Record<string, string> }> = [];
const spawnCalls: Array<{ command: string; args?: string[]; options?: Record<string, unknown> }> = [];

type FakeChild = {
    stdout: { on: (event: string, cb: (chunk: string) => void) => void };
    on: (event: string, cb: (arg?: unknown) => void) => void;
    kill: () => void;
    killCount?: number;
};

let fakeSpawnImpl: ((command: string, args: string[]) => FakeChild) | null = null;
let lastFakeChild: FakeChild | null = null;

vi.mock('node:child_process', async (importOriginal) => ({
    ...(await importOriginal<typeof import('node:child_process')>()),
    spawn: (command: string, args: string[], options?: Record<string, unknown>) => {
        spawnCalls.push({ command, args, options });
        if (!fakeSpawnImpl) {
            throw new Error('spawn not configured');
        }
        return fakeSpawnImpl(command, args);
    }
}));

function makeFakeChild(stdoutText: string, opts?: { error?: Error; noClose?: boolean }): FakeChild {
    const handlers = new Map<string, Array<(arg?: unknown) => void>>();
    const stdoutHandlers = new Map<string, Array<(chunk: string) => void>>();
    const child: FakeChild = {
        stdout: {
            on: (event, cb) => {
                const list = stdoutHandlers.get(event) ?? [];
                list.push(cb);
                stdoutHandlers.set(event, list);
            }
        },
        on: (event, cb) => {
            const list = handlers.get(event) ?? [];
            list.push(cb);
            handlers.set(event, list);
        },
        kill: () => {
            child.killCount = (child.killCount ?? 0) + 1;
        },
        killCount: 0
    };
    lastFakeChild = child;
    queueMicrotask(() => {
        for (const cb of stdoutHandlers.get('data') ?? []) cb(stdoutText);
        if (opts?.error) {
            for (const cb of handlers.get('error') ?? []) cb(opts.error);
        } else if (!opts?.noClose) {
            for (const cb of handlers.get('close') ?? []) cb();
        }
    });
    return child;
}

function configureSpawn(stdoutText: string, opts?: { error?: Error }): void {
    fakeSpawnImpl = () => makeFakeChild(stdoutText, opts);
}

vi.mock('@/agent/backends/acp', () => ({
    AcpSdkBackend: vi.fn().mockImplementation(function (
        this: unknown,
        opts: { command: string; args?: string[]; env?: Record<string, string> }
    ) {
        constructorCalls.push(opts);
        return { __opts: opts };
    })
}));

vi.mock('node:fs/promises', async (importOriginal) => ({
    ...(await importOriginal<typeof import('node:fs/promises')>()),
    readdir: vi.fn(async () => ['self'])
}));

import { allocateFreePort, createOpencodeBackend, detectOpencodeFlavorVersion, discoverOpencodeV2RestPort, listChildPids, listLoopbackListeners, listLoopbackListenersForPids, parseLsofListeners, parseSsListeners, parseSsPidListeners } from './opencodeBackend';

describe('detectOpencodeFlavorVersion', () => {
    beforeEach(() => {
        spawnCalls.length = 0;
        fakeSpawnImpl = null;
        lastFakeChild = null;
    });

    it('detects v2 from "opencode v2.0.29" stdout', async () => {
        configureSpawn('opencode v2.0.29\n');
        await expect(detectOpencodeFlavorVersion('myopencode')).resolves.toBe('v2');
        expect(spawnCalls).toEqual([{ command: 'myopencode', args: ['--version'], options: expect.objectContaining({ stdio: ['ignore', 'pipe', 'ignore'] }) }]);
    });

    it('detects v1 from "1.19.0" stdout', async () => {
        configureSpawn('1.19.0\n');
        await expect(detectOpencodeFlavorVersion('opencode')).resolves.toBe('v1');
    });

    it('detects v2 from "opencode 2.1.0" stdout without v prefix', async () => {
        configureSpawn('opencode 2.1.0\n');
        await expect(detectOpencodeFlavorVersion('opencode')).resolves.toBe('v2');
    });

    it('falls back to v1 when stdout is empty', async () => {
        configureSpawn('');
        await expect(detectOpencodeFlavorVersion('opencode')).resolves.toBe('v1');
    });

    it('falls back to v1 when spawn errors', async () => {
        configureSpawn('', { error: new Error('spawn failed') });
        await expect(detectOpencodeFlavorVersion('opencode')).resolves.toBe('v1');
    });

    it('spawns through a shell on Windows so .cmd shims resolve', async () => {
        const originalPlatform = process.platform;
        Object.defineProperty(process, 'platform', { value: 'win32' });
        try {
            configureSpawn('opencode v2.0.29\n');
            await expect(detectOpencodeFlavorVersion('opencode')).resolves.toBe('v2');
        } finally {
            Object.defineProperty(process, 'platform', { value: originalPlatform });
        }
        expect(spawnCalls[spawnCalls.length - 1]?.options).toMatchObject({ shell: true, windowsHide: true });
    });

    it('resolves the version already received when the probe hits the limit', async () => {
        vi.useFakeTimers();
        try {
            fakeSpawnImpl = () => makeFakeChild('opencode 2.6.7\n', { noClose: true });
            const detection = detectOpencodeFlavorVersion('myopencode');
            await vi.advanceTimersByTimeAsync(30_000);
            await expect(detection).resolves.toBe('v2');
            expect(lastFakeChild?.killCount).toBe(1);
        } finally {
            vi.useRealTimers();
        }
    });

    it('resolves a v1 partial answer the same way when the probe hits the limit', async () => {
        vi.useFakeTimers();
        try {
            fakeSpawnImpl = () => makeFakeChild('1.19.0\n', { noClose: true });
            const detection = detectOpencodeFlavorVersion('opencode');
            await vi.advanceTimersByTimeAsync(30_000);
            await expect(detection).resolves.toBe('v1');
        } finally {
            vi.useRealTimers();
        }
    });

    it('rejects with command, limit and retry advice when the limit is reached without a version', async () => {
        vi.useFakeTimers();
        try {
            fakeSpawnImpl = () => makeFakeChild('', { noClose: true });
            const detection = detectOpencodeFlavorVersion('myopencode');
            // Handlers attach before the timer fires so the rejection is
            // never momentarily unhandled.
            const assertions = Promise.all([
                expect(detection).rejects.toThrow(/myopencode --version/),
                expect(detection).rejects.toThrow(/30 seconds/),
                expect(detection).rejects.toThrow(/less busy/)
            ]);
            await vi.advanceTimersByTimeAsync(30_000);
            await assertions;
        } finally {
            vi.useRealTimers();
        }
    });

    it('clears the probe timer when the process closes so the limit never fires afterwards', async () => {
        vi.useFakeTimers();
        try {
            configureSpawn('opencode v2.0.29\n');
            const detection = detectOpencodeFlavorVersion('opencode');
            await expect(detection).resolves.toBe('v2');
            await vi.advanceTimersByTimeAsync(30_000);
            expect(lastFakeChild?.killCount ?? 0).toBe(0);
        } finally {
            vi.useRealTimers();
        }
    });

    it('clears the probe timer when the spawn errors so the limit never fires afterwards', async () => {
        vi.useFakeTimers();
        try {
            configureSpawn('', { error: new Error('spawn failed') });
            const detection = detectOpencodeFlavorVersion('opencode');
            await expect(detection).resolves.toBe('v1');
            await vi.advanceTimersByTimeAsync(30_000);
            expect(lastFakeChild?.killCount ?? 0).toBe(0);
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('allocateFreePort', () => {
    it('resolves a bindable loopback port number', async () => {
        const port = await allocateFreePort('127.0.0.1');
        expect(typeof port).toBe('number');
        expect(Number.isInteger(port)).toBe(true);
        expect(port).toBeGreaterThan(0);
        expect(port).toBeLessThan(65536);
    });

    it('releases the port so it can be reused by a later caller', async () => {
        // Each call must close its probe socket before resolving, otherwise a
        // consumer that immediately tries to bind the returned port (e.g. the
        // spawned `opencode acp --port <port>` process) would collide with it.
        const first = await allocateFreePort('127.0.0.1');
        const second = await allocateFreePort('127.0.0.1');
        expect(typeof second).toBe('number');
        // Not asserting first !== second (OS may reuse immediately-freed ports),
        // only that a second allocation does not hang or throw EADDRINUSE.
        expect(first).toBeGreaterThan(0);
    });
});

describe('createOpencodeBackend', () => {
    afterEach(() => vi.unstubAllEnvs());
    beforeEach(() => {
        constructorCalls.length = 0;
    });

    it('adds the server-supported Muse max variant without losing existing JSONC configuration', () => {
        const config = `{
            // Preserve a caller's provider URL and other model variants.
            "provider": {"opencode-go": {
                "options": {"baseURL": "http://127.0.0.1:1234"},
                "models": {"muse-spark-1.3-contributor": {"variants": {"high": {"reasoningEffort": "high"}}}}
            }},
            "instructions": ["/tmp/custom-instructions.md"],
        }`;
        vi.stubEnv('OPENCODE_CONFIG_CONTENT', config);
        createOpencodeBackend({ cwd: '/tmp/x' });
        expect(parse(constructorCalls[0]!.env!.OPENCODE_CONFIG_CONTENT)).toEqual({
            provider: { 'opencode-go': {
                options: { baseURL: 'http://127.0.0.1:1234' },
                models: { 'muse-spark-1.3-contributor': { variants: {
                    high: { reasoningEffort: 'high' }, max: { reasoningEffort: 'max' }
                } } }
            } },
            instructions: ['/tmp/custom-instructions.md']
        });
        expect(process.env.OPENCODE_CONFIG_CONTENT).toBe(config);
    });

    it('enables Full Code Mode only for remote v2 while keeping other flags', () => {
        vi.stubEnv('OPENCODE_FLAGS', 'todo,-codemode_repl');
        vi.stubEnv('OPENCODE_CONFIG_CONTENT', '{}');
        vi.stubEnv('XDG_CONFIG_HOME', '/tmp/hapi-test-config');
        vi.stubEnv('OPENCODE_CONFIG', undefined);
        vi.stubEnv('OPENCODE_CONFIG_DIR', undefined);
        vi.stubEnv('OPENCODE_CONFIG_PROJECT_DISABLE', 'true');
        createOpencodeBackend({ cwd: '/tmp/x', majorVersion: 'v2' });
        createOpencodeBackend({ cwd: '/tmp/x', majorVersion: 'v1' });
        expect(constructorCalls[0]?.env?.OPENCODE_FLAGS).toBe('todo,-codemode_repl,full_codemode');
        expect(constructorCalls[1]?.env?.OPENCODE_FLAGS).toBe('todo,-codemode_repl');
        expect(process.env.OPENCODE_FLAGS).toBe('todo,-codemode_repl');
    });

    it.each(['-full_codemode', 'todo, -full_codemode', 'full_codemode', 'all'])('respects OPENCODE_FLAGS=%s', flags => {
        vi.stubEnv('OPENCODE_FLAGS', flags);
        createOpencodeBackend({ cwd: '/tmp/x', majorVersion: 'v2' });
        expect(constructorCalls[0]?.env?.OPENCODE_FLAGS).toBe(flags);
    });

    it('respects a Full Code Mode opt-out in inline, global and inherited project JSONC', async () => {
        const { mkdir, mkdtemp, writeFile, rm } = await import('node:fs/promises');
        const { tmpdir } = await import('node:os');
        const { join } = await import('node:path');
        const root = await mkdtemp(join(tmpdir(), 'hapi-opencode-config-'));
        const cwd = join(root, 'project', 'src');
        const config = '{ "experimental": { /* keep standard tools */ "full_codemode": false, } }';
        try {
            vi.stubEnv('OPENCODE_FLAGS', 'todo');
            vi.stubEnv('XDG_CONFIG_HOME', root);
            vi.stubEnv('OPENCODE_CONFIG_CONTENT', config);
            vi.stubEnv('OPENCODE_CONFIG_PROJECT_DISABLE', 'false');
            createOpencodeBackend({ cwd, majorVersion: 'v2' });
            vi.stubEnv('OPENCODE_CONFIG_CONTENT', '{}');
            await mkdir(join(root, 'opencode'));
            const global = join(root, 'opencode', 'opencode.jsonc');
            await writeFile(global, config);
            createOpencodeBackend({ cwd, majorVersion: 'v2' });
            await writeFile(global, '{}');
            await mkdir(join(root, 'project', '.opencode'), { recursive: true });
            await writeFile(join(root, 'project', '.opencode', 'opencode.json'), config);
            createOpencodeBackend({ cwd, majorVersion: 'v2' });
            expect(constructorCalls.map(call => call.env?.OPENCODE_FLAGS)).toEqual(['todo', 'todo', 'todo']);
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });

    it('passes --port and --hostname args when provided', () => {
        createOpencodeBackend({ cwd: '/tmp/x', port: 5555, hostname: '127.0.0.1' });
        expect(constructorCalls[0]?.args).toEqual([
            'acp', '--cwd', '/tmp/x', '--port', '5555', '--hostname', '127.0.0.1'
        ]);
    });

    it('omits --port/--hostname when not provided (backward compatible)', () => {
        createOpencodeBackend({ cwd: '/tmp/x' });
        expect(constructorCalls[0]?.args).toEqual(['acp', '--cwd', '/tmp/x']);
    });

    it('v1: keeps existing args even when majorVersion is explicitly v1', () => {
        createOpencodeBackend({ cwd: '/tmp/x', port: 5555, hostname: '127.0.0.1', majorVersion: 'v1' });
        expect(constructorCalls[0]?.args).toEqual([
            'acp', '--cwd', '/tmp/x', '--port', '5555', '--hostname', '127.0.0.1'
        ]);
    });

    it('v2: passes only [acp] args with spawnCwd and config-option model switch', () => {
        createOpencodeBackend({ cwd: '/tmp/x', majorVersion: 'v2' });
        const call = constructorCalls[0] as unknown as {
            args?: string[];
            spawnCwd?: string;
            acpModelSwitchViaConfigOption?: boolean;
        };
        expect(call.args).toEqual(['acp']);
        expect(call.spawnCwd).toBe('/tmp/x');
        expect(call.acpModelSwitchViaConfigOption).toBe(true);
    });

    it('advertises OpenCode child session updates only for v2', () => {
        createOpencodeBackend({ cwd: '/tmp/x', majorVersion: 'v2' });
        createOpencodeBackend({ cwd: '/tmp/x', majorVersion: 'v1' });
        const calls = constructorCalls as unknown as Array<{ childSessionUpdates?: boolean }>;
        expect(calls[0]?.childSessionUpdates).toBe(true);
        expect(calls[1]?.childSessionUpdates).toBeUndefined();
    });

    it('advertises form elicitation only for v2', () => {
        createOpencodeBackend({ cwd: '/tmp/x', majorVersion: 'v2' });
        createOpencodeBackend({ cwd: '/tmp/x', majorVersion: 'v1' });
        const calls = constructorCalls as unknown as Array<{ elicitationForm?: boolean }>;
        expect(calls[0]?.elicitationForm).toBe(true);
        expect(calls[1]?.elicitationForm).toBeUndefined();
    });

    it('v2: defaults spawnCwd to the invoked cwd when opts.cwd is absent', () => {
        createOpencodeBackend({ majorVersion: 'v2' });
        const call = constructorCalls[0] as unknown as { spawnCwd?: string };
        expect(typeof call.spawnCwd).toBe('string');
        expect(call.spawnCwd?.length).toBeGreaterThan(0);
    });
});

describe('parseSsListeners', () => {
    it('extracts only 127.0.0.1 LISTEN ports from ss -tln output', () => {
        const output = [
            'State   Recv-Q  Send-Q   Local Address:Port    Peer Address:Port  Process',
            'LISTEN  0       128      127.0.0.1:40941      0.0.0.0:*',
            'LISTEN  0       511          [::1]:40942          [::]:*',
            'LISTEN  0       4096       0.0.0.0:22             0.0.0.0:*',
            'LISTEN  0       128      127.0.0.1:39999      0.0.0.0:*'
        ].join('\n');
        expect(parseSsListeners(output)).toEqual(new Set([40941, 39999]));
    });

    it('returns empty set for output without loopback listeners', () => {
        expect(parseSsListeners('State Recv-Q Send-Q\nLISTEN 0 128 0.0.0.0:22 0.0.0.0:*')).toEqual(new Set());
        expect(parseSsListeners('')).toEqual(new Set());
    });
});

describe('parseLsofListeners', () => {
    it('extracts only 127.0.0.1 LISTEN ports from lsof output', () => {
        const output = [
            'COMMAND   PID  USER   FD   TYPE             DEVICE  SIZE/OFF NODE NAME',
            'node    12345 lupin   24u  IPv4  0x1234567890abcdef      0t0  TCP 127.0.0.1:40941 (LISTEN)',
            'node    12345 lupin   25u  IPv6  0x1234567890abcdee      0t0  TCP [::1]:40942 (LISTEN)',
            'sshd     1000  root    3u   IPv4  0x1234567890abcddf      0t0  TCP *:22 (LISTEN)'
        ].join('\n');
        expect(parseLsofListeners(output)).toEqual(new Set([40941]));
    });

    it('returns empty set for output without loopback listeners', () => {
        expect(parseLsofListeners('COMMAND PID USER\nsshd 1000 root 3u IPv4 *:22 (LISTEN)')).toEqual(new Set());
        expect(parseLsofListeners('')).toEqual(new Set());
    });
});

describe('listLoopbackListeners', () => {
    it('parses ss output on linux', async () => {
        const listeners = await listLoopbackListeners({
            execImpl: async (command, args) => {
                expect(command).toBe('ss');
                expect(args).toEqual(['-tln']);
                return 'LISTEN 0 128 127.0.0.1:41000 0.0.0.0:*';
            }
        });
        expect(listeners).toEqual(new Set([41000]));
    });

    it('falls back to lsof on darwin', async () => {
        const listeners = await listLoopbackListeners({
            platform: 'darwin',
            execImpl: async (command, args) => {
                expect(command).toBe('lsof');
                expect(args).toEqual(['-iTCP', '-sTCP:LISTEN', '-n', '-P']);
                return 'node 1 u 4u IPv4 TCP 127.0.0.1:41001 (LISTEN)';
            }
        });
        expect(listeners).toEqual(new Set([41001]));
    });

    it('returns empty set when both commands fail', async () => {
        const listeners = await listLoopbackListeners({
            execImpl: async () => {
                throw new Error('no ss, no lsof');
            }
        });
        expect(listeners.size).toBe(0);
    });
});

describe('parseSsPidListeners', () => {
    it('extracts 127.0.0.1 ports owned by the given pid from ss -tlnp output', () => {
        const output = [
            'State  Recv-Q Send-Q Local Address:Port Peer Address:Port Process',
            'LISTEN 0      128    127.0.0.1:41234    0.0.0.0:*         users:(("opencode",pid=4242,fd=18))',
            'LISTEN 0      128    127.0.0.1:41999    0.0.0.0:*         users:(("other",pid=999,fd=11))',
            'LISTEN 0      4096   0.0.0.0:22         0.0.0.0:*         users:(("sshd",pid=4242,fd=3))'
        ].join('\n');
        expect(parseSsPidListeners(output, 4242)).toEqual(new Set([41234]));
    });

    it('returns empty set when the pid owns no loopback listener', () => {
        const output = 'LISTEN 0 128 127.0.0.1:41999 0.0.0.0:* users:(("other",pid=999,fd=11))';
        expect(parseSsPidListeners(output, 4242)).toEqual(new Set());
    });
});

describe('listLoopbackListenersForPids', () => {
    it('parses ss -tlnp output filtered by pid on linux', async () => {
        const listeners = await listLoopbackListenersForPids([4242], {
            platform: 'linux',
            execImpl: async (command, args) => {
                expect(command).toBe('ss');
                expect(args).toEqual(['-tlnp']);
                return 'LISTEN 0 128 127.0.0.1:41234 0.0.0.0:* users:(("opencode",pid=4242,fd=18))';
            }
        });
        expect(listeners).toEqual(new Set([41234]));
    });

    it('falls back to lsof -a -p when ss fails', async () => {
        const listeners = await listLoopbackListenersForPids([4242], {
            execImpl: async (command, args) => {
                if (command === 'ss') {
                    throw new Error('ss missing');
                }
                expect(command).toBe('lsof');
                expect(args).toEqual(['-a', '-p', '4242', '-iTCP', '-sTCP:LISTEN', '-n', '-P']);
                return 'node 4242 u 20u IPv4 TCP 127.0.0.1:41235 (LISTEN)';
            }
        });
        expect(listeners).toEqual(new Set([41235]));
    });

    it('throws when ss fails and lsof is missing (caller falls back to the diff heuristic)', async () => {
        await expect(listLoopbackListenersForPids([4242], {
            execImpl: async (command) => {
                if (command === 'lsof') {
                    const err: NodeJS.ErrnoException = new Error('lsof not found');
                    err.code = 'ENOENT';
                    throw err;
                }
                throw new Error('ss failed');
            }
        })).rejects.toThrow();
    });

    it('treats a lsof no-match (non-ENOENT failure) as an empty set so a listening sibling survives', async () => {
        // macOS: no ss; lsof exits 1 when the pid owns no socket. The ACP
        // parent often owns no listener — its failure must not discard the
        // serve child's result.
        const listeners = await listLoopbackListenersForPids([111, 222], {
            execImpl: async (command, args) => {
                if (command === 'ss') throw new Error('ss missing');
                expect(args).toEqual(['-a', '-p', expect.any(String), '-iTCP', '-sTCP:LISTEN', '-n', '-P']);
                // Decisive: pid 111's scan must never contribute a port, so
                // the pre-fix Promise.all rejection path (discarding pid 222's
                // result and falling back to the diff heuristic) and any
                // misattribution both fail this assertion.
                if (args[2] === '111') throw new Error('lsof exited 1: no match');
                if (args[2] === '222') return 'node 222 u 20u IPv4 TCP 127.0.0.1:41236 (LISTEN)';
                throw new Error('unexpected lsof invocation');
            }
        });
        expect(listeners).toEqual(new Set([41236]));
    });
});


describe('listChildPids', () => {
    it('parses NUL/space-separated children from a /proc children fixture', async () => {
        const pids = await listChildPids(4242, {
            platform: 'linux',
            readChildrenFile: async (pid: number, task: string) => {
                expect(pid).toBe(4242);
                expect(typeof task).toBe('string');
                return '2017934\u00002017935 2017936';
            }
        });
        expect(pids).toEqual([2017934, 2017935, 2017936]);
    });

    it('runs pgrep -P on non-linux platforms', async () => {
        const pids = await listChildPids(4242, {
            platform: 'darwin',
            execImpl: async (command, args) => {
                expect(command).toBe('pgrep');
                expect(args).toEqual(['-P', '4242']);
                return '2017934\n2017936\n';
            }
        });
        expect(pids).toEqual([2017934, 2017936]);
    });

    it('returns an empty array when reading fails (linux)', async () => {
        const pids = await listChildPids(4242, {
            platform: 'linux',
            readChildrenFile: async () => {
                throw new Error('ENOENT');
            }
        });
        expect(pids).toEqual([]);
    });

    it('returns an empty array when pgrep fails (darwin)', async () => {
        const pids = await listChildPids(4242, {
            platform: 'darwin',
            execImpl: async () => {
                throw new Error('no such process');
            }
        });
        expect(pids).toEqual([]);
    });
});


describe('discoverOpencodeV2RestPort', () => {
    it.each(['unidentified', 'unverifiable'] as const)('never selects an unrelated listener when the serve process is %s', async (kind) => {
        const { createServer } = await import('node:http');
        const beforeSnapshot = await listLoopbackListeners();
        const unrelated = createServer();
        await new Promise<void>(resolve => unrelated.listen(0, '127.0.0.1', resolve));
        try {
            const address = unrelated.address();
            if (!address || typeof address === 'string') throw new Error('Listener missing');
            // Establish that the old whole-host scan can see this unrelated port.
            expect(await listLoopbackListeners()).toContain(address.port);
            expect(beforeSnapshot.has(address.port)).toBe(false);
            const port = await discoverOpencodeV2RestPort({
                beforeSnapshot, timeoutMs: 50, pollIntervalMs: 1,
                ...(kind === 'unverifiable' ? { ownerPid: 424242 } : {}),
                scanOwnedImpl: async () => { throw new Error('process ownership unavailable'); }
            });
            expect(port).toBeNull();
        } finally {
            await new Promise<void>((resolve, reject) => unrelated.close(error => error ? reject(error) : resolve()));
        }
    });

    it('selects a fresh owned listener before a pre-existing listener of the same process', async () => {
        const port = await discoverOpencodeV2RestPort({
            beforeSnapshot: new Set([41234]), ownerPid: 4242,
            scanOwnedImpl: async pids => { expect(pids).toEqual([4242]); return new Set([41234, 47777]); }
        });
        expect(port).toBe(47777);
    });

    it('accepts a verified listener even if it predates the snapshot', async () => {
        expect(await discoverOpencodeV2RestPort({
            beforeSnapshot: new Set([41234]), ownerPid: 4242,
            scanOwnedImpl: async () => new Set([41234])
        })).toBe(41234);
    });

    it('waits for an owned listener and gives up when none appears', async () => {
        let scans = 0;
        expect(await discoverOpencodeV2RestPort({
            beforeSnapshot: new Set(), ownerPids: [1000, 4242], timeoutMs: 100, pollIntervalMs: 1,
            scanOwnedImpl: async pids => { expect(pids).toEqual([1000, 4242]); return ++scans === 1 ? new Set() : new Set([47777]); }
        })).toBe(47777);
        expect(await discoverOpencodeV2RestPort({
            beforeSnapshot: new Set(), ownerPid: 4242, timeoutMs: 10, pollIntervalMs: 1,
            scanOwnedImpl: async () => new Set()
        })).toBeNull();
    });
});
