# Firma de publicación

El APK ARM64 de ZtwoM a partir de la versión 0.1.16-alpha usa un certificado distinto del de depuración. La huella SHA-256 del certificado es

```text
8ab5428c90331c1d0fd33b652a1763e4af631b4c839c9ecb6a6dd66046994521
```

El identificador de aplicación sigue siendo `io.github.mirandamejia02.ztwom`. Guardá la clave original para las próximas versiones. Android exige una firma compatible para actualizar la instalación. [Guía de firma de Android](https://developer.android.com/studio/publish/app-signing).

## Compilar y verificar en Windows

Usá una copia limpia del código de la etiqueta correspondiente. Se necesita PowerShell 7, Node 22.23.5 con npm 10, JDK 21, Python 3.14 con pyelftools 0.33, Android SDK 36 y Build Tools 36.0.0. Definí `JAVA_HOME` y `ANDROID_HOME`. Desde la raíz ejecutá

```powershell
npm.cmd ci --ignore-scripts
py android/preparar-runtime.py --abi arm64-v8a
.\android\gradlew.bat -p android -PztwomAbi=arm64-v8a assembleRelease
.\android\firmar-release.ps1
py android/verificar-apk.py .\android\app\build\distribucion\ZtwoM-Android-0.1.20-alpha-arm64.apk --certificado 8ab5428c90331c1d0fd33b652a1763e4af631b4c839c9ecb6a6dd66046994521
```

El script de firma utiliza la clave existente y genera un APK con su archivo de huella. Para una distribución propia independiente, la opción `-CrearClave` inicializa una identidad nueva en una carpeta que todavía no exista. Usá tu propia huella para verificarla. Nunca recrees la clave para actualizar una instalación existente.

Por defecto, la clave PKCS#12 y su contraseña protegida con DPAPI se guardan en `%LOCALAPPDATA%\ZtwoM\Firma`. No los subas a GitHub. La contraseña protegida depende del perfil de Windows. Copiar los dos archivos a otra máquina no garantiza poder recuperarlos. Mantené un respaldo cifrado independiente de la clave y su contraseña en un gestor seguro antes de cambiar de equipo o reinstalar Windows.

## Alcance de la verificación

El verificador contrasta el archivo con su `.sha256`, la firma con la huella indicada, los permisos, la configuración de distribución y el código propio dentro de `bot.zip` con el checkout actual, normalizando los saltos de línea. También compara yt-dlp con el valor fijado. No reconstruye el APK byte a byte ni audita todas las bibliotecas de terceros.

Las [fuentes y licencias del motor](https://github.com/MirandaMejia02/ztwom-stickers/releases/download/v0.1.14-alpha/ZtwoM-Android-0.1.14-fuentes-dependencias.zip) se reutilizan de la alfa 0.1.14. La alfa 0.1.20 declara sharp 0.35.6 como dependencia directa. Incluye un [ZIP complementario](https://github.com/MirandaMejia02/ztwom-stickers/releases/download/v0.1.20-alpha/ZtwoM-Android-0.1.20-dependencias-js.zip) con los módulos JavaScript del APK, las licencias incluidas, el archivo de bloqueo y el script de preparación.
