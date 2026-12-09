<#
  Mail-Studio von Windows aus auf den VPS bringen.

    .\deploy\deploy.ps1 -Server root@DEINE-IP
    .\deploy\deploy.ps1 -Server root@DEINE-IP -RemoteDir /var/www/mail-studio -SkipTests

  Uebertragen wird nur gebauter Code. Die .env und der Ordner data/ auf dem Server
  werden nie angefasst.
#>
param(
  [Parameter(Mandatory = $true)][string]$Server,
  [string]$RemoteDir = "/var/www/mail-studio",
  [switch]$SkipTests
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

function Invoke-Step([string]$Title, [string]$Dir, [string]$Command) {
  Write-Host "==> $Title" -ForegroundColor Cyan
  Push-Location $Dir
  try {
    cmd /c $Command
    if ($LASTEXITCODE -ne 0) { throw "Schritt fehlgeschlagen: $Title" }
  }
  finally { Pop-Location }
}

Invoke-Step "Backend: Abhaengigkeiten" "$root\server" "npm ci"
Invoke-Step "Frontend: Abhaengigkeiten" "$root\web" "npm ci"
if (-not $SkipTests) {
  Invoke-Step "Backend: Tests" "$root\server" "npm test"
  Invoke-Step "Frontend: Tests" "$root\web" "npm test"
}
Invoke-Step "Backend: Build" "$root\server" "npm run build"
Invoke-Step "Frontend: Build" "$root\web" "npm run build"

$archive = Join-Path $env:TEMP "mail-studio-deploy.tar.gz"
if (Test-Path $archive) { Remove-Item $archive -Force }
Write-Host "==> Paket schnueren" -ForegroundColor Cyan
tar -czf $archive -C $root server/dist server/package.json server/package-lock.json web/dist deploy/ecosystem.config.cjs
if ($LASTEXITCODE -ne 0) { throw "tar fehlgeschlagen" }

Write-Host "==> Hochladen nach $Server" -ForegroundColor Cyan
scp $archive "${Server}:/tmp/mail-studio-deploy.tar.gz"
if ($LASTEXITCODE -ne 0) { throw "scp fehlgeschlagen" }

# Eine einzige Zeile: so koennen Windows-Zeilenenden die Befehle auf dem Server nicht stoeren.
$steps = @(
  "set -e",
  "mkdir -p $RemoteDir/.incoming $RemoteDir/server $RemoteDir/web $RemoteDir/deploy",
  "tar -xzf /tmp/mail-studio-deploy.tar.gz -C $RemoteDir/.incoming",
  "rm -rf $RemoteDir/server/dist $RemoteDir/web/dist",
  "mv $RemoteDir/.incoming/server/dist $RemoteDir/server/dist",
  "mv $RemoteDir/.incoming/web/dist $RemoteDir/web/dist",
  "cp $RemoteDir/.incoming/server/package.json $RemoteDir/.incoming/server/package-lock.json $RemoteDir/server/",
  "cp $RemoteDir/.incoming/deploy/ecosystem.config.cjs $RemoteDir/deploy/",
  "rm -rf $RemoteDir/.incoming /tmp/mail-studio-deploy.tar.gz",
  "cd $RemoteDir/server",
  "npm ci --omit=dev --no-audit --no-fund",
  "if [ -f .env ]; then pm2 startOrReload ../deploy/ecosystem.config.cjs --update-env && pm2 save; else echo 'Noch keine .env: jetzt auf dem Server npm run setup ausfuehren.'; fi"
)
Write-Host "==> Auf dem Server einspielen" -ForegroundColor Cyan
ssh $Server ($steps -join " && ")
if ($LASTEXITCODE -ne 0) { throw "Einspielen auf dem Server fehlgeschlagen" }

Remove-Item $archive -Force
Write-Host "Fertig." -ForegroundColor Green
