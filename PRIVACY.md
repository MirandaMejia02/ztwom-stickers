# Privacidad en ZtwoM

ZtwoM se ejecuta en el equipo donde lo instalás. Si vinculás tu cuenta en la computadora de otra persona, esa persona controla el equipo y puede acceder a la sesión. Usá únicamente un dispositivo propio y de confianza.

## Antes de vincular WhatsApp

[Baileys](https://baileys.wiki/introduction) se conecta como dispositivo vinculado mediante una integración no oficial. Puede recibir mensajes y enviar contenido desde tu cuenta. Activar un chat limita dónde responde el bot. La sesión puede recibir y procesar eventos de otras conversaciones antes de aplicar ese filtro.

ZtwoM desactiva la sincronización completa y descarta las solicitudes de sincronización de historial completo y reciente. Esto permite seguir recibiendo eventos nuevos, datos de sesión y algunos mensajes pendientes. En Android la recuperación de comandos recientes al reconectar considera hasta dos minutos. No hay una función para archivar conversaciones en el proyecto.

## Datos que quedan en el dispositivo

| Datos | Uso y conservación |
| --- | --- |
| Número y preferencias | En Windows configurás el administrador en `.env`. Android recuerda el último número y puede conservar datos locales separados de cada cuenta vinculada. |
| Sesión de WhatsApp | `sesion_bot/` contiene credenciales, claves y asociaciones de identificadores. También pueden quedar credenciales de una vinculación incompleta. Se conservan al detener el bot. Protegé esos archivos como una contraseña. |
| Chats y automatización | `grupos.json` guarda identificadores de chats habilitados y preferencias. Una preferencia del modo automático puede sobrevivir a la desactivación. |
| Pedidos y enlaces | La cola queda en memoria. Se recuerdan hasta 200 enlaces por conexión para comandos compatibles, con vencimiento a los 15 minutos. Se quitan al desactivar el chat o cerrar la conexión. La suspensión del proceso puede retrasar la limpieza. Una tarea en curso puede conservar su entrada hasta terminar. |
| Álbumes en Windows y Android desde 0.1.22 | Hasta 32 álbumes de 100 fotos. El bot conserva en memoria identificadores y datos de descarga, incluidas las claves multimedia, durante 15 minutos como máximo por álbum mientras está activo. Al desactivar el grupo o cerrar la conexión libera esas referencias. Solo descarga las fotos del lote cuando su autor lo pide con `/lotesticker`. |
| Selecciones de `/pack` | Los PNG y GIF solicitados se agrupan en memoria por cuenta y chat. La selección se descarta al exportarla correctamente, cancelarla, desactivar el chat, cerrar la conexión o tras 15 minutos de inactividad. El ZIP enviado queda en el chat. |
| Fotos, audio, video y ZIP | Se procesan en carpetas temporales. El bot intenta borrarlas al finalizar o fallar. Una pausa puede conservarlas y un cierre abrupto puede dejar restos. En Android se usa la caché privada. |
| Actualizaciones en Android desde 0.1.21 | Se guardan la preferencia de búsqueda y la hora de la última consulta. El APK se descarga a la caché privada. Una descarga cancelada o inválida se elimina. Si descartás un APK verificado o abrís el inicio en un proceso nuevo, se limpia esa copia. Un cierre abrupto puede dejar un archivo hasta el siguiente inicio. |
| ZIP para WhatsApp en Android | La app prepara la selección en su caché. Cancelar descarta la copia en trámite. Se programa eliminar la copia compartida tras 30 minutos y se revisan archivos vencidos al volver a compartir o iniciar el motor. |

En la computadora, el directorio de datos es por defecto la carpeta del bot o el indicado mediante `ZTWOM_DATA_DIR`. Android usa el espacio privado de la app sin respaldo automático. En la PC, la protección de la sesión depende de los permisos del sistema y de tus copias de seguridad. Evitá sincronizar la carpeta con servicios de nube.

## Quién recibe información

- Desde la 0.1.21, al buscar actualizaciones manualmente o activar la consulta diaria al abrir la app, ZtwoM solicita a GitHub las publicaciones públicas del repositorio. Al confirmar la descarga contacta también a sus servidores de archivos. GitHub puede recibir tu IP, la identificación del cliente ZtwoM y la URL solicitada. Esta consulta no envía tu número, credenciales ni mensajes. El permiso de instalación se utiliza para pedir al instalador de Android que abra el APK verificado. El bot y la búsqueda funcionan sin concederlo.

- WhatsApp recibe la conexión y los mensajes. Los participantes del chat ven la respuesta y los archivos enviados. WhatsApp y sus clientes administran sus propias copias, cachés y respaldos.
- Los pedidos de Pinterest en Windows y Android (desde la 0.1.22) consultan Pinterest y su red de medios (`pinimg.com`). Los enlaces cortos pasan por `pin.it`. Si faltan datos, el bot consulta el visor público de Pinterest (`widgets.pinterest.com`) con el identificador del pin. No utiliza cookies de tu navegador ni envía el enlace a páginas de descarga de terceros.
- Al procesar enlaces, incluidos los de YouTube con `/audio` o `/stickersonido` junto a una foto, el dispositivo consulta las plataformas de origen y sus redes de distribución. Pueden recibir la dirección IP, el enlace solicitado y datos técnicos de la solicitud. Los instaladores consultan servidores de software y dependencias.
- La extensión de escritorio accede a la pestaña activa cuando la usás, identifica stickers en TikTok y descarga imágenes de los dominios permitidos. **Abrir WhatsApp Web** pide permiso opcional solo para `https://web.whatsapp.com/*`. Al pulsar **Adjuntar ZIP**, la extensión comprueba el editor y el título del chat para detectar cambios de destino y pasa el archivo en memoria. No guarda el título ni lee el historial. WhatsApp puede recibir el archivo desde la vista previa, antes de confirmar el envío. El permiso se puede revocar en el navegador.
- El ZIP de escritorio se mantiene en la pestaña del exportador hasta cerrar el panel o la pestaña. **Guardar y mostrar en carpeta** guarda una copia local en Descargas y abre el Explorador con ese archivo seleccionado. Cerrar el panel no borra esa copia. El usuario elige el chat y confirma el envío desde WhatsApp.
- Los scripts móviles se ejecutan en las páginas de mensajes de TikTok. El puente de Firefox usa una transferencia temporal local en `127.0.0.1:45871`. Compartir entrega el archivo a la app elegida.
- ZtwoM no incluye un servidor central del autor para recibir conversaciones, sesiones o estadísticas de uso. Las dependencias y los servicios externos tienen sus propios riesgos y políticas.

## Cómo retirar el acceso y eliminar datos

1. Detené el bot. En WhatsApp abrí **Dispositivos vinculados**, elegí la sesión correspondiente a ZtwoM y cerrala. Repetilo para cada cuenta que usaste.
2. En Android, si querés borrar todas las cuentas locales, usá **Ajustes → Aplicaciones → ZtwoM → Almacenamiento → Borrar datos**. En la PC, con el bot detenido, eliminá únicamente tu carpeta `sesion_bot` y, si querés borrar la configuración, `grupos.json` y `.env` del directorio configurado.
3. Revisá por separado tus descargas, los archivos compartidos, las copias de seguridad y la papelera. Eliminar datos locales no retira mensajes que ya recibieron otras personas.

Para volver a usar el bot después de cerrar la sesión deberás vincularlo otra vez. Si compartiste un código o una sesión accidentalmente, revocá el acceso de inmediato. [Cómo informar un problema de seguridad](SECURITY.md).
