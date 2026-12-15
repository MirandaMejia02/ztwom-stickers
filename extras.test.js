import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access, copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { readWebpChunks } from 'wa-sound-sticker/webp';
import { ffmpeg, ffprobe } from './media.js';
import { extraerClip, filtroYoutube, opcionesAudio, youtube } from './clips.js';
import { crearProcesador as windows } from './windows/bot.js';

process.env.ZTWOM_ANDROID_MEDIA = '1';
const { crearProcesador: android } = await import('./bot.js');
const ejecutar = promisify(execFile);
const chat = '1234567890@g.us';
const otro = '3333333333@g.us';
const usuario = '150000001@s.whatsapp.net';
const url = 'https://youtu.be/1234567890a?list=omitida';
const sticker = { stickerMessage: { mimetype: 'image/webp' } };
const citar = (text, quotedMessage) => ({ extendedTextMessage: { text, contextInfo: { quotedMessage, stanzaId: 'origen' } } });

test('milisegundos, reloj, precisión y límites', () => {
    assert.deepEqual(opcionesAudio(['mp3', '0:00.003-10']), { mp3: true, inicio: 3, fin: 10000 });
    assert.equal(opcionesAudio(['5,32-50.320']).inicio, 5320);
    for (const r of ['1-46.001', '-1-15', '0:60-62', '0.0001-2', '8-8', '6-5', '0-22-33']) {
        assert.throws(() => opcionesAudio([r]));
    }
    assert.equal(youtube(url).href, 'https://www.youtube.com/watch?v=1234567890a');
    assert.equal(youtube('https://youtube.com/shorts/1234567890a').href, youtube(url).href);
    for (const u of ['https://youtube.com.ejemplo.com/watch?v=1234567890a','https://youtu.be/a', 'https://user@youtu.be/1234567890a',
        'https://youtube.com/playlist?list=abc', 'http://youtu.be/1234567890a']) assert.equal(youtube(u), undefined);
});

async function crearVideo(t, segundos) {
    const dir = await mkdtemp(join(tmpdir(), 'ztwom-test-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const archivo = join(dir, 'prueba.mp4');
    await ejecutar(ffmpeg, ['-v','error','-f','lavfi','-i','sine=frequency=400:duration=' + segundos, '-c:a','aac', archivo]);
    return { archivo, dir };
}

test('YouTube solo quita el filtro de duración para MP3 completo y recortes explícitos', () => {
    assert.equal(filtroYoutube(opcionesAudio(['mp3'])), '!is_live & !is_upcoming');
    assert.match(filtroYoutube(opcionesAudio([])), /duration <= 45/);
    assert.match(filtroYoutube({ ...opcionesAudio(['mp3']), sticker: true }), /duration <= 45/);
    assert.equal(filtroYoutube(opcionesAudio(['mp3','60-70'])), '!is_live & !is_upcoming');
    assert.throws(() => opcionesAudio(['mp3', '0-45.001']), /45 segundos/);
});

test('M4A y stickers mantienen el límite y el MP3 con rango empieza en el tramo válido', async t => {
    const { archivo, dir } = await crearVideo(t, 46);
    await assert.rejects(extraerClip(archivo, dir, opcionesAudio([])), /45 segundos/);
    await assert.rejects(extraerClip(archivo, dir, { ...opcionesAudio(['mp3']), sticker: true }), /45 segundos/);
    await assert.rejects(extraerClip(archivo, dir, opcionesAudio(['44-47'])), /fuera/);
    const mp3 = await extraerClip(archivo, dir, opcionesAudio(['mp3','44.003-45.5']));
    const { stdout } = await ejecutar(ffprobe, ['-v','error','-show_entries','stream=codec_name,duration','-of','json',mp3.document.url]);
    const { streams } = JSON.parse(stdout);
    assert.equal(streams.length, 1);
    assert.equal(streams[0].codec_name, 'mp3');
    assert.ok(Math.abs(Number(streams[0].duration) - 1.497) < 0.08);
});

function preparar(crear, opts) {
    const eventos = [];
    const procesar = crear({
        user: { id: usuario }, logger: { warn() {} },
        async sendMessage(chat, datos) {
            if (datos.react) return;
            const archivo = datos.audio?.url ?? datos.document?.url;
            eventos.push({ ...datos, archivo, bytes: archivo ? await readFile(archivo) : datos.document });
        },
    }, { adminJid: usuario, chats: new Set([chat, otro]), ...opts });
    async function enviar(mensaje, participant = usuario, remoteJid = chat) {
        eventos.length = 0;
        await procesar({ key: { remoteJid, participant, id: 'nuevo' },
            message: typeof mensaje === 'string' ? { conversation: mensaje } : mensaje });
        return eventos.at(-1);
    }
    return { enviar, procesar };
}

for (const [nombre, crear] of [['Windows',windows],['Android',android]]) {
    test(nombre + ' entrega el MP3 completo de más de 45 segundos al pegar enlace y comando', async t => {
        const { archivo, dir } = await crearVideo(t, 184);
        const { enviar } = preparar(crear, {
            async obtenerYoutube(origen, ruta, opciones) {
                assert.equal(origen, youtube(url).href);
                assert.deepEqual(opciones, { mp3: true, inicio: 0 });
                await copyFile(archivo, ruta);
            },
        });
        const dato = await enviar(url + '\n/audio MP3');
        assert.equal(dato.fileName, 'ZtwoM.mp3');
        assert.equal(dato.mimetype, 'audio/mpeg');
        await assert.rejects(access(dato.archivo), { code: 'ENOENT' });
        const salida = join(dir, 'resultado.mp3');
        await writeFile(salida, dato.bytes);
        const { stdout } = await ejecutar(ffprobe, ['-v','error','-show_entries','stream=codec_name,duration','-of','json',salida]);
        const { streams } = JSON.parse(stdout);
        assert.equal(streams.length, 1);
        assert.equal(streams[0].codec_name, 'mp3');
        assert.ok(Math.abs(Number(streams[0].duration) - 184) < 0.1);
    });

    test(nombre + ' limita YouTube a audio explícito y elimina los temporales', async t => {
        const { archivo } = await crearVideo(t, 2);
        let youtube = 0, videos = 0;
        const { enviar } = preparar(crear, {
            async obtenerYoutube(url, ruta) { youtube++; await copyFile(archivo, ruta); },
            async descargarEnlace(url, ruta) { videos++; await copyFile(archivo, ruta); },
            async descargar(msg, ruta) { await copyFile(archivo, ruta); },
        });
        assert.match((await enviar('/descargar ' + url)).text, /solo admite/);
        assert.match((await enviar(url + ' /stickersonido')).text, /solo admite/);
        assert.match((await enviar('/audio 0-46 ' + url)).text, /45 segundos/);
        assert.equal(youtube, 0);
        const pista = await enviar(url + '\n/audio 0.003-1');
        assert.equal(pista.mimetype, 'audio/mp4');
        assert.ok(pista.bytes.length > 1000);
        await assert.rejects(access(pista.archivo), { code: 'ENOENT' });
        assert.match((await enviar('/audio')).text, /Respondé/);
        assert.equal(youtube, 1);
        assert.equal((await enviar(citar('/audio mp3', { conversation: url }))).fileName, 'ZtwoM.mp3');
        assert.equal((await enviar('/audio https://x.com/ejemplo/status/123')).mimetype, 'audio/mp4');
        assert.equal(videos, 1);
        assert.equal((await enviar({ videoMessage: { caption: '/audio' } })).mimetype, 'audio/mp4');
        assert.equal((await enviar(citar('/audio', { documentMessage: { mimetype: 'video/mp4' } }))).mimetype, 'audio/mp4');
        assert.equal(await enviar(citar('/audio', { videoMessage: { viewOnce: true } })), undefined);
        assert.match((await enviar('/estado')).text, /chat: 0/);
    });

    test(nombre + ' GIF con ambos cuadros, paquete mixto por autor y por chat, cancelación y limpieza', async () => {
        const animado = await sharp(Buffer.concat([Buffer.alloc(192,255),Buffer.alloc(192)]),
            { raw: { width:8, height:16, channels:3, pageHeight:8 } }).webp({ delay:[100,200] }).toBuffer();
        const fijo = await sharp({ create:{ width:8,height:8,channels:3,background:'red' } }).webp().toBuffer();
        let original = animado;
        const { enviar, procesar } = preparar(crear, { bajarSticker: (msg, ruta) => writeFile(ruta, original) });
        const gif = await enviar(citar('/gif',sticker));
        const meta = await sharp(gif.bytes).metadata();
        assert.equal(meta.format, 'gif');
        assert.equal(meta.pages, 2);
        assert.deepEqual(meta.delay,[100,200]);
        assert.equal(meta.loop,0);
        const agregar = citar('/pack agregar', sticker);
        assert.match((await enviar(agregar)).text,/GIF/);
        assert.match((await enviar('/pack exportar','111@s.whatsapp.net')).text,/No hay/);
        assert.match((await enviar('/pack exportar',usuario,otro)).text,/No hay/);
        original = fijo;
        assert.match((await enviar(citar('/gif',sticker))).text,/fijo/);
        assert.match((await enviar(agregar)).text,/PNG/);
        const zip = (await enviar('/pack exportar')).bytes;
        assert.ok(zip.includes('sticker-1.gif') && zip.includes('sticker-2.png') && zip.includes(gif.bytes));
        assert.match((await enviar('/pack exportar')).text,/No hay/);
        await enviar(agregar);
        assert.match((await enviar('/pack cancelar')).text,/Eliminé/);
        assert.match((await enviar('/pack exportar')).text,/No hay/);
        procesar.cancelarTodo();
    });
}

for (const [nombre, crear] of [['Windows',windows],['Android',android]]) {
    test(nombre + ' foto con sonido conserva el tramo elegido y exige una fuente explícita', async t => {
        const { archivo, dir } = await crearVideo(t, 50);
        const foto = await sharp({ create: { width: 360, height: 180, channels: 3, background: 'red' } }).png().toBuffer();
        const recibidos = [];
        const descargas = [];
        const { enviar } = preparar(crear, {
            async obtenerYoutube(enlace, ruta, opciones) {
                descargas.push({ enlace, ruta, opciones });
                await copyFile(archivo, ruta);
            },
            async bajarAdjunto(msg, ruta) {
                if (msg.message.imageMessage) await writeFile(ruta, foto);
                else await copyFile(archivo, ruta);
            },
            async enviarConSonido(sock, jid, medios) { recibidos.push({ jid, ...medios }); },
        });
        const imagen = { imageMessage: { mimetype: 'image/png' } };
        const orden = '/stickersonido 04-20 ' + url;
        assert.match((await enviar(citar('/stickersonido 4-49.001 ' + url, imagen))).text, /45 segundos/);
        assert.match((await enviar(citar(orden + ' ' + url, imagen))).text, /una sola/);
        await enviar(citar(orden, { imageMessage: { viewOnce: true } }));
        assert.equal(descargas.length, 0);
        await enviar(citar(orden, imagen));
        assert.equal(recibidos.length, 1);
        const resultado = recibidos[0];
        assert.equal(resultado.jid, chat);
        assert.equal(resultado.audioSeconds, 16);
        assert.equal(resultado.duracion, 16000);
        assert.equal(resultado.audioMimetype, 'audio/ogg; codecs=opus');
        assert.deepEqual(descargas[0].opciones, { inicio: 4000, fin: 20000, mp3: false });
        await assert.rejects(access(descargas[0].ruta), { code: 'ENOENT' });
        const webp = await sharp(resultado.webpBuffer).metadata();
        const cuadros = readWebpChunks(resultado.webpBuffer).filter(c => c.fourcc === 'ANMF');
        assert.equal(cuadros.length, 1);
        assert.equal(cuadros[0].data.readUIntLE(12, 3), 16000);
        assert.equal(webp.width, 512);
        assert.equal(webp.height, 512);
        const ruta = join(dir, 'resultado.ogg');
        await writeFile(ruta, resultado.audioBuffer);
        const { stdout } = await ejecutar(ffprobe, ['-v','error','-show_entries','stream=codec_name,duration','-of','json',ruta]);
        const [pista] = JSON.parse(stdout).streams;
        assert.equal(pista.codec_name, 'opus');
        assert.ok(Math.abs(Number(pista.duration) - 16) < 0.01);
        await enviar({ imageMessage: { caption: '/stickersonido 5-50 ' + url } });
        assert.equal(recibidos[1].audioSeconds, 45);
        const responderFoto = (caption, quotedMessage) => ({ imageMessage: { caption, contextInfo: { stanzaId:'clip', quotedMessage } } });
        await enviar(responderFoto('/stickersonido 0:04.003-0:20', { audioMessage: { mimetype: 'audio/mp4' } }));
        assert.equal(recibidos[2].duracion, 15997);
        await enviar(responderFoto('/stickersonido 4-20', { conversation: url }));
        assert.equal(recibidos[3].audioSeconds, 16);
        await enviar('/stickersonido');
        assert.equal(recibidos.length, 4);
        assert.equal(descargas.length, 3);
    });
}
