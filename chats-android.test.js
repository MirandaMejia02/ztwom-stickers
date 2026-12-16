import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, copyFile, mkdtemp, readFile, rm, stat, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as siguienteCiclo } from 'node:timers/promises';
import { promisify } from 'node:util';
import { proto } from '@whiskeysockets/baileys';
import pino from 'pino';
import { armarZip } from './extension/zip.js';
import { cargarGrupos } from './grupos.js';
import { prepararTandasStickers } from './lotes-stickers.js';
import { ffmpeg } from './media.js';

process.env.ZTWOM_ANDROID_MEDIA = '1';
delete process.env.ZTWOM_WITHOUT_LINKS;
const { crearFiltroEventosAndroid, crearProcesador } = await import('./bot.js');
const propia = '15550001000@s.whatsapp.net';
const propiaLid = '29990001000@lid';
const contacto = '15550002000@s.whatsapp.net';
const contactoLid = '29990002000@lid';
const grupo = '123456789012345678@g.us';

async function preparar(t, opciones = {}, socket = {}) {
    const dir = await mkdtemp(join(tmpdir(), 'ztwom-chats-'));
    t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }));
    const gruposPath = join(dir, 'grupos.json');
    const chats = opciones.chats ?? new Set();
    const respuestas = [];
    const procesar = crearProcesador({
        user: { id: propia },
        authState: { creds: { me: { id: propia, lid: propiaLid } } },
        signalRepository: {
            lidMapping: { async getPNForLID(lid) { return lid === contactoLid ? contacto : null; } },
        },
        logger: pino({ level: 'silent' }),
        async sendMessage(jid, contenido) { respuestas.push({ jid, ...contenido }); },
        ...socket,
    }, { adminJid: propia, chats, gruposPath, ...opciones });
    const enviar = (remoteJid, message, fromMe = true, id = 'comando', remoteJidAlt) => procesar({
        key: { remoteJid, fromMe, id, remoteJidAlt },
        message: typeof message === 'string' ? { conversation: message } : message,
    });
    return { enviar, respuestas, gruposPath, procesar };
}

test('solo la cuenta vinculada activa dos chats y el mismo chat conserva un único cupo', async t => {
    const { enviar, respuestas, gruposPath } = await preparar(t);
    await enviar(contactoLid, '/activar', false);
    await enviar(contacto, '/ayuda', false);
    assert.deepEqual(respuestas, []);

    await enviar(propiaLid, '/activar');
    await enviar(propia, '/activar');
    await enviar('29990003000@lid', '/ayuda', false, 'ajeno', propia);
    assert.equal(respuestas.length, 2);
    await enviar(grupo, '/activar');
    await enviar(contacto, '/activar');
    assert.match(respuestas.at(-1).text, /dos chats activos/);
    assert.deepEqual([...cargarGrupos(gruposPath).chats], [propia, grupo]);

    await enviar(grupo, '/desactivar');
    await enviar(contactoLid, '/activar', true, 'activar-dm', propia);
    await enviar(contacto, '/ayuda', false);
    assert.equal(respuestas.at(-1).jid, contacto);
    assert.match(respuestas.at(-1).text, /Comandos del bot/);
    assert.deepEqual([...cargarGrupos(gruposPath).chats], [propia, contacto]);
    await enviar(contactoLid, '/desactivar', false);
    assert.ok(cargarGrupos(gruposPath).chats.has(contacto));
    await enviar(contactoLid, '/desactivar');
    assert.deepEqual([...cargarGrupos(gruposPath).chats], [propia]);
});

test('el ZIP y los videos comparten un turno activo y un pedido en espera', async t => {
    const iniciado = Promise.withResolvers();
    const continuar = Promise.withResolvers();
    const falloVideo = Promise.withResolvers();
    t.after(() => continuar.resolve());
    const videos = [];
    const respuestas = [];
    const { enviar } = await preparar(t, {
        chats: new Set([contacto, grupo]),
        async descargarZip(_, ruta) {
            iniciado.resolve();
            await continuar.promise;
            await writeFile(ruta, 'ZIP de prueba inválido');
        },
        async descargar(msg) { videos.push(msg.key.id); throw new Error('Descarga de prueba'); },
    }, {
        async sendMessage(jid, contenido) {
            respuestas.push({ jid, ...contenido });
            if (contenido.text?.startsWith('No pude descargar el video')) falloVideo.resolve();
        },
    });
    const zip = enviar(contactoLid, {
        documentMessage: { caption: '/importarstickers', fileName: 'prueba.zip' },
    }, false, 'zip');
    try {
        await iniciado.promise;
        await enviar(grupo, { videoMessage: { caption: '/sticker' } }, false, 'primero');
        assert.match(respuestas.at(-1).text, /quedó en espera/);
        await enviar(contactoLid, { videoMessage: { caption: '/stickersonido' } }, false, 'segundo');
        assert.match(respuestas.at(-1).text, /Ya hay un pedido en espera/);
        assert.deepEqual(videos, []);
    } finally {
        continuar.resolve();
        await zip;
    }
    await falloVideo.promise;
    await siguienteCiclo();
    assert.deepEqual(videos, ['primero']);
    assert.equal(respuestas.at(-1).jid, grupo);
});

test('desactivar un chat cancela su pedido en espera aunque se vuelva a activar', async t => {
    const iniciado = Promise.withResolvers();
    const continuar = Promise.withResolvers();
    const { enviar, respuestas } = await preparar(t, {
        chats: new Set([contacto, grupo]),
        async descargarZip(_, ruta) {
            iniciado.resolve();
            await continuar.promise;
            await writeFile(ruta, 'ZIP inválido');
        },
        async descargar() { assert.fail('Se procesó un pedido cancelado'); },
    });
    const zip = enviar(grupo, { documentMessage: { caption: '/importarstickers', fileName: 'prueba.zip' } });
    try {
        await iniciado.promise;
        await enviar(contacto, { videoMessage: { caption: '/sticker' } }, false, 'espera');
        assert.match(respuestas.at(-1).text, /quedó en espera/);
        await enviar(contacto, '/desactivar');
        await enviar(contacto, '/activar');
    } finally {
        continuar.resolve();
        await zip;
    }
    await siguienteCiclo();
    assert.ok(respuestas.every(respuesta => respuesta.react?.key?.id !== 'espera'));
});

test('importa 232 stickers de un ZIP mayor de 25 MB en ocho tandas y omite duplicados', async t => {
    const archivos = Array.from({ length: 232 }, (_, numero) => {
        const bytes = Buffer.alloc(128 * 1024);
        bytes.write(`imagen ${numero}`);
        return { nombre: `sticker-${numero}.png`, bytes };
    });
    archivos.splice(35, 0, { ...archivos[0], nombre: 'duplicado.png' });
    const zip = Buffer.from(await armarZip(archivos).arrayBuffer());
    assert.ok(zip.length > 25 * 1024 * 1024);
    let rutaZip;
    const pausas = [];
    const { enviar, respuestas } = await preparar(t, {
        chats: new Set([grupo]),
        async descargarZip(_, ruta) {
            rutaZip = ruta;
            await writeFile(ruta, zip);
        },
        prepararTandas: (ruta, directorio, limites) => prepararTandasStickers(
            ruta, directorio, limites,
            async (_archivo, _directorio, _extension, imagen) => {
                const webpBuffer = Buffer.from(imagen.subarray(0, imagen.indexOf(0)));
                if (webpBuffer.toString() === 'imagen 1') {
                    assert.equal(respuestas.filter(r => r.sticker).length, 1, 'Debe entregar antes de convertir la segunda imagen');
                }
                return { webpBuffer, isAnimated: false };
            }, true,
        ),
        async pausarEntreTandas() {
            pausas.push(respuestas.filter(respuesta => respuesta.sticker).length);
        },
    });
    await enviar(grupo, { documentMessage: { caption: '/importarstickers', fileName: 'todos.zip' } });
    assert.deepEqual(pausas, [30, 59, 89, 119, 149, 179, 209]);
    assert.deepEqual(respuestas.filter(respuesta => respuesta.sticker).map(respuesta => respuesta.sticker.toString()),
        Array.from({ length: 232 }, (_, numero) => `imagen ${numero}`));
    assert.equal(respuestas.filter(respuesta => respuesta.text?.startsWith('Tanda ')).length, 7);
    assert.equal(respuestas.at(-2).text, 'Envié 232 stickers. Omití 1 duplicado.');
    assert.equal(respuestas.at(-1).react.text, '✅');
    await assert.rejects(access(rutaZip), { code: 'ENOENT' });
});

test('desactivar un chat durante una pausa cancela las tandas pendientes', async t => {
    let preparadas = 0;
    let rutaZip;
    const { enviar, respuestas } = await preparar(t, {
        chats: new Set([grupo]),
        async descargarZip(_, ruta) { rutaZip = ruta; await writeFile(ruta, 'ZIP simulado'); },
        async *prepararTandas() {
            for (const numero of [1, 2]) {
                preparadas++;
                yield { numero, total: 2, stickers: [{ webpBuffer: Buffer.from('sticker') }], duplicados: 0, omitidos: 0 };
            }
        },
        async pausarEntreTandas() { await enviar(grupo, '/desactivar'); },
    });
    await enviar(grupo, { documentMessage: { caption: '/importarstickers', fileName: 'todos.zip' } });
    assert.equal(preparadas, 1);
    assert.equal(respuestas.filter(respuesta => respuesta.sticker).length, 1);
    assert.ok(respuestas.every(respuesta => respuesta.react?.text !== '✅'));
    await assert.rejects(access(rutaZip), { code: 'ENOENT' });
});

test('rechaza más de 500 entradas compatibles antes de convertir o enviar', async t => {
    const archivos = Array.from({ length: 501 }, (_, numero) => ({
        nombre: `sticker-${numero}.png`, bytes: Buffer.from([numero % 256]),
    }));
    const zip = Buffer.from(await armarZip(archivos).arrayBuffer());
    const { enviar, respuestas } = await preparar(t, {
        chats: new Set([grupo]),
        async descargarZip(_, ruta) { await writeFile(ruta, zip); },
    });
    await enviar(grupo, { documentMessage: { caption: '/importarstickers', fileName: 'todos.zip' } });
    assert.match(respuestas.at(-1).text, /hasta 500 stickers/);
    assert.ok(respuestas.every(respuesta => !respuesta.sticker));
});

test('Android descarga un enlace público y genera el sticker con su pista de audio', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'ztwom-video-enlace-'));
    t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }));
    const fuente = join(dir, 'prueba.mp4');
    await promisify(execFile)(ffmpeg, [
        '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=15',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '1',
        '-c:v', 'libx264', '-c:a', 'aac', fuente,
    ], { windowsHide: true });
    const solicitudes = [];
    const stickers = [];
    const { enviar, respuestas } = await preparar(t, {
        chats: new Set([grupo]),
        async descargarEnlace(url, destino, opciones) {
            solicitudes.push({ url, destino, ...opciones });
            await copyFile(fuente, destino);
        },
    }, {
        async waUploadToServer(_ruta, { mediaType }) {
            return { mediaUrl: `https://mmg.whatsapp.net/${mediaType}`, directPath: `/${mediaType}` };
        },
        async relayMessage(jid, mensaje) {
            assert.equal(jid, grupo);
            const serializado = proto.Message.decode(proto.Message.encode(mensaje).finish());
            stickers.push(serializado.audioStickerMessage.message.stickerMessage);
        },
    });
    const tikTok = 'https://vt.tiktok.com/Ztest123/';
    const instagram = 'https://www.instagram.com/reel/CDUMkliABpa/';
    const x = 'https://x.com/ejemplo/status/1234567890123456789';
    await enviar(grupo, tikTok, true, 'suelto');
    assert.equal(solicitudes.length, 0);
    const fuentes = [tikTok, instagram, x, 'https://pin.it/Ejemplo01'];
    for (const [indice, enlace] of fuentes.entries()) {
        await enviar(grupo, {
            extendedTextMessage: {
                text: '/descargar',
                contextInfo: { stanzaId: 'enlace', quotedMessage: { conversation: enlace } },
            },
        }, true, `video-${indice}`);
        assert.equal(respuestas.at(-2).mimetype, 'video/mp4');
        assert.ok(respuestas.at(-2).video.url);
        await enviar(grupo, `${enlace}\n/stickersonido`, true, `sticker-${indice}`);
    }
    assert.deepEqual(solicitudes.map(({ url, paraEnviar }) => [url, paraEnviar]),
        fuentes.flatMap(enlace => [[enlace, true], [enlace, false]]));
    assert.ok(solicitudes.every(({ original, sinSonido }) => !original && !sinSonido));
    assert.equal(stickers.length, fuentes.length);
    for (const sticker of stickers) assert.equal(sticker.audioMessage.seconds, 1);
    for (const { destino } of solicitudes) await assert.rejects(access(destino), { code: 'ENOENT' });
});

test('Android envía /descargar original como documento y comprueba el espacio antes de descargar', async t => {
    const tikTok = 'https://vt.tiktok.com/Ztest123/';
    let libre = 1024 * 1024;
    let tamano = 30 * 1024 * 1024;
    let descargas = 0;
    let temporal;
    const respuestas = [];
    const documentos = [];
    const { enviar } = await preparar(t, {
        chats: new Set([contacto]),
        espacioLibre: async () => libre,
        async descargarEnlace(enlace, ruta, opciones) {
            assert.equal(enlace, tikTok);
            assert.deepEqual(opciones, { sinSonido: false, paraEnviar: true, original: true });
            temporal = ruta;
            descargas++;
            await writeFile(ruta, '');
            await truncate(ruta, tamano);
        },
    }, {
        async sendMessage(jid, contenido) {
            assert.equal(jid, contacto);
            respuestas.push(contenido);
            if (contenido.document) documentos.push({
                nombre: contenido.fileName,
                tipo: contenido.mimetype,
                bytes: (await stat(contenido.document.url)).size,
            });
        },
    });
    await enviar(contacto, `${tikTok}\n/descargar original`, false, 'sin-espacio');
    assert.match(respuestas.at(-1).text, /201 MB libres/);
    assert.equal(descargas, 0);

    libre = 250 * 1024 * 1024;
    await enviar(contacto, `${tikTok}\n/descargar original`, false, 'original');
    assert.deepEqual(documentos, [{ nombre: 'TikTok.mp4', tipo: 'video/mp4', bytes: tamano }]);
    assert.equal(respuestas.at(-1).react.text, '✅');
    await assert.rejects(access(temporal), { code: 'ENOENT' });

    tamano = 100 * 1024 * 1024 + 1;
    await enviar(contacto, `/descargar original ${tikTok}`, false, 'grande');
    assert.match(respuestas.at(-1).text, /límite de 100 MB/);
    assert.equal(documentos.length, 1);
    await assert.rejects(access(temporal), { code: 'ENOENT' });
});

test('Android entrega una foto pública de Instagram como imagen, documento o sticker fijo', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'ztwom-foto-instagram-'));
    t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }));
    const fuente = join(dir, 'foto.jpg');
    await promisify(execFile)(ffmpeg, [
        '-v', 'error', '-f', 'lavfi', '-i', 'color=teal:size=64x48', '-frames:v', '1', fuente,
    ], { windowsHide: true });
    const enlace = 'https://www.instagram.com/p/InstagramFoto/';
    const rutas = [];
    const { enviar, respuestas } = await preparar(t, {
        chats: new Set([contacto]),
        espacioLibre: async () => 250 * 1024 * 1024,
        async descargarEnlace(url, archivo, opciones) {
            assert.equal(url, enlace);
            assert.ok(opciones.paraEnviar || opciones.sinSonido);
            const foto = archivo + '.jpg';
            rutas.push(foto);
            await copyFile(fuente, foto);
            return { foto: { url: foto, mimetype: 'image/jpeg', fileName: 'Instagram.jpg' } };
        },
    });

    await enviar(contacto, `${enlace}\n/descargar`, false, 'imagen');
    assert.equal(respuestas.at(-2).image?.url, rutas[0]);
    assert.equal(respuestas.at(-2).mimetype, 'image/jpeg');
    await enviar(contacto, `/descargar original ${enlace}`, false, 'documento');
    assert.equal(respuestas.at(-2).document?.url, rutas[1]);
    assert.equal(respuestas.at(-2).fileName, 'Instagram.jpg');
    await enviar(contacto, `${enlace}\n/sticker`, false, 'sticker');
    assert.ok(Buffer.isBuffer(respuestas.at(-2).sticker));
    assert.equal(respuestas.at(-2).isAnimated, false);
    for (const ruta of rutas) await assert.rejects(access(ruta), { code: 'ENOENT' });
});

test('los grupos anteriores al límite mantienen su orden y se pueden desactivar', async t => {
    const segundo = '123456789012345679@g.us';
    const tercero = '123456789012345680@g.us';
    const { enviar, respuestas, gruposPath } = await preparar(t, { chats: new Set([grupo, segundo, tercero]) });
    await enviar(tercero, '/ayuda');
    assert.deepEqual(respuestas, []);
    await enviar(grupo, '/desactivar');
    await enviar(tercero, '/ayuda');
    assert.match(respuestas.at(-1).text, /Comandos del bot/);
    assert.deepEqual([...cargarGrupos(gruposPath).chats], [segundo, tercero]);
});

test('recupera comandos recientes de los dos participantes sin repetirlos ni activar chats desde el historial', async t => {
    let reloj = 1_800_000_000_000;
    const filtrar = crearFiltroEventosAndroid(() => reloj);
    const { enviar, respuestas } = await preparar(t, { chats: new Set([grupo]) });
    reloj += 600_000;
    const actual = reloj / 1000;
    const mensaje = (id, fromMe, text, messageTimestamp = actual) => ({
        key: { remoteJid: grupo, id, fromMe },
        message: { conversation: text },
        messageTimestamp,
    });
    const terceros = mensaje('otro', false, '/ayuda', actual - 10);
    const propietario = mensaje('propio', true, '/ayuda');
    for (const orden of [terceros, propietario]) {
        assert.equal(filtrar('append', orden), true);
        await enviar(orden.key.remoteJid, orden.message, orden.key.fromMe, orden.key.id);
        assert.equal(filtrar('notify', orden), false);
    }
    assert.equal(respuestas.length, 2);
    assert.ok(respuestas.every(respuesta => respuesta.jid === grupo && /Comandos del bot/.test(respuesta.text)));
    assert.equal(filtrar('append', mensaje('viejo', true, '/sticker', actual - 121)), false);
    assert.equal(filtrar('append', mensaje('control', true, '/activar')), false);
    assert.equal(filtrar('append', mensaje('charla', false, 'hola')), false);
    assert.equal(filtrar('append', mensaje('descarga', false, '/descargar https://vt.tiktok.com/Ztest123/')), true);
    assert.equal(filtrar('append', mensaje('sticker-url', false, 'https://vt.tiktok.com/Ztest123/ /stickersonido')), true);
    assert.equal(filtrar('notify', mensaje('nuevo', false, '/stickersonido')), true);
});

test('al iniciar, descarta los comandos recibidos antes de iniciar ZtwoM', () => {
    const ahora = 1_800_000_000_000;
    const filtrar = crearFiltroEventosAndroid(() => ahora);
    assert.equal(filtrar('append', {
        key: { remoteJid: grupo, id: 'previo' },
        message: { videoMessage: { caption: '/sticker' } },
        messageTimestamp: ahora / 1000 - 5,
    }), false);
});

test('Android pausa una descarga, deja pasar otro pedido y reanuda el original', { timeout: 4000 }, async t => {
    const inicio = Promise.withResolvers();
    const intentos = [];
    const { enviar, respuestas } = await preparar(t, {
        chats: new Set([grupo]),
        async descargarEnlace(url, ruta, opciones, signal) {
            intentos.push(url);
            if (intentos.length === 1) {
                inicio.resolve(signal);
                await new Promise((_, rechazar) => signal.addEventListener('abort', () => rechazar(signal.reason), { once: true }));
            }
            await writeFile(ruta, 'MP4 simulado');
        },
    });
    const primero = enviar(grupo, '/descargar original https://x.com/ejemplo/status/101');
    const signal = await inicio.promise;
    await enviar(grupo, '/pausar');
    assert.ok(signal.aborted);
    await enviar(grupo, '/descargar original https://x.com/ejemplo/status/102');
    await enviar(grupo, '/seguir');
    assert.equal(await primero, true);
    assert.deepEqual(intentos.map(url => url.slice(-3)), ['101', '102', '101']);
    assert.equal(respuestas.filter(r => r.document).length, 2);
});

test('Android detiene el lote de mensajes sin enviar ni descargar los pedidos en espera', { timeout: 4000 }, async t => {
    let envios = 0;
    const { procesar, respuestas } = await preparar(t, {
        chats: new Set([grupo]),
        async descargar() { envios++; },
    });
    const msg = (id, message) => ({ key: { remoteJid: grupo, fromMe: true, id }, message });
    await procesar.lote([
        msg('1', { videoMessage: { caption: '/sticker' } }),
        msg('2', { videoMessage: { caption: '/stickersonido' } }),
        msg('3', { conversation: '/detener' }),
    ]);
    assert.equal(envios, 0);
    assert.ok(respuestas.some(r => /Cancelé 2 pedidos/.test(r.text)));
    assert.ok(!respuestas.some(r => r.sticker));
});

test('Android conserva la posición del ZIP pausado y rechaza controles ajenos', { timeout: 4000 }, async t => {
    const inicio = Promise.withResolvers();
    let intentos = 0;
    const { procesar, respuestas, enviar } = await preparar(t, {
        chats: new Set([grupo, contacto]),
        async descargarZip() {},
        async *prepararTandas() {
            for (const numero of [1, 2]) {
                yield { numero, total: 2, stickers: [{ webpBuffer: Buffer.from([numero]) }], duplicados: 0, omitidos: 0 };
            }
        },
        async pausarEntreTandas(signal) {
            if (intentos++) return;
            inicio.resolve(signal);
            await new Promise((_, rechazar) => signal.addEventListener('abort', () => rechazar(signal.reason), { once: true }));
        },
    });
    const mando = (participant, orden) => procesar({
        key: { remoteJid: grupo, participant, id: orden },
        message: { conversation: orden },
    });
    const lote = procesar({ key: { remoteJid: grupo, participant: contacto, id: 'ZIP' },
        message: { documentMessage: { caption: '/importarstickers', fileName: 'lote.zip' } } });
    const signal = await inicio.promise;
    await mando('15550000123@s.whatsapp.net', '/detener');
    await enviar(contacto, '/detener');
    assert.equal(signal.aborted, false);
    await mando(contacto, '/pausar');
    assert.equal(signal.aborted, true);
    await enviar(grupo, '/seguir');
    assert.equal(await lote, true);
    assert.deepEqual(respuestas.filter(r => r.sticker).map(r => r.sticker[0]), [1, 2]);
});

test('Android cancela lo pausado al desconectarse y no duplica la entrega', { timeout: 4000 }, async t => {
    const inicio = Promise.withResolvers();
    const { enviar, procesar, respuestas } = await preparar(t, {
        chats: new Set([contacto]),
        async descargar(_msg, archivo, signal) {
            inicio.resolve();
            await new Promise((_, rechazar) => signal.addEventListener('abort', () => rechazar(signal.reason), { once: true }));
        },
    });
    const pendiente = enviar(contacto, { videoMessage: { caption: '/sticker' } });
    await inicio.promise;
    await enviar(contacto, '/pausar');
    procesar.cancelarTodo();
    assert.equal(await pendiente, false);
    assert.ok(!respuestas.some(r => r.sticker));
});

test('Android evita procesar multimedia durante la pausa de subidas', async t => {
    let intentos = 0;
    const { enviar, respuestas } = await preparar(t, {
        chats: new Set([contacto]),
        pausaSubida: () => ({ estado: 429, aviso: 'Pausa de 5 minutos.' }),
        async descargar() { intentos++; },
    });
    await enviar(contacto, { videoMessage: { caption: '/sticker' } });
    assert.equal(intentos, 0);
    assert.equal(respuestas[0].text, 'Pausa de 5 minutos.');
});

test('la reconexión espacia los cortes y se restablece tras un minuto estable', async () => {
    const { crearReconexion } = await import('./reconexion.js');
    let ahora = 0;
    const politica = crearReconexion(() => ahora);
    assert.deepEqual(Array.from({ length: 7 }, () => politica.siguiente()), [2000, 4000, 8000, 16000, 32000, 60000, 60000]);
    assert.equal(politica.siguiente(true), 1000);
    politica.conectado();
    ahora += 61_000;
    assert.equal(politica.siguiente(), 2000);
});

const citaAlbum = (stanzaId = 'album', text = '/lotesticker') => ({
    extendedTextMessage: { text, contextInfo: { stanzaId } },
});
const fotoLote = messageIndex => ({
    messageContextInfo: { messageAssociation: { associationType: 1, messageIndex, parentMessageKey: { id: 'album' } } },
    imageMessage: { mimetype: 'image/jpeg' },
});

test('Android convierte 39 fotos del chat propio en orden y respeta la pausa antes de la foto 31', async t => {
    const rutas = [], intervalos = [];
    const { enviar, respuestas, procesar } = await preparar(t, {
        chats: new Set([propia]),
        async descargarFoto(msg, ruta) {
            rutas.push(ruta);
            await writeFile(ruta, msg.key.id);
        },
        async convertirFotoAlbum(_ruta, _dir, _ext, bytes) { return { webpBuffer: bytes, isAnimated: false }; },
        async pausaAlbum(ms) { intervalos.push([rutas.length, ms]); },
    });
    await enviar(propiaLid, { albumMessage: { expectedImageCount: 39 } }, true, 'album');
    const fotos = Array.from({ length: 39 }, (_, i) => ({
        key: { remoteJid: propiaLid, fromMe: true, id: String(i) }, message: fotoLote(i),
    }));
    await procesar.lote([...fotos].reverse());
    assert.equal(rutas.length, 0);
    await enviar(propia, citaAlbum('4'));
    assert.match(respuestas.find(r => r.text).text, /39 fotos.*recortadas/);
    assert.deepEqual(respuestas.filter(r => r.sticker).map(r => r.sticker.toString()), fotos.map(f => f.key.id));
    assert.equal(intervalos.length, 38);
    assert.deepEqual(intervalos.filter(([, ms]) => ms !== 2000), [[30, 30000]]);
    for (const ruta of rutas) await assert.rejects(access(ruta), { code: 'ENOENT' });
    procesar.cancelarTodo();
});

test('Android aísla álbumes por autor y chat y olvida la referencia al desactivar', async t => {
    const { enviar, respuestas, procesar } = await preparar(t, {
        chats: new Set([contacto, grupo]),
        async descargarFoto() { assert.fail('No se debe descargar'); },
    });
    await enviar(propia, fotoLote(1), true, 'inactivo');
    await enviar(propia, citaAlbum('inactivo'));
    assert.equal(respuestas.length, 0);
    await enviar(contacto, fotoLote(1), false, 'foto');
    await enviar(contacto, citaAlbum('foto'), true);
    await enviar(grupo, citaAlbum('foto'), true);
    await enviar(contacto, '/desactivar');
    await enviar(contacto, '/activar');
    await enviar(contacto, citaAlbum('foto'), false);
    assert.equal(respuestas.filter(r => r.text?.includes('No encontré')).length, 3);
    assert.ok(respuestas.every(r => !r.sticker && !r.react));
    procesar.cancelarTodo();
});

test('Android permite consultar, pausar y cancelar un álbum sin repetir envíos', { timeout: 6000 }, async t => {
    const espera = Promise.withResolvers();
    const { enviar, respuestas, procesar } = await preparar(t, {
        chats: new Set([contacto]),
        async descargarFoto(msg, ruta) { await writeFile(ruta, msg.key.id); },
        async convertirFotoAlbum(_ruta, _dir, _ext, bytes) { return { webpBuffer: bytes }; },
        async pausaAlbum(ms, signal) {
            espera.resolve();
            await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
        },
    });
    await enviar(contacto, fotoLote(0), false, 'primera');
    await enviar(contacto, fotoLote(1), false, 'segunda');
    const pedido = enviar(contacto, citaAlbum(), false);
    await espera.promise;
    await enviar(contacto, '/pausar', false);
    await enviar(contacto, '/estado', false);
    assert.match(respuestas.at(-1).text, /1\/2 stickers/);
    await enviar(contacto, '/seguir', false);
    await siguienteCiclo();
    await enviar(contacto, '/detener', false);
    await pedido;
    assert.deepEqual(respuestas.filter(r => r.sticker).map(r => r.sticker.toString()), ['primera']);
    assert.ok(respuestas.some(r => r.text?.includes('Reanudé 1')));
    procesar.cancelarTodo();
});

test('Android usa el visor público de Pinterest para GIF, sticker animado y descarga original', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'pin-android-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const ruta = join(dir, 'prueba.gif');
    await promisify(execFile)(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=64x64:duration=1:rate=10', ruta], { windowsHide: true });
    const pin = 'https://www.pinterest.com/pin/123456789/';
    const gif = 'https://i.pinimg.com/originals/ejemplo.gif';
    const urls = [];
    t.mock.method(globalThis, 'fetch', async url => {
        urls.push(String(url));
        if (String(url) === pin) return new Response('{"__typename":"AuthGateBlocked"}', { headers: { 'Content-Type': 'text/html' } });
        if (String(url) === gif) return new Response(await readFile(ruta), { headers: { 'Content-Type': 'image/gif' } });
        assert.equal(String(url), 'https://widgets.pinterest.com/v3/pidgets/pins/info/?pin_ids=123456789');
        return Response.json({ status: 'success', data: [{ id: '123456789', images: { orig: { url: gif } } }] });
    });
    const { enviar, respuestas } = await preparar(t, {
        chats: new Set([propia]), espacioLibre: async () => 250 * 1024 * 1024,
    });
    await enviar(propia, pin);
    assert.equal(urls.length, 0);
    await enviar(propia, pin + ' /gif');
    await enviar(propia, '/descargar original ' + pin);
    await enviar(propia, { extendedTextMessage: { text: '/gif', contextInfo: { stanzaId: 'id', quotedMessage: { conversation: pin } } } });
    await enviar(propia, '/stickersonido ' + pin);
    assert.deepEqual(respuestas.filter(r => r.document).map(r => r.fileName), Array(3).fill('Pinterest.gif'));
    assert.equal(respuestas.find(r => r.sticker)?.isAnimated, true);
    assert.equal(urls.length, 12);
});
