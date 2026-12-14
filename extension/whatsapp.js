const ORIGEN = 'https://web.whatsapp.com';
const BLOQUE = 384 * 1024;
const MANUAL = 'Podés descargar el ZIP y enviarlo como documento.';

export function validarLote(archivo, cantidad) {
  if (cantidad < 1 || cantidad > 500 || archivo.size > 100 * 1024 * 1024) {
    throw new Error('El bot admite hasta 500 stickers y 100 MB por ZIP. Seleccioná menos stickers.');
  }
}

// Volver a mostrar el mismo archivo evita crear otro ZIP con cada clic.
export async function mostrarDescarga(descargas, id) {
  const [archivo] = await descargas.search({ id });
  if (!archivo || archivo.state !== 'complete' || archivo.exists === false) return false;
  await descargas.show(id);
  return true;
}

// Los puertos de Chromium pueden serializar a JSON. Solo viaja un bloque por solicitud.
export async function bloqueZip(archivo, inicio) {
  const bytes = new Uint8Array(await archivo.slice(inicio, inicio + BLOQUE).arrayBuffer());
  let texto = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    texto += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return { datos: btoa(texto), longitud: bytes.length };
}

export function abrirWhatsApp(archivo, cantidad, terminar) {
  const nombre = 'ztwom-' + crypto.randomUUID();
  let tabId, puerto, cargando;
  let cerrado = false;
  const limite = setTimeout(() => cerrar('Venció la transferencia. Volvé a abrir WhatsApp Web.'), 180000);

  function cerrar(mensaje) {
    if (cerrado) return;
    cerrado = true;
    clearTimeout(limite);
    chrome.runtime.onConnect.removeListener(conectar);
    chrome.tabs.onRemoved.removeListener(alCerrar);
    chrome.tabs.onUpdated.removeListener(alCargar);
    puerto?.disconnect();
    if (mensaje) terminar(mensaje);
  }
  function alCerrar(id) {
    if (id === tabId) cerrar('Se cerró WhatsApp Web. El ZIP sigue listo.');
  }
  function conectar(port) {
    const origen = port.sender;
    if (cerrado || puerto || port.name !== nombre || origen?.tab?.id !== tabId ||
        origen.frameId !== 0 || origen.origin !== ORIGEN) return;
    puerto = port;
    port.postMessage({ listo: true });
    let inicio = 0;
    let leyendo = false;
    port.onDisconnect.addListener(() => cerrar('WhatsApp Web se desconectó. El ZIP sigue listo.'));
    port.onMessage.addListener(async accion => {
      if (cerrado) return;
      if (accion === 'cancelar') return cerrar('Se canceló la acción. El ZIP sigue listo.');
      if (accion === 'adjunto') return cerrar('Revisá la vista previa en WhatsApp Web y confirmá el envío.');
      if (accion !== 'siguiente' || leyendo || inicio >= archivo.size) return cerrar(MANUAL);
      leyendo = true;
      try {
        const bloque = await bloqueZip(archivo, inicio);
        if (cerrado) return;
        inicio += bloque.longitud;
        port.postMessage({ datos: bloque.datos, fin: inicio === archivo.size });
      } catch {
        cerrar('Se interrumpió la transferencia. ' + MANUAL);
      } finally {
        leyendo = false;
      }
    });
  }

  async function alCargar(id, cambio) {
    if (id !== tabId || cambio.status !== 'complete' || cerrado || cargando) return;
    cargando = true;
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        func: mostrarAdjunto,
        args: [nombre, archivo.name, archivo.size, cantidad]
      });
    } catch {
      cerrar('No se pudo abrir el panel en WhatsApp Web. ' + MANUAL);
    }
  }

  async function iniciar() {
    const patron = ORIGEN + '/*';
    const permitido = await chrome.permissions.request({ origins: [patron] });
    if (!permitido) return cerrar('Sin permiso para WhatsApp Web. ' + MANUAL);
    if (cerrado) return;
    const [existente] = await chrome.tabs.query({ url: patron, currentWindow: true });
    if (cerrado) return;
    const tab = existente ? await chrome.tabs.update(existente.id, { active: true })
      : await chrome.tabs.create({ url: ORIGEN + '/' });
    if (cerrado) return;
    tabId = tab.id;
    chrome.runtime.onConnect.addListener(conectar);
    chrome.tabs.onRemoved.addListener(alCerrar);
    chrome.tabs.onUpdated.addListener(alCargar);
    await alCargar(tabId, await chrome.tabs.get(tabId));
  }
  iniciar().catch(() => cerrar('No se pudo acceder a WhatsApp Web. ' + MANUAL));
  return { cerrar };
}

// Se ejecuta en el mundo aislado de la extensión. El usuario elige el chat y confirma el envío.
function mostrarAdjunto(canal, nombre, tamano, cantidad) {
  if (location.origin !== 'https://web.whatsapp.com') throw new Error('Origen incorrecto');
  globalThis.ztwomCancelarAdjunto?.();
  const puerto = chrome.runtime.connect({ name: canal });
  const panel = document.createElement('div');
  panel.style.cssText = 'all:initial;position:fixed;top:78px;right:18px;z-index:2147483647;max-width:min(360px,90vw)';
  const raiz = panel.attachShadow({ mode: 'closed' });
  const caja = document.createElement('div');
  caja.style.cssText = 'font:15px/1.4 system-ui;background:#151720;color:white;border:1px solid #608579;padding:16px;border-radius:14px;box-shadow:0 6px 28px #0005';
  const texto = document.createElement('div');
  texto.setAttribute('role', 'status');
  texto.textContent = 'ZtwoM · ' + cantidad + ' stickers. Elegí el chat y adjuntá el ZIP. Usá /importarstickers en el pie.';
  caja.append(texto);
  function boton(etiqueta, accion) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = etiqueta;
    b.style.cssText = 'background:#9fe7be;color:#15291e;font:600 14px system-ui;border:0;border-radius:8px;padding:10px 14px;margin:12px 8px 0 0;cursor:pointer';
    b.onclick = e => { if (e.isTrusted) accion(); };
    caja.append(b);
    return b;
  }
  const editor = () => document.querySelector('#main footer [contenteditable="true"]');
  const titulo = () => document.querySelector('#main header [title]')?.title;
  let campo, chat, recibido = 0;
  const partes = [];
  const adjuntar = boton('Adjuntar ZIP', () => {
    campo = editor();
    if (!campo?.getClientRects().length) {
      texto.textContent = 'Abrí un chat donde puedas escribir y volvé a pulsar Adjuntar ZIP.';
      return;
    }
    chat = titulo();
    adjuntar.disabled = true;
    puerto.postMessage('siguiente');
  });
  const cancelar = boton('Cancelar', () => {
    puerto.postMessage('cancelar');
    quitar();
  });
  raiz.append(caja);
  document.body.append(panel);

  const espera = setTimeout(() => { puerto.disconnect(); quitar(); }, 8000);
  function quitar() {
    clearTimeout(espera);
    partes.length = 0;
    panel.remove();
    if (globalThis.ztwomCancelarAdjunto === limpiar) delete globalThis.ztwomCancelarAdjunto;
  }
  function limpiar() { puerto.disconnect(); quitar(); }
  globalThis.ztwomCancelarAdjunto = limpiar;
  adjuntar.disabled = true;
  puerto.onDisconnect.addListener(quitar);
  puerto.onMessage.addListener(({ datos, fin, listo }) => {
    if (listo) {
      clearTimeout(espera);
      adjuntar.disabled = false;
      return;
    }
    if (!panel.isConnected) return;
    const bytes = Uint8Array.from(atob(datos), c => c.charCodeAt(0));
    partes.push(bytes);
    recibido += bytes.length;
    texto.textContent = 'Preparando documento · ' + Math.round(recibido * 100 / tamano) + ' %';
    if (!fin) return puerto.postMessage('siguiente');
    if (recibido !== tamano || campo !== editor() || chat !== titulo() || !campo.getClientRects().length) {
      texto.textContent = 'Cambió el chat o se interrumpió la transferencia. Cancelá y reintentá desde ZtwoM.';
      partes.length = 0;
      return;
    }
    const archivo = new File(partes, nombre, { type: 'application/zip' });
    partes.length = 0;
    const datosZip = new DataTransfer();
    datosZip.items.add(archivo);
    const documentos = document.querySelectorAll('input[type="file"][accept="*"],input[type="file"][accept="*/*"]');
    if (documentos.length === 1 && !documentos[0].disabled) {
      documentos[0].files = datosZip.files;
      documentos[0].dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      campo.focus();
      campo.dispatchEvent(new ClipboardEvent('paste', { clipboardData: datosZip, bubbles: true, cancelable: true }));
    }
    texto.textContent = 'Revisá el ZIP y el chat. Escribí /importarstickers en el pie y enviá. Si no aparece el ZIP, descargalo desde ZtwoM y adjuntalo como documento.';
    adjuntar.remove();
    cancelar.textContent = 'Cerrar';
    cancelar.onclick = quitar;
    puerto.onDisconnect.removeListener(quitar);
    puerto.postMessage('adjunto');
    setTimeout(quitar, 30000);
  });
}
