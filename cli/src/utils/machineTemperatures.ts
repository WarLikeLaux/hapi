import { execFile } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { cpus, platform, release } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { MachineHealth } from '@hapi/protocol/types'
import { readWindowsNvmeTemperature } from './windowsNvmeTemperatures'

type SensorKind = 'cpu' | 'ssd' | 'ram'
type Temperatures = Pick<MachineHealth, `${SensorKind}TemperatureC` | `${SensorKind}TemperatureLimitC`>
type TemperatureReading = { input: string; label?: string; celsius: number; limitC?: number }

const cpuDrivers = new Set(['coretemp', 'k10temp', 'zenpower'])
const ramDrivers = new Set(['jc42', 'spd5118'])
const cpuThermalZones = new Set(['x86_pkg_temp', 'cpu-thermal', 'cpu_thermal'])
const inputPattern = /^temp[1-9]\d*_input$/

const execFileAsync = promisify(execFile)
let sensorsMissing = false

function isTemperature(celsius: unknown): celsius is number {
    return typeof celsius === 'number' && celsius >= -100 && celsius <= 200
}

function temperatureLimit(...values: unknown[]): number | undefined {
    return values.find((value): value is number => isTemperature(value) && value > 0)
}

function hottest(readings: TemperatureReading[]): TemperatureReading | undefined {
    let hottestReading: TemperatureReading | undefined
    for (const reading of readings) {
        if (!hottestReading || reading.celsius > hottestReading.celsius) hottestReading = reading
    }
    return hottestReading
}

function addReading(temperatures: Temperatures, kind: SensorKind, reading: TemperatureReading): void {
    const valueKey = `${kind}TemperatureC` as const
    const limitKey = `${kind}TemperatureLimitC` as const
    const previous = temperatures[valueKey]
    if (previous !== undefined && (previous > reading.celsius
        || (previous === reading.celsius && temperatures[limitKey] !== undefined))) return

    temperatures[valueKey] = reading.celsius
    delete temperatures[limitKey]
    if (reading.limitC !== undefined) temperatures[limitKey] = reading.limitC
}

function addTemperature(temperatures: Temperatures, driver: string, readings: TemperatureReading[], cpuModel?: string): void {
    let kind: SensorKind
    let reading: TemperatureReading | undefined
    if (cpuDrivers.has(driver)) {
        kind = 'cpu'
        const packageReadings = readings.filter(({ label }) => /^(?:Package id \d+|Physical id \d+|Tdie)$/i.test(label ?? ''))
        const controlTemperature = readings.find(({ label }) => label === 'Tctl')
        reading = hottest(packageReadings) ?? controlTemperature ?? hottest(readings)
        // k10temp on the Ryzen 5 7430U reports Tctl without an offset and may omit its rated limit.
        // AMD specifies Tjmax at 95 °C for this exact model:
        // https://www.amd.com/en/products/processors/laptop/ryzen/7000-series/amd-ryzen-5-7430u.html
        if (reading && reading.limitC === undefined && driver === 'k10temp'
            && (reading.label === 'Tctl' || reading.label === 'Tdie')
            && /^AMD Ryzen 5 7430U\b/i.test(cpuModel ?? '')) {
            reading = { ...reading, limitC: 95 }
        }
    } else if (driver === 'nvme' || driver === 'drivetemp') {
        kind = 'ssd'
        // NVMe exposes the composite reading as temp1 and component sensors after it.
        reading = readings.find(({ input }) => input === 'temp1_input')
    } else if (ramDrivers.has(driver)) {
        kind = 'ram'
        reading = hottest(readings)
    } else {
        return
    }

    if (reading) addReading(temperatures, kind, reading)
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseSensorsJson(stdout: string, cpuModel?: string): Temperatures {
    let chips: unknown
    try {
        chips = JSON.parse(stdout)
    } catch {
        return {}
    }
    const temperatures: Temperatures = {}
    if (!isRecord(chips)) return temperatures

    for (const [chip, features] of Object.entries(chips)) {
        const driver = chip.split('-')[0]
        if (!isRecord(features) || !(cpuDrivers.has(driver) || ramDrivers.has(driver) || driver === 'nvme')) continue

        const readings: TemperatureReading[] = []
        for (const [label, feature] of Object.entries(features)) {
            if (!isRecord(feature)) continue
            for (const [input, celsius] of Object.entries(feature)) {
                if (!inputPattern.test(input) || !isTemperature(celsius)) continue
                const prefix = input.slice(0, -'_input'.length)
                const limitC = temperatureLimit(feature[`${prefix}_crit`], feature[`${prefix}_rated_max`], feature[`${prefix}_max`])
                readings.push({ input, label, celsius, limitC })
            }
        }
        addTemperature(temperatures, driver, readings, cpuModel)
    }
    return temperatures
}

function list(path: string): Promise<string[]> {
    return readdir(path).catch(() => [])
}

function readText(path: string): Promise<string | undefined> {
    return readFile(path, 'utf8').then((text) => text.trim(), () => undefined)
}

async function readMillidegrees(path: string): Promise<number | undefined> {
    const raw = await readText(path)
    if (!raw || !/^-?\d+$/.test(raw)) return undefined
    const celsius = Number(raw) / 1000
    return isTemperature(celsius) ? celsius : undefined
}

async function readHwmonTemperature(path: string, input: string, readLabel = false): Promise<TemperatureReading | undefined> {
    const celsius = await readMillidegrees(join(path, input))
    if (celsius === undefined) return undefined

    const prefix = input.slice(0, -'_input'.length)
    const [label, critical, ratedMax, max] = await Promise.all([
        readLabel ? readText(join(path, `${prefix}_label`)) : undefined,
        readMillidegrees(join(path, `${prefix}_crit`)),
        readMillidegrees(join(path, `${prefix}_rated_max`)),
        readMillidegrees(join(path, `${prefix}_max`)),
    ])
    return { input, label, celsius, limitC: temperatureLimit(critical, ratedMax, max) }
}

async function isSolidStateDrive(hwmonPath: string): Promise<boolean> {
    // The drivetemp hwmon device is parented by the SCSI device that owns the block disk.
    const blockPath = join(hwmonPath, 'device', 'block')
    const devices = await list(blockPath)
    const rotational = await Promise.all(devices.map((device) => readText(join(blockPath, device, 'queue', 'rotational'))))
    return rotational.includes('0')
}

async function readSataSsdLimit(hwmonPath: string): Promise<number | undefined> {
    // The SCSI ATA Information page exposes the cached ATA IDENTIFY data without opening /dev.
    const page = await readFile(join(hwmonPath, 'device', 'vpd_pg89')).catch(() => undefined)
    const identifyOffset = 60
    const identifyBytes = 512
    if (!page || page.length < identifyOffset + identifyBytes || page[1] !== 0x89 || page[56] !== 0xec) {
        return undefined
    }

    const identify = page.subarray(identifyOffset, identifyOffset + identifyBytes)
    const ataString = (word: number, bytes: number) =>
        Buffer.from(identify.subarray(word * 2, word * 2 + bytes)).swap16().toString('ascii').trim()
    const firmware = ataString(23, 8)
    const model = ataString(27, 40)
    // Verified via smartctl -l scttempsts: this firmware reports a specified
    // operating maximum of 100 °C, but drivetemp does not expose that field.
    return model === 'Firebat FSTC30A-512G' && firmware === 'X1024C0' ? 100 : undefined
}

async function readHwmonChip(path: string): Promise<{ driver: string; readings: TemperatureReading[] } | undefined> {
    const driver = await readText(join(path, 'name'))
    if (!driver) return undefined

    if (driver === 'nvme' || driver === 'drivetemp') {
        if (driver === 'drivetemp' && !await isSolidStateDrive(path)) return undefined
        const reading = await readHwmonTemperature(path, 'temp1_input')
        if (!reading) return undefined
        if (driver === 'drivetemp' && reading.limitC === undefined) {
            reading.limitC = await readSataSsdLimit(path)
        }
        return { driver, readings: [reading] }
    }

    if (!cpuDrivers.has(driver) && !ramDrivers.has(driver)) return undefined
    const inputs = (await list(path)).filter((input) => inputPattern.test(input))
    const readings = await Promise.all(inputs.map((input) => readHwmonTemperature(path, input, cpuDrivers.has(driver))))
    return { driver, readings: readings.filter((reading) => reading !== undefined) }
}

async function readCpuThermalZones(thermalPath: string): Promise<TemperatureReading | undefined> {
    const zones = (await list(thermalPath)).filter((name) => /^thermal_zone\d+$/.test(name))
    const readings = await Promise.all(zones.map(async (zone) => {
        const path = join(thermalPath, zone)
        const type = await readText(join(path, 'type'))
        if (!type || !cpuThermalZones.has(type)) return undefined
        const celsius = await readMillidegrees(join(path, 'temp'))
        if (celsius === undefined) return undefined

        const trips = (await list(path)).filter((name) => /^trip_point_\d+_type$/.test(name))
        const criticalTemperatures = await Promise.all(trips.map(async (trip) => {
            const tripType = await readText(join(path, trip))
            return tripType === 'critical' ? readMillidegrees(join(path, trip.replace('_type', '_temp'))) : undefined
        }))
        const limits = criticalTemperatures.filter((value): value is number => value !== undefined && value > 0)
        const limitC = limits.length > 0 ? Math.min(...limits) : undefined
        return { input: 'temp', celsius, limitC }
    }))
    return hottest(readings.filter((reading) => reading !== undefined))
}

async function readSensorsFallback(cpuModel?: string): Promise<Temperatures> {
    if (sensorsMissing) return {}
    try {
        const { stdout } = await execFileAsync('sensors', ['-j'], {
            timeout: 1000,
            maxBuffer: 256 * 1024,
            env: { ...process.env, LC_ALL: 'C' }
        })
        return parseSensorsJson(stdout, cpuModel)
    } catch (error) {
        if (isRecord(error) && error.code === 'ENOENT') sensorsMissing = true
        return {}
    }
}

export async function readSysfsTemperatures(sysClass = '/sys/class', cpuModel = cpus()[0]?.model): Promise<Temperatures> {
    const hwmon = join(sysClass, 'hwmon')
    const devices = (await list(hwmon)).filter((name) => /^hwmon\d+$/.test(name))
    const chips = await Promise.all(devices.map((device) => readHwmonChip(join(hwmon, device))))
    const temperatures: Temperatures = {}
    for (const chip of chips) {
        if (chip) addTemperature(temperatures, chip.driver, chip.readings, cpuModel)
    }
    if (temperatures.cpuTemperatureC === undefined) {
        const cpu = await readCpuThermalZones(join(sysClass, 'thermal'))
        if (cpu) addReading(temperatures, 'cpu', cpu)
    }
    return temperatures
}

async function readLinuxMachineTemperatures(): Promise<Temperatures> {
    const cpuModel = cpus()[0]?.model
    const temperatures = await readSysfsTemperatures('/sys/class', cpuModel)
    // Both expose kernel readings. Avoid running sensors on every heartbeat when sysfs works.
    return Object.keys(temperatures).length > 0 ? temperatures : readSensorsFallback(cpuModel)
}

function createTemperatureSampler(read: () => Promise<Temperatures>, intervalMs: number, maxAgeMs: number) {
    let lastStartedAt = -Infinity
    let refresh: Promise<void> | undefined
    let latest: { value: Temperatures; at: number } | undefined

    return () => {
        const now = performance.now()
        if (!refresh && now - lastStartedAt >= intervalMs) {
            lastStartedAt = now
            refresh = read().then((value) => {
                latest = { value, at: performance.now() }
            }, () => {
                latest = undefined
            }).finally(() => {
                refresh = undefined
            })
        }

        // Serve only the latest finished sample while an asynchronous refresh is in flight.
        return latest && now - latest.at <= maxAgeMs ? latest.value : undefined
    }
}

const sampleLinux = createTemperatureSampler(readLinuxMachineTemperatures, 15_000, 60_000)
const sampleWindows = createTemperatureSampler(async () => {
    return await readWindowsNvmeTemperature(platform() === 'linux') ?? {}
}, 60_000, 180_000)

export function collectMachineTemperatures(): Temperatures | undefined {
    const os = platform()
    if (os === 'win32') return sampleWindows()
    if (os !== 'linux') return undefined

    const linux = sampleLinux()
    if (linux?.ssdTemperatureC !== undefined || !/microsoft/i.test(release())) return linux
    const windows = sampleWindows()
    return windows?.ssdTemperatureC === undefined ? linux : { ...linux, ...windows }
}
