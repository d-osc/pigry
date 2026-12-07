param(
    [string]$Installer,
    [string]$GeneratedScript = (Join-Path $PSScriptRoot '../src-tauri/target/release/nsis/x64/installer.nsi')
)
$ErrorActionPreference = 'Stop'
$config = Get-Content (Join-Path $PSScriptRoot '../src-tauri/tauri.conf.json') -Raw | ConvertFrom-Json
if (!$Installer) {
    $Installer = Join-Path $PSScriptRoot "../src-tauri/target/release/bundle/nsis/pigry_$($config.version)_x64-setup.exe"
}
if ($config.bundle.windows.nsis.installMode -ne 'currentUser') { throw 'Expected explicit currentUser installation mode' }
$script = Get-Content -LiteralPath $GeneratedScript -Raw
if ($script -notmatch '!define INSTALLMODE "currentUser"') { throw 'Generated installer uses a different installation scope' }
if ($script -notmatch 'StrCpy \$INSTDIR "\$LOCALAPPDATA\\\$\{PRODUCTNAME\}"') { throw 'Expected a per-user default installation directory' }

# Inspect the actual PE manifest without executing the installer or loading its code.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class PigryInstallerResources {
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr LoadLibraryEx(string file, IntPtr reserved, uint flags);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr FindResource(IntPtr module, IntPtr name, IntPtr type);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr LoadResource(IntPtr module, IntPtr resource);
    [DllImport("kernel32.dll")]
    static extern IntPtr LockResource(IntPtr resource);
    [DllImport("kernel32.dll")]
    static extern uint SizeofResource(IntPtr module, IntPtr resource);
    [DllImport("kernel32.dll")]
    static extern bool FreeLibrary(IntPtr module);
    public static byte[] ReadManifest(string file) {
        IntPtr module = LoadLibraryEx(file, IntPtr.Zero, 0x22);
        if (module == IntPtr.Zero) throw new Exception("Cannot open installer resources");
        try {
            IntPtr resource = FindResource(module, new IntPtr(1), new IntPtr(24));
            if (resource == IntPtr.Zero) throw new Exception("Installer manifest missing");
            byte[] bytes = new byte[SizeofResource(module, resource)];
            Marshal.Copy(LockResource(LoadResource(module, resource)), bytes, 0, bytes.Length);
            return bytes;
        } finally { FreeLibrary(module); }
    }
}
'@
$path = (Resolve-Path -LiteralPath $Installer).Path
[xml]$manifest = [Text.Encoding]::UTF8.GetString([PigryInstallerResources]::ReadManifest($path)).TrimStart([char]0xFEFF)
$execution = $manifest.SelectSingleNode('//*[local-name()="requestedExecutionLevel"]')
if ($execution.level -ne 'asInvoker') { throw "Installer requests elevation: $($execution.level)" }
'PASS: User Setup has currentUser scope, LOCALAPPDATA destination and an asInvoker PE manifest'
