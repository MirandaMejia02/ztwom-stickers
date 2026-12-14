import { createHash } from 'node:crypto';
import { open, rm, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { crc32, inflateRawSync } from 'node:zlib';
import { convertirStickerImportado, ErrorDeVideo } from './media.js';

export const COMANDO_IMPORTAR = '/importarstickers';
export const AYUDA_IMPORTAR = 'Respondé al ZIP del exportador con /importarstickers, o enviá el ZIP con ese comando en el pie.';
export const LIMITES_ZIP = { bytes: 25 * 1024 * 1024, stickers: 30, entradas: 120 };
export const LIMITES_ZIP_ANDROID = { bytes: 100 * 1024 * 1024, stickers: 500, entradas: 1_000 };
export const avisoZipGrande = limites => `Enviá un ZIP de hasta ${limites.bytes / 1024 ** 2} MB.`;

const STICKERS_POR_TANDA = 30;
const MAX_IMAGEN_BYTES = 5 * 1024 * 1024;
const MAX_IMAGEN_COMPRIMIDA_BYTES = MAX_IMAGEN_BYTES + 64 * 1024;
const EXTENSIONES = new Set(['.webp', '.awebp', '.png', '.jpg', '.jpeg', '.gif', '.mp4']);

function estructuraValida(condicion) {
    if (!condicion) throw new ErrorDeVideo('El ZIP está dañado o usa un formato incompatible. Volvé a descargarlo con ZtwoM.');
}

function finDelDirectorio(zip) {
    const minimo = Math.max(0, zip.length - 22 - 65535);
    for (let i = zip.length - 22; i >= minimo; i--) {
        if (zip.readUInt32LE(i) === 0x06054b50 && i + 22 + zip.readUInt16LE(i + 20) === zip.length) return i;
    }
    estructuraValida(false);
}

async function leerExacto(archivo, posicion, longitud) {
    const buffer = Buffer.allocUnsafe(longitud);
    let total = 0;
    while (total < longitud) {
        const { bytesRead } = await archivo.read(buffer, total, longitud - total, posicion + total);
        estructuraValida(bytesRead > 0);
        total += bytesRead;
    }
    return buffer;
}

async function leerEntradas(archivo, limites) {
    const { size } = await archivo.stat();
    if (size > limites.bytes) throw new ErrorDeVideo(avisoZipGrande(limites));
    const posicionCola = Math.max(0, size - 22 - 65535);
    const cola = await leerExacto(archivo, posicionCola, size - posicionCola);
    const indiceFin = finDelDirectorio(cola);
    const fin = posicionCola + indiceFin;
    const cantidad = cola.readUInt16LE(indiceFin + 10);
    const inicio = cola.readUInt32LE(indiceFin + 16);
    estructuraValida(cola.readUInt32LE(indiceFin + 4) === 0 && cola.readUInt16LE(indiceFin + 8) === cantidad &&
        inicio + cola.readUInt32LE(indiceFin + 12) === fin);
    const avisoCantidad = `Exportá hasta ${limites.stickers} stickers por ZIP.`;
    if (cantidad > limites.entradas) throw new ErrorDeVideo('El ZIP contiene demasiados archivos. ' + avisoCantidad);

    const entradas = [];
    let posicion = inicio;
    for (let i = 0; i < cantidad; i++) {
        estructuraValida(posicion + 46 <= fin);
        const registro = await leerExacto(archivo, posicion, 46);
        estructuraValida(registro.readUInt32LE(0) === 0x02014b50);
        const largoNombre = registro.readUInt16LE(28);
        const finNombre = posicion + 46 + largoNombre;
        const siguiente = finNombre + registro.readUInt16LE(30) + registro.readUInt16LE(32);
        estructuraValida(siguiente <= fin && registro.readUInt16LE(34) === 0);
        const nombre = await leerExacto(archivo, posicion + 46, largoNombre);
        const ruta = nombre.toString('utf8').replaceAll('\\', '/');
        const extension = extname(ruta).toLowerCase();
        if (EXTENSIONES.has(extension) && !ruta.split('/').some(parte => parte.startsWith('.') || parte === '__MACOSX')) {
            entradas.push({
                nombre, extension,
                flags: registro.readUInt16LE(8),
                metodo: registro.readUInt16LE(10),
                checksum: registro.readUInt32LE(16),
                comprimido: registro.readUInt32LE(20),
                bytes: registro.readUInt32LE(24),
                local: registro.readUInt32LE(42),
            });
        }
        posicion = siguiente;
    }
    estructuraValida(posicion === fin);
    if (!entradas.length) throw new ErrorDeVideo('El ZIP no contiene stickers compatibles.');
    if (entradas.length > limites.stickers) throw new ErrorDeVideo(avisoCantidad);
    if (entradas.reduce((total, entrada) => total + entrada.bytes, 0) > limites.bytes) {
        throw new ErrorDeVideo(`Las imágenes del ZIP superan los ${limites.bytes / 1024 ** 2} MB al descomprimirse. Dividí el archivo.`);
    }
    return { entradas, hasta: inicio };
}

async function leerImagen(archivo, entrada, hasta) {
    const { local, flags, metodo, nombre, comprimido, bytes, checksum } = entrada;
    estructuraValida(local + 30 <= hasta);
    const cabecera = await leerExacto(archivo, local, 30);
    estructuraValida(cabecera.readUInt32LE(0) === 0x04034b50 &&
        cabecera.readUInt16LE(6) === flags && cabecera.readUInt16LE(8) === metodo &&
        cabecera.readUInt16LE(26) === nombre.length);
    if ((flags & 1) || ![0, 8].includes(metodo)) {
        throw new ErrorDeVideo('Usá un ZIP sin contraseña, descargado con ZtwoM.');
    }
    const datos = local + 30 + nombre.length + cabecera.readUInt16LE(28);
    estructuraValida(datos + comprimido <= hasta && (metodo !== 0 || comprimido === bytes));
    const nombreLocal = await leerExacto(archivo, local + 30, nombre.length);
    estructuraValida(nombreLocal.equals(nombre));
    if (!bytes || bytes > MAX_IMAGEN_BYTES || comprimido > MAX_IMAGEN_COMPRIMIDA_BYTES) return null;
    const bloque = await leerExacto(archivo, datos, comprimido);
    let imagen;
    try {
        imagen = metodo === 0 ? bloque : inflateRawSync(bloque, { maxOutputLength: bytes });
    } catch {
        estructuraValida(false);
    }
    estructuraValida(imagen.length === bytes && crc32(imagen) === checksum);
    return imagen;
}

export async function* prepararTandasStickers(ruta, directorio, limites, convertir = convertirStickerImportado, progresivo = false) {
    const archivo = await open(ruta, 'r');
    try {
        const { entradas, hasta } = await leerEntradas(archivo, limites);
        const vistos = new Set();
        const total = Math.ceil(entradas.length / STICKERS_POR_TANDA);
        for (let numero = 1; numero <= total; numero++) {
            const inicio = (numero - 1) * STICKERS_POR_TANDA;
            const tanda = { numero, total, duplicados: 0, omitidos: 0 };
            // Android entrega el primero sin guardar hasta 30 WebP a la vez.
            async function* preparar() {
                for (const registro of entradas.slice(inicio, inicio + STICKERS_POR_TANDA)) {
                    const imagen = await leerImagen(archivo, registro, hasta);
                    if (!imagen) {
                        tanda.omitidos++;
                        continue;
                    }
                    const huella = createHash('sha256').update(imagen).digest('hex');
                    if (vistos.has(huella)) {
                        tanda.duplicados++;
                        continue;
                    }
                    vistos.add(huella);
                    const original = join(directorio, 'entrada' + registro.extension);
                    await writeFile(original, imagen);
                    try {
                        yield await convertir(original, directorio, registro.extension, imagen);
                    } catch (error) {
                        if (!(error instanceof ErrorDeVideo)) throw error;
                        tanda.omitidos++;
                    } finally {
                        await rm(original, { force: true });
                    }
                }
            }
            if (progresivo) tanda.stickers = preparar();
            else {
                tanda.stickers = [];
                for await (const sticker of preparar()) tanda.stickers.push(sticker);
            }
            yield tanda;
        }
    } finally {
        await archivo.close();
    }
}
