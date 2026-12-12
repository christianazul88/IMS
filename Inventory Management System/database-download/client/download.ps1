[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$ConfigPath
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$config = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
$installation = Split-Path -Parent $ConfigPath
$logPath = Join-Path $installation 'download.log'
$partial = $null
$ssh = $null
$stdoutLog = $null
$stderrLog = $null
$response = $null

function Write-BackupLog([string]$message) {
    Add-Content -LiteralPath $logPath -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz') + ' ' + $message) -Encoding UTF8
}

try {
    if ($config.host -ne '146.190.108.255' -or $config.user -ne 'root' -or
        $config.path -ne '/ims-database-download/download.php' -or
        $config.token -notmatch '^[a-f0-9]{64}$' -or -not [IO.Path]::IsPathRooted([string]$config.destination)) {
        throw 'The installed backup configuration is invalid.'
    }
    $key = Join-Path $installation 'client_ed25519'
    $knownHosts = Join-Path $installation 'known_hosts'
    $sshExe = Join-Path $env:SystemRoot 'System32\OpenSSH\ssh.exe'
    foreach ($required in @($key, $knownHosts, $sshExe)) {
        if (-not (Test-Path -LiteralPath $required -PathType Leaf)) { throw 'A required SSH file is missing.' }
    }
    if (-not (Test-Path -LiteralPath $config.destination -PathType Container)) {
        New-Item -ItemType Directory -Path $config.destination -Force | Out-Null
    }
    $listener = New-Object System.Net.Sockets.TcpListener ([Net.IPAddress]::Loopback), 0
    $listener.Start()
    $port = ([Net.IPEndPoint]$listener.LocalEndpoint).Port
    $listener.Stop()
    $id = [Guid]::NewGuid().ToString('N')
    $stdoutLog = Join-Path $installation ('.ssh-' + $id + '.out')
    $stderrLog = Join-Path $installation ('.ssh-' + $id + '.err')
    $sshArgs = @('-N', '-T', '-i', ('"' + $key + '"'), '-o', 'BatchMode=yes',
        '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=yes',
        '-o', ('"UserKnownHostsFile=' + $knownHosts + '"'), '-o', 'GlobalKnownHostsFile=NUL',
        '-o', 'ExitOnForwardFailure=yes', '-o', 'ConnectTimeout=20',
        '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3',
        '-L', ('127.0.0.1:' + $port + ':127.0.0.1:80'), ($config.user + '@' + $config.host))
    $ssh = Start-Process -FilePath $sshExe -ArgumentList $sshArgs -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput $stdoutLog -RedirectStandardError $stderrLog
    $ready = $false
    $deadline = [DateTime]::UtcNow.AddSeconds(30)
    while ([DateTime]::UtcNow -lt $deadline) {
        $ssh.Refresh()
        if ($ssh.HasExited) { throw 'SSH tunnel could not be established; check the private download log.' }
        # Send the token only to a listener owned by the SSH process we started.
        $socket = Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
            Where-Object { $_.OwningProcess -eq $ssh.Id } | Select-Object -First 1
        if ($socket) { $ready = $true; break }
        Start-Sleep -Milliseconds 500
    }
    if (-not $ready) { throw 'The SSH tunnel did not become ready.' }

    $uri = 'http://127.0.0.1:' + $port + $config.path
    $request = [Net.HttpWebRequest]::Create($uri)
    $request.Method = 'POST'
    # Apache configurations do not always expose Authorization to PHP.
    # The SSH tunnel encrypts this form body between the PC and the VPS.
    $body = [Text.Encoding]::ASCII.GetBytes('token=' + $config.token)
    $request.ContentType = 'application/x-www-form-urlencoded'
    $request.ContentLength = $body.Length
    $request.AllowAutoRedirect = $false
    $request.Proxy = $null
    $request.Timeout = 3600000
    $request.ReadWriteTimeout = 3600000
    $requestStream = $request.GetRequestStream()
    try { $requestStream.Write($body, 0, $body.Length) } finally { $requestStream.Dispose() }
    $response = [Net.HttpWebResponse]$request.GetResponse()
    if ([int]$response.StatusCode -ne 200 -or $response.ContentType -notlike 'application/gzip*' -or
        $response.ContentLength -le 0 -or $response.Headers['X-IMS-SHA256'] -notmatch '^[a-f0-9]{64}$') {
        throw 'The server did not return a valid backup response.'
    }
    $expectedHash = $response.Headers['X-IMS-SHA256']
    $expectedLength = $response.ContentLength
    $partial = Join-Path $config.destination ('.ims-' + $id + '.partial')
    $file = New-Object IO.FileStream($partial, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    $stream = $response.GetResponseStream()
    try { $stream.CopyTo($file) } finally { $stream.Dispose(); $file.Dispose() }
    $response.Dispose(); $response = $null
    if ((Get-Item -LiteralPath $partial).Length -ne $expectedLength -or
        (Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expectedHash) {
        throw 'The downloaded backup failed its size or SHA-256 check.'
    }
    $file = [IO.File]::OpenRead($partial)
    try {
        $gzip = New-Object IO.Compression.GZipStream($file, [IO.Compression.CompressionMode]::Decompress)
        try { $gzip.CopyTo([IO.Stream]::Null) } finally { $gzip.Dispose() }
    } finally { $file.Dispose() }
    $name = 'IMS_VPS_database_' + (Get-Date -Format 'yyyyMMdd_HHmmss') + '_' + $id.Substring(0, 8) + '.sql.gz'
    $destination = Join-Path $config.destination $name
    [IO.File]::Move($partial, $destination)
    $partial = $null
    Write-BackupLog ('OK ' + $destination + ' bytes=' + $expectedLength + ' sha256=' + $expectedHash)
    Write-Output ('Backup saved: ' + $destination)
    exit 0
} catch {
    $message = $_.Exception.Message
    if ($stderrLog -and (Test-Path -LiteralPath $stderrLog -PathType Leaf)) {
        $detail = (Get-Content -LiteralPath $stderrLog -Raw -ErrorAction SilentlyContinue)
        if ($detail) { $message += ' SSH: ' + ($detail -replace '[\r\n]+', ' ').Trim() }
    }
    try { Write-BackupLog ('FAILED ' + $message) } catch { }
    [Console]::Error.WriteLine('IMS database backup failed: ' + $message)
    exit 1
} finally {
    if ($response) { $response.Dispose() }
    if ($partial -and (Test-Path -LiteralPath $partial -PathType Leaf)) { Remove-Item -LiteralPath $partial -Force -ErrorAction SilentlyContinue }
    if ($ssh) { try { if (-not $ssh.HasExited) { Stop-Process -Id $ssh.Id -Force -ErrorAction SilentlyContinue } } catch { } }
    foreach ($file in @($stdoutLog, $stderrLog)) { if ($file -and (Test-Path -LiteralPath $file -PathType Leaf)) { Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue } }
}
