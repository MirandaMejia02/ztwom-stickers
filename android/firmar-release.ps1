# Requiere PowerShell 7 en Windows, JAVA_HOME y ANDROID_HOME.
param(
    [switch]$CrearClave,
    [string]$Carpeta = (Join-Path $env:LOCALAPPDATA 'ZtwoM\Firma'),
    [string]$Destino = (Join-Path $PSScriptRoot 'app\build\distribucion')
)
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw 'La protección de la clave usa DPAPI de Windows.' }
$tools = Join-Path $env:ANDROID_HOME 'build-tools\36.0.0'
$keytool = Join-Path $env:JAVA_HOME 'bin\keytool.exe'
$apksigner = Join-Path $tools 'apksigner.bat'
$unsigned = Join-Path $PSScriptRoot 'app\build\outputs\apk\release\app-release-unsigned.apk'
$store = Join-Path $Carpeta 'ztwom-release.p12'
$secret = Join-Path $Carpeta 'clave.dpapi'
if (!(Test-Path -LiteralPath $unsigned -PathType Leaf)) { throw 'Primero compilá assembleRelease para arm64-v8a.' }
$version = (Select-String -LiteralPath (Join-Path $PSScriptRoot 'app\build.gradle') -Pattern "versionName '([\w.-]+)'").Matches[0].Groups[1].Value
$repo = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..')) + '\'
if ([System.IO.Path]::GetFullPath($Carpeta).StartsWith($repo, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Usá una carpeta privada fuera del repositorio.'
}
if ($CrearClave) {
    if (Test-Path -LiteralPath $Carpeta) { throw 'La carpeta ya existe. No se reemplazará ninguna clave.' }
    New-Item -ItemType Directory -Path $Carpeta | Out-Null
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    & icacls.exe $Carpeta /inheritance:r /grant:r ("*" + $sid + ':(OI)(CI)F') | Out-Null
    if ($LASTEXITCODE) { throw 'No se pudo restringir la carpeta de firma.' }
    $bytes = [Security.Cryptography.RandomNumberGenerator]::GetBytes(48)
    $sealed = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, 'CurrentUser')
    [IO.File]::WriteAllBytes($secret, $sealed)
} else {
    if (!(Test-Path -LiteralPath $store -PathType Leaf)) { throw 'Falta la clave de publicación. Recuperá la original.' }
    $bytes = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($secret), $null, 'CurrentUser')
}
try {
    $env:ZTWOM_SIGNING_PASS = [Convert]::ToBase64String($bytes)
    if ($CrearClave) {
        & $keytool -genkeypair -alias ztwom -keyalg RSA -keysize 4096 -validity 12000 -storetype PKCS12 -keystore $store -storepass:env ZTWOM_SIGNING_PASS -dname 'CN=ZtwoM, O=MirandaMejia02, C=SV'
        if ($LASTEXITCODE) { throw 'No se pudo crear el certificado.' }
    }
    New-Item -ItemType Directory -Path $Destino -Force | Out-Null
    $apk = Join-Path $Destino "ZtwoM-Android-$version-arm64.apk"
    & $apksigner sign --ks $store --ks-key-alias ztwom --ks-pass env:ZTWOM_SIGNING_PASS --v4-signing-enabled false --out $apk $unsigned
    if ($LASTEXITCODE) { throw 'No se pudo firmar el APK.' }
} finally {
    Remove-Item Env:\ZTWOM_SIGNING_PASS -ErrorAction SilentlyContinue
    [Array]::Clear($bytes, 0, $bytes.Length)
}
& $apksigner verify --print-certs $apk
if ($LASTEXITCODE) { throw 'Firma inválida.' }
$linea = (Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash.ToLowerInvariant() + '  ' + [IO.Path]::GetFileName($apk)
[IO.File]::WriteAllText("$apk.sha256", $linea + [char]10, [Text.Encoding]::ASCII)
$linea
