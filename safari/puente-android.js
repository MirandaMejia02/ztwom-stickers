const PUERTO_ZTWOM = 'http://127.0.0.1:45871';
const LIMITE_ZTWOM = 100 * 1024 * 1024;

function hexZtwoM(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function azarZtwoM(cantidad) {
  return hexZtwoM(crypto.getRandomValues(new Uint8Array(cantidad)));
}

async function huellaZtwoM(texto) {
  const bytes = new TextEncoder().encode(texto);
  return hexZtwoM(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

async function solicitarZtwoM(ruta, params, signal) {
  if (signal.aborted) throw signal.reason;
  const url = PUERTO_ZTWOM + ruta;
  const solicitud = GM.xmlHttpRequest({
    url,
    anonymous: true,
    redirect: 'error',
    responseType: 'text',
    ...params
  });
  const cancelar = () => solicitud?.abort?.();
  signal.addEventListener('abort', cancelar, { once: true });
  try {
    const respuesta = await solicitud;
    const destino = respuesta.finalUrl || respuesta.responseURL;
    if (destino && destino !== url) throw new Error('La respuesta local cambió de dirección.');
    return respuesta;
  } finally {
    signal.removeEventListener('abort', cancelar);
  }
}

async function pasarZipAZtwoM(archivo, token, signal) {
  const reto = azarZtwoM(16);
  const prueba = await huellaZtwoM('estado:' + token + ':' + reto);
  const limite = Date.now() + 55000;
  while (!signal.aborted && Date.now() < limite) {
    let estado;
    try {
      estado = await solicitarZtwoM('/estado/' + reto, { method: 'GET', timeout: 1800 }, signal);
    } catch {
      // ZtwoM may still be opening or Firefox may be waiting for permission to open it.
    }
    if (estado?.status === 200 && (estado.responseText ?? estado.response) === prueba) {
      const respuesta = await solicitarZtwoM('/zip', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/zip',
          'X-ZtwoM-Proof': await huellaZtwoM('carga:' + token)
        },
        timeout: 85000,
        data: archivo
      }, signal);
      if (respuesta.status !== 201) throw new Error('ZtwoM no pudo recibir el ZIP.');
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 450));
  }
  if (signal.aborted) throw signal.reason;
  throw new Error('ZtwoM no recibió el ZIP.');
}
