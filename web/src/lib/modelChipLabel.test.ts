import { describe, expect, it } from 'vitest'
import { getCodexModelDisplayName, getHapiModelDisplayName, getOpencodeModelDisplayName, modelChipText, resolveModelDisplayLabel } from './modelChipLabel'

describe('modelChipText', () => {
    it('peels cursor wire suffixes into a name and capitalized effort', () => {
        expect(modelChipText({
            name: 'grok-4.7',
            wireId: 'grok-4.7-xhigh',
            flavor: 'cursor',
        })).toBe('Grok 4.7 (XHigh)')
    })

    it('puts Fast after the model name and keeps effort in parentheses', () => {
        expect(modelChipText({
            name: 'grok-4.7-xhigh-fast',
            flavor: 'cursor',
        })).toBe('Grok 4.7 Fast (XHigh)')
    })

    it('uses the known Codex name and session effort', () => {
        expect(modelChipText({
            name: 'gpt-6.1-sol',
            flavor: 'codex',
            modelReasoningEffort: 'high',
            fast: true,
        })).toBe('GPT-6.1 Sol Fast (High)')
    })

    it.each([
        { name: 'gpt-6.1-sol', flavor: 'codex', fast: true, expected: 'GPT-6.1 Sol Fast' },
        { name: 'gpt-6.1-sol', flavor: 'codex', fast: false, modelReasoningEffort: 'high', expected: 'GPT-6.1 Sol (High)' },
        { name: 'GPT-6.1-Sol', wireId: 'gpt-6.1-sol', flavor: 'codex', fast: true, modelReasoningEffort: 'high', expected: 'GPT-6.1 Sol Fast (High)' },
        { name: 'Composer 2.5 Fast', wireId: 'composer-2.5-fast', flavor: 'cursor', expected: 'Composer 2.5 Fast' },
        { name: 'composer-2.5[fast=false]', flavor: 'cursor', expected: 'Composer 2.5' },
        { name: 'OpenCode Go/Gemini 4 Argon Contributor', wireId: 'opencode-go/gemini-4-argon', flavor: 'opencode', modelReasoningEffort: 'high', expected: 'Gemini 4 Argon (High)' },
        { name: 'opencode-go/deepseek-v4.1-flash', wireId: 'opencode-go/deepseek-v4.1-flash', flavor: 'opencode', modelReasoningEffort: 'max', expected: 'DeepSeek V4.1 Flash (Max)' },
    ])('formats $expected without extra Fast or empty parentheses', ({ expected, ...args }) => {
        expect(modelChipText(args)).toBe(expected)
    })

    it('does not invent an OpenCode effort when it is unknown', () => {
        expect(modelChipText({
            name: 'Muse Spark 1.3 Contributor',
            flavor: 'opencode',
        })).toBe('Muse Spark 1.3 Contributor')
    })

    it('prefers the HAPI name to the catalog and falls back to the catalog or ID', () => {
        expect(getCodexModelDisplayName('gpt-6.1-terra', 'GPT-6.1-Terra')).toBe('GPT-6.1 Terra')
        expect(getOpencodeModelDisplayName('opencode-go/gemini-4-argon', 'OpenCode / Gemini Argon')).toBe('Gemini 4 Argon')
        expect(getOpencodeModelDisplayName('custom/model', 'From OpenCode')).toBe('From OpenCode')
        expect(getHapiModelDisplayName('codex', 'gpt-6.3-astra')).toBeUndefined()
        expect(getCodexModelDisplayName('gpt-6.3-astra')).toBe('GPT-6.3 Astra')
        expect(getCodexModelDisplayName('gpt-6.3-astra', 'GPT-6.3-Astra')).toBe('GPT-6.3-Astra')
        expect(resolveModelDisplayLabel('GPT-6.3-Astra', '   ')).toBe('GPT-6.3-Astra')
        expect(resolveModelDisplayLabel('GPT-6.3-Astra', ' Astra Work ')).toBe('Astra Work')
    })

    it('uses only the custom name and adds live speed and effort', () => {
        expect(modelChipText({
            name: 'GPT-6.3-Astra',
            alias: 'Fast work',
            wireId: 'gpt-6.3-astra',
            flavor: 'codex',
            speedLabel: 'Fast',
            modelReasoningEffort: 'high',
        })).toBe('Fast work Fast (High)')
    })
})
