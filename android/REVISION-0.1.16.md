# Revisión de la alfa 0.1.16

12 de diciembre de 2026. Verificación del proyecto por su mantenedor con asistencia de desarrollo. No hubo auditoría externa.

## Resultados

- Pasaron 81 pruebas locales de Node, incluidas conversiones con FFmpeg, controles de cola, sesiones de prueba, permisos de chat y vencimiento de enlaces. Los envíos a chats se simularon.
- En Windows, `node tools/auditar-red.mjs` llegó al QR en un directorio temporal, sin cargar una sesión existente ni vincular un número. Hasta dos segundos después de recibir el QR se observó un destino TCP en el puerto 443, con nombre TLS autenticado `web.whatsapp.com`. La prueba observa sockets del proceso Node. No equivale a una captura completa de tráfico del sistema.
- `npm audit --package-lock-only --ignore-scripts` informó cero vulnerabilidades conocidas en las dependencias revisadas. Es un resultado puntual. No cubre todos los binarios ni garantiza ausencia de fallos.
- Compilación ARM64 con Gradle 8.13 y JDK 21. Se ejecutó `assembleRelease` y pasó la verificación de firma. La app declara internet, notificaciones y dos permisos del servicio en primer plano. Se verificaron la depuración desactivada, el respaldo desactivado y la opción de tráfico en claro desactivada del manifiesto. Esta última opción no controla por sí sola todas las conexiones de los binarios nativos.
- El verificador cotejó el código propio dentro de `assets/bot.zip`, la huella de yt-dlp y el certificado del APK. Una segunda firma del mismo APK sin firmar reprodujo el hash. El verificador rechazó la huella antigua de depuración.

## Pendientes

No se instaló la alfa en un teléfono. Quedan por medir la vinculación completa, el intercambio de mensajes privados y de grupo, el envío de medios con el bot vinculado, las solicitudes del descargador y el puente de Firefox en Android. Usar una cuenta y chats de prueba con autorización, equipo aislado y contenido de prueba. Registrar solo destinos, proceso, hora y resultado. No guardar QR, claves, contenido, números ni direcciones completas con parámetros privados.

[Huellas de APK](../SHA256SUMS) · [Firma y reproducción de la verificación](FIRMA.md) · [Privacidad](../PRIVACY.md)
