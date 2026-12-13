import { expect, it, mock } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { SignJWT } from 'jose'
import { Store } from '../../store'
import { createAuthMiddleware, type WebAppEnv } from '../middleware/auth'
import { createMachineOrderRoutes } from './machineOrder'

it('migrates existing machines and persists their order scoped to the authenticated namespace', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hapi-machine-order-'))
    const path = join(dir, 'hub.db')
    const secret = new TextEncoder().encode('machine-order-test')
    const publishChanged = mock((_namespace: string) => {})
    let store = new Store(path)

    function appForStore() {
        const app = new Hono<WebAppEnv>()
        app.use('/api/*', createAuthMiddleware(secret))
        app.route('/api', createMachineOrderRoutes(store.machines, publishChanged))
        return app
    }

    async function headers(namespace: string) {
        const token = await new SignJWT({ uid: 1, ns: namespace })
            .setProtectedHeader({ alg: 'HS256' }).sign(secret)
        return { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
    }

    try {
        for (const id of ['main', 'offline', 'remote']) {
            store.machines.getOrCreateMachine(id, { host: id }, null, 'home')
        }
        store.machines.getOrCreateMachine('other', { host: 'other' }, null, 'other')
        store.close()
        const legacyDb = new Database(path)
        legacyDb.exec('DROP TABLE machine_order; PRAGMA user_version = 53;')
        legacyDb.close()

        store = new Store(path)
        let app = appForStore()
        const home = await headers('home')
        const other = await headers('other')
        const url = '/api/machine-order'
        const getOrder = async (headers: typeof home) => (await app.request(url, { headers })).json()
        const saveOrder = (machineIds: string[], headers = home) => (
            app.request(url, { method: 'PUT', headers, body: JSON.stringify({ machineIds }) })
        )

        expect((await app.request(url)).status).toBe(401)
        expect(await getOrder(home)).toEqual({ machineIds: [] })
        expect((await saveOrder(['main', 'offline', 'remote'])).status).toBe(204)
        expect((await saveOrder(['remote', 'main'])).status).toBe(204)
        expect((await saveOrder(['remote', 'remote'])).status).toBe(400)
        expect((await saveOrder(['remote', 'other'])).status).toBe(404)
        expect((await saveOrder(['other', 'main'], other)).status).toBe(404)
        expect(await getOrder(other)).toEqual({ machineIds: [] })
        expect(publishChanged.mock.calls).toEqual([['home'], ['home']])

        store.close()
        store = new Store(path)
        app = appForStore()
        expect(await getOrder(home)).toEqual({ machineIds: ['remote', 'offline', 'main'] })
    } finally {
        store.close()
        rmSync(dir, { recursive: true, force: true })
    }
})
