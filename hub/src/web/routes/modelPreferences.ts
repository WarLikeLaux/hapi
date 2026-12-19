import { CodexServiceTierSchema } from '@hapi/protocol/schemas'
import { AGENT_FLAVORS, CREATABLE_AGENT_FLAVORS } from '@hapi/protocol'
import { Hono } from 'hono'
import { z } from 'zod'
import type { Store } from '../../store'
import type { WebAppEnv } from '../middleware/auth'

const agentSchema = z.enum(AGENT_FLAVORS).refine(agent => CREATABLE_AGENT_FLAVORS.includes(agent))
const agentOrderSchema = z.object({
    agents: z.array(agentSchema).min(2).max(CREATABLE_AGENT_FLAVORS.length)
        .refine(agents => new Set(agents).size === agents.length)
})

const preferenceSchema = z.object({
    agent: agentSchema,
    modelId: z.string().trim().min(1).max(256),
    pinned: z.boolean(),
    alias: z.string().trim().max(80).nullable(),
    hidden: z.boolean().optional().default(false),
    reasoningEffort: z.string().trim().min(1).max(64).nullable().optional().default(null),
    speed: CodexServiceTierSchema.nullable().optional().default(null),
    showInAll: z.boolean().optional().default(false)
}).refine(value => value.agent === 'codex' || value.speed !== 'ultrafast', { path: ['speed'], message: 'Ultrafast is only supported for Codex' })

export function createModelPreferenceRoutes(store: Store): Hono<WebAppEnv> {
    const app = new Hono<WebAppEnv>()

    app.get('/model-preferences', c => {
        c.header('Cache-Control', 'no-store')
        const namespace = c.get('namespace')
        return c.json({
            preferences: store.modelPreferences.list(namespace),
            agentOrder: store.modelPreferences.agentOrder(namespace)
        })
    })

    app.put('/model-preferences/agent-order', async c => {
        const parsed = agentOrderSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid agent order' }, 400)
        const agentOrder = store.modelPreferences.reorderAgents(c.get('namespace'), parsed.data.agents)
        return c.json({ agentOrder })
    })

    app.put('/model-preferences', async c => {
        const parsed = preferenceSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid model preference' }, 400)
        const preference = store.modelPreferences.save(c.get('namespace'), {
            ...parsed.data,
            alias: parsed.data.alias || null
        })
        c.header('Cache-Control', 'no-store')
        return c.json({ preference })
    })

    app.put('/model-preferences/order', async c => {
        const schema = z.object({
            agent: preferenceSchema.shape.agent,
            modelIds: z.array(z.string().trim().min(1).max(256)).max(500)
                .refine(ids => new Set(ids).size === ids.length)
        })
        const parsed = schema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'Invalid model order' }, 400)
        store.modelPreferences.reorder(c.get('namespace'), parsed.data.agent, parsed.data.modelIds)
        return c.json({ preferences: store.modelPreferences.list(c.get('namespace')) })
    })

    return app
}
