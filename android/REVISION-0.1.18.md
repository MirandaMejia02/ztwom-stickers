# Android 0.1.18 alfa para ARM64

El código de versión es 19. La firma coincide con la usada desde la 0.1.16. Consultá las [instrucciones de actualización](README.md) y las [huellas de los archivos](../SHA256SUMS).

## Qué se comprobó

- La cola móvil acepta los comandos de pausa, continuación y cancelación. Las pruebas simulan mensajes de varios chats, la desconexión, la cancelación en el mismo lote de mensajes y la pausa entre tandas.
- Un ZIP de prueba con 232 stickers y un duplicado se procesó en ocho tandas. El envío simulado de la primera imagen se completó antes de convertir la segunda.
- Las pruebas de subida con servidores simulados cubren límites 429, fallos 500, renovación de permisos y recuperación de la cola. También se ejecutaron pruebas de 429 y renovación contra los módulos extraídos del APK.
- La compilación de distribución usa JDK 21 y Gradle 9.9.3. El verificador validó el certificado, el código propio, las dependencias principales, yt-dlp y los permisos. La depuración, el respaldo y el tráfico en claro en el manifiesto siguen desactivados.

## Pendiente en un teléfono

1. Actualizar sobre la 0.1.17 y confirmar que conserva la sesión.
2. Probar un ZIP con dos tandas y un video con audio. Pausar, intercalar otro pedido y continuar sin repetir stickers. Cancelar durante la conversión.
3. Cambiar de Wi-Fi a datos con el teléfono bloqueado. Comprobar la reconexión y la primera respuesta desde otro número.
4. Verificar la notificación de progreso y el botón Detener. El comportamiento con ahorro de batería puede variar entre dispositivos.

La prueba de subida real se hizo desde Windows con un WebP generado. La entrega a una conversación desde el APK queda pendiente.
