# ZtwoM Stickers

Proyecto personal, gratuito y de código abierto. Exporta stickers que aparecen en una conversación de TikTok Web y los convierte en stickers de WhatsApp. El bot se ejecuta en tu propia computadora.

## Funciones

- La extensión de Brave y Chrome permite seleccionar stickers del chat de TikTok y guardarlos en un solo ZIP.
- `/importarstickers` convierte ese ZIP en stickers de WhatsApp. Mantiene los fijos y las animaciones mudas y omite duplicados.
- `/sticker` y `/stickersonido` convierten videos en stickers con o sin sonido. Admiten recortes y modos de calidad y bucle.
- `/descargar` y `/descargar original` recuperan videos desde enlaces públicos compatibles de TikTok, X o Instagram.
- `/activar`, `/desactivar` y `/auto` permiten al administrador elegir dónde y cuándo responde el bot. `/ayuda` muestra los comandos del grupo.

La conversión de video admite tramos de hasta 45 segundos. Los tramos cortos y los bucles pueden llegar a 30 fotogramas por segundo, según el video y el tamaño. El modo `máxima` toma hasta seis segundos con el encuadre completo.

## TikTok → WhatsApp

1. En Brave o Chrome de escritorio, abrí la página de extensiones, activá **Modo de desarrollador** y elegí **Cargar extensión sin empaquetar**. Seleccioná la carpeta `extension`, que contiene el manifiesto.
2. Abrí en TikTok Web la conversación con los stickers que querés usar. Pulsá **ZtwoM**, revisá la selección y elegí **Descargar selección**. Si el navegador pide acceso al servidor de imágenes de TikTok, autorizá el dominio de los archivos seleccionados y elegí dónde guardar el ZIP.
3. Con el bot instalado y conectado, mandá ese ZIP como documento a un grupo activado y respondelo con `/importarstickers`. El bot manda cada sticker en el mismo chat. WhatsApp permite guardar los stickers recibidos en un paquete y compartirlo.

La extensión toma los stickers que ya están cargados en la conversación abierta. Para incluir mensajes anteriores, desplazate por el chat y pulsá **Buscar stickers** en la pestaña del exportador. Cada persona usa su cuenta de TikTok y su propia sesión del bot de WhatsApp.

## Instalar el bot en Windows x64

1. Copiá `.env.example` a `.env` y completá `WA_ADMIN_NUMBER` con el número administrador y su código de país, solo con dígitos. En PowerShell, ejecutá estos comandos desde la carpeta del proyecto.

   ```powershell
   .\preparar-runtime.ps1
   .\.runtime\node\npm.cmd ci --ignore-scripts
   .\.runtime\node\npm.cmd start
   ```

   El primer comando instala Node.js 22.23.5 LTS, FFmpeg 9.1, FFprobe 9.1 y yt-dlp 2026.11.23 dentro de `.runtime` y verifica el SHA-256 de los archivos descargados.
2. Escaneá el QR desde WhatsApp → Dispositivos vinculados con la cuenta que usará el bot.
3. Desde el número administrador, enviá `/activar` en el grupo de prueba. La cuenta del bot también puede usar estos comandos si es la misma cuenta configurada como administradora.
4. Respondé a un video con `/stickersonido` o poné el comando en el pie del video. Por defecto toma hasta 45 segundos desde el comienzo. Para empezar en el segundo 20, usá `/stickersonido 0:20`. El bot reacciona con ⌛️ al mensaje del comando y cambia la reacción a ✅ después de enviar el sticker. En un cliente compatible, el sticker recibido muestra un altavoz y reproduce el audio al pulsarlo.

Usá `/stickersonido original` o `/stickersonido calidad` para conservar el encuadre completo y priorizar la nitidez. En videos con mucho movimiento el bot reduce los fotogramas por segundo para conservar más detalle. La animación dura hasta 45 segundos y el WebP admite hasta 1,25 MB. Para elegir el inicio, escribí `/stickersonido calidad 0:20`.

Usá `/stickersonido loop` para mostrar hasta diez segundos de movimiento con el cuadro completo y mantener la última imagen mientras sigue el audio, hasta 45 segundos. También podés indicar el inicio, por ejemplo `/stickersonido loop 0:20`.

Usá `/stickersonido repetir` para que los primeros diez segundos queden en bucle mientras el audio sigue hasta el final del recorte, hasta 45 segundos. Podés combinarlo con un inicio o un tramo, por ejemplo `/stickersonido repetir 0:05-0:25`.

Con el automático encendido, pegá un enlace público de TikTok como único texto del mensaje para pedir el sticker. También podés responder al enlace con `/stickersonido original` o usar un comando como `/stickersonido loop 0:04 https://www.tiktok.com/@scout2015/video/6718335390845095173`. El bot usa la versión de reproducción del video con audio, excluye las descargas marcadas con marca de agua y aplica el mismo límite de 25 MB al archivo de entrada. Para agregar TikTok a una instalación existente, ejecutá `.\preparar-runtime.ps1` y reiniciá el bot.

Podés pegar el enlace arriba y escribir el comando abajo en el mismo mensaje. También podés editar el mensaje del enlace para agregarle un comando. Si mandás el comando aparte, el bot usa tu último enlace de ese grupo durante 15 minutos. Para elegir un enlace anterior, respondé a ese mensaje.

Usá `/descargar` junto a un enlace público de TikTok, X o Instagram, o respondé al enlace con ese comando, para que el bot mande el MP4 completo al mismo grupo de WhatsApp. El límite es de 25 MB. Para TikTok, el bot busca la versión sin marca de agua. Los enlaces de X y los Reels o publicaciones de video de Instagram esperan el comando de descarga.

Usá `/descargar original` para recibir como documento el MP4 de mayor calidad que ofrezca TikTok, X o Instagram. Cuando Instagram ofrece las pistas por separado, el bot reúne el video y el audio sin recomprimir. El modo original admite videos de más de dos minutos y usa el límite de 2 GB de los documentos de WhatsApp. Procesa una descarga original a la vez mientras descarga y sube el archivo.

El modo avanzado aplica las indicaciones a un solo sticker. Usalo en el pie de un video, al responder a un video o junto a un TikTok.

- `/stickersonido avanzado inicio=12 fin=20` recorta la imagen y el audio al mismo tramo. Cambiá los segundos de inicio y de fin según el video.
- `/stickersonido avanzado primeros 10 segundos en bucle` toma los primeros diez segundos de imagen y audio. También podés usar `/stickersonido loop 0:00-0:10` para reproducir ese tramo una vez.
- `/stickersonido máxima` o `/stickersonido avanzado calidad máxima` usa hasta seis segundos con el encuadre completo.

Los recortes se ajustan al material disponible, hasta 45 segundos. Si escribís solo `/stickersonido avanzado` sin indicaciones, el bot espera otra solicitud.

Usá `/sticker` para crear un sticker animado sin sonido. Podés pegar un TikTok con `/sticker` en la línea de abajo, usar el comando en el pie de un video o responder al enlace o al video. También acepta videos que ya vienen mudos. Con `/sticker máxima` obtenés hasta seis segundos con el encuadre completo. `/sticker loop` repite hasta los primeros diez segundos, y `/sticker avanzado inicio=12 fin=20` recorta a ese tramo. El límite de generación es de 45 segundos y 500 KB.

Enviá el ZIP que descargaste con el exportador de TikTok y respondé al archivo con `/importarstickers`. También podés poner el comando en el pie del ZIP. El bot devuelve los stickers fijos y animados mudos en el mismo chat. Acepta hasta 30 stickers en un ZIP de hasta 25 MB y omite los duplicados. Funciona en grupos activados y en el chat privado del administrador con el bot.

En un grupo activado, `/ayuda` muestra los comandos de stickers y descargas, cómo elegir el tramo y el estado del modo automático. Por defecto, un enlace de TikTok enviado solo genera un sticker con audio. El número administrador puede usar `/auto off` para que el bot espere un comando, `/auto on` para reactivar esa respuesta o `/auto` para consultar el estado. Con el automático apagado, podés pegar el enlace y mandar tu comando en un mensaje aparte o responder al enlace.

Solo el número de `WA_ADMIN_NUMBER` puede usar `/activar`, `/desactivar` y `/auto`. Los cambios aplican al grupo donde se manda el comando. `grupos.json` conserva tanto los grupos activados como el estado del automático. La sesión vinculada se guarda localmente en `sesion_bot`.

Si falla el QR, cerrá el bot con `Ctrl+C` y arrancalo con `.\.runtime\node\npm.cmd start -- --codigo` desde la carpeta del proyecto. Ingresá en la terminal el número de la cuenta que vas a vincular, con su código de país. En el iPhone, abrí WhatsApp → Configuración → Dispositivos vinculados → Vincular un dispositivo → Vincular con el número de teléfono e ingresá el código mostrado en la terminal. La confirmación correcta es `Bot conectado.`

`.\.runtime\node\npm.cmd test` comprueba la conversión con FFmpeg y el mensaje que se enviaría usando un video generado para la prueba, sin conectarse a WhatsApp.


## Usar el bot desde iPhone o Android

Con el bot conectado en la computadora, podés mandar desde WhatsApp móvil un video, un enlace compatible o un ZIP que ya tengas. Respondé al mensaje con el comando correspondiente. El procesamiento ocurre en la computadora.

La extensión sirve para obtener en lote los stickers que TikTok muestra en el chat de su versión web. La versión actual no tiene un exportador de favoritos de la aplicación móvil de TikTok.

## Uso responsable

Usá el proyecto en tus chats y grupos autorizados. Compartí contenido propio o que tengas permiso de usar, respetá la privacidad de otras personas y las condiciones de las plataformas. Evitá el spam y los envíos no solicitados.

## Dependencias y licencia

El bot se conecta mediante [Baileys](https://github.com/WhiskeySockets/Baileys) y usa [wa-sound-sticker](https://github.com/alkhrzmy/wa-sound-sticker), [Pino](https://github.com/pinojs/pino) y [qrcode-terminal](https://github.com/gtanner/qrcode-terminal). El instalador descarga Node.js, FFmpeg, FFprobe y yt-dlp. Las dependencias y herramientas se instalan por separado y cada una conserva su licencia.

Este es un proyecto independiente. El acceso mediante Baileys depende de la compatibilidad con WhatsApp Web.

El código se publica bajo la [licencia MIT](LICENSE). Podés usarlo, modificarlo y compartirlo conservando el aviso de copyright y el texto de la licencia.
