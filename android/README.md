# ZtwoM para Android

Esta versión alfa aloja el bot de WhatsApp en el teléfono que instala la app. La app inicia el motor de ZtwoM y muestra el código de vinculación y el estado de conexión. El motor usa la conexión a internet del teléfono y guarda la sesión y los grupos activados en el almacenamiento privado de la app. Los archivos que genera al convertir stickers van en la caché privada.

Antes de vincular tu cuenta, leé las [normas de uso responsable](../README.md#uso-responsable).

La [alfa 0.1.20](REVISION-0.1.20.md) incorpora fotos con sonido y [audio de hasta 45 segundos, GIF y paquetes](../README.md#audio-gif-y-paquetes-para-tiktok). El APK requiere pruebas en un teléfono, en particular la extracción de YouTube y la importación manual de GIF en TikTok.

## Verificar la descarga

[Descargar la alfa 0.1.20 para ARM64](https://github.com/MirandaMejia02/ztwom-stickers/releases/tag/v0.1.20-alpha) · [Privacidad](../PRIVACY.md) · [Firma de publicación](FIRMA.md)

La alfa 0.1.20 conserva la firma de publicación de la 0.1.16 y mantiene la depuración desactivada. Si tenés una alfa con esa firma, detené el bot e instalá el APK encima para conservar la sesión local. Para pasar desde 0.1.14 o 0.1.15, detené el bot y cerrá la sesión correspondiente en WhatsApp → Dispositivos vinculados. Desinstalá la app anterior, instalá la nueva y volvé a vincular y activar los chats. Se borran los datos de ZtwoM al desinstalar. No hace falta desinstalar WhatsApp.

En PowerShell, desde la carpeta de la descarga, ejecutá

```powershell
Get-FileHash -Algorithm SHA256 .\ZtwoM-Android-0.1.20-alpha-arm64.apk
```

Compará los 64 caracteres con la fila de tu archivo en [SHA256SUMS](../SHA256SUMS). En Android podés usar una herramienta local de cálculo SHA-256. Si el resultado difiere, descartá el archivo. El SHA-256 de cada APK cambia entre versiones. La huella del certificado de firma se verifica por separado con `apksigner verify --print-certs`.

## Probar en Android

1. Instalá el APK de prueba en un dispositivo de 64 bits. Cuando Android lo pida, autorizá la instalación desde la app con la que abriste el APK.
2. Abrí ZtwoM, ingresá tu número con código de país y tocá **Iniciar bot**. Cuando aparezca el código, ingresalo en **WhatsApp → Dispositivos vinculados → Vincular con el número de teléfono**.
3. Cuando ZtwoM diga **Conectado**, escribí `/activar` desde la cuenta vinculada, en el chat contigo mismo, en un chat de dos personas o en un grupo. Respondé a un ZIP con `/importarstickers` o a un video adjunto con `/stickersonido`. Los participantes de un chat activado pueden usar los comandos y ven el resultado en ese chat.
4. Probá que responda con la pantalla bloqueada y después de cambiar entre Wi-Fi y datos móviles. Para detenerlo, usá **Detener bot** en la app o en su notificación.

## Cola de pedidos

El APK admite dos chats activos. Procesa una solicitud de multimedia por vez y acepta una en espera. Para dejar pasar otro pedido, usá `/pausar`. Hay espacio para tres pedidos en total contando los pausados.

- `/pausar` interrumpe la descarga o la conversión actual y pausa los pedidos que ya hiciste en ese chat. Podés mandar uno nuevo.
- `/seguir` reanuda los pedidos pausados. Se repite solo el paso interrumpido. Un ZIP sigue con el próximo sticker pendiente.
- `/detener` cancela los pedidos que todavía se puedan detener en el chat. Un envío ya iniciado puede completarse. El bot sigue vinculado.
- `/desactivar` deja de atender el chat y libera su cupo.

El dueño del bot puede controlar todos los pedidos del chat activo. Los demás participantes solo pueden controlar los propios. Los controles deben enviarse como mensajes nuevos. La cola se guarda en memoria durante la conexión y se descarta al desconectar.

La pantalla y la notificación muestran la etapa del video o la tanda del ZIP. Si falla la conexión, la aplicación espera entre 2 y 60 segundos antes de reintentar. El intervalo vuelve al mínimo después de un minuto de conexión estable. Android puede suspender el servicio según el fabricante y la configuración de batería.

Si WhatsApp limita las subidas (429), se respeta el plazo indicado por el servidor. Cuando falta el plazo, se empieza con cinco minutos y se duplica la espera hasta una hora. Si falla el servidor de archivos (5xx), la pausa predeterminada es de un minuto. Volvé a pedir el archivo al terminar la espera.

Al recuperar la conexión, el bot puede atender comandos de multimedia y `/ayuda` recibidos en los últimos dos minutos mientras ZtwoM estaba iniciado. La activación y desactivación de chats requiere un comando recibido en vivo.

En el primer arranque después de instalar o actualizar, ZtwoM prepara el motor local. Después muestra el estado de la conexión y avisa con **Conectado** cuando ya puede atender comandos. En Android se omite la espera por el historial reciente. Los mensajes pendientes que envía WhatsApp se siguen recibiendo.

## Usar enlaces públicos

Pegá un enlace a un video público de TikTok, Instagram, X o Facebook y escribí el comando en la línea de abajo. También podés responder al enlace con el comando. `/descargar` envía el MP4 completo hasta 25 MB, `/sticker` crea un sticker mudo y `/stickersonido` conserva la pista de audio disponible. Para Facebook se admiten enlaces de videos, Reels y enlaces cortos de video.

Con `/stickersonido repetir ciclo=7` podés repetir siete segundos de imagen mientras el audio sigue de corrido. Incluí el enlace junto al comando, respondé al enlace o adjuntá el video.

`/descargar original` envía el MP4 como documento, hasta 100 MB. Requiere 201 MB libres antes de empezar para el archivo y la copia temporal que se usa para prepararlo y enviarlo. El procesamiento corre en el teléfono y los archivos de trabajo se eliminan al terminar.

Con una publicación pública de Instagram que contiene una foto, usá `/descargar` para recibir la imagen, `/descargar original` para recibirla como documento o `/sticker` para convertirla en sticker fijo. El bot usa la imagen completa cuando Instagram la ofrece y avisa si solo encuentra una vista previa recortada.

Para TikTok, el bot descarta formatos identificados con marca de agua. Indica si TikTok solo ofreció formatos marcados, si se detectó el límite de tamaño o si falló la conexión.

## Importar un ZIP grande

`/importarstickers` acepta hasta 500 stickers y 100 MB por ZIP, incluidos hasta 100 MB de archivos compatibles al descomprimirlos. El bot lee el ZIP por partes, envía tandas de hasta 30 stickers y pausa 10 segundos entre tandas enviadas. Omite duplicados en todo el ZIP, informa el progreso en el mismo chat y elimina los temporales del bot al terminar. Durante la importación hay un solo turno de multimedia. Si desactivás el chat, el bot deja de enviar stickers.

## Enviar un ZIP desde el exportador

Desde ZtwoM 0.1.12, usá el userscript de Android 1.1.4 para preparar el ZIP en Firefox, tocá **Enviar ZIP a WhatsApp** y aceptá abrir ZtwoM si Firefox te lo pregunta. El ZIP se transfiere dentro del teléfono.

En ZtwoM, revisá cuántos stickers están seleccionados y desmarcá los que querás excluir. **Enviar** abre WhatsApp o WhatsApp Business con el ZIP de esa selección para que elijás el chat. **Cancelar** descarta el archivo temporal. Para empezar de nuevo, prepará otro ZIP desde el exportador.

**Descargar ZIP** sigue disponible en Firefox para guardarlo y mandarlo manualmente. Si querés convertir en stickers un ZIP que ya mandaste al chat, respondé al documento con `/importarstickers`.

## Compilar el APK de prueba

La compilación de referencia usa JDK 21, Android SDK 36, Gradle 9.9.3 (wrapper incluido), Python 3.14 y Node 22.23.5 con npm 10. Desde la raíz del repositorio:

```sh
npm ci --ignore-scripts
python android/probar-baileys.py
python -m pip install pyelftools==0.33
python android/preparar-runtime.py
./android/gradlew -p android assembleDebug
```

El APK se genera en `android/app/build/outputs/apk/debug/app-debug.apk`. `runtime-lock.json` fija las versiones y huellas SHA-256 de los paquetes de Termux que forman el motor local para ARM64 y x86-64. `--refresh-lock` actualiza ese inventario. El APK incluye Node.js, FFmpeg, Python y la versión de yt-dlp fijada con SHA-256 en `preparar-runtime.py`. El código de ZtwoM usa MIT. Antes de distribuir el APK públicamente, reuní el código fuente correspondiente, parches y configuración de compilación de esos binarios y publicalos según sus licencias.

Para generar solo la variante del teléfono, agregá `--abi arm64-v8a` al comando de Python y `-PztwomAbi=arm64-v8a` al comando de Gradle.
