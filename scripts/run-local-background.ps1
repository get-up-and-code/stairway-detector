param([Parameter(Mandatory=$true)][string]$NodePath)
$ErrorActionPreference = 'Stop'
$stairwayRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
Set-Location -LiteralPath $stairwayRoot
& $NodePath (Join-Path $PSScriptRoot 'run-with-node.mjs') local
exit $LASTEXITCODE
