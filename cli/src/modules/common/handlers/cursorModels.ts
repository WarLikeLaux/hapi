import { logger } from '@/ui/logger';
import { RPC_METHODS } from '@hapi/protocol/rpcMethods';
import type { RpcHandlerManager } from '@/api/rpc/RpcHandlerManager';
import {
    listCursorModels,
    type ListCursorModelsResponse
} from '../cursorModels';
import { getErrorMessage, rpcError } from '../rpcResponses';

export function registerCursorModelHandlers(rpcHandlerManager: RpcHandlerManager): void {
    rpcHandlerManager.registerHandler<{ refresh?: boolean } | null, ListCursorModelsResponse>(
        RPC_METHODS.ListCursorModels,
        async (params) => {
            logger.debug('List Cursor models request');

            try {
                return await listCursorModels({ refresh: params?.refresh === true });
            } catch (error) {
                logger.debug('Failed to list Cursor models:', error);
                return rpcError(getErrorMessage(error, 'Failed to list Cursor models'));
            }
        }
    );
}
