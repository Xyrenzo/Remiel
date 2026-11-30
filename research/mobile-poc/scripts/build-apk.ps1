# Remiel mobile PoC: one-shot debug APK build (Windows PowerShell 5.1+).
# Finds JDK 21 (never Android Studio's JBR 25) and the Android SDK, writes android/local.properties,
# runs web build + offline check + cap sync, then gradlew assembleDebug, and prints APK path/size/time.
# Usage (from research/mobile-poc):  powershell -ExecutionPolicy Bypass -File scripts\build-apk.ps1 [-Install]
param([switch]$Install)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

function Find-Jdk21 {
  $cands = @()
  if ($env:JAVA_HOME) { $cands += $env:JAVA_HOME }
  foreach ($base in @("$env:ProgramFiles\Eclipse Adoptium", "$env:ProgramFiles\Java", "$env:ProgramFiles\Microsoft", "$env:ProgramFiles\Zulu")) {
    if (Test-Path $base) { $cands += (Get-ChildItem $base -Directory | Where-Object { $_.Name -match '21' } | ForEach-Object FullName) }
  }
  foreach ($c in $cands) {
    $rel = Join-Path $c 'release'
    if ((Test-Path $rel) -and ((Get-Content $rel -Raw) -match 'JAVA_VERSION="21')) { return $c }
  }
  return $null
}
function Find-Sdk {
  foreach ($c in @($env:ANDROID_HOME, $env:ANDROID_SDK_ROOT, "$env:LOCALAPPDATA\Android\Sdk")) {
    if ($c -and (Test-Path (Join-Path $c 'platform-tools'))) { return $c }
  }
  return $null
}

$jdk = Find-Jdk21; $sdk = Find-Sdk
Write-Host "JDK 21: $jdk"; Write-Host "SDK:    $sdk"
if (-not $jdk) { throw 'JDK 21 not found (install Temurin 21 or set JAVA_HOME to it)' }
if (-not $sdk) { throw 'Android SDK not found (expected %LOCALAPPDATA%\Android\Sdk with platform-tools)' }
$env:JAVA_HOME = $jdk; $env:ANDROID_HOME = $sdk; $env:ANDROID_SDK_ROOT = $sdk
$env:Path = "$jdk\bin;$sdk\platform-tools;$env:Path"
foreach ($need in @('platforms\android-36', 'build-tools\35.0.0')) {
  if (-not (Test-Path (Join-Path $sdk $need))) { Write-Warning "SDK component missing: $need (AGP may auto-download it if licenses are accepted)" }
}
$sdkProp = ($sdk -replace '\\', '\\')
Set-Content -Path (Join-Path $root 'android\local.properties') -Value "sdk.dir=$sdkProp" -Encoding ASCII

Push-Location $root
try {
  $t0 = Get-Date
  npm run sync
  if ($LASTEXITCODE -ne 0) { throw "npm run sync failed ($LASTEXITCODE)" }
  $t1 = Get-Date
  Push-Location android
  & .\gradlew.bat assembleDebug --console=plain *>&1 | Tee-Object -FilePath (Join-Path $root 'gradle-build.log') | Select-Object -Last 40
  $code = $LASTEXITCODE
  Pop-Location
  $t2 = Get-Date
  if ($code -ne 0) { throw "gradlew assembleDebug failed ($code) - see gradle-build.log" }
  $apk = Join-Path $root 'android\app\build\outputs\apk\debug\app-debug.apk'
  $size = (Get-Item $apk).Length
  $report = [ordered]@{
    apk = $apk; apk_bytes = $size; apk_mb = [math]::Round($size / 1MB, 1)
    web_sync_s = [math]::Round(($t1 - $t0).TotalSeconds, 1); gradle_s = [math]::Round(($t2 - $t1).TotalSeconds, 1)
    jdk = $jdk; sdk = $sdk; built_at = (Get-Date).ToString('s')
  }
  $report | ConvertTo-Json | Set-Content -Path (Join-Path $root 'apk-build-report.json') -Encoding UTF8
  $report | ConvertTo-Json
  & "$sdk\platform-tools\adb.exe" devices
  if ($Install) { & "$sdk\platform-tools\adb.exe" install -r $apk }
} finally { Pop-Location }
