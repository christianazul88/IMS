[CmdletBinding()]
param([string]$PrivateDir = 'C:\xampp\IMS-private\IMS-Database-Download')
$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$source = Join-Path $PSScriptRoot 'Installer.cs'
$output = Join-Path $PrivateDir 'IMS-Database-Backup-Setup.exe'
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) { throw 'The .NET Framework C# compiler is required.' }
if (-not (Test-Path -LiteralPath $PrivateDir -PathType Container)) { throw 'The protected credential directory is missing.' }
$resources = @{
    'install.ps1' = (Join-Path $PSScriptRoot 'install.ps1')
    'download.ps1' = (Join-Path $PSScriptRoot 'download.ps1')
    'client_ed25519' = (Join-Path $PrivateDir 'client_ed25519')
    'known_hosts' = (Join-Path $PrivateDir 'known_hosts')
    'token.txt' = (Join-Path $PrivateDir 'token.txt')
}
$arguments = @('/nologo', '/target:winexe', '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll', ('/out:' + $output))
foreach ($name in $resources.Keys) {
    if (-not (Test-Path -LiteralPath $resources[$name] -PathType Leaf)) { throw "Missing installer payload: $name" }
    $arguments += '/resource:' + $resources[$name] + ',' + $name
}
& $compiler @arguments $source
if ($LASTEXITCODE -ne 0) { throw 'Installer compilation failed.' }
Write-Output "Created protected installer: $output"
