import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { AVISO_VIDEO_PESADO, empaquetarMP4, ErrorDeVideo, ffmpeg, guardarVideo, MAX_DOCUMENTO_BYTES, MAX_VIDEO_BYTES } from './media.js';

const esWindows = process.platform === 'win32';
const extractor = esWindows ? fileURLToPath(new URL('./.runtime/yt-dlp.exe', import.meta.url)) : 'yt-dlp';
const hostsVideo = new Set(['tiktok.com', 'www.tiktok.com', 'm.tiktok.com']);
const hostsCortos = new Set(['vm.tiktok.com', 'vt.tiktok.com']);
const hostsX = new Set(['x.com', 'www.x.com', 'm.x.com', 'mobile.x.com',
    'twitter.com', 'www.twitter.com', 'm.twitter.com', 'mobile.twitter.com']);
const hostsInstagram = new Set(['instagram.com', 'www.instagram.com']);
const rutaVideo = /^\/@[\w.-]*\/video\/\d+\/?$/;
const rutaCorta = /^\/[\w-]+\/?$/;
const rutaCompartida = /^\/t\/[\w-]+\/?$/;
const rutaPublicacionX = /^\/(?:[A-Za-z0-9_]+\/status|i\/web\/status|statuses)\/\d{1,20}(?:\/video\/[1-9]\d*)?\/?$/;
const rutaPublicacionInstagram = /^\/(?:(?!share\/)[\w.]+\/)?(p|reels?|tv)\/([\w-]{5,})\/?$/;

function enlaceHTTPS(texto) {
    if (!/^https:\/\/[^\s]+$/i.test(texto)) return null;
    const url = URL.parse(texto);
    if (!url || url.protocol !== 'https:' || url.port || url.username || url.password) return null;
    return url;
}

export function enlaceTikTok(texto) {
    const url = enlaceHTTPS(texto);
    if (!url) return null;
    const esValido = hostsVideo.has(url.hostname)
        ? rutaVideo.test(url.pathname) || rutaCompartida.test(url.pathname)
        : hostsCortos.has(url.hostname) && rutaCorta.test(url.pathname);
    return esValido ? new URL(url.pathname, url.origin) : null;
}

export function enlaceX(texto) {
    const url = enlaceHTTPS(texto);
    if (!url || !hostsX.has(url.hostname) || !rutaPublicacionX.test(url.pathname)) return null;
    return new URL(url.pathname.replace(/\/$/, ''), 'https://x.com');
}

export function enlaceInstagram(texto) {
    const url = enlaceHTTPS(texto);
    if (!url || !hostsInstagram.has(url.hostname)) return null;
    const publicacion = rutaPublicacionInstagram.exec(url.pathname);
    if (!publicacion) return null;
    const [, tipo, id] = publicacion;
    return new URL(`/${tipo === 'reels' ? 'reel' : tipo}/${id}/`, 'https://www.instagram.com');
}

async function resolverTikTok(url, signal) {
    for (let saltos = 0; url && saltos < 5; saltos++) {
        if (rutaVideo.test(url.pathname)) return new URL(url.pathname, 'https://www.tiktok.com');
        const respuesta = await fetch(url, { redirect: 'manual', signal });
        await respuesta.body?.cancel();
        const destino = respuesta.headers.get('location');
        url = respuesta.status >= 300 && respuesta.status < 400 && destino
            ? enlaceTikTok(URL.parse(destino, url)?.href)
            : null;
    }
    throw new ErrorDeVideo('No pude abrir ese enlace corto de TikTok. Probá con el enlace completo al video.');
}

export async function descargarEnlaceVideo(enlace, archivo, { sinSonido = false, paraEnviar = false, original = false } = {}) {
    if (esWindows && !existsSync(extractor)) {
        throw new ErrorDeVideo('Falta preparar el descargador. Pedile al administrador que ejecute .\\preparar-runtime.ps1.');
    }

    const urlX = enlaceX(enlace);
    const urlInstagram = enlaceInstagram(enlace);
    const urlDirecta = urlX ?? urlInstagram;
    const urlTikTok = urlDirecta ? null : enlaceTikTok(enlace);
    if (!urlDirecta && !urlTikTok) {
        throw new ErrorDeVideo('Pegá un enlace público a un video de TikTok, X o Instagram.');
    }

    const cancelar = new AbortController();
    const signal = AbortSignal.any([cancelar.signal, AbortSignal.timeout(original ? 30 * 60_000 : 45_000)]);
    const maxBytes = original ? MAX_DOCUMENTO_BYTES : MAX_VIDEO_BYTES;
    const filtroMarca = urlTikTok ? '[format_note!*=?watermarked][format_id!^=download]' : '';
    const filtros = `[ext=mp4][protocol=https]${filtroMarca}[filesize<=?${maxBytes}]`;
    const seEnviaComoArchivo = paraEnviar || original || Boolean(urlDirecta);
    const formatoConAudio = `b${filtros}/bv${filtros}`;
    const formato = urlInstagram
        ? `bv*${filtros}+ba[ext=m4a][protocol=https][filesize<=?${maxBytes}]/${formatoConAudio}`
        : (seEnviaComoArchivo ? formatoConAudio : `${sinSonido ? 'bv*' : 'b'}${filtros}`);
    const orden = original ? ['-S', 'res,fps,quality,br'] : (paraEnviar ? ['-S', 'vcodec:h264,acodec:aac'] : []);
    // Un MP4 fragmentado se puede escribir en stdout y limitar por bytes antes de empaquetarlo para WhatsApp.
    const opcionesInstagram = urlInstagram ? [
        ...(esWindows ? ['--ffmpeg-location', ffmpeg] : []),
        '--merge-output-format', 'mp4', '--downloader', 'ffmpeg',
        '--downloader-args', 'ffmpeg_i:-rw_timeout 12000000',
        '--downloader-args', 'ffmpeg_o:-f mp4 -movflags +frag_keyframe+empty_moov+default_base_moof',
    ] : [];
    const nombreExtractor = urlInstagram ? 'Instagram' : (urlX ? 'Twitter' : 'TikTok');
    const descarga = urlInstagram ? `${archivo}.fragmentado.mp4` : archivo;
    const audioRequerido = sinSonido || seEnviaComoArchivo ? '' : ' con audio';
    const consejo = paraEnviar && !original
        ? 'Para un video pesado, probá /descargar original.'
        : 'Probá con otro enlace público.';
    const fuente = urlInstagram ? 'de Instagram' : (urlX ? 'de X' : 'sin marca de TikTok');
    const falloDescarga = `No pude obtener un MP4 ${fuente}${audioRequerido} de hasta ${original ? '2 GB' : '25 MB'}. ${consejo}`;
    const aviso = original ? 'El video supera los 2 GB que WhatsApp admite como documento.'
        : (paraEnviar ? 'El video supera los 25 MB. Probá /descargar original.' : AVISO_VIDEO_PESADO);
    let cerrado;
    let guardado;
    try {
        const url = urlDirecta ?? await resolverTikTok(urlTikTok, signal);
        const proceso = spawn(extractor, [
            '--ignore-config', '--no-plugin-dirs', '--no-cache-dir', '--no-playlist',
            '--use-extractors', nombreExtractor, '--quiet', '--no-warnings',
            ...(urlDirecta ? ['--playlist-items', '1'] : []),
            '--socket-timeout', '12', '--retries', '0', '--max-filesize', String(maxBytes),
            ...orden, ...opcionesInstagram,
            '-f', formato,
            '-o', '-', '--', url.href,
        ], { signal, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
        cerrado = once(proceso, 'close');
        guardado = guardarVideo(proceso.stdout, descarga, signal, { maxBytes, aviso });
        const [[codigo]] = await Promise.all([cerrado, guardado]);
        if (codigo !== 0 || (await stat(descarga)).size === 0) throw new ErrorDeVideo(falloDescarga);
        if (urlInstagram) {
            await empaquetarMP4(descarga, archivo, signal);
            if ((await stat(archivo)).size > maxBytes) throw new ErrorDeVideo(aviso);
        }
    } catch (error) {
        if (error instanceof ErrorDeVideo) throw error;
        if (error.code === 'ENOSPC') throw new ErrorDeVideo('Falta espacio temporal para descargar el video.', { cause: error });
        throw new ErrorDeVideo(falloDescarga, { cause: error });
    } finally {
        cancelar.abort();
        await Promise.allSettled([cerrado, guardado]);
        if (urlInstagram) await rm(descarga, { force: true });
    }
}
