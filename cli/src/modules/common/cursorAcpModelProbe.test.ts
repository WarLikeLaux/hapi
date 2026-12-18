import { existsSync } from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';

const harness = vi.hoisted(() => ({
    initializeError: null as Error | null,
    snapshot: null as {
        availableModels: Array<{ modelId: string; name?: string }>
        currentModelId: string | null
    } | null
}));

vi.mock('@/agent/backends/acp', () => ({
    AcpSdkBackend: vi.fn(function () {
        return {
            async initialize() {
                if (harness.initializeError) throw harness.initializeError;
            },
            async newSession() { return 'probe-session'; },
            getSessionModelsMetadata() { return harness.snapshot; },
            getConfigOptionByCategory() { return null; },
            async disconnect() {}
        };
    })
}));

import { AcpSdkBackend } from '@/agent/backends/acp';
import {
    cursorProbeResponseHasWireCatalog,
    runCursorAcpModelProbe
} from './cursorAcpModelProbe';

afterEach(() => {
    harness.initializeError = null;
    harness.snapshot = null;
    vi.mocked(AcpSdkBackend).mockClear();
});

describe('runCursorAcpModelProbe', () => {
    test('returns wire catalog from ACP session/new snapshot', async () => {
        harness.snapshot = {
            availableModels: [
                { modelId: 'composer-2.5[fast=true]', name: 'composer-2.5' },
                { modelId: 'composer-2.5[fast=false]', name: 'composer-2.5' }
            ],
            currentModelId: 'composer-2.5[fast=true]'
        };

        const result = await runCursorAcpModelProbe();

        expect(result).toEqual({
            success: true,
            availableModels: harness.snapshot.availableModels,
            currentModelId: 'composer-2.5[fast=true]'
        });
        expect(cursorProbeResponseHasWireCatalog(result)).toBe(true);
        const opts = vi.mocked(AcpSdkBackend).mock.calls[0][0];
        expect(opts.args).toEqual(['--trust', 'acp']);
        expect(opts.spawnCwd).toContain('hapi-cursor-probe-');
        expect(existsSync(opts.spawnCwd!)).toBe(false);
    });

    test('returns bare ACP catalog without bracket wires (#1129)', async () => {
        harness.snapshot = {
            availableModels: [
                { modelId: 'composer-2.5', name: 'composer-2.5' },
                { modelId: 'claude-opus-4-8', name: 'claude-opus-4-8' }
            ],
            currentModelId: 'default'
        };

        const result = await runCursorAcpModelProbe();

        expect(result.success).toBe(true);
        expect(result.availableModels?.map((row) => row.modelId)).toEqual([
            'composer-2.5',
            'claude-opus-4-8'
        ]);
        expect(cursorProbeResponseHasWireCatalog(result)).toBe(true);
    });

    test('returns error when ACP initialize fails', async () => {
        harness.initializeError = new Error('agent acp unavailable');

        const result = await runCursorAcpModelProbe();

        expect(result.success).toBe(false);
        expect(result.error).toContain('agent acp unavailable');
    });
});
