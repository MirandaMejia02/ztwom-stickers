import assert from 'node:assert/strict';
import { test } from 'node:test';
import { access, writeFile } from 'node:fs/promises';
import { setTimeout as esperar } from 'node:timers/promises';
import { crearProcesador } from './bot.js';
import { limitarParalelismo, Pedido } from '../cola.js';

const grupo = '123456789012345678@g.us';
const otro = '123456789012345679@g.us';
const admin = '15550000001@s.whatsapp.net';
const miembro = '15550000002@s.whatsapp.net';
const descarga = '/descargar https://x.com/ejemplo/status/100';
const zip = { documentMessage: { caption: '/importarstickers', fileName: 'lote.zip' } };
function mensaje(id, texto, participant = admin, remoteJid = grupo) {
    return { key: { id, participant, remoteJid }, message: typeof texto === 'string' ? { conversation: texto } : texto };
}

function prueba(opciones, alEnviar) {
    const eventos = [];
    const procesar = crearProcesador({
        logger: { warn() {} },
        async sendMessage(chat, datos, opciones) {
            eventos.push({ chat, ...datos, id: datos.react?.key.id ?? opciones?.quoted.key.id });
            await alEnviar?.(datos);
        },
    }, { adminJid: admin, chats: new Set([grupo, otro]), ...opciones });
    return { eventos, procesar, enviar: (...args) => procesar(mensaje(...args)) };
}

test('pausa una descarga activa, pasa un sticker nuevo y sigue sin duplicar el envío', async () => {
    const inicio = Promise.withResolvers();
    let intentos = 0;
    let temporal;
    const { eventos, enviar } = prueba({
        async descargarEnlace(url, ruta, { signal }) {
            temporal = ruta;
            if (++intentos === 1) {
                inicio.resolve(signal);
                await esperar(5000, null, { signal });
            }
            await writeFile(ruta, 'original');
        },
        async descargarZip() {},
        async *prepararTandas() {
            yield { numero: 1, total: 1, duplicados: 0, omitidos: 0, stickers: [{ webpBuffer: Buffer.from([7]) }] };
        },
    });
    const trabajo = enviar('D', descarga.replace('/descargar', '/descargar original'));
    const signal = await inicio.promise;
    await enviar('P', '/pausar');
    assert.ok(signal.aborted);
    await enviar('Z', zip);
    assert.equal(intentos, 1);
    assert.equal(eventos.filter(e => e.sticker).length, 1);
    assert.ok(!eventos.some(e => e.document));
    await enviar('S', '/SEGUIR');
    assert.equal(await trabajo, true);
    assert.equal(intentos, 2);
    assert.deepEqual(eventos.filter(e => e.sticker || e.document).map(e => e.id), ['Z', 'D']);
    await assert.rejects(access(temporal), { code: 'ENOENT' });
});

test('un miembro solo cancela sus pedidos y el administrador cancela todos los del chat, incluidos pausados', async () => {
    const iniciados = [];
    const listos = Promise.withResolvers();
    const { eventos, enviar } = prueba({
        async descargarEnlace(url, ruta, { signal }) {
            iniciados.push(signal);
            if (iniciados.length === 3) listos.resolve();
            await esperar(5000, null, { signal });
        },
    });
    const a = enviar('A', descarga, miembro);
    const b = enviar('B', descarga);
    const c = enviar('C', descarga, miembro, otro);
    await listos.promise;
    await enviar('M', '/detener', miembro);
    assert.equal(await a, false);
    assert.equal(iniciados.filter(s => s.aborted).length, 1);
    await enviar('P', '/pausar');
    const d = enviar('D', descarga, miembro);
    await enviar('F', '/detener');
    assert.deepEqual(await Promise.all([b, d]), [false, false]);
    assert.match(eventos.find(e => e.id === 'F').text, /Cancelé 2 pedidos/);
    assert.equal(iniciados.filter(s => !s.aborted).length, 1);
    await enviar('S', '/seguir');
    assert.match(eventos.at(-1).text, /No hay pedidos/);
    await enviar('O', '/detener', admin, otro);
    assert.equal(await c, false);
    assert.equal(eventos.filter(e => e.react?.text === '🛑').length, 4);
    assert.ok(!eventos.some(e => e.video || e.text?.includes('No pude')));
});

test('detener en el mismo paquete no queda detrás de la descarga y deja activo el bot', async () => {
    const { procesar, eventos } = prueba({
        async descargarEnlace(url, archivo, { signal }) { await esperar(5000, null, { signal }); },
    });
    await procesar.lote([mensaje('A', descarga), mensaje('B', descarga), mensaje('F', '/detener'), mensaje('H', '/ayuda')]);
    assert.match(eventos.find(e => e.id === 'F').text, /Cancelé 2 pedidos/);
    assert.match(eventos.find(e => e.id === 'H').text, /\/seguir/);
    assert.equal(eventos.filter(e => e.react?.text === '🛑').length, 2);
});

test('un ZIP pausado retoma desde el siguiente sticker y se puede detener entre tandas', async () => {
    const pausa = Promise.withResolvers();
    const esperaTanda = Promise.withResolvers();
    const recibidos = [];
    const { enviar } = prueba({
        async descargarZip() {},
        async *prepararTandas() {
            for (const numero of [1, 2]) {
                const stickers = [1, 2, 3].map(i => ({ webpBuffer: Buffer.from([i]) }));
                yield { numero, total: 2, stickers, duplicados: 0, omitidos: 0 };
            }
        },
        async pausarEntreTandas(signal) {
            esperaTanda.resolve();
            await esperar(5000, null, { signal });
        },
    }, async datos => {
        if (!datos.sticker) return;
        recibidos.push(datos.sticker[0]);
        if (recibidos.length === 1) {
            await enviar('P', '/pausar');
            pausa.resolve();
        }
    });
    const lote = enviar('Z', zip);
    await pausa.promise;
    await esperar(10);
    assert.deepEqual(recibidos, [1]);
    await enviar('S', '/seguir');
    await esperaTanda.promise;
    await enviar('F', '/detener');
    assert.equal(await lote, false);
    assert.deepEqual(recibidos, [1, 2, 3]);
});

test('una pausa saca el pedido de la cola de conversión sin consumir un turno', async () => {
    const turno = limitarParalelismo(1);
    const puerta = Promise.withResolvers();
    const primero = turno(() => puerta.promise);
    const pedido = new Pedido();
    const orden = [];
    const segundo = pedido.etapa(signal => turno(() => orden.push(2), signal));
    await esperar(1);
    pedido.pausar();
    puerta.resolve();
    await primero;
    await turno(() => orden.push(3));
    assert.deepEqual(orden, [3]);
    pedido.seguir();
    await segundo;
    assert.deepEqual(orden, [3, 2]);
});
