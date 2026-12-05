function Get-BridgeUpgradeConfig([string]$SourceRoot, [string]$TargetRoot) {
    $managed = Test-Path -LiteralPath (Join-Path $TargetRoot 'runtime\installation.json')
    $root = if ($managed) { $TargetRoot } else { $SourceRoot }
    $file = Join-Path $root 'runtime\config.json'
    if (-not (Test-Path -LiteralPath $file)) { throw 'The authoritative installation configuration is missing. Restore or repair it before upgrading.' }
    try { $config = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json } catch { throw 'The authoritative installation configuration is damaged. No source defaults were substituted.' }
    if ($config -isnot [pscustomobject]) { throw 'The installation configuration must be an object.' }
    if ($config.PSObject.Properties.Name -contains 'configVersion') {
        if ($config.configVersion -isnot [int] -and $config.configVersion -isnot [long]) { throw 'Unsupported configuration version.' }
        if ($config.configVersion -ne 1) { throw 'Unsupported configuration version. Use a compatible installer.' }
    }
    $credentialCheck = & node (Join-Path $PSScriptRoot 'validate-credentials.mjs') (Join-Path $root 'runtime')
    if ($LASTEXITCODE -ne 0) { throw 'Existing Bridge credentials are missing or damaged. Restore the original pair from protected backup before upgrading.' }
    # Migration 0 -> 1 only adds a version; unknown settings remain intact.
    $config | Add-Member -NotePropertyName configVersion -NotePropertyValue 1 -Force
    return $config
}

function Set-BridgeManagedEngine($Config, [string]$CodexPath) {
    $Config.codexPath = $CodexPath
    if ($Config.PSObject.Properties.Name -notcontains 'supervisorPort') {
        $Config | Add-Member -NotePropertyName supervisorPort -NotePropertyValue 4864
    }
    return $Config
}
