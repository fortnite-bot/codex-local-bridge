param([string]$Workspace)
$ErrorActionPreference = 'Stop'
$bridgeRoot = $PSScriptRoot
$bridgeLocationFile=Join-Path $bridgeRoot 'runtime\installed-location.json'
if(Test-Path -LiteralPath $bridgeLocationFile){$bridgeInstalled=(Get-Content -LiteralPath $bridgeLocationFile -Raw|ConvertFrom-Json).root;if($bridgeInstalled -ne $bridgeRoot -and (Test-Path -LiteralPath (Join-Path $bridgeInstalled 'Open-Bridge-VSCode.ps1'))){& (Join-Path $bridgeInstalled 'Open-Bridge-VSCode.ps1') -Workspace $Workspace;return}}
& (Join-Path $bridgeRoot 'Start-Bridge.ps1')
if (-not $Workspace) {
    $bridgeConfig = Get-Content -LiteralPath (Join-Path $bridgeRoot 'runtime\config.json') -Raw | ConvertFrom-Json
    $Workspace = $bridgeConfig.workspaces[0]
}
if (-not (Test-Path -LiteralPath $Workspace -PathType Container)) { throw 'Workspace does not exist.' }
$bridgeEditor = Join-Path $bridgeRoot 'runtime\editor\Code.exe'
if (-not (Test-Path -LiteralPath $bridgeEditor)) { $bridgeEditor = Join-Path $env:LOCALAPPDATA 'Programs\Microsoft VS Code\Code.exe' }
if (-not (Test-Path -LiteralPath $bridgeEditor)) { $bridgeEditor = Join-Path $env:ProgramFiles 'Microsoft VS Code\Code.exe' }
$bridgeExtensions=Join-Path $bridgeRoot 'runtime\extensions'
if(-not (Test-Path -LiteralPath $bridgeExtensions)){$bridgeExtensions=Join-Path $env:USERPROFILE '.vscode\extensions'}
$bridgeArgs = @('--new-window', '--user-data-dir', ('"' + (Join-Path $bridgeRoot 'runtime\vscode-data') + '"'), '--extensions-dir', ('"' + $bridgeExtensions + '"'), '--disable-extension', 'GitHub.copilot', '--disable-extension', 'GitHub.copilot-chat', ('"' + $Workspace + '"'))
# This is a separate editor instance: the current IDE backend is not reloaded.
$bridgeLaunch = New-Object System.Diagnostics.ProcessStartInfo
$bridgeLaunch.FileName = $bridgeEditor
$bridgeLaunch.Arguments = [string]::Join(' ', $bridgeArgs)
$bridgeLaunch.UseShellExecute = $false
$bridgeLaunch.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Normal
# Codex terminals inherit Electron's Node mode from their editor. It must not
# turn this GUI launch into a Node process or reuse the original editor's IPC.
foreach ($bridgeKey in @($bridgeLaunch.EnvironmentVariables.Keys)) {
    if ($bridgeKey -in @('ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'NODE_INSPECT_RESUME_ON_START') -or $bridgeKey.StartsWith('VSCODE_')) { $bridgeLaunch.EnvironmentVariables.Remove($bridgeKey) }
}
$bridgeLaunched = [System.Diagnostics.Process]::Start($bridgeLaunch)
Write-Output "Opened the separate Bridge editor (process $($bridgeLaunched.Id))."
