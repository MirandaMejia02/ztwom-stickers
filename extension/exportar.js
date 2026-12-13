import { abrirWhatsApp, mostrarDescarga, validarLote } from './whatsapp.js';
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
let lote;
let enlace;
const whatsapp = document.querySelector('#whatsapp');
const panel = document.querySelector('#lote');
const aviso = document.querySelector('#aviso');
const abrir = document.querySelector('#abrir');
const escritorio = document.querySelector('#escritorio');
const guardar = document.querySelector('#guardar');
const cancelar = document.querySelector('#cancelar');

function actualizarBotones() {
  const elegibles = [...entradas.values()].filter(({ listo }) => !listo);
  const bloqueado = ocupado || !!lote;
  todos.disabled = bloqueado || !elegibles.length;
  ninguno.disabled = todos.disabled;
  buscar.disabled = bloqueado;
  exportar.disabled = bloqueado || !elegibles.some(({ check }) => check.checked);
  whatsapp.disabled = exportar.disabled;
  entradas.forEach(({ check, listo }) => { check.disabled = bloqueado || listo; });
  abrir.disabled = escritorio.disabled = ocupado || !!enlace;
  guardar.disabled = abrir.disabled || lote?.descarga != null;
  cancelar.disabled = ocupado;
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

async function prepararLote(compartir) {
  const seleccion = [...entradas.values()].filter(({ check, listo }) => check.checked && !listo);
  if (ocupado || lote || !seleccion.length) return;
  if (compartir && seleccion.length > 500) {
    estado.textContent = 'Para importar, seleccioná hasta 500 stickers por ZIP.';
    return;
  }
  ocupado = true;
  actualizarBotones();
  destino.hidden = true;

  let total = 0;
  const recuperados = [];
  try {
    const servidores = [...new Set(seleccion.map(sticker => new URL(sticker.url).origin + '/*'))];
    estado.textContent = 'Preparando el ZIP de ' + seleccion.length + ' stickers…';
    if (!await chrome.permissions.request({ origins: servidores })) {
      throw new Error('El navegador necesita permiso para leer los archivos del servidor de stickers de TikTok.');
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
        total += bytes.length;
        recuperados.push({ sticker, nombre, bytes });
        sticker.info.textContent = 'En el ZIP';
      } catch {
        sticker.info.textContent = 'Archivo no disponible';
      }
      if (compartir) validarLote({ size: total }, seleccion.length);
    }
    if (!recuperados.length) throw new Error('No se pudo recuperar ningún sticker. Volvé a buscar en el chat y reintentá.');

    const slug = nombreChat.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'chat';
    const marca = new Date().toISOString().replace(/[:.]/g, '-');
    const nombre = (compartir ? 'ZtwoM' : slug) + '-' + marca + '.zip';
    const archivo = new File([armarZip(recuperados)], nombre, { type: 'application/zip' });
    if (compartir) validarLote(archivo, recuperados.length);
    lote = { archivo, stickers: recuperados.map(x => x.sticker), pedidos: seleccion.length };
    if (compartir) {
      document.querySelector('#resumen').textContent = nombre + ' · ' + (archivo.size / 1048576).toFixed(2) + ' MB';
      estado.textContent = resumen('listos para compartir');
      aviso.textContent = '';
      escritorio.textContent = 'Guardar y mostrar en carpeta';
      cancelar.textContent = 'Cancelar';
      panel.hidden = false;
    }
  } catch (error) {
    for (const { sticker } of recuperados) sticker.info.textContent = 'Pendiente';
    estado.textContent = 'ZIP pendiente. ' + error.message;
  } finally {
    ocupado = false;
    actualizarBotones();
  }
  if (!lote) return;
  if (compartir) abrir.focus();
  else await descargarLote();
}

function resumen(accion) {
  return lote.stickers.length + ' de ' + lote.pedidos + ' ' + accion + '.' +
    (lote.stickers.length < lote.pedidos ? ' Los que faltan siguen seleccionados para reintentar.' : '');
}

function descartar(motivo) {
  enlace?.cerrar();
  enlace = null;
  for (const sticker of lote.stickers) {
    if (!sticker.listo) sticker.info.textContent = 'Sticker ' + sticker.numero;
  }
  lote = null;
  panel.hidden = true;
  estado.textContent = motivo;
  actualizarBotones();
}

async function verEnCarpeta() {
  try {
    if (await mostrarDescarga(chrome.downloads, lote.descarga)) {
      aviso.textContent = 'Arrastrá el ZIP seleccionado al chat de WhatsApp. El archivo queda guardado en tu equipo.';
    } else {
      lote.descarga = null;
      escritorio.textContent = 'Guardar y mostrar en carpeta';
      aviso.textContent = 'Ya no se encuentra la descarga. Podés volver a guardar el ZIP.';
    }
  } catch {
    aviso.textContent = 'El ZIP se descargó. Abrí las descargas con Ctrl + J y elegí Mostrar en carpeta.';
  }
}

async function descargarLote(mostrar = false) {
  if (!lote || ocupado || enlace) return;
  ocupado = true;
  actualizarBotones();
  const nombreZip = lote.archivo.name;
  let zipUrl;
  try {
    if (mostrar && lote.descarga != null) return await verEnCarpeta();
    zipUrl = URL.createObjectURL(lote.archivo);
    estado.textContent = mostrar ? 'Guardando el ZIP para WhatsApp de escritorio…' : 'Elegí dónde guardar el ZIP.';
    const id = await chrome.downloads.download({
      url: zipUrl,
      filename: 'ZtwoM-TikTok/' + nombreZip,
      conflictAction: 'uniquify',
      saveAs: !mostrar
    });
    await esperarArchivo(id);

    for (const sticker of lote.stickers) {
      sticker.listo = true;
      sticker.check.checked = false;
      sticker.info.textContent = 'Guardado';
    }
    destino.textContent = nombreZip;
    destino.hidden = false;
    estado.textContent = resumen('guardados en el ZIP');
    if (mostrar) {
      lote.descarga = id;
      escritorio.textContent = 'Mostrar en carpeta';
      cancelar.textContent = 'Cerrar';
      await verEnCarpeta();
    } else {
      panel.hidden = true;
      lote = null;
    }
  } catch (error) {
    if (panel.hidden) descartar('ZIP pendiente. ' + error.message);
    else {
      estado.textContent = resumen('listos para compartir');
      aviso.textContent = 'No se completó la descarga. El ZIP sigue listo para reintentar.';
    }
  } finally {
    if (zipUrl) URL.revokeObjectURL(zipUrl);
    ocupado = false;
    actualizarBotones();
  }
}

abrir.addEventListener('click', () => {
  if (!lote || ocupado || enlace) return;
  aviso.textContent = 'Abriendo WhatsApp Web…';
  cancelar.textContent = 'Cancelar';
  enlace = abrirWhatsApp(lote.archivo, lote.stickers.length, mensaje => {
    aviso.textContent = mensaje;
    cancelar.textContent = 'Cerrar';
    enlace = null;
    actualizarBotones();
  });
  actualizarBotones();
});
escritorio.addEventListener('click', () => descargarLote(true));
document.querySelector('#copiar').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText('/importarstickers');
    aviso.textContent = 'Comando copiado.';
  } catch {
    aviso.textContent = 'Copiá este comando manualmente → /importarstickers';
  }
});
cancelar.addEventListener('click', () => descartar(lote.stickers[0].listo
  ? 'Se cerró el panel. La descarga queda en tu equipo.'
  : 'Se descartó la copia del exportador. Tu selección sigue disponible.'));
guardar.addEventListener('click', () => descargarLote());
whatsapp.addEventListener('click', () => prepararLote(true));
buscar.addEventListener('click', escanear);
exportar.addEventListener('click', () => prepararLote(false));
for (const [boton, marcar] of [[todos, true], [ninguno, false]]) {
  boton.addEventListener('click', () => {
    entradas.forEach(({ check, listo }) => { if (!listo) check.checked = marcar; });
    actualizarBotones();
  });
}
escanear();
