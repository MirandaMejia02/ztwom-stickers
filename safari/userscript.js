const panel = document.createElement('div');
const sombra = panel.attachShadow({ mode: 'closed' });
const estilos = new CSSStyleSheet();
estilos.replaceSync(CSS_EXPORTADOR.replace(':root', ':host') + '\n' + CSS_USERSCRIPT);
sombra.adoptedStyleSheets = [estilos];

const plantilla = new DOMParser().parseFromString(HTML_USERSCRIPT, 'text/html');
sombra.append(...plantilla.body.children);
const abrir = sombra.querySelector('#ztwom-abrir');
const dialogo = sombra.querySelector('dialog');
const grilla = sombra.querySelector('#stickers');
const estado = sombra.querySelector('#estado');
const preparar = sombra.querySelector('#exportar');
const compartir = sombra.querySelector('#compartir');
const cancelarEnvio = sombra.querySelector('#cancelar-envio');
const confirmarEnvio = sombra.querySelector('#confirmar-envio');
const descargar = sombra.querySelector('#descargar');
const enviarWhatsApp = sombra.querySelector('#enviar-whatsapp');
let urlZip;
let archivoZip;
let cantidadZip = 0;
let envioEnCurso;
let cuentaAbierta;
let opciones = [];
let loteActivo;

function limpiarZip() {
  compartir.hidden = true;
  cancelarEnvio.hidden = true;
  confirmarEnvio.hidden = true;
  confirmarEnvio.disabled = false;
  descargar.hidden = true;
  enviarWhatsApp.hidden = true;
  descargar.removeAttribute('href');
  envioEnCurso?.abort();
  envioEnCurso = undefined;
  if (urlZip) URL.revokeObjectURL(urlZip);
  urlZip = undefined;
  archivoZip = undefined;
  cantidadZip = 0;
}

function mostrarSeleccion() {
  loteActivo = undefined;
  limpiarZip();
  grilla.replaceChildren();
  preparar.disabled = true;
  cuentaAbierta = undefined;
  opciones = [];
  const lectura = leerChat();
  if (lectura.error) {
    estado.textContent = lectura.error;
    return;
  }
  cuentaAbierta = lectura.cuenta;
  const stickers = new Map();
  for (const origen of lectura.stickers) {
    const datos = identificarSticker(origen);
    if (datos) stickers.set(datos.clave, datos);
  }
  for (const [indice, sticker] of [...stickers.values()].entries()) {
    const tarjeta = document.createElement('label');
    const seleccion = document.createElement('input');
    seleccion.type = 'checkbox';
    seleccion.checked = true;
    const miniatura = document.createElement('img');
    miniatura.alt = '';
    miniatura.loading = 'lazy';
    miniatura.referrerPolicy = 'no-referrer';
    miniatura.src = sticker.url;
    const nombre = document.createElement('small');
    nombre.textContent = 'Sticker ' + (indice + 1);
    tarjeta.append(seleccion, miniatura, nombre);
    grilla.append(tarjeta);
    opciones.push({ sticker, seleccion, numero: indice + 1 });
  }
  preparar.disabled = stickers.size === 0;
  estado.textContent = stickers.size
    ? 'Stickers en ' + lectura.chat + ' (' + stickers.size + '). Revisá la selección.'
    : 'No hay stickers cargados en este tramo. Cerrá el panel, desplazate en el chat y volvé a abrirlo.';
}

async function prepararZip() {
  const lectura = leerChat();
  if (lectura.error || lectura.cuenta !== cuentaAbierta) {
    estado.textContent = 'Volvé a abrir ZtwoM desde el chat que querés exportar.';
    return;
  }
  const seleccion = opciones.filter(({ seleccion }) => seleccion.checked);
  if (!seleccion.length) return;
  const lote = {};
  loteActivo = lote;
  preparar.disabled = true;
  opciones.forEach(({ seleccion }) => { seleccion.disabled = true; });
  limpiarZip();

  try {
    const archivos = [];
    let errorDescarga;
    for (const [indice, { sticker, numero }] of seleccion.entries()) {
      if (!dialogo.open || loteActivo !== lote) return;
      estado.textContent = 'Recuperando ' + (indice + 1) + ' de ' + seleccion.length + '…';
      try {
        const { bytes, extension } = await leerArchivo(sticker);
        const nombre = 'sticker-' + String(indice + 1).padStart(3, '0') + '.' + extension;
        archivos.push({ nombre, bytes });
      } catch (error) {
        errorDescarga ??= 'Sticker ' + numero + ' · ' +
          (error?.message || 'No se pudo descargar el archivo.');
      }
    }
    if (!dialogo.open || loteActivo !== lote) return;
    if (!archivos.length) throw new Error(errorDescarga);
    const slug = lectura.chat.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'chat';
    const fecha = new Date().toISOString().replace(/[:.]/g, '-');
    const nombre = slug + '-' + fecha + '.zip';
    const zip = armarZip(archivos);
    archivoZip = new File([zip], nombre, { type: zip.type });
    cantidadZip = archivos.length;
    urlZip = URL.createObjectURL(archivoZip);
    descargar.download = nombre;
    descargar.href = urlZip;
    descargar.hidden = false;
    compartir.hidden = EXPORTADOR_ANDROID || !(typeof navigator.share === 'function' &&
      navigator.canShare?.({ files: [archivoZip] }));
    enviarWhatsApp.hidden = !EXPORTADOR_ANDROID;
    estado.textContent = archivos.length + ' de ' + seleccion.length + ' stickers listos en el ZIP.' +
      (errorDescarga ? ' ' + errorDescarga : '');
  } catch (error) {
    estado.textContent = error?.message || 'No pude preparar el ZIP. Volvé a intentarlo.';
  } finally {
    if (loteActivo === lote) {
      loteActivo = undefined;
      preparar.disabled = false;
      opciones.forEach(({ seleccion }) => { seleccion.disabled = false; });
    }
  }
}

abrir.addEventListener('click', () => {
  mostrarSeleccion();
  dialogo.showModal();
});
dialogo.addEventListener('close', () => {
  if (dialogo.open) return;
  loteActivo = undefined;
  limpiarZip();
});
grilla.addEventListener('change', () => {
  if (archivoZip) {
    limpiarZip();
    estado.textContent = 'Prepará el ZIP con la nueva selección.';
  }
  preparar.disabled = Boolean(loteActivo) || !opciones.some(({ seleccion }) => seleccion.checked);
});
preparar.addEventListener('click', prepararZip);
if (EXPORTADOR_ANDROID) {
  enviarWhatsApp.addEventListener('click', evento => {
    if (!archivoZip || envioEnCurso) {
      evento.preventDefault();
      return;
    }
    if (archivoZip.size > LIMITE_ZTWOM) {
      evento.preventDefault();
      estado.textContent = 'El ZIP supera 100 MB. Prepará una selección más pequeña.';
      return;
    }
    const archivo = archivoZip;
    const token = azarZtwoM(32);
    const enlace = new URL('ztwom://whatsapp/recibir-zip');
    enlace.searchParams.set('token', token);
    enlace.searchParams.set('nombre', archivo.name);
    enviarWhatsApp.href = enlace.href;
    const envio = new AbortController();
    envioEnCurso = envio;
    estado.textContent = 'Abrí ZtwoM cuando Firefox te lo pregunte…';
    void pasarZipAZtwoM(archivo, token, envio.signal).then(() => {
      if (envioEnCurso !== envio) return;
      limpiarZip();
      estado.textContent = 'Revisá la selección en ZtwoM. Para volver a enviarla, prepará otro ZIP.';
    }).catch(() => {
      if (envioEnCurso !== envio) return;
      envioEnCurso = undefined;
      estado.textContent = 'No pude pasar el ZIP a ZtwoM. Reintentá o usá Descargar ZIP.';
    });
  });
}
compartir.addEventListener('click', () => {
  if (!archivoZip) return;
  compartir.hidden = true;
  cancelarEnvio.hidden = false;
  confirmarEnvio.hidden = false;
  estado.textContent = cantidadZip === 1 ? '¿Enviar 1 sticker a WhatsApp?' :
    '¿Enviar ' + cantidadZip + ' stickers a WhatsApp?';
});
cancelarEnvio.addEventListener('click', () => {
  limpiarZip();
  estado.textContent = 'Envío cancelado. Prepará el ZIP para volver a intentarlo.';
});
confirmarEnvio.addEventListener('click', async () => {
  if (!archivoZip) return;
  const archivo = archivoZip;
  confirmarEnvio.disabled = true;
  try {
    await navigator.share({ files: [archivo] });
    if (archivoZip !== archivo) return;
    limpiarZip();
    estado.textContent = 'ZIP compartido. Prepará otro ZIP para volver a enviarlo.';
  } catch (error) {
    if (archivoZip !== archivo) return;
    if (error.name === 'AbortError') {
      limpiarZip();
      estado.textContent = 'Envío cancelado. Prepará el ZIP para volver a intentarlo.';
      return;
    }
    estado.textContent = 'Safari no pudo compartir el ZIP. Usá Descargar ZIP para guardarlo en Archivos.';
  } finally {
    if (archivoZip === archivo) confirmarEnvio.disabled = false;
  }
});

document.documentElement.append(panel);
