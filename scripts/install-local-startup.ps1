param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$stairwayRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$stairwayTask = 'Stairway Local Paper Server'
if ($Remove) {
    Unregister-ScheduledTask -TaskName $stairwayTask -Confirm:$false
    Write-Output 'Startup task removed. This does not close broker positions.'
    exit
}
$stairwayNode = (Get-Command node -ErrorAction Stop).Source
$stairwayLauncher = Join-Path $stairwayRoot 'scripts\run-local-background.ps1'
$stairwayPowerShell = (Get-Command powershell.exe -ErrorAction Stop).Source
$stairwayAction = New-ScheduledTaskAction -Execute $stairwayPowerShell -Argument ('-NoProfile -WindowStyle Hidden -File "{0}" -NodePath "{1}"' -f $stairwayLauncher,$stairwayNode) -WorkingDirectory $stairwayRoot
$stairwayTrigger = New-ScheduledTaskTrigger -AtLogOn -User ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name)
$stairwaySettings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
$stairwayPrincipal = New-ScheduledTaskPrincipal -UserId ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $stairwayTask -Action $stairwayAction -Trigger $stairwayTrigger -Settings $stairwaySettings -Principal $stairwayPrincipal -Description 'Run local Stairway production server at sign-in; reconcile Alpaca paper state after restart.' -Force | Out-Null
Write-Output 'Installed startup at your next Windows sign-in. Build the app first. This task does not disable sleep or start before sign-in.'
