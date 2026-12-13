import type { Database } from 'bun:sqlite'

import type { StoredMachine, VersionedUpdateResult } from './types'
import {
    getMachine,
    getMachineByNamespace,
    getMachines,
    getMachinesByNamespace,
    getOrCreateMachine,
    updateMachineRunnerState,
    updateMachineMetadata
} from './machines'

export function createMachineOrderTable(db: Database): void {
    db.exec(`CREATE TABLE IF NOT EXISTS machine_order (
        namespace TEXT NOT NULL PRIMARY KEY,
        machine_ids TEXT NOT NULL
    )`)
}

export class MachineStore {
    private readonly db: Database

    constructor(db: Database) {
        this.db = db
    }

    getOrCreateMachine(id: string, metadata: unknown, runnerState: unknown, namespace: string): StoredMachine {
        return getOrCreateMachine(this.db, id, metadata, runnerState, namespace)
    }

    updateMachineMetadata(
        id: string,
        metadata: unknown,
        expectedVersion: number,
        namespace: string
    ): VersionedUpdateResult<unknown | null> {
        return updateMachineMetadata(this.db, id, metadata, expectedVersion, namespace)
    }

    updateMachineRunnerState(
        id: string,
        runnerState: unknown,
        expectedVersion: number,
        namespace: string
    ): VersionedUpdateResult<unknown | null> {
        return updateMachineRunnerState(this.db, id, runnerState, expectedVersion, namespace)
    }

    getMachine(id: string): StoredMachine | null {
        return getMachine(this.db, id)
    }

    getMachineByNamespace(id: string, namespace: string): StoredMachine | null {
        return getMachineByNamespace(this.db, id, namespace)
    }

    getMachines(): StoredMachine[] {
        return getMachines(this.db)
    }

    getMachinesByNamespace(namespace: string): StoredMachine[] {
        return getMachinesByNamespace(this.db, namespace)
    }

    getOrder(namespace: string): string[] {
        const row = this.db.query<{ machine_ids: string }, [string]>(
            'SELECT machine_ids FROM machine_order WHERE namespace = ?'
        ).get(namespace)
        return row ? JSON.parse(row.machine_ids) as string[] : []
    }

    reorder(namespace: string, machineIds: string[]): boolean {
        return this.db.transaction(() => {
            const registeredIds = this.db.query<{ id: string }, [string]>(
                'SELECT id FROM machines WHERE namespace = ? ORDER BY updated_at DESC, id'
            ).all(namespace).map(machine => machine.id)
            const registered = new Set(registeredIds)
            if (machineIds.some(id => !registered.has(id))) return false

            const order = new Set([...this.getOrder(namespace).filter(id => registered.has(id)), ...registeredIds])
            const moving = new Set(machineIds)
            // Replace only the slots of the machines shown by the client.
            // An offline machine keeps its place when the others move.
            let nextIndex = 0
            const next = Array.from(order, id => moving.has(id) ? machineIds[nextIndex++] : id)
            this.db.query(`INSERT INTO machine_order (namespace, machine_ids) VALUES (?, ?)
                ON CONFLICT(namespace) DO UPDATE SET machine_ids = excluded.machine_ids`).run(namespace, JSON.stringify(next))
            return true
        }).immediate()
    }
}
