# Build a self-contained Windows x64 portable ZIP for WeJourney.
# Usage (from a normal PowerShell on Windows):
#   powershell -ExecutionPolicy Bypass -File packaging\build-windows-portable.ps1
# Options:
#   -SkipBuild       reuse existing dist\ (must already be built)
#   -SkipZip         assemble the folder but do not create the ZIP
#   -OutputDir PATH  output directory (default: <project>\release)
#   -PythonHome PATH full Python 3.12 installation containing cryptography
#   -NodeExe PATH    node.exe used as the bundled runtime
[CmdletBinding()]
param(
    [string]$Version = "",
    [string]$PythonHome = "",
    [string]$NodeExe = "",
    [string]$OutputDir = "",
    [switch]$SkipBuild,
    [switch]$SkipZip
)

$ErrorActionPreference = "Stop"
$ProjectRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "..")).Path

function Invoke-Checked {
    param([string]$FilePath, [string[]]$Arguments, [string]$What)
    & $FilePath @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$What failed (exit $LASTEXITCODE)" }
}

if (-not $Version) {
    $Version = (Get-Content -LiteralPath (Join-Path $ProjectRoot "package.json") -Raw -Encoding UTF8 | ConvertFrom-Json).version
    if (-not $Version) { $Version = "0.1.0" }
}
if (-not $NodeExe) {
    $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $nodeCommand) { throw "Build machine needs Node.js; node.exe was not found on PATH." }
    $NodeExe = $nodeCommand.Source
}
$NodeExe = (Resolve-Path -LiteralPath $NodeExe).Path

if (-not $PythonHome) {
    $py = Get-Command py.exe -ErrorAction SilentlyContinue
    if ($py) {
        $candidate = (& $py.Source -c "import sys; print(sys.base_prefix)" 2>$null | Select-Object -Last 1)
        if ($candidate) { $PythonHome = $candidate.Trim() }
    }
}
if (-not $PythonHome) {
    $candidate = Join-Path $env:LOCALAPPDATA "Programs\Python\Python312"
    if (Test-Path -LiteralPath (Join-Path $candidate "python.exe")) { $PythonHome = $candidate }
}
if (-not $PythonHome -or -not (Test-Path -LiteralPath (Join-Path $PythonHome "python.exe"))) {
    throw "Python 3.12 home not found. Pass -PythonHome 'C:\Path\To\Python312'."
}
$PythonHome = (Resolve-Path -LiteralPath $PythonHome).Path
$PythonExe = Join-Path $PythonHome "python.exe"
& $PythonExe -c "import cryptography, sqlite3; assert sqlite3.sqlite_version_info >= (3, 35, 0)" 2>$null
if ($LASTEXITCODE -ne 0) {
    throw "The selected Python must have cryptography installed. Run: `"$PythonExe`" -m pip install -r tools\wechat\requirements.txt"
}

if (-not $OutputDir) { $OutputDir = Join-Path $ProjectRoot "release" }
$OutputDir = [IO.Path]::GetFullPath($OutputDir)
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
$BundleName = "WeJourney-$Version-win-x64"
$BundleDir = Join-Path $OutputDir $BundleName
$ZipPath = Join-Path $OutputDir "$BundleName-portable.zip"
if (Test-Path -LiteralPath $BundleDir) { Remove-Item -LiteralPath $BundleDir -Recurse -Force }
if (Test-Path -LiteralPath $ZipPath) { Remove-Item -LiteralPath $ZipPath -Force }
New-Item -ItemType Directory -Force -Path $BundleDir | Out-Null

if (-not $SkipBuild) {
    $npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if (-not $npm) { throw "npm.cmd not found. Install Node.js or omit -SkipBuild only after building dist manually." }
    Write-Host "[1/6] Building frontend..."
    Push-Location -LiteralPath $ProjectRoot
    try { Invoke-Checked -FilePath $npm.Source -Arguments @("run", "build") -What "npm run build" }
    finally { Pop-Location }
}
if (-not (Test-Path -LiteralPath (Join-Path $ProjectRoot "dist\index.html"))) {
    throw "dist\index.html not found. Run npm run build first."
}

Write-Host "[2/6] Copying built app and WeChat tools..."
$AppDir = Join-Path $BundleDir "app"
New-Item -ItemType Directory -Force -Path $AppDir, (Join-Path $AppDir "server"), (Join-Path $AppDir "tools\wechat"), (Join-Path $AppDir "docs\licenses") | Out-Null
Copy-Item -LiteralPath (Join-Path $ProjectRoot "dist") -Destination (Join-Path $AppDir "dist") -Recurse -Force
Copy-Item -Path (Join-Path $ProjectRoot "server\*.mjs") -Destination (Join-Path $AppDir "server") -Force
Copy-Item -Path (Join-Path $ProjectRoot "tools\wechat\*.py") -Destination (Join-Path $AppDir "tools\wechat") -Force
Copy-Item -LiteralPath (Join-Path $ProjectRoot "tools\wechat\requirements.txt") -Destination (Join-Path $AppDir "tools\wechat\requirements.txt") -Force
Copy-Item -LiteralPath (Join-Path $ProjectRoot "package.json") -Destination (Join-Path $AppDir "package.json") -Force
if (Test-Path -LiteralPath (Join-Path $ProjectRoot "docs\licenses")) {
    Copy-Item -Path (Join-Path $ProjectRoot "docs\licenses\*") -Destination (Join-Path $AppDir "docs\licenses") -Force
}

Write-Host "[3/6] Copying bundled Node runtime..."
$NodeDir = Join-Path $BundleDir "runtime\node"
New-Item -ItemType Directory -Force -Path $NodeDir | Out-Null
Copy-Item -LiteralPath $NodeExe -Destination (Join-Path $NodeDir "node.exe") -Force

Write-Host "[4/6] Building portable Python runtime with cryptography..."
$PyDir = Join-Path $BundleDir "runtime\python"
$PyLib = Join-Path $PyDir "Lib"
$PySite = Join-Path $PyLib "site-packages"
New-Item -ItemType Directory -Force -Path $PyDir, $PySite | Out-Null
foreach ($name in @("python.exe", "python312.dll", "python3.dll", "vcruntime140.dll", "vcruntime140_1.dll", "LICENSE.txt")) {
    $source = Join-Path $PythonHome $name
    if (Test-Path -LiteralPath $source) { Copy-Item -LiteralPath $source -Destination (Join-Path $PyDir $name) -Force }
}
Copy-Item -LiteralPath (Join-Path $PythonHome "DLLs") -Destination (Join-Path $PyDir "DLLs") -Recurse -Force

# Standard library only. Remove test/tkinter/gui packages; they are not needed for a local web tool.
$excluded = @("site-packages", "test", "idlelib", "tkinter", "turtledemo", "ensurepip", "venv", "lib2to3", "pydoc_data", "__pycache__")
$robocopy = Join-Path $env:SystemRoot "System32\robocopy.exe"
$roboArgs = @((Join-Path $PythonHome "Lib"), $PyLib, "/E", "/XD") + $excluded + @("/XF", "*.pyc", "/NFL", "/NDL", "/NJH", "/NJS", "/NP")
& $robocopy @roboArgs | Out-Null
if ($LASTEXITCODE -ge 8) { throw "Failed to copy Python standard library (robocopy exit $LASTEXITCODE)." }

$siteSource = Join-Path $PythonHome "Lib\site-packages"
foreach ($package in @("cryptography", "cffi", "pycparser")) {
    $from = Join-Path $siteSource $package
    if (-not (Test-Path -LiteralPath $from)) { throw "Missing Python package '$package' in $siteSource." }
    Copy-Item -LiteralPath $from -Destination (Join-Path $PySite $package) -Recurse -Force
}
foreach ($pattern in @("_cffi_backend*.pyd", "cryptography-*.dist-info", "cffi-*.dist-info", "pycparser-*.dist-info")) {
    Get-ChildItem -LiteralPath $siteSource -Filter $pattern -ErrorAction SilentlyContinue | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $PySite $_.Name) -Recurse -Force
    }
}
# Source distributions may carry host-specific bytecode caches; ship only .py/.pyd/.dll data.
Get-ChildItem -LiteralPath $PySite -Directory -Recurse -Filter "__pycache__" -ErrorAction SilentlyContinue | ForEach-Object {
    Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
}
& (Join-Path $PyDir "python.exe") -B -c "import sqlite3, ctypes, cryptography; from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes" 2>$null
if ($LASTEXITCODE -ne 0) { throw "Portable Python runtime failed its import self-check." }

Write-Host "[5/6] Building launcher and documentation..."
$bat = @'
@echo off
chcp 65001 >nul
setlocal
set "ROOT=%~dp0"
set "WEJOURNEY_PYTHON=%ROOT%runtime\python\python.exe"
set "PYTHONUTF8=1"
set "PYTHONIOENCODING=utf-8"
set "PYTHONDONTWRITEBYTECODE=1"
set "WEJOURNEY_PACKAGED=1"
"%ROOT%runtime\node\node.exe" --disable-warning=ExperimentalWarning "%ROOT%app\server\standalone.mjs" %*
if errorlevel 1 (
  echo.
  echo [WeJourney] The local service stopped with an error. See the messages above.
  pause
)
endlocal
'@
Set-Content -LiteralPath (Join-Path $BundleDir "WeJourney.bat") -Value $bat -Encoding ASCII
Set-Content -LiteralPath (Join-Path $BundleDir "调试启动.bat") -Value $bat -Encoding ASCII

$gcc = Get-Command gcc.exe -ErrorAction SilentlyContinue
if ($gcc) {
    $launcherSource = Join-Path $PSScriptRoot "launcher\wejourney.c"
    $launcherExe = Join-Path $BundleDir "WeJourney.exe"
    & $gcc.Source -O2 -municode -s -static -o $launcherExe $launcherSource
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $launcherExe)) {
        Write-Warning "Launcher compilation failed; WeJourney.bat can still start the app."
        if (Test-Path -LiteralPath $launcherExe) { Remove-Item -LiteralPath $launcherExe -Force }
    }
} else {
    Write-Warning "gcc.exe not found; skipping WeJourney.exe. WeJourney.bat can still start the app."
    Copy-Item -LiteralPath (Join-Path $BundleDir "WeJourney.bat") -Destination (Join-Path $BundleDir "启动 WeJourney.bat") -Force
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot "PORTABLE-README.txt") -Destination (Join-Path $BundleDir "使用说明.txt") -Force
if (Test-Path -LiteralPath (Join-Path $PSScriptRoot "THIRD_PARTY_NOTICES.txt")) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot "THIRD_PARTY_NOTICES.txt") -Destination (Join-Path $BundleDir "THIRD_PARTY_NOTICES-Node.js.txt") -Force
}
Set-Content -LiteralPath (Join-Path $BundleDir "VERSION.txt") -Value "WeJourney $Version portable (win-x64)" -Encoding UTF8

if (-not $SkipZip) {
    Write-Host "[6/6] Compressing ZIP..."
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::CreateFromDirectory($BundleDir, $ZipPath, [System.IO.Compression.CompressionLevel]::Optimal, $true)
    $hash = (Get-FileHash -LiteralPath $ZipPath -Algorithm SHA256).Hash.ToLowerInvariant()
    Set-Content -LiteralPath ($ZipPath + ".sha256") -Value "$hash  $([IO.Path]::GetFileName($ZipPath))" -Encoding ASCII
    Write-Host "ZIP: $ZipPath"
    Write-Host "SHA256: $hash"
} else {
    Write-Host "Portable folder: $BundleDir"
}
Write-Host "Done."
