import type WebSocket from 'ws';

// A full thread/read or thread/resume reply can exceed 64 MiB for long sessions.
// Keep a finite bound on the authenticated loopback transport while allowing
// large histories to pass through both the gateway and app-server client.
export const CODEX_WEBSOCKET_MAX_PAYLOAD = 256 * 1024 * 1024;

// The native app-server accepts 64 MiB messages but only 16 MiB per frame.
// maxPayload above controls our receivers, not the native peer.
const FRAME_BYTES = 16 * 1024 * 1024;
export const CODEX_INPUT_MAX_BYTES = 64 * 1024 * 1024;

export function sendCodexMessage(socket: WebSocket, json: string, onWrite?: (error?: Error) => void): void {
    if (Buffer.byteLength(json) <= FRAME_BYTES) {
        socket.send(json, onWrite);
        return;
    }

    // Queue every continuation synchronously so concurrent RPCs cannot interleave.
    // Split bytes (including UTF-8 across boundaries) as one text message.
    const bytes = Buffer.from(json);
    let remaining = Math.ceil(bytes.length / FRAME_BYTES);
    const written = (error?: Error) => {
        if (!remaining) return;
        if (error) {
            remaining = 0;
            // A partial message must never become the prefix of another RPC.
            if (onWrite) onWrite(error);
            else socket.terminate();
        } else if (--remaining === 0) onWrite?.();
    };
    try {
        for (let offset = 0; offset < bytes.length && remaining; offset += FRAME_BYTES) {
            const end = offset + FRAME_BYTES;
            socket.send(bytes.subarray(offset, end), { binary: false, fin: end >= bytes.length }, written);
        }
    } catch (error) {
        written(error instanceof Error ? error : new Error(String(error)));
    }
}
