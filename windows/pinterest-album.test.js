import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { crearProcesador } from './bot.js';
import { descargarPin, enlacePinterest, medioPinterest } from '../pinterest.js';
import { ffmpeg } from './media.js';

const grupo = '123456789123456@g.us';
const yo = '15550000001@s.whatsapp.net';
const otro = '15550000002@s.whatsapp.net';
const corto = 'https://pin.it/4RaW6jtOz';
const pin = 'https://www.pinterest.com/pin/1110770695642163244/';
const urlGif = 'https://i.pinimg.com/originals/aa/bb/test.gif';
const pinDatos = datos => '<script id="__PWS_INITIAL_PROPS__" type="application/json">' +
    JSON.stringify({ initialReduxState: { pins: { '1110770695642163244': { id: '1110770695642163244', ...datos } } } }) + '</script>';
const clave = (id, chat = grupo, autor = yo) => ({ id, remoteJid: chat,
    ...(chat.endsWith('@g.us') ? { participant: autor } : { fromMe: chat === yo }) });
function foto(n, chat = grupo, autor = yo, album = 'LOTE') {
    const messageAssociation = { associationType: 1, parentMessageKey: { remoteJid: chat, id: album }, messageIndex: n };
    return { key: clave(album + n, chat, autor), message: { messageContextInfo: { messageAssociation },
        imageMessage: { mimetype: 'image/jpeg', jpegThumbnail: Buffer.from('privada') } } };
}
function orden(text, id = 'ORDEN', stanzaId = 'LOTE', chat = grupo, autor = yo) {
    return { key: clave(id, chat, autor), message: { extendedTextMessage: { text, contextInfo: { stanzaId } } } };
}
function simular(opciones = {}, observar) {
    const eventos = [], pausas = [], rutas = [];
    const bot = crearProcesador({
        user: { id: yo },
        async sendMessage(chat, datos) {
            if (!datos.react) eventos.push(datos.sticker?.toString() ?? datos.text ?? datos.fileName ?? datos.mimetype);
            await observar?.(datos, chat);
        },
    }, {
        adminJid: yo, chats: new Set([grupo]),
        async descargarFoto(msg, ruta) {
            assert.equal(msg.message.imageMessage.jpegThumbnail, undefined);
            rutas.push(ruta);
            await writeFile(ruta, msg.key.id);
        },
        async convertirFotoAlbum(_ruta, _dir, _ext, bytes) { return { webpBuffer: bytes, isAnimated: false }; },
        async pausaAlbum(ms) { pausas.push(ms); },
        ...opciones,
    });
    return { bot, eventos, pausas, rutas };
}

test('Pinterest limita las rutas y nunca elige recomendaciones o una miniatura en vez del video', () => {
    assert.equal(enlacePinterest(corto + '?a=1').href, corto);
    assert.equal(enlacePinterest(pin + 'sent/?x=1').href, pin);
    assert.equal(enlacePinterest('https://es.pinterest.com/pin/ejemplo--1110770695642163244/').href, pin);
    for (const mala of ['http://pin.it/ABC', 'https://pin.it@evil.test/ABC', 'https://pin.it:8000/ABC',
        'https://pin.it/ABC/xyz', 'https://pinterest.com.ejemplo.org/pin/12345/', 'https://pinterest.com/tablero/']) {
        assert.equal(enlacePinterest(mala), null);
    }
    const url = enlacePinterest(pin);
    assert.equal(medioPinterest('{"__typename":"AuthGateBlocked"}', url), undefined);
    const dato = { images: { orig: { url: urlGif } } };
    assert.equal(medioPinterest(pinDatos(dato), url).mimetype, 'image/gif');
    assert.equal(medioPinterest(pinDatos(dato), enlacePinterest('https://www.pinterest.com/pin/123456/')), undefined);
    assert.equal(medioPinterest(pinDatos({ images: { orig: { url: 'https://i.pinimg.com.evil.test/x.jpg' } } }), url), undefined);
    const thumb = { images: { orig: { url: 'https://i.pinimg.com/x.jpg' } }, is_video: true };
    assert.equal(medioPinterest(pinDatos(thumb), url), undefined);
    const video = '<script type="application/ld+json">' + JSON.stringify({
        '@type': 'VideoObject', '@id': pin, contentUrl: 'https://v1.pinimg.com/videos/x.mp4',
    }) + '</script>';
    assert.equal(medioPinterest(pinDatos(thumb) + video, url).ext, 'mp4');
});

test('pin.it valida cada salto y descarga solo el GIF público del pin', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'prueba-pinterest-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const rutas = [];
    const puente = 'https://api.pinterest.com/url_shortener/4RaW6jtOz/redirect/';
    const mock = t.mock.method(globalThis, 'fetch', async (url, opts) => {
        assert.equal(opts.redirect, 'manual');
        rutas.push(String(url));
        if (String(url) === corto) return Response.redirect(puente, 308);
        if (String(url) === puente) return Response.redirect(pin + 'sent/?tracking=1');
        if (String(url) === pin) return new Response(pinDatos({ images: { orig: { url: urlGif } } }), { headers: { 'Content-Type': 'text/html' } });
        return new Response('GIF89a', { headers: { 'Content-Type': 'image/gif' } });
    });
    const descargar = () => descargarPin(enlacePinterest(corto), join(dir, 'video.mp4'), AbortSignal.timeout(5000), 1000, 'grande');
    const r = await descargar();
    assert.equal(await readFile(r.foto.url, 'utf8'), 'GIF89a');
    assert.deepEqual(rutas, [corto, puente, pin, urlGif]);
    mock.mock.mockImplementation(async () => Response.redirect('https://ejemplo.org/'));
    await assert.rejects(descargar, /Pinterest/);
    assert.equal(mock.mock.callCount(), 5);
    mock.mock.mockImplementation(async url => String(url) === corto ? Response.redirect(pin) : new Response(null, { status: 429 }));
    await assert.rejects(descargar, /limitó las solicitudes/);
});

test('el visor público resuelve un MP4 de historia aunque la página pida sesión', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'prueba-visor-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const visor = 'https://widgets.pinterest.com/v3/pidgets/pins/info/?pin_ids=1110770695642163244';
    const mp4 = 'https://v1.pinimg.com/videos/ejemplo_720w.mp4';
    const publicacion = { id: '1110770695642163244', is_video: false, images: { '564x': { url: 'https://i.pinimg.com/portada.jpg' } },
        story_pin_data: { pages: [{ blocks: [{}, { video: { video_list: {
            peque: { url: 'https://v1.pinimg.com/videos/360.mp4', height: 360 },
            fuera: { url: 'https://otro.example/video.mp4', height: 1080 },
            hd: { url: mp4, height: 720 },
        } } }] }] } };
    const cabecera = Buffer.from('000000186674797069736f6d', 'hex');
    const ruta = join(dir, 'video.mp4');
    const rutas = [];
    const descargar = () => descargarPin(enlacePinterest(pin), ruta, AbortSignal.timeout(5000), 1024, 'grande');
    let datos = [publicacion], bytes = cabecera;
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
        rutas.push(String(url));
        assert.equal(opts.redirect, 'manual');
        assert.equal(opts.headers, undefined);
        if (String(url) === pin) return new Response('{"data":{"v3GetPinQueryv2":{"__typename":"AuthGateBlocked"}}}', {
            headers: { 'Content-Type': 'text/html' },
        });
        if (String(url) === visor) return Response.json({ status: 'success', data: datos });
        assert.equal(String(url), mp4);
        return new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } });
    });
    assert.deepEqual(await descargar(), {});
    assert.deepEqual(rutas, [pin, visor, mp4]);
    assert.deepEqual(await readFile(ruta), cabecera);
    datos = [{ ...publicacion, id: '12345678' }];
    await assert.rejects(descargar, /iniciar sesión/);
    assert.equal(rutas.at(-1), visor);
    datos = [publicacion];
    bytes = Buffer.from('MZ archivo incompatible');
    await assert.rejects(descargar, /formato/);
});

test('el visor respeta restricciones, límites, cancelación y enlaces externos', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'prueba-limites-visor-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    let respuesta;
    const signal = AbortSignal.timeout(5000);
    const descargar = () => descargarPin(enlacePinterest(pin), join(dir, 'test.mp4'), signal, 1024, 'grande');
    const mock = t.mock.method(globalThis, 'fetch', async url => {
        if (String(url) === pin) return new Response('{"__typename":"AuthGateBlocked"}', { headers: { 'Content-Type': 'text/html' } });
        assert.equal(url.hostname, 'widgets.pinterest.com');
        return respuesta;
    });
    for (const status of [401, 403, 404, 429]) {
        respuesta = new Response(null, { status });
        await assert.rejects(descargar, status === 429 ? /limitó/ : /Pinterest/);
    }
    respuesta = Response.redirect('https://externo.example/prueba');
    await assert.rejects(descargar, /iniciar sesión/);
    respuesta = Response.json({ status: 'success', data: [{ id: '1110770695642163244', link: 'https://externo.example/',
        images: { orig: { url: 'https://externo.example/archivo.gif' } } }] });
    await assert.rejects(descargar, /iniciar sesión/);
    assert.equal(mock.mock.callCount(), 12);
    mock.mock.mockImplementation(async (_, opts) => opts.signal.throwIfAborted());
    await assert.rejects(descargarPin(enlacePinterest(pin), 'test', AbortSignal.abort(), 1024, 'grande'), { name: 'AbortError' });
});

test('39 fotos en chat propio se envían de una en una en orden, con descanso único tras la 30', async () => {
    const { bot, eventos, rutas, pausas } = simular({
        async pausaAlbum(ms) {
            if (ms === 30000) assert.equal(rutas.length, 30);
            pausas.push(ms);
        },
    });
    const fotos = Array.from({ length: 39 }, (_, i) => foto(i, yo));
    await bot.lote([{ key: clave('LOTE', yo), message: { albumMessage: { expectedImageCount: 39 } } },
        ...fotos.slice().reverse(), fotos[4], foto(1, yo, yo, 'OTRO')]);
    assert.equal(rutas.length, 0);
    await bot(orden('/lotesticker', 'PEDIDO', 'LOTE4', yo));
    assert.match(eventos[0], /39 fotos.*recortadas.*2 tandas/);
    assert.match(eventos[31], /30 de 39/);
    assert.deepEqual(eventos.filter(s => s.startsWith('LOTE')), fotos.map(f => f.key.id));
    assert.deepEqual(pausas, [...Array(29).fill(2000), 30000, ...Array(8).fill(2000)]);
    assert.match(eventos.at(-1), /39 de 39 stickers/);
    for (const ruta of rutas) await assert.rejects(access(ruta), { code: 'ENOENT' });
    bot.cancelarTodo();
});

test('el lote exige cita, respeta chat, autor y visualización única y detecta fotos pendientes', async () => {
    const { bot, eventos, rutas } = simular();
    const privada = foto(2);
    privada.message.imageMessage.viewOnce = true;
    await bot.lote([foto(1), privada, foto(3, '123456789012345@g.us'), foto(4, grupo, otro),
        { key: clave('LOTE'), message: { albumMessage: { expectedImageCount: 2 } } }]);
    await bot(orden('/lotesticker', 'A', ''));
    await bot(orden('/lotesticker', 'B', 'LOTE1', grupo, otro));
    await bot(orden('/lotesticker', 'C'));
    assert.equal(rutas.length, 0);
    assert.match(eventos[0], /álbum/);
    assert.match(eventos[1], /No encontré/);
    assert.match(eventos[2], /Todavía/);
    await bot(foto(5));
    await bot(orden('/lotesticker'));
    assert.deepEqual(eventos.slice(-3, -1), ['LOTE1', 'LOTE5']);
    bot.cancelarTodo();
});

test('una foto defectuosa no interrumpe el álbum y detener cancela la espera entre envíos', async () => {
    const iniciado = Promise.withResolvers();
    const { bot, eventos } = simular({
        async pausaAlbum(ms, signal) {
            iniciado.resolve();
            await new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
        },
        async convertirFotoAlbum(ruta, dir, ext, bytes) {
            if (bytes.toString() === 'LOTE1') throw new Error('Foto inválida');
            return { webpBuffer: bytes };
        },
    });
    await bot.lote([foto(1), foto(2), foto(3)]);
    const pendiente = bot(orden('/lotesticker'));
    await iniciado.promise;
    await bot(orden('/estado', 'ESTADO'));
    assert.match(eventos.at(-1), /1\/3 stickers/);
    await bot(orden('/detener', 'FIN'));
    await pendiente;
    assert.deepEqual(eventos.filter(e => e.startsWith('LOTE')), ['LOTE2']);
    assert.match(eventos.at(-1), /Cancelé 1/);
    bot.cancelarTodo();
});

test('Pinterest espera el comando y admite enlace citado, antes y después, con GIF, foto y MP4', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'pin-muestras-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const video = join(dir, 'video.mp4'), gif = join(dir, 'ejemplo.gif'), jpg = join(dir, 'imagen.jpg');
    const ejecutar = promisify(execFile);
    for (const ruta of [video, gif, jpg]) await ejecutar(ffmpeg, ['-v','error','-f','lavfi','-i',
        'testsrc2=size=128x96:duration=1:rate=10', ...(ruta === jpg ? ['-frames:v','1'] : []), ruta], { windowsHide: true });
    const lote = simular({
        async descargarFoto(msg, ruta) { await copyFile(jpg, ruta); },
        convertirFotoAlbum: undefined,
    }, datos => {
        if (datos.sticker) {
            assert.equal(datos.sticker.toString('ascii', 8, 12), 'WEBP');
            assert.equal(datos.isAnimated, false);
        }
    });
    const anidada = foto(1);
    anidada.message = { associatedChildMessage: { message: anidada.message } };
    await lote.bot.lote([anidada, foto(2)]);
    await lote.bot(orden('/lotesticker'));
    assert.match(lote.eventos.at(-1), /2 de 2 stickers/);
    lote.bot.cancelarTodo();

    let tipo = 'video';
    const resultados = [];
    const { bot, eventos } = simular({
        async descargarEnlace(url, archivo) {
            assert.equal(url, corto);
            if (tipo === 'video') { await copyFile(video, archivo); return; }
            return { foto: { url: tipo === 'gif' ? gif : jpg, mimetype: tipo === 'gif' ? 'image/gif' : 'image/jpeg', fileName: 'pin.' + tipo } };
        },
    }, async datos => {
        if (datos.sticker) resultados.push(datos.isAnimated ? 'animado' : 'fijo');
        if (datos.document) resultados.push(datos.mimetype);
        if (datos.image) resultados.push('imagen');
        if (datos.video) resultados.push('video');
        if (datos.text) resultados.push(datos.text);
    });
    let id = 0;
    const enviar = texto => bot({key: clave(String(++id)), message: { conversation: texto }});
    await enviar(corto);
    assert.deepEqual(eventos, []);
    await enviar(corto + '\n/descargar');
    await enviar('/descargar original ' + corto);
    await enviar(corto + ' /gif');
    await enviar('/stickersonido ' + corto);
    tipo = 'gif';
    const cita = orden('/gif');
    cita.message.extendedTextMessage.contextInfo.quotedMessage = { conversation: corto };
    await bot(cita);
    await enviar('/sticker ' + corto);
    tipo = 'jpg';
    await enviar('/descargar ' + corto);
    await enviar('/sticker ' + corto);
    assert.deepEqual(resultados, ['video', 'video/mp4', 'image/gif', 'animado', 'image/gif', 'animado', 'imagen', 'fijo']);
    bot.cancelarTodo();
});

test('pausar y seguir un álbum en el chat propio evita reenviar el primer sticker', { timeout: 5000 }, async () => {
    const esperando = Promise.withResolvers();
    let reanudado = false;
    const { bot, eventos, rutas } = simular({
        async pausaAlbum(ms, signal) {
            if (reanudado) return;
            esperando.resolve();
            await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
        },
    });
    await bot.lote([foto(1, yo), foto(2, yo)]);
    const pedido = bot(orden('/lotesticker', 'PEDIDO', 'LOTE', yo));
    await esperando.promise;
    await bot(orden('/pausar', 'PAUSA', '', yo));
    assert.match(eventos.at(-1), /Pausé 1/);
    assert.equal(rutas.length, 1);
    reanudado = true;
    await bot(orden('/seguir', 'SIGUE', '', yo));
    await pedido;
    assert.deepEqual(eventos.filter(e => e.startsWith('LOTE')), ['LOTE1', 'LOTE2']);
    bot.cancelarTodo();
});
