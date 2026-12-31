import { isObject } from '@hapi/protocol';
import type { OpencodeSession } from '../session';
import type { OpencodeMode } from '../types';
import type { QueueReservation } from '@/utils/MessageQueue2';
import {
    admitOpencodeV2Steer,
    backgroundOpencodeV2Tools,
    cancelOpencodeV2Steer,
    opencodeV2InputId,
    readOpencodeV2Input,
    steerOpencodeV2Inbox,
    type OpencodeSteerCancelResult
} from './opencodeV2Steer';

type PendingInput = {
    inputId: string;
    delivered: () => boolean;
    toolStarted?: () => void;
    isCancelling: () => boolean;
    cancel: (reason: 'stop' | 'explicit' | 'teardown') => Promise<OpencodeSteerCancelResult>;
};

/** Owns reservations until OpenCode delivers or removes their native inbox entries. */
export class OpencodeV2Steering {
    private readonly pending = new Map<string, PendingInput>();

    constructor(
        private readonly session: OpencodeSession,
        private readonly rest: { baseUrl: string; password: string },
        private readonly sessionId: string,
        private readonly onDelivered: (text: string) => void
    ) {}

    event(type: string, properties: Record<string, unknown>): void {
        if (properties.sessionID !== this.sessionId) return;
        // A steer can arrive while the model is still generating its tool call.
        const progress = properties.metadata;
        if (type === 'session.tool.called' || (type === 'session.tool.progress' && isObject(progress)
            && (progress.background === true || typeof progress.shellID === 'string'))) {
            for (const input of this.pending.values()) input.toolStarted?.();
            return;
        }
        if (type !== 'session.inbox.delivered') return;
        for (const input of this.pending.values()) {
            if (input.inputId === properties.inboxID) {
                input.delivered();
                return;
            }
        }
    }

    isCancelling(localId: string): boolean {
        return this.pending.get(localId)?.isCancelling() ?? false;
    }

    cancelOne(localId: string): Promise<OpencodeSteerCancelResult> | undefined {
        return this.pending.get(localId)?.cancel('explicit');
    }

    async cancelPending(leavingRemote: boolean): Promise<void> {
        await Promise.all([...this.pending.values()].map(input => input.cancel(leavingRemote ? 'teardown' : 'stop')));
    }

    async steer(localId: string, reservation: QueueReservation<OpencodeMode>, invokedAt: number, signal: AbortSignal) {
        const { client, queue } = this.session;
        const text = reservation.item.message;
        const opts = { ...this.rest, sessionId: this.sessionId, text, inputId: opencodeV2InputId({
            hapiSessionId: client.sessionId, sessionId: this.sessionId, localId, text
        }) };
        let consumed = false;
        let cancellation: Promise<OpencodeSteerCancelResult> | undefined;
        let removalReason: 'stop' | 'explicit' | 'teardown' = 'stop';
        const readback = new AbortController();
        const remove = () => {
            if (this.pending.get(localId) === input) this.pending.delete(localId);
            readback.abort();
        };
        const markUnknown = (): 'indeterminate' => {
            if (queue.markReservationIndeterminate(reservation)) client.emitSteerIndeterminate([localId]);
            readback.abort();
            return 'indeterminate';
        };
        const removeReservation = () => {
            queue.markReservationIndeterminate(reservation);
            return queue.cancelByLocalId(localId);
        };
        const restore = async () => {
            if (removalReason === 'explicit') return removeReservation();
            if (reservation.originIndeterminate || !await client.setSteerDeliveryState([localId], 'queued')) {
                return markUnknown();
            }
            // Cancel/edit can join while the durable queued-state write is pending.
            if (currentRemovalReason() === 'explicit') return removeReservation();
            if (removalReason === 'teardown' || queue.isClosed()) {
                queue.markReservationIndeterminate(reservation);
                return queue.releaseIndeterminateReservation(localId);
            }
            return queue.restoreReservation(reservation);
        };
        const currentRemovalReason = () => removalReason;
        const input: PendingInput = {
            inputId: opts.inputId,
            isCancelling: () => cancellation !== undefined,
            delivered: () => {
                if (consumed) return true;
                if (this.pending.get(localId) !== input || !queue.commitReservation(reservation)) return false;
                consumed = true;
                client.emitMessagesConsumed([localId], { steered: true, invokedAt });
                this.onDelivered(text);
                remove();
                return true;
            },
            cancel: (reason) => {
                if (reason === 'explicit' || removalReason !== 'explicit' && reason === 'teardown') removalReason = reason;
                readback.abort();
                cancellation ??= (async (): Promise<OpencodeSteerCancelResult> => {
                    const result = await admission;
                    if (consumed) return 'consumed';
                    const read = { ...opts, signal: AbortSignal.timeout(8_000) };
                    if (result === 'unknown') {
                        // Only an observed inbox row proves that an unconfirmed POST
                        // has reached the server and can safely be fenced by DELETE.
                        const state = await readOpencodeV2Input(read);
                        if (state === 'delivered') return input.delivered() ? 'consumed' : markUnknown();
                        if (state !== 'pending') return markUnknown();
                    }
                    const outcome = result === 'rejected' ? 'cancelled' : await cancelOpencodeV2Steer(read);
                    if (consumed || outcome === 'delivered') return input.delivered() ? 'consumed' : markUnknown();
                    if (outcome !== 'cancelled') return markUnknown();
                    const restored = await restore();
                    remove();
                    return restored;
                })().catch(markUnknown).finally(() => { cancellation = undefined; });
                return cancellation;
            }
        };
        this.pending.set(localId, input);

        const admission = (async () => {
            if (!await client.setSteerDeliveryState([localId], 'dispatching')) return 'unknown' as const;
            if (cancellation || signal.aborted || reservation.state !== 'dispatching') {
                return reservation.originIndeterminate ? 'unknown' as const : 'rejected' as const;
            }
            if (!reservation.originIndeterminate) return admitOpencodeV2Steer(opts);
            const state = await readOpencodeV2Input({ ...opts, signal });
            if (state === 'delivered') {
                input.delivered();
                return 'admitted' as const;
            }
            if (state !== 'pending' || signal.aborted) return 'unknown' as const;
            return steerOpencodeV2Inbox(opts);
        })();
        const result = await admission;
        if (consumed) return { steered: true };
        if (cancellation) return { steered: false, error: 'Active turn changed' };
        if (signal.aborted || result === 'rejected') {
            await input.cancel('stop');
            return { steered: false, error: signal.aborted ? 'Active turn changed' : 'OpenCode rejected steering input' };
        }
        if (result === 'unknown') {
            markUnknown();
            return { steered: false, error: 'Steer outcome is being reconciled' };
        }
        // SSE normally confirms delivery. Read back the same native ID in case
        // an event was missed, without treating admission as model-visible.
        const active = AbortSignal.any([signal, readback.signal]);
        let shouldBackground = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const check = async () => {
            timer = undefined;
            const state = await readOpencodeV2Input({ ...opts, requireSteer: true, signal: active });
            if (active.aborted) return;
            if (state === 'delivered') {
                input.delivered();
                return;
            }
            if (state === 'missing') {
                markUnknown();
                return;
            }
            if (state === 'pending' && shouldBackground) {
                shouldBackground = false;
                void backgroundOpencodeV2Tools({
                    ...opts, signal: AbortSignal.any([signal, AbortSignal.timeout(2_000)])
                });
            }
            timer = setTimeout(check, 500);
        };
        input.toolStarted = () => {
            if (active.aborted || shouldBackground) return;
            shouldBackground = true;
            if (timer) {
                // Let OpenCode register the job after announcing the call.
                clearTimeout(timer);
                timer = setTimeout(check, 50);
            }
        };
        active.addEventListener('abort', () => clearTimeout(timer), { once: true });
        void check();
        return { steered: true };
    }
}
