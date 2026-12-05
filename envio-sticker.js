import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { generateWAMessage, getMediaKeys, prepareWAMessageMedia, proto } from '@whiskeysockets/baileys';
import { sendSoundSticker } from 'wa-sound-sticker';

const BLOQUE_CIFRADO_BYTES = 64 * 1024;
const MAC_BYTES = 10;

async function prepararAudioSticker(contenido, opciones) {
    let cifrado;
    const mensaje = await prepareWAMessageMedia(contenido, {
        ...opciones,
        async upload(ruta, datos) {
            cifrado = await readFile(ruta);
            return opciones.upload(ruta, datos);
        },
    });

    const audio = mensaje.audioMessage;
    if (!audio?.mediaKey || !cifrado || cifrado.length <= MAC_BYTES) {
        throw new Error('No se pudo preparar el audio para el sticker.');
    }
    const { iv, macKey } = await getMediaKeys(audio.mediaKey, 'audio');
    const datos = cifrado.subarray(0, -MAC_BYTES);
    const firmas = [];
    // WhatsApp autentica los bloques de audio con el IV o el bloque AES anterior.
    for (let inicio = 0; inicio < datos.length; inicio += BLOQUE_CIFRADO_BYTES) {
        const anterior = inicio === 0 ? iv : datos.subarray(inicio - iv.length, inicio);
        const bloque = datos.subarray(inicio, inicio + BLOQUE_CIFRADO_BYTES);
        firmas.push(createHmac('sha256', macKey).update(anterior).update(bloque).digest().subarray(0, MAC_BYTES));
    }
    audio.streamingSidecar = Buffer.concat(firmas);
    return mensaje;
}

export function enviarStickerConSonido(sock, chatId, medios, quoted) {
    return sendSoundSticker(sock, chatId, {
        ...medios,
        baileys: { generateWAMessage, proto, prepareWAMessageMedia: prepararAudioSticker },
        quoted,
        mediaUploadTimeoutMs: 30_000,
    });
}
