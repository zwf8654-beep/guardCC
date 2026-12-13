param([string]$PortableZip, [string]$Updater)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$fixture = Join-Path $PSScriptRoot ('test/' + [guid]::NewGuid().ToString('N') + '/guardCC 测试')
New-Item -ItemType Directory -Path $fixture -Force | Out-Null
$zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $PortableZip).ProviderPath)
try {
    foreach ($entry in $zip.Entries) {
        if ($entry.FullName -notmatch '^guardCC-win32-x64/(guardCC\.exe|backend/(out/.+|runtime/node\.exe|package\.json))$' -or !$entry.Name) { continue }
        $target = [IO.Path]::GetFullPath((Join-Path $fixture $Matches[1]))
        if (!$target.StartsWith($fixture + '\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Fixture path traversal' }
        New-Item -ItemType Directory -Force -Path ([IO.Path]::GetDirectoryName($target)) | Out-Null
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$target)
    }
} finally { $zip.Dispose() }
$site = Join-Path $fixture 'backend/out'
function Fingerprints {
    (Get-ChildItem -LiteralPath $site -File -Recurse | Sort-Object FullName | ForEach-Object { $_.FullName + ':' + (Get-FileHash -LiteralPath $_.FullName).Hash }) -join "`n"
}
$before = Fingerprints
$assembly = [Reflection.Assembly]::LoadFrom((Resolve-Path -LiteralPath $Updater).ProviderPath)
$type = $assembly.GetType('ThemeUpdate', $true)
$fn = $type.GetMethod('Run')
$fn.Invoke($null,@($fixture.PSObject.BaseObject,$false))
$after = Fingerprints
if ($after -ceq $before -or !(Test-Path -LiteralPath (Join-Path $site 'earth-night.webp'))) { throw 'No theme change' }
$fn.Invoke($null,@($fixture.PSObject.BaseObject,$false))
if ((Fingerprints) -cne $after) { throw 'Repeat application changed the UI files' }
$fn.Invoke($null,@($fixture.PSObject.BaseObject,$true))
if ((Fingerprints) -cne $before) { throw 'Restore did not exactly reproduce the original UI' }
Write-Output ('PASS checked original v0.3.6 portable package, two applications and exact restoration: ' + $fixture)
