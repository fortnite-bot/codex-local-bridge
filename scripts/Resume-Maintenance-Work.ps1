param([Parameter(Mandatory=$true)][string]$Runtime)
$ErrorActionPreference = 'Stop'
if (-not [IO.Path]::IsPathRooted($Runtime)) { throw 'An absolute runtime directory is required.' }
$resolvedRuntime = (Resolve-Path -LiteralPath $Runtime).Path
$node = Join-Path (Split-Path -Parent $PSScriptRoot) 'bin\node.exe'
$script = Join-Path $PSScriptRoot 'resume-maintenance-work.mjs'
if (-not (Test-Path -LiteralPath $node -PathType Leaf) -or -not (Test-Path -LiteralPath $script -PathType Leaf)) { throw 'The installed recovery program is missing.' }
$arguments = @(('"{0}"' -f $script), '--runtime', ('"{0}"' -f $resolvedRuntime))
$process = Start-Process -FilePath $node -ArgumentList $arguments -WindowStyle Hidden -Wait -PassThru
exit $process.ExitCode
