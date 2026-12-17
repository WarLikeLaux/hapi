import { useState, type ButtonHTMLAttributes } from 'react'
import type { ProjectPreference } from '@/api/client'
import { usePlatform } from '@/hooks/usePlatform'
import { moveProject, type CreateSessionProject } from './useCreateSessionProjects'

type Row = readonly CreateSessionProject[]
export type ProjectOrderProps = {
    working: Row
    recent: Row
    preferences: readonly ProjectPreference[]
    save?: (projects: ProjectPreference[]) => Promise<void>
    isDisabled: boolean
}

export type ProjectChipOrder = {
    editing: boolean
    pinned: boolean
    disabled: boolean
    selected: boolean
    dragging: boolean
    target: boolean
    pick: () => void
    drag: ButtonHTMLAttributes<HTMLButtonElement>
}

export function useProjectReorder({ working, recent, preferences, save, isDisabled }: ProjectOrderProps) {
    const { isTouch } = usePlatform()
    const [editing, setEditing] = useState(false)
    const [picked, setPicked] = useState<string | null>(null)
    const [dragging, setDragging] = useState<string | null>(null)
    const [target, setTarget] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState(false)
    const groups = [working, recent].flatMap(row => [
        row.filter(project => project.priority),
        row.filter(project => !project.priority),
    ]).filter(group => group.length > 1)
    const groupByKey = new Map(groups.flatMap(group => group.map(project => [project.key, group] as const)))
    const active = dragging ?? picked
    const activeGroup = active ? groupByKey.get(active) : undefined
    const manual = preferences.some(project => project.manualOrder !== undefined)
    const enabled = !!save && !busy && !isDisabled

    function clear() {
        setPicked(null)
        setDragging(null)
        setTarget(null)
    }

    async function persist(next: ProjectPreference[]) {
        if (!save || !enabled) return
        setBusy(true)
        setError(false)
        try {
            await save(next)
        } catch {
            setError(true)
        } finally {
            setBusy(false)
        }
    }

    function moveTo(project: CreateSessionProject) {
        clear()
        if (!activeGroup || project.key === active || !activeGroup.includes(project)) return
        const from = activeGroup.findIndex(item => item.key === active)
        void persist(moveProject(preferences, activeGroup, from, activeGroup.indexOf(project)))
    }

    function chip(project: CreateSessionProject): ProjectChipOrder {
        const group = groupByKey.get(project.key)
        const movable = enabled && !!group
        const compatible = !activeGroup || activeGroup === group
        const canDrop = dragging && activeGroup && compatible && dragging !== project.key
        return {
            editing,
            pinned: editing && project.priority,
            disabled: !movable || !compatible,
            selected: active === project.key,
            dragging: dragging === project.key,
            target: target === project.key,
            pick: () => activeGroup ? moveTo(project) : setPicked(project.key),
            drag: {
                draggable: !isTouch && movable,
                onDragStart(event) {
                    event.dataTransfer.effectAllowed = 'move'
                    event.dataTransfer.setData('application/x-hapi-project', 'move')
                    setPicked(null)
                    setDragging(project.key)
                },
                onDragOver(event) {
                    if (!canDrop) return
                    event.preventDefault()
                    event.dataTransfer.dropEffect = 'move'
                    setTarget(project.key)
                },
                onDragLeave() {
                    if (target === project.key) setTarget(null)
                },
                onDrop(event) {
                    if (!canDrop) return
                    event.preventDefault()
                    moveTo(project)
                },
                onDragEnd: clear,
            },
        }
    }

    return {
        editing, manual, enabled, error, chip, busy,
        show: editing || (!!save && (manual || groups.length > 0)),
        picking: !!activeGroup,
        toggle() {
            clear()
            setError(false)
            setEditing(!editing)
        },
        reset() {
            clear()
            void persist(preferences.map(({ manualOrder, ...project }) => project))
        },
    }
}
