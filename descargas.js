import { descargarPin, enlacePinterest } from './pinterest.js';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { AVISO_VIDEO_PESADO, empaquetarMP4, ErrorDeVideo, ffmpeg, guardarVideo, MAX_DOCUMENTO_BYTES, MAX_VIDEO_BYTES } from './media.js';

const esWindows = process.platform === 'win32';
const esAndroid = process.env.ZTWOM_ANDROID_MEDIA === '1';
const python = process.env.ZTWOM_PYTHON;
const archivoYtDlp = process.env.ZTWOM_YTDLP;
const extractor = python ?? (esWindows ? fileURLToPath(new URL('./.runtime/yt-dlp.exe', import.meta.url)) : 'yt-dlp');
export const MAX_ORIGINAL_ANDROID_BYTES = 100 * 1024 * 1024;
const hostsVideo = new Set(['tiktok.com', 'www.tiktok.com', 'm.tiktok.com']);
const hostsCortos = new Set(['vm.tiktok.com', 'vt.tiktok.com']);
const hostsX = new Set(['x.com', 'www.x.com', 'm.x.com', 'mobile.x.com',
    'twitter.com', 'www.twitter.com', 'm.twitter.com', 'mobile.twitter.com']);
const hostsInstagram = new Set(['instagram.com', 'www.instagram.com']);
const hostsFacebook = new Set(['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com']);
const rutaVideo = /^\/@[\w.-]*\/video\/\d+\/?$/;
const rutaCorta = /^\/[\w-]+\/?$/;
const rutaCompartida = /^\/t\/[\w-]+\/?$/;
const rutaPublicacionX = /^\/(?:[A-Za-z0-9_]+\/status|i\/web\/status|statuses)\/\d{1,20}(?:\/video\/[1-9]\d*)?\/?$/;
const rutaPublicacionInstagram = /^\/(?:(?!share\/)[\w.]+\/)?(p|reels?|tv)\/([\w-]{5,})\/?$/;
const rutaFacebookCompartida = /^\/share\/[rv]\/[\w-]+\/?$/;
const rutaFacebookConId = /^\/(?:reels?|(?:[\w.-]+\/)?videos(?:\/[\w%-]+)?)\/(\d{1,20})\/?$/;
const rutaFacebookConConsulta = /^\/(?:watch\/?|(?:video\/)?video\.php)$/;
const rutaFacebookPost = /^\/[\w.-]+\/posts\/(?:\d{1,20}|pfbid[A-Za-z0-9]+)\/?$/;
const instagramSinVideo = /there is no video in this post|post is not a video/i;
const formatosFoto = new Map([['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp']]);
const falloFoto = 'No pude obtener la foto pública de esta publicación de Instagram.';
const mensajeFotoSinAudio = 'Instagram solo entregó la foto para este enlace. Usá /sticker para convertirla o /descargar para recibirla.';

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

export function enlaceFacebook(texto) {
    const url = enlaceHTTPS(texto);
    if (!url) return null;
    if (url.hostname === 'fb.watch') return rutaCorta.test(url.pathname) ? new URL(url.pathname, url.origin) : null;
    if (!hostsFacebook.has(url.hostname)) return null;
    const base = 'https://www.facebook.com';
    if (rutaFacebookCompartida.test(url.pathname) || rutaFacebookPost.test(url.pathname)) {
        return new URL(url.pathname, base);
    }
    const id = rutaFacebookConId.exec(url.pathname)?.[1] ??
        (rutaFacebookConConsulta.test(url.pathname) ? url.searchParams.get('v') : null);
    if (!id || !/^\d{1,20}$/.test(id)) return null;
    return new URL(`/watch/?v=${id}`, base);
}

function enlaceCdnInstagram(texto) {
    const url = enlaceHTTPS(texto);
    const hostCdn = /^(?:scontent(?:[.-][a-z\d-]+)*\.(?:cdninstagram\.com|fbcdn\.net)|instagram\.[a-z\d-]+\.fna\.fbcdn\.net)$/;
    return url && hostCdn.test(url.hostname) ? url : null;
}

function fotoRecortada(url) {
    return /(?:^|_)c\d+(?:\.\d+){3}[a-z]?(?:_|$)/i.test(url.searchParams.get('stp') ?? '');
}

function vistaPreviaInstagram(html, publicacion) {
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

function fotoCompletaEnDatosInstagram(datos, publicacion) {
    if (!datos || typeof datos !== 'object') return null;
    const pendientes = [datos];
    while (pendientes.length) {
        const nodo = pendientes.pop();
        const post = nodo.xig_polaris_media;
        const foto = post?.if_not_gated_logged_out;
        if (foto?.media_type === 1 && `/p/${foto.code}/` === publicacion.pathname && !post.gating_ruling) {
            const candidatas = foto.image_versions2?.candidates;
            const proporcion = Number(foto.original_width) / Number(foto.original_height);
            const versiones = Array.isArray(candidatas) ? candidatas : [];
            for (const version of [...versiones, { url: foto.display_uri }]) {
                const url = enlaceCdnInstagram(version?.url);
                const aspecto = Number(version?.width ?? version?.config_width) /
                    Number(version?.height ?? version?.config_height);
                if (url && !fotoRecortada(url) && (!Number.isFinite(proporcion) || !Number.isFinite(aspecto) ||
                    Math.abs(aspecto / proporcion - 1) < 0.03)) return url;
            }
        }
        for (const valor of Object.values(nodo)) {
            if (valor && typeof valor === 'object') pendientes.push(valor);
        }
    }
    return null;
}

function fotoCompletaEnHtmlInstagram(html, publicacion) {
    for (const [, atributos, contenido] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
        if (!/\btype\s*=\s*["']application\/json["']/i.test(atributos) || !contenido.includes('"xig_polaris_media"')) continue;
        let datos;
        try { datos = JSON.parse(contenido); } catch { continue; }
        const url = fotoCompletaEnDatosInstagram(datos, publicacion);
        if (url) return url;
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
            url = fotoCompletaEnDatosInstagram(datos, publicacion);
        } else {
            url = fotoCompletaEnHtmlInstagram(texto, publicacion);
        }
        if (url) return url;
    }
    return null;
}

export async function descargarFotoInstagram(publicacion, carpeta, signal, pedir = fetch, datosPublicos) {
    const plazo = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
    const pagina = await pedir(publicacion, { signal: plazo, redirect: 'error' });
    if (!pagina.ok || !pagina.body || !pagina.headers.get('content-type')?.startsWith('text/html')) {
        await pagina.body?.cancel();
        throw new ErrorDeVideo(falloFoto);
    }
    let html = '';
    const maxHtml = 2 * 1024 * 1024;
    for await (const fragmento of pagina.body.pipeThrough(new TextDecoderStream())) {
        html += fragmento.slice(0, maxHtml - html.length);
        if (html.length === maxHtml) break;
    }
    const vistaPrevia = vistaPreviaInstagram(html, publicacion);
    if (!vistaPrevia) throw new ErrorDeVideo(falloFoto);
    const url = fotoCompletaEnHtmlInstagram(html, publicacion) ??
        await leerFotoCompletaInstagram(datosPublicos, publicacion) ?? vistaPrevia;
    if (fotoRecortada(url)) {
        throw new ErrorDeVideo('Instagram solo entregó una vista previa recortada de la publicación.');
    }

    const foto = await pedir(url, { signal: plazo, redirect: 'error' });
    const mimetype = foto.headers.get('content-type')?.split(';', 1)[0];
    const extension = formatosFoto.get(mimetype);
    if (!foto.ok || !foto.body || !extension) {
        await foto.body?.cancel();
        throw new ErrorDeVideo(falloFoto);
    }
    const fileName = `Instagram.${extension}`;
    const ruta = join(carpeta, fileName);
    const aviso = 'La foto de Instagram supera los 25 MB.';
    if (Number(foto.headers.get('content-length')) > MAX_VIDEO_BYTES) {
        await foto.body.cancel();
        throw new ErrorDeVideo(aviso);
    }
    await guardarVideo(Readable.fromWeb(foto.body), ruta, plazo, { maxBytes: MAX_VIDEO_BYTES, aviso });
    if ((await stat(ruta)).size === 0) throw new ErrorDeVideo(falloFoto);
    return { foto: { url: ruta, mimetype, fileName } };
}

export function motivoDescargaAndroid(diagnostico, { formatos, maxBytes, aviso, requiereAudio = false } = {}) {
    if (/does not pass filter.+filesize|larger than max.filesize|(?:exceeds?|exceeded) (?:the )?(?:maximum file size|max.filesize)/i.test(diagnostico)) {
        return aviso;
    }
    if (/rate.limit|HTTP Error 429/i.test(diagnostico)) {
        return 'La plataforma limitó temporalmente las descargas. Probá más tarde.';
    }
    if (/can.t be seen by certain audiences|isn.t available to everyone|age.restricted|login required|log in to|private (?:post|account)|restricted to/i.test(diagnostico)) {
        return 'La plataforma restringe el acceso a la publicación. Probá con un enlace que abra sin iniciar sesión.';
    }
    if (/EAI_AGAIN|ENOTFOUND|ECONN(?:RESET|REFUSED)|ETIMEDOUT|SSL:|certificate verify failed|name resolution|no address associated|connection (?:reset|refused|timed out|aborted)|(?:read|socket|operation) timed out|network is unreachable/i.test(diagnostico)) {
        return 'Falló la conexión al descargar desde el enlace. Volvé a intentarlo.';
    }
    if (!/requested format is not available|no suitable formats|no video formats/i.test(diagnostico) || !Array.isArray(formatos)) {
        return undefined;
    }
    const mp4 = formatos.filter(formato => formato?.ext === 'mp4' && formato.protocol === 'https' &&
        formato.vcodec !== 'none' && (!requiereAudio || formato.acodec !== 'none'));
    const sinMarca = mp4.filter(({ format_id, format_note }) =>
        !/^download/i.test(format_id ?? '') && !/watermarked/i.test(format_note ?? ''));
    if (mp4.length && !sinMarca.length) return 'TikTok no ofreció un MP4 compatible sin marca de agua para este enlace.';
    if (sinMarca.length && sinMarca.every(({ filesize }) => Number.isFinite(filesize) && filesize > maxBytes)) return aviso;
    return undefined;
}

async function leerFormatosTikTok(ruta) {
    try {
        if ((await stat(ruta)).size <= 1024 * 1024) return JSON.parse(await readFile(ruta, 'utf8'));
    } catch {
        // La falta de metadatos deja el aviso genérico.
    }
    return undefined;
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

export async function descargarEnlaceVideo(enlace, archivo, { sinSonido = false, paraEnviar = false, original = false } = {}, pedido) {
    const urlX = enlaceX(enlace);
    const urlInstagram = enlaceInstagram(enlace);
    const urlFacebook = enlaceFacebook(enlace);
    const urlPinterest = esAndroid ? enlacePinterest(enlace) : null;
    const urlDirecta = urlX ?? urlInstagram ?? urlFacebook ?? urlPinterest;
    const urlTikTok = urlDirecta ? null : enlaceTikTok(enlace);
    if (!urlDirecta && !urlTikTok) {
        throw new ErrorDeVideo(esAndroid ? 'Pegá un enlace público de TikTok, X, Instagram, Facebook o Pinterest.'
            : 'Pegá un enlace público a un video de TikTok, X, Instagram o Facebook.');
    }

    const cancelar = new AbortController();
    const tiempo = original ? (esAndroid ? 5 : 30) * 60_000 : 45_000;
    const signal = AbortSignal.any([cancelar.signal, AbortSignal.timeout(tiempo), ...(pedido ? [pedido] : [])]);
    const maxOriginal = esAndroid ? MAX_ORIGINAL_ANDROID_BYTES : MAX_DOCUMENTO_BYTES;
    const maxBytes = original ? maxOriginal : MAX_VIDEO_BYTES;
    const filtroMarca = urlTikTok ? '[format_note!*=?watermarked][format_id!^=download]' : '';
    const filtros = `[ext=mp4][protocol=https]${filtroMarca}[filesize<=?${maxBytes}]`;
    const seEnviaComoArchivo = paraEnviar || original || Boolean(urlDirecta);
    const formatoConAudio = `b${filtros}/bv${filtros}`;
    const audio = `ba[ext=m4a][protocol=https][filesize<=?${maxBytes}]`;
    const formato = urlPinterest ? 'bv[ext=mp4]+ba/b[ext=mp4]/bv[ext=mp4]' : urlInstagram || urlFacebook
        ? `${urlInstagram ? 'bv*' : 'bv'}${filtros}+${audio}/${formatoConAudio}`
        : (seEnviaComoArchivo ? formatoConAudio : `${sinSonido ? 'bv*' : 'b'}${filtros}`);
    const orden = original ? ['-S', 'res,fps,quality,br'] : (paraEnviar ? ['-S', 'vcodec:h264,acodec:aac'] : []);
    // Un MP4 fragmentado se puede escribir en stdout y limitar por bytes antes de empaquetarlo para WhatsApp.
    const usaFFmpeg = Boolean(urlInstagram || urlFacebook || urlPinterest);
    const compatibleWhatsApp = Boolean((urlFacebook || urlPinterest) && paraEnviar && !original);
    const opcionesFFmpeg = usaFFmpeg ? [
        ...(esWindows || esAndroid ? ['--ffmpeg-location', ffmpeg] : []),
        '--merge-output-format', 'mp4', '--downloader', 'ffmpeg',
        '--downloader-args', 'ffmpeg_i:-rw_timeout 12000000',
        '--downloader-args', 'ffmpeg_o:-f mp4 -movflags +frag_keyframe+empty_moov+default_base_moof',
    ] : [];
    const nombreExtractor = urlPinterest ? '^Pinterest$' : urlFacebook ? '^facebook$' : urlInstagram ? 'Instagram' : urlX ? 'Twitter' : 'TikTok';
    const descarga = usaFFmpeg ? `${archivo}.fragmentado.mp4` : archivo;
    const audioRequerido = sinSonido || seEnviaComoArchivo ? '' : ' con audio';
    const consejo = paraEnviar && !original
        ? 'Para un video pesado, probá /descargar original.'
        : 'Probá con otro enlace público.';
    const fuente = urlPinterest ? 'de Pinterest' : urlFacebook ? 'de Facebook' : urlInstagram ? 'de Instagram' : urlX ? 'de X' : 'sin marca de TikTok';
    const limiteOriginal = esAndroid ? '100 MB' : '2 GB';
    const falloDescarga = `No pude obtener un MP4 ${fuente}${audioRequerido} de hasta ${original ? limiteOriginal : '25 MB'}. ${consejo}`;
    const aviso = original
        ? (esAndroid ? 'El video supera el límite de 100 MB para /descargar original.'
            : 'El video supera los 2 GB que WhatsApp admite como documento.')
        : (paraEnviar ? 'El video supera los 25 MB. Probá /descargar original.' : AVISO_VIDEO_PESADO);
    const rutaFormatos = esAndroid && urlTikTok ? resolve(archivo + '.formatos.json') : undefined;
    const admiteFoto = esAndroid && urlInstagram?.pathname.startsWith('/p/') && (paraEnviar || original || sinSonido);
    let datosPublicos;
    let buscandoFoto = false;
    const grupoPropio = esAndroid && !esWindows;
    let proceso;
    let procesoCerrado = false;
    const detenerGrupo = () => {
        if (!proceso?.pid || procesoCerrado) return;
        try {
            process.kill(-proceso.pid, 'SIGKILL');
        } catch (error) {
            if (error.code !== 'ESRCH') proceso.kill();
        }
    };
    const terminarConElBot = () => {
        detenerGrupo();
        process.kill(process.pid, 'SIGTERM');
    };
    let cerrado;
    let guardado;
    try {
        let pin;
        if (urlPinterest) {
            const resultado = await descargarPin(urlPinterest, archivo, signal, maxBytes, aviso);
            if (!resultado.pin) return resultado;
            pin = resultado.pin;
        }
        if (esAndroid && (!python || !archivoYtDlp || !existsSync(python) || !existsSync(archivoYtDlp))) {
            throw new ErrorDeVideo('Falta el descargador en el APK de Android.');
        }
        if (esWindows && !existsSync(extractor)) {
            throw new ErrorDeVideo('Falta preparar el descargador. Pedile al administrador que ejecute .\\preparar-runtime.ps1.');
        }
        const url = pin ?? (urlFacebook ? await resolverFacebook(urlFacebook, signal)
            : urlDirecta ?? await resolverTikTok(urlTikTok, signal));
        if (admiteFoto) datosPublicos = await mkdtemp(join(dirname(resolve(archivo)), 'ig-metadatos-'));
        signal.throwIfAborted();
        proceso = spawn(extractor, [
            ...(python ? ['-B', '-s', archivoYtDlp] : []),
            '--ignore-config', '--no-plugin-dirs', '--no-cache-dir', '--no-playlist',
            '--use-extractors', nombreExtractor, '--quiet', '--no-warnings',
            ...(urlDirecta ? ['--playlist-items', '1'] : []),
            ...(datosPublicos ? ['--write-pages'] : []),
            ...(rutaFormatos ? [
                '--print-to-file', 'pre_process:%(formats.:.{ext,protocol,format_id,format_note,filesize,acodec,vcodec})j',
                rutaFormatos,
            ] : []),
            '--socket-timeout', '12', '--retries', esAndroid ? '1' : '0', '--max-filesize', String(maxBytes),
            ...orden, ...opcionesFFmpeg,
            '-f', formato,
            '-o', '-', '--', url.href,
        ], {
            ...(grupoPropio ? { detached: true } : { signal }),
            cwd: datosPublicos,
            windowsHide: true, stdio: ['ignore', 'pipe', esAndroid || urlFacebook ? 'pipe' : 'ignore'],
        });
        let diagnostico = '';
        proceso.stderr?.setEncoding('utf8').on('data', fragmento => {
            diagnostico = (diagnostico + fragmento).slice(-8192);
        });
        cerrado = once(proceso, 'close');
        proceso.once('close', () => { procesoCerrado = true; });
        if (grupoPropio) {
            signal.addEventListener('abort', detenerGrupo, { once: true });
            process.once('SIGTERM', terminarConElBot);
        }
        guardado = guardarVideo(proceso.stdout, descarga, signal, { maxBytes, aviso });
        const [[codigo]] = await Promise.all([cerrado, guardado]);
        if (codigo !== 0 || (await stat(descarga)).size === 0) {
            if (esAndroid && urlInstagram?.pathname.startsWith('/p/') && instagramSinVideo.test(diagnostico)) {
                if (!paraEnviar && !original && !sinSonido) throw new ErrorDeVideo(mensajeFotoSinAudio);
                buscandoFoto = true;
                return await descargarFotoInstagram(urlInstagram, dirname(archivo), signal, fetch, datosPublicos);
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
            const formatos = rutaFormatos ? await leerFormatosTikTok(rutaFormatos) : undefined;
            const motivo = esAndroid && motivoDescargaAndroid(diagnostico, {
                formatos, maxBytes, aviso, requiereAudio: !seEnviaComoArchivo && !sinSonido,
            });
            throw new ErrorDeVideo(motivo || falloDescarga);
        }
        if (usaFFmpeg) {
            const signalEmpaquetado = compatibleWhatsApp && !esAndroid ? cancelar.signal : signal;
            await empaquetarMP4(descarga, archivo, signalEmpaquetado, { compatibleWhatsApp });
            if ((await stat(archivo)).size > maxBytes) throw new ErrorDeVideo(aviso);
        }
    } catch (error) {
        if (error instanceof ErrorDeVideo) throw error;
        if (error.code === 'ENOSPC') throw new ErrorDeVideo('Falta espacio temporal para descargar el video.', { cause: error });
        if (esAndroid) {
            if (signal.reason?.name === 'TimeoutError' || error.name === 'TimeoutError') {
                throw new ErrorDeVideo('Se agotó el tiempo para descargar desde el enlace. Volvé a intentarlo.', { cause: error });
            }
            const motivo = motivoDescargaAndroid(`${error.code ?? ''} ${error.cause?.code ?? ''} ${error.message}`);
            if (motivo) throw new ErrorDeVideo(motivo, { cause: error });
        }
        throw new ErrorDeVideo(buscandoFoto ? falloFoto : falloDescarga, { cause: error });
    } finally {
        cancelar.abort();
        await Promise.allSettled([cerrado, guardado]);
        signal.removeEventListener('abort', detenerGrupo);
        process.removeListener('SIGTERM', terminarConElBot);
        if (usaFFmpeg) await rm(descarga, { force: true });
        if (datosPublicos) await rm(datosPublicos, { recursive: true, force: true, maxRetries: 3 });
        if (rutaFormatos) await rm(rutaFormatos, { force: true });
    }
}
