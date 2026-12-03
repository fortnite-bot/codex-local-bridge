$ErrorActionPreference='Stop'
$bridgeRoot=Split-Path -Parent $PSScriptRoot
$bridgeMutex=New-Object Threading.Mutex($false,'Local\CodexBridgeBackground')
try{$bridgeAcquired=$bridgeMutex.WaitOne(0)}catch [Threading.AbandonedMutexException]{$bridgeAcquired=$true}
if(-not $bridgeAcquired){$bridgeMutex.Dispose();exit 0}
try{
  [IO.File]::WriteAllText((Join-Path $bridgeRoot 'runtime\guardian.json'),(@{pid=$PID;startedAt=[DateTimeOffset]::UtcNow.ToString('o')}|ConvertTo-Json -Compress),(New-Object Text.UTF8Encoding($false)))
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class BridgePower {
  [DllImport("kernel32.dll")] static extern uint SetThreadExecutionState(uint flags);
  // Remote work may arrive with the lid closed on either power source.
  // ES_SYSTEM_REQUIRED leaves display and critical-battery actions to Windows.
  public static void Hold() {
    if (SetThreadExecutionState(0x80000001u)==0) throw new InvalidOperationException("Windows declined the Bridge system availability request.");
  }
  public static void Clear() { SetThreadExecutionState(0x80000000u); }
}
'@
  [BridgePower]::Hold()
  while($true){
    $bridgeChild=$null
    try{
      $bridgeExisting=Get-Content -LiteralPath (Join-Path $bridgeRoot 'runtime\supervisor.json') -Raw|ConvertFrom-Json
      $bridgeExistingProcess=Get-CimInstance Win32_Process -Filter "ProcessId=$($bridgeExisting.pid)" -ErrorAction SilentlyContinue
      if($bridgeExistingProcess -and $bridgeExistingProcess.Name -eq 'node.exe' -and $bridgeExistingProcess.CommandLine.Contains((Join-Path $bridgeRoot 'src\supervisor.mjs')) -and $bridgeExistingProcess.ExecutablePath -eq (Join-Path $bridgeRoot 'bin\node.exe')){$bridgeChild=[Diagnostics.Process]::GetProcessById($bridgeExisting.pid)}
    }catch{}
    if(-not $bridgeChild){
    $bridgeStart=New-Object Diagnostics.ProcessStartInfo
    $bridgeStart.FileName=Join-Path $bridgeRoot 'bin\node.exe'
    $bridgeStart.Arguments='"'+(Join-Path $bridgeRoot 'src\supervisor.mjs')+'"'
    $bridgeStart.WorkingDirectory=$bridgeRoot
    $bridgeStart.UseShellExecute=$false;$bridgeStart.CreateNoWindow=$true
    $bridgeStart.EnvironmentVariables.Remove('NODE_TLS_REJECT_UNAUTHORIZED')
    $bridgeChild=[Diagnostics.Process]::Start($bridgeStart)
    }
    $bridgeChild.WaitForExit()
    $bridgeChild.Dispose();Start-Sleep -Seconds 5
  }
}finally{[BridgePower]::Clear();$bridgeMutex.ReleaseMutex();$bridgeMutex.Dispose()}
