param([Parameter(Mandatory=$true)][string]$EditorExecutable)
$ErrorActionPreference='Stop'
$running=$false
foreach($process in [Diagnostics.Process]::GetProcessesByName('Code')) {
    try { if($process.MainWindowHandle -ne [IntPtr]::Zero -and $process.MainModule.FileName -eq $EditorExecutable){$running=$true;break} } catch { }
}
@{running=$running} | ConvertTo-Json -Compress
