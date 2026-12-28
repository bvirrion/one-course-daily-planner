# Build the Windows installers (.msi + NSIS -setup.exe) from the WSL checkout.
#
# Run in Windows PowerShell (not inside WSL):
#   powershell -ExecutionPolicy Bypass -File \\wsl.localhost\Ubuntu\home\<you>\one-course-daily-planner\scripts\build-windows.ps1
#
# It copies the sources to a Windows folder (building from \\wsl.localhost is slow and
# breaks native node modules), installs dependencies there and runs `tauri build`.
# Needs: Rust (MSVC toolchain), Visual Studio Build Tools, Node.js (npx), WebView2.
# pnpm is fetched through npx, so no admin rights and no global install are needed.
param(
  [string]$Source = "",  # default: the checkout this script is in
  [string]$Dest = "$env:USERPROFILE\dev\one-course-daily-planner"
)
$ErrorActionPreference = "Stop"
if (-not $Source) { $Source = Split-Path -Parent $PSScriptRoot }

Write-Host "Copying $Source -> $Dest"
New-Item -ItemType Directory -Force -Path $Dest | Out-Null
# /MIR mirrors the tree; the excluded folders keep their Windows-side contents (node_modules, cargo cache).
robocopy $Source $Dest /MIR /XD node_modules target gen .git dist /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy failed ($LASTEXITCODE)" }

Push-Location $Dest
try {
  npx --yes pnpm@12.4.1 install --frozen-lockfile
  if ($LASTEXITCODE -ne 0) { throw "pnpm install failed" }
  npx --yes pnpm@12.4.1 tauri build
  if ($LASTEXITCODE -ne 0) { throw "tauri build failed" }
} finally {
  Pop-Location
}

$bundle = Join-Path $Dest "src-tauri\target\release\bundle"
Write-Host ""
Write-Host "Installers:"
Get-ChildItem -Recurse -Include *.msi, *-setup.exe $bundle | ForEach-Object { Write-Host "  $($_.FullName)" }
Write-Host "Portable exe: $(Join-Path $Dest 'src-tauri\target\release\one-course-daily-planner.exe')"
