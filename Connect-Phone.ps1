param([int]$HttpsPort = 8443)
$ErrorActionPreference = 'Stop'
if ($HttpsPort -lt 1024 -or $HttpsPort -gt 65535) { throw 'Choose an HTTPS port from 1024 to 65535.' }
$bridgeRoot = $PSScriptRoot
$bridgeLocationFile=Join-Path $bridgeRoot 'runtime\installed-location.json'
if(Test-Path -LiteralPath $bridgeLocationFile){$bridgeInstalled=(Get-Content -LiteralPath $bridgeLocationFile -Raw|ConvertFrom-Json).root;if($bridgeInstalled -ne $bridgeRoot -and (Test-Path -LiteralPath (Join-Path $bridgeInstalled 'Connect-Phone.ps1'))){& (Join-Path $bridgeInstalled 'Connect-Phone.ps1') -HttpsPort $HttpsPort;return}}
& (Join-Path $bridgeRoot 'Start-Bridge.ps1')
$bridgeTailscale = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'
if (-not (Test-Path -LiteralPath $bridgeTailscale)) {
    $bridgeCommand = Get-Command tailscale.exe -ErrorAction SilentlyContinue
    if ($bridgeCommand) { $bridgeTailscale = $bridgeCommand.Source }
    else { throw 'Install Tailscale on this PC and your phone from https://tailscale.com/download . Sign in to the same Tailscale account on both, then run Connect Phone again.' }
}
$bridgeTailStatus = (& $bridgeTailscale status --json) | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $bridgeTailStatus.BackendState -ne 'Running') { throw 'Open Tailscale on this PC and sign in, then run Connect Phone again.' }
$bridgeDns = $bridgeTailStatus.Self.DNSName.TrimEnd('.')
if (-not $bridgeDns -or $bridgeDns -notmatch '^[a-zA-Z0-9.-]+$') { throw 'Tailscale has not assigned a valid private DNS name.' }
$bridgeConfigFile = Join-Path $bridgeRoot 'runtime\config.json'
$bridgeConfig = Get-Content -LiteralPath $bridgeConfigFile -Raw | ConvertFrom-Json
$bridgeUpstream = "http://127.0.0.1:$($bridgeConfig.webPort)"
$bridgeServe = (& $bridgeTailscale serve status --json) | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Could not inspect existing Tailscale Serve routes.' }
$bridgeHostPort = "${bridgeDns}:$HttpsPort"
$bridgeExisting = $bridgeServe.Web.PSObject.Properties | Where-Object Name -eq $bridgeHostPort
if ($bridgeExisting) {
    $bridgeRootHandler = $bridgeExisting.Value.Handlers.PSObject.Properties | Where-Object Name -eq '/'
    if ($bridgeRootHandler -and $bridgeRootHandler.Value.Proxy -ne $bridgeUpstream) { throw "Port $HttpsPort is already serving another app. Run this script with a different -HttpsPort." }
}
# Serve is private to the tailnet. This script never enables Tailscale Funnel.
& $bridgeTailscale serve --bg "--https=$HttpsPort" $bridgeUpstream
if ($LASTEXITCODE -ne 0) { throw 'Tailscale Serve did not start. Complete any HTTPS setup requested by Tailscale, then retry.' }
$bridgePrivateOrigin = "https://${bridgeDns}:$HttpsPort"
$bridgeConfig | Add-Member -NotePropertyName publicOrigin -NotePropertyValue $bridgePrivateOrigin -Force
$bridgeConfig.allowedHosts = @($bridgeConfig.allowedHosts | Where-Object { $_ -ne $bridgeDns }) + $bridgeDns
$bridgeConfigJson = $bridgeConfig | ConvertTo-Json -Depth 10
$bridgeTempConfig = $bridgeConfigFile + ".$PID.tmp"
[System.IO.File]::WriteAllText($bridgeTempConfig, $bridgeConfigJson, (New-Object System.Text.UTF8Encoding($false)))
[System.IO.File]::Replace($bridgeTempConfig, $bridgeConfigFile, [NullString]::Value)
# The running web bridge reloads its host allowlist without restarting Codex.
& (Join-Path $bridgeRoot 'Start-Bridge.ps1') -OpenBrowser
Write-Output 'In Codex Phone Control, choose Connect phone and scan the private QR code.'
Write-Output "Private address: $bridgePrivateOrigin"
