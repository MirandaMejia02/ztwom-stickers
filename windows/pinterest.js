import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { open, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { ErrorDeVideo, ffmpeg, guardarVideo, MAX_SEGUNDOS, MAX_VIDEO_BYTES } from '../media.js';

const ejecutar = promisify(execFile);
const dominio = /^(?:[a-z]{2}|www|m)\.pinterest\.(?:com|es|de|fr|it|ca|pt|cl|co\.uk|com\.mx|com\.ar|com\.au|com\.br)$/;
const restringido = 'Pinterest no entregó ese pin público. Puede ser privado, haber caducado o requerir iniciar sesión.';
const formatos = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4' };

function https(valor) {
    if (typeof valor !== 'string' || valor.length > 4096 || !/^https:\/\/[^\s\\]+$/i.test(valor)) return;
    const url = URL.parse(valor);
    if (url && !url.port && !url.username && !url.password) return url;
}

export function enlacePinterest(valor) {
    const url = https(valor);
    if (!url) return null;
    if (url.hostname === 'pin.it' && /^\/[\w-]{3,64}\/?$/.test(url.pathname))
        return new URL(url.pathname.replace(/\/$/, ''), url.origin);
    if (!dominio.test(url.hostname) && !dominio.test('www.' + url.hostname)) return null;
    const id = /^\/pin\/(?:[^/]+--)?(\d{5,24})(?:\/sent)?\/?$/.exec(url.pathname)?.[1];
    return id ? new URL('/pin/' + id + '/', 'https://www.pinterest.com') : null;
}

async function consultar(url, signal) {
    const r = await fetch(url, { redirect: 'manual', signal });
    if (r.status === 429) {
        await r.body?.cancel();
        throw new ErrorDeVideo('Pinterest limitó las solicitudes. Esperá unos minutos antes de reintentar.');
    }
    return r;
}

async function resolver(pin, signal) {
    if (pin.hostname !== 'pin.it') return pin;
    const puente = 'https://api.pinterest.com/url_shortener' + pin.pathname + '/redirect/';
    let paso = pin.href;
    for (let i = 0; i < 3; i++) {
        const r = await consultar(paso, signal);
        await r.body?.cancel();
        const destino = r.headers.get('location');
        if (!destino || r.status < 300 || r.status >= 400) break;
        const url = https(destino);
        const final = enlacePinterest(destino);
        if (final?.hostname === 'www.pinterest.com') return final;
        if (!url || url.origin + url.pathname !== puente || i !== 0) break;
        paso = puente;
    }
    throw new ErrorDeVideo(restringido);
}

function medio(valor) {
    const url = https(valor);
    if (!url || !/^(?:i|v\d*|video)\.pinimg\.com$/.test(url.hostname)) return;
    const ext = /\.(mp4|gif|jpe?g|webp|png)$/i.exec(url.pathname)?.[1].toLowerCase();
    if (ext) return { url, ext, mimetype: formatos[ext] };
}

// Las publicaciones de tipo historia pueden declarar is_video=false y guardar el
// MP4 en los bloques. Nunca usar la portada de un video como si fuera la foto.
function datosDelPin(p) {
    const pagina = p.story_pin_data?.pages?.[0];
    const bloques = Array.isArray(pagina?.blocks) ? pagina.blocks : [];
    const listas = [p.videos?.video_list, pagina?.video?.video_list, ...bloques.map(b => b?.video?.video_list)];
    const video = Boolean(p.is_video || p.videos || pagina?.video || bloques.some(b => b?.video));
    const mp4 = listas.filter(Boolean).flatMap(lista => Object.values(lista))
        .sort((a, b) => b?.height - a?.height)
        .map(v => medio(v?.url)).find(m => m?.ext === 'mp4');
    const imagen = medio(p.images?.orig?.url) ?? medio(p.images?.['736x']?.url) ?? medio(p.images?.['564x']?.url);
    return { video, archivo: mp4 ?? (video && imagen?.ext !== 'gif' ? undefined : imagen) };
}

// Usar únicamente los datos del pin solicitado, sin tomar imágenes recomendadas ni miniaturas de video.
export function medioPinterest(html, pin) {
    const id = pin.pathname.split('/')[2];
    let imagen, video = false;
    for (const [, , cuerpo] of html.matchAll(/<script\b([^>]*type=["']application\/(?:ld\+)?json["'][^>]*)>(.*?)<\/script>/gis)) {
        let j;
        try { j = JSON.parse(cuerpo); } catch { continue; }
        if (j?.['@type'] === 'VideoObject' && enlacePinterest(j['@id'])?.href === pin.href) {
            video = true;
            const mp4 = medio(j.contentUrl);
            if (mp4?.ext === 'mp4') return mp4;
        }
        if (j?.['@type'] === 'SocialMediaPosting' && enlacePinterest(j.mainEntityOfPage?.['@id'])?.href === pin.href) {
            imagen ??= medio(j.sharedContent?.url) ?? medio(j.image?.url ?? j.image);
        }
        const estado = j?.initialReduxState;
        const candidatos = [estado?.pins?.[id], j?.resource_response?.data,
            ...Object.values(estado?.resources?.PinResource ?? {}).map(r => r?.data)];
        for (const p of candidatos) {
            if (!p || String(p.id) !== id) continue;
            const datos = datosDelPin(p);
            if (datos.video) video = true;
            if (datos.archivo?.ext === 'mp4') return datos.archivo;
            imagen = datos.archivo ?? imagen;
        }
    }
    if (imagen?.ext === 'gif') return imagen;
    return video ? undefined : imagen;
}

async function leerRespuesta(r, tipo, limite) {
    if (!r.ok || !r.body || r.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== tipo) {
        await r.body?.cancel();
        throw new ErrorDeVideo(restringido);
    }
    const bloques = [];
    let n = 0;
    for await (const parte of r.body) {
        n += parte.length;
        if (n > limite) throw new ErrorDeVideo(restringido);
        bloques.push(parte);
    }
    return Buffer.concat(bloques).toString('utf8');
}

async function pagina(pin, signal) {
    const html = await leerRespuesta(await consultar(pin, signal), 'text/html', 5 * 1024 * 1024);
    const archivo = medioPinterest(html, pin);
    if (archivo) return archivo;

    // El visor para incrustar pines publica sus propios metadatos sin sesión.
    // Enviar únicamente el ID canónico y descartar enlaces externos y otros pines.
    const id = pin.pathname.split('/')[2];
    const visor = new URL('https://widgets.pinterest.com/v3/pidgets/pins/info/');
    visor.searchParams.set('pin_ids', id);
    const bloqueado = /"__typename"\s*:\s*"AuthGateBlocked"/.test(html);
    let respuesta;
    try {
        respuesta = await consultar(visor, AbortSignal.any([signal, AbortSignal.timeout(8000)]));
    } catch (error) {
        signal.throwIfAborted();
        if (error instanceof ErrorDeVideo) throw error;
        if (bloqueado) throw new ErrorDeVideo('No pude consultar el visor público de Pinterest. Probá de nuevo más tarde.');
        return; // Mantener la opción de video por segmentos si falla el visor.
    }
    if ([401, 403, 404].includes(respuesta.status)) {
        await respuesta.body?.cancel();
        throw new ErrorDeVideo(restringido);
    }
    let datos;
    try {
        const json = JSON.parse(await leerRespuesta(respuesta, 'application/json', 1024 * 1024));
        if (json?.status === 'success' && Array.isArray(json.data)) {
            const p = json.data.find(item => item?.id === id);
            if (p) datos = datosDelPin(p);
        }
    } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof SyntaxError || error instanceof ErrorDeVideo)) throw error;
    }
    if (datos?.archivo) return datos.archivo;
    if (bloqueado) {
        throw new ErrorDeVideo('Pinterest no ofreció el archivo públicamente. Puede requerir iniciar sesión. Si lo tenés, envialo al chat.');
    }
    // Sin MP4 directo, dejar que el extractor existente compruebe si hay video por segmentos.
}

async function verificarFormato(ruta, ext) {
    const archivo = await open(ruta, 'r');
    try {
        const { buffer, bytesRead } = await archivo.read(Buffer.alloc(12), 0, 12, 0);
        const marca = buffer.toString('latin1', 0, bytesRead);
        const valido = {
            mp4: marca.slice(4, 8) === 'ftyp',
            gif: /^GIF8[79]a/.test(marca),
            webp: marca.startsWith('RIFF') && marca.slice(8) === 'WEBP',
            png: marca.startsWith('\x89PNG\r\n\x1a\n'),
            jpg: marca.startsWith('\xff\xd8\xff'),
        };
        if (!valido[ext === 'jpeg' ? 'jpg' : ext]) throw new ErrorDeVideo('Pinterest no entregó el formato de archivo esperado.');
    } finally {
        await archivo.close();
    }
}

export async function descargarPin(url, archivo, signal, maxBytes, aviso) {
    const pin = await resolver(url, signal);
    const datos = await pagina(pin, signal);
    // Si solo hay video por segmentos, usar el extractor de Pinterest con la URL canónica.
    if (!datos) return { pin };
    const { ext, mimetype } = datos;
    const video = ext === 'mp4';
    const limite = video ? maxBytes : MAX_VIDEO_BYTES;
    const ruta = video ? archivo : join(dirname(archivo), 'Pinterest.' + ext);
    const r = await consultar(datos.url, signal);
    const tipo = r.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    const grande = Number(r.headers.get('content-length')) > limite;
    if (!r.ok || !r.body || grande || (tipo !== mimetype && tipo !== 'application/octet-stream')) {
        await r.body?.cancel();
        if (grande) throw new ErrorDeVideo(video ? aviso : 'La imagen de Pinterest supera 25 MB.');
        if (video && r.status >= 500) return { pin };
        throw new ErrorDeVideo(restringido);
    }
    await guardarVideo(Readable.fromWeb(r.body), ruta, signal, {
        maxBytes: limite, aviso: video ? aviso : 'La imagen de Pinterest supera 25 MB.',
    });
    await verificarFormato(ruta, ext);
    return video ? {} : { foto: { url: ruta, fileName: 'Pinterest.' + ext, mimetype } };
}

export async function gifPinterest(archivo, directorio, signal) {
    const salida = join(directorio, 'Pinterest.gif');
    await ejecutar(ffmpeg, [
        '-nostdin', '-v', 'error', '-y', '-protocol_whitelist', 'file,pipe', '-f', 'mov', '-enable_drefs', '0',
        '-i', archivo, '-map', '0:v:0', '-an', '-t', String(MAX_SEGUNDOS),
        '-vf', 'fps=12,scale=420:420:force_original_aspect_ratio=decrease:flags=lanczos',
        '-loop', '0', '-fs', String(MAX_VIDEO_BYTES + 1), salida,
    ], { windowsHide: true, timeout: 60000, signal });
    if ((await stat(salida)).size > MAX_VIDEO_BYTES) throw new ErrorDeVideo('El GIF supera 25 MB.');
    return salida;
}
