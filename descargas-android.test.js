import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { descargarFotoInstagram, motivoDescargaAndroid } from './descargas.js';

const publicacion = new URL('https://www.instagram.com/p/InstagramFoto/');
const completa = 'https://scontent.cdninstagram.com/foto.png';
const recortada = 'https://scontent.cdninstagram.com/foto.png?stp=c12.0.300.300a';
const vistaPrevia = `<meta property="og:type" content="article">
<meta property="og:url" content="${publicacion.href}">
<meta property="og:image" content="${recortada}">`;
const comoHtml = html => new Response(html, { headers: { 'content-type': 'text/html' } });

test('usa la foto pública completa al encontrar una vista previa recortada', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'ztwom-descarga-foto-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const datos = { data: { xig_polaris_media: { if_not_gated_logged_out: {
        code: 'InstagramFoto', media_type: 1, original_width: 640, original_height: 480,
        image_versions2: { candidates: [
            { url: recortada, width: 300, height: 300 },
            { url: completa, width: 640, height: 480 },
        ] },
    } } } };
    const contenido = Buffer.from('datos de la foto de prueba');
    const visitas = [];
    const { foto } = await descargarFotoInstagram(publicacion, dir, new AbortController().signal, async (url, opciones) => {
        visitas.push(url.href);
        assert.equal(opciones.redirect, 'error');
        return url.href === publicacion.href
            ? comoHtml(`${vistaPrevia}<script type="application/json">${JSON.stringify(datos)}</script>`)
            : new Response(contenido, { headers: { 'content-type': 'image/png' } });
    });
    assert.deepEqual(visitas, [publicacion.href, completa]);
    assert.equal(foto.fileName, 'Instagram.png');
    assert.deepEqual(await readFile(foto.url), contenido);
});

test('no devuelve una vista previa recortada ni una miniatura de video como foto', async () => {
    for (const [html, aviso] of [
        [vistaPrevia, /vista previa recortada/],
        [`${vistaPrevia}<meta property="og:video" content="https://www.instagram.com/">`, /foto pública/],
        [vistaPrevia.replace('scontent.cdninstagram.com', 'example.com'), /foto pública/],
    ]) {
        await assert.rejects(descargarFotoInstagram(publicacion, '', new AbortController().signal, async url => {
            assert.equal(url.href, publicacion.href);
            return comoHtml(html);
        }), aviso);
    }
});

test('distingue marca, tamaño y conexión con evidencia del descargador', () => {
    const sinFormato = 'ERROR: Requested format is not available.';
    const candidato = { ext: 'mp4', protocol: 'https', format_id: 'video', filesize: 10 };
    const opciones = { maxBytes: 25, aviso: 'El video supera los 25 MB.' };
    assert.match(motivoDescargaAndroid(sinFormato, {
        ...opciones, formatos: [{ ...candidato, format_id: 'download_0' }],
    }), /MP4 compatible sin marca de agua/);
    assert.equal(motivoDescargaAndroid(sinFormato, { ...opciones, formatos: [{ ...candidato, filesize: 26 }] }), opciones.aviso);
    assert.equal(motivoDescargaAndroid(sinFormato, { ...opciones, formatos: [{ ...candidato, filesize: undefined }] }), undefined);
    assert.equal(motivoDescargaAndroid('[download] File is larger than max-filesize', opciones), opciones.aviso);
    assert.match(motivoDescargaAndroid('ERROR: [SSL: RECORD_LAYER_FAILURE] record layer failure'), /Falló la conexión/);
    assert.match(motivoDescargaAndroid('ERROR: login required'), /restringe el acceso/);
});
