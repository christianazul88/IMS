[CmdletBinding()]
param([Parameter(Mandatory = $true)][string]$ReportPath)
$ErrorActionPreference = 'Stop'
$results = New-Object System.Collections.Generic.List[string]
try {
    $taskName = 'IMS VPS Database Backups'
    $task = Get-ScheduledTask -TaskName $taskName
    $info = Get-ScheduledTaskInfo -TaskName $taskName
    $results.Add('Task: ' + $task.TaskName + '; state: ' + $task.State + '; account: ' + $task.Principal.UserId)
    foreach ($trigger in $task.Triggers) { $results.Add('Trigger: ' + $trigger.StartBoundary + '; enabled: ' + $trigger.Enabled) }
    $results.Add('Next run: ' + $info.NextRunTime.ToString('yyyy-MM-dd HH:mm:ss'))
    if (@($task.Triggers).Count -ne 2 -or $task.Principal.UserId -notmatch '^(SYSTEM|S-1-5-18)$') { throw 'Unexpected task configuration.' }
    Start-ScheduledTask -TaskName $taskName
    $deadline = [DateTime]::UtcNow.AddMinutes(15)
    $started = $false
    do {
        Start-Sleep -Seconds 5
        $task = Get-ScheduledTask -TaskName $taskName
        $info = Get-ScheduledTaskInfo -TaskName $taskName
        if ($task.State -eq 'Running' -or $info.LastRunTime -gt (Get-Date).AddMinutes(-15)) { $started = $true }
        if ($started -and $task.State -ne 'Running') { break }
    } while ([DateTime]::UtcNow -lt $deadline)
    if (-not $started -or $task.State -eq 'Running') { throw 'The scheduled test did not complete within 15 minutes.' }
    $results.Add('Test last run: ' + $info.LastRunTime.ToString('yyyy-MM-dd HH:mm:ss') + '; result: ' + $info.LastTaskResult)
    if ($info.LastTaskResult -ne 0) { throw 'The scheduled test reported an error.' }
    $results.Add('SCHEDULED_BACKUP_TEST_OK')
} catch {
    $results.Add('SCHEDULED_BACKUP_TEST_FAILED: ' + $_.Exception.Message)
} finally {
    [IO.File]::WriteAllLines($ReportPath, $results.ToArray(), (New-Object Text.UTF8Encoding($false)))
}
