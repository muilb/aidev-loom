# Dang ky tram voi Task Scheduler: chay khi may bat, khong can dang nhap. Chay trong PowerShell co quyen quan tri, bang dung tai khoan da chay "init".
# File nay khong dau vi Windows PowerShell 5.1 doc sai chu co dau khi thieu BOM.
param([string]$Data, [string]$TaskName = 'AIDev Station', [switch]$Remove)
$ErrorActionPreference = 'Stop'

if ($Remove) {
  Stop-ScheduledTask -TaskName $TaskName
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  return
}
if (-not $Data) { throw 'Thieu -Data <thu muc du lieu cua tram>' }

$dir = (Resolve-Path -LiteralPath $Data).ProviderPath.TrimEnd('\')
$app = Join-Path $PSScriptRoot 'app\station.mjs'
$log = Join-Path $dir 'station.log'
$action = New-ScheduledTaskAction -Execute (Join-Path $PSScriptRoot 'node.exe') -Argument "`"$app`" start --data `"$dir`" --log `"$log`""
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
# S4U: chay khi chua ai dang nhap ma khong phai luu mat khau.
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType S4U -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 99 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger (New-ScheduledTaskTrigger -AtStartup) -Principal $principal -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName
Write-Output "Da dang ky va chay `"$TaskName`". Xem $log neu tram khong len."
