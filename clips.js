import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { ErrorDeVideo, ffmpeg, ffprobe, guardarVideo, MAX_SEGUNDOS, MAX_VIDEO_BYTES } from './media.js';

const ejecutar = promisify(execFile);
const MAX_MS = MAX_SEGUNDOS * 1000;
const ayuda = 'Respondé a un video o enlace con /audio mp3 para la pista completa. Para recortar usá /audio 5-20 o /audio mp3 0:00.003-0:10 (máximo 45 segundos).';
const largo = 'Elegí un fragmento de hasta 45 segundos. Por ejemplo, /audio 5-20.';

export function youtube(texto) {
    if (!texto?.startsWith('https://')) return;
    let url;
    try { url = new URL(texto); } catch { return; }
    if (url.username || url.password || url.port) return;
    let id;
    if (url.hostname === 'youtu.be') id = /^\/([^/]+)\/?$/.exec(url.pathname)?.[1];
    if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(url.hostname)) {
        id = url.pathname === '/watch' ? url.searchParams.get('v') : /^\/shorts\/([^/]+)\/?$/.exec(url.pathname)?.[1];
    }
    if (id && /^[a-zA-Z0-9_-]{11}$/.test(id)) return new URL('https://www.youtube.com/watch?v=' + id);
}

function tiempo(marca) {
    const m = /^(?:(\d{1,3}):([0-5]\d)|(\d{1,5}))(?:[.,](\d{1,3}))?$/.exec(marca);
    if (!m) throw new ErrorDeVideo(ayuda);
    return (m[3] ? Number(m[3]) : Number(m[1]) * 60 + Number(m[2])) * 1000 + Number((m[4] ?? '').padEnd(3, '0'));
}

export function opcionesAudio(args) {
    const mp3 = args[0]?.toLowerCase() === 'mp3';
    const resto = mp3 ? args.slice(1) : args;
    if (!resto.length) return { mp3, inicio: 0 };
    const rango = resto[0].split('-');
    if (resto.length !== 1 || rango.length !== 2) throw new ErrorDeVideo(ayuda);
    const [inicio, fin] = rango.map(tiempo);
    if (fin <= inicio) throw new ErrorDeVideo(ayuda);
    if (fin - inicio > MAX_MS) throw new ErrorDeVideo(largo);
    return { mp3, inicio, fin };
}

// El M4A de YouTube llega en secuencia. Solo se escribe el tramo pedido como PCM.
// Al llegar al fin, FFmpeg cierra la tubería aunque yt-dlp aún tenga datos.
async function recortarFlujo(flujo, archivo, { inicio, fin }, signal) {
    const duracion = fin - inicio;
    if (!(inicio >= 0 && duracion > 0 && duracion <= MAX_MS)) throw new ErrorDeVideo(largo);
    const corte = spawn(ffmpeg, ['-nostdin', '-v', 'error', '-y', '-protocol_whitelist', 'pipe',
        '-f', 'mov', '-enable_drefs', '0', '-i', 'pipe:0', '-ss', String(inicio / 1000),
        '-t', String(duracion / 1000), '-vn', '-map', '0:a:0', '-ar', '48000', '-ac', '2',
        '-f', 's16le', archivo], { windowsHide: true, signal, stdio: ['pipe', 'ignore', 'ignore'] });
    let bytes = 0;
    const limite = new Transform({
        transform(chunk, enc, callback) {
            bytes += chunk.length;
            if (bytes > MAX_VIDEO_BYTES) return callback(new ErrorDeVideo('La pista supera 25 MB.'));
            callback(null, chunk);
        },
    });
    try {
        const [salida, envio] = await Promise.all([once(corte, 'close'),
            pipeline(flujo, limite, corte.stdin, { signal }).catch(error => error)]);
        signal.throwIfAborted();
        if (envio instanceof ErrorDeVideo) throw envio;
        if (salida[0] !== 0) throw new Error('No se pudo recortar la pista.');
        // 48 muestras por milisegundo, dos canales y dos bytes por muestra.
        const esperado = duracion * 48 * 2 * 2;
        if ((await stat(archivo)).size !== esperado) {
            throw new ErrorDeVideo('El tramo queda fuera del audio o la descarga se interrumpió. Probá con otro final.');
        }
        return { formato: 's16le', inicio: 0, fin: duracion };
    } finally {
        corte.kill();
    }
}

function mp3Completo({ mp3, inicio, fin, sticker }) {
    return mp3 && !sticker && inicio === 0 && fin === undefined;
}

export function filtroYoutube(opciones) {
    const corto = !opciones.fin && !mp3Completo(opciones);
    return '!is_live & !is_upcoming' + (corto ? ' & duration <= ' + MAX_SEGUNDOS : '');
}

// Solo pista de audio. Nunca solicitar listas, directos ni formatos con video.
export async function bajarYoutube(url, archivo, opciones, pedido) {
    const origen = youtube(url);
    if (!origen) throw new ErrorDeVideo(ayuda);
    const python = process.env.ZTWOM_PYTHON;
    const win = process.platform === 'win32';
    const exe = python ?? process.env.ZTWOM_YTDLP ?? (win ? fileURLToPath(new URL('./.runtime/yt-dlp.exe', import.meta.url)) : 'yt-dlp');
    const completa = mp3Completo(opciones);
    const signal = AbortSignal.any([pedido, AbortSignal.timeout(completa ? 120000 : 60000)]);
    // Elegí una pista que quepa antes de descargar. La mezcla 5.1 puede superar
    // el límite aunque el mismo video ofrezca una pista estéreo completa.
    const m4a = 'ba[ext=m4a][protocol=https][vcodec=none]';
    const compatible = m4a + '[filesize<=?' + MAX_VIDEO_BYTES + ']';
    const formato = completa ? compatible + '[audio_channels<=?2]/' + compatible : m4a;
    const proceso = spawn(exe, [
        ...(python ? ['-B', '-s', process.env.ZTWOM_YTDLP] : []),
        '--ignore-config', '--no-plugin-dirs', '--no-cache-dir', '--quiet', '--no-warnings',
        '--no-playlist', '--use-extractors', '^youtube$', '--match-filters', filtroYoutube(opciones),
        ...(win || python ? ['--js-runtimes', 'node:' + process.execPath] : []),
        '--socket-timeout', '12', '--retries', '1', '--max-filesize', String(MAX_VIDEO_BYTES),
        '-f', formato, '-o', '-', '--', origen.href,
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], signal });
    try {
        if (opciones.fin) {
            proceso.once('error', error => proceso.stdout.destroy(error));
            return await recortarFlujo(proceso.stdout, archivo, opciones, signal);
        }
        const [salida] = await Promise.all([once(proceso, 'close'),
            guardarVideo(proceso.stdout, archivo, signal, { maxBytes: MAX_VIDEO_BYTES,
                aviso: 'La pista supera 25 MB. Probá con un video más corto.' })]);
        if (salida[0] !== 0 && !completa) throw new Error();
        if (salida[0] !== 0 || !(await stat(archivo)).size) {
            throw new ErrorDeVideo(completa
                ? 'YouTube no entregó una pista pública compatible de hasta 25 MB. Probá con otro enlace.'
                : 'YouTube no entregó un clip corto. ' + largo);
        }
    } catch (error) {
        pedido.throwIfAborted();
        if (error instanceof ErrorDeVideo) throw error;
        throw new ErrorDeVideo('YouTube no entregó una pista pública compatible. Podés enviar tu propio video al chat.');
    } finally {
        proceso.kill();
    }
}

export async function extraerClip(archivo, carpeta, { inicio, fin, mp3, formato = 'mov', sticker = false }, signal) {
    const entrada = ['-protocol_whitelist', 'file,pipe', '-f', formato];
    if (formato === 'mov') entrada.push('-enable_drefs', '0');
    if (formato === 's16le') entrada.push('-ar', '48000', '-ac', '2');
    const config = { windowsHide: true, signal, timeout: 30000 };
    let ms;
    if (formato === 's16le') {
        ms = (await stat(archivo)).size / (48 * 2 * 2);
    } else {
        const { stdout } = await ejecutar(ffprobe, ['-v', 'error', ...entrada, '-select_streams', 'a:0',
            '-show_entries', 'stream=duration:format=duration', '-of', 'json', archivo], config);
        const { streams, format } = JSON.parse(stdout);
        if (!streams?.length) throw new ErrorDeVideo('El archivo no tiene audio.');
        ms = Math.round(1000 * (Number(streams[0].duration) || Number(format?.duration)));
    }
    if (!Number.isFinite(ms) || ms <= 0) throw new ErrorDeVideo('No pude medir la duración del audio.');
    const completa = mp3Completo({ mp3, inicio, fin, sticker });
    if (inicio >= ms || fin > ms) throw new ErrorDeVideo('El tramo pedido queda fuera del audio. Elegí otro inicio o fin.');
    const duracion = (fin ?? ms) - inicio;
    if (duracion <= 0 || (!completa && duracion > MAX_MS)) throw new ErrorDeVideo(largo);
    const demasiadoGrande = 'El MP3 supera 25 MB. Elegí un tramo con /audio mp3 5-20.';
    // 128 kbit/s equivalen a 16 bytes por milisegundo. Verificá también la salida real.
    if (completa && duracion * 16 > MAX_VIDEO_BYTES) throw new ErrorDeVideo(demasiadoGrande);
    const url = join(carpeta, sticker ? 'sonido.ogg' : mp3 ? 'clip.mp3' : 'clip.m4a');
    const codec = sticker
        ? ['-c:a', 'libopus', '-ar', '48000', '-ac', '1', '-b:a', '64k', '-application', 'audio']
        : ['-c:a', mp3 ? 'libmp3lame' : 'aac', '-b:a', '128k', '-ac', '2'];
    // La pista completa se lee hasta el final. Nunca mandar un corte parcial por tamaño.
    const limites = completa ? ['-fs', String(MAX_VIDEO_BYTES + 1)] : ['-t', String(duracion / 1000)];
    await ejecutar(ffmpeg, ['-nostdin', '-v', 'error', '-y', ...(completa ? ['-xerror'] : []), ...entrada,
        ...(completa ? [] : ['-ss', String(inicio / 1000)]),
        '-i', archivo, '-map', '0:a:0', '-vn', '-map_metadata', '-1', '-map_chapters', '-1',
        ...limites, ...codec, url], completa ? { ...config, timeout: 120000 } : config);
    if (completa) {
        if ((await stat(url)).size > MAX_VIDEO_BYTES) throw new ErrorDeVideo(demasiadoGrande);
        const { stdout } = await ejecutar(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', url], config);
        const salida = Number(JSON.parse(stdout).format?.duration);
        if (!Number.isFinite(salida) || salida * 1000 + 150 < ms) {
            throw new ErrorDeVideo('La pista quedó incompleta. Volvé a intentar la descarga.');
        }
    }
    if (sticker) return { audioBuffer: await readFile(url), audioMimetype: 'audio/ogg; codecs=opus',
        audioSeconds: Math.ceil(duracion / 1000), duracion };
    return mp3 ? { document: { url }, mimetype: 'audio/mpeg', fileName: 'ZtwoM.mp3' }
        : { audio: { url }, mimetype: 'audio/mp4', ptt: false, seconds: Math.ceil(duracion / 1000) };
}
