[CmdletBinding()]
param(
    [string]$TargetDir = (Join-Path $HOME '.gemini\config\plugins\antigravity-file-context-menu')
)

$ErrorActionPreference = 'Stop'
$repoRoot = $PSScriptRoot

$nodeCmd = Get-Command node -CommandType Application -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
    throw 'Node.js (>= 22.13) is required on PATH.'
}
$ver = (& $nodeCmd.Source --version).Trim()
if ($ver -match '^v(\d+)\.(\d+)\.') {
    $major = [int]$Matches[1]
    $minor = [int]$Matches[2]
    if ($major -lt 22 -or ($major -eq 22 -and $minor -lt 13)) {
        throw "Node.js >= 22.13 is required (found $ver)."
    }
}

New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null

$copyItems = @(
    'plugin.json',
    'package.json',
    'LICENSE',
    'README.md',
    'README_EN.md',
    'assets',
    'lib',
    'sidecars'
)

function Sync-DirectoryInPlace {
    param(
        [string]$Source,
        [string]$Destination
    )
    New-Item -ItemType Directory -Path $Destination -Force | Out-Null
    $srcItems = @(Get-ChildItem -LiteralPath $Source -Force)
    $srcNames = @($srcItems | ForEach-Object { $_.Name })
    foreach ($existing in @(Get-ChildItem -LiteralPath $Destination -Force -ErrorAction SilentlyContinue)) {
        if ($srcNames -notcontains $existing.Name) {
            Remove-Item -LiteralPath $existing.FullName -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    foreach ($item in $srcItems) {
        $childDst = Join-Path $Destination $item.Name
        if ($item.PSIsContainer) {
            Sync-DirectoryInPlace -Source $item.FullName -Destination $childDst
        } else {
            Copy-Item -LiteralPath $item.FullName -Destination $childDst -Force
        }
    }
}

foreach ($rel in $copyItems) {
    $src = Join-Path $repoRoot $rel
    if (-not (Test-Path -LiteralPath $src)) {
        throw "Missing required plugin asset: $src"
    }
    $dst = Join-Path $TargetDir $rel
    if (Test-Path -LiteralPath $src -PathType Container) {
        Sync-DirectoryInPlace -Source $src -Destination $dst
    } else {
        Copy-Item -LiteralPath $src -Destination $dst -Force
    }
}

Write-Host "Installed antigravity-file-context-menu to: $TargetDir" -ForegroundColor Green
Write-Host "Make sure Antigravity is launched with --remote-debugging-port=0, then restart Antigravity (or toggle the plugin in Customizations)."
