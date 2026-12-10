const TIEMPO_DESCARGA = 8000;

async function leerArchivo({ url }) {
  let solicitud;
  let temporizador;
  let respuesta;
  try {
    solicitud = GM.xmlHttpRequest({
      url,
      method: 'GET',
      responseType: 'arraybuffer',
      timeout: TIEMPO_DESCARGA,
      // Userscripts for Safari serializes omitted options as the string "undefined".
      ...(EXPORTADOR_ANDROID ? {} : { user: '', password: '', overrideMimeType: '' })
    });
    const limite = new Promise((_, rechazar) => {
      temporizador = setTimeout(() => rechazar(new Error('Se agotó el tiempo de descarga.')), TIEMPO_DESCARGA);
    });
    respuesta = await Promise.race([solicitud, limite]);
  } catch (error) {
    try {
      solicitud?.abort?.();
    } catch {
      // A completed request may already have been released by the extension.
    }
    throw new Error(error?.message || 'El navegador no pudo descargar el sticker de TikTok.');
  } finally {
    clearTimeout(temporizador);
  }

  if (!respuesta?.status) throw new Error('El navegador no pudo conectarse al servidor de stickers.');
  if (respuesta.status < 200 || respuesta.status >= 300) {
    throw new Error('El servidor de stickers respondió HTTP ' + respuesta.status + '.');
  }
  if (!identificarSticker(respuesta.finalUrl || respuesta.responseURL || url)) {
    throw new Error('El archivo llegó desde una dirección de sticker no reconocida.');
  }

  const bytes = new Uint8Array(respuesta.response);
  const extension = detectarFormato(bytes);
  if (!extension) throw new Error('TikTok no entregó un archivo de sticker válido.');
  return { bytes, extension };
}

function detectarFormato(bytes) {
  const firma = (inicio, longitud) => String.fromCharCode(...bytes.subarray(inicio, inicio + longitud));
  if (firma(0, 4) === 'RIFF' && firma(8, 4) === 'WEBP') return 'webp';
  if (['GIF87a', 'GIF89a'].includes(firma(0, 6))) return 'gif';
  if (firma(0, 8) === '\x89PNG\r\n\x1a\n') return 'png';
  if (firma(0, 3) === '\xff\xd8\xff') return 'jpg';
  if (firma(4, 4) === 'ftyp') return 'mp4';
  return null;
}
