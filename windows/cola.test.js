import assert from 'node:assert/strict';
import { access, readFile, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { crc32 } from 'node:zlib';
import { crearProcesador } from './bot.js';
import { enOrden, limitarParalelismo } from '../cola.js';
import { prepararTandasStickers } from './lotes-stickers.js';
import { ErrorDeVideo } from './media.js';

test('dos conversiones comparten los turnos FIFO y un fallo no bloquea la fila', async () => {
    const turno = limitarParalelismo(2);
    const inicios = [];
    const puertas = Array.from({ length: 4 }, () => Promise.withResolvers());
    const fin = Promise.allSettled(puertas.map(({ promise }, i) => turno(async () => {
        inicios.push(i);
        await promise;
    })));
    assert.deepEqual(inicios, [0, 1]);
    puertas[1].reject(new Error('entrada inválida'));
    await setImmediate();
    assert.deepEqual(inicios, [0, 1, 2]);
    puertas[0].resolve();
    await setImmediate();
    assert.deepEqual(inicios, [0, 1, 2, 3]);
    puertas[2].resolve();
    puertas[3].resolve();
    assert.deepEqual((await fin).map(r => r.status), ['fulfilled', 'rejected', 'fulfilled', 'fulfilled']);
});

test('la calidad superior gana aunque termine después y se espera el cierre del intento sobrante', async () => {
    const cierre = [];
    for await (const resultado of enOrden([1, 2], 2, async valor => {
        if (valor === 1) await setImmediate();
        cierre.push(valor);
        return valor;
    })) {
        assert.equal(resultado, 1);
        break;
    }
    assert.deepEqual(cierre, [2, 1]);
    let cerrado = false;
    for await (const resultado of enOrden([1, 2, 3], 2, async (valor, puesto, signal) => {
        if (puesto === 0) return valor;
        await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
        await setImmediate();
        cerrado = true;
        throw new Error('cancelado');
    })) {
        assert.equal(resultado, 1);
        break;
    }
    assert.equal(cerrado, true);
});

// ZIP sin compresión, cada imagen contiene un identificador para el conversor simulado.
function zipDePrueba(ids) {
    const datos = [];
    const indice = [];
    let posicion = 0;
    for (const [i, id] of ids.entries()) {
        const nombre = Buffer.from(i + '.png');
        const imagen = Buffer.from([id]);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50);
        local.writeUInt32LE(crc32(imagen), 14);
        local.writeUInt32LE(1, 18);
        local.writeUInt32LE(1, 22);
        local.writeUInt16LE(nombre.length, 26);
        const registro = Buffer.alloc(46);
        registro.writeUInt32LE(0x02014b50);
        local.copy(registro, 6, 4, 30);
        registro.writeUInt32LE(posicion, 42);
        datos.push(local, nombre, imagen);
        indice.push(registro, nombre);
        posicion += local.length + nombre.length + imagen.length;
    }
    const directorio = Buffer.concat(indice);
    const fin = Buffer.alloc(22);
    fin.writeUInt32LE(0x06054b50);
    fin.writeUInt16LE(ids.length, 8);
    fin.writeUInt16LE(ids.length, 10);
    fin.writeUInt32LE(directorio.length, 12);
    fin.writeUInt32LE(posicion, 16);
    return Buffer.concat([...datos, directorio, fin]);
}

test('ZIP entrega el primero durante la conversión del segundo, aísla archivos y cuenta omisiones', async () => {
    const chat = '123456789012345678@g.us';
    const primeroEnviado = Promise.withResolvers();
    const segundoIniciado = Promise.withResolvers();
    const enviados = [];
    const avisos = [];
    let temporal;
    async function convertir(ruta, _directorio, _extension, imagen) {
        if (imagen[0] === 1) await segundoIniciado.promise;
        if (imagen[0] === 2) {
            segundoIniciado.resolve();
            await primeroEnviado.promise;
        }
        if (imagen[0] === 3) throw new ErrorDeVideo('imagen inválida');
        assert.deepEqual(await readFile(ruta), imagen);
        return { webpBuffer: imagen, isAnimated: false };
    }
    const procesar = crearProcesador({
        logger: { warn() {} },
        async sendMessage(_jid, datos) {
            if (datos.text) avisos.push(datos.text);
            if (datos.sticker) {
                enviados.push(datos.sticker[0]);
                primeroEnviado.resolve();
            }
        },
    }, {
        chats: new Set([chat]),
        descargarZip: (_msg, ruta) => writeFile(ruta, zipDePrueba([1, 2, 1, 3, 4])),
        prepararTandas(ruta, carpeta) {
            temporal = carpeta;
            return prepararTandasStickers(ruta, carpeta, convertir);
        },
    });
    const ok = await procesar({
        key: { remoteJid: chat, id: 'orden' },
        message: { documentMessage: { caption: '/importarstickers', fileName: 'lote.zip' } },
    });
    assert.equal(ok, true);
    assert.deepEqual(enviados, [1, 2, 4]);
    assert.deepEqual(avisos, ['Envié 3 stickers. Omití 1 duplicado y 1 incompatible.']);
    await assert.rejects(access(temporal), { code: 'ENOENT' });
});
