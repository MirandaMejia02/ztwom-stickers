const tabla = Uint32Array.from({ length: 256 }, (_, numero) => {
  let crc = numero;
  for (let i = 0; i < 8; i += 1) {
    crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return crc >>> 0;
});

function checksum(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ tabla[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

export function armarZip(archivos) {
  // ZIP "store": PNG, WebP and the other media are already compressed.
  const locales = [];
  const directorio = [];
  const utf8 = new TextEncoder();
  let posicion = 0;
  let tamDirectorio = 0;

  for (const { nombre, bytes } of archivos) {
    const nombreBinario = utf8.encode(nombre);
    const crc = checksum(bytes);
    const local = new Uint8Array(30);
    const vistaLocal = new DataView(local.buffer);
    vistaLocal.setUint32(0, 0x04034b50, true);
    vistaLocal.setUint16(4, 20, true);
    vistaLocal.setUint16(6, 0x800, true);
    vistaLocal.setUint16(12, 0x21, true);
    vistaLocal.setUint32(14, crc, true);
    vistaLocal.setUint32(18, bytes.length, true);
    vistaLocal.setUint32(22, bytes.length, true);
    vistaLocal.setUint16(26, nombreBinario.length, true);
    locales.push(local, nombreBinario, bytes);

    const entrada = new Uint8Array(46);
    const vistaEntrada = new DataView(entrada.buffer);
    vistaEntrada.setUint32(0, 0x02014b50, true);
    vistaEntrada.setUint16(4, 20, true);
    entrada.set(local.subarray(4, 30), 6);
    vistaEntrada.setUint32(42, posicion, true);
    directorio.push(entrada, nombreBinario);
    tamDirectorio += entrada.length + nombreBinario.length;
    posicion += local.length + nombreBinario.length + bytes.length;
  }

  const final = new Uint8Array(22);
  const vistaFinal = new DataView(final.buffer);
  vistaFinal.setUint32(0, 0x06054b50, true);
  vistaFinal.setUint16(8, archivos.length, true);
  vistaFinal.setUint16(10, archivos.length, true);
  vistaFinal.setUint32(12, tamDirectorio, true);
  vistaFinal.setUint32(16, posicion, true);
  return new Blob([...locales, ...directorio, final], { type: 'application/zip' });
}
