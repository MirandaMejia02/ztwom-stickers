import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const leer = ruta => readFile(new URL(ruta, import.meta.url), 'utf8');
const android = process.argv[2] === '--android';
const destino = resolve(process.argv[android ? 3 : 2] ?? (android ? 'ZtwoM-Android.user.js' : 'ZtwoM-Safari.user.js'));
const [licencia, chat, zip, html, cssBase, css, descarga, puente, script] = await Promise.all([
  leer('LICENSE'),
  leer('extension/chat.js'),
  leer('extension/zip.js'),
  leer('safari/userscript.html'),
  leer('extension/exportar.css'),
  leer('safari/userscript.css'),
  leer('safari/descarga.js'),
  android ? leer('safari/puente-android.js') : '',
  leer('safari/userscript.js')
]);
const metadata = [
  '// ==UserScript==',
  '// @name ZtwoM · Exportar stickers de TikTok',
  '// @namespace https://github.com/MirandaMejia02/ztwom-stickers',
  '// @version ' + (android ? '1.1.4' : '1.1.2'),
  '// @description Exportá a un ZIP los stickers del chat abierto de TikTok Web.',
  '// @match https://www.tiktok.com/messages*',
  '// @match https://tiktok.com/messages*',
  '// @noframes',
  '// @run-at document-end',
  '// @inject-into content',
  '// @grant GM.xmlHttpRequest',
  ...(android ? [
    '// @connect ibyteimg.com',
    '// @connect tiktokcdn.com',
    '// @connect tiktokcdn-us.com',
    '// @connect 127.0.0.1'
  ] : []),
  '// ==/UserScript=='
].join('\n');
const codigo = [
  metadata,
  '/*\n' + licencia.trim() + '\n*/',
  '(() => {',
  "'use strict';",
  'if (!/^\\/messages(?:\\/|$)/.test(location.pathname)) return;',
  'const HTML_USERSCRIPT = ' + JSON.stringify(html) + ';',
  'const CSS_EXPORTADOR = ' + JSON.stringify(cssBase) + ';',
  'const CSS_USERSCRIPT = ' + JSON.stringify(css) + ';',
  'const EXPORTADOR_ANDROID = ' + android + ';',
  chat.replace(/^export /gm, ''),
  zip.replace(/^export /gm, ''),
  descarga,
  puente,
  script,
  '})();',
  ''
].join('\n');
await writeFile(destino, codigo, 'utf8');
console.log(destino);
