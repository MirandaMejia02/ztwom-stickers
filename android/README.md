# ZtwoM para Android

Esta versión alfa aloja el bot de WhatsApp en el teléfono que instala la app. La app inicia el motor de ZtwoM y muestra el código de vinculación y el estado de conexión. El motor usa la conexión a internet del teléfono y guarda la sesión y los grupos activados en el almacenamiento privado de la app. Los archivos que genera al convertir stickers van en la caché privada.

## Probar en Android

1. Instalá el APK de prueba en un dispositivo de 64 bits. Cuando Android lo pida, autorizá la instalación desde la app con la que abriste el APK.
2. Abrí ZtwoM, ingresá tu número con código de país y tocá **Iniciar bot**. Cuando aparezca el código, ingresalo en **WhatsApp → Dispositivos vinculados → Vincular con el número de teléfono**.
3. Cuando ZtwoM diga **Conectado**, escribí `/activar` desde la cuenta vinculada, en el chat contigo mismo, en un chat de dos personas o en un grupo. Respondé a un ZIP con `/importarstickers` o a un video adjunto con `/stickersonido`. Los participantes de un chat activado pueden usar los comandos y ven el resultado en ese chat.
4. Probá que responda con la pantalla bloqueada y después de cambiar entre Wi-Fi y datos móviles. Para detenerlo, usá **Detener bot** en la app o en su notificación.

El APK admite dos chats activos en total y procesa un pedido de multimedia a la vez. Usá `/desactivar` en un chat para liberar un cupo. Si ya había más de dos grupos configurados, se atienden los dos primeros en orden de activación. La descarga por enlaces queda pendiente para el APK. Android puede suspender el servicio según el fabricante y su configuración de batería.

Al recuperar la conexión, el bot puede atender comandos de multimedia y `/ayuda` recibidos en los últimos dos minutos mientras ZtwoM estaba iniciado. La activación y desactivación de chats requiere un comando recibido en vivo.

## Compilar el APK de prueba

Se requiere JDK 17 o 21, Android SDK 36, Gradle 8.13, Python 3.14 y Node 24 con npm 12. Desde la raíz del repositorio:

```sh
npm ci --ignore-scripts --allow-remote=root
python -m pip install pyelftools==0.33
python android/preparar-runtime.py
./android/gradlew -p android assembleDebug
```

El APK se genera en `android/app/build/outputs/apk/debug/app-debug.apk`. `runtime-lock.json` fija las versiones y huellas SHA-256 de los paquetes de Termux que forman el motor local para ARM64 y x86-64. `--refresh-lock` actualiza ese inventario. El código de ZtwoM usa MIT. El APK empaqueta dependencias con sus propias licencias, incluidos Node.js y FFmpeg de Termux. Antes de distribuir el APK públicamente, reuní el código fuente correspondiente, parches y configuración de compilación de esos binarios y publicalos según sus licencias.

Para generar solo la variante del teléfono, agregá `--abi arm64-v8a` al comando de Python y `-PztwomAbi=arm64-v8a` al comando de Gradle.
