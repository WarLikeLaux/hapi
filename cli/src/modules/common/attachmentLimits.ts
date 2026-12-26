// Use the same decoded image budget for a new chat and later messages.
// The single-RPC and chunked upload limits are transport-specific.
export { MAX_INITIAL_IMAGE_BYTES as MAX_UPLOAD_BYTES } from '@hapi/protocol/apiTypes';
