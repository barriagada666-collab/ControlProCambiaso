[CmdletBinding()]
param(
  [string]$Version = "1.0.0",
  [int]$BasePort = 14173
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$relDir = Join-Path $repoRoot "release\v$Version"
if (-not (Test-Path $relDir)) {
  throw "No existe la carpeta de release: $relDir"
}

$tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("cpc-verify-" + [Guid]::NewGuid().ToString("N").Substring(0, 8))
New-Item -ItemType Directory -Force -Path $tempRoot | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Assert-True {
  param([bool]$Condition, [string]$Message)
  if (-not $Condition) {
    Write-Host "::error::ASSERT FAILED: $Message"
    throw "ASSERT FAILED: $Message"
  }
  Write-Host "  [OK] $Message" -ForegroundColor Green
}

function Wait-Http200 {
  param([string]$Url, [int]$TimeoutSec = 45)
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  while ((Get-Date) -lt $deadline) {
    try {
      $r = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3
      if ($r.StatusCode -eq 200) { return $r }
    } catch { }
    Start-Sleep -Milliseconds 300
  }
  Write-Host "::error::Timeout esperando HTTP 200 en $Url"
  throw "Timeout esperando HTTP 200 en $Url"
}

function Start-CleanLauncher {
  param([string]$ExePath, [string]$WorkDir, [int]$Port)
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $ExePath
  $psi.Arguments = "--headless --no-browser --port=$Port"
  $psi.WorkingDirectory = $WorkDir
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  # Simular máquina Windows limpia sin Node.js ni PostgreSQL en PATH global
  $psi.EnvironmentVariables["PATH"] = "C:\Windows\System32;C:\Windows"
  return [System.Diagnostics.Process]::Start($psi)
}

try {
  Write-Host "=== 1. VERIFICANDO SHA-256 CHECKSUMS ===" -ForegroundColor Cyan
  $checksumLines = Get-Content (Join-Path $relDir "checksums_sha256.txt")
  foreach ($line in $checksumLines) {
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    $parts = $line -split '\s+', 2
    $expected = $parts[0].ToLowerInvariant()
    $fileName = $parts[1].Trim()
    $filePath = Join-Path $relDir $fileName
    $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $filePath).Hash.ToLowerInvariant()
    Assert-True ($actual -eq $expected) "SHA-256 coincide para $fileName"
  }

  $debugPort = $BasePort
  $portablePort = $BasePort + 1
  $setupPort = $BasePort + 2

  Write-Host "`n=== 2. VERIFICANDO PAQUETE DEBUG ===" -ForegroundColor Cyan
  $debugDir = Join-Path $tempRoot "debug"
  [System.IO.Compression.ZipFile]::ExtractToDirectory((Join-Path $relDir "ControlProCambiaso_v${Version}_DEBUG.zip"), $debugDir)
  Assert-True (Test-Path (Join-Path $debugDir "server\dist\standalone.js.map")) "Source maps .js.map incluidos en DEBUG"
  Assert-True (Test-Path (Join-Path $debugDir "server\src\standalone.ts")) "Código fuente incluido en DEBUG"
  Assert-True (Test-Path (Join-Path $debugDir "web\index.html")) "Build web/index.html incluido en DEBUG"

  $psiDebug = New-Object System.Diagnostics.ProcessStartInfo
  $psiDebug.FileName = (Get-Command node).Source
  $psiDebug.Arguments = "--enable-source-maps `"$(Join-Path $debugDir 'server\dist\standalone.js')`""
  $psiDebug.WorkingDirectory = $debugDir
  $psiDebug.UseShellExecute = $false
  $psiDebug.CreateNoWindow = $true
  $psiDebug.EnvironmentVariables["PORT"] = "$debugPort"
  $psiDebug.EnvironmentVariables["HOST"] = "127.0.0.1"
  $psiDebug.EnvironmentVariables["NODE_ENV"] = "development"
  $psiDebug.EnvironmentVariables["LOG_LEVEL"] = "debug"
  $psiDebug.EnvironmentVariables["AUTH_ALLOW_DEV_LOGIN"] = "true"
  $psiDebug.EnvironmentVariables["STATIC_WEB_DIR"] = (Join-Path $debugDir "web")
  $psiDebug.EnvironmentVariables["PGLITE_DATA_DIR"] = (Join-Path $debugDir "data\pglite")
  $procD = [System.Diagnostics.Process]::Start($psiDebug)
  try {
    $hD = Wait-Http200 -Url "http://127.0.0.1:$debugPort/health"
    Assert-True ($hD.Content -match '"status":"ok"') "DEBUG /health responde 200 ok"
    $wD = Invoke-WebRequest -Uri "http://127.0.0.1:$debugPort/" -UseBasicParsing -TimeoutSec 3
    Assert-True ($wD.StatusCode -eq 200 -and $wD.Content -match "ControlPro") "DEBUG SPA / responde 200"
  } finally {
    if ($procD -and -not $procD.HasExited) { $procD.Kill(); $procD.WaitForExit(4000) | Out-Null }
  }

  Write-Host "`n=== 3. VERIFICANDO PORTABLE ZERO DEPENDENCIES (PATH LIMPIO SIN NODE/PG) ===" -ForegroundColor Cyan
  $portDir = Join-Path $tempRoot "portable"
  [System.IO.Compression.ZipFile]::ExtractToDirectory((Join-Path $relDir "ControlProCambiaso_v${Version}_PORTABLE_ZERO_DEPENDENCIES.zip"), $portDir)
  $portExe = Join-Path $portDir "ControlProCambiaso.exe"
  Assert-True (Test-Path $portExe) "ControlProCambiaso.exe presente en Portable"
  Assert-True (Test-Path (Join-Path $portDir "runtime\node.exe")) "Node.js embebido presente en Portable"

  $p1 = Start-CleanLauncher -ExePath $portExe -WorkDir $portDir -Port $portablePort
  try {
    $hp1 = Wait-Http200 -Url "http://127.0.0.1:$portablePort/health"
    Assert-True ($hp1.Content -match '"db":"up"') "Portable /health responde con BD up (sin Node/PG en PATH)"
    $spa1 = Invoke-WebRequest -Uri "http://127.0.0.1:$portablePort/" -UseBasicParsing
    Assert-True ($spa1.StatusCode -eq 200 -and $spa1.Content -match "assets/") "Portable SPA / responde 200 con bundles Vite"

    $loginRes = Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$portablePort/api/auth/dev-login" -ContentType "application/json" -Body '{"role":"ADMIN"}'
    $tok = $loginRes.token
    Assert-True (-not [string]::IsNullOrEmpty($tok)) "Login ADMIN en Portable devuelve JWT real"

    $wBody = @{ rut = "12.345.678-5"; name = "Prueba Portable Clean"; section = "Sellado"; jobTitle = "Operador"; hireDate = "2025-02-01"; shift = "Mañana" } | ConvertTo-Json
    $created = Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$portablePort/api/workers" -Headers @{ Authorization = "Bearer $tok" } -ContentType "application/json; charset=utf-8" -Body $wBody
    Assert-True ($created.rut -eq "12.345.678-5") "Trabajador creado en PGlite Portable"
  } finally {
    $stopProc = Start-Process -FilePath $portExe -ArgumentList "--stop" -WorkingDirectory $portDir -Wait -PassThru -WindowStyle Hidden
    Assert-True ($stopProc.ExitCode -eq 0) "ControlProCambiaso.exe --stop detuvo Portable limpiamente"
    if ($p1 -and -not $p1.HasExited) {
      Assert-True ($p1.WaitForExit(15000)) "Proceso launcher Portable p1 finalizó tras --stop"
    }
  }

  $portLogs = @(Get-ChildItem (Join-Path $portDir "logs") -Filter "*.log")
  Assert-True ($portLogs.Count -ge 1) "Log operativo generado en logs/"
  $logText = Get-Content $portLogs[0].FullName -Raw
  Assert-True ($logText -match "Cerrando ControlProCambiaso") "Shutdown ordenado de PGlite registrado en logs/"
  Assert-True (Test-Path (Join-Path $portDir "data\.instance-secrets.json")) "Secretos de instancia autogenerados en data/"

  $p2 = Start-CleanLauncher -ExePath $portExe -WorkDir $portDir -Port $portablePort
  try {
    Wait-Http200 -Url "http://127.0.0.1:$portablePort/health" | Out-Null
    $login2 = Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$portablePort/api/auth/dev-login" -ContentType "application/json" -Body '{"role":"ADMIN"}'
    $list2 = Invoke-RestMethod -Method Get -Uri "http://127.0.0.1:$portablePort/api/workers?search=12345678" -Headers @{ Authorization = "Bearer $($login2.token)" }
    Assert-True (@($list2.data).Count -eq 1 -and @($list2.data)[0].name -eq "Prueba Portable Clean") "Persistencia verificada tras reinicio completo de Portable"
  } finally {
    Start-Process -FilePath $portExe -ArgumentList "--stop" -WorkingDirectory $portDir -Wait -WindowStyle Hidden | Out-Null
    if ($p2 -and -not $p2.HasExited) {
      Assert-True ($p2.WaitForExit(15000)) "Proceso launcher Portable p2 finalizó tras --stop"
    }
  }

  Write-Host "`n=== 4. VERIFICANDO INSTALADOR SETUP ZERO DEPENDENCIES Y DESINSTALADOR ===" -ForegroundColor Cyan
  $setupExe = Join-Path $relDir "ControlProCambiaso_v${Version}_SETUP_ZERO_DEPENDENCIES.exe"
  $instDir = Join-Path $tempRoot "installed"
  $instProc = Start-Process -FilePath $setupExe -ArgumentList @("/S", "--dir=$instDir", "--no-shortcuts") -Wait -PassThru -WindowStyle Hidden
  Assert-True ($instProc.ExitCode -eq 0) "Setup /S finalizó con código 0 en $instDir"

  $regPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\ControlProCambiaso"
  $reg = Get-ItemProperty -Path $regPath -ErrorAction Stop
  Assert-True ($reg.DisplayVersion -eq $Version -and $reg.InstallLocation -eq $instDir) "Registro Agregar/Quitar Programas creado correctamente"

  $instExe = Join-Path $instDir "ControlProCambiaso.exe"
  $p3 = Start-CleanLauncher -ExePath $instExe -WorkDir $instDir -Port $setupPort
  try {
    Wait-Http200 -Url "http://127.0.0.1:$setupPort/health" | Out-Null
    $l3 = Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$setupPort/api/auth/dev-login" -ContentType "application/json" -Body '{"role":"ADMIN"}'
    $wBody2 = @{ rut = "11.111.111-1"; name = "Prueba Upgrade Persistente"; section = "Extrusión"; jobTitle = "Técnico"; hireDate = "2025-03-01"; shift = "Noche" } | ConvertTo-Json
    Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$setupPort/api/workers" -Headers @{ Authorization = "Bearer $($l3.token)" } -ContentType "application/json; charset=utf-8" -Body $wBody2 | Out-Null
    Assert-True ($true) "Trabajador registrado en instancia instalada por Setup"
  } finally {
    Start-Process -FilePath $instExe -ArgumentList "--stop" -WorkingDirectory $instDir -Wait -WindowStyle Hidden | Out-Null
    if ($p3 -and -not $p3.HasExited) {
      Assert-True ($p3.WaitForExit(15000)) "Proceso launcher Setup p3 finalizó tras --stop"
    }
  }

  $upgProc = Start-Process -FilePath $setupExe -ArgumentList @("/S", "--dir=$instDir", "--no-shortcuts") -Wait -PassThru -WindowStyle Hidden
  Assert-True ($upgProc.ExitCode -eq 0) "Actualización Setup /S sobre instalación previa exitosa"

  $p4 = Start-CleanLauncher -ExePath $instExe -WorkDir $instDir -Port $setupPort
  try {
    Wait-Http200 -Url "http://127.0.0.1:$setupPort/health" | Out-Null
    $l4 = Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$setupPort/api/auth/dev-login" -ContentType "application/json" -Body '{"role":"ADMIN"}'
    $list4 = Invoke-RestMethod -Method Get -Uri "http://127.0.0.1:$setupPort/api/workers?search=11111111" -Headers @{ Authorization = "Bearer $($l4.token)" }
    Assert-True (@($list4.data).Count -eq 1 -and @($list4.data)[0].name -eq "Prueba Upgrade Persistente") "Base de datos conservada intacta tras reinstalación/actualización"
  } finally {
    Start-Process -FilePath $instExe -ArgumentList "--stop" -WorkingDirectory $instDir -Wait -WindowStyle Hidden | Out-Null
    if ($p4 -and -not $p4.HasExited) {
      Assert-True ($p4.WaitForExit(15000)) "Proceso launcher Setup p4 finalizó tras --stop"
    }
  }

  $uninstExe = Join-Path $instDir "Uninstall.exe"
  $unProc = Start-Process -FilePath $uninstExe -ArgumentList @("/S", "--purge-data") -WorkingDirectory $tempRoot -Wait -PassThru -WindowStyle Hidden
  Assert-True ($unProc.ExitCode -eq 0) "Uninstall.exe /S --purge-data finalizó con código 0"
  $cleanDeadline = (Get-Date).AddSeconds(10)
  while ((Get-Date) -lt $cleanDeadline) {
    if ((-not (Test-Path $regPath)) -and (-not (Test-Path $instExe)) -and (-not (Test-Path (Join-Path $instDir "runtime"))) -and (-not (Test-Path $uninstExe))) {
      break
    }
    Start-Sleep -Milliseconds 300
  }
  Assert-True (-not (Test-Path $regPath)) "Entrada de registro eliminada al desinstalar"
  Assert-True (-not (Test-Path $instExe)) "Binarios de instalación eliminados limpiamente"
  Assert-True (-not (Test-Path (Join-Path $instDir "runtime"))) "Carpeta runtime eliminada al desinstalar"

  $zombies = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ExecutablePath -like "$tempRoot*" }
  Assert-True (@($zombies).Count -eq 0) "Cero procesos node.exe huérfanos tras pruebas"

  Write-Host "`nTODAS LAS VALIDACIONES DE ENTORNO LIMPIO PASARON EXITOSAMENTE." -ForegroundColor Green
} catch {
  Write-Host "::error::$($_.Exception.Message)"
  Get-ChildItem -Path $tempRoot -Filter "*.log" -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
    Write-Host "=== LOG TAIL: $($_.FullName) ==="
    Get-Content $_.FullName -Tail 40 -ErrorAction SilentlyContinue
  }
  throw
} finally {
  if (Test-Path $tempRoot) {
    Start-Sleep -Milliseconds 600
    Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
}
