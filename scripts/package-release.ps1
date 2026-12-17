[CmdletBinding()]
param(
  [string]$Version = "1.0.0",
  [switch]$SkipBuild
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Push-Location $repoRoot

try {
  $env:npm_config_script_shell = "pwsh"

  $fxDir = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319"
  $cscExe = Join-Path $fxDir "csc.exe"
  if (-not (Test-Path $cscExe)) {
    throw "No se encontró el compilador C# .NET Framework en $cscExe"
  }

  $nodeExe = (Get-Command node -ErrorAction Stop).Source
  if (-not (Test-Path $nodeExe)) {
    throw "No se encontró node.exe para empaquetado Zero Dependencies."
  }

  Write-Host "=== 1. Verificando iconos corporativos Cambiaso ===" -ForegroundColor Cyan
  $assetsDir = Join-Path $repoRoot "packaging\assets"
  New-Item -ItemType Directory -Force -Path $assetsDir | Out-Null
  $icoPath = Join-Path $assetsDir "cambiaso.ico"
  $logoPng = Join-Path $repoRoot "src\assets\branding\cambiaso-logo-gold.png"
  $bannerBmp = Join-Path $assetsDir "wizard_banner.bmp"

  if (-not (Test-Path $bannerBmp)) {
    throw "Falta el banner corporativo en $bannerBmp"
  }

  Add-Type -AssemblyName System.Drawing
  Add-Type -AssemblyName System.IO.Compression.FileSystem

  $src = [System.Drawing.Bitmap]::FromFile($logoPng)
  try {
    $minX = $src.Width; $minY = 245; $maxX = 0; $maxY = 0
    for ($y = 0; $y -lt [Math]::Min(245, $src.Height); $y++) {
      for ($x = 0; $x -lt $src.Width; $x++) {
        if ($src.GetPixel($x, $y).A -gt 15) {
          if ($x -lt $minX) { $minX = $x }
          if ($x -gt $maxX) { $maxX = $x }
          if ($y -lt $minY) { $minY = $y }
          if ($y -gt $maxY) { $maxY = $y }
        }
      }
    }
    $cw = [Math]::Max(1, $maxX - $minX + 1)
    $ch = [Math]::Max(1, $maxY - $minY + 1)
    $emblem = $src.Clone((New-Object System.Drawing.Rectangle $minX, $minY, $cw, $ch), $src.PixelFormat)
    try {
      $sizes = @(16, 32, 48, 64, 128, 256)
      $pngStreams = New-Object 'System.Collections.Generic.List[byte[]]'
      foreach ($sz in $sizes) {
        $bmp = New-Object System.Drawing.Bitmap $sz, $sz
        try {
          $g = [System.Drawing.Graphics]::FromImage($bmp)
          try {
            $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
            $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $g.Clear([System.Drawing.Color]::FromArgb(8, 40, 64))
            $pad = [int][Math]::Max(1, $sz * 0.12)
            $avail = $sz - (2 * $pad)
            $scale = [Math]::Min($avail / [double]$emblem.Width, $avail / [double]$emblem.Height)
            $dw = [int][Math]::Round($emblem.Width * $scale)
            $dh = [int][Math]::Round($emblem.Height * $scale)
            $dx = [int](($sz - $dw) / 2)
            $dy = [int](($sz - $dh) / 2)
            $g.DrawImage($emblem, $dx, $dy, $dw, $dh)
          } finally {
            $g.Dispose()
          }
          $ms = New-Object System.IO.MemoryStream
          try {
            $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
            $pngStreams.Add($ms.ToArray())
          } finally {
            $ms.Dispose()
          }
        } finally {
          $bmp.Dispose()
        }
      }

      $icoMs = New-Object System.IO.MemoryStream
      $bw = New-Object System.IO.BinaryWriter($icoMs)
      try {
        $bw.Write([UInt16]0)
        $bw.Write([UInt16]1)
        $bw.Write([UInt16]$sizes.Count)
        $offset = 6 + (16 * $sizes.Count)
        for ($i = 0; $i -lt $sizes.Count; $i++) {
          $sz = $sizes[$i]
          $data = $pngStreams[$i]
          $dim = if ($sz -ge 256) { [byte]0 } else { [byte]$sz }
          $bw.Write($dim); $bw.Write($dim); $bw.Write([byte]0); $bw.Write([byte]0)
          $bw.Write([UInt16]1); $bw.Write([UInt16]32)
          $bw.Write([UInt32]$data.Length); $bw.Write([UInt32]$offset)
          $offset += $data.Length
        }
        foreach ($data in $pngStreams) { $bw.Write($data) }
        $bw.Flush()
        [System.IO.File]::WriteAllBytes($icoPath, $icoMs.ToArray())
      } finally {
        $bw.Dispose()
        $icoMs.Dispose()
      }
    } finally {
      $emblem.Dispose()
    }
  } finally {
    $src.Dispose()
  }

  if (-not $SkipBuild) {
    Write-Host "=== 2. Compilando backend ESM y frontend Vite ===" -ForegroundColor Cyan
    Push-Location (Join-Path $repoRoot "server")
    try {
      npm run build
      if ($LASTEXITCODE -ne 0) { throw "Falló build del servidor ($LASTEXITCODE)" }
    } finally {
      Pop-Location
    }

    npm run build
    if ($LASTEXITCODE -ne 0) { throw "Falló build del frontend ($LASTEXITCODE)" }
  }

  $outRoot = Join-Path $repoRoot "packaging\out"
  if (Test-Path $outRoot) { Remove-Item -LiteralPath $outRoot -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $outRoot | Out-Null

  $releaseDir = Join-Path $repoRoot "release\v$Version"
  if (Test-Path $releaseDir) { Remove-Item -LiteralPath $releaseDir -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $releaseDir | Out-Null

  Write-Host "=== 3. Instalando dependencias solo-producción del servidor ===" -ForegroundColor Cyan
  $prodDepsDir = Join-Path $outRoot "prod-deps"
  New-Item -ItemType Directory -Force -Path $prodDepsDir | Out-Null
  Copy-Item (Join-Path $repoRoot "server\package.json") $prodDepsDir
  Copy-Item (Join-Path $repoRoot "server\package-lock.json") $prodDepsDir
  Push-Location $prodDepsDir
  npm ci --omit=dev --ignore-scripts --silent
  if ($LASTEXITCODE -ne 0) { throw "Falló npm ci --omit=dev ($LASTEXITCODE)" }
  Pop-Location

  # Depurar archivos puramente de desarrollo/documentación dentro de node_modules manteniendo intacto runtime y WASM PGlite
  Get-ChildItem (Join-Path $prodDepsDir "node_modules") -Recurse -File -Include "*.d.ts", "*.d.mts", "*.d.cts", "*.js.map" |
    Remove-Item -Force -ErrorAction SilentlyContinue

  Write-Host "=== 4. Compilando ejecutables nativos Windows (.NET 4 x64) ===" -ForegroundColor Cyan
  $binDir = Join-Path $outRoot "bin"
  New-Item -ItemType Directory -Force -Path $binDir | Out-Null

  $safeVer = ($Version -replace '[^0-9A-Za-z._-]', '')
  $buildInfoCs = Join-Path $outRoot "ControlProBuildInfo.cs"
  [System.IO.File]::WriteAllText($buildInfoCs, "internal static class ControlProBuildInfo { public const string Version = `"$safeVer`"; }`r`n", (New-Object System.Text.UTF8Encoding $false))

  $launcherExe = Join-Path $binDir "ControlProCambiaso.exe"
  & $cscExe /nologo /warnaserror /target:winexe /platform:x64 /optimize+ `
    /r:System.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll `
    /win32icon:"$icoPath" `
    /out:"$launcherExe" `
    (Join-Path $repoRoot "packaging\ControlProLauncher.cs") `
    "$buildInfoCs"
  if ($LASTEXITCODE -ne 0) { throw "Error compilando ControlProLauncher.cs" }

  $uninstallExe = Join-Path $binDir "Uninstall.exe"
  & $cscExe /nologo /warnaserror /target:winexe /platform:x64 /optimize+ `
    /r:System.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll `
    /win32icon:"$icoPath" `
    /out:"$uninstallExe" `
    (Join-Path $repoRoot "packaging\ControlProUninstall.cs") `
    "$buildInfoCs"
  if ($LASTEXITCODE -ne 0) { throw "Error compilando ControlProUninstall.cs" }

  Write-Host "=== 5. Empaquetando distribución DEBUG ===" -ForegroundColor Cyan
  $debugStage = Join-Path $outRoot "staging-debug"
  $debugApi = Join-Path $debugStage "server"
  $debugWeb = Join-Path $debugStage "web"
  New-Item -ItemType Directory -Force -Path $debugApi, $debugWeb | Out-Null

  Copy-Item (Join-Path $repoRoot "server\dist") (Join-Path $debugApi "dist") -Recurse
  Copy-Item (Join-Path $repoRoot "server\src") (Join-Path $debugApi "src") -Recurse
  Copy-Item (Join-Path $repoRoot "server\drizzle") (Join-Path $debugApi "drizzle") -Recurse
  Copy-Item (Join-Path $repoRoot "server\package.json") $debugApi
  Copy-Item (Join-Path $repoRoot "server\package-lock.json") $debugApi
  Copy-Item (Join-Path $repoRoot "server\tsconfig.json") $debugApi
  Copy-Item (Join-Path $repoRoot "server\tsconfig.build.json") $debugApi
  Copy-Item (Join-Path $prodDepsDir "node_modules") (Join-Path $debugApi "node_modules") -Recurse
  Copy-Item (Join-Path $repoRoot "dist\*") $debugWeb -Recurse

  $debugEnv = @"
NODE_ENV=development
HOST=127.0.0.1
PORT=4173
LOG_LEVEL=debug
AUTH_ALLOW_DEV_LOGIN=true
PGLITE_DATA_DIR=./data/pglite
STATIC_WEB_DIR=./web
"@
  [System.IO.File]::WriteAllText((Join-Path $debugStage ".env.debug.example"), $debugEnv, (New-Object System.Text.UTF8Encoding $false))

  $debugRunner = @"
`$ErrorActionPreference = 'Stop'
`$root = Split-Path -Parent `$MyInvocation.MyCommand.Path
`$env:NODE_ENV = 'development'
`$env:HOST = if (`$env:HOST) { `$env:HOST } else { '127.0.0.1' }
`$env:PORT = if (`$env:PORT) { `$env:PORT } else { '4173' }
`$env:LOG_LEVEL = 'debug'
`$env:AUTH_ALLOW_DEV_LOGIN = 'true'
`$env:STATIC_WEB_DIR = Join-Path `$root 'web'
`$env:PGLITE_DATA_DIR = Join-Path `$root 'data\pglite'
New-Item -ItemType Directory -Force -Path `$env:PGLITE_DATA_DIR | Out-Null
Write-Host "Iniciando ControlPro Cambiaso DEBUG en http://`$(`$env:HOST):`$(`$env:PORT) ..." -ForegroundColor Cyan
& node --enable-source-maps (Join-Path `$root 'server\dist\standalone.js')
"@
  [System.IO.File]::WriteAllText((Join-Path $debugStage "Iniciar_Debug.ps1"), $debugRunner, (New-Object System.Text.UTF8Encoding $false))

  $debugReadme = @"
ControlPro Cambiaso v$Version - Paquete DEBUG
=============================================
Contenido:
- server/dist/ (JS compilado + source maps .js.map)
- server/src/ (codigo fuente TypeScript de referencia)
- server/drizzle/ (migraciones 0000..0007)
- server/node_modules/ (dependencias runtime preinstaladas)
- web/ (build estatico Vite)
- Iniciar_Debug.ps1 (arranque con --enable-source-maps y LOG_LEVEL=debug)

Uso rapido (requiere Node.js >= 22 en PATH para modo debug):
  pwsh -File .\Iniciar_Debug.ps1
"@
  [System.IO.File]::WriteAllText((Join-Path $debugStage "README_DEBUG.txt"), $debugReadme, (New-Object System.Text.UTF8Encoding $false))

  $debugZip = Join-Path $releaseDir "ControlProCambiaso_v${Version}_DEBUG.zip"
  [System.IO.Compression.ZipFile]::CreateFromDirectory($debugStage, $debugZip, [System.IO.Compression.CompressionLevel]::Optimal, $false)

  Write-Host "=== 6. Empaquetando distribución PORTABLE ZERO DEPENDENCIES ===" -ForegroundColor Cyan
  $portableStage = Join-Path $outRoot "staging-portable"
  $pRuntime = Join-Path $portableStage "runtime"
  $pApi = Join-Path $pRuntime "api"
  $pWeb = Join-Path $pRuntime "web"
  New-Item -ItemType Directory -Force -Path $pApi, $pWeb, (Join-Path $portableStage "data"), (Join-Path $portableStage "logs") | Out-Null

  Copy-Item $launcherExe (Join-Path $portableStage "ControlProCambiaso.exe")
  Copy-Item $nodeExe (Join-Path $pRuntime "node.exe")
  Copy-Item (Join-Path $repoRoot "dist\*") $pWeb -Recurse

  Copy-Item (Join-Path $repoRoot "server\dist") (Join-Path $pApi "dist") -Recurse
  Get-ChildItem (Join-Path $pApi "dist") -Recurse -File -Filter "*.js.map" | Remove-Item -Force -ErrorAction SilentlyContinue
  Copy-Item (Join-Path $repoRoot "server\drizzle") (Join-Path $pApi "drizzle") -Recurse
  Copy-Item (Join-Path $repoRoot "server\package.json") (Join-Path $pApi "package.json")
  Copy-Item (Join-Path $prodDepsDir "node_modules") (Join-Path $pApi "node_modules") -Recurse

  $portableReadme = @"
ControlPro Cambiaso v$Version - Portable Zero Dependencies
===========================================================
No requiere Node.js, PostgreSQL, Docker ni instalacion previa en Windows 10/11 (x64).

Ejecucion:
  1. Descomprima esta carpeta en cualquier ruta con permisos de escritura.
  2. Ejecute ControlProCambiaso.exe
  3. Sus datos se almacenan localmente de forma persistente en la subcarpeta data\
  4. Los registros operativos se guardan en la subcarpeta logs\

Opciones CLI avanzadas:
  ControlProCambiaso.exe --headless --no-browser --port=4173
  ControlProCambiaso.exe --stop
"@
  [System.IO.File]::WriteAllText((Join-Path $portableStage "LEEME.txt"), $portableReadme, (New-Object System.Text.UTF8Encoding $false))

  $portableZip = Join-Path $releaseDir "ControlProCambiaso_v${Version}_PORTABLE_ZERO_DEPENDENCIES.zip"
  [System.IO.Compression.ZipFile]::CreateFromDirectory($portableStage, $portableZip, [System.IO.Compression.CompressionLevel]::Optimal, $false)

  Write-Host "=== 7. Generando INSTALADOR ZERO DEPENDENCIES (.exe nativo) ===" -ForegroundColor Cyan
  $payloadStage = Join-Path $outRoot "staging-payload"
  Copy-Item $portableStage $payloadStage -Recurse
  Copy-Item $uninstallExe (Join-Path $payloadStage "Uninstall.exe")
  $payloadZip = Join-Path $outRoot "ControlProPayload.zip"
  [System.IO.Compression.ZipFile]::CreateFromDirectory($payloadStage, $payloadZip, [System.IO.Compression.CompressionLevel]::Optimal, $false)

  $setupExe = Join-Path $releaseDir "ControlProCambiaso_v${Version}_SETUP_ZERO_DEPENDENCIES.exe"
  & $cscExe /nologo /warnaserror /target:winexe /platform:x64 /optimize+ `
    /r:System.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll `
    /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll `
    /win32icon:"$icoPath" `
    /resource:"$bannerBmp,WizardBanner.bmp" `
    /resource:"$payloadZip,ControlProPayload.zip" `
    /out:"$setupExe" `
    (Join-Path $repoRoot "packaging\ControlProSetup.cs") `
    "$buildInfoCs"
  if ($LASTEXITCODE -ne 0) { throw "Error compilando ControlProSetup.cs" }

  Write-Host "=== 8. Calculando SHA-256 checksums_sha256.txt ===" -ForegroundColor Cyan
  $artifacts = @($debugZip, $portableZip, $setupExe)
  $shaLines = foreach ($file in $artifacts) {
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash.ToLowerInvariant()
    "$hash  $(Split-Path -Leaf $file)"
  }
  $checksumsPath = Join-Path $releaseDir "checksums_sha256.txt"
  [System.IO.File]::WriteAllLines($checksumsPath, $shaLines, (New-Object System.Text.UTF8Encoding $false))

  Write-Host "`nArtefactos generados en ${releaseDir}:" -ForegroundColor Green
  Get-ChildItem $releaseDir | Select-Object Name, @{N='SizeMB';E={[Math]::Round($_.Length / 1MB, 2)}} | Format-Table -AutoSize
  Get-Content $checksumsPath | Write-Host
} finally {
  Pop-Location
}
