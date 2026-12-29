# Dang ky tram voi Task Scheduler: chay khi may bat, khong can dang nhap. Chay trong PowerShell co quyen quan tri, bang dung tai khoan da chay "init".
# File nay khong dau vi Windows PowerShell 5.1 doc sai chu co dau khi thieu BOM.
param([string]$Data, [string]$TaskName = 'AIDev Station', [switch]$Remove)
$ErrorActionPreference = 'Stop'
# Goi tu PowerShell 7 (truc tiep hay qua chuong trinh khac) thi duong dan module cua ban 7 con lai, va Windows PowerShell nap nham.
$env:PSModulePath = "$PSHOME\Modules;$env:PSModulePath"

if ($Remove) {
  Stop-ScheduledTask -TaskName $TaskName
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  return
}
# Chuong trinh chi duoc de tai khoan nay va quan tri vien sua. Tra ve muc dau tien khong dat, hoac $null.
function Find-Unsafe([string]$Root) {
  $trusted = @(
    [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    'S-1-5-18', 'S-1-5-32-544' # SYSTEM, Administrators
    'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464' # TrustedInstaller
  )
  $replace = [int][Security.AccessControl.FileSystemRights]'Delete, DeleteSubdirectoriesAndFiles, ChangePermissions, TakeOwnership' -bor 0x10000000
  $write = $replace -bor [int][Security.AccessControl.FileSystemRights]'WriteData, AppendData, WriteExtendedAttributes, WriteAttributes' -bor 0x40000000
  $sid = [Security.Principal.SecurityIdentifier]

  $top = Get-Item -LiteralPath $Root -Force
  $checks = @(@{ Item = $top; Rights = $write })
  Get-ChildItem -LiteralPath $Root -Recurse -Force | ForEach-Object { $checks += @{ Item = $_; Rights = $write } }
  # Thu muc cha chi can khong doi ten hay xoa duoc.
  for ($up = $top.Parent; $up; $up = $up.Parent) { $checks += @{ Item = Get-Item -LiteralPath $up.FullName -Force; Rights = $replace } }

  foreach ($check in $checks) {
    $path = $check.Item.FullName
    if ($check.Item.Attributes -band [IO.FileAttributes]::ReparsePoint) { return $path }
    $acl = Get-Acl -LiteralPath $path
    if ($trusted -notcontains $acl.GetOwner($sid).Value) { return $path }
    foreach ($rule in $acl.GetAccessRules($true, $true, $sid)) {
      if ($rule.AccessControlType -ne 'Allow' -or $trusted -contains $rule.IdentityReference.Value) { continue }
      # Dong chi de thua ke khong ap cho chinh muc nay; cac muc con da duoc kiem rieng.
      if ($rule.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly) { continue }
      if ([int]$rule.FileSystemRights -band $check.Rights) { return $path }
    }
  }
  return $null
}
$unsafe = Find-Unsafe $PSScriptRoot
if ($unsafe) { throw "Tai khoan khac sua duoc `"$unsafe`". Hay giai nen vao Program Files roi chay lai." }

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
