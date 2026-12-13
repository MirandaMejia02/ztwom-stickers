# Seguridad de ZtwoM

## Reportá un problema en privado

Usá [Report a vulnerability en GitHub](https://github.com/MirandaMejia02/ztwom-stickers/security/advisories/new). Indicá la versión o commit, plataforma, resultado esperado, qué ocurrió e impacto. Usá datos de prueba y ocultá identificadores. Evitá publicar los detalles en issues o PR mientras se corrige el problema.

Nunca adjuntes códigos de vinculación, QR, números reales, chats, archivos de sesión, `.env`, claves de firma ni registros completos. Si una sesión pudo quedar expuesta, cerrala de inmediato desde WhatsApp en **Dispositivos vinculados**.

## Versiones

La rama principal y la alfa más reciente son las líneas donde se revisan y corrigen problemas. Las alfas son experimentales. Las versiones 0.1.14 y 0.1.15 se distribuyeron con depuración habilitada. Usá la versión firmada de publicación y verificá la [huella de la descarga](SHA256SUMS).

## Controles y límites

- La instalación indicada usa el archivo de bloqueo de npm y omite scripts de instalación. El instalador de Windows compara huellas de Node.js, FFmpeg y yt-dlp. El proyecto fija las huellas del wrapper y la distribución de Gradle.
- Al integrar esta configuración en la rama predeterminada, Dependabot comprobará npm, Gradle y GitHub Actions. El flujo de seguridad revisa el índice de Git, las huellas del wrapper, la expiración de enlaces y los avisos conocidos de npm. Los cambios en binarios de Termux, FFmpeg, Python, yt-dlp, módulos nativos y parches locales requieren revisión adicional.
- Revisá los cambios y los permisos antes de actualizar. Un hash compara archivos. La firma identifica la clave utilizada. Ninguna de las dos cosas garantiza por sí sola la seguridad del código.
- Para revisar el arranque sin vincular tu cuenta, ejecutá `node tools/auditar-red.mjs` después de instalar las dependencias. Esta prueba es voluntaria y realiza una conexión real a WhatsApp. Crea y elimina una carpeta temporal, no carga el archivo `.env` y oculta el QR. Muestra destinos de conexiones TCP establecidas en Node y nombres TLS autorizados. No cubre otros procesos, tráfico UDP, intentos fallidos, contenido ni el funcionamiento posterior a la vinculación.

Consultá [Privacidad](PRIVACY.md) y la [guía de verificación de Android](android/README.md#verificar-la-descarga).
