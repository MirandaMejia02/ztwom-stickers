import { downloadMediaMessage } from '@whiskeysockets/baileys';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ErrorDeVideo, guardarVideo } from './media.js';
import { limitarParalelismo } from './cola.js';
import { bajarYoutube, extraerClip, opcionesAudio, youtube } from './clips.js';
import { crearPacks, exportarSticker, MAX_STICKER } from './packs.js';
import { falloSubida } from './subidas.js';

const turno = limitarParalelismo(2);
const turnoImagen = limitarParalelismo(1);
const ayudaPack = 'Respondé a un sticker con /pack agregar. Usá /pack exportar para recibir el ZIP o /pack cancelar para eliminarlo.';
const ayudaAudio = 'Respondé a un video o pegá el enlace con /audio. Para recortar usá /audio 5-20 (hasta 45 segundos).';
export const ayudaExtras = [
    '/estado — conexión y pedidos de este chat.',
    '/audio [mp3] [5.003-20] — hasta 45 segundos de un video o enlace público. YouTube solo admite /audio.',
    '/gif — respondé a un sticker animado para recibir el archivo GIF.',
    '/pack agregar, /pack exportar, /pack cancelar — seleccioná stickers para un ZIP de PNG y GIF. Vence en 15 minutos.',
];

export function leerExtra(texto, enlace) {
    const palabras = texto.trim().split(/\s+/);
    const primero = palabras[0].toLowerCase();
    if (['/estado', '/gif', '/pack'].includes(primero)) return { comando: primero, args: palabras.slice(1) };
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

export function crearExtras({ sock, reaccionar, avisoSubida, pausaSubida, enlaceMultimedia,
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
            if (key.isViewOnce || contenido?.videoMessage?.viewOnce || citado?.videoMessage?.viewOnce ||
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
            if (comando === '/audio') {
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
                else if (url && youtube(url.href)) await etapa(signal => obtenerYoutube(url.href, archivo, opciones, signal));
                else if (url) {
                    const resultado = await etapa(signal => descargarEnlace(url.href, archivo, { signal, sinSonido: false }, signal));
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
            await responder(datos);
            if (pack && !agregar) pack.borrar();
            await reaccionar(sock, key, '✅');
            progreso('listo');
            return true;
        } catch (error) {
            if (pedido.signal.aborted || !activo()) return false;
            progreso('error de conversion');
            await reaccionar(sock, key, '');
            const text = falloSubida(error) ? avisoSubida(error) : error instanceof ErrorDeVideo ? error.message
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
        if (extra.comando === 'soloAudio') return 'YouTube solo admite /audio con un tramo de hasta 45 segundos.';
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
