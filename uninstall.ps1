[CmdletBinding()]
param(
    [string]$TargetDir = (Join-Path $HOME '.gemini\config\plugins\antigravity-file-context-menu')
)

$ErrorActionPreference = 'Stop'
if (Test-Path -LiteralPath $TargetDir) {
    Remove-Item -LiteralPath $TargetDir -Recurse -Force
    Write-Host "Removed antigravity-file-context-menu from: $TargetDir" -ForegroundColor Green
} else {
    Write-Host "Plugin directory not found: $TargetDir"
}
