import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseSensorsJson, readSysfsTemperatures } from './machineTemperatures'

describe('parseSensorsJson', () => {
    it('reads the real R3 CPU reading and ignores the GPU beside it', () => {
        const report = `{
            "k10temp-pci-00c3": {
                "Adapter": "PCI adapter",
                "Tctl": { "temp1_input": 50.750000 }
            },
            "amdgpu-pci-0300": {
                "Adapter": "PCI adapter",
                "edge": { "temp1_input": 48.000000 }
            }
        }`
        expect(parseSensorsJson(report)).toEqual({ cpuTemperatureC: 50.75 })
        expect(parseSensorsJson(report, 'AMD Ryzen 5 7430U with Radeon Graphics')).toEqual({
            cpuTemperatureC: 50.75, cpuTemperatureLimitC: 95
        })
    })

    it('prefers package/die and composite readings and reports the hottest DIMM', () => {
        expect(parseSensorsJson(`{
            "coretemp-isa-0000": {
                "Package id 0": { "temp1_input": 59, "temp1_max": 100 },
                "Core 0": { "temp2_input": 62 }
            },
            "k10temp-pci-00c3": {
                "Tctl": { "temp1_input": 77 },
                "Tdie": { "temp2_input": 64, "temp2_crit": 95, "temp2_max": 85 }
            },
            "nvme-pci-0100": {
                "Composite": { "temp1_input": 41.5, "temp1_max": 85 },
                "Sensor 2": { "temp3_input": 70 }
            },
            "jc42-i2c-0-18": { "temp1": { "temp1_input": 35.25, "temp1_crit": 95 } },
            "spd5118-i2c-0-50": { "temp1": { "temp1_input": 39.5, "temp1_highest": 50 } },
            "drivetemp-scsi-0-0": { "temp1": { "temp1_input": 85 } }
        }`)).toEqual({
            cpuTemperatureC: 64, cpuTemperatureLimitC: 95,
            ssdTemperatureC: 41.5, ssdTemperatureLimitC: 85,
            ramTemperatureC: 39.5,
        })
    })

    it.each([
        ['a missing binary or unusable output', ''],
        ['the LENOVO WSL battery without a temperature', '{"BAT1-acpi-0":{"Adapter":"ACPI interface","in0":{"in0_input":5.000}}}'],
        ['invalid readings', '{"k10temp-pci-00c3":{"Tctl":{"temp1_input":"49"}},"nvme-pci-0100":{"Composite":{"temp1_input":-273.15}}}'],
        ['an unclassified motherboard temperature', '{"acpitz-acpi-0":{"temp1":{"temp1_input":49}}}'],
    ])('omits temperatures for %s', (_description, stdout) => {
        expect(parseSensorsJson(stdout)).toEqual({})
    })
})

async function withFakeSysfs(
    files: Record<string, string | Buffer>,
    check: (root: string) => Promise<void>,
    links: Record<string, string> = {}
): Promise<void> {
    const root = await mkdtemp(join(tmpdir(), 'hapi-temperature-'))
    try {
        for (const [file, contents] of Object.entries(files)) {
            const path = join(root, file)
            await mkdir(dirname(path), { recursive: true })
            await writeFile(path, contents)
        }
        for (const [link, target] of Object.entries(links)) {
            await symlink(join(root, target), join(root, link))
        }
        await check(root)
    } finally {
        await rm(root, { recursive: true, force: true })
    }
}

describe('readSysfsTemperatures', () => {
    it.each([
        ['Firebat FSTC30A-512G', 'X1024C0', undefined, 100],
        ['Firebat FSTC30A-512G', 'X1024C0', '75000', 75],
        ['Firebat FSTC30A-512G', 'X1024C1', undefined, undefined],
        ['Firebat FSTC30A-256G', 'X1024C0', undefined, undefined],
    ])('pairs the SATA limit with ATA model %s and firmware %s', async (model, firmware, critical, expectedLimit) => {
        const page = Buffer.alloc(572)
        page[1] = 0x89
        page[56] = 0xec
        Buffer.from(firmware.padEnd(8)).swap16().copy(page, 60 + 23 * 2)
        Buffer.from(model.padEnd(40)).swap16().copy(page, 60 + 27 * 2)

        await withFakeSysfs({
            'hwmon/hwmon0/name': 'drivetemp',
            'hwmon/hwmon0/temp1_input': '40000',
            ...(critical ? { 'hwmon/hwmon0/temp1_crit': critical } : {}),
            'disk/block/sda/queue/rotational': '0',
            'disk/vpd_pg89': page,
        }, async (root) => {
            expect(await readSysfsTemperatures(root)).toEqual({
                ssdTemperatureC: 40,
                ...(expectedLimit === undefined ? {} : { ssdTemperatureLimitC: expectedLimit }),
            })
        }, { 'hwmon/hwmon0/device': 'disk' })
    })

    it('reads millidegrees, prefers the CPU package, and only polls drivetemp for SSDs', async () => {
        await withFakeSysfs({
            'hwmon/hwmon0/name': 'coretemp\n',
            'hwmon/hwmon0/temp1_label': 'Package id 0\n',
            'hwmon/hwmon0/temp1_input': '51500\n',
            'hwmon/hwmon0/temp1_crit': '90000\n',
            'hwmon/hwmon0/temp2_input': '56300\n',
            'hwmon/hwmon1/name': 'drivetemp\n',
            'hwmon/hwmon1/temp1_input': '34750\n',
            'hwmon/hwmon1/temp1_highest': '46000\n',
            'dev/first/block/sda/queue/rotational': '0\n',
            'hwmon/hwmon2/name': 'drivetemp\n',
            'hwmon/hwmon2/temp1_input': '70000\n',
            'dev/second/block/sdb/queue/rotational': '1\n',
            'hwmon/hwmon3/name': 'nvme\n',
            'hwmon/hwmon3/temp1_input': '33350\n',
            'hwmon/hwmon3/temp1_crit': '80000\n',
            'hwmon/hwmon3/temp2_input': '64000\n',
            'hwmon/hwmon4/name': 'spd5118\n',
            'hwmon/hwmon4/temp1_input': '30000\n',
        }, async (root) => {
            expect(await readSysfsTemperatures(root)).toEqual({
                cpuTemperatureC: 51.5,
                cpuTemperatureLimitC: 90,
                ssdTemperatureC: 34.75,
                ramTemperatureC: 30,
            })
        }, {
            'hwmon/hwmon1/device': 'dev/first',
            'hwmon/hwmon2/device': 'dev/second',
        })
    })

    it('falls back to an identified CPU thermal zone and ignores other zones and invalid files', async () => {
        await withFakeSysfs({
            'thermal/thermal_zone0/type': 'acpitz',
            'thermal/thermal_zone0/temp': '95000',
            'thermal/thermal_zone1/type': 'x86_pkg_temp',
            'thermal/thermal_zone1/temp': '45250',
            'thermal/thermal_zone1/trip_point_0_type': 'passive',
            'thermal/thermal_zone1/trip_point_0_temp': '75000',
            'thermal/thermal_zone1/trip_point_1_type': 'critical',
            'thermal/thermal_zone1/trip_point_1_temp': '95000',
            'hwmon/hwmon0/name': 'nvme',
            'hwmon/hwmon0/temp1_input': '-273150',
            'hwmon/hwmon1/name': 'jc42',
            'hwmon/hwmon1/temp1_input': '',
        }, async (root) => {
            expect(await readSysfsTemperatures(root)).toEqual({ cpuTemperatureC: 45.25, cpuTemperatureLimitC: 95 })
        })
    })

    it('reports no readings on a machine without sensors', async () => {
        await withFakeSysfs({}, async (root) => {
            expect(await readSysfsTemperatures(root)).toEqual({})
        })
    })
})
