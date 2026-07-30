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

  $DistDir = Join-Path $Root "dist"
  New-Item -ItemType Directory -Force -Path $DistDir | Out-Null

  $ZipPath = Join-Path $DistDir "bookmarkwall-$Version.zip"
  $Include = @(
    "manifest.json",
    "index.html",
    "background.js",
    "src",
    "assets",
    "docs",
    "README.md",
    "LICENSE",
    "package.json"
  )

  foreach ($Path in $Include) {
    if (-not (Test-Path -LiteralPath $Path)) {
      throw "Package input not found: $Path"
    }
  }

  if (Test-Path -LiteralPath $ZipPath) {
    Remove-Item -LiteralPath $ZipPath -Force
  }

  Compress-Archive -Path $Include -DestinationPath $ZipPath -Force
  Write-Host "Created $ZipPath"
}
finally {
  Pop-Location
}
