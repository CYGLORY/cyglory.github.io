param(
  [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$port = 4173
$root = Split-Path -Parent $PSScriptRoot
$dashboardUrl = "http://localhost:$port"

function Get-DashboardListener {
  Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
    Select-Object -First 1
}

function Show-StartupError([string]$message) {
  Add-Type -AssemblyName System.Windows.Forms
  [System.Windows.Forms.MessageBox]::Show(
    $message,
    "Token Pulse",
    [System.Windows.Forms.MessageBoxButtons]::OK,
    [System.Windows.Forms.MessageBoxIcon]::Error
  ) | Out-Null
}

try {
  $listener = Get-DashboardListener

  if ($listener) {
    $owner = Get-CimInstance Win32_Process -Filter "ProcessId = $($listener.OwningProcess)"
    if ($owner.Name -ne "node.exe" -or $owner.CommandLine -notmatch "server\.mjs") {
      throw "Port $port is already in use by another application."
    }
  } else {
    $node = (Get-Command node.exe -ErrorAction Stop).Source
    $work = Join-Path $root "work"
    New-Item -ItemType Directory -Path $work -Force | Out-Null

    Start-Process `
      -FilePath $node `
      -ArgumentList "server.mjs" `
      -WorkingDirectory $root `
      -WindowStyle Hidden `
      -RedirectStandardOutput (Join-Path $work "shortcut-server.out.log") `
      -RedirectStandardError (Join-Path $work "shortcut-server.err.log") | Out-Null

    for ($attempt = 0; $attempt -lt 40; $attempt++) {
      Start-Sleep -Milliseconds 250
      $listener = Get-DashboardListener
      if ($listener) { break }
    }

    if (-not $listener) {
      throw "Token Pulse did not start. Check work\shortcut-server.err.log for details."
    }
  }

  if (-not $NoBrowser) {
    Start-Process $dashboardUrl
  }
} catch {
  Show-StartupError $_.Exception.Message
  exit 1
}
