import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { buildWhatsAppStickerMeta, injectWhatsAppExif, readWebpChunks } from 'wa-sound-sticker/webp';
import { enOrden, limitarParalelismo } from '../cola.js';

import { ErrorDeVideo, ffmpeg, ffprobe, MAX_SEGUNDOS, MAX_VIDEO_BYTES, SEGUNDOS_ANIMACION_LOOP } from '../media.js';
export { AVISO_VIDEO_PESADO, ErrorDeVideo, ffmpeg, ffprobe, guardarVideo, MAX_DOCUMENTO_BYTES, MAX_VIDEO_BYTES } from '../media.js';

const lanzar = promisify(execFile);
// Esperar al cierre real del proceso antes de reutilizar o borrar sus archivos.
async function ejecutar(exe, args, { signal, ...ajustes }) {
    signal?.throwIfAborted();
    const proceso = lanzar(exe, args, ajustes);
    const detener = () => proceso.child.kill();
    signal?.addEventListener('abort', detener, { once: true });
    try {
        return await proceso;
    } finally {
        signal?.removeEventListener('abort', detener);
    }
}
const nucleos = availableParallelism();
const convertir = limitarParalelismo(nucleos >= 4 ? 2 : 1);
const opciones = { windowsHide: true, timeout: 30_000 };
const SEGUNDOS_CALIDAD_CORTA = 6;
const SEGUNDOS_PERFIL_CORTO = 8;
const FPS_MAX_STICKER = 30;
const MAX_WEBP_CON_SONIDO_BYTES = 900_000;
const MAX_WEBP_ORIGINAL_BYTES = 1_250_000;
const MAX_WEBP_MUDO_BYTES = 500_000;
const entradaLocal = ['-protocol_whitelist', 'file,pipe', '-f', 'mov', '-enable_drefs', '0'];
const formatosAudio = new Map([
    ['audio/ogg', 'ogg'], ['audio/mpeg', 'mp3'], ['audio/aac', 'aac'],
    ['audio/mp4', 'mov'], ['audio/x-m4a', 'mov'], ['audio/wav', 'wav'], ['audio/x-wav', 'wav'],
]);

export function formatoAudioAdjunto(mimetype) {
    return formatosAudio.get(mimetype?.split(';', 1)[0].trim().toLowerCase());
}

function sostenerUltimoCuadro(webp, duracionMs) {
    const bloques = readWebpChunks(webp);
    const animacion = bloques.find(bloque => bloque.fourcc === 'ANIM');
    const cuadros = bloques.filter(bloque => bloque.fourcc === 'ANMF');
    const ultimo = cuadros.pop();
    const inicioUltimoMs = cuadros.reduce((total, cuadro) => total + cuadro.data.readUIntLE(12, 3), 0);

    // Reproducir una vez y mantener el cuadro final hasta que termine el audio.
    animacion.data.writeUInt16LE(1, 4);
    ultimo.data.writeUIntLE(Math.max(1, duracionMs - inicioUltimoMs), 12, 3);
}

async function generarSticker(entrada, output, segundos, fpsOrigen, meta, { original, loop, sinSonido, animacionMuda, signal: pedido }) {
    const fpsPorDuracion = (maximo, cuadros) => Math.min(maximo, Math.floor(cuadros / segundos));
    const ajustesCortos = [
        { fps: FPS_MAX_STICKER, calidad: 48, detalle: 512 },
        { fps: FPS_MAX_STICKER, calidad: 34, detalle: 448 },
        { fps: 24, calidad: 29, detalle: 400 },
        { fps: 20, calidad: 20, detalle: 280 },
        { fps: 16, calidad: 18, detalle: 280 },
        { fps: 12, calidad: 15, detalle: 256 },
        { fps: 6, calidad: 16, detalle: 512 },
    ];
    const ajustesLargos = [
        { fps: fpsPorDuracion(24, 315), calidad: 37, detalle: 384 },
        { fps: fpsPorDuracion(18, 245), calidad: 30, detalle: 320 },
        { fps: fpsPorDuracion(14, 180), calidad: 27, detalle: 280 },
        { fps: fpsPorDuracion(12, 145), calidad: 25, detalle: 256 },
        { fps: fpsPorDuracion(10, 125), calidad: 23, detalle: 256 },
        { fps: fpsPorDuracion(9, 110), calidad: 20, detalle: 224 },
        { fps: fpsPorDuracion(8, 94), calidad: 15, detalle: 192 },
        { fps: fpsPorDuracion(7, 90), calidad: 19, detalle: 208 },
        { fps: fpsPorDuracion(6, 76), calidad: 15, detalle: 176 },
        { fps: 1, calidad: 10, detalle: 128 },
    ];
    const esCorto = segundos <= SEGUNDOS_PERFIL_CORTO;
    const ajustesCalidadCorta = [
        { fps: FPS_MAX_STICKER, calidad: 58, detalle: 512 },
        { fps: FPS_MAX_STICKER, calidad: 39, detalle: 448 },
        { fps: 24, calidad: 32, detalle: 416 },
        { fps: 20, calidad: 28, detalle: 352 },
        { fps: 16, calidad: 25, detalle: 304 },
        { fps: 12, calidad: 22, detalle: 256 },
        { fps: 8, calidad: 18, detalle: 208 },
        { fps: 1, calidad: 10, detalle: 128 },
    ];
    const ajustesCalidadLarga = [
        { fps: fpsPorDuracion(24, 400), calidad: 44, detalle: 416 },
        { fps: fpsPorDuracion(19, 290), calidad: 39, detalle: 352 },
        { fps: fpsPorDuracion(14, 176), calidad: 31, detalle: 288 },
        { fps: fpsPorDuracion(12, 165), calidad: 32, detalle: 304 },
        { fps: fpsPorDuracion(10, 155), calidad: 31, detalle: 272 },
        { fps: fpsPorDuracion(8, 145), calidad: 27, detalle: 240 },
        { fps: fpsPorDuracion(6, 105), calidad: 23, detalle: 208 },
        { fps: fpsPorDuracion(5, 86), calidad: 18, detalle: 176 },
        { fps: 1, calidad: 10, detalle: 128 },
    ];
    const ajustesLoop = [
        { fps: FPS_MAX_STICKER, calidad: 54, detalle: 512 },
        { fps: FPS_MAX_STICKER, calidad: 39, detalle: 448 },
        { fps: 24, calidad: 36, detalle: 416 },
        { fps: 20, calidad: 30, detalle: 352 },
        { fps: 16, calidad: 26, detalle: 320 },
        { fps: 12, calidad: 22, detalle: 288 },
        { fps: 10, calidad: 20, detalle: 256 },
        { fps: 8, calidad: 16, detalle: 224 },
        { fps: 5, calidad: 13, detalle: 176 },
    ];
    let ajustes = loop ? ajustesLoop : (esCorto
        ? (original ? ajustesCalidadCorta : ajustesCortos)
        : (original ? ajustesCalidadLarga : ajustesLargos));
    // Evitar varios intentos de más de 500 KB en GIF largos. "calidad" mantiene todos los intentos.
    if (animacionMuda && !esCorto && !original && !loop) {
        ajustes = ajustesCalidadLarga.filter(ajuste => ajuste.fps <= 10);
    }
    const encuadreCompleto = original || loop || animacionMuda;
    const maxBytes = sinSonido ? MAX_WEBP_MUDO_BYTES
        : (encuadreCompleto ? MAX_WEBP_ORIGINAL_BYTES : MAX_WEBP_CON_SONIDO_BYTES);
    if (sinSonido) {
        ajustes.push(
            { fps: 4, calidad: 9, detalle: 112, suavizar: true },
            { fps: 2, calidad: 8, detalle: 96, suavizar: true },
            { fps: 1, calidad: 6, detalle: 64, suavizar: true },
        );
    }
    // Al bajar videos de 48/50/60 fps se conservan intervalos regulares entre fotogramas.
    const tasaOrigen = fpsOrigen >= 48
        ? Math.min(FPS_MAX_STICKER, fpsOrigen / Math.round(fpsOrigen / FPS_MAX_STICKER))
        : fpsOrigen;
    const opcionesVideo = esCorto ? opciones : { ...opciones, timeout: 75_000 };
    // Para clips pequeños normalmente basta el primer ajuste. Nunca saltamos perfiles
    // por una estimación ni elegimos por velocidad de codificación.
    const ancho = nucleos >= 8 && segundos * Math.min(tasaOrigen, ajustes[0].fps) >= 90 ? 2 : 1;
    async function intentar({ fps, calidad, detalle, suavizar }, puesto, intento) {
        const signal = pedido ? AbortSignal.any([pedido, intento]) : intento;
        const ruta = puesto ? output + '.alterno.webp' : output;
        const filtros = [`fps=${Math.min(fps, tasaOrigen)}`];
        if (encuadreCompleto) {
            const encuadre = 'force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1';
            filtros.push(`scale=${detalle}:${detalle}:${encuadre}:flags=area`);
            if (suavizar) filtros.push('gblur=sigma=1.2');
            if (detalle < 512) filtros.push(`scale=512:512:${encuadre}:flags=bicubic`);
            filtros.push('format=yuva420p', 'pad=512:512:(ow-iw)/2:(oh-ih)/2:color=black@0');
        } else {
            filtros.push(`scale=${detalle}:${detalle}:force_original_aspect_ratio=increase:flags=area`,
                `crop=${detalle}:${detalle}`);
            if (detalle < 512) filtros.push('scale=512:512:flags=bilinear');
            filtros.push('setsar=1');
        }

        await ejecutar(ffmpeg, [
            '-nostdin', '-v', 'error', '-y', '-threads', '2', '-filter_threads', '1', ...entrada,
            '-t', String(segundos), '-map', '0:v:0', '-an',
            '-vf', filtros.join(','),
            '-c:v', 'libwebp_anim', '-loop', '0', '-compression_level', '5', '-quality', String(calidad), ruta,
        ], { ...opcionesVideo, signal });
        signal.throwIfAborted();
        if ((await stat(ruta)).size > maxBytes) return;
        const webp = injectWhatsAppExif(await readFile(ruta), meta, {
            forceAnimatedDurationMs: Math.round(segundos * 1000),
        });
        if (webp.length <= maxBytes) return webp;
    }
    for await (const webp of enOrden(ajustes, ancho, intentar)) {
        if (webp) return webp;
    }
    throw new ErrorDeVideo('No pude reducir la animación al tamaño de un sticker. Probá con un video más corto.');
}

async function inspeccionarVideo(input, signal) {
    const { stdout } = await ejecutar(ffprobe, [
        '-v', 'error', ...entradaLocal, '-show_entries',
        'stream=codec_type,codec_name,pix_fmt,duration,avg_frame_rate:format=duration', '-of', 'json', input,
    ], { ...opciones, signal });
    const { streams, format } = JSON.parse(stdout);
    const video = streams.find(stream => stream.codec_type === 'video');
    if (!video) throw new ErrorDeVideo('El archivo no contiene video.');
    const audio = streams.find(stream => stream.codec_type === 'audio');
    return {
        video,
        audio,
        tieneAudio: Boolean(audio),
        duracion: Number(video.duration) || Number(format.duration),
    };
}

export async function empaquetarMP4(entrada, salida, signal, { compatibleWhatsApp = false } = {}) {
    let codecs = ['-c', 'copy'];
    if (compatibleWhatsApp) {
        const { video, audio } = await inspeccionarVideo(entrada, signal);
        const videoCompatible = video.codec_name === 'h264' && video.pix_fmt === 'yuv420p';
        const convertirAudio = audio && audio.codec_name !== 'aac';
        codecs = [
            ...(videoCompatible ? ['-c:v', 'copy'] : [
                '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
                '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2',
            ]),
            '-c:a', convertirAudio ? 'aac' : 'copy',
        ];
    }
    await ejecutar(ffmpeg, [
        '-nostdin', '-v', 'error', '-y', ...entradaLocal, '-i', entrada,
        '-map', '0:v:0', '-map', '0:a:0?', ...codecs, '-movflags', '+faststart', salida,
    ], { ...opciones, timeout: 120_000, signal });
}

export async function componerFotoConAudio(foto, audio, formato, salida, maxBytes = MAX_VIDEO_BYTES, signal) {
    const entradaAudio = formato === 'mov' ? entradaLocal : ['-protocol_whitelist', 'file,pipe', '-f', formato];
    try {
        const { stdout } = await ejecutar(ffprobe, [
            '-v', 'error', ...entradaAudio, '-select_streams', 'a:0',
            '-show_entries', 'stream=duration:format=duration', '-of', 'json', audio,
        ], { ...opciones, signal });
        const { streams, format } = JSON.parse(stdout);
        const duracion = Number(streams[0]?.duration) || Number(format?.duration);
        if (!streams.length || !Number.isFinite(duracion) || duracion <= 0) {
            throw new ErrorDeVideo('El archivo citado no contiene una pista de audio válida.');
        }
        await ejecutar(ffmpeg, [
            '-nostdin', '-v', 'error', '-y', '-protocol_whitelist', 'file,pipe', '-f', 'image2',
            '-pattern_type', 'none', '-framerate', '24', '-loop', '1', '-i', foto,
            ...entradaAudio, '-i', audio, '-map', '0:v:0', '-map', '1:a:0',
            '-vf', "scale='min(iw,1080)':'min(ih,1080)':force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1",
            '-c:v', 'libx264', '-tune', 'stillimage', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
            // Limitá también el bucle de la foto por la duración medida de la pista.
            '-c:a', 'aac', '-b:a', '160k', '-shortest', '-t', String(duracion),
            '-fs', String(maxBytes), '-movflags', '+faststart', salida,
        ], { ...opciones, timeout: 90_000, signal });
        const video = await inspeccionarVideo(salida, signal);
        if (!video.tieneAudio || !Number.isFinite(video.duracion) || video.duracion + 0.15 < duracion ||
            (await stat(salida)).size > maxBytes) {
            throw new ErrorDeVideo('El video excede el tamaño permitido. Enviá un fragmento de audio más corto.');
        }
    } catch (error) {
        if (error instanceof ErrorDeVideo) throw error;
        throw new ErrorDeVideo('No pude unir la foto con el audio citado. Probá con un archivo de audio válido.', { cause: error });
    }
}

export async function prepararVideoParaWhatsApp(archivo, signal) {
    const { duracion } = await inspeccionarVideo(archivo, signal);
    const miniatura = await ejecutar(ffmpeg, [
        '-nostdin', '-v', 'error', ...entradaLocal, '-i', archivo, '-map', '0:v:0',
        '-frames:v', '1', '-vf', 'scale=96:96:force_original_aspect_ratio=decrease',
        '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1',
    ], { ...opciones, signal, encoding: 'buffer' }).then(({ stdout }) => stdout).catch(() => null);

    return {
        video: { url: archivo },
        mimetype: 'video/mp4',
        seconds: Number.isFinite(duracion) && duracion > 0 ? Math.ceil(duracion) : undefined,
        jpegThumbnail: miniatura,
    };
}

export function convertirVideo(input, directorio, inicio, ajustes) {
    return convertir(() => procesarVideo(input, directorio, inicio, ajustes), ajustes?.signal);
}

async function procesarVideo(input, directorio, inicioSegundos = 0, {
    original = false, loop = false, repetir = false, maxima = false, finSegundos, audioConAnimacion = false,
    sinSonido = false, segundosCiclo = SEGUNDOS_ANIMACION_LOOP, admitirAnimacionMuda = false, signal,
} = {}) {
    const { video, tieneAudio, duracion } = await inspeccionarVideo(input, signal);
    const animacionMuda = admitirAnimacionMuda && !tieneAudio;
    if (animacionMuda) sinSonido = true;
    if (!sinSonido && !tieneAudio) {
        throw new ErrorDeVideo('Ese video no tiene una pista de audio. Podés usar /sticker para convertirlo sin sonido.');
    }

    const [cuadros, intervalo] = (video.avg_frame_rate ?? '').split('/').map(Number);
    const fpsMedidos = cuadros / intervalo;
    const fpsOrigen = Number.isFinite(fpsMedidos) && fpsMedidos > 0 ? fpsMedidos : 24;
    if (!Number.isFinite(duracion) || duracion < 0.2) {
        throw new ErrorDeVideo('El video es demasiado corto para crear un sticker.');
    }
    const disponibles = Math.min(duracion - inicioSegundos, MAX_SEGUNDOS);
    if (disponibles < 0.2) {
        throw new ErrorDeVideo('Elegí un momento más temprano dentro del video para iniciar el sticker.');
    }
    const segundos = Math.min(disponibles, (finSegundos ?? duracion) - inicioSegundos,
        maxima ? SEGUNDOS_CALIDAD_CORTA : MAX_SEGUNDOS);
    const segundosAnimados = loop ? Math.min(segundos, segundosCiclo) : segundos;
    const entrada = [...entradaLocal, '-ss', String(inicioSegundos), '-i', input];
    const emojis = [sinSonido ? '🎬' : '🔊'];
    const meta = buildWhatsAppStickerMeta({ packName: 'Stickers', publisher: 'ZtwoM', emojis });
    const segundosAudio = audioConAnimacion ? segundosAnimados : segundos;
    const animacion = generarSticker(
        entrada, join(directorio, 'sticker.webp'), segundosAnimados, fpsOrigen, meta,
        { original: original || maxima, loop: loop && !maxima, sinSonido, animacionMuda, signal },
    );
    // Las dos tareas leen el mismo MP4. Esperar ambas también en error antes de limpiar.
    const [imagen, audio] = await Promise.allSettled([
        animacion,
        sinSonido ? undefined : extraerAudio(entrada, directorio, segundosAudio, signal),
    ]);
    if (imagen.status === 'rejected') throw imagen.reason;
    if (audio.status === 'rejected') throw audio.reason;
    const webpBuffer = imagen.value;
    const sticker = { webpBuffer, width: 512, height: 512, isAnimated: true, emojis };
    if (sinSonido) return sticker;

    if (loop && !audioConAnimacion && !repetir) {
        sostenerUltimoCuadro(webpBuffer, Math.round(segundosAudio * 1000));
    }
    return {
        ...sticker,
        audioBuffer: audio.value,
        audioSeconds: Math.ceil(segundosAudio),
        audioMimetype: 'audio/ogg; codecs=opus',
    };
}

async function extraerAudio(entrada, directorio, segundosAudio, signal) {
    const oggPath = join(directorio, 'audio.ogg');
    await ejecutar(ffmpeg, [
        '-nostdin', '-v', 'error', '-y', ...entrada,
        '-t', String(segundosAudio), '-map', '0:a:0', '-vn', '-af', 'aresample=48000:async=1:first_pts=0,apad',
        '-c:a', 'libopus', '-ar', '48000', '-ac', '1', '-b:a', '64k', '-application', 'audio',
        '-map_metadata', '-1', '-f', 'ogg', oggPath,
    ], { ...opciones, signal });

    return readFile(oggPath);
}

const FORMATOS_IMPORTABLES = new Map([
    ['.png', ['-f', 'png_pipe']],
    ['.jpg', ['-f', 'jpeg_pipe']],
    ['.jpeg', ['-f', 'jpeg_pipe']],
    ['.gif', ['-f', 'gif', '-ignore_loop', '1']],
    ['.mp4', entradaLocal],
]);

export function convertirStickerImportado(archivo, directorio, extension, original, signal) {
    return convertir(() => procesarImportado(archivo, directorio, extension, original, signal), signal);
}

async function procesarImportado(archivo, directorio, extension, original, signal) {
    try {
        const esWebp = extension === '.webp' || extension === '.awebp';
        const duraciones = esWebp ? readWebpChunks(original)
            .filter(bloque => bloque.fourcc === 'ANMF')
            .map(bloque => bloque.data.readUIntLE(12, 3)) : [];
        const formato = esWebp ? ['-f', duraciones.length ? 'webp_anim' : 'webp_pipe'] : FORMATOS_IMPORTABLES.get(extension);
        const entrada = ['-protocol_whitelist', 'file,pipe', ...formato, '-i', archivo];
        const { stdout } = await ejecutar(ffprobe, [
            '-v', 'error', ...entrada, '-select_streams', 'v:0', '-show_entries',
            'stream=width,height,duration,avg_frame_rate:format=duration', '-of', 'json',
        ], { ...opciones, signal });
        const { streams, format } = JSON.parse(stdout);
        const video = streams[0];
        if (!(video?.width > 0 && video?.height > 0 && video.width * video.height <= 16_777_216)) {
            throw new ErrorDeVideo('La imagen no tiene dimensiones compatibles.');
        }

        const salida = join(directorio, 'importado.webp');
        const meta = buildWhatsAppStickerMeta({ packName: 'Stickers', publisher: 'ZtwoM', emojis: ['🎬'] });
        const segundos = duraciones.length
            ? duraciones.reduce((total, ms) => total + ms, 0) / 1000
            : Number(video.duration) || Number(format?.duration);
        const animado = duraciones.length > 1 || ((extension === '.gif' || extension === '.mp4') && segundos > 0.15);
        if (animado) {
            const [cuadros, intervalo] = video.avg_frame_rate?.split('/').map(Number) ?? [];
            const tasa = duraciones.length && segundos > 0 ? duraciones.length / segundos : cuadros / intervalo;
            const fps = Number.isFinite(tasa) && tasa > 0 ? Math.max(1, tasa) : 24;
            if (!(segundos > 0)) throw new ErrorDeVideo('La animación no tiene una duración válida.');
            const webpBuffer = await generarSticker(entrada, salida, Math.min(10, segundos), fps, meta,
                { original: true, loop: false, sinSonido: true, signal });
            return { webpBuffer, isAnimated: true };
        }

        for (const calidad of [90, 76, 62, 45, 28]) {
            await ejecutar(ffmpeg, [
                '-nostdin', '-v', 'error', '-y', ...entrada, '-map', '0:v:0', '-an', '-frames:v', '1',
                '-vf', 'scale=512:512:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1:flags=lanczos,format=yuva420p,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=black@0',
                '-c:v', 'libwebp', '-compression_level', '5', '-quality', String(calidad), salida,
            ], { ...opciones, signal });
            const webpBuffer = injectWhatsAppExif(await readFile(salida), meta);
            if (webpBuffer.length <= 100_000) return { webpBuffer, isAnimated: false };
        }
    } catch (error) {
        signal?.throwIfAborted();
        if (error instanceof ErrorDeVideo) throw error;
        throw new ErrorDeVideo('No pude leer la imagen para convertirla en sticker.', { cause: error });
    }
    throw new ErrorDeVideo('No pude ajustar la imagen al peso de un sticker.');
}
