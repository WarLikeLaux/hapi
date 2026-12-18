import { isCursorAcpCatalogModelId } from '@hapi/protocol';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AcpSdkBackend } from '@/agent/backends/acp';
import { getAgentLaunchCommand } from '@/agent/agentLaunchCommand';
import { buildCursorModelsSnapshotFromAcp } from '@/cursor/utils/cursorAcpModelsSnapshot';
import type { ListCursorModelsResponse } from './cursorModels';
import { getErrorMessage } from './rpcResponses';

function hasAcpWireCatalog(response: ListCursorModelsResponse): boolean {
    return (response.availableModels ?? []).some((model) => isCursorAcpCatalogModelId(model.modelId));
}

/**
 * Short-lived `agent acp` subprocess: `initialize` + `session/new` to capture the
 * Zed-style wire catalog. Used for New Session when no on-disk ACP cache exists.
 */
export async function runCursorAcpModelProbe(): Promise<ListCursorModelsResponse> {
    // Cursor requires workspace trust even for session/new without a prompt.
    // Scope --trust to a private, empty directory, never the runner's project.
    const cwd = await mkdtemp(join(tmpdir(), 'hapi-cursor-probe-'));
    const backend = new AcpSdkBackend({
        command: getAgentLaunchCommand('cursor'),
        args: ['--trust', 'acp'],
        spawnCwd: cwd,
        flavor: 'cursor'
    });

    try {
        await backend.initialize();
        const sessionId = await backend.newSession({
            cwd,
            mcpServers: []
        });
        const snapshot = buildCursorModelsSnapshotFromAcp(backend, sessionId);
        if (!snapshot || snapshot.availableModels.length === 0) {
            return { success: false, error: 'Cursor ACP session/new returned no models' };
        }

        const response: ListCursorModelsResponse = {
            success: true,
            availableModels: snapshot.availableModels,
            currentModelId: snapshot.currentModelId,
            ...(snapshot.parameterized ? { parameterized: true } : {})
        };
        if (!hasAcpWireCatalog(response)) {
            return { success: false, error: 'Cursor ACP catalog has no wire model ids' };
        }
        return response;
    } catch (error) {
        return {
            success: false,
            error: getErrorMessage(error, 'Failed to discover Cursor models via ACP')
        };
    } finally {
        await backend.disconnect().catch(() => undefined);
        await rm(cwd, { recursive: true, force: true });
    }
}

export function cursorProbeResponseHasWireCatalog(response: ListCursorModelsResponse): boolean {
    return response.success === true && hasAcpWireCatalog(response);
}
