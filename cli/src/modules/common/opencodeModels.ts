import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { resolveHapiHomeDir } from '@/configuration';
import { asString, getDeprecatedOpencodeModelReplacement, isObject } from '@hapi/protocol';
import type { OpencodeModelsResponse, OpencodeModelSummary } from '@hapi/protocol/apiTypes';
import { AcpStdioTransport } from '@/agent/backends/acp/AcpStdioTransport';
import packageJson from '../../../package.json';
import { getErrorMessage } from './rpcResponses';
import { getAgentLaunchCommand } from '@/agent/agentLaunchCommand';

export interface ListOpencodeModelsForCwdRequest {
    cwd?: string;
}

export type ListOpencodeModelsForCwdResponse = OpencodeModelsResponse;

interface CacheEntry {
    expiresAt: number;
    response: ListOpencodeModelsForCwdResponse;
}

const CACHE_VERSION = 2;
const CACHE_TTL_MS = 5 * 60_000;
const PROBE_TIMEOUT_MS = 30_000;
const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<ListOpencodeModelsForCwdResponse>>();

function cachePath(cwd: string): string {
    const key = createHash('sha256').update(cwd).digest('hex');
    return join(resolveHapiHomeDir(), 'cache', 'opencode-models', `${key}.json`);
}

function readPersistedCache(cwd: string): CacheEntry | null {
    try {
        const stored: unknown = JSON.parse(readFileSync(cachePath(cwd), 'utf8'));
        if (!isObject(stored) || stored.version !== CACHE_VERSION || stored.cwd !== cwd
            || typeof stored.expiresAt !== 'number' || stored.expiresAt <= Date.now()
            || !isObject(stored.response) || stored.response.success !== true) {
            return null;
        }
        const availableModels = normalizeAvailableModels(stored.response.availableModels);
        if (!availableModels.length) return null;
        return {
            expiresAt: stored.expiresAt,
            response: { success: true, availableModels, currentModelId: asString(stored.response.currentModelId) }
        };
    } catch {
        return null;
    }
}

/** Live session catalogs also fill the runner's cache without a discovery subprocess. */
export function seedOpencodeModelsCache(cwd: string, response: ListOpencodeModelsForCwdResponse): void {
    const trimmed = cwd.trim();
    if (!trimmed || !response.success || !response.availableModels?.length) return;
    const availableModels = response.availableModels.filter(model => !getDeprecatedOpencodeModelReplacement(model.modelId));
    if (!availableModels.length) return;
    const entry = { expiresAt: Date.now() + CACHE_TTL_MS, response: { ...response, availableModels } };
    cache.set(trimmed, entry);
    const path = cachePath(trimmed);
    const temporaryPath = `${path}.${randomUUID()}.tmp`;
    try {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(temporaryPath, JSON.stringify({ version: CACHE_VERSION, cwd: trimmed, ...entry }), { mode: 0o600 });
        renameSync(temporaryPath, path);
    } catch {
        // Persisting is best effort; the current process can still use its catalog.
    } finally {
        try { rmSync(temporaryPath, { force: true }); } catch { /* Best effort. */ }
    }
}

function normalizeAvailableModels(rawModels: unknown): OpencodeModelSummary[] {
    if (!Array.isArray(rawModels)) return [];
    const out: OpencodeModelSummary[] = [];
    for (const entry of rawModels) {
        if (!isObject(entry)) continue;
        const modelId = asString(entry.modelId) ?? asString(entry.value);
        if (!modelId || getDeprecatedOpencodeModelReplacement(modelId)) continue;
        const name = asString(entry.name) ?? undefined;
        out.push(name ? { modelId, name } : { modelId });
    }
    return out;
}

function extractModelConfigOption(response: Record<string, unknown>): {
    currentValue: string | null;
    options: unknown[];
} | null {
    if (!Array.isArray(response.configOptions)) return null;

    for (const entry of response.configOptions) {
        if (!isObject(entry)) continue;
        if (asString(entry.category) !== 'model') continue;
        return {
            currentValue: asString(entry.currentValue),
            options: Array.isArray(entry.options) ? entry.options : []
        };
    }

    return null;
}

function extractModelsFromResponse(response: unknown): {
    availableModels: OpencodeModelSummary[];
    currentModelId: string | null;
} {
    if (!isObject(response)) {
        return { availableModels: [], currentModelId: null };
    }

    const directList = response.availableModels;
    const directCurrent = response.currentModelId;
    const nested = isObject(response.models) ? response.models : null;
    const nestedList = nested?.availableModels;
    const nestedCurrent = nested?.currentModelId;

    const configModelOption = extractModelConfigOption(response);
    const rawModels = Array.isArray(directList)
        ? directList
        : Array.isArray(nestedList)
            ? nestedList
            : configModelOption?.options ?? null;
    const rawCurrent = typeof directCurrent === 'string'
        ? directCurrent
        : typeof nestedCurrent === 'string'
            ? nestedCurrent
            : configModelOption?.currentValue ?? null;

    return {
        availableModels: normalizeAvailableModels(rawModels),
        currentModelId: rawCurrent
    };
}

async function runOpencodeProbe(cwd: string): Promise<ListOpencodeModelsForCwdResponse> {
    const transport = await AcpStdioTransport.create({
        command: getAgentLaunchCommand('opencode'),
        args: ['acp'],
        cwd
    });

    try {
        const initResponse = await transport.sendRequest('initialize', {
            protocolVersion: 1,
            clientCapabilities: {
                fs: { readTextFile: false, writeTextFile: false },
                terminal: false
            },
            clientInfo: {
                name: 'hapi-opencode-models',
                version: packageJson.version
            }
        }, { timeoutMs: PROBE_TIMEOUT_MS });

        if (!isObject(initResponse) || typeof initResponse.protocolVersion !== 'number') {
            return { success: false, error: 'Invalid initialize response from opencode acp' };
        }

        const newResponse = await transport.sendRequest('session/new', {
            cwd,
            mcpServers: []
        }, { timeoutMs: PROBE_TIMEOUT_MS });

        const { availableModels, currentModelId } = extractModelsFromResponse(newResponse);

        return {
            success: true,
            availableModels,
            currentModelId
        };
    } finally {
        await transport.close().catch(() => undefined);
    }
}

/**
 * Discover available OpenCode models for a given working directory by spawning
 * a short-lived `opencode acp` subprocess, sending `initialize` + `session/new`,
 * and capturing the `availableModels` / `currentModelId` snapshot from the
 * response. The subprocess is torn down immediately afterwards.
 *
 * Results are cached per cwd in memory and on disk for five minutes; concurrent requests for the same
 * cwd are coalesced via a single-flight promise so we never spawn more than
 * one probe at a time per cwd.
 */
export async function listOpencodeModelsForCwd(
    cwd: string
): Promise<ListOpencodeModelsForCwdResponse> {
    const trimmed = cwd?.trim();
    if (!trimmed) {
        return { success: false, error: 'cwd is required' };
    }

    const cached = readPersistedCache(trimmed) ?? cache.get(trimmed);
    if (cached && cached.expiresAt > Date.now()) {
        return cached.response;
    }

    const existing = inflight.get(trimmed);
    if (existing) {
        return existing;
    }

    const promise = (async () => {
        try {
            const response = await runOpencodeProbe(trimmed);
            if (response.success) {
                seedOpencodeModelsCache(trimmed, response);
            }
            return response;
        } catch (error) {
            return {
                success: false,
                error: getErrorMessage(error, 'Failed to discover OpenCode models')
            } satisfies ListOpencodeModelsForCwdResponse;
        } finally {
            inflight.delete(trimmed);
        }
    })();

    inflight.set(trimmed, promise);
    return promise;
}

/**
 * Clear the in-process cache. Exposed for tests.
 */
export function _resetOpencodeModelsCacheForTests(): void {
    cache.clear();
    inflight.clear();
}
