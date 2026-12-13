# Revisión de la alfa 0.1.17

13 de diciembre de 2026. Revisión interna de mantenimiento para ARM64.

## Cambios y comprobaciones

- Baileys 7.2.0 administra los reintentos de conexión multimedia en el socket principal. La copia del APK conserva el límite de 15 segundos para esa consulta. La prueba `python android/probar-baileys.py` valida los parches contra el código instalado y comprueba la sintaxis de los dos módulos.
- La aplicación usa Pino 10.4.0. Baileys conserva una dependencia interna de Pino 9.14.0. El árbol instalado con `npm ci --ignore-scripts` coincide con el archivo de bloqueo. La auditoría de npm informó cero vulnerabilidades conocidas en ese árbol al revisarlo.
- [Pruebas de GitHub Actions](https://github.com/MirandaMejia02/ztwom-stickers/actions/workflows/seguridad.yml) ejecuta `node --test` con FFmpeg, las pruebas de los parches y las verificaciones de publicación. Las pruebas de mensajes simulan el envío y comprueban la codificación de los stickers con y sin audio.
- En Windows, `node tools/auditar-red.mjs` alcanzó el QR sin vincular un número. Durante esa ventana el proceso de prueba registró un destino TCP en el puerto 443 con nombre TLS `web.whatsapp.com`. Esa observación se limita al inicio de Node en Windows.
- Se compiló el APK con JDK 21, Gradle 9.9.3 y Android Gradle Plugin 9.5.3. El verificador comprobó el código propio empaquetado, las versiones de Baileys, Pino y Sharp WASM, la huella de yt-dlp, el certificado de la 0.1.16 y los cuatro permisos esperados. El manifiesto mantiene desactivados la depuración, el respaldo y el tráfico en claro. Esta última opción tiene alcance limitado en código nativo.

## Archivos de referencia

El [paquete de dependencias JavaScript](https://github.com/MirandaMejia02/ztwom-stickers/releases/download/v0.1.17-alpha/ZtwoM-Android-0.1.17-dependencias-js.zip) contiene los módulos de esta versión tal como se empaquetaron, sus avisos incluidos, el archivo de bloqueo y el preparador del motor. Sustituye la parte JavaScript del [archivo de fuentes de la 0.1.14](https://github.com/MirandaMejia02/ztwom-stickers/releases/download/v0.1.14-alpha/ZtwoM-Android-0.1.14-fuentes-dependencias.zip). Se mantienen las versiones fijadas de Termux, yt-dlp y Sharp WASM. Las huellas de las descargas están en [SHA256SUMS](../SHA256SUMS).

## Pendiente en un teléfono

Probar la actualización sobre la 0.1.16, la vinculación y reconexión, el envío real de stickers con y sin audio y la recepción de comandos con la pantalla apagada. Medir por separado el tráfico del motor vinculado y del descargador con una cuenta de prueba autorizada. Evitar registrar claves, QR, mensajes, números o enlaces privados.
