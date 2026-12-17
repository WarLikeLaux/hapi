import type { Database } from 'bun:sqlite'
import type { ProjectIdentity, ProjectPreference } from '@hapi/protocol/apiTypes'

export function projectIdentityFromMetadata(metadata: unknown): ProjectIdentity | null {
    if (!metadata || typeof metadata !== 'object') return null
    const { machineId, path } = metadata as { machineId?: unknown; path?: unknown }
    if (typeof machineId !== 'string' || !machineId || typeof path !== 'string' || !path.trim()) return null
    return { machineId, path: path.trim() }
}

export function sameProject(a: ProjectIdentity, b: ProjectIdentity): boolean {
    return a.machineId === b.machineId && a.path === b.path
}

export function createProjectPreferenceTable(db: Database): void {
    db.exec(`CREATE TABLE IF NOT EXISTS project_preferences (
        namespace TEXT NOT NULL PRIMARY KEY,
        projects TEXT NOT NULL
    )`)
}

export class ProjectPreferenceStore {
    constructor(private readonly db: Database) {}
    list(namespace: string): ProjectPreference[] {
        const row = this.db.query('SELECT projects FROM project_preferences WHERE namespace = ?').get(namespace) as { projects: string } | null
        return row ? JSON.parse(row.projects) as ProjectPreference[] : []
    }
    save(namespace: string, projects: ProjectPreference[]): void {
        this.db.query(`INSERT INTO project_preferences (namespace, projects) VALUES (?, ?)
            ON CONFLICT(namespace) DO UPDATE SET projects = excluded.projects`).run(namespace, JSON.stringify(projects))
    }
}
