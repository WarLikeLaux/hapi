export function sortMachinesByOrder<T>(
    machines: T[],
    machineOrder: readonly string[],
    getMachineId: (machine: T) => string
): T[] {
    if (!machineOrder.length) return machines

    const ranks = new Map(machineOrder.map((id, rank) => [id, rank]))
    return [...machines].sort((a, b) => (
        (ranks.get(getMachineId(a)) ?? ranks.size) - (ranks.get(getMachineId(b)) ?? ranks.size)
    ))
}
