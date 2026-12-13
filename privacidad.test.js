import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearEnlacesRecientes } from './privacidad.js';

test('caducan los enlaces inactivos y reemplazar uno no expira el siguiente', t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
    const cache = crearEnlacesRecientes();
    cache.guardar('a', 'grupo', '1', 'primero');
    cache.guardar('b', 'grupo', '2', 'segundo');
    t.mock.timers.tick(1000);
    cache.guardar('b', 'grupo', '3', 'nuevo');
    t.mock.timers.tick(899000);
    assert.equal(cache.get('a'), undefined);
    assert.deepEqual(cache.get('b'), { id: '3', enlace: 'nuevo' });
    t.mock.timers.tick(1000);
    assert.equal(cache.get('b'), undefined);
});

test('la caché se limita a 200, se vacía por chat y se descarta al desconectar', () => {
    const cache = crearEnlacesRecientes();
    for (let i = 0; i <= 200; i++) cache.guardar(i, i % 2, i, 'prueba');
    assert.equal(cache.get(0), undefined);
    assert.equal(cache.get(1).id, 1);
    cache.olvidar(1);
    assert.equal(cache.get(1), undefined);
    assert.equal(cache.get(2).id, 2);
    cache.cerrar();
    assert.equal(cache.get(2), undefined);
});
