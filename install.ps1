$ErrorActionPreference = "Stop"

$RepoUrl = if ($env:AGENTIC_PATCHES_REPO) { $env:AGENTIC_PATCHES_REPO } else { "https://github.com/Fracital/agentic-patches.git" }
$Branch = if ($env:AGENTIC_PATCHES_BRANCH) { $env:AGENTIC_PATCHES_BRANCH } else { "main" }
$LocalApp = if ($env:LOCALAPPDATA) { $env:LOCALAPPDATA } else { Join-Path $HOME "AppData\Local" }
$InstallDir = if ($env:AGENTIC_PATCHES_DIR) { $env:AGENTIC_PATCHES_DIR } else { Join-Path $LocalApp "agentic-patches-repo" }
$BinDir = Join-Path $LocalApp "agentic-patches\bin"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js 18+ is required."
}

$NodeMajor = [int](node -p "Number(process.versions.node.split('.')[0])")
if ($NodeMajor -lt 18) {
  throw "Node.js 18+ is required."
}

New-Item -ItemType Directory -Force -Path (Split-Path $InstallDir -Parent) | Out-Null
New-Item -ItemType Directory -Force -Path $BinDir | Out-Null

if (Test-Path (Join-Path $InstallDir ".git")) {
  git -C $InstallDir fetch origin $Branch
  git -C $InstallDir pull --ff-only origin $Branch
} else {
  git clone --branch $Branch --depth 1 $RepoUrl $InstallDir
}

$CmdWrapper = "@echo off`r`nnode `"$InstallDir\bin\agentic-patches.mjs`" %*`r`n"
Set-Content -Path (Join-Path $BinDir "agentic-patches.cmd") -Value $CmdWrapper -Encoding ASCII

$UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (-not $UserPath) { $UserPath = "" }
if ($UserPath -notlike "*$BinDir*") {
  [Environment]::SetEnvironmentVariable("Path", ($UserPath.TrimEnd(";") + ";" + $BinDir).TrimStart(";"), "User")
}

node (Join-Path $InstallDir "bin\agentic-patches.mjs") apply
Write-Host "Installed agentic-patches to $InstallDir (CLI: $BinDir\agentic-patches.cmd)"
