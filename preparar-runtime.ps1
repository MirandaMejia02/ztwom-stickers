$ErrorActionPreference = 'Stop'

if ([System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') {
    throw 'Este instalador requiere Windows x64.'
}

$runtime = Join-Path $PSScriptRoot '.runtime'
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
$runtimeItem = Get-Item -LiteralPath $runtime -Force
if ($runtimeItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
    throw 'La carpeta .runtime debe ser una carpeta local del proyecto.'
}

function Instalar-Herramienta {
    param($Nombre, $Url, $Sha256, $CarpetaArchivo, $Ejecutables)

    $destino = Join-Path $runtime $Nombre
    if (Test-Path -LiteralPath $destino) {
        foreach ($ejecutable in $Ejecutables) {
            if (!(Test-Path -LiteralPath (Join-Path $destino $ejecutable) -PathType Leaf)) {
                throw "La instalación local de $Nombre está incompleta en $destino."
            }
        }
        return
    }

    $staging = Join-Path $runtime ('.descarga-' + [guid]::NewGuid().ToString('N'))
    $archivo = Join-Path $staging ([System.IO.Path]::GetFileName(([uri]$Url).AbsolutePath))
    $origen = [System.IO.Path]::GetFullPath((Join-Path $staging $CarpetaArchivo))
    if ((Split-Path -Parent $destino) -ne $runtime -or (Split-Path -Parent $staging) -ne $runtime -or
        (Split-Path -Parent $origen) -ne $staging) {
        throw 'Ruta de instalación fuera de .runtime.'
    }

    New-Item -ItemType Directory -Path $staging | Out-Null
    try {
        Write-Host "Descargando $Nombre..."
        & curl.exe --fail --silent --show-error --location --retry 2 --connect-timeout 20 --max-time 150 --output $archivo $Url
        if ($LASTEXITCODE -ne 0) { throw "Falló la descarga de $Nombre." }
        if ((Get-FileHash -LiteralPath $archivo -Algorithm SHA256).Hash -ne $Sha256) {
            throw "El SHA-256 del archivo de $Nombre no coincide."
        }
        & tar.exe -xf $archivo -C $staging
        if ($LASTEXITCODE -ne 0) { throw "Falló la extracción de $Nombre." }
        foreach ($ejecutable in $Ejecutables) {
            if (!(Test-Path -LiteralPath (Join-Path $origen $ejecutable) -PathType Leaf)) {
                throw "Falta $ejecutable en el archivo verificado de $Nombre."
            }
        }
        if (Test-Path -LiteralPath $destino) { throw "Ya existe $destino." }
        Move-Item -LiteralPath $origen -Destination $destino
    } finally {
        Remove-Item -LiteralPath $staging -Recurse -Force
    }
}

Instalar-Herramienta -Nombre 'node' `
    -Url 'https://nodejs.org/dist/v22.23.5/node-v22.23.5-win-x64.zip' `
    -Sha256 '4a191082e9706866830379d577d2cc8a50c776fcd9436a8d061b063ed0d9a0e3' `
    -CarpetaArchivo 'node-v22.23.5-win-x64' -Ejecutables @('node.exe', 'npm.cmd')

Instalar-Herramienta -Nombre 'ffmpeg' `
    -Url 'https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.7z' `
    -Sha256 '835b9a733445ba7a56a37a26cf7bde84e2f3ce7da2a8ec984276bb2abb1b922c' `
    -CarpetaArchivo 'ffmpeg-9.1-essentials_build' -Ejecutables @('bin\ffmpeg.exe', 'bin\ffprobe.exe')

$ytDlp = Join-Path $runtime 'yt-dlp.exe'
$shaYtDlp = '622ed48023cac1daa52a3bf3a6ac38f03514de214b5f0fa069389fd0f6d17e5c'
if (!(Test-Path -LiteralPath $ytDlp -PathType Leaf) -or
    (Get-FileHash -LiteralPath $ytDlp -Algorithm SHA256).Hash -ne $shaYtDlp) {
    $descargaYtDlp = Join-Path $runtime ('.yt-dlp-' + [guid]::NewGuid().ToString('N') + '.exe')
    try {
        Write-Host 'Descargando yt-dlp...'
        $urlYtDlp = 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.11.23/yt-dlp.exe'
        & curl.exe --fail --silent --show-error --location --retry 2 --connect-timeout 20 --max-time 150 --output $descargaYtDlp $urlYtDlp
        if ($LASTEXITCODE -ne 0) { throw 'Falló la descarga de yt-dlp.' }
        if ((Get-FileHash -LiteralPath $descargaYtDlp -Algorithm SHA256).Hash -ne $shaYtDlp) {
            throw 'El SHA-256 de yt-dlp no coincide.'
        }
        Move-Item -LiteralPath $descargaYtDlp -Destination $ytDlp -Force
    } finally {
        if (Test-Path -LiteralPath $descargaYtDlp) {
            Remove-Item -LiteralPath $descargaYtDlp -Force
        }
    }
}
