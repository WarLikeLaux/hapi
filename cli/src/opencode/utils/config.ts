import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { applyEdits, modify, parse, type ParseError } from 'jsonc-parser';
import { isObject } from '@hapi/protocol';

function hasCodeModeSetting(config: unknown): boolean {
    return isObject(config) && isObject(config.experimental)
        && typeof config.experimental.full_codemode === 'boolean';
}

// OPENCODE_FLAGS overrides even an explicit false in JSONC. Leave flag
// resolution to OpenCode when a user, project or administrator chose a mode.
function hasConfiguredCodeMode(cwd: string, inline: unknown): boolean {
    const env = process.env;
    if (hasCodeModeSetting(inline) || env.OPENCODE_FLAGS?.split(',').some(
        flag => ['full_codemode', '-full_codemode', 'all'].includes(flag.trim())
    )) return true;

    const paths = new Set<string>();
    const addDirectory = (dir: string) => {
        paths.add(join(dir, 'opencode.json'));
        paths.add(join(dir, 'opencode.jsonc'));
    };
    addDirectory(join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'opencode'));
    if (env.OPENCODE_CONFIG) paths.add(resolve(cwd, env.OPENCODE_CONFIG));
    if (env.OPENCODE_CONFIG_DIR) addDirectory(resolve(cwd, env.OPENCODE_CONFIG_DIR));
    if (process.platform === 'win32') addDirectory(join(env.ProgramData || 'C:\\ProgramData', 'opencode'));
    else addDirectory(process.platform === 'darwin' ? '/Library/Application Support/opencode' : '/etc/opencode');
    const disableProject = env.OPENCODE_CONFIG_PROJECT_DISABLE ?? env.OPENCODE_DISABLE_PROJECT_CONFIG;
    if (!/^(1|true)$/i.test(disableProject ?? '')) {
        for (let dir = resolve(cwd); ; dir = dirname(dir)) {
            addDirectory(dir);
            addDirectory(join(dir, '.opencode'));
            if (dirname(dir) === dir) break;
        }
    }
    for (const path of paths) {
        try {
            const stat = statSync(path, { throwIfNoEntry: false });
            if (!stat?.isFile()) continue;
            // Leave unusually large files to the native config loader.
            if (stat.size > 4 * 1024 * 1024) return true;
            if (hasCodeModeSetting(parse(readFileSync(path, 'utf8'), [], { allowTrailingComma: true }))) return true;
        } catch {
            // Optional configuration source.
        }
    }
    return false;
}

export function buildOpencodeEnv(remoteV2Cwd?: string): NodeJS.ProcessEnv {
    const content = process.env.OPENCODE_CONFIG_CONTENT || '{}';
    const errors: ParseError[] = [];
    const config: unknown = parse(content, errors, { allowTrailingComma: true });
    if (errors.length > 0 || !isObject(config)) {
        throw new Error('Invalid OPENCODE_CONFIG_CONTENT');
    }
    // OpenCode 1.19.3 omits this variant, but Go accepts max and confirms it
    // in response.completed.reasoning.effort. Scope the addition to this child.
    const edits = modify(content, [
        'provider', 'opencode-go', 'models', 'muse-spark-1.3-contributor',
        'variants', 'max', 'reasoningEffort'
    ], 'max', {});
    // Full Code Mode makes execute a backgroundable job (native Ctrl+B).
    const useFullCodeMode = remoteV2Cwd !== undefined && !hasConfiguredCodeMode(remoteV2Cwd, config);
    return {
        ...process.env,
        ...(useFullCodeMode ? { OPENCODE_FLAGS: [process.env.OPENCODE_FLAGS, 'full_codemode'].filter(Boolean).join(',') } : {}),
        OPENCODE_CONFIG_CONTENT: applyEdits(content, edits)
    };
}
