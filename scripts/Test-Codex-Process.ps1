param([int]$BridgeProcessId,[string]$ExpectedListen)
$bridgeProcess=Get-CimInstance Win32_Process -Filter "ProcessId=$BridgeProcessId" -ErrorAction SilentlyContinue
$bridgeListenPattern='(?:^|\s)"?--listen"?(?:\s+|=)"?'+[regex]::Escape($ExpectedListen)+'"?(?:\s|$)'
$bridgeOwned=$bridgeProcess -and $bridgeProcess.Name -eq 'codex.exe' -and $bridgeProcess.CommandLine -match '\bapp-server\b' -and $bridgeProcess.CommandLine -match $bridgeListenPattern
@{owned=[bool]$bridgeOwned}|ConvertTo-Json -Compress
