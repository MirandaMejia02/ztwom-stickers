# Android 0.1.21 alfa para ARM64

Código de versión 22. La firma de distribución es la misma que se usa desde la 0.1.16. Consultá la [guía de instalación](README.md) y las [huellas SHA-256](../SHA256SUMS).

## Qué cambia

- Windows y Android entregan la pista completa con `/audio mp3` sin rango, hasta 25 MB. Si se solicita un tramo, el máximo sigue siendo 45 segundos. Ese límite también se mantiene para M4A y stickers con sonido.
- Android muestra el estado de conexión y el progreso, una guía de comandos y los controles de privacidad y actualizaciones.
- La búsqueda automática al abrir la app está desactivada inicialmente. Si la activás, consulta GitHub como máximo una vez al día. Descargar e instalar requieren tu intervención. El permiso nuevo `REQUEST_INSTALL_PACKAGES` permite solicitar la instalación a Android. El bot funciona sin habilitar ese permiso.

## Qué se comprobó

- La compilación ARM64 completa pasó la verificación de firma, permisos, código empaquetado y SHA-256. Los 2141 archivos de dependencias del ZIP coinciden con los del motor en el APK.
- Pasaron 11 pruebas locales del proyecto y 7 de la copia de Windows. Incluyen casos compartidos, una pista generada de 184 segundos y envíos simulados. En Windows se comprobó también una pista de YouTube de 596,52 segundos y un recorte de 16 segundos.
- En el emulador se probó la interfaz y el actualizador con una compilación ligera sin el motor multimedia. Se comprobó la consulta real de publicaciones, la recuperación tras un fallo de red y el rechazo de versiones anteriores y archivos inválidos. El emulador reinició el servicio de instalación al intentar instalar la compilación completa.

## Pendiente de comprobar

1. Instalar el APK completo en un teléfono ARM64 sobre la 0.1.20, comprobar la sesión y enviar un MP3 completo y un recorte por WhatsApp.
2. Cuando exista una versión posterior, comprobar la descarga y la instalación desde la app con confirmación de Android.
