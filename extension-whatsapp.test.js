import test from 'node:test';
import assert from 'node:assert/strict';
import { armarZip } from './extension/zip.js';
import { bloqueZip, mostrarDescarga, validarLote, abrirWhatsApp } from './extension/whatsapp.js';

test('reconstruye el ZIP exacto al atravesar varios bloques del puerto', async () => {
  const archivo = armarZip([
    { nombre: 'uno.webp', bytes: new Uint8Array(802543).fill(170) },
    { nombre: 'dos.gif', bytes: Uint8Array.of(0, 127, 255) }
  ]);
  const partes = [];
  for (let pos = 0; pos < archivo.size;) {
    const { datos, longitud } = await bloqueZip(archivo, pos);
    const bytes = Buffer.from(datos, 'base64');
    assert.ok(longitud > 0 && bytes.length === longitud);
    partes.push(bytes);
    pos += longitud;
  }
  assert.ok(partes.length > 1);
  assert.deepEqual(Buffer.concat(partes), Buffer.from(await archivo.arrayBuffer()));
});

test('respeta los límites de importación de Windows', () => {
  const size = 100 * 1024 * 1024;
  validarLote({ size }, 500);
  assert.throws(() => validarLote({ size: size + 1 }, 1), /100 MB/);
  assert.throws(() => validarLote({ size: 10 }, 501), /500/);
});

test('muestra solo el ZIP completado y reutiliza el id de descarga', async () => {
  const vistos = [];
  const api = {
    async search({ id }) { return [{ id, state: 'complete', exists: true }]; },
    show(id) { vistos.push(id); }
  };
  assert.equal(await mostrarDescarga(api, 17), true);
  assert.equal(await mostrarDescarga(api, 17), true);
  assert.deepEqual(vistos, [17, 17]);
});

test('si el ZIP desaparece o se interrumpe, permite volver a descargarlo', async () => {
  for (const resultado of [[], [{ state: 'interrupted' }], [{ state: 'complete', exists: false }]]) {
    assert.equal(await mostrarDescarga({
      async search() { return resultado; },
      show() { assert.fail('No debería abrir el Explorador'); }
    }, 8), false);
  }
});

test('si se deniega el permiso web no abre una pestaña ni transfiere datos', async t => {
  const evento = { removeListener() {} };
  const pedidos = [];
  globalThis.chrome = {
    permissions: { async request(opciones) { pedidos.push(opciones); return false; } },
    tabs: { onRemoved: evento, onUpdated: evento },
    runtime: { onConnect: evento }
  };
  t.after(() => { delete globalThis.chrome; });
  const mensaje = await new Promise(resolve => abrirWhatsApp({}, 1, resolve));
  assert.match(mensaje, /Sin permiso/);
  assert.deepEqual(pedidos, [{ origins: ['https://web.whatsapp.com/*'] }]);
});
