# Sign the unsigned release APK with the local release key (never committed).
# Key and passwords live in $REMIEL_CACHE\signing\remiel-release.{jks,properties} (gitignored .cache).
# Usage: powershell -ExecutionPolicy Bypass -File apps\mobile\plugins\sign-release.ps1 [-Unsigned <apk>] [-Out <apk>]
param([string]$Unsigned, [string]$Out)
$ErrorActionPreference = 'Stop'
$cache = if ($env:REMIEL_CACHE) { $env:REMIEL_CACHE } else { 'C:\Users\kwezz\.t3\projects\remiel\.cache' }
$build = Join-Path $cache 'build\S7-ANDROID'
if (-not $Unsigned) { $Unsigned = Join-Path $build 'remiel-release-unsigned.apk' }
if (-not $Out) { $Out = Join-Path $build 'remiel-release.apk' }
$props = Join-Path $cache 'signing\remiel-release.properties'
if (-not (Test-Path $props)) { throw "Release key properties not found: $props" }
$p = @{}
Get-Content $props | ForEach-Object { if ($_ -match '^\s*([^=]+)=(.*)$') { $p[$Matches[1].Trim()] = $Matches[2] } }
$jks = Join-Path (Split-Path $props) $p['storeFile']

if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
$bt = Get-ChildItem (Join-Path $env:ANDROID_HOME 'build-tools') -Directory | Sort-Object Name -Descending | Select-Object -First 1
$jdk = Get-ChildItem 'C:\Program Files\Java' -Directory -Filter 'jdk-21*' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($jdk) { $env:JAVA_HOME = $jdk.FullName; $env:PATH = (Join-Path $jdk.FullName 'bin') + ';' + $env:PATH }
$zipalign = Join-Path $bt.FullName 'zipalign.exe'
$apksigner = Join-Path $bt.FullName 'apksigner.bat'

$aligned = "$Out.aligned"
& $zipalign -f -p 4 $Unsigned $aligned
if ($LASTEXITCODE) { throw 'zipalign failed' }
# Passwords are passed through environment variables, not the command line.
$env:REMIEL_KS_PASS = $p['storePassword']; $env:REMIEL_KEY_PASS = $p['keyPassword']
try {
    & $apksigner sign --ks $jks --ks-key-alias $p['keyAlias'] --ks-pass env:REMIEL_KS_PASS --key-pass env:REMIEL_KEY_PASS --out $Out $aligned
    if ($LASTEXITCODE) { throw 'apksigner sign failed' }
} finally { Remove-Item Env:REMIEL_KS_PASS, Env:REMIEL_KEY_PASS -ErrorAction SilentlyContinue; Remove-Item $aligned -ErrorAction SilentlyContinue }
& $apksigner verify --verbose --print-certs $Out | Select-String -Pattern 'Verified using|Signer #1 certificate (DN|SHA-256)'
if ($LASTEXITCODE) { throw 'apksigner verify failed' }
$hash = (Get-FileHash $Out -Algorithm SHA256).Hash.ToLower()
"APK: $Out"
"bytes: $((Get-Item $Out).Length)"
"sha256: $hash"
