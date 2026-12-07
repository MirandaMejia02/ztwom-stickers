import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cargarGrupos } from './grupos.js';

process.env.ZTWOM_ANDROID_MEDIA = '1';
process.env.ZTWOM_WITHOUT_LINKS = '1';
const { crearFiltroEventosAndroid, crearProcesador } = await import('./bot.js');
const propia = '15550001000@s.whatsapp.net';
const propiaLid = '29990001000@lid';
const contacto = '15550002000@s.whatsapp.net';
const contactoLid = '29990002000@lid';
const grupo = '123456789012345678@g.us';

async function preparar(t, opciones = {}) {
    const dir = await mkdtemp(join(tmpdir(), 'ztwom-chats-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const gruposPath = join(dir, 'grupos.json');
    const chats = opciones.chats ?? new Set();
    const respuestas = [];
    const procesar = crearProcesador({
        user: { id: propia },
        authState: { creds: { me: { id: propia, lid: propiaLid } } },
        signalRepository: {
            lidMapping: { async getPNForLID(lid) { return lid === contactoLid ? contacto : null; } },
        },
        logger: { warn() {} },
        async sendMessage(jid, contenido) { respuestas.push({ jid, ...contenido }); },
    }, { adminJid: propia, chats, gruposPath, ...opciones });
    const enviar = (remoteJid, message, fromMe = true, id = 'comando', remoteJidAlt) => procesar({
        key: { remoteJid, fromMe, id, remoteJidAlt },
        message: typeof message === 'string' ? { conversation: message } : message,
    });
    return { enviar, respuestas, gruposPath };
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

test('el ZIP y los videos comparten un turno entre el chat privado y el grupo', async t => {
    const iniciado = Promise.withResolvers();
    const continuar = Promise.withResolvers();
    t.after(() => continuar.resolve());
    let videos = 0;
    const { enviar, respuestas } = await preparar(t, {
        chats: new Set([contacto, grupo]),
        async descargarZip(_, ruta) {
            iniciado.resolve();
            await continuar.promise;
            await writeFile(ruta, 'ZIP de prueba inválido');
        },
        async descargar() { videos++; throw new Error('Descarga de prueba'); },
    });
    const zip = enviar(contactoLid, {
        documentMessage: { caption: '/importarstickers', fileName: 'prueba.zip' },
    }, false, 'zip');
    try {
        await iniciado.promise;
        await enviar(grupo, { videoMessage: { caption: '/sticker' } });
        assert.equal(videos, 0);
        assert.match(respuestas.at(-1).text, /procesando otro pedido/);
    } finally {
        continuar.resolve();
        await zip;
    }
    await enviar(contactoLid, { videoMessage: { caption: '/stickersonido' } }, false, 'video');
    assert.equal(videos, 1);
    assert.equal(respuestas.at(-1).jid, contactoLid);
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
