# ZtwoM Stickers

Proyecto personal, gratuito y de código abierto. Exporta stickers que aparecen en una conversación de TikTok Web y los convierte en stickers de WhatsApp. El bot se ejecuta en tu propio equipo.

## Seguridad y privacidad

[Qué datos maneja el bot](PRIVACY.md) · [Reportar un problema en privado](SECURITY.md) · [Verificar el APK](android/README.md#verificar-la-descarga) · [Huellas SHA-256](SHA256SUMS) · [Resultados y pruebas pendientes](android/REVISION-0.1.21.md)

La sesión se guarda donde ejecutás el bot. Vinculalo en un equipo de confianza. El proceso puede recibir mensajes de la cuenta antes de filtrar los chats activados. Detenerlo conserva la vinculación.

**[Descargar Android 0.1.21 alfa para ARM64](https://github.com/MirandaMejia02/ztwom-stickers/releases/tag/v0.1.21-alpha).** Si usás una alfa firmada desde la 0.1.16, detené el bot e instalá el APK encima para conservar tus datos.

En Windows y Android, `/audio mp3` sin rango convierte la pista completa. La alfa 0.1.21 para Android estrena la pantalla de inicio, la guía de comandos y las [actualizaciones desde GitHub](android/README.md#actualizar-desde-la-app). Desde la 0.1.20 hay que instalar esta actualización manualmente.

**Cambio de firma en Android 0.1.16-alpha.** Si venís de una alfa con firma de depuración, primero detené ZtwoM y cerrá su sesión desde WhatsApp. Desinstalá la versión anterior, instalá la nueva y volvé a vincular y activar tus chats. La desinstalación borra los datos locales de ZtwoM.

## Audio, GIF y paquetes para TikTok

En un chat activo, usá `/estado` para ver el total de pedidos de ese chat y cuántos están en pausa. La consulta necesita que el bot tenga conexión.

- Respondé a un video de WhatsApp, a un documento MP4 o a un enlace público con `/audio`. También podés poner el comando en el pie del video o junto al enlace. Desde la alfa 0.1.21, **`/audio mp3` sin rango** devuelve la pista completa como documento MP3 de 128 kbps para editarla aparte. Podés pegar el enlace antes o después del comando. El archivo de entrada y el MP3 deben respetar el límite de 25 MB. Si el MP3 lo supera, se rechaza en vez de enviarlo cortado. `/audio` sin `mp3` sigue limitado a 45 segundos en M4A. Los rangos explícitos también admiten hasta 45 segundos. Se necesita una fuente explícita para cada pedido.
- `/audio 5-20` devuelve un fragmento en M4A. `/audio mp3 0:00.003-0:10` devuelve un documento MP3 desde el milisegundo 3 hasta el segundo 10. Se admiten hasta tres decimales. El códec puede añadir unos milisegundos de relleno.
- Se aceptan TikTok, Instagram, X, Facebook y Pinterest, además de enlaces HTTPS de YouTube a videos individuales, Shorts y youtu.be. YouTube aporta únicamente audio, tanto para `/audio` como para una foto con `/stickersonido`. Se excluyen listas y transmisiones en vivo. Al indicar un tramo de YouTube, el bot lee la pista en secuencia, escribe en disco solo el audio seleccionado y corta el flujo al terminar. El tráfico de red puede incluir audio anterior al inicio y datos adelantados. El límite de entrada es de 25 MB. Usá material propio o autorizado.
- Para crear una foto con sonido, adjuntá la imagen y escribí `/stickersonido 04-20` seguido del enlace de YouTube en el pie. También podés responder a la foto con ese mismo texto. Se envía un sticker con la foto completa y 16 segundos de sonido. Podés usar `1:05-1:25` o `4.003-20`. El máximo por pedido es de 45 segundos.
- Para escuchar antes el tramo, pedí `/audio 04-20` con el enlace. Después respondé al audio con una foto y escribí `/stickersonido` en el pie. La foto debe ser JPG, PNG o WebP fija. El bot usa la pista citada, sin buscar el último audio del chat.
- Respondé a un sticker animado con `/gif` para recibir un GIF en bucle como documento, sin sonido.
- Respondé a cada sticker con `/pack agregar`. Esperá la confirmación de cada uno. Usá `/pack exportar` para obtener un ZIP con PNG para los fijos y GIF para los animados. Para descartarlo usá `/pack cancelar`. La selección es individual por chat, admite 30 stickers o 20 MB y vence tras 15 minutos de inactividad. El límite global de paquetes es de 40 MB y 32 selecciones.
- El ZIP se envía al mismo chat. Para usarlo en TikTok, extraé los archivos, guardalos en la galería y elegí cada imagen o GIF en la opción de crear sticker del chat. El bot no publica nada en TikTok ni lee tu colección de favoritos.

## Uso responsable

ZtwoM es un proyecto independiente pensado para uso personal y recreativo. Usalo en chats y grupos donde tengas autorización y respetá la privacidad de quienes participan.

- Descargá, convertí y compartí únicamente material propio, de dominio público o que tengas permiso o licencia para usar de esa forma. Antes de descargar o compartir una publicación pública, verificá que el uso esté autorizado. Abstente de descargar o distribuir contenido ilegal o que infrinja derechos de autor.
- Evitá las descargas automatizadas en volumen, los envíos masivos no solicitados y el spam. Cumplí los [Términos del servicio de WhatsApp](https://www.whatsapp.com/legal/terms-of-service) y las condiciones de las demás plataformas que uses con ZtwoM.
- La vinculación se realiza mediante Baileys, una integración no oficial. WhatsApp advierte que vincular una cuenta mediante aplicaciones o sitios no oficiales puede causar una suspensión temporal o permanente. [Ayuda de WhatsApp sobre dispositivos vinculados](https://faq.whatsapp.com/378279804439436/)

Instalá y usá ZtwoM bajo tu propia responsabilidad. Cada usuario responde por su cuenta, sus solicitudes y los archivos que descarga o comparte. WhatsApp decide las restricciones que aplica a tu cuenta. El software se distribuye tal cual, con la limitación de responsabilidad de la [licencia MIT](LICENSE), en la medida permitida por la ley aplicable.

## Funciones

- La extensión 1.2.1 para Brave, Chrome y Edge permite seleccionar stickers de TikTok y descargar el ZIP o adjuntarlo en WhatsApp Web.
- `/importarstickers` convierte ese ZIP en stickers de WhatsApp. Mantiene los fijos y las animaciones mudas y omite duplicados.
- `/sticker` y `/stickersonido` convierten videos en stickers con o sin sonido. Admiten recortes y modos de calidad y bucle.
- `/descargar` y `/descargar original` recuperan videos desde enlaces públicos compatibles de TikTok, X, Instagram, Facebook o Pinterest.
- `/activar`, `/desactivar` y `/auto` permiten al administrador elegir dónde y cuándo responde el bot. `/ayuda` muestra los comandos del grupo.

La conversión de video admite tramos de hasta 45 segundos. Los tramos cortos y los bucles pueden llegar a 30 fotogramas por segundo, según el video y el tamaño. El modo `máxima` toma hasta seis segundos con el encuadre completo.

## TikTok → WhatsApp

1. En Brave, Chrome o Edge de escritorio, abrí la página de extensiones y activá **Modo de desarrollador**. Pulsá **Cargar extensión sin empaquetar** y elegí la carpeta `extension` con el archivo `manifest.json`. Si actualizaste la misma carpeta, pulsá **Recargar** en la tarjeta de ZtwoM y volvé a abrir el exportador.
2. Abrí el chat en TikTok Web, pulsá **ZtwoM** y elegí los stickers. El navegador puede pedir acceso al servidor de imágenes de TikTok.
3. Pulsá **Enviar a WhatsApp**. Revisá el número de stickers y el tamaño. El bot de Windows admite hasta 500 stickers y 100 MB por ZIP. Podés copiar `/importarstickers` desde el panel.
4. Elegí **Abrir WhatsApp Web** y permití el acceso a `web.whatsapp.com`. En esa pestaña elegí un chat habilitado y pulsá **Adjuntar ZIP** en el panel de ZtwoM. Revisá el documento y el destinatario. Escribí `/importarstickers` en el pie y confirmá el envío. También podés responder al documento con el comando después de enviarlo.
5. Para **WhatsApp de escritorio**, en lugar del paso 4 elegí **Guardar y mostrar en carpeta**. Se guarda una copia en la subcarpeta `ZtwoM-TikTok` de Descargas y se selecciona en el Explorador. Arrastrá el ZIP al chat y enviá el documento con `/importarstickers` en el pie. **Mostrar en carpeta** reutiliza la misma descarga. Si querés elegir otra ubicación, usá **Guardar ZIP como…** antes de descargar. Podés eliminar el archivo desde el Explorador cuando termines.

La transferencia a WhatsApp Web espera hasta tres minutos. Mantené abierta la pestaña del exportador. Si cancelás antes de adjuntar, se descarta la copia del exportador al cerrar el panel. Si el documento ya llegó a la vista previa de WhatsApp, descartalo allí. La extensión nunca pulsa Enviar por vos.

La extensión toma los stickers que ya están cargados en la conversación abierta. Para incluir mensajes anteriores, desplazate por el chat y pulsá **Buscar stickers** en la pestaña del exportador. Cada persona usa su cuenta de TikTok y su propia sesión del bot de WhatsApp.

## Exportar stickers desde el teléfono

### Safari en iPhone

1. Generá `ZtwoM-Safari.user.js` con `node preparar-userscript.mjs`. Copiá el archivo a la carpeta elegida en [Userscripts](https://apps.apple.com/sv/app/userscripts/id1463298887). Si ya había otra versión, reemplazala.
2. Activá la extensión Userscripts para TikTok Web en Safari, recargá **Mensajes** y abrí un chat con los stickers cargados. Si TikTok no muestra **Mensajes**, probá **Solicitar sitio web de escritorio**. [Guía de Userscripts para iOS](https://github.com/quoid/userscripts#ios-ipados)
3. Tocá **ZtwoM**, elegí los stickers y pulsá **Preparar ZIP**. Si Safari permite compartir el archivo, usá **Enviar ZIP a WhatsApp** y confirmá la cantidad. En el menú de iOS, elegí WhatsApp y el chat. **Cancelar** descarta el ZIP preparado. **Descargar ZIP** lo guarda para compartirlo manualmente.

### Firefox en Android

1. Generá `ZtwoM-Android.user.js` con `node preparar-userscript.mjs --android`. Cargalo en [Tampermonkey para Firefox](https://addons.mozilla.org/android/addon/tampermonkey/) y abrí un chat en **Mensajes** de TikTok Web.
2. Seleccioná los stickers y tocá **Preparar ZIP**. **Enviar ZIP a WhatsApp** pasa el ZIP a la app de ZtwoM 0.1.12 o posterior en el mismo teléfono. Revisá la selección en ZtwoM y elegí **Enviar** para abrir WhatsApp o **Cancelar** para descartar el temporal. También podés usar **Descargar ZIP**. [Guía de Android](android/README.md)

Para convertir un ZIP que ya mandaste a un chat habilitado, respondé al documento con `/importarstickers`.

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

### Pinterest y álbumes de WhatsApp

En Windows podés usar estas funciones en un grupo activado, en el chat con vos mismo de la cuenta vinculada o en el chat del administrador con el bot.

En Android están incluidas en el código de la **0.1.22 alfa en desarrollo**. La descarga publicada de la 0.1.21 todavía no las incluye. Desde la cuenta vinculada, escribí `/activar` en el chat propio, privado o grupo que querés usar. Se mantiene el máximo de dos chats activos y una conversión a la vez.

**Pinterest.** Pegá el enlace público de un pin (`pin.it` o `pinterest.com/pin/…`) junto al comando, en cualquier orden, o respondé al enlace. El enlace solo no inicia una descarga. Usá contenido propio o autorizado.

| Comando | Resultado |
| --- | --- |
| `/descargar` | Foto, GIF como documento o video del pin |
| `/descargar original` | Archivo como documento |
| `/sticker` | Sticker fijo o animado sin sonido |
| `/stickersonido` | Sticker con audio si lo hay. Acepta opciones como `/stickersonido 0:04-0:20` |
| `/gif` | GIF original o conversión de hasta 45 segundos del video, sin audio |
| `/audio mp3` | MP3 de un video con audio |

Si la página del pin pide iniciar sesión o no incluye el archivo, ZtwoM consulta el visor público de Pinterest con el identificador del pin. Solo toma contenido de ese pin. No requiere tu sesión del navegador ni servicios externos de descarga. Si Pinterest restringe el acceso o el contenido no está disponible públicamente, la descarga puede fallar. Podés enviar al chat un archivo que ya tengas y responderle con el comando de conversión.

**Álbum de fotos.** Con el bot conectado, enviá hasta 100 fotos ya recortadas en un mismo álbum. Esperá a que termine de enviarse y respondé al álbum o a una de sus fotos con `/lotesticker` dentro de los 15 minutos siguientes. Usá el mismo chat y la misma cuenta que envió el álbum. Si WhatsApp no identifica el álbum o reiniciaste el bot, volvé a mandar las fotos juntas. Las fotos sueltas y las de una sola vista quedan fuera.

El bot avisa que las fotos deben estar recortadas y envía los stickers de uno en uno. Espera dos segundos entre envíos y descansa 30 segundos cada 30 stickers si quedan fotos. Por ejemplo, con 39 fotos hace una tanda de 30 y otra de 9. Podés consultar `/estado`, usar `/pausar` y `/seguir`, o cancelar con `/detener`. El bot procesa un solo lote a la vez, incluido el de `/importarstickers`.

### Fotos y animaciones sin sonido en Windows

En un grupo activado, elegí **Responder** sobre una foto normal de WhatsApp y escribí `/sticker`. El bot devuelve la imagen completa como sticker de 512 × 512, sin borde visible. Si escribís `/stickersonido` al responder a la foto, también devuelve el sticker mudo. El bot solo descarga la foto citada para convertirla y elimina su copia temporal al terminar. Ignora las fotos de una sola vista. No convierte fotos automáticamente.

Para un GIF que X, Instagram o Facebook ofrece como video público, pegá el enlace junto a `/sticker` o respondé al enlace con el comando. El sticker se repite con el encuadre completo si el video no tiene pista de audio. En esas tres redes, `/stickersonido` también entrega la animación muda cuando falta la pista. La publicación tiene que ofrecer el video sin iniciar sesión. El modo de TikTok sigue igual.

### Opciones de video

Usá `/stickersonido original` o `/stickersonido calidad` para conservar el encuadre completo y priorizar la nitidez. En videos con mucho movimiento el bot reduce los fotogramas por segundo para conservar más detalle. La animación dura hasta 45 segundos y el WebP admite hasta 1,25 MB. Para elegir el inicio, escribí `/stickersonido calidad 0:20`.

Usá `/stickersonido loop` para mostrar hasta diez segundos de movimiento con el cuadro completo y mantener la última imagen mientras sigue el audio, hasta 45 segundos. También podés indicar el inicio, por ejemplo `/stickersonido loop 0:20`.

Usá `/stickersonido repetir` para que los primeros diez segundos queden en bucle mientras el audio sigue hasta el final del recorte, hasta 45 segundos. Podés combinarlo con un inicio o un tramo, por ejemplo `/stickersonido repetir 0:05-0:25`.

Con `/stickersonido repetir ciclo=7` podés elegir cuántos segundos de imagen se repiten, de 1 a 10. El audio sigue de corrido. Por ejemplo, `/stickersonido repetir ciclo=7 0:05-0:25` repite la imagen desde el segundo 5 hasta el 12 y reproduce el audio desde el 5 hasta el 25.

Con el automático encendido, pegá un enlace público de TikTok como único texto del mensaje para pedir el sticker. También podés responder al enlace con `/stickersonido original` o usar un comando como `/stickersonido loop 0:04 https://www.tiktok.com/@scout2015/video/6718335390845095173`. El bot usa la versión de reproducción del video con audio, excluye las descargas marcadas con marca de agua y aplica el mismo límite de 25 MB al archivo de entrada. Para agregar TikTok a una instalación existente, ejecutá `.\preparar-runtime.ps1` y reiniciá el bot.

Podés pegar el enlace y el comando en el mismo mensaje, escribir el comando debajo del enlace o responder al enlace. También podés editar el mensaje del enlace para agregarle un comando. Para `/stickersonido`, adjuntá el video, incluí el enlace o respondé al mensaje que querés convertir. `/sticker` y `/descargar` pueden usar tu último enlace del grupo durante 15 minutos si los mandás aparte.

Usá `/descargar` junto a un enlace público de TikTok, X, Instagram o Facebook, o respondé al enlace con ese comando, para que el bot mande el MP4 completo al mismo grupo de WhatsApp. El límite es de 25 MB. Para TikTok, el bot busca la versión sin marca de agua. Con videos públicos de X, Instagram y Facebook también podés usar `/sticker` o `/stickersonido` con las mismas opciones que en TikTok. En Facebook podés pegar enlaces de Reels, videos y enlaces cortos de video.

Si una publicación pública de Instagram entrega una foto, `/descargar` la manda como imagen, `/descargar original` como documento y `/sticker` como sticker fijo sin audio. El bot conserva el encuadre de la foto publicada. Si Instagram solo ofrece una vista previa recortada, el bot avisa. La música asociada a las fotos puede estar disponible solo dentro de Instagram. Si la página pública entrega únicamente la foto, el bot lo indica al descargarla.

Si ya tenés el fragmento de audio de una foto pública, mandalo al grupo como audio o documento MP3, M4A, AAC o WAV. Respondé a ese archivo con el enlace de la foto arriba y `/descargar` en la línea de abajo para unirlos en un MP4, o con `/stickersonido` para recibir el sticker directamente. El bot usa el fragmento citado.

Usá `/descargar original` para recibir como documento el MP4 de mayor calidad que ofrezca TikTok, X, Instagram o Facebook. Cuando Instagram o Facebook ofrecen las pistas por separado, el bot reúne el video y el audio sin recomprimir. En Windows el modo original admite videos de más de dos minutos y hasta 2 GB. En Android el límite es de 100 MB. El bot procesa una descarga original a la vez mientras descarga y sube el archivo.

El modo avanzado aplica las indicaciones a un solo sticker. Usalo en el pie de un video, al responder a un video o junto a un enlace compatible, como TikTok o X.

- `/stickersonido avanzado inicio=12 fin=20` recorta la imagen y el audio al mismo tramo. Cambiá los segundos de inicio y de fin según el video.
- `/stickersonido avanzado primeros 10 segundos en bucle` toma los primeros diez segundos de imagen y audio. También podés usar `/stickersonido loop 0:00-0:10` para reproducir ese tramo una vez.
- `/stickersonido máxima` o `/stickersonido avanzado calidad máxima` usa hasta seis segundos con el encuadre completo.

Los recortes se ajustan al material disponible, hasta 45 segundos. Si escribís solo `/stickersonido avanzado` sin indicaciones, el bot espera otra solicitud.

Usá `/sticker` para crear un sticker animado sin sonido. Podés pegar un TikTok con `/sticker` en la línea de abajo, usar el comando en el pie de un video o responder al enlace o al video. También acepta videos que ya vienen mudos. Con `/sticker máxima` obtenés hasta seis segundos con el encuadre completo. `/sticker loop` repite hasta los primeros diez segundos, y `/sticker avanzado inicio=12 fin=20` recorta a ese tramo. El límite de generación es de 45 segundos y 500 KB.

Enviá el ZIP que descargaste con el exportador de TikTok y respondé al archivo con `/importarstickers`. También podés poner el comando en el pie del ZIP. El bot importa un ZIP de hasta 100 MB y 500 stickers, con un máximo de 100 MB al descomprimir el contenido compatible. Envía los stickers fijos y animados mudos en el mismo chat, en tandas de hasta 30 con una pausa de 10 segundos entre tandas, y omite los duplicados de todo el ZIP. Funciona en grupos activados y en el chat privado del administrador con el bot.

### Velocidad y cola en Windows

Mandá los controles como mensajes separados en el mismo chat. Cada persona controla sus pedidos y el número administrador puede controlar toda la fila de ese chat.

- `/detener` cancela los pedidos activos, en espera y pausados. El bot queda listo para nuevos pedidos. No retira un envío que ya pasó a WhatsApp.
- `/pausar` pone en pausa los pedidos actuales. Los que mandés después se procesan normalmente.
- `/seguir` reanuda los pedidos pausados. Si se interrumpió una descarga o conversión, se repite ese paso. En un ZIP continúa con el siguiente sticker pendiente.

Por ejemplo, si pediste `/descargar` por error, escribí `/detener` y respondé al enlace con `/stickersonido`. Si querés intercalar otro sticker y conservar la fila, escribí `/pausar`, pedí el sticker y después escribí `/seguir`.

La pausa conserva el trabajo y los temporales necesarios mientras el bot siga conectado. Al detener el pedido, desactivar el grupo o cerrar la conexión se cancela la fila correspondiente. No se recupera después de reiniciar.

El bot procesa hasta dos conversiones de stickers a la vez si dispone de al menos cuatro procesadores lógicos. Los demás pedidos esperan turno. En equipos con ocho o más, puede adelantar el siguiente intento de compresión de una animación larga mientras termina el anterior. Siempre elige el primer ajuste que cabe en el límite de peso según el orden de calidad habitual. Prepara el audio en paralelo con la imagen.

En un ZIP, el bot empieza a enviar los stickers en orden mientras prepara los siguientes. Mantiene la pausa de diez segundos entre tandas de 30 y borra los archivos temporales al terminar o si el envío falla.

### Configuración del grupo

En un grupo activado, `/ayuda` muestra los comandos de stickers y descargas, cómo elegir el tramo y el estado del modo automático. Por defecto, un enlace de TikTok enviado solo genera un sticker con audio. El número administrador puede usar `/auto off` para que el bot espere un comando, `/auto on` para reactivar esa respuesta o `/auto` para consultar el estado. Con el automático apagado, pegá el enlace y el comando juntos o respondé al enlace.

Solo el número de `WA_ADMIN_NUMBER` puede usar `/activar`, `/desactivar` y `/auto`. Los cambios aplican al grupo donde se manda el comando. `grupos.json` conserva tanto los grupos activados como el estado del automático. La sesión vinculada se guarda localmente en `sesion_bot`.

Si falla el QR, cerrá el bot con `Ctrl+C` y arrancalo con `.\.runtime\node\npm.cmd start -- --codigo` desde la carpeta del proyecto. Ingresá en la terminal el número de la cuenta que vas a vincular, con su código de país. En el iPhone, abrí WhatsApp → Configuración → Dispositivos vinculados → Vincular un dispositivo → Vincular con el número de teléfono e ingresá el código mostrado en la terminal. La confirmación correcta es `Bot conectado.`

`.\.runtime\node\npm.cmd test` comprueba la conversión con FFmpeg y el mensaje que se enviaría usando un video generado para la prueba, sin conectarse a WhatsApp.


En Windows, `index.js` carga el procesador de `windows/`. El APK conserva el procesador de la raíz. Para probar solo la versión de Windows, ejecutá `.\.runtime\node\node.exe --test windows/*.test.js`.

## Alojar el bot en Android

La [app experimental de Android](android/README.md) empaqueta el bot para iniciar y detenerlo desde el teléfono.

### Instalar con Termux (beta)

El bot corre en el teléfono, se vincula con tu propio WhatsApp y guarda la sesión y los grupos habilitados en ese dispositivo. Para esta primera prueba usá un Android con Termux e Internet. Los archivos temporales de cada conversión se procesan en el teléfono. [Instalar Termux](https://github.com/termux/termux-app#installation)

1. Guardá `ZtwoM-Termux-beta.zip` en **Descargas** con su nombre original. En Termux, ejecutá `termux-setup-storage` y permití el acceso a Descargas para copiar el paquete.
2. Prepará el bot dentro de la carpeta privada de Termux. El instalador actualiza los paquetes de Termux antes de instalar las herramientas de conversión.

   ```bash
   pkg install -y unzip
   mkdir -p "$HOME/ztwom-stickers"
   unzip "$HOME/storage/downloads/ZtwoM-Termux-beta.zip" -d "$HOME/ztwom-stickers"
   cd "$HOME/ztwom-stickers"
   bash instalar-termux.sh
   bash iniciar-termux.sh
   ```

3. Ingresá tu número de WhatsApp con código de país. Pasá a **WhatsApp → Dispositivos vinculados → Vincular un dispositivo → Vincular con el número de teléfono** e ingresá el código que muestra Termux.
4. Al ver `Bot conectado.`, enviá `/activar` en tu grupo de prueba. Mandá un ZIP pequeño de ZtwoM como documento y respondelo con `/importarstickers`.

Para detener el bot, pulsá **Ctrl+C** en Termux. Para volver a abrirlo, ejecutá `cd ~/ztwom-stickers && bash iniciar-termux.sh`. La vinculación se conserva en `sesion_bot`. Mantené `.env` y `sesion_bot` dentro de Termux.

En Termux podés ejecutar `node --test` para probar las conversiones con archivos de muestra sin conectarte a WhatsApp. La permanencia con pantalla apagada depende del teléfono y queda por comprobar en Android físico.

## Usar el bot desde iPhone o Android

Con el bot conectado, podés mandar desde WhatsApp móvil un video, un enlace compatible o un ZIP que ya tengas. Respondé al mensaje con el comando correspondiente. El procesamiento ocurre en el equipo donde arrancaste el bot.

La extensión sirve para obtener en lote los stickers que TikTok muestra en el chat de su versión web. La versión actual no tiene un exportador de favoritos de la aplicación móvil de TikTok.

## Créditos y agradecimientos

Gracias a mi amigo y compañero [José Carlos López (@Jos3C190)](https://github.com/Jos3C190). Para crear ZtwoM, tomé como referencia su idea de convertir videos en stickers con un bot de WhatsApp.

## Dependencias y licencia

El bot se conecta mediante [Baileys](https://github.com/WhiskeySockets/Baileys) y usa [wa-sound-sticker](https://github.com/alkhrzmy/wa-sound-sticker), [Pino](https://github.com/pinojs/pino) y [qrcode-terminal](https://github.com/gtanner/qrcode-terminal). El instalador descarga Node.js, FFmpeg, FFprobe y yt-dlp. Las dependencias y herramientas se instalan por separado y cada una conserva su licencia.

El acceso mediante Baileys depende de la compatibilidad con WhatsApp Web.

El código se publica bajo la [licencia MIT](LICENSE). Podés usarlo, modificarlo y compartirlo conservando el aviso de copyright y el texto de la licencia.

### Si falla la subida de un archivo en Windows

El bot sube un archivo a la vez. Si WhatsApp devuelve HTTP 429, respeta el tiempo indicado por el servidor. Si falta ese dato, espera cinco minutos y duplica el plazo ante rechazos consecutivos hasta una hora. Si todos los servidores fallan y el último devuelve 5xx, la pausa predeterminada es de un minuto. La pausa afecta a los archivos de todos los chats del proceso. Podés seguir usando los comandos de texto. Volvé a pedir el archivo al terminar la espera.

Para comprobar la subida con el bot detenido y la sesión vinculada, ejecutá `.\.runtime\node\npm.cmd start -- --probar-subida`. El bot cifra y sube un WebP de prueba a WhatsApp sin enviarlo a un chat y queda en ejecución. Evitá iniciar otra instancia.
