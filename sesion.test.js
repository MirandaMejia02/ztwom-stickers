import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { useMultiFileAuthState } from '@whiskeysockets/baileys';
import { cargarSesion } from './sesion.js';

test('aparta una vinculación incompleta guardada y abre una sesión nueva', async t => {
    const directorio = await mkdtemp(join(tmpdir(), 'test-sesion-stickersonido-'));
    t.after(() => rm(directorio, { recursive: true, force: true }));
    const anterior = await useMultiFileAuthState(directorio);
    anterior.state.creds.me = { id: '15550000001@s.whatsapp.net' };
    anterior.state.creds.pairingCode = 'TESTCODE';
    await anterior.saveCreds();

    const nueva = await cargarSesion(directorio);
    assert.equal(nueva.state.creds.me, undefined);
    assert.equal(nueva.state.creds.pairingCode, undefined);
    assert.notDeepEqual(nueva.state.creds.noiseKey.public, anterior.state.creds.noiseKey.public);
    const archivos = await readdir(directorio);
    assert.equal(archivos.length, 1);
    assert.match(archivos[0], /^creds-vinculacion-incompleta-/);
});

test('persiste las credenciales del intento solo cuando llega la identidad firmada', async t => {
    const directorio = await mkdtemp(join(tmpdir(), 'test-sesion-stickersonido-'));
    t.after(() => rm(directorio, { recursive: true, force: true }));
    const sesion = await cargarSesion(directorio);
    sesion.state.creds.me = { id: '15550000001@s.whatsapp.net' };
    sesion.state.creds.pairingCode = 'TESTCODE';
    await sesion.saveCreds();
    assert.deepEqual(await readdir(directorio), []);

    sesion.state.creds.account = { details: Buffer.from('identidad de prueba') };
    await sesion.saveCreds();
    const recuperada = await cargarSesion(directorio);
    assert.deepEqual(recuperada.state.creds.me, sesion.state.creds.me);
    assert.deepEqual(recuperada.state.creds.account, sesion.state.creds.account);
    assert.deepEqual(await readdir(directorio), ['creds.json']);
});
