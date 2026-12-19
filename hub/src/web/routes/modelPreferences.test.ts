import { describe, expect, it } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { SignJWT } from 'jose'
import { Store } from '../../store'
import type { WebAppEnv } from '../middleware/auth'
import { createAuthMiddleware } from '../middleware/auth'
import { createModelPreferenceRoutes } from './modelPreferences'

const secret = new TextEncoder().encode('model-preference-test-secret')

async function headers(namespace: string) {
    const token = await new SignJWT({ uid: 1, ns: namespace })
        .setProtectedHeader({ alg: 'HS256' }).sign(secret)
    return { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
}

function appFor(store: Store) {
    const app = new Hono<WebAppEnv>()
    app.use('/api/*', createAuthMiddleware(secret))
    app.route('/api', createModelPreferenceRoutes(store))
    return app
}

describe('model preferences', () => {
    it('persists pins and aliases in SQLite within the authenticated namespace', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'hapi-model-preferences-'))
        const path = join(dir, 'hapi.db')
        try {
            let store = new Store(path)
            let app = appFor(store)
            const defaultHeaders = await headers('default')
            const otherHeaders = await headers('other')
            const preference = { agent: 'codex', modelId: 'gpt-6.1-terra', pinned: true, alias: 'Terra Work', hidden: false, reasoningEffort: 'high', speed: 'fast', showInAll: false }
            expect((await app.request('/api/model-preferences', {
                method: 'PUT', headers: defaultHeaders, body: JSON.stringify(preference)
            })).status).toBe(200)
            expect((await app.request('/api/model-preferences/order', {
                method: 'PUT', headers: defaultHeaders,
                body: JSON.stringify({ agent: 'codex', modelIds: ['gpt-6-sol', 'gpt-6.1-terra'] })
            })).status).toBe(200)
            const otherResponse = await app.request('/api/model-preferences', { headers: otherHeaders })
            expect((await otherResponse.json() as { preferences: unknown[] }).preferences).toEqual([])
            store.close()

            store = new Store(path)
            app = appFor(store)
            const loadedResponse = await app.request('/api/model-preferences', { headers: defaultHeaders })
            const loaded = await loadedResponse.json() as { preferences: unknown[] }
            expect(loaded.preferences).toEqual([
                { agent: 'codex', modelId: 'gpt-6-sol', pinned: true, alias: null, hidden: false, reasoningEffort: null, speed: null, showInAll: false }, preference
            ])
            expect((await app.request('/api/model-preferences', {
                method: 'PUT', headers: defaultHeaders,
                body: JSON.stringify({ ...preference, pinned: false, alias: null, reasoningEffort: null, speed: null, showInAll: false })
            })).status).toBe(200)
            const clearedResponse = await app.request('/api/model-preferences', { headers: defaultHeaders })
            expect((await clearedResponse.json() as { preferences: unknown[] }).preferences).toEqual([
                { agent: 'codex', modelId: 'gpt-6-sol', pinned: true, alias: null, hidden: false, reasoningEffort: null, speed: null, showInAll: false }
            ])
            expect((await app.request('/api/model-preferences', {
                method: 'PUT', headers: defaultHeaders,
                body: JSON.stringify({ ...preference, pinned: false, hidden: true })
            })).status).toBe(200)
            const hiddenResponse = await app.request('/api/model-preferences', { headers: defaultHeaders })
            expect((await hiddenResponse.json() as { preferences: unknown[] }).preferences).toContainEqual({ ...preference, pinned: false, hidden: true })
            expect((await app.request('/api/model-preferences', {
                method: 'PUT', headers: defaultHeaders,
                body: JSON.stringify({ ...preference, agent: 'bogus' })
            })).status).toBe(400)
            store.close()
        } finally {
            rmSync(dir, { recursive: true, force: true })
        }
    })

    it('stores a standalone All agents opt-in and keeps other model edits off by default', async () => {
        const store = new Store(':memory:')
        try {
            const app = appFor(store)
            const auth = await headers('default')
            const put = async (preference: object) => {
                const response = await app.request('/api/model-preferences', {
                    method: 'PUT', headers: auth,
                    body: JSON.stringify({ agent: 'claude', modelId: 'opus', alias: null, pinned: false, ...preference })
                })
                expect(response.status).toBe(200)
            }
            await put({ showInAll: true })
            expect(store.modelPreferences.list('default')).toMatchObject([{ modelId: 'opus', showInAll: true }])
            await put({ showInAll: false })
            expect(store.modelPreferences.list('default')).toEqual([])
            await put({ reasoningEffort: 'high' })
            expect(store.modelPreferences.list('default')).toMatchObject([{ reasoningEffort: 'high', showInAll: false }])
            await put({ modelId: 'sonnet', showInAll: true })
            store.modelPreferences.reorder('default', 'claude', ['opus', 'sonnet', 'haiku'])
            expect(store.modelPreferences.list('default').map(row => row.showInAll)).toEqual([false, true, false])
        } finally {
            store.close()
        }
    })

    it('migrates v58 and persists agent order across machines without touching model settings', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'hapi-agent-order-'))
        const path = join(dir, 'hapi.db')
        const before = new Store(path)
        before.modelPreferences.save('default', {
            agent: 'claude', modelId: 'opus', pinned: true, alias: 'Work', reasoningEffort: 'high'
        })
        before.close()
        const db = new Database(path)
        db.exec('DROP TABLE agent_order; PRAGMA user_version = 58')
        db.close()
        let store = new Store(path)
        try {
            const app = appFor(store)
            const auth = await headers('default')
            const put = (agents: string[]) => app.request('/api/model-preferences/agent-order', {
                method: 'PUT', headers: auth, body: JSON.stringify({ agents })
            })
            expect(store.modelPreferences.agentOrder('default')).toEqual([])
            expect((await put(['claude', 'cursor', 'codex'])).status).toBe(200)
            expect(await (await put(['codex', 'claude', 'opencode'])).json()).toEqual({
                agentOrder: ['codex', 'cursor', 'claude', 'opencode']
            })
            for (const invalid of [['claude', 'claude'], ['codex', 'unknown'], []]) {
                expect((await put(invalid)).status).toBe(400)
            }
            const other = await app.request('/api/model-preferences', { headers: await headers('other') })
            expect(await other.json()).toEqual({ preferences: [], agentOrder: [] })
            store.close()
            store = new Store(path)
            const saved = await appFor(store).request('/api/model-preferences', { headers: auth })
            expect(await saved.json()).toMatchObject({
                agentOrder: ['codex', 'cursor', 'claude', 'opencode'],
                preferences: [{ agent: 'claude', modelId: 'opus', alias: 'Work', pinned: true, reasoningEffort: 'high' }]
            })
        } finally {
            store.close()
            rmSync(dir, { recursive: true, force: true })
        }
    })

    it('migrates existing version 43 preferences without losing aliases', () => {
        const dir = mkdtempSync(join(tmpdir(), 'hapi-model-effort-migration-'))
        const path = join(dir, 'hapi.db')
        try {
            const before = new Store(path)
            before.close()
            const db = new Database(path)
            db.exec(`DROP TABLE model_preferences;
                CREATE TABLE model_preferences (namespace TEXT NOT NULL, agent TEXT NOT NULL, model_id TEXT NOT NULL,
                    pinned INTEGER NOT NULL DEFAULT 0, alias TEXT, hidden INTEGER NOT NULL DEFAULT 0, pin_order INTEGER,
                    PRIMARY KEY (namespace, agent, model_id));
                INSERT INTO model_preferences VALUES ('default', 'codex', 'gpt-6.1-sol', 1, 'Work', 0, 1);
                PRAGMA user_version = 43;`)
            db.close()
            const after = new Store(path)
            expect(after.modelPreferences.list('default')).toEqual([
                { agent: 'codex', modelId: 'gpt-6.1-sol', pinned: true, alias: 'Work', hidden: false, reasoningEffort: null, speed: null, showInAll: true }
            ])
            after.close()
        } finally { rmSync(dir, { recursive: true, force: true }) }
    })

    it('migrates a version 42 database without dropping existing data', () => {
        const dir = mkdtempSync(join(tmpdir(), 'hapi-model-preference-migration-'))
        const path = join(dir, 'hapi.db')
        try {
            const before = new Store(path)
            before.close()
            const db = new Database(path)
            db.exec('DROP TABLE model_preferences; PRAGMA user_version = 42;')
            db.close()
            const after = new Store(path)
            expect(after.modelPreferences.list('default')).toEqual([])
            after.close()
        } finally {
            rmSync(dir, { recursive: true, force: true })
        }
    })
})
