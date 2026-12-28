#Requires -Version 5
<#
.SYNOPSIS
  Kunai installer for Windows — binary-first, channel-aware.
.EXAMPLE
  irm https://kunai.kitsunekode.in/install.ps1 | iex
.EXAMPLE
  .\install.ps1 -Method binary -Version 1.2.3
.DESCRIPTION
  Installs Kunai only. After install, use `kunai upgrade` and `kunai uninstall`.
#>
[CmdletBinding()]
param(
  [ValidateSet('binary', 'npm', 'bun', 'source')]
  [string]$Method = $(if ($env:KUNAI_INSTALL_METHOD) { $env:KUNAI_INSTALL_METHOD } else { 'binary' }),
  [string]$Version = $(if ($env:KUNAI_INSTALL_VERSION) { $env:KUNAI_INSTALL_VERSION } else { 'latest' }),
  # `irm ... | iex` cannot pass parameters, so every switch also has an
  # environment fallback. Matched inline because a param default is evaluated
  # before any function in this file exists.
  [switch]$Yes = $([bool]($env:KUNAI_INSTALL_YES -match '^(?i:1|true|yes|y)$')),
  [switch]$DryRun = $([bool]($env:KUNAI_INSTALL_DRY_RUN -match '^(?i:1|true|yes|y)$')),
  # Parity with install.sh's --skip-deps. Installs Kunai and nothing else, which
  # is what automated environments want: winget can sit for minutes on package
  # downloads or agreement prompts, and a test asserting Kunai's own install has
  # no business waiting for it. Also skips the portable yt-dlp and
  # curl-impersonate helpers the Windows binary path otherwise drops into
  # Kunai's data dir.
  [switch]$SkipDeps = $([bool]($env:KUNAI_SKIP_DEPS -match '^(?i:1|true|yes|y)$')),
  # Useful for managed/test environments that own PATH themselves. Without
  # this seam an otherwise sandboxed installer still writes HKCU\Environment.
  [switch]$SkipPathUpdate = $([bool]($env:KUNAI_SKIP_PATH_UPDATE -match '^(?i:1|true|yes|y)$'))
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Net.Http

# $IsWindows is an automatic variable in PowerShell 6+ only. Windows PowerShell
# 5.1 does not define it and runs nowhere else, so its absence implies Windows.
$OnWindows = if ($null -eq $IsWindows) { $true } else { $IsWindows }

$DlBase = if ($env:KUNAI_DL_BASE) { $env:KUNAI_DL_BASE } else { 'https://github.com/KitsuneKode/kunai/releases' }
$ReleasesApi = if ($env:KUNAI_RELEASES_API) { $env:KUNAI_RELEASES_API } else { 'https://api.github.com/repos/KitsuneKode/kunai/releases/latest' }
$Package = '@kitsunekode/kunai'
# KUNAI_CONFIG_DIR names a dedicated Kunai profile root — <root>\config,
# <root>\data, <root>\cache, <root>\bin — not a config directory, matching the
# CLI's own layout under the same variable. The checks below mirror
# checkDesktopProfile in packages/storage/src/paths.ts: a set value that is
# not absolute (or uses a namespace/ADS/dot-space spelling on Windows) is a
# configuration error, not a fallthrough.
$comparison = if ($OnWindows) { [StringComparison]::OrdinalIgnoreCase } else { [StringComparison]::Ordinal }
function Test-ContainsPath([string]$Parent, [string]$Child) {
  # Child equals Parent or sits beneath it — component-wise, on the target's
  # separator and case convention.
  $p = $Parent.TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar)
  if ([string]::Equals($p, $Child, $script:comparison)) { return $true }
  return $Child.StartsWith("$p$([IO.Path]::DirectorySeparatorChar)", $script:comparison)
}
function Get-ExistingItem([string]$Path) {
  # The item at Path, or $null when it does not exist — any other access
  # failure propagates instead of masquerading as "absent".
  try {
    return Get-Item -LiteralPath $Path -Force -ErrorAction Stop
  }
  catch [System.Management.Automation.ItemNotFoundException] {
    return $null
  }
}

# Every dedicated-profile refusal uses one exit status so wrappers and tests
# can distinguish configuration rejection from a generic installer failure.
function Stop-ProfileInstall([string]$Message) {
  [Console]::Error.WriteLine($Message)
  exit 2
}

function Get-PhysicalPath([string]$Path, [int]$LinkDepth = 0) {
  # Root-down traversal: resolve the symlink at every component, not just the
  # first existing ancestor — an ancestor search alone misses a link between
  # two absent levels. Reparse points are followed (bounded at 40) so the
  # containment checks below compare real locations; anything unresolvable is
  # a fail-closed refusal.
  $root = [IO.Path]::GetPathRoot($Path)
  $resolved = $root
  # On Unix a backslash is a valid filename character — only '/' separates.
  $parts = if ($OnWindows) {
    $Path.Substring($root.Length) -split '[\\/]'
  } else {
    $Path.Substring($root.Length) -split '/'
  }
  foreach ($part in $parts) {
    if ($part -eq '') { continue }
    $next = [IO.Path]::Combine($resolved, $part)
    $item = Get-ExistingItem $next
    if ($null -eq $item) { $resolved = $next; continue }
    if (-not ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      $resolved = $item.FullName
      continue
    }
    $target = [string]$item.LinkTarget
    if (-not $target) { $target = [string](@($item.Target)[0]) }
    if (-not $target -or $LinkDepth -ge 40) {
      Stop-ProfileInstall "KUNAI_CONFIG_DIR=$profileEnv crosses an unresolvable reparse point at $next while resolving $Path"
    }
    if ($OnWindows -and $target -match '^(?:\\\\[?.]\\|\\\?\?\\)') {
      # \\?\ and \??\ device-namespace prefixes: strip, then accept only the
      # supported drive-letter and UNC spellings — a real UNC target (\\server)
      # carries no prefix and must not be refused.
      $target = $target -replace '^(?:\\\\[?.]\\|\\\?\?\\)', ''
      if ($target -match '^UNC\\(.+)$') {
        $target = "\\$($Matches[1])"
      } elseif ($target -notmatch '^[A-Za-z]:[\\/]') {
        Stop-ProfileInstall "KUNAI_CONFIG_DIR=$profileEnv reparse target $target uses an unsupported device-namespace spelling while resolving $Path"
      }
    }
    if (-not [IO.Path]::IsPathRooted($target)) {
      $target = [IO.Path]::Combine($resolved, $target)
    }
    $resolved = Get-PhysicalPath ([IO.Path]::GetFullPath($target)) ($LinkDepth + 1)
  }
  return $resolved
}
$ProfileDir = $null
$profileEnv = [Environment]::GetEnvironmentVariable('KUNAI_CONFIG_DIR', 'Process')
if ($null -ne $profileEnv) {
  $isAbsolute = if ($OnWindows) { $profileEnv -match '^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)' } else { $profileEnv.StartsWith('/') }
  if (-not $isAbsolute -or $profileEnv -match '[\p{Cc}]') {
    Stop-ProfileInstall 'KUNAI_CONFIG_DIR must be an absolute path to a Kunai profile directory'
  }
  $ProfileDir = [IO.Path]::GetFullPath($profileEnv)
  # Trim trailing separators while keeping the filesystem root (PS 5.1 / .NET
  # Framework has no TrimEndingDirectorySeparator).
  $trimmed = $ProfileDir.TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar)
  $pathRoot = [IO.Path]::GetPathRoot($ProfileDir)
  $ProfileDir = if ($trimmed.Length -ge $pathRoot.Length) { $trimmed } else { $pathRoot }
  if ($OnWindows) {
    if ($ProfileDir -match '^\\\\[?.]\\' -or
      ($ProfileDir.Substring($pathRoot.Length) -split '[\\/]' | Where-Object { $_ -match '[: ]$|\.$' -or $_.Contains(':') })) {
      Stop-ProfileInstall "KUNAI_CONFIG_DIR=$profileEnv uses an unsupported path spelling"
    }
  }
  # A profile root at the filesystem root, at home, or above home would own
  # more than a Kunai profile.
  $homeDir = if ($env:USERPROFILE) { $env:USERPROFILE } else { $env:HOME }
  if ($ProfileDir -eq $pathRoot) {
    Stop-ProfileInstall "KUNAI_CONFIG_DIR=$profileEnv must not be the filesystem root"
  }
  if ($homeDir -and [IO.Path]::IsPathRooted($homeDir)) {
    if (Test-ContainsPath $ProfileDir ([IO.Path]::GetFullPath($homeDir))) {
      Stop-ProfileInstall "KUNAI_CONFIG_DIR=$profileEnv must not be a home directory or an ancestor of home"
    }
  }
  # Platform defaults are derived independently of the installer-only data/
  # cache overrides; a profile may not equal, contain, or sit inside any.
  $defaultRoots = @(
    (Join-Path $env:APPDATA 'kunai'),
    (Join-Path $env:LOCALAPPDATA 'kunai'),
    (Join-Path $env:LOCALAPPDATA 'kunai\cache'),
    (Join-Path ([IO.Path]::GetTempPath()) 'kunai')
  )
  foreach ($d in $defaultRoots) {
    $full = [IO.Path]::GetFullPath($d)
    if ((Test-ContainsPath $full $ProfileDir) -or (Test-ContainsPath $ProfileDir $full)) {
      Stop-ProfileInstall "KUNAI_CONFIG_DIR=$profileEnv overlaps a platform-default Kunai directory"
    }
  }
}
if ($ProfileDir) {
  # A profile owns its launcher directory outright — an explicit bin override
  # that names anything else would split the layout the CLI resolves from the
  # same variable.
  $BinDir = Join-Path $ProfileDir 'bin'
  $binEnv = [Environment]::GetEnvironmentVariable('KUNAI_BIN_DIR', 'Process')
  if ($null -ne $binEnv) {
    $binAbsolute = if ($OnWindows) { $binEnv -match '^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)' } else { $binEnv.StartsWith('/') }
    if (-not $binAbsolute -or
      -not [string]::Equals([IO.Path]::GetFullPath($binEnv).TrimEnd([IO.Path]::DirectorySeparatorChar), $BinDir, $comparison)) {
      Stop-ProfileInstall "KUNAI_BIN_DIR must equal the profile bin directory ($BinDir)"
    }
  }
}
else {
  $BinDir = if ($env:KUNAI_BIN_DIR) { $env:KUNAI_BIN_DIR } else { Join-Path $env:LOCALAPPDATA 'kunai\bin' }
}
if ($null -ne $ProfileDir) {
  # Explicit data/cache overrides may only name the derived profile dirs —
  # a differing one would split the layout the CLI resolves from the same
  # variable. An empty value counts as set.
  $DataDir = Join-Path $ProfileDir 'data'
  $dataEnv = [Environment]::GetEnvironmentVariable('KUNAI_DATA_DIR', 'Process')
  if ($null -ne $dataEnv -and
    (-not [IO.Path]::IsPathRooted($dataEnv) -or
     -not [string]::Equals([IO.Path]::GetFullPath($dataEnv).TrimEnd([IO.Path]::DirectorySeparatorChar), $DataDir, $comparison))) {
    Stop-ProfileInstall 'KUNAI_DATA_DIR must equal the profile data directory'
  }
}
else {
  $DataDir = if ($env:KUNAI_DATA_DIR) { $env:KUNAI_DATA_DIR } else { Join-Path $env:LOCALAPPDATA 'kunai' }
}
# Official yt-dlp Windows builds. `/latest/download` is a redirect GitHub
# serves for the current release; tests can point this at a local fixture.
$YtdlpReleaseBase = if ($env:KUNAI_YTDLP_RELEASE_BASE) {
  $env:KUNAI_YTDLP_RELEASE_BASE.TrimEnd('/')
} else {
  'https://github.com/yt-dlp/yt-dlp/releases/latest/download'
}
# Pinned to the same curl-impersonate release CI installs. Bump alongside
# `.github/actions/setup-curl-impersonate/action.yml`.
$CurlImpersonateVersion = if ($env:KUNAI_CURL_IMPERSONATE_VERSION) {
  $env:KUNAI_CURL_IMPERSONATE_VERSION
} else {
  'v2.2.1'
}
$CurlImpersonateWin64Digest = if ($env:KUNAI_CURL_IMPERSONATE_SHA256) {
  $env:KUNAI_CURL_IMPERSONATE_SHA256.ToLowerInvariant()
} else {
  'f7faa8c42b63b4a96245429e46956e11ae7d7076d60f65768c0018d3bb18d7e5'
}
$ConfigDir = if ($ProfileDir) { Join-Path $ProfileDir 'config' } else { Join-Path $env:APPDATA 'kunai' }
if ($null -ne $ProfileDir) {
  $CacheDir = Join-Path $ProfileDir 'cache'
  $cacheEnv = [Environment]::GetEnvironmentVariable('KUNAI_CACHE_DIR', 'Process')
  if ($null -ne $cacheEnv -and
    (-not [IO.Path]::IsPathRooted($cacheEnv) -or
     -not [string]::Equals([IO.Path]::GetFullPath($cacheEnv).TrimEnd([IO.Path]::DirectorySeparatorChar), $CacheDir, $comparison))) {
    Stop-ProfileInstall 'KUNAI_CACHE_DIR must equal the profile cache directory'
  }
}
else {
  # The default CLI data and cache roots share LOCALAPPDATA\kunai. Cleanup
  # must stay scoped to installer-owned staging children of that root.
  $CacheDir = if ($env:KUNAI_CACHE_DIR) { $env:KUNAI_CACHE_DIR } else { Join-Path $env:LOCALAPPDATA 'kunai' }
}
function Test-ProfileMarker {
  $marker = Join-Path $ProfileDir '.kunai-profile'
  $item = Get-ExistingItem $marker
  if ($null -eq $item -or $item.PSIsContainer -or
    ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return $false }
  # Exact byte comparison — ReadAllText would happily swallow a BOM.
  return [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($marker)) -ceq "kunai-profile-v1`n"
}

function Assert-ProfileFilesystem {
  if ($null -eq $ProfileDir) { return }
  # The root link itself is still refused outright before any resolution, and
  # the physical path is then compared against the containment matrix —
  # reparse ancestors alias the root somewhere else entirely.
  $rootItem = Get-ExistingItem $ProfileDir
  if ($null -ne $rootItem -and (-not $rootItem.PSIsContainer -or ($rootItem.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
    Stop-ProfileInstall "KUNAI_CONFIG_DIR=$profileEnv is not a regular directory"
  }
  $physical = Get-PhysicalPath $ProfileDir
  if ([string]::Equals($physical, [IO.Path]::GetPathRoot($physical), $comparison)) {
    Stop-ProfileInstall "KUNAI_CONFIG_DIR=$profileEnv must not be the filesystem root"
  }
  $homeDir = if ($env:USERPROFILE) { $env:USERPROFILE } else { $env:HOME }
  if ($homeDir -and [IO.Path]::IsPathRooted($homeDir) -and
    (Test-ContainsPath $physical (Get-PhysicalPath ([IO.Path]::GetFullPath($homeDir))))) {
    Stop-ProfileInstall "KUNAI_CONFIG_DIR=$profileEnv must not be a home directory or an ancestor of home"
  }
  foreach ($d in $script:defaultRoots) {
    $full = Get-PhysicalPath ([IO.Path]::GetFullPath($d))
    if ((Test-ContainsPath $full $physical) -or (Test-ContainsPath $physical $full)) {
      Stop-ProfileInstall "KUNAI_CONFIG_DIR=$profileEnv overlaps a platform-default Kunai directory"
    }
  }
  foreach ($child in 'config', 'data', 'cache', 'tmp', 'bin') {
    $item = Get-ExistingItem (Join-Path $ProfileDir $child)
    if ($null -ne $item -and (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
      Stop-ProfileInstall "KUNAI_CONFIG_DIR=$profileEnv has a non-directory or reparse point at $child"
    }
  }
  if (Test-ProfileMarker) { return }
  # An absent or empty root may be claimed on install; a nonempty unmarked
  # root belongs to something else and is refused even on dry-run. A listing
  # failure propagates — never claim a root we cannot inspect.
  if ($null -ne $rootItem -and
    (Get-ChildItem -LiteralPath $ProfileDir -Force -ErrorAction Stop | Select-Object -First 1)) {
    Stop-ProfileInstall "KUNAI_CONFIG_DIR=$profileEnv has no valid .kunai-profile ownership marker"
  }
}

# Claim an empty/absent profile root for a real install. Dry-run never writes.
function Assert-ProfileOwnership {
  if ($null -eq $ProfileDir) { return }
  Assert-ProfileFilesystem
  if (Test-ProfileMarker) { return }
  New-Item -ItemType Directory -Force -Path $ProfileDir | Out-Null
  $marker = Join-Path $ProfileDir '.kunai-profile'
  try {
    $stream = [IO.File]::Open($marker, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try {
      $bytes = [Text.Encoding]::ASCII.GetBytes("kunai-profile-v1`n")
      $stream.Write($bytes, 0, $bytes.Length)
    }
    finally { $stream.Dispose() }
  }
  catch [System.IO.IOException] {
    if (-not (Test-ProfileMarker)) { throw }
  }
}

function Write-ProfilePathHint {
  # A profile install never edits the persistent User PATH: the profile-local
  # wrapper binds its own profile, so only PATH convenience is needed.
  $binEscaped = $BinPath.Replace("'", "''")
  $dirEscaped = $BinDir.Replace("'", "''")
  Write-Info "Profile install: PATH was not changed. In this PowerShell session run:"
  Write-Info "  `$env:Path = '$dirEscaped;' + `$env:Path"
  Write-Info "  & '$binEscaped' upgrade"
}

$BinPath = Join-Path $BinDir $(if ($ProfileDir) { 'kunai.cmd' } else { 'kunai.exe' })
$VersionsDir = Join-Path $DataDir 'versions'
$LocksDir = Join-Path $DataDir 'locks'
$TransactionsDir = Join-Path $DataDir 'transactions'
$StagingRoot = Join-Path $CacheDir 'staging'

# Bounded download policy (mirrors DEFAULT_BINARY_DOWNLOAD_POLICY).
$DownloadConnectTimeoutSec = if ($env:KUNAI_DOWNLOAD_CONNECT_TIMEOUT) { [int]$env:KUNAI_DOWNLOAD_CONNECT_TIMEOUT } else { 15 }
$DownloadTotalSeconds = if ($env:KUNAI_DOWNLOAD_TOTAL_SECONDS) { [int]$env:KUNAI_DOWNLOAD_TOTAL_SECONDS } else { 300 }
$DownloadStallMs = if ($env:KUNAI_DOWNLOAD_STALL_MS) { [int]$env:KUNAI_DOWNLOAD_STALL_MS } else { 30000 }
$DownloadMaxBytes = if ($env:KUNAI_DOWNLOAD_MAX_BYTES) { [long]$env:KUNAI_DOWNLOAD_MAX_BYTES } else { 268435456 }
$DownloadArchiveMaxBytes = if ($env:KUNAI_DOWNLOAD_ARCHIVE_MAX_BYTES) { [long]$env:KUNAI_DOWNLOAD_ARCHIVE_MAX_BYTES } else { 67108864 }
$ExtractedBinaryMaxBytes = if ($env:KUNAI_EXTRACTED_BINARY_MAX_BYTES) { [long]$env:KUNAI_EXTRACTED_BINARY_MAX_BYTES } else { 134217728 }
$ReleasePublicKey = ''
$DownloadChecksumMaxBytes = if ($env:KUNAI_DOWNLOAD_CHECKSUM_MAX_BYTES) { [long]$env:KUNAI_DOWNLOAD_CHECKSUM_MAX_BYTES } else { 1048576 }
$DownloadMaxAttempts = if ($env:KUNAI_DOWNLOAD_MAX_ATTEMPTS) { [int]$env:KUNAI_DOWNLOAD_MAX_ATTEMPTS } else { 3 }
# Only the platform binary and its archive are worth a progress line; the two
# checksum manifests finish before a bar could render. Mirrors
# DOWNLOAD_PROGRESS_MIN_BYTES in install.sh.
$DownloadProgressMinBytes = if ($env:KUNAI_DOWNLOAD_PROGRESS_MIN_BYTES) { [long]$env:KUNAI_DOWNLOAD_PROGRESS_MIN_BYTES } else { 1048576 }
$DownloadRetryBaseMs = if ($env:KUNAI_DOWNLOAD_RETRY_BASE_MS) { [int]$env:KUNAI_DOWNLOAD_RETRY_BASE_MS } else { 1000 }
$ActivationLockTimeoutMs = if ($env:KUNAI_ACTIVATION_LOCK_TIMEOUT_MS) { [int]$env:KUNAI_ACTIVATION_LOCK_TIMEOUT_MS } else { 10000 }
$ActivationLockPollMs = if ($env:KUNAI_ACTIVATION_LOCK_POLL_MS) { [int]$env:KUNAI_ACTIVATION_LOCK_POLL_MS } else { 50 }
$ActivationLockCorruptGraceMs = if ($env:KUNAI_ACTIVATION_LOCK_CORRUPT_GRACE_MS) { [int]$env:KUNAI_ACTIVATION_LOCK_CORRUPT_GRACE_MS } else { 250 }
$ActivationLockTimeoutMs = [Math]::Max(0, $ActivationLockTimeoutMs)
$ActivationLockPollMs = [Math]::Max(1, $ActivationLockPollMs)
$ActivationLockCorruptGraceMs = [Math]::Max(0, $ActivationLockCorruptGraceMs)
$script:LastDownloadHttpStatus = $null

function Write-Utf8File([string]$Path, [string]$Content) {
  $encoding = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText($Path, $Content, $encoding)
}

function Write-Info($m) { Write-Host "-> $m" }
function Write-Warn($m) { Write-Host "! $m" -ForegroundColor Yellow }

# Kanna, in half blocks, for a person at a terminal that has colour. The blocks
# are spelled as numbers: Windows PowerShell 5 can misread them in a download.
function Write-Greeting([string]$Title, [string]$Line) {
  $pretty = $Host.UI.SupportsVirtualTerminal -and -not $env:NO_COLOR -and -not [Console]::IsOutputRedirected
  if (-not $pretty) {
    Write-Host $Title -ForegroundColor Cyan
    return
  }
  $rows = @(
    '.PP.......PP.', '.PCP.....PCP.',
    '.PCPPPPPPPCP.', 'PPPPPPPPPPPPP',
    'PPPEPPPPPEPPP', 'PPPEPPPPPEPPP',
    'PCCCCCECCCCCP', '.CCCCCCCCCCC.',
    '..PPCCCCCPP..', '.............'
  )
  $ink = @{ P = 211; C = 224; E = 235 }
  $esc = [char]27
  $upper = [char]0x2580
  $lower = [char]0x2584
  $beside = @('', "  $esc[1m$Title$esc[0m", "  $Line", '', '')
  Write-Host ''
  for ($y = 0; $y -lt $rows.Count; $y += 2) {
    $text = ''
    for ($x = 0; $x -lt $rows[$y].Length; $x++) {
      $above = [string]$rows[$y][$x]
      $below = [string]$rows[$y + 1][$x]
      if ($above -ne '.' -and $below -ne '.') { $text += "$esc[38;5;$($ink[$above]);48;5;$($ink[$below])m$upper$esc[0m" }
      elseif ($above -ne '.') { $text += "$esc[38;5;$($ink[$above])m$upper$esc[0m" }
      elseif ($below -ne '.') { $text += "$esc[38;5;$($ink[$below])m$lower$esc[0m" }
      else { $text += ' ' }
    }
    Write-Host ($text + $beside[$y / 2])
  }
}
function Test-Cmd($name) { [bool](Get-Command $name -ErrorAction SilentlyContinue) }
# Mirrors the CLI's own VLC discovery: PATH, then the default install roots.
function Test-VlcPresent {
  if (Test-Cmd 'vlc') { return $true }
  foreach ($root in @($env:ProgramFiles, ${env:ProgramFiles(x86)})) {
    if ($root -and (Test-Path (Join-Path $root 'VideoLAN\VLC\vlc.exe'))) { return $true }
  }
  return $false
}

function Test-CanonicalVersion([string]$Value) {
  return [bool]($Value -match '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$')
}

function Get-NormalizedVersion([string]$Value) {
  $trimmed = $Value.Trim()
  # Release tags are not all spelled `vX.Y.Z`. Changesets publishes package tags
  # as `@scope/name@X.Y.Z`, and a tag in that shape used to fail here as
  # "Invalid version" — which reads as a bad -Version argument rather than the
  # tag format it actually is. Take the version off the end of a package tag.
  if ($trimmed -match '^@?[^@]*@(?<ver>\d+\.\d+\.\d+)$') {
    $trimmed = $Matches['ver']
  }
  if ($trimmed.StartsWith('v') -or $trimmed.StartsWith('V')) {
    $trimmed = $trimmed.Substring(1)
  }
  if (-not (Test-CanonicalVersion $trimmed)) {
    throw "Invalid version: $Value (expected exact major.minor.patch)."
  }
  return $trimmed
}

function Read-KunaiPackageVersion([string]$PackageRoot, [switch]$SourceCheckout) {
  if ($SourceCheckout) {
    $cliRoot = Join-Path $PackageRoot 'apps/cli'
    $root = if (Test-Path -LiteralPath $cliRoot -PathType Container) { $cliRoot } else { $PackageRoot }
    $pkgJson = Join-Path $root 'package.json'
  }
  else {
    $pkgJson = Join-Path $PackageRoot (Join-Path $Package 'package.json')
  }
  if (Test-Path -LiteralPath $pkgJson) {
    try {
      $pkg = Get-Content -LiteralPath $pkgJson -Raw | ConvertFrom-Json
      if ($pkg.name -eq $Package -and $pkg.version) {
        return (Get-NormalizedVersion ([string]$pkg.version))
      }
    }
    catch { }
  }
  return $null
}

# Run a native command and return its first output line, or $null unless it
# exited 0.
#
# The exit code must be read before the output is piped anywhere. Reading
# $LASTEXITCODE off the end of a `| Select-Object -First 1` pipeline is not
# reliable: Select-Object stops the pipeline as soon as it has its item, and the
# native command's exit status is then never recorded — $LASTEXITCODE stays
# null, `-eq 0` is false, and a command that actually succeeded reads as failed.
function Get-FirstLineIfSucceeded([scriptblock]$Command) {
  $global:LASTEXITCODE = $null
  $output = & $Command
  $exitCode = $global:LASTEXITCODE
  if ($exitCode -ne 0) { return $null }
  $first = $output | Select-Object -First 1
  if (-not $first) { return $null }
  return ([string]$first).Trim()
}

function Resolve-InstalledPackageVersion([string]$InstallMethod) {
  if ($InstallMethod -eq 'npm') {
    $root = Get-FirstLineIfSucceeded { & npm root -g 2>$null }
    if ($root) {
      $version = Read-KunaiPackageVersion ([string]$root)
      if ($version) { return $version }
    }
  }
  elseif ($InstallMethod -eq 'bun') {
    $bunRoot = if ($env:BUN_INSTALL) { $env:BUN_INSTALL } else { Join-Path ([Environment]::GetFolderPath('UserProfile')) '.bun' }
    $bunGlobalDir = if ($env:BUN_INSTALL_GLOBAL_DIR) { $env:BUN_INSTALL_GLOBAL_DIR } else { Join-Path $bunRoot 'install\global' }
    $root = Join-Path $bunGlobalDir 'node_modules'
    $version = Read-KunaiPackageVersion $root
    if ($version) { return $version }
  }
  elseif ($InstallMethod -eq 'source') {
    $src = if ($env:KUNAI_SOURCE_DIR) { $env:KUNAI_SOURCE_DIR } else { Join-Path $env:LOCALAPPDATA 'kunai\src' }
    $version = Read-KunaiPackageVersion $src -SourceCheckout
    if ($version) { return $version }
  }
  throw "Could not resolve installed Kunai version from $InstallMethod-owned package metadata."
}

function Complete-PackageActiveVersion([string]$InstallMethod, [string]$Resolved) {
  if ($DryRun) {
    if ($Resolved -eq 'latest') { return 'dry-run' }
    return $Resolved
  }
  $observed = Resolve-InstalledPackageVersion $InstallMethod
  if ($Resolved -ne 'latest' -and $observed -ne $Resolved) {
    throw "Installed Kunai version $observed does not match requested $Resolved."
  }
  return $observed
}

# Resolve the absolute launcher path recorded in the manifest, mirroring
# resolve_owned_package_launcher in install.sh and inspectPackageInstall in
# apps/cli/src/services/update/run-install.ts. A bare "kunai" is not a path:
# anything later reading launcherPath would resolve it against the wrong root.
# On Windows npm shims live directly in the prefix, not in a bin/ subdirectory.
function Resolve-OwnedPackageLauncher([string]$InstallMethod) {
  if ($DryRun) { return 'kunai' }
  if ($InstallMethod -eq 'npm') {
    $prefix = Get-FirstLineIfSucceeded { & npm prefix -g 2>$null }
    if ($prefix) {
      return (Join-Path $prefix 'kunai.cmd')
    }
  }
  elseif ($InstallMethod -in @('bun', 'source')) {
    $bunRoot = if ($env:BUN_INSTALL) { $env:BUN_INSTALL } else { Join-Path ([Environment]::GetFolderPath('UserProfile')) '.bun' }
    $binDir = if ($env:BUN_INSTALL_BIN) { $env:BUN_INSTALL_BIN } else { Join-Path $bunRoot 'bin' }
    return (Join-Path $binDir 'kunai.exe')
  }
  throw "Could not resolve the $InstallMethod-owned Kunai launcher path."
}

function Get-IsoNow {
  return (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
}

# Kunai publishes 64-bit binaries only: Bun has no 32-bit compile target, so
# there is no x86 or 32-bit ARM build to fall back to. This used to return 'x64'
# for anything that was not arm64, which handed a 32-bit machine a binary it
# cannot load and reported the failure as a corrupt download. Name the real
# reason instead.
function Get-WindowsArch {
  $arch = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture
  switch ($arch) {
    ([System.Runtime.InteropServices.Architecture]::X64) { return 'x64' }
    ([System.Runtime.InteropServices.Architecture]::Arm64) { return 'arm64' }
  }
  throw "Unsupported architecture: $arch. Kunai ships 64-bit builds only (x64, arm64). Install from source with Bun instead: https://github.com/KitsuneKode/kunai#install"
}

function Get-ReleaseAssetName {
  param([string]$Arch = (Get-WindowsArch))
  if ($Arch -eq 'arm64') { return 'kunai-windows-arm64.exe' }
  return 'kunai-windows-x64.exe'
}

function Resolve-PublishedVersion {
  if ($DryRun -and $Version -eq 'latest') { return 'dry-run' }
  if ($Version -ne 'latest') { return (Get-NormalizedVersion $Version) }
  $release = Invoke-RestMethod -Uri $ReleasesApi -Headers @{ 'user-agent' = 'kunai-installer' } -TimeoutSec 30
  $tag = [string]$release.tag_name
  return (Get-NormalizedVersion $tag)
}

function Test-TruthyEnv([string]$Value) {
  if (-not $Value) { return $false }
  return @('1', 'true', 'yes') -contains $Value.Trim().ToLowerInvariant()
}

# One request for a release marker after a successful install: install.marker
# when nothing was installed before, update.marker when this replaced another
# version. GitHub's download counts for them are how installs are told apart
# from updates; Kunai receives nothing, and the request goes to the host that
# just served the binary. Best effort only: no retry, a short timeout, every
# failure ignored and silent. DO_NOT_TRACK, CI and KUNAI_NO_MARKER each turn it off.
#
# Opt-in, like Kunai's usage ping: nothing is fetched unless config.json already
# says "analytics": "enabled" with the consent notice recorded, the same reading
# the app makes. A first install has no config, so it is never counted.
function Test-AnalyticsConsented {
  $cfg = Join-Path $ConfigDir 'config.json'
  if (-not (Test-Path -LiteralPath $cfg -PathType Leaf)) { return $false }
  try { $doc = Get-Content -LiteralPath $cfg -Raw | ConvertFrom-Json } catch { return $false }
  return ($doc.analytics -eq 'enabled') -and ($doc.analyticsNoticeShown -is [bool])
}

function Send-ReleaseMarker([string]$Base, [string]$Previous, [string]$Installed) {
  if ((Test-TruthyEnv $env:DO_NOT_TRACK) -or (Test-TruthyEnv $env:CI) -or (Test-TruthyEnv $env:KUNAI_NO_MARKER)) {
    return
  }
  if (-not (Test-AnalyticsConsented)) { return }
  if (-not $Previous) { $marker = 'install.marker' }
  elseif ($Previous -ne $Installed) { $marker = 'update.marker' }
  # Reinstalling the active version is neither a new install nor an update.
  else { return }
  $client = $null
  try {
    $client = [System.Net.Http.HttpClient]::new()
    $client.Timeout = [TimeSpan]::FromSeconds(3)
    $client.DefaultRequestHeaders.TryAddWithoutValidation('User-Agent', 'kunai-installer') | Out-Null
    $response = $client.GetAsync("$Base/$marker", [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
    $response.Dispose()
  }
  catch { }
  finally {
    if ($null -ne $client) { $client.Dispose() }
  }
}

function Test-RetryableHttpStatus([int]$Status) {
  return ($Status -eq 408 -or $Status -eq 429 -or $Status -ge 500)
}

# Render a byte count the way a person reads it. Invariant culture so a German
# host still prints 1.0 MiB rather than 1,0 MiB — the bash installer never
# localises this line.
function Format-ByteSize {
  param([Parameter(Mandatory)][long]$Bytes)

  $invariant = [System.Globalization.CultureInfo]::InvariantCulture
  if ($Bytes -ge 1048576) {
    return (([Math]::Round($Bytes / 1048576, 1)).ToString('0.0', $invariant) + ' MiB')
  }
  if ($Bytes -ge 1024) {
    return (([Math]::Round($Bytes / 1024, 1)).ToString('0.0', $invariant) + ' KiB')
  }
  return "$Bytes B"
}

# One `r-updated line: name, size, rate, elapsed, bar, percent.
#
#   kunai-windows-x64.zip   38.9 MiB   10.5 MiB/s 00:08 [####################] 100%
#
# Parity with install.sh. Only ever drawn to a console — a redirected host keeps
# the single quiet line the installer has always printed, rather than thousands
# of carriage returns in a log.
function Write-DownloadProgress {
  param(
    [Parameter(Mandatory)][string]$Label,
    [Parameter(Mandatory)][long]$Received,
    [long]$Total = 0,
    [Parameter(Mandatory)][double]$Seconds
  )

  $rate = if ($Seconds -gt 0) { [long]($Received / $Seconds) } else { [long]0 }
  $mins = [int][Math]::Floor($Seconds / 60)
  $secs = [int]($Seconds % 60)
  $name = if ($Label.Length -gt 22) { $Label.Substring(0, 22) } else { $Label.PadRight(22) }
  $mark = if ($env:NO_MOTION -or $env:KUNAI_REDUCED_MOTION -or ($Total -gt 0 -and $Received -ge $Total)) { ' ' } else { '|/-\'[[int][Math]::Floor($Seconds * 5) % 4] }
  $size = Format-ByteSize $Received
  $line = '{5} {0} {1,9} {2,9}/s {3:00}:{4:00}' -f $name, $size, (Format-ByteSize $rate), $mins, $secs, $mark

  if ($Total -gt 0) {
    $percent = [Math]::Min(100, [int](($Received * 100) / $Total))
    $filled = [int](($percent * 20) / 100)
    $bar = ('#' * $filled) + ('-' * (20 - $filled))
    $line += (' [{0}] {1,3}%' -f $bar, $percent)
  }

  $width = 80
  try { if ($Host.UI.RawUI.WindowSize.Width -gt 40) { $width = [Math]::Min(100, $Host.UI.RawUI.WindowSize.Width) } } catch { $width = 80 }
  if ($line.Length -gt $width -and $Total -gt 0) {
    $line = '{0} {1} [{2}] {3,3}%' -f $mark, $size, $bar, $percent
  }
  if ($line.Length -gt $width) { $line = $line.Substring(0, $width) }
  [Console]::Write("`r" + $line.PadRight($width))
}

# Wipe the progress line so a following error starts on a clean row.
function Clear-DownloadProgress {
  $width = 80
  try { if ($Host.UI.RawUI.WindowSize.Width -gt 40) { $width = [Math]::Min(100, $Host.UI.RawUI.WindowSize.Width) } } catch { $width = 80 }
  [Console]::Write("`r" + (' ' * $width) + "`r")
}

function Invoke-BoundedDownload {
  param(
    [Parameter(Mandatory = $true)][string]$Url,
    [Parameter(Mandatory = $true)][string]$DestinationPath,
    [Parameter(Mandatory = $true)][long]$MaxBytes,
    [string]$Label = 'download'
  )

  $script:LastDownloadHttpStatus = $null
  $started = [DateTime]::UtcNow
  $attempt = 1
  while ($attempt -le $DownloadMaxAttempts) {
    $elapsed = ([DateTime]::UtcNow - $started).TotalSeconds
    $remainingSec = [Math]::Max(0, $DownloadTotalSeconds - [int][Math]::Floor($elapsed))
    if ($remainingSec -le 0) {
      throw "Download total deadline exceeded for $Label."
    }

    if (Test-Path -LiteralPath $DestinationPath) {
      Remove-Item -LiteralPath $DestinationPath -Force -ErrorAction SilentlyContinue
    }

    $handler = [System.Net.Http.HttpClientHandler]::new()
    $client = [System.Net.Http.HttpClient]::new($handler)
    $client.Timeout = [TimeSpan]::FromSeconds([Math]::Max($remainingSec, 1))
    $cts = [System.Threading.CancellationTokenSource]::new([TimeSpan]::FromSeconds([Math]::Max($remainingSec, 1)))

    try {
      $request = [System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::Get, $Url)
      $request.Headers.TryAddWithoutValidation('User-Agent', 'kunai-installer') | Out-Null
      $response = $client.SendAsync(
        $request,
        [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead,
        $cts.Token
      ).GetAwaiter().GetResult()

      $status = [int]$response.StatusCode
      $script:LastDownloadHttpStatus = $status
      if ($status -lt 200 -or $status -ge 300) {
        if ((Test-RetryableHttpStatus $status) -and $attempt -lt $DownloadMaxAttempts) {
          Write-Info "Retrying $Label (attempt $($attempt + 1)/$DownloadMaxAttempts) after HTTP $status..."
          Start-Sleep -Milliseconds ($DownloadRetryBaseMs * $attempt)
          $attempt++
          continue
        }
        throw "Download failed for $Label with HTTP $status."
      }

      if ($null -ne $response.Content.Headers.ContentLength -and $response.Content.Headers.ContentLength -gt $MaxBytes) {
        throw "Download for $Label exceeds max size ($($response.Content.Headers.ContentLength) > $MaxBytes)."
      }

      $stream = $response.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
      $outStream = [System.IO.File]::Open(
        $DestinationPath,
        [System.IO.FileMode]::Create,
        [System.IO.FileAccess]::Write,
        [System.IO.FileShare]::None
      )
      try {
        $buffer = New-Object byte[] 8192
        $total = [long]0
        # The response already carries the size, so unlike the bash installer
        # this needs no extra HEAD request to draw a bar.
        $expected = [long]0
        if ($null -ne $response.Content.Headers.ContentLength) {
          $expected = [long]$response.Content.Headers.ContentLength
        }
        # A progress line is for a payload on a console. The two checksum
        # manifests are a few hundred bytes and finish before a bar could
        # render, and their cap is the natural boundary.
        $showProgress = (-not [Console]::IsOutputRedirected) -and ($MaxBytes -gt $DownloadProgressMinBytes) -and ($env:TERM -ne "dumb") -and ($env:INK_SCREEN_READER -ne "true") -and ($env:KUNAI_PLAIN -notmatch "^(1|true|yes|on)$")
        $progressStarted = [DateTime]::UtcNow
        $lastDraw = [DateTime]::MinValue
        $wait = [System.Diagnostics.Stopwatch]::new()
        while ($true) {
          $readTask = $stream.ReadAsync($buffer, 0, $buffer.Length, $cts.Token)
          $wait.Restart()
          $left = $DownloadStallMs
          while (-not $readTask.Wait([int][Math]::Min([long]200, [long]$left), $cts.Token)) {
            $left = $DownloadStallMs - $wait.ElapsedMilliseconds
            if ($left -le 0) {
              throw "Download stalled for $Label (no progress within ${DownloadStallMs}ms)."
            }
            if ($showProgress) {
              Write-DownloadProgress -Label $Label -Received $total -Total $expected -Seconds ([DateTime]::UtcNow - $progressStarted).TotalSeconds
              $lastDraw = [DateTime]::UtcNow
            }
          }
          $read = $readTask.Result
          if ($read -le 0) { break }
          $total += $read
          if ($total -gt $MaxBytes) {
            throw "Download for $Label exceeds max size ($total > $MaxBytes)."
          }
          $outStream.Write($buffer, 0, $read)
          if ($showProgress -and ([DateTime]::UtcNow - $lastDraw).TotalMilliseconds -ge 200) {
            Write-DownloadProgress -Label $Label -Received $total -Total $expected `
              -Seconds ([DateTime]::UtcNow - $progressStarted).TotalSeconds
            $lastDraw = [DateTime]::UtcNow
          }
        }
        if ($total -le 0) {
          if ($showProgress) { Clear-DownloadProgress }
          throw "Downloaded asset $Label is empty; the release is incomplete."
        }
        if ($showProgress) {
          # Only a transfer that finished earns a final frame; the failure
          # paths below clear the line so the error starts on a clean row.
          Write-DownloadProgress -Label $Label -Received $total -Total $expected `
            -Seconds ([DateTime]::UtcNow - $progressStarted).TotalSeconds
          [Console]::Write("`n")
        }
        return
      }
      finally {
        $outStream.Dispose()
        $stream.Dispose()
        $response.Dispose()
      }
    }
    catch {
      if (-not [Console]::IsOutputRedirected) { Clear-DownloadProgress }
      if (Test-Path -LiteralPath $DestinationPath) {
        Remove-Item -LiteralPath $DestinationPath -Force -ErrorAction SilentlyContinue
      }
      $msg = $_.Exception.Message
      $retryable = $msg -match 'stall|timeout|network|temporarily|HTTP 5|HTTP 408|HTTP 429' -or
        ($_.Exception -is [System.Net.Http.HttpRequestException])
      if ($retryable -and $attempt -lt $DownloadMaxAttempts -and $msg -notmatch 'empty|exceeds max size|HTTP 404|HTTP 4[0-9][0-9]') {
        if ($msg -match 'HTTP (4\d\d)' -and -not (Test-RetryableHttpStatus ([int]$Matches[1]))) {
          throw
        }
        Write-Info "Retrying $Label (attempt $($attempt + 1)/$DownloadMaxAttempts)..."
        Start-Sleep -Milliseconds ($DownloadRetryBaseMs * $attempt)
        $attempt++
        continue
      }
      throw
    }
    finally {
      $cts.Dispose()
      $client.Dispose()
      $handler.Dispose()
    }
  }
  throw "Download failed for $Label after $DownloadMaxAttempts attempts."
}

# Run a native tool and read its exit code from the process object. Neither
# $LASTEXITCODE after a pipeline nor native stderr under
# ErrorActionPreference=Stop behaves the same on Windows PowerShell 5.1 and
# pwsh 7, so signature checks never go through either.
function Invoke-CapturedProcess([string]$Path, [string[]]$Arguments) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $Path
  $psi.Arguments = ($Arguments | ForEach-Object { '"' + $_ + '"' }) -join ' '
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true
  $process = [System.Diagnostics.Process]::Start($psi)
  $stdout = $process.StandardOutput.ReadToEndAsync()
  $stderr = $process.StandardError.ReadToEnd()
  $process.WaitForExit()
  return [pscustomobject]@{ ExitCode = $process.ExitCode; Stdout = $stdout.Result; Stderr = $stderr }
}

function Test-NativeBinaryStartup([string]$Path) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $Path
  $psi.Arguments = '--version'
  $psi.UseShellExecute = $false
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true
  $psi.EnvironmentVariables['DO_NOT_TRACK'] = '1'
  $psi.EnvironmentVariables['CI'] = '1'
  $process = [System.Diagnostics.Process]::Start($psi)
  try {
    $process.StandardInput.Close()
    $stdout = $process.StandardOutput.ReadToEndAsync()
    $stderr = $process.StandardError.ReadToEndAsync()
    if (-not $process.WaitForExit(10000)) {
      try { $process.Kill() } catch [InvalidOperationException] { }
      throw 'The Kunai version check exceeded 10 seconds.'
    }
    if ($process.ExitCode -ne 0) {
      throw ("Kunai version check exited with 0x{0:X8}. {1}{2}" -f $process.ExitCode, $stdout.Result, $stderr.Result)
    }
  }
  finally {
    $process.Dispose()
  }
}

# True when $Candidate can verify raw Ed25519 (`pkeyutl -rawin`, OpenSSL 3+).
# Match an option line, not any mention: LibreSSL rejects "-rawin" by name.
function Test-OpenSslRawIn([string]$Candidate) {
  if (-not $Candidate -or -not (Test-Path -LiteralPath $Candidate -PathType Leaf)) { return $false }
  try { $help = Invoke-CapturedProcess $Candidate @('pkeyutl', '-help') }
  catch { return $false }
  return (($help.Stdout + "`n" + $help.Stderr) -match '(?m)^\s*-rawin(\s|$)')
}

# The first OpenSSL 3. The PATH winner is not enough: macOS ships LibreSSL as
# /usr/bin/openssl and Homebrew installs OpenSSL 3 keg-only. Same probe on
# Windows, macOS and Linux. Bare `brew --prefix` is local; naming a formula can
# make brew fetch its API index over the network.
function Find-OpenSsl3 {
  foreach ($command in @(Get-Command openssl -CommandType Application -All -ErrorAction SilentlyContinue)) {
    if (Test-OpenSslRawIn $command.Source) { return $command.Source }
  }
  $candidates = @()
  $brew = Get-Command brew -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($brew) {
    $env:HOMEBREW_NO_AUTO_UPDATE = '1'
    try {
      $prefix = Invoke-CapturedProcess $brew.Source @('--prefix')
      if ($prefix.ExitCode -eq 0 -and $prefix.Stdout.Trim()) { $candidates += (Join-Path $prefix.Stdout.Trim() 'opt/openssl@3/bin/openssl') }
    }
    catch { }
  }
  $candidates += @('/opt/homebrew/opt/openssl@3/bin/openssl', '/usr/local/opt/openssl@3/bin/openssl')
  if ($env:ProgramFiles) { $candidates += (Join-Path $env:ProgramFiles 'Git/usr/bin/openssl.exe') }
  foreach ($candidate in $candidates) {
    if (Test-OpenSslRawIn $candidate) { return $candidate }
  }
  return $null
}

# The same Ed25519 check in plain .NET, for a computer without OpenSSL 3, which
# is every Windows PC without Git. Verifying uses only public data, so timing
# gives nothing away. Follows RFC 8032 section 5.1.7: S must be below the group
# order, and [S]B - [h]A must encode to exactly R.
# Keep in step with ED25519_VERIFY_PL in install.sh.
function Test-Ed25519Signature([byte[]]$Key, [byte[]]$Signature, [byte[]]$Message) {
  if ($Key.Length -ne 32 -or $Signature.Length -ne 64) { return $false }
  Add-Type -AssemblyName System.Numerics
  $big = [System.Numerics.BigInteger]
  $one = $big::One
  $p = $big::Pow(2, 255) - 19
  $l = $big::Parse('7237005577332262213973186563042994240857116359379907606001950938285454250989')
  $d = $big::Parse('37095705934669439343138083508754565189542113879843219016388785533085940283555')
  # A trailing zero byte keeps the little-endian number positive.
  $number = { param([byte[]]$Bytes) New-Object System.Numerics.BigInteger (, [byte[]]($Bytes + [byte]0)) }
  # Points are X, Y, Z, T. One formula adds and doubles, and it has no exceptions.
  $sum = {
    param($Q, $O)
    $a = $big::Remainder($big::Multiply($Q[1] - $Q[0] + $p, $O[1] - $O[0] + $p), $p)
    $b = $big::Remainder($big::Multiply($Q[1] + $Q[0], $O[1] + $O[0]), $p)
    $c = $big::Remainder($big::Multiply($big::Remainder($big::Multiply($Q[3], $O[3]), $p), $d + $d), $p)
    $e = $big::Remainder($big::Multiply($Q[2] + $Q[2], $O[2]), $p)
    $f = $b - $a + $p; $g = $e - $c + $p; $h = $e + $c; $i = $b + $a
    return , @($big::Remainder($big::Multiply($f, $g), $p), $big::Remainder($big::Multiply($h, $i), $p),
      $big::Remainder($big::Multiply($g, $h), $p), $big::Remainder($big::Multiply($f, $i), $p))
  }

  [byte[]]$r = $Signature[0..31]
  $s = & $number $Signature[32..63]
  if ($s.CompareTo($l) -ge 0) { return $false }

  [byte[]]$yBytes = $Key.Clone()
  $odd = $yBytes[31] -shr 7
  $yBytes[31] = $yBytes[31] -band 127
  $y = & $number $yBytes
  if ($y.CompareTo($p) -ge 0) { return $false }
  $yy = $big::Remainder($y * $y, $p)
  $xx = $big::Remainder(($yy - $one + $p) * $big::ModPow($d * $yy + $one, $p - 2, $p), $p)
  $x = $big::ModPow($xx, $big::Divide($p + 3, 8), $p)
  if (-not $big::Remainder($x * $x, $p).Equals($xx)) {
    $x = $big::Remainder($x * $big::ModPow(2, $big::Divide($p - 1, 4), $p), $p)
  }
  if (-not $big::Remainder($x * $x, $p).Equals($xx) -or ($x.IsZero -and $odd)) { return $false }
  if ([int](-not $x.IsEven) -ne $odd) { $x = $p - $x }

  $bx = $big::Parse('15112221349535400772501151409588531511454012693041857206046113283949847762202')
  $by = $big::Parse('46316835694926478169428394003475163141307993866256225615783033603165251855960')
  $base = @($bx, $by, $one, $big::Remainder($bx * $by, $p))
  $minusX = $p - $x
  $minusA = @($minusX, $y, $one, $big::Remainder($minusX * $y, $p))
  $both = & $sum $base $minusA

  $sha = [System.Security.Cryptography.SHA512]::Create()
  try { $digest = $sha.ComputeHash([byte[]]($r + $Key + $Message)) }
  finally { $sha.Dispose() }
  [byte[]]$hBytes = ($big::Remainder((& $number $digest), $l)).ToByteArray() + (New-Object byte[] 32)

  $total = @($big::Zero, $one, $one, $big::Zero)
  for ($bit = 255; $bit -ge 0; $bit--) {
    $total = & $sum $total $total
    $byte = $bit -shr 3
    $mask = 1 -shl ($bit -band 7)
    $useBase = [bool]($Signature[32 + $byte] -band $mask)
    $useKey = [bool]($hBytes[$byte] -band $mask)
    if ($useBase -and $useKey) { $total = & $sum $total $both }
    elseif ($useBase) { $total = & $sum $total $base }
    elseif ($useKey) { $total = & $sum $total $minusA }
  }

  $inverse = $big::ModPow($total[2], $p - 2, $p)
  $rx = $big::Remainder($total[0] * $inverse, $p)
  $ry = $big::Remainder($total[1] * $inverse, $p)
  [byte[]]$encoded = ($ry.ToByteArray() + (New-Object byte[] 32))[0..31]
  if (-not $rx.IsEven) { $encoded[31] = $encoded[31] -bor 128 }
  return [Convert]::ToBase64String($encoded) -ceq [Convert]::ToBase64String($r)
}

# Verify $Manifest against "$Url.sig" for release $ReleaseVersion. The signature
# covers a statement rebuilt here, never parsed from the download, so a signed
# manifest from another release or for the other manifest does not verify.
# Keep in step with releaseManifestStatement in
# apps/cli/src/services/update/checksum-signature.ts (format: RELEASING.md).
function Assert-ManifestSignature([string]$Url, [string]$Manifest, [string]$Name, [string]$ReleaseVersion) {
  if (-not $ReleasePublicKey) { return }
  Invoke-BoundedDownload -Url "$Url.sig" -DestinationPath "$Manifest.sig" -MaxBytes 64 -Label 'checksum signature'
  $digest = (Get-FileHash -LiteralPath $Manifest -Algorithm SHA256).Hash.ToLowerInvariant()
  $statement = [Text.Encoding]::ASCII.GetBytes("kunai-release-manifest v1`nversion: $ReleaseVersion`nfile: $Name`nsha256: $digest`n")
  $spki = [Convert]::FromBase64String($ReleasePublicKey)
  $opensslPath = Find-OpenSsl3
  if ($opensslPath) {
    [IO.File]::WriteAllBytes("$Manifest.statement", $statement)
    [IO.File]::WriteAllBytes("$Manifest.der", $spki)
    $result = Invoke-CapturedProcess $opensslPath @('pkeyutl', '-verify', '-pubin', '-keyform', 'DER', '-inkey', "$Manifest.der", '-rawin', '-in', "$Manifest.statement", '-sigfile', "$Manifest.sig")
    $valid = $result.ExitCode -eq 0
  }
  else {
    # An Ed25519 SPKI is a fixed 12-byte header and the 32-byte key.
    $valid = $spki.Length -eq 44 -and (Test-Ed25519Signature $spki[12..43] ([IO.File]::ReadAllBytes("$Manifest.sig")) $statement)
  }
  if (-not $valid) { throw "Checksum signature verification failed: $Name is not signed for v$ReleaseVersion." }
}

function Get-ChecksumEntry([string]$ManifestPath, [string]$AssetName) {
  $digests = @()
  foreach ($line in Get-Content -LiteralPath $ManifestPath) {
    if ($line -cmatch '^([0-9A-Fa-f]{64})\s{2}([^\s]+)$' -and $Matches[2] -ceq $AssetName) {
      $digests += $Matches[1].ToLowerInvariant()
      continue
    }
    if ($line -cmatch "\s$([regex]::Escape($AssetName))\s*$") {
      throw "Checksum manifest has a malformed entry for $AssetName."
    }
  }
  if ($digests.Count -ne 1) {
    throw "Checksum manifest must contain exactly one valid entry for $AssetName."
  }
  return [string]$digests[0]
}

function Get-ZipUInt16([System.IO.BinaryReader]$Reader, [long]$Offset) {
  $Reader.BaseStream.Position = $Offset
  return $Reader.ReadUInt16()
}

function Get-ZipUInt32([System.IO.BinaryReader]$Reader, [long]$Offset) {
  $Reader.BaseStream.Position = $Offset
  return $Reader.ReadUInt32()
}

function Get-ZipEntryName(
  [System.IO.BinaryReader]$Reader,
  [long]$Offset,
  [int]$Length
) {
  $Reader.BaseStream.Position = $Offset
  $bytes = $Reader.ReadBytes($Length)
  if ($bytes.Length -ne $Length) { throw 'Zip entry name is truncated.' }
  return [System.Text.Encoding]::UTF8.GetString($bytes)
}

function Assert-KunaiReleaseZipStructure(
  [string]$ArchivePath,
  [string]$ExpectedName
) {
  $stream = $null
  $reader = $null
  try {
    $stream = [System.IO.File]::Open(
      $ArchivePath,
      [System.IO.FileMode]::Open,
      [System.IO.FileAccess]::Read,
      [System.IO.FileShare]::Read
    )
    $reader = [System.IO.BinaryReader]::new($stream)
    $archiveLength = $stream.Length
    if ($archiveLength -lt 22) { throw 'Zip archive is truncated.' }

    $endOffset = $archiveLength - 22
    if ((Get-ZipUInt32 $reader $endOffset) -ne 0x06054b50) {
      throw 'Zip archive contains trailing data or is missing its end record.'
    }
    if ((Get-ZipUInt16 $reader ($endOffset + 20)) -ne 0) {
      throw 'Zip archive comments and trailing data are forbidden.'
    }
    if ((Get-ZipUInt16 $reader ($endOffset + 4)) -ne 0 -or
      (Get-ZipUInt16 $reader ($endOffset + 6)) -ne 0) {
      throw 'Multi-disk zip archives are forbidden.'
    }
    if ((Get-ZipUInt16 $reader ($endOffset + 8)) -ne 1 -or
      (Get-ZipUInt16 $reader ($endOffset + 10)) -ne 1) {
      throw 'Release archive must contain exactly one regular file.'
    }

    $centralSize = [long](Get-ZipUInt32 $reader ($endOffset + 12))
    $centralOffset = [long](Get-ZipUInt32 $reader ($endOffset + 16))
    if ($centralOffset -lt 30 -or $centralOffset + $centralSize -ne $endOffset) {
      throw 'Zip archive has invalid central directory bounds.'
    }
    if ((Get-ZipUInt32 $reader $centralOffset) -ne 0x02014b50) {
      throw 'Zip archive has an invalid central directory.'
    }

    $centralFlags = Get-ZipUInt16 $reader ($centralOffset + 8)
    $centralMethod = Get-ZipUInt16 $reader ($centralOffset + 10)
    $centralCrc = Get-ZipUInt32 $reader ($centralOffset + 16)
    $compressedSize = [long](Get-ZipUInt32 $reader ($centralOffset + 20))
    $binarySize = [long](Get-ZipUInt32 $reader ($centralOffset + 24))
    $centralNameLength = [int](Get-ZipUInt16 $reader ($centralOffset + 28))
    $centralExtraLength = [long](Get-ZipUInt16 $reader ($centralOffset + 30))
    $centralCommentLength = [long](Get-ZipUInt16 $reader ($centralOffset + 32))
    $localOffset = [long](Get-ZipUInt32 $reader ($centralOffset + 42))
    if ($centralOffset + 46 + $centralNameLength + $centralExtraLength +
      $centralCommentLength -ne $endOffset) {
      throw 'Zip central directory contains unexpected records.'
    }
    if ($localOffset -ne 0 -or (Get-ZipUInt32 $reader $localOffset) -ne 0x04034b50) {
      throw 'Zip archive contains an unsafe prefix or invalid local entry.'
    }

    $localFlags = Get-ZipUInt16 $reader ($localOffset + 6)
    $localMethod = Get-ZipUInt16 $reader ($localOffset + 8)
    $localCrc = Get-ZipUInt32 $reader ($localOffset + 14)
    $localCompressedSize = [long](Get-ZipUInt32 $reader ($localOffset + 18))
    $localBinarySize = [long](Get-ZipUInt32 $reader ($localOffset + 22))
    $localNameLength = [int](Get-ZipUInt16 $reader ($localOffset + 26))
    $localExtraLength = [long](Get-ZipUInt16 $reader ($localOffset + 28))
    if ($localFlags -ne $centralFlags -or $localMethod -ne $centralMethod -or
      $localCrc -ne $centralCrc -or $localCompressedSize -ne $compressedSize -or
      $localBinarySize -ne $binarySize) {
      throw 'Zip local entry does not match its central record.'
    }

    $localName = Get-ZipEntryName $reader ($localOffset + 30) $localNameLength
    $centralName = Get-ZipEntryName $reader ($centralOffset + 46) $centralNameLength
    if ($localName -cne $centralName -or $centralName -cne $ExpectedName) {
      throw "Archive contains unexpected entry '$localName'; expected '$ExpectedName'."
    }
    $bodyStart = $localOffset + 30 + $localNameLength + $localExtraLength
    if ($bodyStart + $compressedSize -ne $centralOffset) {
      throw 'Zip archive contains unexpected local records.'
    }
  }
  finally {
    if ($null -ne $reader) { $reader.Dispose() }
    elseif ($null -ne $stream) { $stream.Dispose() }
  }
  return [uint32]$centralCrc
}

function Expand-KunaiReleaseZip(
  [string]$ArchivePath,
  [string]$ExpectedName,
  [string]$DestinationPath
) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  if (-not ('KunaiInstallerCrc32' -as [type])) {
    Add-Type -TypeDefinition @'
using System;

public sealed class KunaiInstallerCrc32
{
    private static readonly uint[] Table = CreateTable();
    private uint value = UInt32.MaxValue;

    public void Append(byte[] buffer, int count)
    {
        if (buffer == null) throw new ArgumentNullException("buffer");
        if (count < 0 || count > buffer.Length) throw new ArgumentOutOfRangeException("count");
        for (int index = 0; index < count; index++)
        {
            value = (value >> 8) ^ Table[(value ^ buffer[index]) & 0xff];
        }
    }

    public uint Complete()
    {
        return value ^ UInt32.MaxValue;
    }

    private static uint[] CreateTable()
    {
        uint[] table = new uint[256];
        for (uint entry = 0; entry < table.Length; entry++)
        {
            uint remainder = entry;
            for (int bit = 0; bit < 8; bit++)
            {
                remainder = (remainder >> 1) ^ (0xedb88320u & (uint)-(int)(remainder & 1));
            }
            table[entry] = remainder;
        }
        return table;
    }
}
'@
  }
  $expectedCrc = Assert-KunaiReleaseZipStructure $ArchivePath $ExpectedName
  $zip = $null
  $input = $null
  $output = $null
  try {
    $zip = [System.IO.Compression.ZipFile]::OpenRead($ArchivePath)
    if ($zip.Entries.Count -ne 1) {
      throw 'Release archive must contain exactly one regular file.'
    }
    $entry = $zip.Entries[0]
    $name = [string]$entry.FullName
    if ([string]::IsNullOrEmpty($name) -or [System.IO.Path]::IsPathRooted($name) -or
      $name.Contains('/') -or $name.Contains('\') -or $name -in @('.', '..')) {
      throw "Archive contains an unsafe traversal or absolute-path entry: $name"
    }
    if ($name -cne $ExpectedName) {
      throw "Archive contains unexpected entry '$name'; expected '$ExpectedName'."
    }

    $attributes = [uint32]([int64]$entry.ExternalAttributes -band 0xffffffffL)
    $unixType = ($attributes -shr 16) -band 0xf000
    $dosAttributes = $attributes -band 0xffff
    if (($unixType -ne 0 -and $unixType -ne 0x8000) -or
      (($dosAttributes -band 0x410) -ne 0)) {
      throw 'Archive entry must be a regular file; symlink, directory, and reparse entries are forbidden.'
    }
    if ($entry.Length -le 0 -or $entry.Length -gt $ExtractedBinaryMaxBytes) {
      throw "Extracted binary size $($entry.Length) exceeds the $ExtractedBinaryMaxBytes byte budget."
    }
    if ($entry.CompressedLength -gt $DownloadArchiveMaxBytes) {
      throw "Compressed zip entry exceeds the $DownloadArchiveMaxBytes byte budget."
    }

    $input = $entry.Open()
    $output = [System.IO.File]::Open(
      $DestinationPath,
      [System.IO.FileMode]::CreateNew,
      [System.IO.FileAccess]::Write,
      [System.IO.FileShare]::None
    )
    $buffer = New-Object byte[] 8192
    $crc = New-Object KunaiInstallerCrc32
    $total = [long]0
    while ($true) {
      $read = $input.Read($buffer, 0, $buffer.Length)
      if ($read -le 0) { break }
      $total += $read
      if ($total -gt $ExtractedBinaryMaxBytes) {
        throw "Extracted binary exceeds the $ExtractedBinaryMaxBytes byte budget."
      }
      $crc.Append($buffer, $read)
      $output.Write($buffer, 0, $read)
    }
    if ($total -ne $entry.Length) {
      throw "Extracted binary size $total does not match the zip entry size $($entry.Length)."
    }
    $actualCrc = $crc.Complete()
    if ($actualCrc -ne $expectedCrc) {
      throw 'Extracted binary CRC does not match the zip entry CRC.'
    }
  }
  catch {
    if (Test-Path -LiteralPath $DestinationPath) {
      Remove-Item -LiteralPath $DestinationPath -Force -ErrorAction SilentlyContinue
    }
    throw
  }
  finally {
    if ($null -ne $output) { $output.Dispose() }
    if ($null -ne $input) { $input.Dispose() }
    if ($null -ne $zip) { $zip.Dispose() }
  }
}

function Write-Manifest(
  [string]$MethodName,
  [string]$Ver,
  [string]$Launcher,
  [string]$VersionPath = '',
  [string]$Target = '',
  [string]$Sha256 = '',
  [string]$PreviousVersion = '',
  [string]$ArtifactName = '',
  [long]$ArtifactSizeBytes = 0,
  [string]$ArtifactSourceUrl = '',
  [string]$ArchiveName = '',
  [string]$ArchiveSha256 = '',
  [long]$ArchiveSizeBytes = 0,
  [string]$ArchiveSourceUrl = ''
) {
  if ($DryRun) {
    Write-Info "[dry-run] would write schema-2 manifest ($MethodName) to $(Join-Path $ConfigDir 'install.json')"
    return
  }
  New-Item -ItemType Directory -Force -Path $ConfigDir | Out-Null
  $manifestPath = Join-Path $ConfigDir 'install.json'
  $now = Get-IsoNow
  $installedAt = $now
  if (Test-Path -LiteralPath $manifestPath) {
    try {
      $existing = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
      if ($existing.installedAt) { $installedAt = [string]$existing.installedAt }
    }
    catch { }
  }

  $managedPaths = @()
  if ($MethodName -eq 'binary') {
    $managedPaths = @($DataDir, $CacheDir)
  }

  $manifest = [ordered]@{
    schemaVersion     = 2
    method            = $MethodName
    activeVersion     = $Ver
    preferredChannel  = 'stable'
    launcherPath      = $Launcher
    managedPaths      = $managedPaths
    downloadBaseUrl   = $DlBase
    installedAt       = $installedAt
    updatedAt         = $now
  }
  if ($VersionPath) { $manifest.versionedPath = $VersionPath }
  if ($PreviousVersion) { $manifest.previousVersion = $PreviousVersion }
  if ($Target) { $manifest.target = $Target }
  if ($Sha256) { $manifest.artifactSha256 = $Sha256 }
  if ($ArtifactName) { $manifest.artifactName = $ArtifactName }
  if ($ArtifactSizeBytes -gt 0) { $manifest.artifactSizeBytes = $ArtifactSizeBytes }
  if ($ArtifactSourceUrl) { $manifest.artifactSourceUrl = $ArtifactSourceUrl }
  if ($ArchiveName) {
    $manifest.archiveName = $ArchiveName
    $manifest.archiveSha256 = $ArchiveSha256
    $manifest.archiveSizeBytes = $ArchiveSizeBytes
    $manifest.archiveSourceUrl = $ArchiveSourceUrl
  }

  $tmp = "$manifestPath.tmp-$PID"
  Write-Utf8File $tmp (($manifest | ConvertTo-Json -Depth 6) + "`n")
  Move-Item -Force -Path $tmp -Destination $manifestPath
}

function Invoke-WithManifestPublication([string]$Ver, [scriptblock]$Action) {
  if ($DryRun) { & $Action; return }
  $lockPath = Join-Path $LocksDir 'activation.lock'
  New-Item -ItemType Directory -Force -Path $LocksDir | Out-Null
  $ownerId = Acquire-ActivationLock $Ver $lockPath
  try {
    & $Action
  }
  finally {
    Release-ActivationLock $lockPath $ownerId
  }
}

function Write-VersionMetadata {
  param(
    [string]$Ver,
    [string]$Target,
    [string]$ArtifactName,
    [string]$Sha256,
    [long]$SizeBytes,
    [string]$SourceUrl,
    [string]$Path,
    [string]$ArchiveName = '',
    [string]$ArchiveSha256 = '',
    [long]$ArchiveSizeBytes = 0,
    [string]$ArchiveSourceUrl = ''
  )
  $meta = [ordered]@{
    schemaVersion   = 1
    version         = $Ver
    target          = $Target
    artifactName    = $ArtifactName
    artifactSha256  = $Sha256.ToLowerInvariant()
    sizeBytes       = $SizeBytes
    sourceUrl       = $SourceUrl
    verification    = 'release-checksum'
    installedAt     = (Get-IsoNow)
  }
  if ($ArchiveName) {
    $meta.archiveName = $ArchiveName
    $meta.archiveSha256 = $ArchiveSha256
    $meta.archiveSizeBytes = $ArchiveSizeBytes
    $meta.archiveSourceUrl = $ArchiveSourceUrl
  }
  $tmp = "$Path.tmp-$PID"
  New-Item -ItemType Directory -Force -Path (Split-Path $Path) | Out-Null
  Write-Utf8File $tmp (($meta | ConvertTo-Json -Depth 4) + "`n")
  Move-Item -Force -Path $tmp -Destination $Path
}

function Test-LifecycleLockActive([string]$LockPath) {
  $script:LifecycleHolderPid = $null
  $raw = try { Get-Content -LiteralPath $LockPath -Raw -ErrorAction Stop } catch { '' }
  $candidate = $null
  try { $candidate = $raw | ConvertFrom-Json } catch { $candidate = $null }
  $validPid = $null -ne $candidate -and
    ($candidate.pid -is [int] -or $candidate.pid -is [long]) -and [int64]$candidate.pid -gt 0
  $properties = if ($null -ne $candidate) { @($candidate.PSObject.Properties.Name) } else { @() }
  $modernIntent = $properties -contains 'schemaVersion' -or $properties -contains 'scope' -or
    $properties -contains 'hostname' -or $properties -contains 'processStartId'
  $validModern = $validPid -and $modernIntent -and
    [int64]$candidate.schemaVersion -eq 1 -and [string]$candidate.scope -eq 'lifecycle' -and
    $candidate.version -is [string] -and [string]$candidate.version -eq '0.0.0' -and
    $candidate.execPath -is [string] -and -not [string]::IsNullOrWhiteSpace([string]$candidate.execPath) -and
    $candidate.ownerId -is [string] -and -not [string]::IsNullOrWhiteSpace([string]$candidate.ownerId) -and
    $raw -match '"acquiredAt"\s*:\s*"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z"' -and
    $candidate.hostname -is [string] -and -not [string]::IsNullOrWhiteSpace([string]$candidate.hostname) -and
    ($properties -contains 'processStartId') -and
    ($null -eq $candidate.processStartId -or
      ($candidate.processStartId -is [string] -and
        -not [string]::IsNullOrWhiteSpace([string]$candidate.processStartId)))

  if (-not $validPid -or ($modernIntent -and -not $validModern)) {
    Start-Sleep -Milliseconds 250
    $reread = try { Get-Content -LiteralPath $LockPath -Raw -ErrorAction Stop } catch { '' }
    # A changing record is still being published. An unchanged invalid record
    # has exhausted its bounded grace and is abandoned crash residue.
    return $reread -ne $raw
  }

  $script:LifecycleHolderPid = [int]$candidate.pid
  if (-not $modernIntent) {
    return $null -ne (Get-Process -Id $script:LifecycleHolderPid -ErrorAction SilentlyContinue)
  }
  $ownerHost = ([string]$candidate.hostname).Trim().ToLowerInvariant()
  if ($ownerHost -ne (Get-ActivationLockHostname)) { return $true }
  $process = Get-Process -Id $script:LifecycleHolderPid -ErrorAction SilentlyContinue
  if ($null -eq $process) { return $false }
  if (-not [string]::IsNullOrWhiteSpace([string]$candidate.processStartId)) {
    $currentStart = Get-ActivationProcessStartId $script:LifecycleHolderPid
    if ($currentStart -and $currentStart -ne [string]$candidate.processStartId) { return $false }
  }
  return $true
}

function Acquire-VersionLock([string]$Ver, [string]$LockPath) {
  New-Item -ItemType Directory -Force -Path (Split-Path $LockPath) | Out-Null
  $lifecyclePath = Join-Path (Split-Path $LockPath) 'lifecycle.lock'
  $lifecycleGuardPath = "$DataDir.lifecycle.lock"
  foreach ($lifecycleCandidate in @($lifecycleGuardPath, $lifecyclePath)) {
    if (Test-Path -LiteralPath $lifecycleCandidate) {
      if (Test-LifecycleLockActive $lifecycleCandidate) {
        $detail = if ($null -ne $script:LifecycleHolderPid) { " by pid $($script:LifecycleHolderPid)" } else { '' }
        throw "Install lifecycle lock held$detail; uninstall is in progress"
      }
    }
  }
  if (Test-Path -LiteralPath $LockPath) {
    try {
      $existing = Get-Content -LiteralPath $LockPath -Raw | ConvertFrom-Json
      $holder = [int]$existing.pid
      if ($holder -gt 0) {
        try {
          Get-Process -Id $holder -ErrorAction Stop | Out-Null
          throw "Install lock held by pid $holder for version $Ver"
        }
        catch [System.Management.Automation.ProcessCommandException] { }
        catch {
          if ($_.Exception.Message -match 'held by pid') { throw }
        }
      }
    }
    catch {
      if ($_.Exception.Message -match 'held by pid') { throw }
    }
    Remove-Item -LiteralPath $LockPath -Force -ErrorAction SilentlyContinue
  }
  $content = @{
    pid        = $PID
    version    = $Ver
    execPath   = 'install.ps1'
    acquiredAt = (Get-IsoNow)
  }
  Write-Utf8File $LockPath (($content | ConvertTo-Json -Compress) + "`n")

  # Close the race with lifecycle acquisition before download or mutation.
  foreach ($lifecycleCandidate in @($lifecycleGuardPath, $lifecyclePath)) {
    if (Test-Path -LiteralPath $lifecycleCandidate) {
      if (Test-LifecycleLockActive $lifecycleCandidate) {
        Release-VersionLock $LockPath
        $detail = if ($null -ne $script:LifecycleHolderPid) { " by pid $($script:LifecycleHolderPid)" } else { '' }
        throw "Install lifecycle lock held$detail; uninstall is in progress"
      }
    }
  }
}

function Release-VersionLock([string]$LockPath) {
  if (-not (Test-Path -LiteralPath $LockPath)) { return }
  try {
    $existing = Get-Content -LiteralPath $LockPath -Raw | ConvertFrom-Json
    if ([int]$existing.pid -eq $PID) {
      Remove-Item -LiteralPath $LockPath -Force -ErrorAction SilentlyContinue
    }
  }
  catch {
    Remove-Item -LiteralPath $LockPath -Force -ErrorAction SilentlyContinue
  }
}

function Get-ActivationLockHostname {
  return ([System.Net.Dns]::GetHostName()).Trim().ToLowerInvariant()
}

function Get-ActivationProcessStartId([int]$ProcessId) {
  if ($ProcessId -le 0) { return $null }
  if ($OnWindows) {
    try {
      $process = Get-Process -Id $ProcessId -ErrorAction Stop
      return "windows-ticks:$($process.StartTime.ToUniversalTime().Ticks)"
    }
    catch { return $null }
  }
  if (Test-Path -LiteralPath "/proc/$ProcessId/stat" -PathType Leaf) {
    try {
      $stat = [System.IO.File]::ReadAllText("/proc/$ProcessId/stat")
      $close = $stat.LastIndexOf(') ')
      if ($close -lt 0) { return $null }
      $fields = $stat.Substring($close + 2).Trim() -split '\s+'
      if ($fields.Count -gt 19 -and $fields[19]) { return "linux-proc:$($fields[19])" }
    }
    catch { return $null }
  }
  if ($IsMacOS) {
    try {
      $value = (& ps -o lstart= -p $ProcessId 2>$null) -join ' '
      $value = ($value -replace '\s+', ' ').Trim()
      if ($value) { return "darwin-ps:$value" }
    }
    catch { return $null }
  }
  return $null
}

function Read-ActivationLockState([string]$LockPath) {
  if (-not (Test-Path -LiteralPath $LockPath -PathType Leaf)) { return $null }
  $raw = try { Get-Content -LiteralPath $LockPath -Raw } catch { '' }
  $content = $null
  try {
    $candidate = $raw | ConvertFrom-Json
    $hasProcessStart = $candidate.PSObject.Properties.Name -contains 'processStartId'
    $validProcessStart = $hasProcessStart -and (
      $null -eq $candidate.processStartId -or
      ($candidate.processStartId -is [string] -and
        -not [string]::IsNullOrWhiteSpace([string]$candidate.processStartId))
    )
    # PowerShell 7 converts ISO JSON strings to DateTime, so validate the wire
    # representation to keep corrupt-record semantics identical to Bash/TS.
    $validAcquiredAt = $raw -match '"acquiredAt"\s*:\s*"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z"'
    if (
      ($candidate.schemaVersion -is [int] -or $candidate.schemaVersion -is [long]) -and
      [int64]$candidate.schemaVersion -eq 1 -and
      $candidate.scope -is [string] -and
      [string]::Equals([string]$candidate.scope, 'activation', [StringComparison]::Ordinal) -and
      ($candidate.pid -is [int] -or $candidate.pid -is [long]) -and
      [int64]$candidate.pid -gt 0 -and
      $candidate.version -is [string] -and (Test-CanonicalVersion ([string]$candidate.version)) -and
      $candidate.execPath -is [string] -and -not [string]::IsNullOrWhiteSpace([string]$candidate.execPath) -and
      $candidate.ownerId -is [string] -and -not [string]::IsNullOrWhiteSpace([string]$candidate.ownerId) -and
      $validAcquiredAt -and
      $candidate.hostname -is [string] -and -not [string]::IsNullOrWhiteSpace([string]$candidate.hostname) -and
      $validProcessStart
    ) { $content = $candidate }
  }
  catch { $content = $null }
  return [pscustomobject]@{ Raw = $raw; Content = $content }
}

function Read-ActivationLock([string]$LockPath) {
  $state = Read-ActivationLockState $LockPath
  if ($null -eq $state) { return $null }
  return $state.Content
}

function Test-ActivationOwnerStale($Content) {
  if ([string]$Content.hostname -ne (Get-ActivationLockHostname)) { return $false }
  $process = Get-Process -Id ([int]$Content.pid) -ErrorAction SilentlyContinue
  if ($null -eq $process) { return $true }
  if (-not [string]::IsNullOrWhiteSpace([string]$Content.processStartId)) {
    $currentStart = if ($OnWindows) {
      "windows-ticks:$($process.StartTime.ToUniversalTime().Ticks)"
    }
    else {
      Get-ActivationProcessStartId ([int]$Content.pid)
    }
    if ($currentStart -and -not [string]::Equals(
        [string]$currentStart,
        [string]$Content.processStartId,
        [StringComparison]::Ordinal
      )) { return $true }
  }
  return $false
}

function Get-ActivationReclaimClaims([string]$LockPath) {
  $directory = Split-Path $LockPath
  $leaf = Split-Path $LockPath -Leaf
  $claims = [System.Collections.Generic.List[string]]::new()
  foreach ($filter in @("$leaf.reclaim-tmp.*", "$leaf.reclaim.*.tmp.*")) {
    foreach ($temp in @(Get-ChildItem -LiteralPath $directory -Filter $filter -File -ErrorAction SilentlyContinue)) {
      # Temp publications never participate in election. The second pattern
      # recovers crash residue written by older installers inside `.reclaim.*`.
      $tempState = Read-ActivationLockState $temp.FullName
      $reclaimable = if ($null -ne $tempState -and $null -ne $tempState.Content) {
        Test-ActivationOwnerStale $tempState.Content
      }
      else {
        ([DateTime]::UtcNow - $temp.LastWriteTimeUtc).TotalMilliseconds -ge $ActivationLockCorruptGraceMs
      }
      if ($reclaimable) {
        Remove-Item -LiteralPath $temp.FullName -Force -ErrorAction SilentlyContinue
      }
    }
  }
  foreach ($item in @(Get-ChildItem -LiteralPath $directory -Filter "$leaf.reclaim.*" -File -ErrorAction SilentlyContinue)) {
    $state = Read-ActivationLockState $item.FullName
    if ($null -ne $state -and $null -ne $state.Content -and
      ([DateTime]::UtcNow - $item.LastWriteTimeUtc).TotalMilliseconds -lt 1000) {
      $claims.Add($item.FullName)
      continue
    }
    if ($null -ne $state -and $null -ne $state.Content -and (Test-ActivationOwnerStale $state.Content)) {
      # Claim paths contain a GUID owner token and are never reused.
      Remove-Item -LiteralPath $item.FullName -Force -ErrorAction SilentlyContinue
      continue
    }
    $claims.Add($item.FullName)
  }
  return @($claims | Sort-Object)
}

function New-ActivationReclaimClaim([string]$LockPath, [string]$OwnerId, [byte[]]$Bytes) {
  $claimPath = "$LockPath.reclaim.$OwnerId"
  $tempPath = "$LockPath.reclaim-tmp.$OwnerId.$([Guid]::NewGuid().ToString('N'))"
  [System.IO.File]::WriteAllBytes($tempPath, $Bytes)
  try { [System.IO.File]::Move($tempPath, $claimPath) }
  catch {
    Remove-Item -LiteralPath $tempPath -Force -ErrorAction SilentlyContinue
    throw
  }
  return $claimPath
}

function Restore-ActivationQuarantine([string]$QuarantinePath, [string]$LockPath) {
  try {
    # Hard-link creation is exclusive and therefore cannot overwrite a newer
    # canonical owner that won after the quarantine rename.
    New-Item -ItemType HardLink -Path $LockPath -Target $QuarantinePath -ErrorAction Stop | Out-Null
    Remove-Item -LiteralPath $QuarantinePath -Force -ErrorAction SilentlyContinue
    return $true
  }
  catch {
    if (Test-Path -LiteralPath $LockPath) {
      # Preserve the quarantine for diagnostics when another owner already won.
      return $false
    }
    # With no canonical successor, fail closed rather than abandoning a valid
    # observed owner in quarantine and allowing activation to overlap it.
    throw
  }
}

function Move-ActivationLockToQuarantine(
  [string]$LockPath,
  [string]$ObservedRaw,
  [bool]$AllowCorrupt,
  [string]$OwnerId,
  [byte[]]$SuccessorBytes,
  [System.Diagnostics.Stopwatch]$Timer
) {
  if ($Timer.ElapsedMilliseconds -ge $ActivationLockTimeoutMs) { return $false }
  $quarantinePath = "$LockPath.quarantine.$OwnerId.$([Guid]::NewGuid().ToString('N'))"
  try { [System.IO.File]::Move($LockPath, $quarantinePath) }
  catch [System.IO.IOException] { return $false }

  $quarantined = Read-ActivationLockState $quarantinePath
  if ($null -eq $quarantined -or -not [string]::Equals(
      [string]$quarantined.Raw,
      $ObservedRaw,
      [StringComparison]::Ordinal
    )) {
    Restore-ActivationQuarantine $quarantinePath $LockPath | Out-Null
    return $false
  }
  if ($null -ne $quarantined.Content) {
    if (-not (Test-ActivationOwnerStale $quarantined.Content)) {
      Restore-ActivationQuarantine $quarantinePath $LockPath | Out-Null
      return $false
    }
  }
  elseif (-not $AllowCorrupt) {
    Restore-ActivationQuarantine $quarantinePath $LockPath | Out-Null
    return $false
  }
  if ($Timer.ElapsedMilliseconds -ge $ActivationLockTimeoutMs) {
    Restore-ActivationQuarantine $quarantinePath $LockPath | Out-Null
    return $false
  }
  for ($attempt = 0; $attempt -lt 20; $attempt++) {
    if ($Timer.ElapsedMilliseconds -ge $ActivationLockTimeoutMs) {
      Restore-ActivationQuarantine $quarantinePath $LockPath | Out-Null
      return $false
    }
    $stream = $null
    try {
      $stream = [System.IO.File]::Open(
        $LockPath,
        [System.IO.FileMode]::CreateNew,
        [System.IO.FileAccess]::Write,
        [System.IO.FileShare]::None
      )
      $stream.Write($SuccessorBytes, 0, $SuccessorBytes.Length)
      $stream.Flush()
      $stream.Dispose()
      Remove-Item -LiteralPath $quarantinePath -Force -ErrorAction Stop
      return $true
    }
    catch [System.IO.IOException] {
      if ($null -ne $stream) { $stream.Dispose() }
      $remaining = $ActivationLockTimeoutMs - $Timer.ElapsedMilliseconds
      if ($remaining -le 0) {
        Restore-ActivationQuarantine $quarantinePath $LockPath | Out-Null
        return $false
      }
      Start-Sleep -Milliseconds ([Math]::Min(1, $remaining))
    }
  }
  Restore-ActivationQuarantine $quarantinePath $LockPath | Out-Null
  return $false
}

function Invoke-ActivationReclaim(
  [string]$LockPath,
  [string]$ObservedRaw,
  [bool]$AllowCorrupt,
  [string]$OwnerId,
  [byte[]]$SuccessorBytes,
  [System.Diagnostics.Stopwatch]$Timer
) {
  if ($Timer.ElapsedMilliseconds -ge $ActivationLockTimeoutMs) { return $false }
  $claimPath = New-ActivationReclaimClaim $LockPath $OwnerId $SuccessorBytes
  try {
    $claims = @(Get-ActivationReclaimClaims $LockPath)
    if ($claims.Count -eq 0) { return $false }
    # FullName may expand a Windows 8.3 path that LockPath retained. Election is
    # scoped to one lock directory, so compare the unique token-owned leaf.
    $electedLeaf = [System.IO.Path]::GetFileName([string]$claims[0])
    $claimLeaf = [System.IO.Path]::GetFileName($claimPath)
    if (-not [string]::Equals($electedLeaf, $claimLeaf, [StringComparison]::Ordinal)) { return $false }
    $current = Read-ActivationLockState $LockPath
    if ($null -eq $current -or -not [string]::Equals(
        [string]$current.Raw,
        $ObservedRaw,
        [StringComparison]::Ordinal
      )) { return $false }
    return Move-ActivationLockToQuarantine $LockPath $ObservedRaw $AllowCorrupt $OwnerId $SuccessorBytes $Timer
  }
  finally {
    Remove-Item -LiteralPath $claimPath -Force -ErrorAction SilentlyContinue
  }
}

function Wait-ActivationLockPoll([System.Diagnostics.Stopwatch]$Timer) {
  $remaining = $ActivationLockTimeoutMs - $Timer.ElapsedMilliseconds
  if ($remaining -le 0) { return }
  Start-Sleep -Milliseconds ([Math]::Max(1, [Math]::Min($ActivationLockPollMs, $remaining)))
}

function Acquire-ActivationLock([string]$Ver, [string]$LockPath) {
  $timer = [System.Diagnostics.Stopwatch]::StartNew()
  New-Item -ItemType Directory -Force -Path (Split-Path $LockPath) | Out-Null
  $ownerId = "$PID-$([Guid]::NewGuid().ToString('N'))"
  $record = [ordered]@{
    schemaVersion = 1
    scope         = 'activation'
    pid           = $PID
    version       = $Ver
    execPath      = 'install.ps1'
    ownerId       = $ownerId
    acquiredAt    = (Get-IsoNow)
    hostname      = (Get-ActivationLockHostname)
    processStartId = (Get-ActivationProcessStartId $PID)
  }
  $bytes = (New-Object System.Text.UTF8Encoding $false).GetBytes((($record | ConvertTo-Json -Compress) + "`n"))
  $corruptRaw = $null
  $corruptSinceMs = 0L
  $holder = $null
  $attempted = $false

  while ($true) {
    if ($attempted -and $timer.ElapsedMilliseconds -ge $ActivationLockTimeoutMs) {
      $detail = if ($null -ne $holder) { " by pid $holder" } else { '' }
      throw "Activation lock held$detail while activating version $Ver"
    }
    $attempted = $true
    if (@(Get-ActivationReclaimClaims $LockPath).Count -gt 0) {
      if ($timer.ElapsedMilliseconds -ge $ActivationLockTimeoutMs) {
        throw "Activation reclamation is already in progress for version $Ver"
      }
      Wait-ActivationLockPoll $timer
      continue
    }
    $stream = $null
    try {
      $stream = [System.IO.File]::Open(
        $LockPath,
        [System.IO.FileMode]::CreateNew,
        [System.IO.FileAccess]::Write,
        [System.IO.FileShare]::None
      )
      $stream.Write($bytes, 0, $bytes.Length)
      $stream.Flush()
      $stream.Dispose()
      if (@(Get-ActivationReclaimClaims $LockPath).Count -eq 0) { return $ownerId }
      Release-ActivationLock $LockPath $ownerId
      continue
    }
    catch [System.IO.IOException] {
      if ($null -ne $stream) { $stream.Dispose() }
      if (-not (Test-Path -LiteralPath $LockPath)) {
        if ($timer.ElapsedMilliseconds -ge $ActivationLockTimeoutMs) {
          throw "Could not create activation lock at $LockPath"
        }
        New-Item -ItemType Directory -Force -Path (Split-Path $LockPath) | Out-Null
        Wait-ActivationLockPoll $timer
        continue
      }
    }

    $observed = Read-ActivationLockState $LockPath
    if ($null -eq $observed) {
      if ($timer.ElapsedMilliseconds -ge $ActivationLockTimeoutMs) {
        throw "Activation lock held while activating version $Ver"
      }
      Wait-ActivationLockPoll $timer
      continue
    }
    $content = $observed.Content
    if ($null -ne $content) {
      $corruptRaw = $null
      $corruptSinceMs = 0L
      $holder = [int]$content.pid
      if (Test-ActivationOwnerStale $content) {
        if (Invoke-ActivationReclaim $LockPath ([string]$observed.Raw) $false $ownerId $bytes $timer) {
          return $ownerId
        }
      }
    }
    else {
      $raw = [string]$observed.Raw
      if ($null -eq $corruptRaw -or -not [string]::Equals(
          $raw,
          [string]$corruptRaw,
          [StringComparison]::Ordinal
        )) {
        $corruptRaw = $raw
        $corruptSinceMs = $timer.ElapsedMilliseconds
        $holder = $null
      }
      elseif (($timer.ElapsedMilliseconds - $corruptSinceMs) -ge $ActivationLockCorruptGraceMs) {
        if (Invoke-ActivationReclaim $LockPath $raw $true $ownerId $bytes $timer) { return $ownerId }
        $corruptRaw = $null
        $corruptSinceMs = 0L
      }
    }

    if ($timer.ElapsedMilliseconds -ge $ActivationLockTimeoutMs) {
      $detail = if ($null -ne $holder) { " by pid $holder" } else { '' }
      throw "Activation lock held$detail while activating version $Ver"
    }
    Wait-ActivationLockPoll $timer
  }
}

function Release-ActivationLock([string]$LockPath, [string]$OwnerId) {
  if ([string]::IsNullOrWhiteSpace($OwnerId)) { return }
  $quarantinePath = "$LockPath.quarantine.$OwnerId.release.$([Guid]::NewGuid().ToString('N'))"
  try { [System.IO.File]::Move($LockPath, $quarantinePath) }
  catch [System.IO.IOException] { return }
  $moved = Read-ActivationLock $quarantinePath
  if ($null -ne $moved -and [string]::Equals(
      [string]$moved.ownerId,
      $OwnerId,
      [StringComparison]::Ordinal
    )) {
    Remove-Item -LiteralPath $quarantinePath -Force -ErrorAction SilentlyContinue
  }
  else {
    Restore-ActivationQuarantine $quarantinePath $LockPath | Out-Null
  }
}

function New-LauncherSnapshot([string]$LauncherPath) {
  $backup = "$LauncherPath.activation-backup.$PID"
  Remove-Item -LiteralPath $backup -Force -ErrorAction SilentlyContinue
  $exists = Test-Path -LiteralPath $LauncherPath -PathType Leaf
  if ($exists) { Copy-Item -Force -Path $LauncherPath -Destination $backup }
  return [pscustomobject]@{ Exists = $exists; BackupPath = $backup }
}

function Restore-LauncherSnapshot([string]$LauncherPath, $Snapshot) {
  if ($Snapshot.Exists) {
    Copy-Item -Force -Path $Snapshot.BackupPath -Destination $LauncherPath
  }
  else {
    Remove-Item -LiteralPath $LauncherPath -Force -ErrorAction SilentlyContinue
  }
}

function Remove-LauncherSnapshot($Snapshot) {
  if ($null -ne $Snapshot) {
    Remove-Item -LiteralPath $Snapshot.BackupPath -Force -ErrorAction SilentlyContinue
  }
}

function Begin-InstallTransaction([string]$Id, [string]$Kind, [string]$Ver, [string]$Staging, [string]$Path) {
  New-Item -ItemType Directory -Force -Path (Split-Path $Path) | Out-Null
  $record = [ordered]@{
    schemaVersion = 1
    id            = $Id
    kind          = $Kind
    pid           = $PID
    version       = $Ver
    stagingDir    = $Staging
    startedAt     = (Get-IsoNow)
  }
  Write-Utf8File $Path (($record | ConvertTo-Json -Depth 4) + "`n")
}

function Finish-InstallTransaction([string]$Path) {
  if (Test-Path -LiteralPath $Path) {
    Remove-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
  }
}

function Update-Launcher([string]$VersionPath, [string]$LauncherPath, [string]$Ver) {
  New-Item -ItemType Directory -Force -Path (Split-Path $LauncherPath) | Out-Null
  $candidate = $null
  try {
    if ($ProfileDir) {
      # The profile launcher is a wrapper that binds its own profile and runs
      # the active versioned payload — byte-identical to the one the native
      # installer writes so uninstall ownership checks recognize it.
      $candidate = "$LauncherPath.new.$PID"
      $line = ('@(goto) 2>nul & "%~dp0..\data\versions\{0}\kunai.exe" %*' -f $Ver)
      Write-Utf8File $candidate ($line + "`r`n")
    }
    if (Test-Path -LiteralPath $LauncherPath) {
      $aside = "$LauncherPath.old.$([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())"
      # Never delete the working launcher after a failed move-aside. The caller
      # holds a durable snapshot and will restore it after any later failure.
      Move-Item -Force -Path $LauncherPath -Destination $aside
    }
    if ($ProfileDir) {
      [IO.File]::Move($candidate, $LauncherPath)
      $candidate = $null
    }
    else {
      Copy-Item -Force -Path $VersionPath -Destination $LauncherPath
      # Clearing the mark-of-the-web is meaningful only on Windows, and the cmdlet
      # raises an unsuppressable platform error elsewhere.
      if ($OnWindows) { Unblock-File -Path $LauncherPath -ErrorAction SilentlyContinue }
    }
  }
  finally {
    if ($null -ne $candidate -and (Test-Path -LiteralPath $candidate)) {
      Remove-Item -LiteralPath $candidate -Force -ErrorAction SilentlyContinue
    }
  }
}

function Get-PreviousActiveVersion {
  $manifestPath = Join-Path $ConfigDir 'install.json'
  if (-not (Test-Path -LiteralPath $manifestPath)) { return $null }
  try {
    $existing = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
    $ver = $null
    if ($existing.activeVersion) { $ver = [string]$existing.activeVersion }
    elseif ($existing.version) { $ver = [string]$existing.version }
    if ($ver -and (Test-CanonicalVersion $ver)) { return $ver }
  }
  catch { }
  return $null
}

function Broadcast-EnvironmentChange {
  if ($DryRun -or -not $OnWindows) { return }
  Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class KunaiEnvBroadcast {
  [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
  public static extern IntPtr SendMessageTimeout(
    IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam,
    uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);
}
"@
  [UIntPtr]$ignore = [UIntPtr]::Zero
  [void][KunaiEnvBroadcast]::SendMessageTimeout(
    [IntPtr]0xffff, 0x1a, [UIntPtr]::Zero, 'Environment', 2, 5000, [ref]$ignore)
}

function Add-UserPath([string]$Dir) {
  # A profile install never persists PATH: activation is explicit per session.
  if ($ProfileDir) { return }
  # The 'User' environment target and the WM_SETTINGCHANGE broadcast that makes
  # it visible are both Windows-only; there is no persistent equivalent to
  # update elsewhere, and reading the target throws off-Windows.
  if (-not $OnWindows) { return }
  if ($SkipPathUpdate) {
    Write-Info "Skipping persistent User PATH update for $Dir."
    return
  }
  $current = [Environment]::GetEnvironmentVariable('Path', 'User')
  $entries = @($current -split ';' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
  $alreadyPresent = @($entries | ForEach-Object { $_.Trim().Trim('"').TrimEnd('\\') }) -contains $Dir.TrimEnd('\\')
  if (-not $alreadyPresent) {
    # A native install should be the command the user just installed. Put its
    # directory before older npm/Bun shims while leaving those files and their
    # package-manager ownership untouched.
    $next = if ($entries.Count -eq 0) { $Dir } else { (@($Dir) + $entries) -join ';' }
    if ($DryRun) { Write-Info "[dry-run] would add $Dir to User PATH"; return }
    [Environment]::SetEnvironmentVariable('Path', $next, 'User')
    $env:Path = "$Dir;$env:Path"
    Broadcast-EnvironmentChange
    Write-Info "Added $Dir to your User PATH (new shells pick it up automatically)."
  }
}

function Complete-PackagePath([string]$Launcher) {
  if ($DryRun) { return }
  $dir = Split-Path -Parent $Launcher
  $entries = @($env:Path -split [IO.Path]::PathSeparator | ForEach-Object { $_.Trim().Trim('"').TrimEnd('\', '/') })
  if ($entries -contains $dir.TrimEnd('\', '/')) { return }
  Add-UserPath $dir
  # `& '...'` runs the path; a bare quoted path only echoes the string in PowerShell.
  $quoted = $Launcher.Replace("'", "''")
  Write-Info "For this terminal, run: & '$quoted'. Ensure $dir is in your User PATH for new terminals."
}

function Get-KunaiPathCandidates {
  [OutputType([string[]])]
  param()

  $pathValue = if ($null -eq $env:Path) { '' } else { $env:Path }
  $pathExtensions = if ([string]::IsNullOrWhiteSpace($env:PATHEXT)) {
    @('.COM', '.EXE', '.BAT', '.CMD')
  }
  else {
    @($env:PATHEXT -split ';' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
  }
  $seen = @{}
  $candidates = New-Object 'System.Collections.Generic.List[string]'

  foreach ($pathEntry in ($pathValue -split ';')) {
    $directory = $pathEntry.Trim().Trim('"')
    if ([string]::IsNullOrWhiteSpace($directory)) { continue }

    foreach ($extension in $pathExtensions) {
      try {
        $candidate = [System.IO.Path]::GetFullPath((Join-Path $directory "kunai$extension"))
      }
      catch {
        continue
      }
      if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }

      # Report the name as it exists on disk, not as PATHEXT spells it. PATHEXT
      # is conventionally uppercase (".CMD"), and building the path from it
      # printed "kunai.CMD" for a file actually named "kunai.cmd". Windows
      # resolves either, so the shim still worked — but the diagnostic is meant
      # to be pasted into a shell and compared against `Get-Command kunai -All`,
      # and a path whose case does not match the real file undermines exactly
      # that. Case-insensitive de-duplication below is unaffected.
      try {
        $onDisk = [System.IO.Directory]::GetFiles(
          [System.IO.Path]::GetDirectoryName($candidate),
          [System.IO.Path]::GetFileName($candidate)
        )
        if ($onDisk.Length -gt 0) { $candidate = $onDisk[0] }
      }
      catch {
        # Keep the constructed path when the directory cannot be enumerated.
      }

      $canonicalKey = $candidate.ToLowerInvariant()
      if ($seen.ContainsKey($canonicalKey)) { continue }
      $seen[$canonicalKey] = $true
      [void]$candidates.Add($candidate)
    }
  }

  return $candidates.ToArray()
}

# Map one conflicting `kunai` on PATH to the command that removes it.
#
# This tested only the winner, and only against npm, so every other manager fell
# through to the generic "move $BinDir ahead" line and never learned the one
# command that removes the competing install. Parity with path_conflict_remedy
# in install.sh. More-specific managers come first: a node version manager
# shims whatever npm installed.
function Get-PathConflictRemedy {
  param([Parameter(Mandatory)][string]$Entry)

  switch -regex ($Entry) {
    '[\\/]\.bun[\\/]' { return "bun remove --global $Package" }
    '[\\/]pnpm[\\/]' { return "pnpm remove --global $Package" }
    '[\\/](\.yarn|yarn)[\\/]' { return "yarn global remove $Package" }
    '[\\/]scoop[\\/]' { return 'scoop uninstall kunai' }
    '[\\/]chocolatey[\\/]' { return 'choco uninstall kunai' }
    '[\\/]WinGet[\\/]' { return 'winget uninstall kunai' }
    'node_modules|[\\/]npm[\\/]|[\\/]nodejs[\\/]|fnm|[\\/]nvm[\\/]|[\\/]\.nvm[\\/]|volta|asdf' {
      return "npm uninstall -g $Package"
    }
    default { return "# remove or rename $Entry" }
  }
}

function Write-KunaiPathDiagnostic {
  param([string]$InstalledPath)

  $candidates = @(Get-KunaiPathCandidates)
  $winner = if ($candidates.Count -gt 0) { $candidates[0] } else { $null }

  if ($null -eq $winner -or -not [string]::Equals($winner, $InstalledPath, [System.StringComparison]::OrdinalIgnoreCase)) {
    Write-Info "Planned native path: $InstalledPath"
    if ($null -eq $winner) {
      Write-Warn 'No kunai executable is currently found on PATH.'
      Write-Info "Add $BinDir to PATH if you want the native install to win."
      Write-Info 'Reopen your shell, then run: Get-Command kunai -All'
      return
    }

    # Every conflicting entry gets a line, not just the winner: removing the
    # winner only promotes the next one, so a user told about one of three
    # installs runs this three times.
    $others = @($candidates | Where-Object {
        -not [string]::Equals($_, $InstalledPath, [System.StringComparison]::OrdinalIgnoreCase)
      })
    Write-Info "PATH winner: $winner"
    Write-Warn 'Another kunai comes earlier on your PATH and will keep running instead:'
    foreach ($entry in $others) { Write-Host "    $entry" }

    $remedies = New-Object 'System.Collections.Generic.List[string]'
    foreach ($entry in $others) {
      $remedy = Get-PathConflictRemedy $entry
      if (-not $remedies.Contains($remedy)) { [void]$remedies.Add($remedy) }
    }

    Write-Host ''
    Write-Host '  Fix it any of these ways:'
    foreach ($remedy in $remedies) { Write-Host "    $remedy" }
    Write-Host "    # ...or put $BinDir earlier in your PATH"
    Write-Info 'Reopen your shell, then run: Get-Command kunai -All'
  }
}

# The exact command that installs one package on this machine, or '' when no
# supported manager is present.
#
# Returned as a string rather than run, so the prompt can show precisely what is
# being agreed to and the decline path can print the same text. winget resolves
# by package id, so the mapping is per package rather than one command for the
# set.
function Get-PackageInstallCommand {
  param([Parameter(Mandatory)][string]$Package)

  if (Test-Cmd 'winget') {
    switch ($Package) {
      # mpv.net ships mpvnet.exe, but Kunai probes for `mpv` and drives playback
      # over mpv's IPC socket + Lua bridge. mpv-player.mpv-CI.MSVC is the winget
      # package that provides a real mpv.exe (same upstream build CI pins).
      'mpv' { return 'winget install --id mpv-player.mpv-CI.MSVC -e' }
      # `winget install yt-dlp` matches both yt-dlp.yt-dlp and a Microsoft Store
      # listing, so the unattended one-click path dies with "Multiple packages
      # found". Pin the winget-source id the same way mpv and curl already do.
      'yt-dlp' { return 'winget install --id yt-dlp.yt-dlp -e' }
      'curl' { return 'winget install --id cURL.cURL -e' }
      default { return "winget install $Package" }
    }
  }
  if (Test-Cmd 'scoop') { return "scoop install $Package" }
  if (Test-Cmd 'choco') { return "choco install $Package" }
  return ''
}

# Offer a set of packages, and never install without a deliberate yes.
#
# This replaces a prompt that defaulted to yes and passed
# --accept-package-agreements --accept-source-agreements, so a `irm … | iex`
# accepted third-party licence agreements on the user's behalf. Parity with
# install.sh: show the exact command, default to no, print instead of installing
# when there is no console or when -Yes was passed, and let the package manager
# confirm on the accepted path.
function Request-OptionalInstall {
  param([Parameter(Mandatory)][string[]]$Packages)

  $commands = @()
  foreach ($package in $Packages) {
    $command = Get-PackageInstallCommand $package
    if ([string]::IsNullOrWhiteSpace($command)) { continue }
    $commands += $command
  }

  if ($commands.Count -eq 0) {
    Write-Info "No supported package manager found (winget, scoop, choco). Install manually: $($Packages -join ', ')"
    Write-Info 'mpv: https://mpv.io/installation/'
    return
  }

  # -Yes is consent to install Kunai, not consent to accept a third party's
  # licence agreements. Redirected input takes the same path, so `irm … | iex`
  # in CI reports what is missing rather than installing it.
  #
  # Print the command once, with a verb that matches whether this process will
  # run it. "This will run" before the console check made piped installs look
  # like they were about to escalate, then print the same command as homework.
  if ($Yes -or $DryRun -or [Console]::IsInputRedirected) {
    Write-Info 'Run this to install them:'
    foreach ($command in $commands) { Write-Host "    $command" }
    return
  }

  Write-Host ''
  Write-Host '  This will run:'
  foreach ($command in $commands) { Write-Host "    $command" }
  Write-Host ''

  $reply = Read-Host 'Run it now? [y/N]'
  if ($reply -notmatch '^[Yy]') {
    Write-Info 'Skipped. Install them later with:'
    foreach ($command in $commands) { Write-Host "    $command" }
    return
  }

  foreach ($command in $commands) {
    Invoke-OptionalStep $command { Invoke-Expression $command }.GetNewClosure()
  }
}

# Session PATH plus the persistent User PATH. SkipPathUpdate still skips the
# registry write (managed/test environments own PATH), but the current process
# has to see a helper we just dropped or the rest of this install cannot find it.
function Register-HelperPath([string]$Dir) {
  if ([string]::IsNullOrWhiteSpace($Dir)) { return }
  # Add-UserPath writes the session PATH itself when it persists the entry, so
  # doing it unconditionally here left a duplicate on every first install. Do it
  # only for the paths Add-UserPath will not take: SkipPathUpdate, off-Windows,
  # and an entry already persisted from an earlier run.
  Add-UserPath $Dir
  $normalized = $Dir.Trim().Trim('"').TrimEnd('\')
  $entries = @($env:Path -split ';' | ForEach-Object { $_.Trim().Trim('"').TrimEnd('\') })
  if ($entries -notcontains $normalized) {
    $env:Path = "$Dir;$env:Path"
  }
}

function Get-YtdlpReleaseAsset {
  param([string]$Arch = (Get-WindowsArch))
  if ($Arch -eq 'arm64') { return 'yt-dlp_arm64.exe' }
  return 'yt-dlp.exe'
}

# yt-dlp's SHA2-256SUMS is GNU coreutils style (hash, spaces, optional `*`, name).
# Kunai's own SHA256SUMS parser requires exactly two spaces and would reject a
# perfectly valid yt-dlp manifest, so helpers get a slightly looser reader.
function Get-HelperChecksumEntry {
  param(
    [Parameter(Mandatory)][string]$ManifestPath,
    [Parameter(Mandatory)][string]$AssetName
  )
  $digests = @()
  foreach ($line in Get-Content -LiteralPath $ManifestPath) {
    if ($line -cmatch '^([0-9A-Fa-f]{64})\s+\*?([^\s]+)$' -and $Matches[2] -ceq $AssetName) {
      $digests += $Matches[1].ToLowerInvariant()
    }
  }
  if ($digests.Count -ne 1) {
    throw "Checksum manifest must contain exactly one valid entry for $AssetName."
  }
  return [string]$digests[0]
}

# A managed helper is reusable only while its recorded verified digest still
# matches its bytes. A filename alone can be crash residue from an interrupted
# copy, and must not suppress repair or remediation.
function Test-ManagedFileDigest {
  param(
    [Parameter(Mandatory)][string]$Path,
    [Parameter(Mandatory)][string]$DigestPath,
    [string]$ExpectedDigest = ''
  )
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf) -or
    -not (Test-Path -LiteralPath $DigestPath -PathType Leaf)) { return $false }
  try {
    $recorded = ([System.IO.File]::ReadAllText($DigestPath)).Trim().ToLowerInvariant()
    if ($recorded -notmatch '^[0-9a-f]{64}$') { return $false }
    if ($ExpectedDigest -and $recorded -ne $ExpectedDigest.ToLowerInvariant()) { return $false }
    $actual = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
    return $actual -eq $recorded
  }
  catch { return $false }
}

function Test-ManagedSourceDigest {
  param(
    [Parameter(Mandatory)][string]$Path,
    [Parameter(Mandatory)][string]$DigestPath,
    [Parameter(Mandatory)][string]$ExpectedDigest
  )
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf) -or
    -not (Test-Path -LiteralPath $DigestPath -PathType Leaf)) { return $false }
  try {
    $recorded = ([System.IO.File]::ReadAllText($DigestPath)).Trim().ToLowerInvariant()
    return $recorded -match '^[0-9a-f]{64}$' -and
      $recorded -eq $ExpectedDigest.ToLowerInvariant()
  }
  catch { return $false }
}

function Get-CurlImpersonateWindowsSpec {
  param([string]$Arch = (Get-WindowsArch))
  if ($Arch -ne 'x64') { return $null }
  $ver = $CurlImpersonateVersion
  $asset = "curl-impersonate-$ver.x86_64-win32.tar.gz"
  $base = if ($env:KUNAI_CURL_IMPERSONATE_RELEASE_BASE) {
    $env:KUNAI_CURL_IMPERSONATE_RELEASE_BASE.TrimEnd('/')
  } else {
    "https://github.com/lexiforest/curl-impersonate/releases/download/$ver"
  }
  return [pscustomobject]@{
    Version = $ver
    Asset   = $asset
    Url     = "$base/$asset"
    Sha256  = $CurlImpersonateWin64Digest
  }
}

# The wrappers Kunai's resolver will actually select, and only those. This is
# the PowerShell twin of WRAPPER_PATTERN + FAMILY_RANK in
# packages/providers/src/shared/curl-impersonate.ts; keep the two in step.
#
# Both exclusions are load-bearing. The v2.2.1 Windows archive ships
# curl_chrome131_android.bat and curl_safari260_ios.bat, which the resolver
# rejects as mobile - a desktop CLI presenting a phone's handshake is a
# mismatch a fingerprinter can see - and curl_tor145.bat, rejected for the same
# reason more so. A directory holding only those is not an install this
# installer may call done. Restricting to chrome the other way was equally
# wrong: a host carrying only curl_firefox147.bat reads as "nothing here" and
# gets a redundant download over a working install.
$CurlImpersonateWrapperPattern = '^curl_(chrome|firefox|ff|safari|edge)\d+[a-z]*\.(bat|cmd|exe)$'

function Test-CurlImpersonatePresent {
  param([string]$ExcludeDirectory = '')
  $pathValue = if ($null -eq $env:Path) { '' } else { $env:Path }
  foreach ($pathEntry in ($pathValue -split ';')) {
    $directory = $pathEntry.Trim().Trim('"')
    if ([string]::IsNullOrWhiteSpace($directory) -or -not (Test-Path -LiteralPath $directory -PathType Container)) {
      continue
    }
    if ($ExcludeDirectory -and [string]::Equals(
        [System.IO.Path]::GetFullPath($directory).TrimEnd('\'),
        [System.IO.Path]::GetFullPath($ExcludeDirectory).TrimEnd('\'),
        [StringComparison]::OrdinalIgnoreCase
      )) { continue }
    try {
      $hits = @(Get-ChildItem -LiteralPath $directory -File -ErrorAction SilentlyContinue | Where-Object {
          $_.Name -match $CurlImpersonateWrapperPattern
        })
      if ($hits.Count -gt 0 -and
        (Test-Path -LiteralPath (Join-Path $directory 'curl-impersonate.exe') -PathType Leaf)) {
        return $true
      }
    }
    catch { }
  }
  return $false
}

function Find-CurlImpersonateWrapperDir {
  param([Parameter(Mandatory)][string]$Root)
  if (-not (Test-Path -LiteralPath $Root -PathType Container)) { return $null }
  # -Filter is a wildcard, not a regex, so the family/mobile rules are applied
  # after it. The cheap prefix filter still keeps the recursive walk from
  # stat-ing every DLL in the archive.
  $wrapper = Get-ChildItem -LiteralPath $Root -Filter 'curl_*' -Recurse -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match $CurlImpersonateWrapperPattern } |
    Select-Object -First 1
  if ($null -eq $wrapper) { return $null }
  return $wrapper.Directory.FullName
}

# Portable yt-dlp.exe into Kunai's own data dir. This is the one-click path:
# `irm … | iex` cannot accept winget licence agreements, and `winget install
# yt-dlp` is ambiguous against the Microsoft Store listing. A verified GitHub
# binary next to Kunai does not have either problem.
#
# Returns $true when yt-dlp is present, was installed, or would be installed
# on a dry run — so the winget prompt is not also offered.
function Install-PortableYtDlp {
  if (Test-Cmd 'yt-dlp') { return $true }

  $destDir = Join-Path $DataDir 'deps\yt-dlp'
  $dest = Join-Path $destDir 'yt-dlp.exe'
  $digestPath = "$dest.sha256"
  if (Test-ManagedFileDigest -Path $dest -DigestPath $digestPath) {
    Register-HelperPath $destDir
    Write-Info "yt-dlp already present at $dest"
    return $true
  }

  $asset = Get-YtdlpReleaseAsset
  if ($DryRun) {
    Write-Info "[dry-run] would download $asset into $destDir"
    return $true
  }

  Write-Info "Installing yt-dlp ($asset) for YouTube playback and downloads..."
  $staging = Join-Path $CacheDir ("ytdlp-staging-" + $PID)
  $ok = $false
  try {
    New-Item -ItemType Directory -Force -Path $staging | Out-Null
    $sumsPath = Join-Path $staging 'SHA2-256SUMS'
    $binPath = Join-Path $staging $asset
    Invoke-BoundedDownload -Url "$YtdlpReleaseBase/SHA2-256SUMS" -DestinationPath $sumsPath `
      -MaxBytes $DownloadChecksumMaxBytes -Label 'yt-dlp SHA2-256SUMS'
    $want = Get-HelperChecksumEntry $sumsPath $asset
    Invoke-BoundedDownload -Url "$YtdlpReleaseBase/$asset" -DestinationPath $binPath `
      -MaxBytes $DownloadMaxBytes -Label $asset
    $got = (Get-FileHash -Path $binPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($want -ne $got) {
      throw "Checksum mismatch for $asset (expected '$want', got '$got')."
    }
    New-Item -ItemType Directory -Force -Path $destDir | Out-Null
    $publishId = [Guid]::NewGuid().ToString('N')
    $destTmp = "$dest.tmp-$PID-$publishId"
    $digestTmp = "$digestPath.tmp-$PID-$publishId"
    Copy-Item -Force -Path $binPath -Destination $destTmp
    Write-Utf8File $digestTmp ($got + "`n")
    Move-Item -Force -Path $destTmp -Destination $dest
    Move-Item -Force -Path $digestTmp -Destination $digestPath
    if ($OnWindows) { Unblock-File -Path $dest -ErrorAction SilentlyContinue }
    Register-HelperPath $destDir
    Write-Info "Installed yt-dlp -> $dest"
    $ok = $true
  }
  catch {
    Write-Warn "Could not install a portable yt-dlp: $($_.Exception.Message)"
    Write-Info 'Install it later with:'
    $command = Get-PackageInstallCommand 'yt-dlp'
    if ([string]::IsNullOrWhiteSpace($command)) {
      Write-Host '    https://github.com/yt-dlp/yt-dlp/releases'
    }
    else {
      Write-Host "    $command"
    }
  }
  finally {
    if (Test-Path -LiteralPath $staging) {
      Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
  return $ok
}

# Portable curl-impersonate into Kunai's own data dir. There is no winget,
# scoop, or Chocolatey package — doctor currently dumps people on the GitHub
# releases page, and anime search then comes back empty. Same archive CI uses.
#
# Returns $true when an impersonate build is present, was installed, or would
# be installed on a dry run.
function Install-PortableCurlImpersonate {
  $spec = Get-CurlImpersonateWindowsSpec
  if ($null -eq $spec) {
    Write-Warn 'curl-impersonate has no Windows ARM64 build. Anime search may still hit Cloudflare.'
    Write-Info 'https://github.com/lexiforest/curl-impersonate/releases'
    return $false
  }

  $destDir = Join-Path $DataDir 'deps\curl-impersonate'
  $existing = Find-CurlImpersonateWrapperDir $destDir
  $sourceDigestPath = Join-Path $destDir '.kunai-source.sha256'
  $existingBackend = if ($existing) { Join-Path $existing 'curl-impersonate.exe' } else { '' }
  $backendDigestPath = Join-Path $destDir '.kunai-backend.sha256'
  if ($existing -and (Test-ManagedSourceDigest -Path $existingBackend -DigestPath $sourceDigestPath `
        -ExpectedDigest $spec.Sha256) -and
    (Test-ManagedFileDigest -Path $existingBackend -DigestPath $backendDigestPath)) {
    Register-HelperPath $existing
    Write-Info "curl-impersonate already present at $existing"
    return $true
  }
  if (Test-CurlImpersonatePresent -ExcludeDirectory $destDir) { return $true }

  if ($DryRun) {
    Write-Info "[dry-run] would download $($spec.Asset) into $destDir"
    return $true
  }

  if (-not (Test-Cmd 'tar')) {
    Write-Warn 'Windows tar.exe is required to unpack curl-impersonate (ships with Windows 10+).'
    Write-Info 'https://github.com/lexiforest/curl-impersonate/releases'
    return $false
  }

  Write-Info "Installing curl-impersonate $($spec.Version) so anime search can clear Cloudflare..."
  # Staged beside $destDir rather than under $CacheDir: the install finishes
  # with Move-Item on a *directory*, and .NET cannot move a directory across
  # volumes. That is the default layout's own business (both live under
  # %LOCALAPPDATA%), but KUNAI_CACHE_DIR is a documented override and pointing
  # it at another drive would otherwise turn a good download into a warning.
  # yt-dlp stages under $CacheDir still - it lands with Copy-Item, which does
  # cross volumes.
  $staging = Join-Path $DataDir ("deps\.curl-impersonate-staging-" + $PID)
  $ok = $false
  try {
    New-Item -ItemType Directory -Force -Path $staging | Out-Null
    $archivePath = Join-Path $staging $spec.Asset
    $extractDir = Join-Path $staging 'extract'
    New-Item -ItemType Directory -Force -Path $extractDir | Out-Null
    Invoke-BoundedDownload -Url $spec.Url -DestinationPath $archivePath `
      -MaxBytes $DownloadArchiveMaxBytes -Label $spec.Asset
    $got = (Get-FileHash -Path $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($spec.Sha256 -ne $got) {
      throw "Checksum mismatch for $($spec.Asset) (expected '$($spec.Sha256)', got '$got')."
    }
    $global:LASTEXITCODE = $null
    & tar -xzf $archivePath -C $extractDir
    if ($null -ne $global:LASTEXITCODE -and $global:LASTEXITCODE -ne 0) {
      throw "tar exited $($global:LASTEXITCODE) unpacking $($spec.Asset)."
    }
    $wrapperDir = Find-CurlImpersonateWrapperDir $extractDir
    if (-not $wrapperDir) {
      throw "Archive did not contain any desktop curl_<browser><version> wrappers."
    }
    if (Test-Path -LiteralPath $destDir) {
      Remove-Item -LiteralPath $destDir -Recurse -Force -ErrorAction SilentlyContinue
    }
    # Move-Item into an existing directory nests the extract folder inside it
    # (`deps\curl-impersonate\extract`). Find-CurlImpersonateWrapperDir recurses,
    # so that layout would still report success and a later run would treat the
    # nest as `$existing`. Fail closed if a locked file kept $destDir around.
    if (Test-Path -LiteralPath $destDir) {
      throw "Could not replace the existing curl-impersonate directory at $destDir (a file there is in use)."
    }
    New-Item -ItemType Directory -Force -Path (Split-Path $destDir) | Out-Null
    Move-Item -Force -Path $extractDir -Destination $destDir
    $wrapperDir = Find-CurlImpersonateWrapperDir $destDir
    if (-not $wrapperDir) {
      throw "Extracted curl-impersonate is missing its desktop curl_<browser><version> wrappers."
    }
    $backend = Join-Path $wrapperDir 'curl-impersonate.exe'
    if (-not (Test-Path -LiteralPath $backend -PathType Leaf)) {
      throw 'Extracted curl-impersonate is missing curl-impersonate.exe.'
    }
    Write-Utf8File $sourceDigestPath ($spec.Sha256.ToLowerInvariant() + "`n")
    $backendDigest = (Get-FileHash -LiteralPath $backend -Algorithm SHA256).Hash.ToLowerInvariant()
    Write-Utf8File $backendDigestPath ($backendDigest + "`n")
    if ($OnWindows) {
      Get-ChildItem -LiteralPath $wrapperDir -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Extension -in @('.exe', '.bat', '.cmd', '.dll') } |
        ForEach-Object { Unblock-File -Path $_.FullName -ErrorAction SilentlyContinue }
    }
    Register-HelperPath $wrapperDir
    Write-Info "Installed curl-impersonate -> $wrapperDir"
    $ok = $true
  }
  catch {
    Write-Warn "Could not install curl-impersonate: $($_.Exception.Message)"
    Write-Info 'Install it later from:'
    Write-Host '    https://github.com/lexiforest/curl-impersonate/releases'
  }
  finally {
    if (Test-Path -LiteralPath $staging) {
      Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
  return $ok
}

function Install-OptionalDeps {
  if ($SkipDeps) {
    Write-Info 'Skipping optional dependencies (mpv, yt-dlp, curl-impersonate).'
    return
  }

  # Portable helpers live under Kunai's data dir, not the system package
  # manager. `irm … | iex` cannot confirm winget licences, and curl-impersonate
  # has no Windows package at all, so a one-click install that only printed
  # commands left YouTube and anime search broken. SkipDeps still skips this.
  # Failures here must not fail the Kunai install.
  $portableYtdlp = $false
  $portableImpersonate = $false
  if ($OnWindows) {
    try { $portableYtdlp = [bool](Install-PortableYtDlp) }
    catch {
      Write-Warn "yt-dlp helper did not complete: $($_.Exception.Message)"
      $portableYtdlp = $false
    }
    try { $portableImpersonate = [bool](Install-PortableCurlImpersonate) }
    catch {
      Write-Warn "curl-impersonate helper did not complete: $($_.Exception.Message)"
      $portableImpersonate = $false
    }
  }

  # Checked before anything is offered: the previous flow prompted -- and with
  # -Yes installed -- even when mpv was already on PATH.
  $missing = @()
  if (-not (Test-Cmd 'mpv')) {
    # VLC is a player too: `--player auto` plays there when mpv is absent.
    if (Test-VlcPresent) {
      Write-Info 'mpv is not installed - with the default player setting (auto), Kunai will play in VLC. mpv is optional.'
    } else {
      Write-Warn 'No video player found - Kunai needs mpv or VLC to play anything.'
    }
    $missing += 'mpv'
  }
  if (-not (Test-Cmd 'yt-dlp') -and -not $portableYtdlp) {
    Write-Warn 'yt-dlp is not installed - YouTube playback and downloads need it.'
    $missing += 'yt-dlp'
  }

  # Windows 10+ ships curl.exe in System32, so "is curl present" is the wrong
  # question here - the bundled build uses Schannel with no nghttp2, so it
  # reports no HTTP2 feature.
  #
  # This is deliberately NOT skipped when curl-impersonate is installed. The two
  # are orthogonal: the impersonate build is a separately-named binary
  # (curl-impersonate.exe plus curl_*.bat wrappers - the release archive carries
  # no curl.exe at all) that only the provider clients resolve, via
  # resolveCurlCandidate. The HLS relay in apps/cli/src/infra/player/hls-relay.ts
  # spawns the literal `curl` from PATH, and Kunai's own capability probe reads
  # that binary's feature list. Treating "impersonate present" as "HTTP/2
  # covered" hid this prompt on exactly the hosts that still need it.
  $curlNeedsUpgrade = $false
  if (Test-Cmd 'curl') {
    try {
      $curlFeatures = (& curl.exe --version 2>$null) -join "`n"
      $curlNeedsUpgrade = -not ($curlFeatures -match 'HTTP2')
    }
    catch { $curlNeedsUpgrade = $true }
  }
  else {
    $curlNeedsUpgrade = $true
  }
  if ($curlNeedsUpgrade) {
    Write-Warn 'The curl on PATH has no HTTP/2 support (Windows ships a Schannel build).'
    if ($portableImpersonate) {
      # Say why this is still offered right after curl-impersonate landed, or it
      # reads as the installer forgetting what it just did.
      Write-Info 'curl-impersonate covers Cloudflare, not HTTP/2 - they are different binaries.'
    }
    $missing += 'curl'
  }

  if ($missing.Count -eq 0) {
    Write-Info 'mpv, yt-dlp and curl are all present.'
    return
  }

  Request-OptionalInstall $missing

  # No poster dependency to install: every renderer consumes one natively
  # prepared image, and half-block is the universal in-process floor.
}

function Install-Binary {
  if ($Version -ne 'latest') {
    $null = Get-NormalizedVersion $Version
  }

  $arch = Get-WindowsArch
  $asset = Get-ReleaseAssetName -Arch $arch
  $resolved = Resolve-PublishedVersion
  if ($ProfileDir -and $resolved -match '^0\.[0-3]\.') { Stop-ProfileInstall 'Windows profile installs require Kunai 0.4.0 or later.' }
  if (-not $DryRun) { Assert-ProfileOwnership }
  $base = "$DlBase/download/v$resolved"
  $versionPath = Join-Path (Join-Path $VersionsDir $resolved) 'kunai.exe'
  $target = "windows-$arch"
  $url = "$base/$asset"
  $sumsUrl = "$base/SHA256SUMS"
  $archive = $asset.Substring(0, $asset.Length - 4) + '.zip'
  $archiveUrl = "$base/$archive"
  $archiveSumsUrl = "$base/SHA256SUMS.archives"

  Write-Info "Downloading $asset (v$resolved) ..."
  if ($DryRun) {
    Write-Info "[dry-run] would download and verify $archive against SHA256SUMS.archives"
    Write-Info "[dry-run] would safely extract $asset, verify it against SHA256SUMS, and install to $versionPath and $BinPath"
    Write-Info '[dry-run] raw compatibility fallback is allowed only for archive HTTP 404/410'
    Write-Manifest 'binary' $resolved $BinPath $versionPath $target
    return
  }

  $previous = Get-PreviousActiveVersion
  $kind = if ($previous -and $previous -ne $resolved) { 'upgrade' } else { 'install' }
  $staging = Join-Path (Join-Path $StagingRoot $resolved) ("txn-$PID-" + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
  $txnId = ("{0:x}-{1}" -f [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(), $PID)
  $txnPath = Join-Path $TransactionsDir "$txnId.json"
  $lockPath = Join-Path $LocksDir "$resolved.lock"
  $activationLockPath = Join-Path $LocksDir 'activation.lock'
  $stagedBin = Join-Path $staging $asset
  $stagedSums = Join-Path $staging 'SHA256SUMS'
  $stagedArchive = Join-Path $staging $archive
  $stagedArchiveSums = Join-Path $staging 'SHA256SUMS.archives'
  $metadataPath = Join-Path (Join-Path $VersionsDir $resolved) 'version.json'

  $cleanupDone = $false
  $activationOwnerId = $null
  $launcherSnapshot = $null
  $launcherActivated = $false
  $preserveLauncherSnapshot = $false
  try {
    Acquire-VersionLock $resolved $lockPath
    New-Item -ItemType Directory -Force -Path $staging | Out-Null
    Begin-InstallTransaction $txnId $kind $resolved $staging $txnPath

    $archiveAvailable = $true
    $archiveGot = ''
    $archiveSize = [long]0
    $archiveSourceUrl = ''
    $archiveNameUsed = ''
    try {
      Invoke-BoundedDownload -Url $archiveSumsUrl -DestinationPath $stagedArchiveSums `
        -MaxBytes $DownloadChecksumMaxBytes -Label 'SHA256SUMS.archives'
    }
    catch {
      if ($script:LastDownloadHttpStatus -in @(404, 410)) {
        $archiveAvailable = $false
        Write-Info "Archive checksums are unavailable for v$resolved; using the legacy raw asset."
      }
      else {
        Write-Warn 'Download failed for SHA256SUMS.archives.'
        Write-Warn 'Try: -Method npm | -Method bun | -Method source'
        Write-Warn 'Or pin a version: -Version X.Y.Z'
        throw
      }
    }

    if ($archiveAvailable) {
      Assert-ManifestSignature $archiveSumsUrl $stagedArchiveSums 'SHA256SUMS.archives' $resolved
      try { $archiveWant = Get-ChecksumEntry $stagedArchiveSums $archive }
      catch { throw "SHA256SUMS.archives must contain exactly one valid entry for $archive. $($_.Exception.Message)" }
      try {
        Invoke-BoundedDownload -Url $archiveUrl -DestinationPath $stagedArchive `
          -MaxBytes $DownloadArchiveMaxBytes -Label $archive
      }
      catch {
        if ($script:LastDownloadHttpStatus -in @(404, 410)) {
          $archiveAvailable = $false
          Write-Info "Archive asset is unavailable for v$resolved; using the legacy raw asset."
        }
        else {
          Write-Warn "Download failed for $archive."
          Write-Warn 'Try: -Method npm | -Method bun | -Method source'
          Write-Warn 'Or pin a version: -Version X.Y.Z'
          throw
        }
      }
    }

    if ($archiveAvailable) {
      $archiveGot = (Get-FileHash -Path $stagedArchive -Algorithm SHA256).Hash.ToLowerInvariant()
      if ($archiveWant -ne $archiveGot) {
        throw "Checksum mismatch for $archive (expected '$archiveWant', got '$archiveGot')."
      }
      $archiveSize = [long](Get-Item -LiteralPath $stagedArchive).Length
      $archiveSourceUrl = $archiveUrl
      $archiveNameUsed = $archive
    }

    try {
      Invoke-BoundedDownload -Url $sumsUrl -DestinationPath $stagedSums -MaxBytes $DownloadChecksumMaxBytes -Label 'SHA256SUMS'
    }
    catch {
      Write-Warn 'Download failed for SHA256SUMS.'
      Write-Warn 'Try: -Method npm | -Method bun | -Method source'
      Write-Warn 'Or pin a version: -Version X.Y.Z'
      throw
    }
    if (-not $ReleasePublicKey) { Write-Warn 'No embedded release signing key. Verifying SHA-256 checksums only.' }
    Assert-ManifestSignature $sumsUrl $stagedSums 'SHA256SUMS' $resolved
    try { $want = Get-ChecksumEntry $stagedSums $asset }
    catch { throw "SHA256SUMS has no entry for $asset, or has duplicate/malformed entries. $($_.Exception.Message)" }

    if ($archiveAvailable) {
      Expand-KunaiReleaseZip $stagedArchive $asset $stagedBin
    }
    else {
      try {
        Invoke-BoundedDownload -Url $url -DestinationPath $stagedBin -MaxBytes $DownloadMaxBytes -Label $asset
      }
      catch {
        Write-Warn "Download failed for $asset."
        Write-Warn 'Try: -Method npm | -Method bun | -Method source'
        Write-Warn 'Or pin a version: -Version X.Y.Z'
        throw
      }
    }

    $sizeBytes = [long](Get-Item -LiteralPath $stagedBin).Length
    if ($sizeBytes -le 0) {
      throw "Downloaded or extracted asset $asset is empty; the release is incomplete."
    }
    if ($sizeBytes -gt $ExtractedBinaryMaxBytes) {
      throw "Binary size $sizeBytes exceeds the $ExtractedBinaryMaxBytes byte budget."
    }
    $got = (Get-FileHash -Path $stagedBin -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($want -ne $got) {
      throw "Checksum mismatch for extracted $asset (expected '$want', got '$got')."
    }

    New-Item -ItemType Directory -Force -Path (Split-Path $versionPath) | Out-Null
    $versionTmp = "$versionPath.tmp.$PID"
    Copy-Item -Force -Path $stagedBin -Destination $versionTmp
    if ($OnWindows) { Unblock-File -Path $versionTmp -ErrorAction SilentlyContinue }
    Move-Item -Force -Path $versionTmp -Destination $versionPath

    Write-VersionMetadata -Ver $resolved -Target $target -ArtifactName $asset -Sha256 $got `
      -SizeBytes $sizeBytes -SourceUrl $url -Path $metadataPath -ArchiveName $archiveNameUsed `
      -ArchiveSha256 $archiveGot -ArchiveSizeBytes $archiveSize -ArchiveSourceUrl $archiveSourceUrl

    $activationOwnerId = Acquire-ActivationLock $resolved $activationLockPath
    # Another version may have activated during this download. Read shared state
    # under the cross-version lock before publishing the launcher and manifest.
    $activationPrevious = Get-PreviousActiveVersion
    $launcherSnapshot = New-LauncherSnapshot $BinPath
    try {
      # Update-Launcher can fail after moving the old launcher but before the
      # replacement copy completes, so restoration is required from invocation.
      $launcherActivated = $true
      Update-Launcher -VersionPath $versionPath -LauncherPath $BinPath -Ver $resolved

      if ($OnWindows) {
        try { Test-NativeBinaryStartup $versionPath }
        catch {
          throw "Kunai startup check failed. $($_.Exception.Message) Versioned files remain at $versionPath. Fix the startup error and re-run the installer with -Version $resolved."
        }
      }

      $prevArg = ''
      if ($activationPrevious -and $activationPrevious -ne $resolved) { $prevArg = $activationPrevious }
      Write-Manifest -MethodName 'binary' -Ver $resolved -Launcher $BinPath `
        -VersionPath $versionPath -Target $target -Sha256 $got -PreviousVersion $prevArg `
        -ArtifactName $asset -ArtifactSizeBytes $sizeBytes -ArtifactSourceUrl $url `
        -ArchiveName $archiveNameUsed `
        -ArchiveSha256 $archiveGot -ArchiveSizeBytes $archiveSize -ArchiveSourceUrl $archiveSourceUrl
      $launcherActivated = $false
    }
    catch {
      if ($launcherActivated) {
        try {
          Restore-LauncherSnapshot $BinPath $launcherSnapshot
          $launcherActivated = $false
        }
        catch {
          $launcherActivated = $false
          $preserveLauncherSnapshot = $true
          throw
        }
      }
      throw
    }
    finally {
      if (-not $preserveLauncherSnapshot) { Remove-LauncherSnapshot $launcherSnapshot }
      Release-ActivationLock $activationLockPath $activationOwnerId
      $activationOwnerId = $null
    }

    Finish-InstallTransaction $txnPath
    Release-VersionLock $lockPath
    if (Test-Path -LiteralPath $staging) {
      Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
    }
    # Prune empty version/staging parents left by New-Item -Force.
    $versionStaging = Split-Path -Parent $staging
    Remove-EmptyStagingParents $versionStaging
    $cleanupDone = $true
  }
  catch {
    if (-not $cleanupDone) {
      if ($launcherActivated -and $null -ne $launcherSnapshot) {
        try { Restore-LauncherSnapshot $BinPath $launcherSnapshot }
        catch { $preserveLauncherSnapshot = $true }
      }
      if (-not $preserveLauncherSnapshot) { Remove-LauncherSnapshot $launcherSnapshot }
      Release-ActivationLock $activationLockPath $activationOwnerId
      Finish-InstallTransaction $txnPath
      Release-VersionLock $lockPath
      if (Test-Path -LiteralPath $staging) {
        Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
      }
      $versionStaging = Split-Path -Parent $staging
      Remove-EmptyStagingParents $versionStaging
    }
    throw
  }

  Add-UserPath $BinDir
  Write-KunaiPathDiagnostic $BinPath
  if ($ProfileDir) {
    Write-ProfilePathHint
  }
  elseif ($SkipPathUpdate) {
    Write-Info "PATH activation is environment-managed; ensure $BinDir is present before running kunai."
  }
  Write-Info "Installed kunai v$resolved in $BinDir"
  Send-ReleaseMarker $base $activationPrevious $resolved
}

function Remove-EmptyStagingParents([string]$VersionStaging) {
  foreach ($dir in @($VersionStaging, $StagingRoot)) {
    try { [IO.Directory]::Delete($dir) } catch [IO.IOException], [UnauthorizedAccessException] { }
  }
}

function Require-Cmd([string]$Name, [string]$InstallHint) {
  if (-not $DryRun -and -not (Test-Cmd $Name)) {
    throw "Required command '$Name' was not found. $InstallHint"
  }
}

function Invoke-Step([string]$Description, [scriptblock]$Action) {
  if ($DryRun) {
    Write-Info "[dry-run] $Description"
    return
  }

  $global:LASTEXITCODE = $null
  & $Action
  $exitCode = $global:LASTEXITCODE
  if ($null -ne $exitCode -and $exitCode -ne 0) {
    throw "$Description failed with exit code $exitCode."
  }
  Write-Host 'Done.' -ForegroundColor Green
}

# Optional dependencies must never fail the Kunai install.
#
# They are installed *after* Kunai is already on disk with its manifest written,
# so throwing here reported a completed install as a failure. winget makes that
# easy to hit: asked to install a package that is already present it prints "No
# available upgrade found" and exits -1978335189, which is not an error for our
# purposes at all. Rather than enumerate winget's status codes, treat every
# optional step as best-effort and tell the user what to run by hand.
function Invoke-OptionalStep([string]$Description, [scriptblock]$Action) {
  if ($DryRun) {
    Write-Info "[dry-run] $Description"
    return
  }

  $global:LASTEXITCODE = $null
  try {
    & $Action
  }
  catch {
    Write-Warn "$Description did not complete: $($_.Exception.Message)"
    return
  }
  $exitCode = $global:LASTEXITCODE
  if ($null -ne $exitCode -and $exitCode -ne 0) {
    Write-Warn "$Description reported exit code $exitCode (Kunai itself is installed)."
    return
  }
  Write-Host 'Done.' -ForegroundColor Green
}

# Reject non-canonical pinned versions before any install side effects.
if ($Version -ne 'latest') {
  $null = Get-NormalizedVersion $Version
}

# Running elevated installs into the *administrator's* profile — LOCALAPPDATA
# and APPDATA resolve to that token's directories, and the user never gets
# kunai on PATH, with no error anywhere. Refuse by default; deliberate
# system/container installs opt in via KUNAI_INSTALL_ALLOW_ELEVATED, and an
# elevated -DryRun still prints the plan.
if (-not $DryRun -and $OnWindows -and -not ($env:KUNAI_INSTALL_ALLOW_ELEVATED -match '^(?i:1|true|yes|y)$')) {
  $elevated = (New-Object Security.Principal.WindowsPrincipal(
    [Security.Principal.WindowsIdentity]::GetCurrent()
  )).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if ($elevated) {
    Write-Host "x Refusing to install elevated — Kunai would land in the administrator's profile and your user never gets it on PATH." -ForegroundColor Red
    Write-Host '-> Re-run in a non-elevated shell as the user who will run kunai, or set KUNAI_INSTALL_ALLOW_ELEVATED=1 for a system/container install.'
    exit 1
  }
}

# A dedicated profile only supports the binary method: npm/bun install
# account-wide and source builds outside the profile layout. The filesystem
# and ownership checks run before any manifest read/write/install.
if ($null -ne $ProfileDir -and $Method -ne 'binary') {
  Stop-ProfileInstall "KUNAI_CONFIG_DIR only supports -Method binary; unset KUNAI_CONFIG_DIR for -Method $Method."
}
Assert-ProfileFilesystem

Write-Greeting 'Kunai installer' 'Films, series, anime and YouTube in your terminal'

switch ($Method) {
  'binary' { Install-Binary }
  'npm' {
    $publicationVersion = if ($Version -eq 'latest') { '0.0.0' } else { Get-NormalizedVersion $Version }
    Invoke-WithManifestPublication $publicationVersion {
      Require-Cmd 'node' 'Install Node.js before using -Method npm.'
      Require-Cmd 'npm' 'Install npm before using -Method npm.'
      $resolved = if ($Version -eq 'latest') { 'latest' } else { Get-NormalizedVersion $Version }
      if ($resolved -eq 'latest') {
        Invoke-Step "npm install -g $Package" { & npm install -g $Package }
      }
      else {
        Invoke-Step "npm install -g $Package@$resolved" { & npm install -g "$Package@$resolved" }
      }
      $resolved = Complete-PackageActiveVersion 'npm' $resolved
      $launcher = Resolve-OwnedPackageLauncher 'npm'
      Write-Manifest 'npm-global' $resolved $launcher
      Complete-PackagePath $launcher
    }
  }
  'bun' {
    $publicationVersion = if ($Version -eq 'latest') { '0.0.0' } else { Get-NormalizedVersion $Version }
    Invoke-WithManifestPublication $publicationVersion {
      Require-Cmd 'bun' 'Install Bun before using -Method bun.'
      $resolved = if ($Version -eq 'latest') { 'latest' } else { Get-NormalizedVersion $Version }
      if ($resolved -eq 'latest') {
        Invoke-Step "bun install -g $Package" { & bun install -g $Package }
      }
      else {
        Invoke-Step "bun install -g $Package@$resolved" { & bun install -g "$Package@$resolved" }
      }
      $resolved = Complete-PackageActiveVersion 'bun' $resolved
      $launcher = Resolve-OwnedPackageLauncher 'bun'
      Write-Manifest 'bun-global' $resolved $launcher
      Complete-PackagePath $launcher
    }
  }
  'source' {
    $publicationVersion = if ($Version -eq 'latest') { '0.0.0' } else { Get-NormalizedVersion $Version }
    Invoke-WithManifestPublication $publicationVersion {
      Require-Cmd 'git' 'Install Git before using -Method source.'
      Require-Cmd 'bun' 'Install Bun before using -Method source.'
      $resolved = if ($Version -eq 'latest') { 'latest' } else { Get-NormalizedVersion $Version }
      $src = if ($env:KUNAI_SOURCE_DIR) { $env:KUNAI_SOURCE_DIR } else { Join-Path $env:LOCALAPPDATA 'kunai\src' }
      if (Test-Path (Join-Path $src '.git')) {
        Invoke-Step "git pull Kunai in $src" { & git -C $src pull --ff-only }
      }
      else {
        Invoke-Step "git clone Kunai into $src" { & git clone --depth 1 'https://github.com/KitsuneKode/kunai.git' $src }
      }
      if (-not $DryRun) {
        Push-Location $src
        try {
          Invoke-Step 'bun install' { & bun install }
          Invoke-Step 'bun run build' { & bun run build }
          Invoke-Step 'bun run link:global' { & bun run link:global }
        }
        finally {
          Pop-Location
        }
      }
      else {
        Invoke-Step 'bun install' { }
        Invoke-Step 'bun run build' { }
        Invoke-Step 'bun run link:global' { }
      }
      $resolved = Complete-PackageActiveVersion 'source' $resolved
      $launcher = Resolve-OwnedPackageLauncher 'source'
      Write-Manifest 'source' $resolved $launcher
      Complete-PackagePath $launcher
    }
  }
}

# Every method, like install.sh: the portable helpers live in Kunai's data dir,
# which an npm, bun or source install uses just the same — gating them on
# -Method binary left those users without mpv guidance or curl-impersonate.
Install-OptionalDeps

if ($DryRun) {
  Write-Host 'Dry run complete.'
}
if ($ProfileDir) {
  if (-not $DryRun) { Write-Host 'Done.' -ForegroundColor Green }
  $binEscaped = $BinPath.Replace("'", "''")
  if (-not $DryRun) { Write-Host "This install belongs to the profile at $ProfileDir." }
  Write-Host "Invoke its profile launcher directly, e.g.:"
  Write-Host "  & '$binEscaped' -S `"Frieren`" -a"
  Write-Host "Update any time:  & '$binEscaped' upgrade"
  Write-Host "Remove:           & '$binEscaped' uninstall"
}
elseif (-not $DryRun) {
  Write-Host ''
  Write-Host 'Done. Type kunai to start.' -ForegroundColor Green
  Write-Host ''
  Write-Host '  kunai -q -S "Dune"     find a film and play it'
  Write-Host '  kunai upgrade          get the newest version'
  Write-Host '  kunai uninstall        remove it'

  # The first run can start here, before anyone has to find a new window. Only
  # someone at the keyboard is asked: -Yes, CI and a pipe never open an app.
  $opens = if ($Method -eq 'binary') { $BinPath } else { (Get-Command kunai -ErrorAction SilentlyContinue).Source }
  $asked = -not $Yes -and -not $env:CI -and -not [Console]::IsInputRedirected -and -not [Console]::IsOutputRedirected
  if ($asked -and $opens -and (Test-Path -LiteralPath $opens)) {
    Write-Host ''
    if ((Read-Host 'Open Kunai now? [Y/n]') -match '^\s*([Yy].*)?$') {
      # The install is finished whatever happens in there.
      try { & $opens } catch { Write-Warn "Kunai did not open: $($_.Exception.Message)" }
      $global:LASTEXITCODE = 0
    }
  }
}
