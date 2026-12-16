import { execFile } from 'node:child_process';
import { createWriteStream, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { buildWhatsAppStickerMeta, injectWhatsAppExif, readWebpChunks } from 'wa-sound-sticker/webp';

const ejecutar = promisify(execFile);
const opciones = { windowsHide: true, timeout: 30_000 };
const SEGUNDOS_CALIDAD_CORTA = 6;
const SEGUNDOS_PERFIL_CORTO = 8;
export const SEGUNDOS_ANIMACION_LOOP = 10;
const FPS_MAX_STICKER = 30;
export const MAX_SEGUNDOS = 45;
const MAX_WEBP_CON_SONIDO_BYTES = 900_000;
const MAX_WEBP_ORIGINAL_BYTES = 1_250_000;
const MAX_WEBP_MUDO_BYTES = 500_000;
export const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
export const AVISO_VIDEO_PESADO = 'El video es demasiado pesado. Enviá uno de hasta 25 MB.';
export const MAX_DOCUMENTO_BYTES = 2_000_000_000;
const entradaLocal = ['-protocol_whitelist', 'file,pipe', '-f', 'mov', '-enable_drefs', '0'];

const bin = fileURLToPath(new URL('./.runtime/ffmpeg/bin/', import.meta.url));
const esWindows = process.platform === 'win32';
export const ffmpeg = process.env.ZTWOM_FFMPEG ?? (esWindows ? join(bin, 'ffmpeg.exe') : 'ffmpeg');
export const ffprobe = process.env.ZTWOM_FFPROBE ?? (esWindows ? join(bin, 'ffprobe.exe') : 'ffprobe');
if (esWindows && (!existsSync(ffmpeg) || !existsSync(ffprobe))) {
    throw new Error('Faltan los binarios del bot. Ejecutá .\\preparar-runtime.ps1.');
}

export class ErrorDeVideo extends Error {}

export async function guardarVideo(flujo, archivo, signal, {
    maxBytes = MAX_VIDEO_BYTES, aviso = AVISO_VIDEO_PESADO,
} = {}) {
    let bytes = 0;
    const limite = new Transform({
        transform(chunk, _encoding, callback) {
            bytes += chunk.length;
            if (bytes > maxBytes) {
                callback(new ErrorDeVideo(aviso));
            } else {
                callback(null, chunk);
            }
        },
    });
    await pipeline(flujo, limite, createWriteStream(archivo), { signal });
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

async function generarSticker(entrada, output, segundos, fpsOrigen, meta, { original, loop, sinSonido, perfilMovil, signal }) {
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
    const ajustesMoviles = [
        sinSonido
            ? { fps: fpsPorDuracion(20, 225), calidad: 28, detalle: 256 }
            : { fps: fpsPorDuracion(24, 240), calidad: 36, detalle: 320 },
        { fps: fpsPorDuracion(16, 175), calidad: 24, detalle: 224 },
        { fps: fpsPorDuracion(12, 130), calidad: 19, detalle: 192 },
        { fps: fpsPorDuracion(8, 92), calidad: 15, detalle: 160 },
        { fps: 4, calidad: 10, detalle: 112, suavizar: true },
        { fps: 1, calidad: 8, detalle: 96, suavizar: true },
    ];
    const rapido = perfilMovil && !original && !loop;
    const ajustes = rapido ? ajustesMoviles : loop ? ajustesLoop : (esCorto
        ? (original ? ajustesCalidadCorta : ajustesCortos)
        : (original ? ajustesCalidadLarga : ajustesLargos));
    const encuadreCompleto = original || loop;
    const maxBytes = sinSonido ? MAX_WEBP_MUDO_BYTES
        : (encuadreCompleto ? MAX_WEBP_ORIGINAL_BYTES : MAX_WEBP_CON_SONIDO_BYTES);
    if (sinSonido && !rapido) {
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
    for (const { fps, calidad, detalle, suavizar } of ajustes) {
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
            if (rapido && suavizar) filtros.push('gblur=sigma=1.2');
            if (detalle < 512) filtros.push('scale=512:512:flags=bilinear');
            filtros.push('setsar=1');
        }

        await ejecutar(ffmpeg, [
            '-nostdin', '-v', 'error', '-y', ...entrada,
            '-t', String(segundos), '-map', '0:v:0', '-an',
            '-vf', filtros.join(','),
            '-c:v', 'libwebp_anim', '-loop', '0', '-compression_level', rapido ? '2' : '5',
            '-quality', String(calidad), output,
        ], { ...opcionesVideo, signal });
        const webp = injectWhatsAppExif(await readFile(output), meta, {
            forceAnimatedDurationMs: Math.round(segundos * 1000),
        });
        if (webp.length <= maxBytes) return webp;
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

export async function convertirVideo(input, directorio, inicioSegundos = 0, {
    original = false, loop = false, repetir = false, maxima = false, finSegundos, audioConAnimacion = false,
    sinSonido = false, admitirAnimacionMuda = false, perfilMovil = false, signal, segundosCiclo = SEGUNDOS_ANIMACION_LOOP,
} = {}) {
    const { video, tieneAudio, duracion } = await inspeccionarVideo(input, signal);
    if (admitirAnimacionMuda && !tieneAudio) sinSonido = true;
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
    const webpBuffer = await generarSticker(
        entrada, join(directorio, 'sticker.webp'), segundosAnimados, fpsOrigen, meta,
        { original: original || maxima, loop: loop && !maxima, sinSonido, perfilMovil, signal },
    );
    const sticker = { webpBuffer, width: 512, height: 512, isAnimated: true, emojis };
    if (sinSonido) return sticker;

    const segundosAudio = audioConAnimacion ? segundosAnimados : segundos;
    const oggPath = join(directorio, 'audio.ogg');
    await ejecutar(ffmpeg, [
        '-nostdin', '-v', 'error', '-y', ...entrada,
        '-t', String(segundosAudio), '-map', '0:a:0', '-vn', '-af', 'aresample=48000:async=1:first_pts=0,apad',
        '-c:a', 'libopus', '-ar', '48000', '-ac', '1', '-b:a', '64k', '-application', 'audio',
        '-map_metadata', '-1', '-f', 'ogg', oggPath,
    ], { ...opciones, signal });

    if (loop && !audioConAnimacion && !repetir) {
        sostenerUltimoCuadro(webpBuffer, Math.round(segundosAudio * 1000));
    }
    return {
        ...sticker,
        audioBuffer: await readFile(oggPath),
        audioSeconds: Math.ceil(segundosAudio),
        audioMimetype: 'audio/ogg; codecs=opus',
    };
}

const FORMATOS_IMPORTABLES = new Map([
    ['.png', ['-f', 'png_pipe']],
    ['.jpg', ['-f', 'jpeg_pipe']],
    ['.jpeg', ['-f', 'jpeg_pipe']],
    ['.gif', ['-f', 'gif', '-ignore_loop', '1']],
    ['.mp4', entradaLocal],
]);

export async function convertirStickerImportado(archivo, directorio, extension, original, { fijo = false, signal } = {}) {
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
        const animado = !fijo && (duraciones.length > 1 || ((extension === '.gif' || extension === '.mp4') && segundos > 0.15));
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
        throw new ErrorDeVideo('No pude leer la imagen del ZIP.', { cause: error });
    }
    throw new ErrorDeVideo('No pude ajustar la imagen al peso de un sticker.');
}
