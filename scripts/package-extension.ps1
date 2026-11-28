param(
  [string]$Version = ""
)

$ErrorActionPreference = "Stop"

$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
Push-Location $Root

try {
  $Manifest = Get-Content -Raw -Encoding UTF8 -LiteralPath "manifest.json" | ConvertFrom-Json
  if (-not $Version) {
    $Version = $Manifest.version
  }

  if (-not $Version) {
    throw "Unable to determine package version from manifest.json"
  }
  if ($Version -notmatch '^\d+(\.\d+){1,3}$') {
    throw "Invalid extension version: $Version"
  }

  $DistDir = Join-Path $Root "dist"
  New-Item -ItemType Directory -Force -Path $DistDir | Out-Null

  $ZipPath = Join-Path $DistDir "bookmarkwall-$Version.zip"
  $Include = @(
    "manifest.json",
    "index.html",
    "background.js",
    "src",
    "_locales",
    "assets/icon16.png",
    "assets/icon32.png",
    "assets/icon128.png",
    "assets/onboarding/github.webp",
    "assets/onboarding/mdn.webp",
    "LICENSE"
  )

  foreach ($Path in $Include) {
    if (-not (Test-Path -LiteralPath $Path)) {
      throw "Package input not found: $Path"
    }
  }

  if (Test-Path -LiteralPath $ZipPath) {
    Remove-Item -LiteralPath $ZipPath -Force
  }

  # Keep repository-relative paths without staging/copying the entire repository.
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $Archive = [System.IO.Compression.ZipFile]::Open($ZipPath, [System.IO.Compression.ZipArchiveMode]::Create)
  $RootPath = [System.IO.Path]::GetFullPath($Root.Path).TrimEnd('\') + '\'
  try {
    foreach ($InputPath in $Include) {
      $Files = Get-ChildItem -LiteralPath (Join-Path $Root $InputPath) -File -Recurse
      foreach ($File in $Files) {
        $AbsolutePath = [System.IO.Path]::GetFullPath($File.FullName)
        if (-not $AbsolutePath.StartsWith($RootPath, [System.StringComparison]::OrdinalIgnoreCase)) {
          throw "Package input escaped the workspace: $AbsolutePath"
        }
        $Entry = $AbsolutePath.Substring($RootPath.Length).Replace('\', '/')
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($Archive, $AbsolutePath, $Entry, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
      }
    }
  }
  finally { $Archive.Dispose() }
  Write-Host "Created $ZipPath"
}
finally {
  Pop-Location
}
