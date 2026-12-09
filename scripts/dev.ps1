$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$backendRoot = Join-Path $repoRoot "backend"
$frontendRoot = Join-Path $repoRoot "frontend"
$defaultPythonPath = Join-Path $backendRoot ".venv\Scripts\python.exe"
$voiceRoot = if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA "TIA\voice-prototype" } else { $null }
$voicePythonPath = if ($voiceRoot) { Join-Path $voiceRoot "venv\Scripts\python.exe" } else { $null }
$pythonPath = $defaultPythonPath
if ($env:TIA_DEV_PYTHON) {
  $resolvedPython = Resolve-Path -LiteralPath $env:TIA_DEV_PYTHON -ErrorAction Stop
  $pythonPath = $resolvedPython.Path
} elseif ($voicePythonPath -and (Test-Path -LiteralPath $voicePythonPath)) {
  $packageCheck = & $voicePythonPath -B -c "import importlib.util; names=('fastapi','uvicorn','pydantic','ddgs','scrapling','playwright','faster_whisper','ctranslate2','av','sherpa_onnx','piper_phonemize','soundfile'); missing=[name for name in names if importlib.util.find_spec(name) is None]; print(', '.join(missing)); raise SystemExit(bool(missing))"
  $packageCheckExit = $LASTEXITCODE
  $dependencyCheck = & $voicePythonPath -B -m pip check 2>&1
  $dependencyCheckExit = $LASTEXITCODE
  if ($packageCheckExit -eq 0 -and $dependencyCheckExit -eq 0) {
    $pythonPath = $voicePythonPath
    Write-Host "Using the compatible isolated voice environment for the development backend."
  } else {
    Write-Warning "The isolated voice environment is incomplete or has dependency conflicts; using the main backend environment. Local STT may be unavailable."
    if ($packageCheckExit -ne 0 -and $packageCheck) { Write-Warning "Missing backend/voice packages: $packageCheck" }
    if ($dependencyCheckExit -ne 0 -and $dependencyCheck) { Write-Warning ($dependencyCheck -join " ") }
  }
}

if (-not (Test-Path -LiteralPath $pythonPath)) {
  throw "TIA's selected backend Python executable is missing. Create backend\.venv, prepare the isolated voice environment, or set TIA_DEV_PYTHON to an existing Python executable."
}

$frontendPortProbe = [System.Net.Sockets.TcpClient]::new()
try {
  $frontendPortProbe.Connect("127.0.0.1", 1420)
  throw "Port 1420 is already in use. Close the existing Vite/TIA dev server before starting TIA."
} catch [System.Net.Sockets.SocketException] {
  # No listener is present; Vite can safely claim its configured port.
} finally {
  $frontendPortProbe.Dispose()
}

$portProbe = [System.Net.Sockets.TcpClient]::new()
try {
  $portProbe.Connect("127.0.0.1", 8000)
  throw "Port 8000 is already in use. Stop the existing listener before starting TIA."
} catch [System.Net.Sockets.SocketException] {
  # No listener is present; the backend can safely claim the configured port.
} finally {
  $portProbe.Dispose()
}

$sessionToken = (& $pythonPath -c "import secrets; print(secrets.token_urlsafe(32))").Trim()
if ($LASTEXITCODE -ne 0 -or $sessionToken.Length -lt 43) {
  throw "Could not generate a local API session credential."
}

$previousApiToken = [Environment]::GetEnvironmentVariable("TIA_API_TOKEN", "Process")
$previousApiPort = [Environment]::GetEnvironmentVariable("TIA_API_PORT", "Process")
$previousSttModelDir = [Environment]::GetEnvironmentVariable("TIA_STT_MODEL_DIR", "Process")
$previousTtsModelDirEn = [Environment]::GetEnvironmentVariable("TIA_TTS_MODEL_DIR_EN", "Process")
$previousTtsModelDirUr = [Environment]::GetEnvironmentVariable("TIA_TTS_MODEL_DIR_UR", "Process")
if ([string]::IsNullOrWhiteSpace($env:TIA_STT_MODEL_DIR)) {
  if ($voiceRoot) {
    $env:TIA_STT_MODEL_DIR = Join-Path $voiceRoot "models\faster-whisper-small"
  }
} else {
  $env:TIA_STT_MODEL_DIR = [Environment]::ExpandEnvironmentVariables($env:TIA_STT_MODEL_DIR)
}
if ([string]::IsNullOrWhiteSpace($env:TIA_TTS_MODEL_DIR_EN)) {
  if ($voiceRoot) { $env:TIA_TTS_MODEL_DIR_EN = Join-Path $voiceRoot "models\tts\en_US-joe-medium" }
} else {
  $env:TIA_TTS_MODEL_DIR_EN = [Environment]::ExpandEnvironmentVariables($env:TIA_TTS_MODEL_DIR_EN)
}
if ([string]::IsNullOrWhiteSpace($env:TIA_TTS_MODEL_DIR_UR)) {
  if ($voiceRoot) { $env:TIA_TTS_MODEL_DIR_UR = Join-Path $voiceRoot "models\tts\ur_PK-fasih-medium-v2" }
} else {
  $env:TIA_TTS_MODEL_DIR_UR = [Environment]::ExpandEnvironmentVariables($env:TIA_TTS_MODEL_DIR_UR)
}

$env:TIA_API_TOKEN = $sessionToken
$env:TIA_API_PORT = "8000"
$backendProcess = $null
try {
  $backendProcess = Start-Process `
    -FilePath $pythonPath `
    -ArgumentList @("-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000") `
    -WorkingDirectory $backendRoot `
    -NoNewWindow `
    -PassThru

  $backendReady = $false
  for ($attempt = 0; $attempt -lt 60; $attempt++) {
    if ($backendProcess.HasExited) {
      throw "TIA's backend exited during startup. Check the backend error output above."
    }
    try {
      $health = Invoke-RestMethod -Uri "http://127.0.0.1:8000/health" -TimeoutSec 1
      if ($health.status -eq "healthy" -and $health.app -eq "TIA") {
        $backendReady = $true
        break
      }
    } catch {
      Start-Sleep -Milliseconds 500
    }
  }
  if (-not $backendReady) {
    throw "TIA's backend did not become ready within 30 seconds."
  }

  # Report the effective web-search setting of the backend process that is actually
  # serving requests. The bearer token is only sent to this loopback backend and is
  # never printed.
  try {
    $status = Invoke-RestMethod -Uri "http://127.0.0.1:8000/api/v1/status" -Headers @{ Authorization = "Bearer $sessionToken" } -TimeoutSec 5
    Write-Host "TIA backend PID $($status.process_id): web_search_enabled=$($status.web_search_enabled)"
    if (-not $status.web_search_enabled) {
      Write-Warning "Web search is OFF for this backend. Set `$env:TIA_WEB_SEARCH_ENABLED = 'true' in this PowerShell session before running scripts\dev.ps1."
    }
  } catch {
    Write-Warning "Could not read the backend's runtime status (older backend build?)."
  }

  try {
    $voiceStatus = Invoke-RestMethod -Uri "http://127.0.0.1:8000/api/v1/voice/status" -Headers @{ Authorization = "Bearer $sessionToken" } -TimeoutSec 5
    if ($voiceStatus.stt.available) {
      Write-Host "TIA local STT: model files available; CPU int8 model initialization occurs on first transcription."
    } else {
      Write-Warning "TIA local STT unavailable: $($voiceStatus.detail)"
    }
    Write-Host "TIA local TTS: English=$($voiceStatus.tts.languages.en); Urdu=$($voiceStatus.tts.languages.ur)"
  } catch {
    Write-Warning "Could not read local STT status from the development backend."
  }

  Push-Location $frontendRoot
  try {
    & npm.cmd run tauri dev
    if ($LASTEXITCODE -ne 0) {
      throw "TIA's desktop development app exited with code $LASTEXITCODE."
    }
  } finally {
    Pop-Location
  }
} finally {
  if ($backendProcess -and -not $backendProcess.HasExited) {
    Stop-Process -Id $backendProcess.Id -Force
  }
  foreach ($entry in @(
    @{ Name = "TIA_API_TOKEN"; Value = $previousApiToken },
    @{ Name = "TIA_API_PORT"; Value = $previousApiPort },
    @{ Name = "TIA_STT_MODEL_DIR"; Value = $previousSttModelDir },
    @{ Name = "TIA_TTS_MODEL_DIR_EN"; Value = $previousTtsModelDirEn },
    @{ Name = "TIA_TTS_MODEL_DIR_UR"; Value = $previousTtsModelDirUr }
  )) {
    if ($null -eq $entry.Value) {
      Remove-Item "Env:$($entry.Name)" -ErrorAction SilentlyContinue
    } else {
      Set-Item "Env:$($entry.Name)" -Value $entry.Value
    }
  }
}
