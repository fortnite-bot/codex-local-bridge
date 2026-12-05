param([string]$PreviousRoot)
$ErrorActionPreference = 'Stop'
$bridgeRoot = $PSScriptRoot
$bridgeDesktop = [Environment]::GetFolderPath('Desktop')
$bridgeShell = New-Object -ComObject WScript.Shell
$bridgeLinks = @(
    @{ Name = 'Codex Phone Control'; LegacyName = 'Codex Bridge'; Script = 'Start-Bridge.ps1'; Extra = ' -OpenBrowser'; Icon = (Join-Path $env:SystemRoot 'System32\shell32.dll') },
    @{ Name = 'VS Code - Codex Phone Control'; LegacyName = 'VS Code - Codex Bridge'; Script = 'Open-Bridge-VSCode.ps1'; Extra = ''; Icon = (Join-Path $bridgeRoot 'runtime\editor\Code.exe') },
    @{ Name = 'Codex Phone Control - Connect Phone'; LegacyName = 'Codex Bridge - Connect Phone'; Script = 'Connect-Phone.ps1'; Extra = ''; Icon = (Join-Path $env:SystemRoot 'System32\shell32.dll') }
)
foreach ($bridgeLink in $bridgeLinks) {
    $bridgeLinkPath = Join-Path $bridgeDesktop ($bridgeLink.Name + '.lnk')
    $bridgeShortcut = $bridgeShell.CreateShortcut($bridgeLinkPath)
    if ((Test-Path -LiteralPath $bridgeLinkPath) -and $bridgeShortcut.Arguments -notlike ('*' + $bridgeRoot + '*') -and (-not $PreviousRoot -or $bridgeShortcut.Arguments -notlike ('*'+$PreviousRoot+'*'))) { throw "A different shortcut already uses the name $($bridgeLink.Name)." }
    $bridgeShortcut.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $bridgeShortcut.Arguments = '-NoProfile ' + $(if ($bridgeLink.Script -eq 'Connect-Phone.ps1') { '-NoExit ' } else { '' }) + '-ExecutionPolicy Bypass -File "' + (Join-Path $bridgeRoot $bridgeLink.Script) + '"' + $bridgeLink.Extra
    $bridgeShortcut.WorkingDirectory = $bridgeRoot
    $bridgeShortcut.Description = 'Control Codex on your computer from your phone.'
    $bridgeShortcut.IconLocation = $bridgeLink.Icon + ',0'
    $bridgeShortcut.Save()
    $bridgeLegacyPath = Join-Path $bridgeDesktop ($bridgeLink.LegacyName + '.lnk')
    if (Test-Path -LiteralPath $bridgeLegacyPath) {
        $bridgeLegacy = $bridgeShell.CreateShortcut($bridgeLegacyPath)
        if ($bridgeLegacy.TargetPath -eq $bridgeShortcut.TargetPath -and $bridgeLegacy.Arguments -eq $bridgeShortcut.Arguments) {
            Remove-Item -LiteralPath $bridgeLegacyPath
        }
    }
}
Write-Output 'Created Codex Phone Control desktop shortcuts.'
