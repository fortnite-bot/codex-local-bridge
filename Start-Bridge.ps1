param([switch]$OpenBrowser)
$ErrorActionPreference = 'Stop'
$bridgeRoot = $PSScriptRoot
$bridgeLocationFile=Join-Path $bridgeRoot 'runtime\installed-location.json'
if(Test-Path -LiteralPath $bridgeLocationFile){$bridgeInstalled=(Get-Content -LiteralPath $bridgeLocationFile -Raw|ConvertFrom-Json).root;if($bridgeInstalled -ne $bridgeRoot -and (Test-Path -LiteralPath (Join-Path $bridgeInstalled 'Start-Bridge.ps1'))){& (Join-Path $bridgeInstalled 'Start-Bridge.ps1') -OpenBrowser:$OpenBrowser;return}}
$bridgeConfig = Get-Content -LiteralPath (Join-Path $bridgeRoot 'runtime\config.json') -Raw | ConvertFrom-Json
$bridgeUrl = "http://127.0.0.1:$($bridgeConfig.webPort)"
$bridgeHealthy = $false
try { $bridgeHealthy = (Invoke-RestMethod -Uri "$bridgeUrl/healthz" -TimeoutSec 2).ok } catch {}
if (-not $bridgeHealthy) {
  if(Test-Path -LiteralPath (Join-Path $bridgeRoot 'runtime\installation.json')){
    Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -ArgumentList @('-NoProfile','-NonInteractive','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File',('"'+(Join-Path $bridgeRoot 'scripts\Start-Background.ps1')+'"')) -WorkingDirectory $bridgeRoot -WindowStyle Hidden | Out-Null
  }else{
    $bridgeNode = (Get-Command node.exe).Source
    Start-Process -FilePath $bridgeNode -ArgumentList @(('"' + (Join-Path $bridgeRoot 'src\server.mjs') + '"')) -WorkingDirectory $bridgeRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $bridgeRoot 'runtime\bridge.out.log') -RedirectStandardError (Join-Path $bridgeRoot 'runtime\bridge.err.log') | Out-Null
  }
    for ($bridgeAttempt = 0; $bridgeAttempt -lt 30; $bridgeAttempt++) {
        try { if ((Invoke-RestMethod -Uri "$bridgeUrl/healthz" -TimeoutSec 2).ok) { $bridgeHealthy = $true; break } } catch {}
        Start-Sleep -Milliseconds 500
    }
}
if (-not $bridgeHealthy) { throw 'Bridge did not start. See runtime\bridge.err.log.' }
if ($OpenBrowser) {
    $bridgeToken = (Get-Content -LiteralPath (Join-Path $bridgeRoot 'runtime\access-token') -Raw).Trim()
    $bridgeBrowserUrl=if($bridgeConfig.publicOrigin){$bridgeConfig.publicOrigin}else{$bridgeUrl}
    Start-Process ($bridgeBrowserUrl + '/#token=' + $bridgeToken)
}
Write-Output "Codex Phone Control is available at $bridgeUrl"
