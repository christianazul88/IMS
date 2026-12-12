[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$PayloadDir,
    [Parameter(Mandatory = $true)][string]$DocumentsRoot,
    [Parameter(Mandatory = $true)][string]$TargetUserSid,
    [ValidatePattern('^(?:[01][0-9]|2[0-3]):[0-5][0-9]$')][string]$FirstTime = '03:00',
    [ValidatePattern('^(?:[01][0-9]|2[0-3]):[0-5][0-9]$')][string]$SecondTime = '15:00'
)
$ErrorActionPreference = 'Stop'
$principal = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Administrator approval is required to install the scheduled task.' }
if (-not [IO.Path]::IsPathRooted($DocumentsRoot) -or -not (Test-Path -LiteralPath $DocumentsRoot -PathType Container)) { throw 'The target Documents folder is unavailable.' }
[void](New-Object Security.Principal.SecurityIdentifier($TargetUserSid))
$zone = Get-TimeZone
if ($zone.BaseUtcOffset -ne [TimeSpan]::FromHours(8) -or $zone.SupportsDaylightSavingTime) { throw 'Set the Windows time zone to Philippine time (UTC+08:00 without daylight saving) before installing.' }
$ssh = Join-Path $env:SystemRoot 'System32\OpenSSH\ssh.exe'
if (-not (Test-Path -LiteralPath $ssh -PathType Leaf)) { throw 'Windows OpenSSH Client is required.' }
foreach ($name in @('download.ps1', 'client_ed25519', 'known_hosts', 'token.txt')) {
    if (-not (Test-Path -LiteralPath (Join-Path $PayloadDir $name) -PathType Leaf)) { throw "Installer payload is missing $name." }
}
$token = (Get-Content -LiteralPath (Join-Path $PayloadDir 'token.txt') -Raw).Trim()
if ($token -notmatch '^[a-f0-9]{64}$') { throw 'Installer token is invalid.' }
$taskName = 'IMS VPS Database Backups'
if ($FirstTime -eq $SecondTime) { throw 'Choose two different backup times.' }
$now = Get-Date
$at3 = [DateTime]::Today.Add([TimeSpan]::Parse($FirstTime))
$at15 = [DateTime]::Today.Add([TimeSpan]::Parse($SecondTime))
if ($at3 -le $now) { $at3 = $at3.AddDays(1) }
if ($at15 -le $now) { $at15 = $at15.AddDays(1) }
$triggers = @((New-ScheduledTaskTrigger -Daily -At $at3), (New-ScheduledTaskTrigger -Daily -At $at15))
$existing = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($existing) {
    $installedDir = Join-Path $env:ProgramData 'IMS\DatabaseDownload'
    $installedConfig = Get-Content -LiteralPath (Join-Path $installedDir 'config.json') -Raw | ConvertFrom-Json
    if ($installedConfig.user_sid -ne $TargetUserSid -or $existing.Principal.UserId -notmatch '^(SYSTEM|S-1-5-18)$' -or $existing.Actions.Arguments -notlike ('*' + $installedDir + '\download.ps1*')) { throw 'The existing task does not match this installation.' }
    Set-ScheduledTask -TaskName $taskName -Trigger $triggers | Out-Null
    $saved = Get-ScheduledTask -TaskName $taskName
    $actual = @($saved.Triggers | ForEach-Object { ([DateTime]$_.StartBoundary).ToString('HH:mm') } | Sort-Object)
    $wanted = @($FirstTime, $SecondTime | Sort-Object)
    if (($actual -join ',') -ne ($wanted -join ',')) { throw 'Schedule verification failed.' }
    Write-Output "Schedule saved: $FirstTime and $SecondTime daily (Philippine time)."
    Write-Output ('Backups remain in: ' + $installedConfig.destination)
    return
}
$parent = Join-Path $env:ProgramData 'IMS'
$target = Join-Path $parent 'DatabaseDownload'
if (Test-Path -LiteralPath $target) { throw "The installation folder already exists: $target" }
$destination = Join-Path $DocumentsRoot 'IMS Database Backups'
$createdTarget = $false
$registered = $false
try {
    if (-not (Test-Path -LiteralPath $parent -PathType Container)) { New-Item -ItemType Directory -Path $parent | Out-Null }
    New-Item -ItemType Directory -Path $target | Out-Null
    $createdTarget = $true
    # Credentials are readable by SYSTEM and administrators only. The target
    # user's Documents directory remains under its existing access policy.
    $acl = New-Object Security.AccessControl.DirectorySecurity
    $acl.SetAccessRuleProtection($true, $false)
    $flags = [Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit'
    $propagation = [Security.AccessControl.PropagationFlags]::None
    foreach ($sidText in @('S-1-5-18', 'S-1-5-32-544')) {
        $sid = New-Object Security.Principal.SecurityIdentifier($sidText)
        $rule = New-Object Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', $flags, $propagation, 'Allow')
        [void]$acl.AddAccessRule($rule)
    }
    Set-Acl -LiteralPath $target -AclObject $acl
    foreach ($name in @('download.ps1', 'client_ed25519', 'known_hosts')) {
        Copy-Item -LiteralPath (Join-Path $PayloadDir $name) -Destination (Join-Path $target $name)
    }
    $configuration = [ordered]@{
        host = '146.190.108.255'
        user = 'root'
        path = '/ims-database-download/download.php'
        token = $token
        destination = $destination
        user_sid = $TargetUserSid
    }
    $configuration | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $target 'config.json') -Encoding UTF8
    if (-not (Test-Path -LiteralPath $destination -PathType Container)) { New-Item -ItemType Directory -Path $destination -Force | Out-Null }
    $powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + (Join-Path $target 'download.ps1') + '" -ConfigPath "' + (Join-Path $target 'config.json') + '"'
    $action = New-ScheduledTaskAction -Execute $powershell -Argument $arguments -WorkingDirectory $target
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -RestartCount 2 -RestartInterval (New-TimeSpan -Minutes 15) -ExecutionTimeLimit (New-TimeSpan -Hours 3)
    $taskPrincipal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $triggers -Settings $settings -Principal $taskPrincipal -Description 'Downloads the IMS VPS database backup to Documents twice daily.' | Out-Null
    $registered = $true
    $task = Get-ScheduledTask -TaskName $taskName
    if (@($task.Triggers).Count -ne 2 -or $task.Principal.UserId -notmatch '^(SYSTEM|S-1-5-18)$') { throw 'Task registration could not be verified.' }
    Write-Output ('Installed the IMS backup task. Files will be saved to: ' + $destination)
    Write-Output ('Next backups: ' + $at3.ToString('yyyy-MM-dd HH:mm') + '; ' + $at15.ToString('yyyy-MM-dd HH:mm'))
} catch {
    if ($registered) { Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue }
    if ($createdTarget) {
        # Only remove files created by this installation, never a pre-existing directory.
        foreach ($name in @('download.ps1', 'client_ed25519', 'known_hosts', 'config.json')) {
            $file = Join-Path $target $name
            if (Test-Path -LiteralPath $file -PathType Leaf) { Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue }
        }
        Remove-Item -LiteralPath $target -ErrorAction SilentlyContinue
    }
    throw
}
