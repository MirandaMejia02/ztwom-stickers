import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createDecipheriv, createHash, createHmac } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, copyFile, mkdtemp, open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { generateWAMessage, getMediaKeys, prepareWAMessageMedia, proto } from '@whiskeysockets/baileys';
import pino from 'pino';
import { scanWireFields } from 'wa-sound-sticker/wire';
import { extractWhatsAppExifMeta, parseWebpInfo, readWebpChunks } from 'wa-sound-sticker/webp';
import { crearProcesador } from './bot.js';
import { enviarStickerConSonido } from '../envio-sticker.js';
import { cargarGrupos } from '../grupos.js';
import { convertirVideo, empaquetarMP4, ErrorDeVideo, ffmpeg, ffprobe, guardarVideo, MAX_DOCUMENTO_BYTES } from './media.js';
import { leerOpciones } from '../opciones-sticker.js';
import { enlaceFacebook, enlaceInstagram, enlaceTikTok, enlaceX, mensajeErrorInstagram, urlFotoCompletaEnHtmlInstagram, urlFotoCompletaInstagram, urlFotoPublicaInstagram } from './descargas.js';

const ejecutar = promisify(execFile);
const grupo = '123456789012345678@g.us';
const adminJid = '15550000001@s.whatsapp.net';
const cuentaBot = '15550000002@s.whatsapp.net';
let directorio;
let conAudio;
let sinAudio;

test('reconoce /importarstickers en un grupo activo y descarga el documento citado', async () => {
    const eventos = [];
    const procesar = crearProcesador({
        logger: pino({ level: 'silent' }),
        async sendMessage(jid, contenido) { eventos.push([jid, contenido.react?.text ?? contenido.text]); },
    }, {
        adminJid, chats: new Set([grupo]),
        async descargarZip(msg, ruta) {
            assert.equal(msg.key.id, 'zip-citado');
            assert.equal(msg.message.documentMessage.fileName, 'lote.zip');
            await writeFile(ruta, 'Este archivo no es un ZIP');
        },
    });
    const msg = {
        key: { remoteJid: grupo, participant: adminJid, id: 'orden' },
        message: { extendedTextMessage: { text: '/importarstickers', contextInfo: {
            stanzaId: 'zip-citado', participant: adminJid,
            quotedMessage: { documentMessage: { fileName: 'lote.zip' } },
        } } },
    };
    await procesar({ ...msg, key: { ...msg.key, remoteJid: '123456789123456@g.us' } });
    await procesar({ ...msg, key: { ...msg.key, remoteJid: '15550000003@s.whatsapp.net', participant: undefined } });
    assert.deepEqual(eventos, []);

    await procesar({ ...msg, message: { conversation: '/importarstickers' } });
    assert.match(eventos[0][1], /Respondé al ZIP/);
    await procesar(msg);
    assert.deepEqual(eventos.slice(1, 3), [[grupo, '⌛️'], [grupo, '']]);
    assert.match(eventos[3][1], /ZIP está dañado/);
});

test('/importarstickers descarga un ZIP una sola vez y pausa entre tandas', async () => {
    const pausas = [];
    const avisos = [];
    const cargados = [];
    let descargas = 0;
    let carpeta;
    const procesar = crearProcesador({
        logger: pino({ level: 'silent' }),
        async sendMessage(jid, contenido, opciones) {
            assert.equal(jid, grupo);
            if (contenido.sticker) {
                assert.equal(opciones.quoted.key.id, 'orden');
                cargados.push(contenido.sticker[0]);
            }
            if (contenido.text) avisos.push(contenido.text);
        },
    }, {
        adminJid, chats: new Set([grupo]),
        async descargarZip(_mensaje, ruta) { descargas++; await writeFile(ruta, 'lote de prueba'); },
        async * prepararTandas(ruta, temporal) {
            carpeta = temporal;
            assert.equal(await readFile(ruta, 'utf8'), 'lote de prueba');
            for (const [i, cantidad] of [30, 30, 2].entries()) {
                assert.equal(pausas.length, i);
                const stickers = Array.from({ length: cantidad }, (_, indice) => ({
                    webpBuffer: Buffer.from([i * 30 + indice]), isAnimated: true,
                }));
                yield { numero: i + 1, total: 3, stickers, duplicados: i === 2 ? 1 : 0, omitidos: 0 };
            }
        },
        async pausarEntreTandas() { pausas.push(cargados.length); },
    });
    assert.equal(await procesar({
        key: { remoteJid: grupo, participant: adminJid, id: 'orden' },
        message: { extendedTextMessage: { text: '/importarstickers', contextInfo: {
            stanzaId: 'zip-citado', participant: adminJid,
            quotedMessage: { documentMessage: { fileName: 'lote.zip' } },
        } } },
    }), true);
    assert.equal(descargas, 1);
    assert.deepEqual(pausas, [30, 60]);
    assert.deepEqual(cargados, Array.from({ length: 62 }, (_, i) => i));
    assert.deepEqual(avisos, ['Tanda 1/3 lista. Van 30 stickers.', 'Tanda 2/3 lista. Van 60 stickers.', 'Envié 62 stickers. Omití 1 duplicado.']);
    await assert.rejects(access(carpeta), { code: 'ENOENT' });
});

before(async () => {
    directorio = await mkdtemp(join(tmpdir(), 'test-stickersonido-'));
    conAudio = join(directorio, 'original.mp4');
    sinAudio = join(directorio, 'mudo.mp4');
    await ejecutar(ffmpeg, [
        '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=30',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
        '-t', '6', '-c:v', 'mpeg4', '-c:a', 'aac', conAudio,
    ], { windowsHide: true });
    await ejecutar(ffmpeg, ['-v', 'error', '-i', conAudio, '-an', '-c:v', 'copy', sinAudio], { windowsHide: true });
});

after(async () => {
    if (directorio) await rm(directorio, { recursive: true, force: true, maxRetries: 3 });
});

test('convierte a WebP cuadrado y Opus con el mismo recorte y metadatos', async () => {
    const medios = await convertirVideo(conAudio, directorio);
    const imagen = parseWebpInfo(medios.webpBuffer);
    assert.deepEqual([imagen.width, imagen.height, imagen.isAnimated], [512, 512, true]);
    assert.ok(medios.webpBuffer.length <= 900_000);
    assert.equal(medios.audioBuffer.subarray(0, 4).toString(), 'OggS');
    assert.ok(medios.audioBuffer.includes('OpusHead'));
    assert.equal(medios.audioSeconds, 6);
    const metadata = extractWhatsAppExifMeta(medios.webpBuffer);
    assert.equal(metadata['sticker-pack-name'], 'Stickers');
    assert.equal(metadata['sticker-pack-publisher'], 'ZtwoM');
    assert.equal(metadata['sound-sha256'], undefined);
    const fotogramas = readWebpChunks(medios.webpBuffer).filter(chunk => chunk.fourcc === 'ANMF');
    assert.ok(fotogramas.length >= 120 && fotogramas.length <= 180);
    const msAnimacion = fotogramas.reduce((ms, chunk) => ms + chunk.data.readUIntLE(12, 3), 0);
    const { stdout } = await ejecutar(ffprobe, [
        '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(directorio, 'audio.ogg'),
    ], { windowsHide: true });
    assert.ok(Math.abs(msAnimacion - 6000) < 100);
    assert.ok(Math.abs(msAnimacion - Number(stdout) * 1000) < 100);
});

test('conserva hasta 30 cuadros por segundo en un recorte de siete segundos cuando cabe', async () => {
    const dir = await mkdtemp(join(directorio, 'fluidez-'));
    const fuente = join(dir, '60fps.mp4');
    await ejecutar(ffmpeg, [
        '-v', 'error', '-f', 'lavfi', '-i',
        "nullsrc=size=96x54:rate=60,geq=lum='16+200*between(X,24+mod(40*T,40),28+mod(40*T,40))*between(Y,10,28)':cb=128:cr=128",
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
        '-t', '7', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', fuente,
    ], { windowsHide: true });

    for (const [ajustes, limite] of [
        [{ sinSonido: true }, 500_000],
        [{ maxima: true }, 1_250_000],
        [{ loop: true, repetir: true }, 1_250_000],
    ]) {
        const medios = await convertirVideo(fuente, dir, 0, ajustes);
        const cuadros = readWebpChunks(medios.webpBuffer).filter(c => c.fourcc === 'ANMF');
        const segundos = ajustes.maxima ? 6 : 7;
        assert.ok(cuadros.length >= segundos * 28 && cuadros.length <= segundos * 30,
            `${JSON.stringify(ajustes)} dio ${cuadros.length} cuadros y ${medios.webpBuffer.length} bytes`);
        assert.ok(medios.webpBuffer.length <= limite);
        const duracion = cuadros.reduce((ms, c) => ms + c.data.readUIntLE(12, 3), 0);
        assert.ok(Math.abs(duracion - segundos * 1000) < 50);
        assert.equal(medios.audioSeconds, ajustes.sinSonido ? undefined : segundos);
    }
});

test('un video mudo devuelve un mensaje claro', async () => {
    await assert.rejects(convertirVideo(sinAudio, directorio), /no tiene una pista de audio/);
});

test('un video largo se limita a 45 segundos y respeta el inicio elegido', async () => {
    const videoLargo = join(directorio, 'video-largo.mp4');
    await ejecutar(ffmpeg, [
        '-v', 'error',
        '-f', 'lavfi', '-i', 'color=red:size=160x90:rate=24:duration=20',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=20',
        '-f', 'lavfi', '-i', 'color=blue:size=160x90:rate=24:duration=32',
        '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=32',
        '-filter_complex', '[0:v][1:a][2:v][3:a]concat=n=2:v=1:a=1[v][a]',
        '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '144',
        '-c:a', 'aac', videoLargo,
    ], { windowsHide: true });

    const largo = await convertirVideo(videoLargo, directorio);
    assert.equal(largo.audioSeconds, 45);
    assert.ok(largo.webpBuffer.length <= 900_000);
    const cuadrosLargos = readWebpChunks(largo.webpBuffer).filter(c => c.fourcc === 'ANMF');
    const duracionLarga = cuadrosLargos.reduce((ms, c) => ms + c.data.readUIntLE(12, 3), 0);
    assert.ok(Math.abs(duracionLarga - 45_000) < 150);
    const imagenLarga = parseWebpInfo(largo.webpBuffer);
    assert.deepEqual([imagenLarga.width, imagenLarga.height], [512, 512]);
    const { stdout: duracionAudio } = await ejecutar(ffprobe, [
        '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(directorio, 'audio.ogg'),
    ], { windowsHide: true });
    assert.ok(Math.abs(Number(duracionAudio) - 45) < 0.1);

    const original = await convertirVideo(videoLargo, directorio, 0, { original: true });
    const imagenOriginal = parseWebpInfo(original.webpBuffer);
    const cuadrosOriginales = readWebpChunks(original.webpBuffer).filter(c => c.fourcc === 'ANMF');
    const duracionOriginal = cuadrosOriginales.reduce((ms, c) => ms + c.data.readUIntLE(12, 3), 0);
    assert.equal(original.audioSeconds, 45);
    assert.ok(Math.abs(duracionOriginal - 45_000) < 150);
    assert.ok(original.webpBuffer.length <= 1_250_000);
    assert.deepEqual([imagenOriginal.width, imagenOriginal.height], [512, 512]);
    // El primer cuadro del video horizontal empieza debajo del borde superior del lienzo.
    assert.ok(cuadrosOriginales[0].data.readUIntLE(3, 3) > 0);

    let audioCifrado;
    let audioSticker;
    await enviarStickerConSonido({
        user: { id: cuentaBot },
        logger: pino({ level: 'silent' }),
        async waUploadToServer(ruta, { mediaType }) {
            if (mediaType === 'audio') audioCifrado = await readFile(ruta);
            return { mediaUrl: `https://mmg.whatsapp.net/${mediaType}`, directPath: `/${mediaType}` };
        },
        async relayMessage(_jid, mensaje) {
            audioSticker = proto.Message.decode(proto.Message.encode(mensaje).finish())
                .audioStickerMessage.message.stickerMessage.audioMessage;
        },
    }, grupo, largo);
    assert.equal(audioSticker.seconds, 45);
    const bloque = 64 * 1024;
    const datosCifrados = audioCifrado.subarray(0, -10);
    assert.ok(datosCifrados.length > bloque);
    assert.equal(audioSticker.streamingSidecar.length, Math.ceil(datosCifrados.length / bloque) * 10);
    const { macKey } = await getMediaKeys(audioSticker.mediaKey, 'audio');
    const firmaSegundoBloque = createHmac('sha256', macKey)
        .update(datosCifrados.subarray(bloque - 16, bloque * 2)).digest().subarray(0, 10);
    assert.deepEqual(Buffer.from(audioSticker.streamingSidecar).subarray(10, 20), firmaSegundoBloque);

    const recorte = await convertirVideo(videoLargo, directorio, 20);
    assert.equal(recorte.audioSeconds, 32);
    const fotogramas = readWebpChunks(recorte.webpBuffer).filter(c => c.fourcc === 'ANMF');
    const imagenWebp = fotogramas[0].data.subarray(16);
    const encabezado = Buffer.from('RIFF0000WEBP');
    encabezado.writeUInt32LE(imagenWebp.length + 4, 4);
    const imagenPath = join(directorio, 'fotograma.webp');
    await writeFile(imagenPath, Buffer.concat([encabezado, imagenWebp]));
    const { stdout: pixel } = await ejecutar(ffmpeg, [
        '-v', 'error', '-i', imagenPath, '-frames:v', '1', '-vf', 'scale=1:1',
        '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1',
    ], { encoding: 'buffer', windowsHide: true });
    assert.ok(pixel[2] > pixel[0]);

    const { stderr } = await ejecutar(ffmpeg, [
        '-hide_banner', '-i', join(directorio, 'audio.ogg'),
        '-af', 'astats', '-f', 'null', '-',
    ], { windowsHide: true });
    const tasa = Number(/Zero crossings rate:\s*([\d.]+)/.exec(stderr)?.[1]);
    assert.ok(tasa > 0.03 && tasa < 0.04);
    await assert.rejects(convertirVideo(videoLargo, directorio, 52), /un momento más temprano/);

    const dirMudo = await mkdtemp(join(directorio, 'mudo-largo-'));
    const mudo = await convertirVideo(videoLargo, dirMudo, 0, { sinSonido: true, original: true });
    const cuadrosMudos = readWebpChunks(mudo.webpBuffer).filter(c => c.fourcc === 'ANMF');
    const msMudos = cuadrosMudos.reduce((ms, c) => ms + c.data.readUIntLE(12, 3), 0);
    assert.ok(Math.abs(msMudos - 45_000) < 150);
    assert.ok(mudo.webpBuffer.length <= 500_000);
    assert.equal(mudo.audioBuffer, undefined);
    await assert.rejects(access(join(dirMudo, 'audio.ogg')), { code: 'ENOENT' });
});

test('loop congela el último cuadro y repetir mantiene el bucle con el audio de 45 segundos', async () => {
    const video = join(directorio, 'loop.mp4');
    await ejecutar(ffmpeg, [
        '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=96x64:rate=24',
        '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000',
        '-t', '48', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', video,
    ], { windowsHide: true });

    const subidas = new Map();
    const reacciones = [];
    let sticker;
    const sock = {
        user: { id: cuentaBot },
        logger: pino({ level: 'silent' }),
        async waUploadToServer(ruta, { mediaType }) {
            subidas.set(mediaType, await readFile(ruta));
            return { mediaUrl: `https://mmg.whatsapp.net/${mediaType}`, directPath: `/${mediaType}` };
        },
        async sendMessage(_jid, contenido) {
            assert.ok(contenido.react, contenido.text);
            reacciones.push(contenido.react.text);
        },
        async relayMessage(_jid, mensaje) {
            sticker = proto.Message.decode(proto.Message.encode(mensaje).finish())
                .audioStickerMessage.message.stickerMessage;
        },
    };
    const procesar = crearProcesador(sock, {
        adminJid,
        chats: new Set([grupo]),
        descargar: (_msg, ruta) => copyFile(video, ruta),
    });
    await procesar({
        key: { remoteJid: grupo, participant: adminJid, id: 'LOOP' },
        message: { videoMessage: { caption: '/stickersonido loop 0:03' } },
    });
    assert.deepEqual(reacciones, ['⌛️', '✅']);

    async function descifrar(tipo, mediaKey) {
        const { iv, cipherKey } = await getMediaKeys(mediaKey, tipo);
        const lector = createDecipheriv('aes-256-cbc', cipherKey, iv);
        return Buffer.concat([lector.update(subidas.get(tipo).subarray(0, -10)), lector.final()]);
    }

    const webp = await descifrar('sticker', sticker.mediaKey);
    const bloques = readWebpChunks(webp);
    const cuadros = bloques.filter(c => c.fourcc === 'ANMF');
    assert.equal(bloques.find(c => c.fourcc === 'ANIM').data.readUInt16LE(4), 1);
    assert.ok(cuadros.length > 80);
    assert.ok(webp.length <= 1_250_000);
    const duracionMs = cuadros.reduce((ms, c) => ms + c.data.readUIntLE(12, 3), 0);
    const inicioUltimoMs = duracionMs - cuadros.at(-1).data.readUIntLE(12, 3);
    assert.ok(inicioUltimoMs >= 9800 && inicioUltimoMs < 10_000);
    assert.equal(duracionMs, 45_000);
    assert.equal(sticker.audioMessage.seconds, 45);

    const audio = join(directorio, 'loop.ogg');
    await writeFile(audio, await descifrar('audio', sticker.audioMessage.mediaKey));
    const { stderr } = await ejecutar(ffmpeg, [
        '-hide_banner', '-ss', '43', '-i', audio, '-t', '1', '-af', 'volumedetect', '-f', 'null', '-',
    ], { windowsHide: true });
    const volumen = Number(/mean_volume:\s*([-\d.]+) dB/.exec(stderr)?.[1]);
    assert.ok(volumen > -40);

    await procesar({
        key: { remoteJid: grupo, participant: adminJid, id: 'REPETIR' },
        message: { videoMessage: { caption: '/stickersonido repetir ciclo=7 0:03' } },
    });
    assert.deepEqual(reacciones, ['⌛️', '✅', '⌛️', '✅']);
    const webpEnBucle = await descifrar('sticker', sticker.mediaKey);
    const bloquesEnBucle = readWebpChunks(webpEnBucle);
    const cicloMs = bloquesEnBucle.filter(c => c.fourcc === 'ANMF')
        .reduce((ms, c) => ms + c.data.readUIntLE(12, 3), 0);
    assert.equal(bloquesEnBucle.find(c => c.fourcc === 'ANIM').data.readUInt16LE(4), 0);
    assert.ok(Math.abs(cicloMs - 7_000) < 100);
    assert.ok(webpEnBucle.length <= 1_250_000);
    assert.equal(sticker.audioMessage.seconds, 45);
    await writeFile(audio, await descifrar('audio', sticker.audioMessage.mediaKey));
    const { stdout: duracionAudio } = await ejecutar(ffprobe, [
        '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', audio,
    ], { windowsHide: true });
    assert.ok(Math.abs(Number(duracionAudio) - 45) < 0.1);
});

test('explica cómo adjuntar un video o corregir el inicio antes de descargar', async () => {
    const respuestas = [];
    const procesar = crearProcesador({
        async sendMessage(jid, mensaje, { quoted }) {
            assert.equal(jid, grupo);
            assert.equal(quoted.key.id, 'COMANDO');
            respuestas.push(mensaje.text);
        },
    }, {
        adminJid,
        chats: new Set([grupo]),
        descargar: async () => assert.fail('No debe descargar un video para estos comandos.'),
    });
    const comando = '/stickersonido';
    const responder = quotedMessage => ({ extendedTextMessage: { text: comando, contextInfo: { quotedMessage } } });
    const key = { remoteJid: grupo, participant: adminJid, id: 'COMANDO' };
    for (const message of [
        { conversation: comando },
        responder({ conversation: 'Hola' }),
        responder({ imageMessage: {} }),
        responder({ audioMessage: {} }),
        responder({ documentMessage: {} }),
        responder({ viewOnceMessage: { message: { videoMessage: {} } } }),
        { imageMessage: { caption: comando } },
        { documentWithCaptionMessage: { message: { documentMessage: { caption: comando } } } },
    ]) {
        await procesar({ key, message });
        assert.match(respuestas.at(-1), /^Por favor, respondé al video que querés convertir/);
    }
    for (const caption of ['/stickersonido 0:70', '/stickersonido -1:20', '/stickersonido 0:10 extra', '/stickersonido original calidad', '/stickersonido loop extra']) {
        await procesar({ key, message: { videoMessage: { caption } } });
        assert.match(respuestas.at(-1), /usá minutos y segundos/);
    }
    await procesar({ key, message: { conversation: '/stickersonidootro' } });
    assert.equal(respuestas.length, 13);
});

test('acepta enlaces de video de TikTok y conserva las mayúsculas del enlace corto', () => {
    assert.equal(enlaceTikTok('https://www.tiktok.com/@scout2015/video/6718335390845095173?lang=es')?.href,
        'https://www.tiktok.com/@scout2015/video/6718335390845095173');
    assert.equal(enlaceTikTok('https://vm.tiktok.com/ZTR45GpSF/')?.href, 'https://vm.tiktok.com/ZTR45GpSF/');
    assert.equal(enlaceTikTok('https://vt.tiktok.com/ZSH72VLNLa29P-Z8XNP/')?.hostname, 'vt.tiktok.com');
    assert.equal(enlaceTikTok('https://www.tiktok.com/t/ZTRC5xgJp')?.pathname, '/t/ZTRC5xgJp');
    assert.equal(enlaceTikTok('https://www.tiktok.com/@/video/7490134476773772562')?.pathname,
        '/@/video/7490134476773772562');
    for (const url of [
        undefined,
        'http://www.tiktok.com/@scout2015/video/1',
        'https://www.tiktok.com.ejemplo.test/@scout2015/video/1',
        'https://www.tiktok.com@ejemplo.test/@scout2015/video/1',
        'https://ejemplo.test@www.tiktok.com/@scout2015/video/1',
        'https://www.tiktok.com:9443/@scout2015/video/1',
        'https://www.tiktok.com/@scout2015',
        'https://www.tiktok.com/@scout2015/photo/1',
        'https://vm.tiktok.com/XJ/otro',
    ]) {
        assert.equal(enlaceTikTok(url), null);
    }
});

test('normaliza enlaces de publicaciones de X y Twitter', () => {
    const id = '2129294640427741636';
    assert.equal(enlaceX(`https://twitter.com/hykwparyss/status/${id}?s=46#video`)?.href,
        `https://x.com/hykwparyss/status/${id}`);
    assert.equal(enlaceX(`https://x.com/i/web/status/${id}/video/2/`)?.href,
        `https://x.com/i/web/status/${id}/video/2`);
    for (const enlace of [
        'https://x.com/hykwparyss',
        `https://x.com.ejemplo.test/hykwparyss/status/${id}`,
        `https://ejemplo.test@x.com/hykwparyss/status/${id}`,
        `http://x.com/hykwparyss/status/${id}`,
        `https://x.com:8443/hykwparyss/status/${id}`,
        `https://x.com/hykwparyss/status/${id}/photo/1`,
    ]) {
        assert.equal(enlaceX(enlace), null);
    }
});

test('normaliza enlaces públicos de Reels y publicaciones de Instagram', () => {
    assert.equal(enlaceInstagram('https://instagram.com/cuenta/reels/CDUMkliABpa/?igsh=prueba#media')?.href,
        'https://www.instagram.com/reel/CDUMkliABpa/');
    assert.equal(enlaceInstagram('https://www.instagram.com/p/BQ0eAlwhDrw/')?.pathname, '/p/BQ0eAlwhDrw/');
    for (const enlace of [
        'https://www.instagram.com/cuenta/',
        'https://www.instagram.com/stories/cuenta/123456789/',
        'https://www.instagram.com/reels/audio/123456789/',
        'https://www.instagram.com/share/reel/CDUMkliABpa/',
        'https://www.instagram.com.ejemplo.test/reel/CDUMkliABpa/',
    ]) {
        assert.equal(enlaceInstagram(enlace), null);
    }
});

test('normaliza videos y enlaces compartidos de Facebook', () => {
    const id = '1195289147628387';
    const directo = `https://www.facebook.com/watch/?v=${id}`;
    for (const enlace of [
        `https://www.facebook.com/reel/${id}/?mibextid=ejemplo`,
        `https://m.facebook.com/watch?v=${id}&ref=sharing`,
        `https://facebook.com/pagina/videos/titulo/${id}/`,
        `https://www.facebook.com/video.php?v=${id}#video`,
    ]) assert.equal(enlaceFacebook(enlace)?.href, directo);
    assert.equal(enlaceFacebook('https://fb.watch/Ab-C/?ref=share')?.href, 'https://fb.watch/Ab-C/');
    assert.equal(enlaceFacebook('https://www.facebook.com/share/r/AbC/?mibextid=ejemplo')?.href,
        'https://www.facebook.com/share/r/AbC/');
    for (const enlace of [
        `https://www.facebook.com.ejemplo.test/reel/${id}`,
        `https://usuario@www.facebook.com/reel/${id}`,
        `https://www.facebook.com:9443/reel/${id}`,
        'https://www.facebook.com/share/p/AbC/',
        'https://www.facebook.com/watch/?v=archivo',
        'https://www.facebook.com/l.php?u=https://example.com',
    ]) assert.equal(enlaceFacebook(enlace), null);
});

test('empaqueta un MP4 fragmentado conservando el video y el audio', async () => {
    const dir = await mkdtemp(join(directorio, 'ig-mp4-'));
    const fragmentado = join(dir, 'fragmentado.mp4');
    const salida = join(dir, 'listo.mp4');
    await ejecutar(ffmpeg, [
        '-v', 'error', '-i', conAudio, '-c', 'copy', '-movflags', '+frag_keyframe+empty_moov', fragmentado,
    ], { windowsHide: true });
    await empaquetarMP4(fragmentado, salida);
    const huella = async archivo => {
        const { stdout } = await ejecutar(ffmpeg, [
            '-v', 'error', '-i', archivo, '-map', '0:v:0', '-map', '0:a:0', '-c', 'copy', '-f', 'streamhash', '-',
        ], { windowsHide: true });
        return stdout;
    };
    assert.equal(await huella(salida), await huella(fragmentado));
});

test('interpreta recortes avanzados y rechaza indicaciones ambiguas', () => {
    const leer = texto => leerOpciones(texto.split(' '));
    const recorte = leer('0:04-0:11');
    assert.equal(recorte.inicio, 4);
    assert.equal(recorte.opciones.finSegundos, 11);
    const despuesDelMinuto = leer('calidad 1:02-1:14');
    assert.equal(despuesDelMinuto.inicio, 62);
    assert.equal(despuesDelMinuto.opciones.finSegundos, 74);
    const rango = leer('avanzado quiero que inicie desde el segundo 3 y termine al segundo 7 el video');
    assert.equal(rango.inicio, 3);
    assert.equal(rango.opciones.finSegundos, 7);
    const configurado = leer('configuración inicio=12 fin=20');
    assert.equal(configurado.inicio, 12);
    assert.equal(configurado.opciones.finSegundos, 20);
    const fracciones = leer('avanzado inicio=3.5 fin=11.25');
    assert.equal(fracciones.inicio, 3.5);
    assert.equal(fracciones.opciones.finSegundos, 11.25);
    assert.equal(leer('avanzado primeros diez segundos en bucle').opciones.loop, true);
    assert.equal(leer('avanzado que solo me reproduzca seis segundos').opciones.finSegundos, 6);
    assert.equal(leer('avanzado calidad máxima').opciones.maxima, true);
    assert.equal(leer('loop 0:00-0:10').opciones.finSegundos, 10);
    for (const texto of [
        'avanzado', 'avanzado inicio=7 fin=3', 'avanzado inicio=3 fin=3',
        'avanzado 0:00-0:46', 'avanzado del segundo 3 al 7 y audio de 2 segundos',
        'avanzado primeros 8 segundos fin=10', 'avanzado inicio=3 fin=7 audio=2',
        'avanzado recortá por ahí',
    ]) {
        assert.equal(leer(texto), null, texto);
    }
});

test('sincroniza el audio con los recortes de 4, 6 y 10 segundos', async () => {
    const dir = await mkdtemp(join(directorio, 'cortes-'));
    const fuente = join(dir, 'fuente.mp4');
    await ejecutar(ffmpeg, [
        '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=96x54:rate=24',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
        '-t', '12', '-c:v', 'mpeg4', '-c:a', 'aac', fuente,
    ], { windowsHide: true });
    for (const [comando, animacion, audio, repeticiones] of [
        ['avanzado desde el segundo 3 y termine al segundo 7', 4, 4, 0],
        ['máxima', 6, 6, 0],
        ['avanzado primeros 10 segundos en bucle', 10, 10, 0],
        ['loop 0:00-0:10', 10, 10, 1],
    ]) {
        const { inicio, opciones } = leerOpciones(comando.split(' '));
        const medios = await convertirVideo(fuente, dir, inicio, opciones);
        assert.equal(medios.audioSeconds, audio, comando);
        const { stdout } = await ejecutar(ffprobe, [
            '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(dir, 'audio.ogg'),
        ], { windowsHide: true });
        assert.ok(Math.abs(Number(stdout) - audio) < 0.03, comando);
        const bloques = readWebpChunks(medios.webpBuffer);
        const cuadros = bloques.filter(bloque => bloque.fourcc === 'ANMF');
        const duracionMs = cuadros.reduce((total, cuadro) => total + cuadro.data.readUIntLE(12, 3), 0);
        assert.ok(Math.abs(animacion * 1000 - duracionMs) < 100, comando);
        assert.equal(bloques.find(bloque => bloque.fourcc === 'ANIM').data.readUInt16LE(4), repeticiones, comando);
    }
});

test('convierte enlaces explícitos de TikTok y X con sonido y pide origen si falta', async () => {
    const solicitudes = [];
    const descargas = [];
    const avisos = [];
    const otroGrupo = '123456789012345679@g.us';
    const enlace = 'https://vt.tiktok.com/ZShoQLQwM/';
    const otro = 'https://www.tiktok.com/@scout2015/video/6718335390845095173';
    const x = 'https://x.com/ejemplo/status/2130737302947385655/video/1?s=46';
    const procesar = crearProcesador({
        user: { id: cuentaBot },
        logger: pino({ level: 'silent' }),
        async waUploadToServer(_ruta, { mediaType }) {
            return { mediaUrl: `https://mmg.whatsapp.net/${mediaType}`, directPath: `/${mediaType}` };
        },
        async sendMessage(_jid, mensaje) {
            if (mensaje.text) avisos.push(mensaje.text);
        },
        async relayMessage(_jid, mensaje) {
            const sticker = proto.Message.decode(proto.Message.encode(mensaje).finish())
                .audioStickerMessage.message.stickerMessage;
            solicitudes.push([sticker.contextInfo.stanzaId, sticker.audioMessage.seconds]);
        },
    }, {
        adminJid,
        chats: new Set([grupo, otroGrupo]),
        async descargar(_, archivo) {
            descargas.push('video');
            await copyFile(conAudio, archivo);
        },
        async descargarEnlace(url, archivo) {
            descargas.push(url);
            await copyFile(conAudio, archivo);
        },
    });
    const key = { remoteJid: grupo, participant: adminJid };
    const enviar = (id, message, cambios) => procesar({ key: { ...key, id, ...cambios }, message });
    await enviar('PEGADO', { extendedTextMessage: { text: `${enlace}\n/stickersonido loop 0:00-0:02` } });
    await enviar('OTRO_USUARIO', { conversation: '/stickersonido maxima' }, { participant: '15550000003@s.whatsapp.net' });
    await enviar('OTRO_GRUPO', { conversation: '/stickersonido maxima' }, { remoteJid: otroGrupo });
    await enviar('VACIO', { conversation: '/stickersonido avanzado' });
    await enviar('INVERTIDO', { conversation: `/stickersonido avanzado desde el segundo 4 hasta el segundo 2 ${enlace}` });
    await enviar('SEPARADO', { conversation: '/stickersonido avanzado primeros tres segundos en bucle' });
    await enviar('SIN_COMANDO', { editedMessage: { message: { conversation: otro } } });
    await enviar('PEGADO', {
        editedMessage: { message: { extendedTextMessage: { text: `${otro}\n/stickersonido avanzado del segundo 1 al 5` } } },
    });
    await enviar('VIDEO', { videoMessage: { caption: '/stickersonido avanzado del segundo 1 al 3' } });
    await enviar('X_DIRECTO', { extendedTextMessage: { text: `${x}\n/stickersonido repetir 0:01-0:04` } });
    await enviar('SIN_REFERENCIA', { conversation: '/stickersonido' });
    await enviar('X_CITADO', { extendedTextMessage: {
        text: '/stickersonido 0:00-0:02',
        contextInfo: { stanzaId: 'X_DIRECTO', quotedMessage: { conversation: x } },
    } });
    assert.deepEqual(descargas, [enlace, otro, 'video', enlaceX(x).href, enlaceX(x).href]);
    assert.deepEqual(solicitudes, [['PEGADO', 2], ['PEGADO', 4], ['VIDEO', 2], ['X_DIRECTO', 3], ['X_CITADO', 2]]);
    assert.equal(avisos.length, 5);
    assert.ok(avisos.slice(0, 2).every(aviso => aviso.startsWith('Por favor, respondé al video')));
    assert.match(avisos[2], /El final debe ir después del inicio/);
    assert.ok(avisos.slice(3).every(aviso => aviso.includes('junto al comando o responder al enlace')));
});

test('/sticker entrega un sticker mudo de TikTok, X y videos adjuntos', async () => {
    const eventos = [];
    const enlace = 'https://vt.tiktok.com/ZShoQLQwM/';
    const x = 'https://x.com/ejemplo/status/2130737302947385655/video/1';
    const key = { remoteJid: grupo, participant: adminJid };
    const procesar = crearProcesador({
        user: { id: cuentaBot },
        logger: pino({ level: 'silent' }),
        async sendMessage(jid, contenido, opciones) {
            assert.equal(jid, grupo);
            if (!contenido.sticker) {
                eventos.push(contenido.react?.text ?? contenido.text);
                return;
            }
            assert.equal(contenido.isAnimated, true);
            assert.ok(contenido.sticker.length <= 500_000);
            const imagen = parseWebpInfo(contenido.sticker);
            assert.deepEqual([imagen.width, imagen.height, imagen.isAnimated], [512, 512, true]);
            assert.equal(extractWhatsAppExifMeta(contenido.sticker)['sticker-pack-publisher'], 'ZtwoM');
            const { message } = await generateWAMessage(jid, contenido, {
                userJid: cuentaBot,
                quoted: opciones.quoted,
                logger: pino({ level: 'silent' }),
                async upload(_ruta, { mediaType }) {
                    assert.equal(mediaType, 'sticker');
                    return { mediaUrl: 'https://mmg.whatsapp.net/sticker', directPath: '/sticker' };
                },
            });
            assert.equal(message.stickerMessage.isAnimated, true);
            // Baileys 7.2 puede devolver null para campos ausentes. Comprobar el mensaje serializado.
            const enviado = proto.Message.decode(proto.Message.encode(message).finish());
            assert.ok(enviado.stickerMessage.audioMessage == null);
            assert.ok(enviado.audioStickerMessage == null);
            const cuadros = readWebpChunks(contenido.sticker).filter(c => c.fourcc === 'ANMF');
            const ms = cuadros.reduce((total, cuadro) => total + cuadro.data.readUIntLE(12, 3), 0);
            eventos.push([message.stickerMessage.contextInfo.stanzaId, Math.round(ms / 1000)]);
        },
    }, {
        adminJid,
        chats: new Set([grupo]),
        async descargar(msg, archivo) {
            assert.equal(msg.key.id, 'CITADO');
            await copyFile(sinAudio, archivo);
        },
        async descargarEnlace(url, archivo, opciones) {
            assert.ok([enlace, x].includes(url));
            assert.equal(opciones.sinSonido, true);
            await copyFile(conAudio, archivo);
        },
    });
    await procesar({
        key: { ...key, id: 'TIKTOK' },
        message: { conversation: `${enlace}\n/STICKER avanzado primeros 4 segundos en bucle` },
    });
    await procesar({
        key: { ...key, id: 'VIDEO' },
        message: { extendedTextMessage: {
            text: '/sticker 0:01-0:04',
            contextInfo: { stanzaId: 'CITADO', participant: cuentaBot, quotedMessage: { videoMessage: {} } },
        } },
    });
    await procesar({
        key: { ...key, id: 'OPCIONES_AUDIO' },
        message: { conversation: `/sticker avanzado audio=2 ${enlace}` },
    });
    assert.deepEqual(eventos.slice(0, 6), ['⌛️', ['TIKTOK', 4], '✅', '⌛️', ['VIDEO', 3], '✅']);
    assert.match(eventos.at(6), /\/sticker avanzado inicio=12 fin=20/);
    assert.equal(eventos.length, 7);
    await procesar({
        key: { ...key, id: 'X' },
        message: { conversation: `/sticker 0:00-0:02 ${x}` },
    });
    assert.deepEqual(eventos.slice(7), ['⌛️', ['X', 2], '✅']);
});

test('solo descarga la foto citada, conserva su proporción y elimina temporales incluso si falla', async () => {
    const origen = join(directorio, 'foto-chat.jpg');
    await ejecutar(ffmpeg, ['-v', 'error', '-i', sinAudio, '-frames:v', '1', origen], { windowsHide: true });
    const salidas = [];
    const descargas = [];
    const enlaces = [];
    const procesar = crearProcesador({
        async sendMessage(jid, datos) {
            assert.equal(jid, grupo);
            if (!datos.react) salidas.push(datos);
        },
    }, {
        adminJid, chats: new Set([grupo]),
        async descargarFoto(msg, archivo) {
            descargas.push({ id: msg.key.id, archivo });
            assert.equal(msg.key.participant, cuentaBot);
            assert.equal(msg.message.imageMessage.mimetype, 'image/jpeg');
            await copyFile(origen, archivo);
            if (msg.key.id === 'ERROR') throw new ErrorDeVideo('Descarga interrumpida.');
        },
        async descargarEnlace(url) { enlaces.push(url); },
    });
    const enviar = (message, remoteJid = grupo) => procesar({ key: { remoteJid, participant: adminJid, id: 'ORDEN' }, message });
    const foto = { imageMessage: { mimetype: 'image/jpeg' } };
    const citar = (quotedMessage, text = '/sticker', stanzaId = 'FOTO') => ({ extendedTextMessage: {
        text, contextInfo: { stanzaId, participant: cuentaBot, quotedMessage },
    } });
    await enviar({ conversation: 'https://x.com/ejemplo/status/12345' });
    await enviar(foto);
    await enviar(citar(foto), '999999999999999999@g.us');
    assert.deepEqual(salidas, []);
    await enviar({ imageMessage: { caption: '/sticker' } });
    await enviar(citar({ imageMessage: { viewOnce: true } }));
    await enviar(citar({ viewOnceMessageV2: { message: foto } }));
    await enviar(citar(foto, '/sticker 0:02'));
    assert.deepEqual(descargas, []);
    assert.deepEqual(enlaces, []);
    await enviar(citar({ ephemeralMessage: { message: foto } }));
    await enviar(citar(foto, '/stickersonido'));
    await enviar(citar(foto, '/sticker', 'ERROR'));
    assert.equal(salidas.at(-1).text, 'Descarga interrumpida.');
    assert.deepEqual(descargas.map(d => d.id), ['FOTO', 'FOTO', 'ERROR']);
    for (const { archivo } of descargas) await assert.rejects(access(archivo), { code: 'ENOENT' });
    const stickers = salidas.filter(d => d.sticker);
    assert.equal(stickers.length, 2);
    for (const { sticker, isAnimated } of stickers) {
        const info = parseWebpInfo(sticker);
        assert.deepEqual([info.width, info.height, isAnimated, info.isAnimated], [512, 512, false, false]);
        assert.ok(sticker.length <= 100_000);
    }
    const fijo = join(directorio, 'foto-chat.webp');
    await writeFile(fijo, stickers[0].sticker);
    const { stdout } = await ejecutar(ffmpeg, ['-v', 'error', '-i', fijo, '-vf', 'alphaextract',
        '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1'], { encoding: 'buffer', windowsHide: true });
    assert.equal(stdout.filter(alpha => alpha === 255).length, 512 * 288);
    assert.equal(stdout[0], 0);
});

test('descifra una foto de WhatsApp citada y rechaza imágenes pesadas antes de descargarlas', async t => {
    const url = 'https://mmg.whatsapp.net/prueba-foto';
    const logger = pino({ level: 'silent' });
    let cifrado;
    const { stdout: imagen } = await ejecutar(ffmpeg, ['-v', 'error', '-i', sinAudio,
        '-frames:v', '1', '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1'], { encoding: 'buffer', windowsHide: true });
    const { imageMessage } = await prepareWAMessageMedia({
        image: imagen, mimetype: 'image/jpeg', jpegThumbnail: imagen,
    }, {
        logger,
        async upload(ruta) {
            cifrado = await readFile(ruta);
            return { mediaUrl: url, directPath: '/prueba-foto' };
        },
    });
    const red = t.mock.method(globalThis, 'fetch', async destino => {
        assert.equal(destino, url);
        return new Response(cifrado);
    });
    const salidas = [];
    const procesar = crearProcesador({
        logger,
        async sendMessage(_jid, datos) { if (!datos.react) salidas.push(datos); },
    }, { adminJid, chats: new Set([grupo]) });
    const convertir = foto => procesar({
        key: { remoteJid: grupo, participant: adminJid, id: 'ORDEN' },
        message: { extendedTextMessage: { text: '/sticker', contextInfo: {
            stanzaId: 'FOTO', participant: adminJid, quotedMessage: { imageMessage: foto },
        } } },
    });
    await convertir({ ...imageMessage, fileLength: 26 * 1024 * 1024 });
    assert.match(salidas[0].text, /25 MB/);
    assert.equal(red.mock.callCount(), 0);
    await convertir(imageMessage);
    assert.equal(red.mock.callCount(), 1);
    assert.equal(parseWebpInfo(salidas[1].sticker).isAnimated, false);
});

test('X, Instagram y Facebook entregan animaciones sin audio con ambos comandos, sin cambiar TikTok', async () => {
    const enlaces = ['https://x.com/ejemplo/status/12345', 'https://www.instagram.com/reel/ABCDE/',
        'https://www.facebook.com/watch/?v=12345'];
    const salidas = [];
    const procesar = crearProcesador({
        async sendMessage(_jid, datos) { if (!datos.react) salidas.push(datos); },
    }, {
        adminJid, chats: new Set([grupo]),
        async descargarEnlace(_url, archivo) { await copyFile(sinAudio, archivo); },
    });
    const enviar = message => procesar({ key: { remoteJid: grupo, participant: adminJid, id: 'ORDEN' }, message });
    for (const enlace of enlaces) {
        await enviar({ conversation: enlace });
        await enviar({ conversation: `/sticker 0:00-0:01 ${enlace}` });
        await enviar({ extendedTextMessage: { text: '/stickersonido 0:00-0:01',
            contextInfo: { stanzaId: 'URL', quotedMessage: { conversation: enlace } } } });
    }
    assert.equal(salidas.length, 6);
    for (const { sticker, isAnimated } of salidas) {
        assert.equal(isAnimated, true);
        assert.ok(sticker.length <= 500_000);
        const bloques = readWebpChunks(sticker);
        assert.ok(bloques.filter(c => c.fourcc === 'ANMF').length > 1);
        assert.equal(bloques.find(c => c.fourcc === 'ANIM').data.readUInt16LE(4), 0);
    }
    await enviar({ conversation: 'https://vt.tiktok.com/ZShoQLQwM/' });
    assert.match(salidas.at(-1).text, /no tiene una pista de audio/);
});

test('Instagram distingue una publicación sin video de una restricción de acceso', () => {
    assert.match(mensajeErrorInstagram('ERROR: [Instagram] id: There is no video in this post'), /no contiene un video/);
    assert.match(mensajeErrorInstagram("ERROR: [Instagram] id: This content isn't available to everyone: It can't be seen by certain audiences."), /restringe el acceso/);
    assert.match(mensajeErrorInstagram('Requested format is not available'), /No pude obtener el video/);
});

test('acepta una foto de la publicación pública correcta y de un CDN de Instagram', () => {
    const publicacion = new URL('https://www.instagram.com/p/ABC12345678/');
    const foto = 'https://scontent.cdninstagram.com/v/foto.jpg?a=1&amp;b=2';
    const meta = `<meta property="og:type" content="article"><meta content="${publicacion.href}" property="og:url">`;
    const etiquetaFoto = `<meta property="og:image" content="${foto}">`;
    assert.equal(urlFotoPublicaInstagram(meta + etiquetaFoto, publicacion)?.href, foto.replace('&amp;', '&'));
    assert.equal(urlFotoPublicaInstagram(etiquetaFoto, publicacion), null);
    assert.equal(urlFotoPublicaInstagram(meta + etiquetaFoto.replace('cdninstagram.com', 'cdninstagram.com.example.test'), publicacion), null);
    assert.equal(urlFotoPublicaInstagram(meta + etiquetaFoto + '<meta property="og:video" content="video">', publicacion), null);
});

test('prefiere la foto pública completa de Instagram a una vista previa cuadrada', () => {
    const publicacion = new URL('https://www.instagram.com/p/ABC12345678/');
    const completa = 'https://instagram.fsal14-1.fna.fbcdn.net/v/foto.jpg?stp=dst-jpg_e35_tt6';
    const media = {
        code: 'ABC12345678', media_type: 1, original_width: 1152, original_height: 928,
        image_versions2: { candidates: [
            { url: 'https://scontent.cdninstagram.com/v/foto.jpg?stp=c185.0.557.556a_dst-jpg' },
            { url: 'https://scontent.cdninstagram.com/v/foto.jpg', width: 640, height: 640 },
            { url: 'https://instagram.fsal14-1.fna.fbcdn.net.example.test/v/foto.jpg' },
            { url: completa },
        ] },
    };
    const datos = entrada => ({ data: { xig_polaris_media: { if_not_gated_logged_out: entrada } } });
    assert.equal(urlFotoCompletaInstagram(datos(media), publicacion)?.href, completa);
    assert.equal(urlFotoCompletaInstagram(datos({ ...media, code: 'OTRA_FOTO' }), publicacion), null);
    assert.equal(urlFotoCompletaInstagram(datos(null), publicacion), null);
    assert.equal(urlFotoCompletaInstagram(datos({
        ...media, image_versions2: { candidates: media.image_versions2.candidates.slice(0, 3) },
    }), publicacion), null);
});

test('recupera la foto completa desde los datos públicos de la página cuando falta el JSON separado', () => {
    const publicacion = new URL('https://www.instagram.com/p/ABC12345678/');
    const completa = 'https://instagram.fsal14-1.fna.fbcdn.net/v/foto.jpg?stp=dst-jpg_e35_tt6';
    const media = {
        code: 'ABC12345678', media_type: 1, original_width: 1152, original_height: 928,
        image_versions2: { candidates: [{ url: completa }] },
    };
    const bloque = post => `<script type="application/json" data-sjs>${JSON.stringify({
        require: [{ __bbox: { result: { data: { xig_polaris_media: post } } } }],
    })}</script>`;
    assert.equal(urlFotoCompletaEnHtmlInstagram(bloque({ if_not_gated_logged_out: media }), publicacion)?.href, completa);
    assert.equal(urlFotoCompletaEnHtmlInstagram(bloque({ if_not_gated_logged_out: { ...media, code: 'OTRA_FOTO' } }), publicacion), null);
    assert.equal(urlFotoCompletaEnHtmlInstagram(bloque({ if_not_gated_logged_out: media, gating_ruling: 'RESTRICTED' }), publicacion), null);
});

test('entrega fotos públicas de Instagram como imagen, documento o sticker fijo', async () => {
    const enlace = 'https://www.instagram.com/p/ABC12345678/';
    const original = join(directorio, 'foto-instagram.jpg');
    await ejecutar(ffmpeg, ['-v', 'error', '-i', sinAudio, '-frames:v', '1', original], { windowsHide: true });
    const bytes = await readFile(original);
    const entregas = [];
    const rutas = [];
    const procesar = crearProcesador({
        user: { id: cuentaBot },
        logger: pino({ level: 'silent' }),
        async sendMessage(jid, contenido, opciones) {
            if (contenido.react) return;
            assert.equal(jid, grupo);
            if (contenido.sticker) {
                const { width, height, isAnimated } = parseWebpInfo(contenido.sticker);
                assert.deepEqual([width, height, isAnimated, contenido.isAnimated], [512, 512, false, false]);
                assert.ok(contenido.sticker.length <= 100_000);
                entregas.push([opciones.quoted.key.id, 'sticker fijo']);
                return;
            }
            assert.equal(contenido.mimetype, 'image/jpeg');
            assert.match(contenido.caption, /solo entregó la foto/);
            const ruta = contenido.image?.url ?? contenido.document.url;
            assert.deepEqual(await readFile(ruta), bytes);
            entregas.push([opciones.quoted.key.id, contenido.fileName]);
        },
    }, {
        adminJid, chats: new Set([grupo]),
        async descargarEnlace(url, archivo, opciones) {
            assert.equal(url, enlace);
            assert.notEqual(opciones.paraEnviar, opciones.sinSonido);
            const ruta = `${archivo}.jpg`;
            rutas.push(ruta);
            await copyFile(original, ruta);
            return { foto: { url: ruta, mimetype: 'image/jpeg', fileName: 'Instagram.jpg' } };
        },
    });
    for (const [id, orden] of [['IMAGEN', '/descargar'], ['ARCHIVO', '/descargar original'], ['STICKER', '/sticker']]) {
        await procesar({
            key: { remoteJid: grupo, participant: adminJid, id },
            message: { conversation: `${enlace}\n${orden}` },
        });
    }
    assert.deepEqual(entregas, [['IMAGEN', undefined], ['ARCHIVO', 'Instagram.jpg'], ['STICKER', 'sticker fijo']]);
    for (const ruta of rutas) await assert.rejects(access(ruta), { code: 'ENOENT' });
});

test('une la foto de Instagram con el fragmento de audio citado para enviar MP4 o sticker', async t => {
    const enlace = 'https://www.instagram.com/p/ABC12345678/';
    const imagen = join(directorio, 'foto-con-fragmento.jpg');
    const audio = join(directorio, 'fragmento.wav');
    await ejecutar(ffmpeg, ['-v', 'error', '-i', sinAudio, '-frames:v', '1', imagen], { windowsHide: true });
    await ejecutar(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=600:duration=2', audio], { windowsHide: true });
    const logger = pino({ level: 'silent' });
    const url = 'https://mmg.whatsapp.net/prueba-fragmento';
    let cifrado;
    const citado = await prepareWAMessageMedia({
        document: await readFile(audio), mimetype: 'audio/wav', fileName: 'fragmento.wav',
    }, {
        logger,
        async upload(ruta) {
            cifrado = await readFile(ruta);
            return { mediaUrl: url, directPath: '/prueba-fragmento' };
        },
    });
    const red = t.mock.method(globalThis, 'fetch', async direccion => {
        assert.equal(direccion, url);
        return new Response(cifrado);
    });
    const entregas = [];
    const opcionesDescarga = [];
    let mp4;
    const procesar = crearProcesador({
        user: { id: cuentaBot }, logger,
        async waUploadToServer(_ruta, { mediaType }) {
            return { mediaUrl: `https://mmg.whatsapp.net/${mediaType}`, directPath: `/${mediaType}` };
        },
        async sendMessage(_jid, contenido) {
            if (contenido.text) assert.fail(contenido.text);
            if (!contenido.video) return;
            const { stdout } = await ejecutar(ffprobe, [
                '-v', 'error', '-show_entries', 'stream=codec_name:format=duration', '-of', 'json', contenido.video.url,
            ], { windowsHide: true });
            mp4 = JSON.parse(stdout);
            entregas.push('MP4');
        },
        async relayMessage(_jid, contenido) {
            const sticker = proto.Message.decode(proto.Message.encode(contenido).finish())
                .audioStickerMessage.message.stickerMessage;
            entregas.push(sticker.audioMessage.seconds);
        },
    }, {
        adminJid, chats: new Set([grupo]),
        async descargarEnlace(origen, _archivo, opciones) {
            assert.equal(origen, enlace);
            opcionesDescarga.push(opciones);
            return { foto: { url: imagen, mimetype: 'image/jpeg', fileName: 'Instagram.jpg' } };
        },
    });
    for (const [id, comando] of [['VIDEO', '/descargar'], ['STICKER', '/stickersonido']]) {
        await procesar({
            key: { remoteJid: grupo, participant: adminJid, id },
            message: { extendedTextMessage: {
                text: `${enlace}\n${comando}`,
                contextInfo: { stanzaId: 'FRAGMENTO', participant: adminJid, quotedMessage: citado },
            } },
        });
    }
    assert.deepEqual(opcionesDescarga.map(opciones => [opciones.paraEnviar, opciones.permitirFoto]), [[true, true], [false, true]]);
    // Verificá fuera de sendMessage para que el bot no capture los errores de la prueba.
    assert.deepEqual(entregas, ['MP4', 2]);
    assert.deepEqual(mp4.streams.map(({ codec_name }) => codec_name), ['h264', 'aac']);
    assert.ok(Math.abs(Number(mp4.format.duration) - 2) < 0.15, 'Duración del MP4 en segundos: ' + mp4.format.duration);
    assert.equal(red.mock.callCount(), 2);
});

test('convierte videos de Instagram en stickers mudos y con audio solo al pedirlos', async () => {
    const reel = 'https://www.instagram.com/reel/CDUMkliABpa/';
    const descargas = [];
    const entregas = [];
    const procesar = crearProcesador({
        user: { id: cuentaBot },
        logger: pino({ level: 'silent' }),
        async waUploadToServer(_ruta, { mediaType }) {
            return { mediaUrl: `https://mmg.whatsapp.net/${mediaType}`, directPath: `/${mediaType}` };
        },
        async sendMessage(_jid, contenido) {
            if (contenido.sticker) entregas.push(parseWebpInfo(contenido.sticker).isAnimated);
            if (contenido.text) assert.fail(contenido.text);
        },
        async relayMessage(_jid, contenido) {
            const sticker = proto.Message.decode(proto.Message.encode(contenido).finish())
                .audioStickerMessage.message.stickerMessage;
            entregas.push(sticker.audioMessage.seconds);
        },
    }, {
        adminJid, chats: new Set([grupo]),
        async descargarEnlace(url, archivo, opciones) {
            assert.equal(url, reel);
            assert.equal(opciones.paraEnviar, false);
            descargas.push(opciones.sinSonido);
            await copyFile(conAudio, archivo);
        },
    });
    const enviar = (id, message) => procesar({ key: { remoteJid: grupo, participant: adminJid, id }, message });
    await enviar('IG_SOLO', { conversation: reel });
    assert.deepEqual(descargas, []);
    await enviar('IG_MUDO', { conversation: `${reel}\n/sticker 0:01-0:03` });
    await enviar('IG_SONIDO', { extendedTextMessage: {
        text: '/stickersonido 0:01-0:03',
        contextInfo: { stanzaId: 'IG_SOLO', quotedMessage: { conversation: reel } },
    } });
    assert.deepEqual(descargas, [true, false]);
    assert.deepEqual(entregas, [true, 2]);
});

test('Facebook acepta los cuatro comandos y espera una orden cuando se pega solo el enlace', async () => {
    const reel = 'https://www.facebook.com/reel/1195289147628387/?ref=share';
    const directo = 'https://www.facebook.com/watch/?v=1195289147628387';
    const solicitudes = [];
    const envios = [];
    const temporales = [];
    const procesar = crearProcesador({
        user: { id: cuentaBot },
        logger: pino({ level: 'silent' }),
        async waUploadToServer(_ruta, { mediaType }) {
            return { mediaUrl: `https://mmg.whatsapp.net/${mediaType}`, directPath: `/${mediaType}` };
        },
        async sendMessage(_jid, contenido) {
            if (contenido.video) envios.push(contenido.mimetype);
            if (contenido.document) envios.push(contenido.fileName);
            if (contenido.sticker) envios.push(parseWebpInfo(contenido.sticker).isAnimated);
            if (contenido.text) assert.fail(contenido.text);
        },
        async relayMessage(_jid, contenido) {
            const sticker = proto.Message.decode(proto.Message.encode(contenido).finish())
                .audioStickerMessage.message.stickerMessage;
            envios.push(sticker.audioMessage.seconds);
        },
    }, {
        adminJid, chats: new Set([grupo]),
        async descargarEnlace(url, archivo, { paraEnviar, original, sinSonido }) {
            assert.equal(url, directo);
            solicitudes.push([paraEnviar, original, sinSonido]);
            temporales.push(archivo);
            await copyFile(conAudio, archivo);
        },
    });
    const enviar = (id, message) => procesar({ key: { remoteJid: grupo, participant: adminJid, id }, message });
    await enviar('FB_SOLO', { conversation: reel });
    assert.deepEqual(solicitudes, []);
    await enviar('FB_DESCARGA', { extendedTextMessage: {
        text: '/descargar', contextInfo: { stanzaId: 'FB_SOLO', quotedMessage: { conversation: reel } },
    } });
    await enviar('FB_ORIGINAL', { conversation: `/descargar original ${reel}` });
    await enviar('FB_MUDO', { conversation: `${reel}\n/sticker 0:01-0:03` });
    await enviar('FB_AUDIO', { conversation: `/stickersonido 0:01-0:03 ${reel}` });
    assert.deepEqual(solicitudes, [[true, false, false], [true, true, false], [false, false, true], [false, false, false]]);
    assert.deepEqual(envios, ['video/mp4', 'Facebook.mp4', true, 2]);
    for (const archivo of temporales) await assert.rejects(access(archivo), { code: 'ENOENT' });
});

test('/descargar manda el MP4 completo de TikTok, X o Instagram al grupo de WhatsApp', async () => {
    const dir = await mkdtemp(join(directorio, 'descarga-completa-'));
    const original = join(dir, 'original.mp4');
    await ejecutar(ffmpeg, [
        '-v', 'error', '-f', 'lavfi', '-i', 'color=teal:size=144x96:rate=24',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
        '-t', '51', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', original,
    ], { windowsHide: true });
    const bytesOriginales = await readFile(original);
    const enlace = 'https://vt.tiktok.com/ZShoQLQwM/';
    const enlaceTwitter = 'https://twitter.com/hykwparyss/status/2129294640427741636?s=46';
    const enlaceNormalizado = enlaceX(enlaceTwitter).href;
    const reel = 'https://www.instagram.com/reel/CDUMkliABpa/';
    const chats = new Set();
    const eventos = [];
    const archivos = [];
    const procesar = crearProcesador({
        user: { id: cuentaBot },
        logger: pino({ level: 'silent' }),
        async sendMessage(jid, contenido, opciones) {
            assert.equal(jid, grupo);
            if (!contenido.video) {
                eventos.push(contenido.react?.text ?? contenido.text);
                return;
            }
            assert.equal(contenido.mimetype, 'video/mp4');
            assert.equal(contenido.seconds, 51);
            assert.equal(contenido.jpegThumbnail.readUInt16BE(0), 0xffd8);
            assert.deepEqual(await readFile(contenido.video.url), bytesOriginales);
            archivos.push(contenido.video.url);

            let cifrado;
            const { message } = await generateWAMessage(jid, contenido, {
                userJid: cuentaBot,
                quoted: opciones.quoted,
                logger: pino({ level: 'silent' }),
                async upload(ruta, { mediaType }) {
                    assert.equal(mediaType, 'video');
                    cifrado = await readFile(ruta);
                    return { mediaUrl: 'https://mmg.whatsapp.net/video', directPath: '/video' };
                },
            });
            const video = message.videoMessage;
            assert.equal(video.mimetype, 'video/mp4');
            assert.equal(video.seconds, 51);
            assert.equal(Number(video.fileLength), bytesOriginales.length);
            const { iv, cipherKey } = await getMediaKeys(video.mediaKey, 'video');
            const lector = createDecipheriv('aes-256-cbc', cipherKey, iv);
            assert.deepEqual(Buffer.concat([lector.update(cifrado.subarray(0, -10)), lector.final()]), bytesOriginales);
            eventos.push(video.contextInfo.stanzaId);
        },
    }, {
        adminJid,
        chats,
        descargar: async () => assert.fail('Debe usar el enlace público.'),
        async descargarEnlace(url, archivo, opciones) {
            assert.ok([enlace, enlaceNormalizado, reel].includes(url));
            assert.equal(opciones.paraEnviar, true);
            await copyFile(original, archivo);
        },
    });
    const key = { remoteJid: grupo, participant: adminJid };
    const solicitar = (id, message) => procesar({ key: { ...key, id }, message });

    await solicitar('DESACTIVADO', { conversation: `/descargar ${enlace}` });
    assert.deepEqual(eventos, []);
    chats.add(grupo);
    await solicitar('INVALIDO', { conversation: '/descargar https://example.com/video.mp4' });
    await solicitar('ENLACE', { conversation: `${enlace}\n/DESCARGAR` });
    await solicitar('RECORTE', { conversation: `/descargar 0:00-0:10 ${enlace}` });
    await solicitar('CITADO', { extendedTextMessage: {
        text: '/descargar',
        contextInfo: { stanzaId: 'TIKTOK', quotedMessage: { conversation: enlace } },
    } });
    assert.equal(eventos.length, 8);
    assert.match(eventos[0], /enlace público de TikTok/);
    assert.deepEqual(eventos.slice(1, 4), ['⌛️', 'ENLACE', '✅']);
    assert.match(eventos[4], /enlace público de TikTok/);
    assert.deepEqual(eventos.slice(5), ['⌛️', 'CITADO', '✅']);
    await solicitar('X_SOLO', { conversation: enlaceTwitter });
    assert.equal(eventos.length, 8);
    await solicitar('X_ULTIMO', { conversation: '/descargar' });
    await solicitar('X_CITADO', { extendedTextMessage: {
        text: '/descargar',
        contextInfo: { stanzaId: 'X_SOLO', quotedMessage: { conversation: enlaceTwitter } },
    } });
    assert.deepEqual(eventos.slice(8), ['⌛️', 'X_ULTIMO', '✅', '⌛️', 'X_CITADO', '✅']);
    const cantidad = eventos.length;
    await solicitar('IG_SOLO', { conversation: reel });
    assert.equal(eventos.length, cantidad);
    await solicitar('IG_PEDIDO', { conversation: `${reel}?igsh=ejemplo\n/descargar` });
    assert.deepEqual(eventos.slice(cantidad), ['⌛️', 'IG_PEDIDO', '✅']);
    for (const archivo of archivos) await assert.rejects(access(archivo), { code: 'ENOENT' });
});

test('/descargar original manda videos mayores de 25 MB como documento sin cambiar el MP4', async () => {
    const dir = await mkdtemp(join(directorio, 'descarga-original-'));
    const original = join(dir, 'original.mp4');
    await ejecutar(ffmpeg, [
        '-v', 'error', '-f', 'lavfi', '-i', 'color=blue:size=144x96:rate=24',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
        '-t', '170', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', original,
    ], { windowsHide: true });
    const tamano = 26 * 1024 * 1024;
    const inicioCaja = (await stat(original)).size;
    const caja = Buffer.alloc(8);
    caja.writeUInt32BE(tamano - inicioCaja);
    caja.write('free', 4);
    const descriptor = await open(original, 'r+');
    try {
        await descriptor.write(caja, 0, caja.length, inicioCaja);
        await descriptor.truncate(tamano);
    } finally {
        await descriptor.close();
    }
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(original)) hash.update(chunk);
    const shaOriginal = hash.digest();

    const enlace = 'https://vt.tiktok.com/ZShoQLQwM/';
    const enlaceDeX = 'https://x.com/hykwparyss/status/2129294640427741636';
    const reel = 'https://www.instagram.com/reel/CDUMkliABpa/';
    const nombres = { ORIGINAL: 'TikTok.mp4', ORIGINAL_X: 'X.mp4', ORIGINAL_IG: 'Instagram.mp4' };
    const eventos = [];
    let archivoEnviado;
    const procesar = crearProcesador({
        user: { id: cuentaBot },
        logger: pino({ level: 'silent' }),
        async sendMessage(jid, contenido, opciones) {
            assert.equal(jid, grupo);
            if (!contenido.document) {
                eventos.push(contenido.react?.text ?? contenido.text);
                return;
            }
            archivoEnviado = contenido.document.url;
            const { message } = await generateWAMessage(jid, contenido, {
                userJid: cuentaBot,
                quoted: opciones.quoted,
                logger: pino({ level: 'silent' }),
                async upload(ruta, { mediaType }) {
                    assert.equal(mediaType, 'document');
                    assert.ok((await stat(ruta)).size > tamano);
                    return { mediaUrl: 'https://mmg.whatsapp.net/document', directPath: '/document' };
                },
            });
            const documento = message.documentMessage;
            assert.equal(documento.mimetype, 'video/mp4');
            assert.equal(documento.fileName, nombres[opciones.quoted.key.id]);
            assert.equal(documento.contextInfo.stanzaId, opciones.quoted.key.id);
            assert.equal(Number(documento.fileLength), tamano);
            assert.deepEqual(Buffer.from(documento.fileSha256), shaOriginal);
            eventos.push('documento');
        },
    }, {
        adminJid,
        chats: new Set([grupo]),
        async descargarEnlace(url, archivo, opciones) {
            assert.ok([enlace, enlaceDeX, reel].includes(url));
            assert.equal(opciones.original, true);
            await guardarVideo(createReadStream(original), archivo, undefined, { maxBytes: MAX_DOCUMENTO_BYTES });
        },
    });
    await procesar({
        key: { remoteJid: grupo, participant: adminJid, id: 'ORIGINAL' },
        message: { conversation: `${enlace}\n/descargar ORIGINAL` },
    });
    await procesar({
        key: { remoteJid: grupo, participant: adminJid, id: 'ORIGINAL_X' },
        message: { conversation: `/descargar original ${enlaceDeX}` },
    });
    await procesar({
        key: { remoteJid: grupo, participant: adminJid, id: 'ORIGINAL_IG' },
        message: { extendedTextMessage: {
            text: '/descargar original',
            contextInfo: { stanzaId: 'REEL', quotedMessage: { conversation: reel } },
        } },
    });
    assert.deepEqual(eventos, Array.from({ length: 3 }).flatMap(() => ['⌛️', 'documento', '✅']));
    await assert.rejects(access(archivoEnviado), { code: 'ENOENT' });
});

test('convierte TikToks pegados y citados solo en grupos activados', async () => {
    const chats = new Set();
    const eventos = [];
    const duraciones = [];
    const descargas = [];
    const procesar = crearProcesador({
        user: { id: cuentaBot },
        logger: pino({ level: 'silent' }),
        async waUploadToServer(_ruta, { mediaType }) {
            return { mediaUrl: `https://mmg.whatsapp.net/${mediaType}`, directPath: `/${mediaType}` };
        },
        async sendMessage(_jid, mensaje) {
            eventos.push(mensaje.react?.text ?? mensaje.text);
        },
        async relayMessage(jid, mensaje) {
            assert.equal(jid, grupo);
            const sticker = proto.Message.decode(proto.Message.encode(mensaje).finish())
                .audioStickerMessage.message.stickerMessage;
            eventos.push(sticker.contextInfo.stanzaId);
            duraciones.push(sticker.audioMessage.seconds);
        },
    }, {
        adminJid,
        chats,
        descargar: async () => assert.fail('Debe descargar el enlace y usar el audio del video.'),
        async descargarEnlace(enlace, archivo) {
            assert.equal(eventos.at(-1), '⌛️');
            descargas.push(enlace);
            await copyFile(conAudio, archivo);
        },
    });
    const corto = 'https://vm.tiktok.com/ZTR45GpSF/';
    const largo = 'https://www.tiktok.com/@scout2015/video/6718335390845095173';
    const key = { remoteJid: grupo, participant: cuentaBot };
    await procesar({ key: { ...key, id: 'DESACTIVADO' }, message: { conversation: corto } });
    chats.add(grupo);
    await procesar({ key: { ...key, id: 'CHAT_PRIVADO', remoteJid: adminJid }, message: { conversation: corto } });
    await procesar({ key: { ...key, id: 'CONVERSACION' }, message: { conversation: `Mirá esto ${corto}` } });
    assert.deepEqual(eventos, []);

    await procesar({ key: { ...key, id: 'PEGADO' }, message: { extendedTextMessage: { text: `${corto}?tracking=1` } } });
    await procesar({ key: { ...key, id: 'COMANDO' }, message: { conversation: `/StickerSonido ORIGINAL 0:02 ${largo}` } });
    await procesar({
        key: { ...key, id: 'CITADO' },
        message: { extendedTextMessage: {
            text: '/stickersonido loop 0:01',
            contextInfo: { quotedMessage: { extendedTextMessage: { text: largo } } },
        } },
    });
    assert.deepEqual(descargas, [corto, largo, largo]);
    assert.deepEqual(duraciones, [6, 4, 5]);
    assert.deepEqual(eventos, ['⌛️', 'PEGADO', '✅', '⌛️', 'COMANDO', '✅', '⌛️', 'CITADO', '✅']);
});

test('/ayuda muestra los comandos y /auto se guarda por grupo con permiso de administrador', async () => {
    const otroGrupo = '123456789012345679@g.us';
    const miembro = '15550000003@s.whatsapp.net';
    const enlace = 'https://vt.tiktok.com/ZShoQLQwM/';
    const gruposPath = join(directorio, 'grupos-auto.json');
    await writeFile(gruposPath, JSON.stringify([grupo, otroGrupo]));
    const eventos = [];
    const descargas = [];
    const sock = {
        user: { id: cuentaBot },
        logger: pino({ level: 'silent' }),
        async sendMessage(jid, mensaje, opciones) {
            eventos.push({
                jid, id: mensaje.react?.key.id ?? opciones?.quoted.key.id,
                valor: mensaje.react?.text ?? mensaje.text ?? (mensaje.sticker && 'sticker'),
            });
        },
        async waUploadToServer(_ruta, { mediaType }) {
            return { mediaUrl: `https://mmg.whatsapp.net/${mediaType}`, directPath: `/${mediaType}` };
        },
        async relayMessage(jid, mensaje) {
            const sticker = proto.Message.decode(proto.Message.encode(mensaje).finish())
                .audioStickerMessage.message.stickerMessage;
            eventos.push({ jid, id: sticker.contextInfo.stanzaId, valor: 'con sonido' });
        },
    };
    const abrir = () => crearProcesador(sock, {
        ...cargarGrupos(gruposPath), gruposPath, adminJid,
        async descargarEnlace(url, archivo) {
            descargas.push(url);
            await copyFile(conAudio, archivo);
        },
    });
    let procesar = abrir();
    const enviar = (id, texto, participant = adminJid, remoteJid = grupo) => procesar({
        key: { remoteJid, participant, id },
        message: { conversation: texto },
        messageTimestamp: 101,
    });

    await enviar('AYUDA', '/ayuda', cuentaBot);
    const ayuda = eventos.at(-1).valor;
    for (const comando of ['/sticker', '/stickersonido', '/descargar original']) {
        assert.ok(ayuda.includes(comando), comando);
    }
    for (const comando of ['/activar', '/desactivar', '/auto']) {
        assert.ok(!ayuda.includes(comando), comando);
    }
    assert.match(ayuda, /0:04-0:11 toma del segundo 4 al 11/);
    assert.match(ayuda, /genera un sticker con audio/);
    await enviar('AYUDA_ADMIN', '/ayuda');
    assert.equal(eventos.at(-1).valor, ayuda);
    const inicial = eventos.length;
    await enviar('PRIVADO', '/ayuda', cuentaBot, adminJid);
    await enviar('SIN_PERMISO', '/auto off', cuentaBot);
    assert.equal(eventos.length, inicial);
    assert.equal(cargarGrupos(gruposPath).sinAuto.size, 0);

    await enviar('OFF', '/auto OFF');
    assert.match(eventos.at(-1).valor, /automático apagado/);
    await enviar('DESACTIVAR', '/desactivar');
    await enviar('REACTIVAR', '/activar');
    assert.deepEqual([...cargarGrupos(gruposPath).sinAuto], [grupo]);
    procesar = abrir();
    await enviar('ESTADO', '/auto');
    assert.match(eventos.at(-1).valor, /automático apagado/);
    const sinRespuesta = eventos.length;
    await enviar('ENLACE_SILENCIOSO', enlace, miembro);
    assert.equal(eventos.length, sinRespuesta);
    assert.equal(descargas.length, 0);

    await enviar('PEDIDO_EXPRESO', '/sticker 0:00-0:02', miembro);
    const pedido = eventos.filter(({ id }) => id === 'PEDIDO_EXPRESO').map(({ valor }) => valor);
    assert.equal(pedido[0], '⌛️');
    assert.deepEqual(pedido.slice(-2), ['sticker', '✅']);
    await enviar('OTRO_GRUPO', enlace, cuentaBot, otroGrupo);
    assert.ok(eventos.some(evento => evento.jid === otroGrupo && evento.valor === 'con sonido'));
    assert.deepEqual(descargas, [enlace, enlace]);

    await enviar('ON', '/auto on');
    assert.match(eventos.at(-1).valor, /automático encendido/);
    assert.deepEqual(JSON.parse(await readFile(gruposPath, 'utf8')), [otroGrupo, grupo]);
    await enviar('AUTO_RESTAURADO', enlace, cuentaBot);
    assert.ok(eventos.some(evento => evento.id === 'AUTO_RESTAURADO' && evento.valor === 'con sonido'));
});

test('convierte documentos MP4 citados o con comando en el pie', async t => {
    const logger = pino({ level: 'silent' });
    const directPath = '/prueba-video-como-documento';
    const mediaUrl = `https://mmg.whatsapp.net${directPath}`;
    let cifrado;
    const { documentMessage } = await prepareWAMessageMedia({
        document: await readFile(conAudio), mimetype: 'video/mp4', fileName: 'prueba-foto-con-audio.mp4',
    }, {
        logger,
        async upload(ruta, { mediaType }) {
            assert.equal(mediaType, 'document');
            cifrado = await readFile(ruta);
            return { mediaUrl, directPath };
        },
    });
    const red = t.mock.method(globalThis, 'fetch', async url => {
        assert.equal(url, mediaUrl);
        return new Response(cifrado);
    });
    const entregas = [];
    const procesar = crearProcesador({
        user: { id: cuentaBot }, logger,
        async waUploadToServer(_ruta, { mediaType }) {
            return { mediaUrl: `https://mmg.whatsapp.net/${mediaType}`, directPath: `/${mediaType}` };
        },
        async sendMessage(_jid, contenido) {
            if (contenido.sticker) entregas.push('sticker mudo');
            if (contenido.text) entregas.push(contenido.text);
        },
        async relayMessage(_jid, contenido) {
            const sticker = proto.Message.decode(proto.Message.encode(contenido).finish())
                .audioStickerMessage.message.stickerMessage;
            entregas.push(sticker.audioMessage.seconds);
        },
    }, { adminJid, chats: new Set([grupo]) });
    const enviar = (id, message) => procesar({ key: { remoteJid: grupo, participant: adminJid, id }, message });
    const responder = documento => ({ extendedTextMessage: {
        text: '/stickersonido 0:00-0:02',
        contextInfo: { stanzaId: 'MP4', participant: adminJid, quotedMessage: { documentMessage: documento } },
    } });
    await enviar('CITADO', responder(documentMessage));
    await enviar('ADJUNTO', { documentWithCaptionMessage: { message: { documentMessage: {
        ...documentMessage, mimetype: 'application/octet-stream', caption: '/sticker 0:00-0:02',
    } } } });
    await enviar('ZIP', responder({ ...documentMessage, mimetype: 'application/zip', fileName: 'lote.zip' }));
    assert.equal(red.mock.callCount(), 2);
    assert.deepEqual(entregas.slice(0, 2), [2, 'sticker mudo']);
    assert.match(entregas[2], /documento MP4/);
    assert.equal(entregas.length, 3);
});

test('el comando respeta la lista de grupos y envía stickers nativos para video adjunto y citado', async () => {
    const uploads = [];
    const mensajes = [];
    const descargas = [];
    const chats = new Set();
    const gruposPath = join(directorio, 'grupos.json');
    const sock = {
        user: { id: cuentaBot },
        logger: pino({ level: 'silent' }),
        signalRepository: { lidMapping: { getPNForLID: async () => null } },
        async waUploadToServer(ruta, { mediaType }) {
            uploads.push({ mediaType, cifrado: await readFile(ruta) });
            return { mediaUrl: `https://mmg.whatsapp.net/${mediaType}`, directPath: `/${mediaType}` };
        },
        async sendMessage(jid, content) {
            mensajes.push({ jid, content });
            if (content.react?.key.id === 'RESPUESTA') throw new Error('Falló la reacción en la prueba.');
        },
        async relayMessage(jid, message) {
            mensajes.push({ jid, wire: proto.Message.encode(message).finish() });
        },
    };
    const procesar = crearProcesador(sock, {
        adminJid,
        chats,
        gruposPath,
        async descargar(msg, output) {
            assert.equal(mensajes.at(-1).content.react.text, '⌛️');
            descargas.push(msg.key.id);
            await copyFile(msg.key.id === 'MUDO' ? sinAudio : conAudio, output);
        },
    });

    const captura = {
        key: { remoteJid: grupo, participant: adminJid, id: 'ADJUNTO' },
        message: { videoMessage: { caption: '/stickersonido' } },
    };
    await procesar(captura);
    assert.equal(uploads.length, 0);
    assert.equal(mensajes.length, 0);
    await procesar({
        key: { remoteJid: grupo, participant: cuentaBot, id: 'OTRO' },
        message: { conversation: '/activar' },
    });
    assert.equal(chats.size, 0);
    await procesar({
        key: { remoteJid: grupo, participant: '15550000003@lid', participantAlt: adminJid, id: 'ACTIVAR' },
        message: { conversation: '/activar' },
    });
    assert.deepEqual(JSON.parse(await readFile(gruposPath, 'utf8')), [grupo]);

    await procesar(captura);
    await procesar({
        key: { remoteJid: grupo, participant: adminJid, id: 'RESPUESTA' },
        message: { extendedTextMessage: {
            text: '/stickersonido calidad 0:02',
            contextInfo: { stanzaId: 'VIDEO_ORIGINAL', participant: cuentaBot, quotedMessage: { videoMessage: {} } },
        } },
    });

    assert.deepEqual(descargas, ['ADJUNTO', 'VIDEO_ORIGINAL']);
    assert.deepEqual(uploads.map(({ mediaType }) => mediaType), ['audio', 'sticker', 'audio', 'sticker']);
    assert.deepEqual(mensajes.slice(1).map(({ content, wire }) => {
        if (wire) return 'sticker';
        return [content.react.text, content.react.key.id];
    }), [
        ['⌛️', 'ADJUNTO'], 'sticker', ['✅', 'ADJUNTO'],
        ['⌛️', 'RESPUESTA'], 'sticker', ['✅', 'RESPUESTA'],
    ]);
    for (const [index, { jid, wire }] of mensajes.filter(mensaje => mensaje.wire).entries()) {
        assert.equal(jid, grupo);
        assert.ok(scanWireFields(wire).some(campo => campo.fieldNum === 134));
        const sticker = proto.Message.decode(wire).audioStickerMessage.message.stickerMessage;
        assert.equal(sticker.mimetype, 'image/webp');
        assert.equal(sticker.isAnimated, true);
        assert.equal(sticker.directPath, '/sticker');
        assert.equal(sticker.audioMessage.mimetype, 'audio/ogg; codecs=opus');
        assert.equal(sticker.audioMessage.directPath, '/audio');
        assert.equal(sticker.audioMessage.seconds, [6, 4][index]);
        const cifrado = uploads[index * 2].cifrado;
        assert.ok(cifrado.length < 64 * 1024);
        // Con un solo bloque, el sidecar coincide con el MAC del archivo subido.
        assert.deepEqual(Buffer.from(sticker.audioMessage.streamingSidecar), cifrado.subarray(-10));
        assert.equal(sticker.contextInfo.stanzaId, ['ADJUNTO', 'RESPUESTA'][index]);

        const imagenCifrada = uploads[index * 2 + 1].cifrado;
        const { iv, cipherKey } = await getMediaKeys(sticker.mediaKey, 'sticker');
        const desencriptador = createDecipheriv('aes-256-cbc', cipherKey, iv);
        const imagen = Buffer.concat([desencriptador.update(imagenCifrada.subarray(0, -10)), desencriptador.final()]);
        const primerCuadro = readWebpChunks(imagen).find(c => c.fourcc === 'ANMF');
        assert.equal(primerCuadro.data.readUIntLE(3, 3) > 0, index === 1);
    }

    await procesar({ ...captura, key: { ...captura.key, id: 'MUDO' } });
    const [inicio, limpieza, aviso] = mensajes.slice(7);
    assert.deepEqual(inicio.content.react, { text: '⌛️', key: { ...captura.key, id: 'MUDO' } });
    assert.deepEqual(limpieza.content.react, { text: '', key: inicio.content.react.key });
    assert.match(aviso.content.text, /no tiene una pista de audio/);

    await procesar({
        key: { remoteJid: grupo, participant: cuentaBot, id: 'OTRO_DESACTIVAR' },
        message: { conversation: '/desactivar' },
    });
    assert.ok(chats.has(grupo));
    const otroGrupo = '123456789012345679@g.us';
    await procesar({
        key: { remoteJid: otroGrupo, participant: adminJid, id: 'ACTIVAR_OTRO' },
        message: { conversation: '/activar' },
    });
    await procesar({
        key: { remoteJid: grupo, participant: adminJid, id: 'DESACTIVAR' },
        message: { conversation: '/desactivar' },
    });
    await procesar(captura);
    assert.equal(uploads.length, 4);
    assert.deepEqual(JSON.parse(await readFile(gruposPath, 'utf8')), [otroGrupo]);
});
