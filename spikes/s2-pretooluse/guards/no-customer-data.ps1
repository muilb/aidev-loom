# Guard mẫu (02 §7.3) bằng PowerShell 5.1. Chế độ:
#   powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File no-customer-data.ps1          → spawn
#   powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File no-customer-data.ps1 -Lines   → persistent (JSON-lines)
param([switch]$Lines)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
[Console]::InputEncoding = [Text.Encoding]::UTF8

function Test-Request($raw) {
  if ($raw -match 'customer-data') { return 'no-customer-data: khong doc du lieu khach hang' }
  return $null
}

if ($Lines) {
  while ($null -ne ($line = [Console]::In.ReadLine())) {
    $req = $line | ConvertFrom-Json
    $why = Test-Request $line
    if ($why) { $out = @{ id = $req.id; decision = 'deny'; reason = $why } }
    else { $out = @{ id = $req.id; decision = 'allow' } }
    [Console]::Out.WriteLine(($out | ConvertTo-Json -Compress))
    [Console]::Out.Flush()
  }
} else {
  $raw = [Console]::In.ReadToEnd()
  $why = Test-Request $raw
  if ($why) { [Console]::Error.Write($why); exit 2 }
  exit 0
}
