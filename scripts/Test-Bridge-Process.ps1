param([int]$BridgeProcessId,[string]$ExpectedScript,[string]$ExpectedNode)
$ErrorActionPreference='Stop'
$bridgeProcess=Get-CimInstance Win32_Process -Filter "ProcessId=$BridgeProcessId" -ErrorAction SilentlyContinue
$bridgeOwned=$false
if($bridgeProcess){
  $bridgeOwned=$bridgeProcess.Name -eq 'node.exe' -and $bridgeProcess.CommandLine.IndexOf($ExpectedScript,[StringComparison]::OrdinalIgnoreCase) -ge 0 -and $bridgeProcess.ExecutablePath -eq $ExpectedNode
}
@{alive=[bool]$bridgeProcess;owned=[bool]$bridgeOwned}|ConvertTo-Json -Compress
