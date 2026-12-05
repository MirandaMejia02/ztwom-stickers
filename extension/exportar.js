import { armarZip } from './zip.js';
import { identificarSticker, leerChat } from './chat.js';

const tabId = Number(new URL(location.href).searchParams.get('origen'));
const buscar = document.querySelector('#buscar');
const todos = document.querySelector('#todos');
const ninguno = document.querySelector('#ninguno');
const exportar = document.querySelector('#exportar');
const estado = document.querySelector('#estado');
const destino = document.querySelector('#destino');
const grilla = document.querySelector('#stickers');
const entradas = new Map();
let cuentaActual;
let nombreChat;
let ocupado = false;

function actualizarBotones() {
  const elegibles = [...entradas.values()].filter(({ listo }) => !listo);
  todos.disabled = ocupado || !elegibles.length;
  ninguno.disabled = todos.disabled;
  buscar.disabled = ocupado;
  exportar.disabled = ocupado || !elegibles.some(({ check }) => check.checked);
}

function agregarVista(datos) {
  const item = document.createElement('label');
  const check = document.createElement('input');
  const img = document.createElement('img');
  const info = document.createElement('small');
  const numero = entradas.size + 1;

  check.type = 'checkbox';
  check.checked = true;
  check.setAttribute('aria-label', 'Seleccionar sticker ' + numero);
  check.addEventListener('change', actualizarBotones);
  img.src = datos.url;
  img.loading = 'lazy';
  img.alt = '';
  img.referrerPolicy = 'no-referrer';
  info.textContent = 'Sticker ' + numero;
  item.append(check, img, info);
  grilla.append(item);
  entradas.set(datos.clave, { ...datos, check, img, info, numero, listo: false });
}

async function escanear() {
  ocupado = true;
  actualizarBotones();
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId },
      func: leerChat
    });
    if (result.error) throw new Error(result.error);
    if (cuentaActual && cuentaActual !== result.cuenta) {
      throw new Error('La pestaña de TikTok cambió de chat. Abrí la extensión desde esa conversación para empezar otro lote.');
    }
    cuentaActual = result.cuenta;
    nombreChat = result.chat;
    document.querySelector('#chat').textContent = nombreChat;
    let omitidos = 0;

    for (const origen of result.stickers) {
      const datos = identificarSticker(origen);
      if (!datos) {
        omitidos += 1;
        continue;
      }
      const anterior = entradas.get(datos.clave);
      if (anterior) {
        if (anterior.url !== datos.url && !anterior.listo) {
          anterior.url = datos.url;
          anterior.img.src = datos.url;
        }
      } else {
        agregarVista(datos);
      }
    }
    const aviso = omitidos ? ' Se omitieron ' + omitidos + ' archivos con formato u origen desconocido.' : '';
    estado.textContent = entradas.size
      ? entradas.size + ' stickers únicos. Revisá la selección antes de descargar.' + aviso
      : 'Este tramo del chat no tiene stickers disponibles. Desplazate en TikTok y volvé a buscar.' + aviso;
  } catch (error) {
    estado.textContent = /Cannot access|No tab|not allowed/i.test(error.message)
      ? 'Volvé a la pestaña de TikTok Web y abrí la extensión desde el chat que querés exportar.'
      : error.message;
  } finally {
    ocupado = false;
    actualizarBotones();
  }
}

function esperarArchivo(id) {
  return new Promise((resolve, reject) => {
    const cerrar = () => {
      clearTimeout(limite);
      chrome.downloads.onChanged.removeListener(cambio);
    };
    const resultado = (estado, error) => {
      if (estado === 'complete') {
        cerrar();
        resolve();
      }
      if (estado === 'interrupted') {
        cerrar();
        reject(new Error(error || 'La descarga se interrumpió.'));
      }
    };
    const cambio = delta => {
      if (delta.id === id) resultado(delta.state?.current, delta.error?.current);
    };
    const limite = setTimeout(() => {
      cerrar();
      void chrome.downloads.cancel(id).catch(() => {});
      reject(new Error('Se agotó el tiempo de descarga.'));
    }, 30000);

    chrome.downloads.onChanged.addListener(cambio);
    chrome.downloads.search({ id }).then(([item]) => {
      if (item) resultado(item.state, item.error);
    }).catch(error => {
      cerrar();
      reject(error);
    });
  });
}

async function descargarLote() {
  const seleccion = [...entradas.values()].filter(({ check, listo }) => check.checked && !listo);
  if (!seleccion.length) return;
  ocupado = true;
  actualizarBotones();
  entradas.forEach(({ check }) => { check.disabled = true; });
  destino.hidden = true;

  let zipUrl;
  const recuperados = [];
  try {
    const servidores = [...new Set(seleccion.map(sticker => new URL(sticker.url).origin + '/*'))];
    estado.textContent = 'Preparando el ZIP de ' + seleccion.length + ' stickers…';
    if (!await chrome.permissions.request({ origins: servidores })) {
      throw new Error('Brave necesita permiso para leer los archivos del servidor de stickers de TikTok.');
    }

    for (const [i, sticker] of seleccion.entries()) {
      estado.textContent = 'Recuperando ' + (i + 1) + ' de ' + seleccion.length + '…';
      try {
        const respuesta = await fetch(sticker.url, {
          credentials: 'omit',
          signal: AbortSignal.timeout(8000)
        });
        if (!respuesta.ok || !/^(?:image\/|video\/mp4|application\/octet-stream)/i.test(
          respuesta.headers.get('content-type') || ''
        )) throw new Error('Formato de descarga inesperado');

        const bytes = new Uint8Array(await respuesta.arrayBuffer());
        if (!bytes.length) throw new Error('Archivo vacío');
        const nombre = 'sticker-' + String(sticker.numero).padStart(3, '0') + '.' + sticker.extension;
        recuperados.push({ sticker, nombre, bytes });
        sticker.info.textContent = 'En el ZIP';
      } catch {
        sticker.info.textContent = 'Archivo no disponible';
      }
    }
    if (!recuperados.length) throw new Error('No se pudo recuperar ningún sticker. Volvé a buscar en el chat y reintentá.');

    const slug = nombreChat.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'chat';
    const marca = new Date().toISOString().replace(/[:.]/g, '-');
    const nombreZip = slug + '-' + marca + '.zip';
    zipUrl = URL.createObjectURL(armarZip(recuperados));
    estado.textContent = 'Elegí dónde guardar el ZIP con ' + recuperados.length + ' stickers.';
    const id = await chrome.downloads.download({
      url: zipUrl,
      filename: 'ZtwoM-TikTok/' + nombreZip,
      conflictAction: 'uniquify',
      saveAs: true
    });
    await esperarArchivo(id);

    for (const { sticker } of recuperados) {
      sticker.listo = true;
      sticker.check.checked = false;
      sticker.info.textContent = 'Guardado';
    }
    destino.textContent = nombreZip;
    destino.hidden = false;
    const fallidos = seleccion.length - recuperados.length;
    estado.textContent = recuperados.length + ' de ' + seleccion.length + ' guardados en el ZIP.' +
      (fallidos ? ' Los que faltan siguen seleccionados para reintentar.' : '');
  } catch (error) {
    for (const { sticker } of recuperados) sticker.info.textContent = 'Pendiente de guardar';
    estado.textContent = 'ZIP pendiente. ' + error.message;
  } finally {
    if (zipUrl) URL.revokeObjectURL(zipUrl);
    entradas.forEach(({ check, listo }) => { check.disabled = listo; });
    ocupado = false;
    actualizarBotones();
  }
}


buscar.addEventListener('click', escanear);
exportar.addEventListener('click', descargarLote);
for (const [boton, marcar] of [[todos, true], [ninguno, false]]) {
  boton.addEventListener('click', () => {
    entradas.forEach(({ check, listo }) => { if (!listo) check.checked = marcar; });
    actualizarBotones();
  });
}
escanear();
