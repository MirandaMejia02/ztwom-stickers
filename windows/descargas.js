import { descargarPin, enlacePinterest } from '../pinterest.js';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { AVISO_VIDEO_PESADO, empaquetarMP4, ErrorDeVideo, ffmpeg, guardarVideo, MAX_DOCUMENTO_BYTES, MAX_VIDEO_BYTES } from './media.js';

import { enlaceFacebook, enlaceInstagram, enlaceTikTok, enlaceX } from '../descargas.js';
export { enlaceFacebook, enlaceInstagram, enlaceTikTok, enlaceX };

const extractor = process.env.ZTWOM_YTDLP ?? fileURLToPath(new URL('../.runtime/yt-dlp.exe', import.meta.url));
const rutaVideo = /^\/@[\w.-]*\/video\/\d+\/?$/;
const rutaFacebookCompartida = /^\/share\/[rv]\/[\w-]+\/?$/;
function enlaceHTTPS(texto) {
    if (!/^https:\/\/[^\s]+$/i.test(texto)) return null;
    const url = URL.parse(texto);
    if (!url || url.protocol !== 'https:' || url.port || url.username || url.password) return null;
    return url;
}

const falloInstagram = 'No pude obtener el video de Instagram. Volvé a intentar o probá con otro enlace público.';
const instagramSinVideo = /there is no video in this post|post is not a video/i;
const formatosFoto = new Map([['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp']]);
const falloFoto = 'No pude obtener la foto pública de esta publicación de Instagram.';

function enlaceCdnInstagram(texto) {
    const url = enlaceHTTPS(texto);
    const hostCdn = /^(?:scontent(?:[.-][a-z\d-]+)*\.(?:cdninstagram\.com|fbcdn\.net)|instagram\.[a-z\d-]+\.fna\.fbcdn\.net)$/;
    return url && hostCdn.test(url.hostname) ? url : null;
}

function fotoRecortada(url) {
    return /(?:^|_)c\d+(?:\.\d+){3}[a-z]?(?:_|$)/i.test(url.searchParams.get('stp') ?? '');
}

export function mensajeErrorInstagram(diagnostico) {
    if (instagramSinVideo.test(diagnostico)) {
        return 'Esta publicación de Instagram no contiene un video. Usá /sticker para hacer un sticker con la foto o /descargar para recibirla como imagen.';
    }
    if (/rate.limit/i.test(diagnostico)) {
        return 'Instagram limitó temporalmente el acceso o pide iniciar sesión. Probá más tarde o con otro video público.';
    }
    if (/can.t be seen by certain audiences|isn.t available to everyone|age.restricted|login required|log in to|private (?:post|account)/i.test(diagnostico)) {
        return 'Instagram restringe el acceso a esta publicación. Probá con un video que se pueda ver sin iniciar sesión.';
    }
    return falloInstagram;
}

export function urlFotoPublicaInstagram(html, publicacion) {
    const meta = new Map();
    for (const [etiqueta] of html.matchAll(/<meta\b[^>]*>/gi)) {
        const atributos = new Map(Array.from(etiqueta.matchAll(/([\w-]+)\s*=\s*(["'])(.*?)\2/gs),
            ([, nombre, , valor]) => [nombre.toLowerCase(), valor]));
        const propiedad = atributos.get('property');
        if (propiedad?.startsWith('og:') && !meta.has(propiedad)) meta.set(propiedad, atributos.get('content'));
    }
    if (meta.get('og:type') !== 'article' || enlaceInstagram(meta.get('og:url'))?.href !== publicacion.href) return null;
    if (Array.from(meta.keys()).some(propiedad => /^og:video(?::|$)/.test(propiedad))) return null;
    return enlaceCdnInstagram(meta.get('og:image')?.replace(/&(?:amp|#38|#x26);/gi, '&'));
}

export function urlFotoCompletaInstagram(datos, publicacion) {
    const post = datos?.data?.xig_polaris_media;
    const media = post?.if_not_gated_logged_out;
    if (post?.gating_ruling) return null;
    if (!media || media.media_type !== 1 || `/p/${media.code}/` !== publicacion.pathname) return null;
    const versiones = media.image_versions2?.candidates;
    const proporcion = Number(media.original_width) / Number(media.original_height);
    const urls = Array.isArray(versiones) ? versiones : [];
    for (const version of [...urls, { url: media.display_uri }]) {
        const url = enlaceCdnInstagram(version?.url);
        const proporcionVersion = Number(version?.width ?? version?.config_width) / Number(version?.height ?? version?.config_height);
        if (url && !fotoRecortada(url) && (!Number.isFinite(proporcion) || !Number.isFinite(proporcionVersion) ||
            Math.abs(proporcionVersion / proporcion - 1) < 0.03)) return url;
    }
    return null;
}

export function urlFotoCompletaEnHtmlInstagram(html, publicacion) {
    for (const [, atributos, contenido] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
        if (!/\btype\s*=\s*["']application\/json["']/i.test(atributos) || !contenido.includes('"xig_polaris_media"')) continue;
        let datos;
        try { datos = JSON.parse(contenido); } catch { continue; }

        const pendientes = [datos];
        while (pendientes.length) {
            const nodo = pendientes.pop();
            const url = urlFotoCompletaInstagram(nodo, publicacion);
            if (url) return url;
            for (const valor of Object.values(nodo)) {
                if (valor && typeof valor === 'object') pendientes.push(valor);
            }
        }
    }
    return null;
}

async function leerFotoCompletaInstagram(directorio, publicacion) {
    if (!directorio) return null;
    for (const archivo of await readdir(directorio, { withFileTypes: true })) {
        if (!archivo.isFile() || !archivo.name.endsWith('.dump')) continue;
        const ruta = join(directorio, archivo.name);
        if ((await stat(ruta)).size > 2 * 1024 * 1024) continue;
        const texto = await readFile(ruta, 'utf8');
        let url;
        if (texto.trimStart().startsWith('{')) {
            let datos;
            try { datos = JSON.parse(texto); } catch { continue; }
            url = urlFotoCompletaInstagram(datos, publicacion);
        } else {
            url = urlFotoCompletaEnHtmlInstagram(texto, publicacion);
        }
        if (url) return url;
    }
    return null;
}

async function descargarFotoInstagram(publicacion, carpeta, signal, datosPublicos) {
    const plazo = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
    try {
        const pagina = await fetch(publicacion, { signal: plazo, redirect: 'error' });
        if (!pagina.ok || !pagina.body || !pagina.headers.get('content-type')?.startsWith('text/html')) {
            await pagina.body?.cancel();
            throw new ErrorDeVideo(falloFoto);
        }
        let html = '';
        for await (const fragmento of pagina.body.pipeThrough(new TextDecoderStream())) {
            html += fragmento;
            const fin = html.indexOf('</head>');
            if (fin !== -1) {
                html = html.slice(0, fin);
                break;
            }
            if (html.length > 256 * 1024) throw new ErrorDeVideo(falloFoto);
        }
        const vistaPrevia = urlFotoPublicaInstagram(html, publicacion);
        if (!vistaPrevia) throw new ErrorDeVideo(falloFoto);
        const url = await leerFotoCompletaInstagram(datosPublicos, publicacion) ?? vistaPrevia;
        if (fotoRecortada(url)) {
            throw new ErrorDeVideo('Instagram solo entregó una vista previa recortada de la publicación.');
        }

        const foto = await fetch(url, { signal: plazo, redirect: 'error' });
        const mimetype = foto.headers.get('content-type')?.split(';', 1)[0];
        const extension = formatosFoto.get(mimetype);
        if (!foto.ok || !foto.body || !extension) {
            await foto.body?.cancel();
            throw new ErrorDeVideo(falloFoto);
        }
        const fileName = `Instagram.${extension}`;
        const ruta = join(carpeta, fileName);
        await guardarVideo(Readable.fromWeb(foto.body), ruta, plazo, {
            maxBytes: MAX_VIDEO_BYTES, aviso: 'La foto de Instagram supera los 25 MB.',
        });
        if ((await stat(ruta)).size === 0) throw new ErrorDeVideo(falloFoto);
        return { foto: { url: ruta, mimetype, fileName } };
    } catch (error) {
        if (error instanceof ErrorDeVideo || error.code === 'ENOSPC') throw error;
        throw new ErrorDeVideo(falloFoto, { cause: error });
    }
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

async function resolverFacebook(url, signal) {
    for (let saltos = 0; url && saltos < 5; saltos++) {
        if (url.hostname !== 'fb.watch' && !rutaFacebookCompartida.test(url.pathname)) return url;
        const respuesta = await fetch(url, { redirect: 'manual', signal });
        await respuesta.body?.cancel();
        const destino = respuesta.headers.get('location');
        url = respuesta.status >= 300 && respuesta.status < 400 && destino
            ? enlaceFacebook(URL.parse(destino, url)?.href)
            : null;
    }
    throw new ErrorDeVideo('No pude abrir el enlace compartido de Facebook. Probá con el enlace completo a un video público.');
}

export async function descargarEnlaceVideo(enlace, archivo, {
    sinSonido = false, paraEnviar = false, original = false, permitirFoto = false, signal: pedido,
} = {}) {
    if (!existsSync(extractor)) {
        throw new ErrorDeVideo('Falta preparar el descargador. Pedile al administrador que ejecute .\\preparar-runtime.ps1.');
    }

    const urlX = enlaceX(enlace);
    const urlInstagram = enlaceInstagram(enlace);
    const urlFacebook = enlaceFacebook(enlace);
    const urlPinterest = enlacePinterest(enlace);
    const urlDirecta = urlX ?? urlInstagram ?? urlFacebook ?? urlPinterest;
    const urlTikTok = urlDirecta ? null : enlaceTikTok(enlace);
    if (!urlDirecta && !urlTikTok) {
        throw new ErrorDeVideo('Pegá un enlace público a un video de TikTok, X, Instagram, Facebook o Pinterest.');
    }

    const cancelar = new AbortController();
    const vigente = pedido ? AbortSignal.any([cancelar.signal, pedido]) : cancelar.signal;
    const signal = AbortSignal.any([vigente, AbortSignal.timeout(original ? 30 * 60_000 : 45_000)]);
    const maxBytes = original ? MAX_DOCUMENTO_BYTES : MAX_VIDEO_BYTES;
    const filtroMarca = urlTikTok ? '[format_note!*=?watermarked][format_id!^=download]' : '';
    const filtros = `[ext=mp4][protocol=https]${filtroMarca}[filesize<=?${maxBytes}]`;
    const seEnviaComoArchivo = paraEnviar || original || Boolean(urlDirecta);
    const formatoConAudio = `b${filtros}/bv${filtros}`;
    const audio = `ba[ext=m4a][protocol=https][filesize<=?${maxBytes}]`;
    const formato = urlPinterest ? 'bv[ext=mp4]+ba/b[ext=mp4]/bv[ext=mp4]' : urlInstagram
        ? `bv*${filtros}+${audio}/${formatoConAudio}`
        : urlFacebook ? `bv${filtros}+${audio}/${formatoConAudio}`
            : (seEnviaComoArchivo ? formatoConAudio : `${sinSonido ? 'bv*' : 'b'}${filtros}`);
    const orden = original ? ['-S', 'res,fps,quality,br'] : (paraEnviar ? ['-S', 'vcodec:h264,acodec:aac'] : []);
    // Un MP4 fragmentado se puede escribir en stdout y limitar por bytes antes de empaquetarlo para WhatsApp.
    const usaFFmpeg = Boolean(urlInstagram || urlFacebook || urlPinterest);
    const compatibleWhatsApp = Boolean((urlFacebook || urlPinterest) && paraEnviar && !original);
    const opcionesFFmpeg = usaFFmpeg ? [
        '--ffmpeg-location', ffmpeg, '--merge-output-format', 'mp4', '--downloader', 'ffmpeg',
        '--downloader-args', 'ffmpeg_i:-rw_timeout 12000000',
        '--downloader-args', 'ffmpeg_o:-f mp4 -movflags +frag_keyframe+empty_moov+default_base_moof',
    ] : [];
    const nombreExtractor = urlPinterest ? '^Pinterest$' : urlFacebook ? '^facebook$' : urlInstagram ? 'Instagram' : urlX ? 'Twitter' : 'TikTok';
    const descarga = usaFFmpeg ? `${archivo}.fragmentado.mp4` : archivo;
    const audioRequerido = sinSonido || seEnviaComoArchivo ? '' : ' con audio';
    const consejo = paraEnviar && !original
        ? 'Para un video pesado, probá /descargar original.'
        : 'Probá con otro enlace público.';
    const fuente = urlFacebook ? 'de Facebook' : urlX ? 'de X' : 'sin marca de TikTok';
    const falloDescarga = urlPinterest ? 'No pude obtener ese pin. Verificá que sea público y tenga una imagen, GIF o video disponible.'
        : urlInstagram ? falloInstagram
        : `No pude obtener un MP4 ${fuente}${audioRequerido} de hasta ${original ? '2 GB' : '25 MB'}. ${consejo}`;
    const aviso = original ? 'El video supera los 2 GB que WhatsApp admite como documento.'
        : (paraEnviar ? 'El video supera los 25 MB. Probá /descargar original.' : AVISO_VIDEO_PESADO);
    const admiteFoto = urlInstagram && (paraEnviar || original || sinSonido || permitirFoto);
    let datosPublicos;
    let cerrado;
    let guardado;
    try {
        let pin;
        if (urlPinterest) {
            const resultado = await descargarPin(urlPinterest, archivo, signal, maxBytes, aviso);
            if (!resultado.pin) return resultado;
            pin = resultado.pin;
        }
        const url = pin ?? (urlFacebook ? await resolverFacebook(urlFacebook, signal)
            : urlDirecta ?? await resolverTikTok(urlTikTok, signal));
        if (admiteFoto && url.pathname.startsWith('/p/')) {
            datosPublicos = await mkdtemp(join(dirname(resolve(archivo)), 'ig-metadatos-'));
        }
        signal.throwIfAborted();
        const proceso = spawn(extractor, [
            '--ignore-config', '--no-plugin-dirs', '--no-cache-dir', '--no-playlist',
            '--use-extractors', nombreExtractor, '--quiet', '--no-warnings',
            ...(urlDirecta ? ['--playlist-items', '1'] : []),
            ...(datosPublicos ? ['--write-pages'] : []),
            '--socket-timeout', '12', '--retries', '0', '--max-filesize', String(maxBytes),
            ...orden, ...opcionesFFmpeg,
            '-f', !urlPinterest && urlDirecta && sinSonido && !paraEnviar && !original ? `bv*${filtros}` : formato,
            '-o', '-', '--', url.href,
        ], { cwd: datosPublicos, windowsHide: true, stdio: ['ignore', 'pipe', usaFFmpeg ? 'pipe' : 'ignore'] });
        // yt-dlp puede lanzar su propio FFmpeg. Detener únicamente el árbol de este pedido.
        const detener = () => {
            if (!proceso.pid || proceso.exitCode !== null || proceso.signalCode !== null) return;
            if (process.platform !== 'win32') return proceso.kill();
            execFile('taskkill.exe', ['/PID', String(proceso.pid), '/T', '/F'], { windowsHide: true, timeout: 5000 },
                error => { if (error) proceso.kill(); });
        };
        signal.addEventListener('abort', detener, { once: true });
        proceso.once('close', () => signal.removeEventListener('abort', detener));
        let diagnostico = '';
        proceso.stderr?.setEncoding('utf8').on('data', fragmento => {
            diagnostico = (diagnostico + fragmento).slice(-4096);
        });
        cerrado = once(proceso, 'close');
        guardado = guardarVideo(proceso.stdout, descarga, signal, { maxBytes, aviso });
        const [[codigo]] = await Promise.all([cerrado, guardado]);
        if (codigo !== 0 || (await stat(descarga)).size === 0) {
            if (admiteFoto && instagramSinVideo.test(diagnostico)) {
                return await descargarFotoInstagram(urlInstagram, dirname(archivo), signal, datosPublicos);
            }
            if (urlPinterest && /HTTP Error 429|too many requests/i.test(diagnostico)) {
                throw new ErrorDeVideo('Pinterest limitó las solicitudes. Esperá unos minutos antes de reintentar.');
            }
            if (urlPinterest && /HTTP Error 403|forbidden|login required|private pin/i.test(diagnostico)) {
                throw new ErrorDeVideo('Pinterest rechazó la descarga. Si el pin es público, esperá un rato o enviá el archivo al chat.');
            }
            if (urlFacebook && /requires authentication|login required|age.restricted|private video/i.test(diagnostico)) {
                throw new ErrorDeVideo('Facebook restringe ese video. Probá con uno que se pueda ver sin iniciar sesión.');
            }
            throw new ErrorDeVideo(urlInstagram ? mensajeErrorInstagram(diagnostico) : falloDescarga);
        }
        if (usaFFmpeg) {
            await empaquetarMP4(descarga, archivo, compatibleWhatsApp ? vigente : signal, { compatibleWhatsApp });
            if ((await stat(archivo)).size > maxBytes) throw new ErrorDeVideo(aviso);
        }
    } catch (error) {
        if (error instanceof ErrorDeVideo) throw error;
        if (error.code === 'ENOSPC') throw new ErrorDeVideo('Falta espacio temporal para descargar el video.', { cause: error });
        throw new ErrorDeVideo(falloDescarga, { cause: error });
    } finally {
        cancelar.abort();
        await Promise.allSettled([cerrado, guardado]);
        if (usaFFmpeg) await rm(descarga, { force: true });
        if (datosPublicos) await rm(datosPublicos, { recursive: true, force: true, maxRetries: 3 });
    }
}
