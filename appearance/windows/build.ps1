param(
    [string]$Payload = (Join-Path $PSScriptRoot '../payload'),
    [string]$Output = (Join-Path $PSScriptRoot 'build/guardCC-DeepBlue-Update-Windows-x64.exe')
)
$ErrorActionPreference = 'Stop'
$Payload = (Resolve-Path -LiteralPath $Payload).ProviderPath
$Output = [IO.Path]::GetFullPath($Output)
New-Item -ItemType Directory -Force -Path ([IO.Path]::GetDirectoryName($Output)) | Out-Null
$bundle = Join-Path ([IO.Path]::GetDirectoryName($Output)) ('payload-' + [Guid]::NewGuid().ToString('N') + '.zip')
Add-Type -AssemblyName System.IO.Compression.FileSystem
try {
    [IO.Compression.ZipFile]::CreateFromDirectory($Payload, $bundle)
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    & $compiler /nologo /optimize+ /target:winexe /platform:x64 /codepage:65001 /warnaserror+ /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.IO.Compression.dll "/win32manifest:$(Join-Path $PSScriptRoot 'app.manifest')" "/resource:$bundle,payload.zip" "/out:$Output" (Join-Path $PSScriptRoot 'ThemeUpdate.cs')
    if ($LASTEXITCODE -ne 0) { throw "Windows updater build failed ($LASTEXITCODE)." }
    Get-FileHash -LiteralPath $Output
} finally {
    if (Test-Path -LiteralPath $bundle) { Remove-Item -LiteralPath $bundle }
}
