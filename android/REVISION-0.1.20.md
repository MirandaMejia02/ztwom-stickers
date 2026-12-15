# Android 0.1.20 alfa para ARM64

El código de versión es 21. Consultá las [instrucciones de actualización](README.md) y las [huellas de los archivos](../SHA256SUMS).

## Qué incluye

- Combiná una foto con un fragmento de audio de hasta 45 segundos. Para usar los segundos 4 a 20, escribí `/stickersonido 04-20` y el enlace de YouTube en el pie de la foto.
- Usá `/audio`, `/gif` y `/pack` para preparar clips, GIF y paquetes. La importación en TikTok es manual. [Ejemplos](../README.md#audio-gif-y-paquetes-para-tiktok).
- Consultá la cola con `/estado` y controlá los pedidos con `/pausar`, `/seguir` y `/detener`. Se incluyen las [mejoras de reconexión y subida de la 0.1.18](REVISION-0.1.18.md).

## Verificaciones

Se comprobó la firma de distribución usada desde la 0.1.16, el código propio empaquetado, los permisos y la huella del APK. Los archivos de node_modules del ZIP de dependencias coinciden byte por byte con los del motor incluido en el APK.

En la ejecución local pasaron 104 de 107 pruebas. Las tres que fallaron, relacionadas con TikTok y la ayuda, pasaron al repetirlas en serie. Las pruebas automatizadas simulan el envío por WhatsApp.

## Pendiente en un teléfono

1. Actualizar sobre la 0.1.17 y comprobar la sesión y los chats activados.
2. Probar una foto con un fragmento de YouTube y otra con un audio citado. Verificar la duración y la reproducción en el chat.
3. Revisar la animación de un GIF al importarlo en TikTok y la recuperación de la cola al bloquear la pantalla o cambiar de red.
