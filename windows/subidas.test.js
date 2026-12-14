import assert from 'node:assert/strict';
import { Agent } from 'node:https';
import { Duplex } from 'node:stream';
import { test } from 'node:test';
import { crearControlSubidas, probarSubida, instalarSubida } from '../subidas.js';
import { crearProcesador } from './bot.js';

const sock = {
    logger: { debug() {}, warn() {} },
    async refreshMediaConn() {
        return { hosts: [{ hostname: 'uno.invalid' }, { hostname: 'dos.invalid' }], auth: 'valor-privado' };
    },
};

test('Baileys respeta Retry-After sin contactar al segundo servidor ni repetir la entrega', { timeout: 5000 }, async t => {
    let ahora = 0;
    let conexiones = 0;
    t.mock.method(Agent.prototype, 'createConnection', () => {
        conexiones++;
        const respuesta = conexiones === 1 ? '429 Too Many Requests\r\nRetry-After: 120' : '200 OK';
        const cuerpo = conexiones === 1 ? '{}' : '{"url":"https://uno.invalid/listo","direct_path":"/listo"}';
        let respondido = false;
        const socket = new Duplex({
            read() {},
            write(_bytes, _tipo, hecho) {
                hecho();
                if (respondido) return;
                respondido = true;
                setImmediate(() => {
                    this.push(`HTTP/1.1 ${respuesta}\r\nContent-Length: ${cuerpo.length}\r\nConnection: close\r\n\r\n${cuerpo}`);
                    this.push(null);
                });
            },
        });
        socket.setTimeout = () => socket;
        return socket;
    });
    const control = crearControlSubidas({ reloj: () => ahora });
    const subir = control.paraSocket(sock);
    await assert.rejects(probarSubida(subir), { estado: 429, message: /2 minutos/ });
    assert.equal(conexiones, 1);
    ahora += 60_000;
    await assert.rejects(control.paraSocket(sock)('archivo', {}), /1 minuto\./);
    assert.equal(conexiones, 1);
    ahora += 60_000;
    assert.equal(control.pausa(), undefined);
    assert.equal((await probarSubida(subir)).stickerMessage.directPath, '/listo');
    assert.equal(conexiones, 2);
});

test('sin plazo del servidor pausa 5 minutos, frena solicitudes simultáneas y aumenta la espera si se repite', async () => {
    let ahora = 0;
    let intentos = 0;
    const control = crearControlSubidas({
        reloj: () => ahora,
        fabricar: ({ fetchAgent }) => async () => {
            intentos++;
            fetchAgent.estado = 429;
            throw new Error('Media upload failed on all hosts');
        },
    });
    const subir = control.paraSocket(sock);
    const resultados = await Promise.allSettled([subir('uno', {}), subir('dos', {})]);
    for (const r of resultados) assert.match(r.reason.message, /5 minutos/);
    assert.equal(intentos, 1);
    ahora += 300_000;
    await assert.rejects(subir('tres', {}), /10 minutos/);
    assert.equal(intentos, 2);
});

test('una fecha HTTP de Retry-After fija el fin de la pausa incluso si es menor al plazo local', async () => {
    let ahora = Date.UTC(2026, 11, 13);
    const control = crearControlSubidas({
        reloj: () => ahora,
        fabricar: ({ fetchAgent }) => async () => {
            fetchAgent.estado = 429;
            fetchAgent.reintentar = new Date(ahora + 45_000).toUTCString();
            throw new Error('Media upload failed on all hosts');
        },
    });
    await assert.rejects(control.paraSocket(sock)('archivo', {}), /1 minuto\./);
    ahora += 44_999;
    assert.equal(control.pausa().estado, 429);
    ahora++;
    assert.equal(control.pausa(), undefined);
});

test('renueva una vez al caducar los permisos y conserva el mismo archivo cifrado', async () => {
    const consultas = [];
    const control = crearControlSubidas({
        avisar() {},
        fabricar: ({ fetchAgent }, conexion) => async (ruta, datos) => {
            await conexion(false);
            assert.equal(ruta, 'temporal');
            assert.equal(datos.timeoutMs, 120_000);
            if (consultas.length === 1) {
                fetchAgent.estado = 403;
                throw new Error('Media upload failed on all hosts');
            }
            return 'ok';
        },
    });
    const subir = control.paraSocket({ refreshMediaConn: forzar => consultas.push(forzar) });
    assert.equal(await subir('temporal', { timeoutMs: 120_000 }), 'ok');
    assert.deepEqual(consultas, [false, true]);
});

test('durante la pausa avisa sin descargar videos o ZIP y mantiene la ayuda disponible', async () => {
    const grupo = '123456789012345678@g.us';
    const eventos = [];
    const descargar = () => { throw new Error('Descarga inesperada'); };
    const procesar = crearProcesador({
        ...sock, async sendMessage(_chat, datos) { eventos.push(datos); },
    }, {
        chats: new Set([grupo]), descargarEnlace: descargar, descargarZip: descargar,
        pausaSubida: () => ({ estado: 429, aviso: 'Esperá 2 minutos.' }),
    });
    const enviar = message => procesar({ key: { id: String(eventos.length), remoteJid: grupo, participant: '15550000002@s.whatsapp.net' }, message });
    for (const comando of ['/descargar', '/sticker', '/stickersonido']) {
        await enviar({ conversation: comando + ' https://x.com/ejemplo/status/100' });
    }
    await enviar({ documentMessage: { caption: '/importarstickers', fileName: 'lote.zip' } });
    assert.deepEqual(eventos.map(e => e.text), Array(4).fill('Esperá 2 minutos.'));
    await enviar({ conversation: '/ayuda' });
    assert.match(eventos.at(-1).text, /\/sticker/);
});

test('un ZIP interrumpido comunica el progreso y no repite los stickers entregados', async t => {
    const grupo = '123456789012345678@g.us';
    const entregas = [];
    const avisos = [];
    const registro = t.mock.method(console, 'error', () => {});
    const control = crearControlSubidas({
        fabricar: ({ fetchAgent }) => async archivo => {
            if (archivo === 1) return;
            fetchAgent.estado = 429;
            throw new Error('Media upload failed on all hosts');
        },
    });
    const cliente = {
        ...sock,
        async sendMessage(_jid, datos, opciones) {
            if (datos.sticker) {
                await opciones.upload(datos.sticker[0], {});
                entregas.push(datos.sticker[0]);
            }
            if (datos.text) avisos.push(datos.text);
        },
    };
    instalarSubida(cliente, control);
    const procesar = crearProcesador(cliente, {
        chats: new Set([grupo]), pausaSubida: control.pausa,
        async descargarZip() {},
        async *prepararTandas() {
            const stickers = [1, 2, 3].map(n => ({ webpBuffer: Buffer.from([n]) }));
            yield { numero: 1, total: 1, stickers, duplicados: 0, omitidos: 0 };
        },
    });
    const enviar = id => procesar({
        key: { id, remoteJid: grupo, participant: '15550000002@s.whatsapp.net' },
        message: { documentMessage: { caption: '/importarstickers', fileName: 'lote.zip' } },
    });
    await enviar('uno');
    await enviar('dos');
    assert.deepEqual(entregas, [1]);
    assert.match(avisos[0], /entregar 1 sticker.*5 minutos/);
    assert.match(avisos[1], /^WhatsApp limitó/);
    assert.equal(registro.mock.callCount(), 1);
});

test('500 pausa por un minuto, sin duplicar el mensaje ni bloquear el texto', async () => {
    let ahora = 0;
    let subidas = 0;
    const control = crearControlSubidas({
        reloj: () => ahora,
        fabricar: ({ fetchAgent }) => async () => {
            if (++subidas > 1) return 'ok';
            fetchAgent.estado = 500;
            throw new Error('Media upload failed on all hosts');
        },
    });
    const cliente = { ...sock, sendMessage(_jid, contenido, opciones) {
        return contenido.text || opciones.upload('prueba', {});
    } };
    instalarSubida(cliente, control);
    await assert.rejects(cliente.sendMessage('chat', { video: {} }), /HTTP 500.*1 minuto/);
    await assert.rejects(cliente.waUploadToServer('audio', {}), /HTTP 500/);
    assert.equal(cliente.sendMessage('chat', { text: 'hola' }), 'hola');
    assert.equal(subidas, 1);
    ahora += 60_000;
    assert.equal(await cliente.waUploadToServer('audio', {}), 'ok');
});
