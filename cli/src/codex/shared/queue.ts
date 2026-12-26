import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { CodexAppServerClient } from '../codexAppServerClient';
import { isIndeterminateError } from '../codexAppServerClient';
import { CODEX_INPUT_MAX_BYTES } from '../websocketLimits';

const InputSchema = z.array(z.object({ type: z.string() }).passthrough());
export const SubmissionSchema = z.object({ id: z.string(), input: InputSchema, clientUserMessageId: z.string() });
const LedgerSchema = z.record(z.string(), z.object({
    imageBatch: z.string().uuid().optional(),
    input: InputSchema, state: z.enum(['unknown', 'queued', 'consumed', 'canceled', 'rejected', 'released']), nativeId: z.string().optional(), invokedAt: z.number().optional()
}));
export type QueueInput = z.infer<typeof InputSchema>;
type Entry = z.infer<typeof LedgerSchema>[string];

/** Native queue is the only drainer. The ledger records uncertainty, not a second queue. */
export class SharedCodexQueue {
    private entries: Record<string, Entry> = {};
    private operations: Promise<unknown> = Promise.resolve();
    private writes = Promise.resolve();
    headId: string | undefined;
    constructor(private readonly client: Pick<CodexAppServerClient, 'request'>, readonly threadId: string,
        private readonly file: string, private readonly consumed: (ids: string[], steered?: boolean, invokedAt?: number, fromHistory?: boolean) => void,
        private readonly uncertain: (ids: string[]) => void,
        private readonly mirror?: (id: string, input: QueueInput | null) => void,
        private readonly requeued?: (ids: string[]) => Promise<unknown>) {}

    async load(): Promise<void> {
        try { this.entries = LedgerSchema.parse(JSON.parse(await readFile(this.file, 'utf8'))); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }

    // Fragmentation cannot exceed the app-server's whole-message limit.
    // Keep large authorized images alongside the ledger so pending submissions
    // survive process replacement without reopening user-supplied upload paths.
    private async prepareImages(entry: Entry): Promise<void> {
        if (entry.imageBatch) {
            for (const part of entry.input) {
                if (part.type !== 'localImage' || typeof part.path !== 'string') continue;
                if (!(await lstat(part.path)).isFile()) throw new Error('Queued image unavailable');
            }
            return;
        }
        // Leave headroom for the text and JSON-RPC envelope.
        const encoded = entry.input.reduce((sum, part) => sum + (part.type === 'image' && typeof part.url === 'string' ? part.url.length : 0), 0);
        if (encoded <= CODEX_INPUT_MAX_BYTES - 4 * 1024 * 1024) return;

        const batch = randomUUID();
        const directory = `${this.file}.${batch}`;
        await mkdir(dirname(directory), { recursive: true, mode: 0o700 });
        await mkdir(directory, { mode: 0o700 });
        try {
            const input = [...entry.input];
            for (const [index, part] of input.entries()) {
                if (part.type !== 'image' || typeof part.url !== 'string') continue;
                const header = /^data:image\/([a-z0-9.+-]+);base64,/i.exec(part.url);
                if (!header) throw new Error('Invalid image content');
                const path = join(directory, `${index}.${header[1]}`);
                await writeFile(path, part.url.slice(header[0].length), { encoding: 'base64', mode: 0o600, flag: 'wx' });
                input[index] = { type: 'localImage', path };
            }
            entry.input = input;
            entry.imageBatch = batch;
        } catch (error) {
            await rm(directory, { recursive: true, force: true });
            throw error;
        }
    }

    private async removeImages(entry: Entry): Promise<void> {
        if (!entry.imageBatch) return;
        // Never remove a path supplied by a native client.
        await rm(`${this.file}.${entry.imageBatch}`, { recursive: true, force: true }).catch(() => {});
    }

    private mirrorEntry(id: string, entry: Entry): void {
        // The hub already has the attachment metadata. Do not append private
        // snapshot paths to the user's text on reconnect.
        this.mirror?.(id, entry.imageBatch ? entry.input.filter(part => part.type !== 'localImage') : entry.input);
    }

    private save(): Promise<void> {
        const snapshot = JSON.stringify(this.entries);
        this.writes = this.writes.catch(() => {}).then(async () => {
            await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
            const temp = `${this.file}.${randomUUID()}.tmp`;
            await writeFile(temp, snapshot, { mode: 0o600 });
            await rename(temp, this.file);
        });
        return this.writes;
    }
    private serial<T>(work: () => Promise<T>): Promise<T> {
        const next = this.operations.catch(() => {}).then(work); this.operations = next; return next;
    }
    owns(id: string): boolean { return id in this.entries; }
    state(id: string): Entry['state'] | undefined { return this.entries[id]?.state; }
    input(id: string): QueueInput | undefined { return this.entries[id]?.input; }
    /** Slash commands can mutate native state too. Crash/redelivery must not
     * repeat /new, /compact, or a settings change whose outcome was lost. */
    command(id: string, work: () => Promise<string | null>): Promise<string | null> {
        return this.serial(async () => {
            const existing = this.entries[id];
            if (existing?.state === 'consumed') { this.consumed([id], undefined, existing.invokedAt, true); return null; }
            if (existing && !['rejected', 'canceled'].includes(existing.state)) {
                this.uncertain([id]); throw new Error('Previous command outcome is unknown; not replaying');
            }
            this.entries[id] = { input: [], state: 'unknown' }; await this.save();
            try {
                const result = await work();
                if (result === null) await this.committed(id);
                else { delete this.entries[id]; await this.save(); }
                return result;
            } catch (error) { this.uncertain([id]); throw error; }
        });
    }
    async committed(id: string, invokedAt?: number, fromHistory = false): Promise<void> {
        // History may prove acceptance after execution replacement, before hub
        // redelivery. Remember it even when this generation did not enqueue it.
        const entry = this.entries[id] ??= { state: 'consumed', input: [] };
        if (fromHistory && entry.state === 'consumed' && entry.invokedAt !== undefined) {
            // The ledger may contain large image inputs. Wait for durability without
            // rewriting the entire file for every receipt in a restored thread.
            await this.writes.catch(() => this.save());
        } else {
            entry.state = 'consumed';
            entry.invokedAt ??= invokedAt ?? Date.now();
            await this.save();
        }
        this.consumed([id], undefined, entry.invokedAt, fromHistory);
        await this.removeImages(entry);
    }

    async list(): Promise<Array<z.infer<typeof SubmissionSchema>>> {
        const items: Array<z.infer<typeof SubmissionSchema>> = [];
        let cursor: string | undefined;
        do {
            const page = z.object({ data: z.array(SubmissionSchema), nextCursor: z.string().nullish() }).parse(
                await this.client.request('thread/queue/list', { threadId: this.threadId, cursor }));
            items.push(...page.data); cursor = page.nextCursor ?? undefined;
        } while (cursor);
        return items;
    }
    reconcile(reportUncertainty = true): Promise<string[]> { return this.serial(() => this.reconcileNow(reportUncertainty)); }
    private async reconcileNow(reportUncertainty = true): Promise<string[]> {
        const present = new Set<string>();
        const queued = await this.list();
        this.headId = queued[0]?.clientUserMessageId;
        for (const item of queued) {
            const id = item.clientUserMessageId; present.add(id);
            const entry = this.entries[id] ??= { input: item.input, state: 'queued' };
            if (entry.state !== 'consumed' && entry.state !== 'canceled') {
                const changed = entry.nativeId !== item.id || JSON.stringify(entry.input) !== JSON.stringify(item.input);
                entry.nativeId = item.id; entry.input = item.input; entry.state = 'queued';
                if (changed) this.mirrorEntry(id, entry);
            }
        }
        // Absence could mean consumed, removed, or lost during engine restart.
        // Only an item event/history or a successful delete can decide which.
        const dequeued: string[] = [];
        for (const [id, entry] of Object.entries(this.entries)) {
            if (entry.state === 'queued' && !present.has(id)) { entry.state = 'unknown'; dequeued.push(id); }
        }
        await this.save();
        const unknown = Object.entries(this.entries).filter(([, entry]) => entry.state === 'unknown').map(([id]) => id);
        if (reportUncertainty && unknown.length) this.uncertain(unknown);
        await this.publishReleased();
        return dequeued;
    }

    private async publishReleased(): Promise<void> {
        const released = Object.entries(this.entries).filter(([, entry]) => entry.state === 'released');
        for (const [id, entry] of released) this.mirrorEntry(id, entry);
        // A crash between the ledger write and hub ACK is recovered on bind,
        // before the existing hub replay delivers these messages again.
        if (released.length) await this.requeued?.(released.map(([id]) => id));
    }

    /** Return proven unexecuted input to the hub's existing resume queue.
     * Run only after all frontends stop submitting; no second native drainer. */
    suspend(): Promise<void> {
        return this.serial(async () => {
            try { await this.reconcileNow(); } catch {
                // Without a fresh snapshot even the input may have been edited.
                // Do not delete and later restore stale contents from the ledger.
                const unknown: string[] = [];
                for (const [id, entry] of Object.entries(this.entries)) {
                    if (entry.state === 'queued') entry.state = 'unknown';
                    if (entry.state === 'unknown') unknown.push(id);
                }
                await this.save(); if (unknown.length) this.uncertain(unknown);
                return;
            }
            for (const [id, entry] of Object.entries(this.entries)) {
                if (!['queued', 'unknown'].includes(entry.state)) continue;
                // Persist uncertainty before deletion; a lost ACK cannot authorize replay.
                entry.state = 'unknown'; await this.save();
                if (entry.nativeId) {
                    try {
                        const result = z.object({ deleted: z.boolean() }).parse(await this.client.request('thread/queue/delete', {
                            threadId: this.threadId, queuedSubmissionId: entry.nativeId
                        }));
                        if (result.deleted && this.state(id) !== 'consumed') entry.state = 'released';
                    } catch { /* Keep unknown unless an item event proved consumption. */ }
                }
                await this.save();
                if (entry.state === 'unknown') this.uncertain([id]);
            }
            await this.publishReleased();
        });
    }

    /** Successful native deletion, observed at the gateway response barrier. */
    deleted(nativeId: string): Promise<void> {
        return this.serial(async () => {
            for (const [id, entry] of Object.entries(this.entries)) {
                if (entry.nativeId !== nativeId || entry.state === 'consumed') continue;
                entry.state = 'canceled'; await this.save(); await this.removeImages(entry); this.mirror?.(id, null);
            }
        });
    }

    replay(): void {
        for (const [id, entry] of Object.entries(this.entries)) {
            if (entry.state === 'queued' || entry.state === 'released') this.mirrorEntry(id, entry);
            if (entry.state === 'canceled') this.mirror?.(id, null);
        }
    }

    enqueue(id: string, input: QueueInput, resumeInterrupted = false): Promise<void> {
        return this.serial(async () => {
            const existing = this.entries[id];
            if (existing && !['rejected', 'canceled', 'released'].includes(existing.state)) {
                if (existing.state === 'consumed') this.consumed([id], undefined, existing.invokedAt, true);
                else await this.reconcileNow();
                return;
            }
            // Preserve native edits and non-text input when the hub redelivers.
            const entry: Entry = existing?.state === 'released'
                ? { state: 'unknown', input: existing.input, imageBatch: existing.imageBatch }
                : { state: 'unknown', input };
            await this.prepareImages(entry);
            // Receipt projection runs independently of the serialized queue.
            if (this.state(id) === 'consumed') { await this.removeImages(entry); return; }
            this.entries[id] = entry;
            await this.save();
            if (this.state(id) === 'consumed') return;
            try {
                const response = z.object({ queuedSubmission: SubmissionSchema }).parse(await this.client.request('thread/queue/add', {
                    threadId: this.threadId, input: entry.input, clientUserMessageId: id
                }));
                if (entry.state !== 'consumed') { entry.state = 'queued'; entry.nativeId = response.queuedSubmission.id; }
            } catch (error) {
                if (entry.state !== 'consumed') {
                    entry.state = isIndeterminateError(error) || error instanceof z.ZodError ? 'unknown' : 'rejected';
                    await this.save();
                    if (entry.state === 'unknown') this.uncertain([id]);
                    else await this.removeImages(entry);
                }
                throw error;
            }
            // A local persistence failure after native acceptance must never
            // mark the request rejected or remove still-needed image files.
            await this.save();
            if (resumeInterrupted) {
                // Atomic idle precondition upstream: a competing terminal cannot turn this into steer.
                await this.client.request('thread/queue/start', { threadId: this.threadId }).catch(() => {});
            }
        });
    }

    startHead(id: string): Promise<void> {
        return this.serial(async () => {
            if (this.state(id) === 'consumed') return;
            const [head] = await this.list();
            if (this.state(id) === 'consumed') return;
            if (head?.clientUserMessageId !== id) throw new Error('Message is no longer at the front of the Codex queue');
            // Native start checks that the thread is idle and targets this submission.
            // A retry can never recreate the input or start a different message.
            await this.client.request('thread/queue/start', { threadId: this.threadId, queuedSubmissionId: head.id });
        });
    }

    cancel(id: string): Promise<boolean | 'consumed' | 'indeterminate'> {
        return this.serial(async () => {
            const entry = this.entries[id];
            if (!entry) return 'indeterminate';
            if (entry.state === 'consumed') return 'consumed';
            if (entry.state === 'canceled' || entry.state === 'rejected' || entry.state === 'released') {
                entry.state = 'canceled'; await this.save(); await this.removeImages(entry); return true;
            }
            try { await this.reconcileNow(); }
            catch { this.uncertain([id]); return 'indeterminate'; }
            if (this.state(id) === 'consumed') return 'consumed';
            if (!entry.nativeId) return 'indeterminate';
            entry.state = 'unknown'; await this.save();
            try {
                const result = z.object({ deleted: z.boolean() }).parse(await this.client.request('thread/queue/delete', {
                    threadId: this.threadId, queuedSubmissionId: entry.nativeId
                }));
                if (this.state(id) === 'consumed') return 'consumed';
                if (result.deleted) { entry.state = 'canceled'; await this.save(); await this.removeImages(entry); return true; }
                this.uncertain([id]); return 'indeterminate';
            } catch { this.uncertain([id]); return 'indeterminate'; }
        });
    }

    steer(id: string, expectedTurnId: string, freshInput?: QueueInput): Promise<{ steered: boolean; indeterminate?: boolean; error?: string }> {
        return this.serial(async () => {
            let entry = this.entries[id];
            if (entry?.state === 'consumed') return { steered: false, error: 'Message already consumed' };
            if (entry) {
                try { await this.reconcileNow(); }
                catch { this.uncertain([id]); return { steered: false, indeterminate: true }; }
                if (this.state(id) === 'consumed') return { steered: false, error: 'Message already consumed' };
                if (!entry.nativeId || entry.state !== 'queued') return { steered: false, indeterminate: true };
                entry.state = 'unknown'; await this.save();
                try {
                    const response = z.object({ deleted: z.boolean() }).parse(await this.client.request('thread/queue/delete', {
                        threadId: this.threadId, queuedSubmissionId: entry.nativeId
                    }));
                    if (!response.deleted) { this.uncertain([id]); return { steered: false, indeterminate: true }; }
                } catch { this.uncertain([id]); return { steered: false, indeterminate: true }; }
            } else if (freshInput) {
                entry = { input: freshInput, state: 'unknown' }; this.entries[id] = entry; await this.save();
            } else return { steered: false, error: 'Message not queued' };
            try {
                await this.client.request('turn/steer', { threadId: this.threadId, expectedTurnId, input: entry.input, clientUserMessageId: id });
                entry.state = 'consumed'; await this.save(); this.consumed([id], true); return { steered: true };
            } catch (error) {
                if (this.state(id) === 'consumed') return { steered: true };
                if (isIndeterminateError(error)) { this.uncertain([id]); return { steered: false, indeterminate: true }; }
                // Definitely rejected; restoring a removed queued item is safe. Never restore an unknown dispatch.
                if (!freshInput) {
                    try {
                        const response = z.object({ queuedSubmission: SubmissionSchema }).parse(await this.client.request('thread/queue/add', {
                            threadId: this.threadId, input: entry.input, clientUserMessageId: id
                        }));
                        if (entry.state !== 'consumed') { entry.state = 'queued'; entry.nativeId = response.queuedSubmission.id; }
                    } catch { if (this.state(id) !== 'consumed') { entry.state = 'unknown'; this.uncertain([id]); } }
                } else entry.state = 'rejected';
                await this.save(); return { steered: false, error: error instanceof Error ? error.message : String(error) };
            }
        });
    }

    async flush(): Promise<void> { await this.operations.catch(() => {}); await this.writes; }
}
