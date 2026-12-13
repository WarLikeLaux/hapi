import { Hono } from 'hono'
import { z } from 'zod'
import type { MachineStore } from '../../store'
import type { WebAppEnv } from '../middleware/auth'

const machineOrderSchema = z.object({
    machineIds: z.array(z.string().min(1)).min(2)
        .refine(ids => new Set(ids).size === ids.length)
})

export function createMachineOrderRoutes(
    machines: MachineStore,
    publishChanged: (namespace: string) => void
): Hono<WebAppEnv> {
    const app = new Hono<WebAppEnv>()

    app.get('/machine-order', c => {
        c.header('Cache-Control', 'no-store')
        return c.json({ machineIds: machines.getOrder(c.get('namespace')) })
    })

    app.put('/machine-order', async c => {
        const parsed = machineOrderSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid machine order' }, 400)
        const namespace = c.get('namespace')
        if (!machines.reorder(namespace, parsed.data.machineIds)) {
            return c.json({ error: 'Machine not found' }, 404)
        }
        publishChanged(namespace)
        return c.body(null, 204)
    })

    return app
}
