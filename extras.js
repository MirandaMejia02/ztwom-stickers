import { createHash } from 'node:crypto';
import { buildWhatsAppStickerMeta, injectWhatsAppExif } from 'wa-sound-sticker/webp';
import { enviarStickerConSonido } from './envio-sticker.js';
import { downloadMediaMessage } from '@whiskeysockets/baileys';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ErrorDeVideo, guardarVideo, MAX_VIDEO_BYTES } from './media.js';
import { limitarParalelismo } from './cola.js';
import { bajarYoutube, extraerClip, opcionesAudio, youtube } from './clips.js';
import { crearPacks, exportarSticker, MAX_STICKER } from './packs.js';
import { falloSubida } from './subidas.js';

const turno = limitarParalelismo(2);
const turnoImagen = limitarParalelismo(1);
const ayudaFoto = 'Enviá una foto con /stickersonido 4-20 y el enlace de YouTube en el pie, o respondé a un audio con la foto y /stickersonido.';
const formatosAudio = new Map([['audio/mp4', 'mov'], ['audio/x-m4a', 'mov'], ['audio/mpeg', 'mp3'],
    ['audio/ogg', 'ogg'], ['audio/aac', 'aac'], ['audio/wav', 'wav'], ['audio/x-wav', 'wav']]);
const ayudaPack = 'Respondé a un sticker con /pack agregar. Usá /pack exportar para recibir el ZIP o /pack cancelar para eliminarlo.';
const ayudaAudio = 'Respondé a un video o pegá el enlace con /audio mp3 para obtener la pista completa. Para recortar usá /audio mp3 5-20 (hasta 45 segundos).';
export const ayudaExtras = [
    '/estado — conexión y pedidos de este chat.',
    '/audio mp3 — pista completa como documento MP3 (hasta 25 MB).',
    '/audio — M4A de hasta 45 segundos. Para recortar usá /audio 5-20 o /audio mp3 5-20.',
    ayudaFoto,
    '/gif — respondé a un sticker animado para recibir el archivo GIF.',
    '/pack agregar, /pack exportar, /pack cancelar — seleccioná stickers para un ZIP de PNG y GIF. Vence en 15 minutos.',
];

export function leerExtra(texto, enlace, contenido) {
    const palabras = texto.trim().split(/\s+/);
    const primero = palabras[0].toLowerCase();
    if (['/estado', '/gif', '/pack'].includes(primero)) return { comando: primero, args: palabras.slice(1) };
    const sonido = palabras.findIndex(p => /^\/stickersonido$/i.test(p));
    if (sonido === 0 || (sonido === 1 && youtube(palabras[0]))) {
        const foto = contenido?.imageMessage;
        const cita = (foto ?? contenido?.extendedTextMessage)?.contextInfo?.quotedMessage;
        const adjunto = cita?.ephemeralMessage?.message ?? cita;
        const musica = palabras.map(youtube).filter(Boolean);
        const respuesta = adjunto?.audioMessage ?? adjunto?.documentMessage ?? adjunto?.conversation ?? adjunto?.extendedTextMessage;
        if ((musica.length && (foto || adjunto?.imageMessage)) || (foto && respuesta)) {
            const args = palabras.filter((p, i) => i !== sonido && !youtube(p));
            return { comando: 'fotoConAudio', args, origen: musica[0], ambiguo: musica.length > 1 };
        }
    }
    const pos = palabras.findIndex(p => p.toLowerCase() === '/audio');
    if (pos < 0 && !texto.includes('youtu')) return;
    const youtubeIncluido = palabras.some(p => youtube(p));
    if (pos < 0 || pos > 1) {
        if (youtubeIncluido && palabras.some(p => /^\/(descargar|sticker|stickersonido)$/i.test(p))) return { comando: 'soloAudio' };
        return;
    }
    const url = p => youtube(p) ?? enlace(p);
    if (pos === 1 && !url(palabras[0])) return;
    palabras.splice(pos, 1);
    const i = palabras.findIndex(p => url(p));
    const origen = i >= 0 ? url(palabras.splice(i, 1)[0]) : undefined;
    return { comando: '/audio', args: palabras, origen };
}

async function descargarSticker(msg, ruta, pedido) {
    const signal = AbortSignal.any([pedido, AbortSignal.timeout(30000)]);
    const flujo = await downloadMediaMessage(msg, 'stream', { options: { signal } });
    await guardarVideo(flujo, ruta, signal, { maxBytes: MAX_STICKER, aviso: 'El sticker supera 2 MB.' });
}

async function descargarAdjunto(msg, ruta, pedido) {
    const aviso = 'La foto o el audio supera 25 MB.';
    if (Number(Object.values(msg.message)[0].fileLength) > MAX_VIDEO_BYTES) throw new ErrorDeVideo(aviso);
    const signal = AbortSignal.any([pedido, AbortSignal.timeout(30000)]);
    const flujo = await downloadMediaMessage(msg, 'stream', { options: { signal } });
    await guardarVideo(flujo, ruta, signal, { maxBytes: MAX_VIDEO_BYTES, aviso });
}

// Un solo cuadro durante todo el sonido, sin generar cientos de fotogramas iguales.
async function unirImagen(ruta, audio) {
    const { default: sharp } = await import('sharp');
    const foto = sharp(ruta, { limitInputPixels: 16777216 });
    const meta = await foto.metadata();
    if (!['jpeg', 'png', 'webp'].includes(meta.format) || meta.pages > 1) {
        throw new ErrorDeVideo('Usá una foto fija JPG, PNG o WebP.');
    }
    const imagen = await foto.autoOrient().resize(512, 512, { fit: 'contain', background: '#00000000' })
        .webp({ quality: 90 }).toBuffer();
    const emojis = ['🔊'];
    const exif = buildWhatsAppStickerMeta({ packName: 'Stickers', publisher: 'ZtwoM', emojis,
        soundSha256: createHash('sha256').update(audio.audioBuffer).digest('base64') });
    const webpBuffer = injectWhatsAppExif(imagen, exif, { forceAnimatedDurationMs: audio.duracion });
    return { ...audio, webpBuffer, width: 512, height: 512, isAnimated: true, emojis };
}

export function crearExtras({ sock, reaccionar, avisoSubida, pausaSubida, enlaceMultimedia,
    bajarAdjunto = descargarAdjunto, enviarConSonido = enviarStickerConSonido,
    descargar, descargarEnlace, bajarSticker = descargarSticker, obtenerYoutube = bajarYoutube, progreso = () => {} }) {
    const packs = crearPacks();
    async function ejecutar({ msg, extra, contenido, contexto, citado, chat, autor, pedido, activo, entregando }) {
        const { comando, args, origen } = extra;
        const { key } = msg;
        const responder = datos => sock.sendMessage(key.remoteJid, datos, { quoted: msg, mediaUploadTimeoutMs: 45000 });
        const clave = { remoteJid: key.remoteJid, id: contexto?.stanzaId, participant: contexto?.participant };
        let temporal, pack;
        try {
            const limite = pausaSubida();
            if (limite) throw new ErrorDeVideo(avisoSubida(limite));
            if (key.isViewOnce || contenido?.imageMessage?.viewOnce || citado?.imageMessage?.viewOnce ||
                citado?.audioMessage?.viewOnce || contenido?.videoMessage?.viewOnce || citado?.videoMessage?.viewOnce ||
                citado?.stickerMessage?.viewOnce || citado?.documentMessage?.viewOnce || contenido?.documentMessage?.viewOnce) return;
            const agregar = comando === '/pack' && args[0]?.toLowerCase() === 'agregar';
            if (comando === '/pack') {
                if (args.length !== 1 || !agregar && args[0].toLowerCase() !== 'exportar') throw new ErrorDeVideo(ayudaPack);
                pack = packs.abrir(chat, autor, agregar);
            }
            await reaccionar(sock, key, '⌛️');
            temporal = await mkdtemp(join(tmpdir(), 'ztwom-'));
            const etapa = (tarea, cola = turno) => pedido.etapa(signal => cola(() => tarea(signal), signal));
            let datos;
            progreso('descarga');
            if (comando === 'fotoConAudio') {
                const foto = contenido?.imageMessage ?? (clave.id && citado?.imageMessage);
                const sonido = citado?.audioMessage ?? citado?.documentMessage;
                if (!foto) throw new ErrorDeVideo(ayudaFoto);
                const texto = citado?.conversation ?? citado?.extendedTextMessage?.text ?? '';
                const urls = texto.split(/\s+/).map(youtube).filter(Boolean);
                const url = origen ?? (clave.id && urls[0]);
                if (extra.ambiguo || urls.length > 1 || (origen && urls.length) || (url && sonido)) {
                    throw new ErrorDeVideo('Elegí una sola pista de audio para la foto.');
                }
                if (args[0]?.toLowerCase() === 'mp3' || (!url && (!sonido || !clave.id))) throw new ErrorDeVideo(ayudaFoto);
                const opciones = opcionesAudio(args);
                const ruta = join(temporal, 'pista');
                const imagen = join(temporal, 'foto');
                if (url) {
                    if (process.env.ZTWOM_WITHOUT_LINKS === '1') throw new ErrorDeVideo('Respondé a un audio del chat con la foto.');
                    const recorte = await etapa(signal => obtenerYoutube(url.href, ruta, opciones, signal));
                    if (recorte?.formato === 's16le') Object.assign(opciones, recorte);
                } else {
                    const formato = formatosAudio.get(sonido.mimetype?.split(';')[0].trim().toLowerCase());
                    if (!formato) throw new ErrorDeVideo('Respondé a un audio M4A, MP3, OGG, AAC o WAV.');
                    const message = citado.audioMessage ? { audioMessage: sonido } : { documentMessage: sonido };
                    await etapa(signal => bajarAdjunto({ key: clave, message }, ruta, signal));
                    opciones.formato = formato;
                }
                await etapa(signal => bajarAdjunto({ key: contenido.imageMessage ? key : clave,
                    message: { imageMessage: foto } }, imagen, signal));
                progreso('conversion');
                const audio = await etapa(signal => extraerClip(ruta, temporal, { ...opciones, sticker: true }, signal));
                datos = await etapa(() => unirImagen(imagen, audio), turnoImagen);
            } else if (comando === '/audio') {
                const opciones = opcionesAudio(args);
                const archivo = join(temporal, 'entrada.mp4');
                const video = m => m?.videoMessage ? { videoMessage: m.videoMessage }
                    : /^video\/mp4(?:;|$)/i.test(m?.documentMessage?.mimetype) ? { documentMessage: m.documentMessage } : undefined;
                const adjunto = video(contenido);
                const medio = adjunto ?? (clave.id && video(citado));
                const texto = citado?.conversation ?? citado?.extendedTextMessage?.text ?? '';
                const url = origen ?? (!medio && clave.id && texto.trim().split(/\s+/).map(p => youtube(p) ?? enlaceMultimedia(p)).find(Boolean));
                if (url && medio) throw new ErrorDeVideo('Elegí un solo origen, un enlace o un video.');
                if (url && process.env.ZTWOM_WITHOUT_LINKS === '1') throw new ErrorDeVideo('Enviá el video al chat.');
                if (medio) await etapa(signal => descargar({ key: adjunto ? key : clave, message: medio }, archivo, signal));
                else if (url && youtube(url.href)) {
                    const recorte = await etapa(signal => obtenerYoutube(url.href, archivo, opciones, signal));
                    if (recorte?.formato === 's16le') Object.assign(opciones, recorte);
                }
                else if (url) {
                    const resultado = await etapa(signal => descargarEnlace(url.href, archivo, { signal, sinSonido: false }, signal));
                    if (resultado?.foto?.mimetype === 'image/gif') throw new ErrorDeVideo('Ese GIF no tiene pista de audio.');
                    if (resultado?.foto) throw new ErrorDeVideo('La publicación solo contiene una foto.');
                } else throw new ErrorDeVideo(ayudaAudio);
                progreso('conversion');
                datos = await etapa(signal => extraerClip(archivo, temporal, opciones, signal));
            } else if (pack && !agregar) {
                datos = { document: await pack.zip(), fileName: 'ZtwoM-stickers.zip', mimetype: 'application/zip' };
            } else {
                const sticker = citado?.stickerMessage;
                if (!clave.id || !sticker || (!agregar && args.length)) {
                    throw new ErrorDeVideo(agregar ? ayudaPack : 'Respondé a un sticker animado con /gif.');
                }
                if (Number(sticker.fileLength) > MAX_STICKER) throw new ErrorDeVideo('El sticker supera 2 MB.');
                const ruta = join(temporal, 'entrada.webp');
                await etapa(signal => bajarSticker({ key: clave, message: { stickerMessage: sticker } }, ruta, signal));
                progreso('conversion');
                const salida = await etapa(async () => exportarSticker(await readFile(ruta), !agregar), turnoImagen);
                if (agregar) {
                    if (!activo()) return false;
                    const n = pack.agregar(salida);
                    datos = { text: 'Agregué el sticker ' + n + ' (' + salida.ext.toUpperCase() + '). Usá /pack exportar para recibir el ZIP.' };
                } else datos = { document: salida.bytes, fileName: 'ZtwoM.gif', mimetype: 'image/gif' };
            }
            await pedido.esperar();
            if (!activo()) return false;
            entregando();
            progreso('envio');
            if (comando === 'fotoConAudio') await enviarConSonido(sock, key.remoteJid, datos, msg);
            else await responder(datos);
            if (pack && !agregar) pack.borrar();
            await reaccionar(sock, key, '✅');
            progreso('listo');
            return true;
        } catch (error) {
            if (pedido.signal.aborted || !activo()) return false;
            progreso('error de conversion');
            await reaccionar(sock, key, '');
            const text = falloSubida(error) ? avisoSubida(error) : error instanceof ErrorDeVideo ? error.message
                : comando === 'fotoConAudio' ? 'No pude crear o enviar la foto con sonido. Revisá la imagen y el tramo.'
                : comando === '/audio' ? 'No pude extraer o enviar el audio. Probá con otro video.'
                    : 'No pude convertir o enviar el sticker. Probá con otro WebP.';
            await responder({ text });
            return false;
        } finally {
            pack?.soltar();
            if (temporal) await rm(temporal, { recursive: true, force: true, maxRetries: 3 });
        }
    }
    function inmediato(extra, chat, autor, estado) {
        if (extra.comando === 'soloAudio') return 'YouTube solo admite audio. Usá /audio mp3 para la pista completa o /stickersonido 04-20 con una foto y el enlace.';
        if (extra.comando === '/estado') {
            const { total, pausados } = estado();
            return 'Conectado. Pedidos en este chat: ' + total + '. En pausa: ' + pausados + '.' +
                (pausaSubida() ? ' Las subidas están en pausa.' : '');
        }
        if (extra.comando === '/pack' && extra.args.join(' ').toLowerCase() === 'cancelar') {
            try {
                packs.abrir(chat, autor, false).borrar();
                return 'Eliminé tu paquete de este chat.';
            } catch (e) { return e.message; }
        }
    }
    return { ejecutar, inmediato, limpiar: packs.limpiar };
}
