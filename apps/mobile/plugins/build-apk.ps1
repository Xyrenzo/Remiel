# One-command debug APK: web UI -> cap sync -> agent bundle + basemap (Gradle preBuild) -> assembleDebug.
# Run from any directory after `npm install` in the repository root. Only one Gradle build at a time.
# -Install also runs `adb install -r`. -Clean runs `gradlew clean` first.
# -OutputDirectory sets the directory for the copied APK.
param([switch]$Install, [switch]$Clean, [string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
$mobile = Split-Path $PSScriptRoot -Parent
$android = Join-Path $mobile 'android'
$cache = if ($env:REMIEL_CACHE) { $env:REMIEL_CACHE } else { 'C:\Users\kwezz\.t3\projects\remiel\.cache' }

if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
if (-not (Test-Path (Join-Path $env:ANDROID_HOME 'platforms'))) { throw "Android SDK not found: $env:ANDROID_HOME" }
$jdk = Get-ChildItem 'C:\Program Files\Java' -Directory -Filter 'jdk-21*' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($jdk) { $env:JAVA_HOME = $jdk.FullName }
if (-not $env:JAVA_HOME) { throw 'JDK 21 not found; set JAVA_HOME' }

$sdk = ($env:ANDROID_HOME -replace '\\', '/') -replace ':', '\:'
Set-Content -Path (Join-Path $android 'local.properties') -Value "sdk.dir=$sdk" -Encoding ascii

Push-Location $mobile
try {
    cmd /c 'npm run build'
    if ($LASTEXITCODE) { throw 'Web build failed' }
    cmd /c 'npx cap sync android'
    if ($LASTEXITCODE) { throw 'cap sync failed' }
    Set-Location $android
    $tasks = if ($Clean) { 'clean assembleDebug' } else { 'assembleDebug' }
    cmd /c ".\gradlew.bat $tasks --console=plain"
    if ($LASTEXITCODE) { throw 'Gradle build failed' }
} finally { Pop-Location }

$apk = Join-Path $android 'app\build\outputs\apk\debug\app-debug.apk'
$out = if ($OutputDirectory) { $OutputDirectory } else { Join-Path $cache 'build\S7-ANDROID' }
New-Item -ItemType Directory -Force $out | Out-Null
$copy = Join-Path $out 'remiel-debug.apk'
Copy-Item $apk $copy -Force
$hash = (Get-FileHash $copy -Algorithm SHA256).Hash.ToLower()
"APK: $copy"
"bytes: $((Get-Item $copy).Length)"
"sha256: $hash"
"commit: $(git -C $mobile rev-parse --short HEAD)"
if ($Install) { & (Join-Path $env:ANDROID_HOME 'platform-tools\adb.exe') install -r $copy }
