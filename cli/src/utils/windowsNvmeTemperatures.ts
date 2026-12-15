import { execFile } from 'node:child_process'
import { access } from 'node:fs/promises'
import { promisify } from 'node:util'
import type { MachineHealth } from '@hapi/protocol/types'

const execFileAsync = promisify(execFile)
const mountedPowerShell = '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe'
type SsdTemperature = Pick<MachineHealth, 'ssdTemperatureC' | 'ssdTemperatureLimitC'>

// The storage property query works with a metadata-only device handle, including
// on Windows accounts that cannot use Get-StorageReliabilityCounter.
const temperatureScript = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type @'
using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

public static class HapiNvmeTemperature {
    private const int StorageDeviceTemperatureProperty = 52;
    private const uint IoctlStorageQueryProperty = 0x002D1400;
    private const int TemperatureDescriptorHeaderSize = 24;
    private const int TemperatureInfoSize = 16;

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern SafeFileHandle CreateFile(
        string path, uint access, uint share, IntPtr security, uint mode, uint flags, IntPtr template);

    [DllImport("kernel32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool DeviceIoControl(
        SafeFileHandle handle, uint code, byte[] input, uint inputSize, [Out] byte[] output,
        uint outputSize, out uint result, IntPtr overlapped);

    public static short? ReadComposite(int diskNumber, out short limit) {
        const uint ShareReadWrite = 3;
        const uint OpenExisting = 3;
        limit = short.MinValue;
        using (var handle = CreateFile(@"\\.\PhysicalDrive" + diskNumber, 0, ShareReadWrite,
                                      IntPtr.Zero, OpenExisting, 0, IntPtr.Zero)) {
            if (handle.IsInvalid) return null;

            var query = new byte[12]; // STORAGE_PROPERTY_QUERY, PropertyStandardQuery
            Array.Copy(BitConverter.GetBytes(StorageDeviceTemperatureProperty), query, 4);
            var results = new byte[4096];
            uint size;
            if (!DeviceIoControl(handle, IoctlStorageQueryProperty, query, (uint)query.Length, results,
                                 (uint)results.Length, out size, IntPtr.Zero)) return null;
            if (size < TemperatureDescriptorHeaderSize) return null;

            limit = BitConverter.ToInt16(results, 8); // CriticalTemperature
            if (limit <= 0) limit = BitConverter.ToInt16(results, 10); // WarningTemperature
            var count = BitConverter.ToUInt16(results, 12);
            int position = TemperatureDescriptorHeaderSize;
            for (int i = 0; i < count && position + TemperatureInfoSize <= size; i++, position += TemperatureInfoSize) {
                if (BitConverter.ToUInt16(results, position) != 0) continue;
                var celsius = BitConverter.ToInt16(results, position + 2);
                return celsius == short.MinValue ? (short?)null : celsius;
            }
            return null;
        }
    }
}
'@
$readings = @(Get-Disk | Where-Object BusType -eq 'NVMe' | ForEach-Object {
    $limit = [Int16]0
    $celsius = [HapiNvmeTemperature]::ReadComposite($_.Number, [ref]$limit)
    if ($null -ne $celsius) {
        [PSCustomObject]@{ celsius = $celsius; limit = $limit }
    }
})
ConvertTo-Json -InputObject $readings -Compress
`

export function parseWindowsNvmeTemperatures(stdout: string): SsdTemperature | undefined {
    let readings: unknown
    try {
        readings = JSON.parse(stdout)
    } catch {
        return undefined
    }
    if (!Array.isArray(readings)) return undefined
    let hottest: SsdTemperature | undefined
    for (const reading of readings) {
        if (!reading || typeof reading !== 'object') continue
        const { celsius, limit } = reading as Record<string, unknown>
        if (typeof celsius !== 'number' || !Number.isInteger(celsius) || celsius < -100 || celsius > 200) continue
        const validLimit = typeof limit === 'number' && Number.isInteger(limit) && limit > 0 && limit <= 200
        const previous = hottest?.ssdTemperatureC
        if (previous !== undefined && (previous > celsius
            || (previous === celsius && hottest?.ssdTemperatureLimitC !== undefined))) continue
        hottest = { ssdTemperatureC: celsius, ...(validLimit ? { ssdTemperatureLimitC: limit } : {}) }
    }
    return hottest
}

export async function readWindowsNvmeTemperature(fromWsl: boolean): Promise<SsdTemperature | undefined> {
    const executable = fromWsl
        ? await access(mountedPowerShell).then(() => mountedPowerShell, () => 'powershell.exe')
        : 'powershell.exe'
    try {
        const pending = execFileAsync(executable, [
            '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand',
            Buffer.from(temperatureScript, 'utf16le').toString('base64')
        ], { timeout: 10_000, maxBuffer: 64 * 1024, windowsHide: true })
        pending.child.stdin?.end()
        const { stdout } = await pending
        return parseWindowsNvmeTemperatures(stdout)
    } catch {
        return undefined
    }
}
