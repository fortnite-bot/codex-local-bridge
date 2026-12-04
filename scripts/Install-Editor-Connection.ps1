param([string]$InstallRoot = (Join-Path $env:LOCALAPPDATA 'CodexBridge'))
$ErrorActionPreference = 'Stop'
$bridgeSource = Split-Path -Parent $PSScriptRoot
$bridgeInstall = [IO.Path]::GetFullPath($InstallRoot)
if (-not (Test-Path -LiteralPath (Join-Path $bridgeInstall 'runtime\installation.json'))) { throw 'Run Install-Reliable-Bridge.ps1 first.' }
$bridgeCode = Get-Command code.cmd -ErrorAction SilentlyContinue
if (-not $bridgeCode) { throw 'Add the installed Microsoft VS Code command to PATH first.' }
$bridgeCompiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$bridgeExecutable = Join-Path $bridgeInstall 'bin\codex-owner.exe'
if (-not (Test-Path -LiteralPath $bridgeExecutable)) {
    & $bridgeCompiler /nologo /target:exe /r:System.Web.Extensions.dll (('/out:') + $bridgeExecutable) (Join-Path $bridgeSource 'scripts\Launcher.cs')
    if ($LASTEXITCODE -ne 0) { throw 'Could not compile the native editor adapter.' }
}
& python (Join-Path $bridgeSource 'scripts\package-owner-extension.py') --install $bridgeInstall
if ($LASTEXITCODE -ne 0) { throw 'Could not package the editor connection.' }
& $bridgeCode.Source --install-extension (Join-Path $bridgeSource 'runtime\codex-bridge-owner-1.0.0.vsix') --force
if ($LASTEXITCODE -ne 0) { throw 'Could not install the editor connection.' }
& python (Join-Path $bridgeSource 'scripts\package-owner-extension.py') --install $bridgeInstall --controls
if ($LASTEXITCODE -ne 0) { throw 'Could not package native queue controls.' }
& $bridgeCode.Source --install-extension (Join-Path $bridgeSource 'runtime\codex-bridge-controls-1.0.0.vsix') --force
if ($LASTEXITCODE -ne 0) { throw 'Could not install native queue controls.' }
Write-Output 'Installed the local editor connection. Active sessions were not reloaded. Newly opened native connections use the matching Codex executable.'
