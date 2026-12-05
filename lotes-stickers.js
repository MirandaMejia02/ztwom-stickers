import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { crc32, inflateRawSync } from 'node:zlib';
import { convertirStickerImportado, ErrorDeVideo } from './media.js';

export const COMANDO_IMPORTAR = '/importarstickers';
export const MAX_ZIP_STICKERS = 25 * 1024 * 1024;
export const AVISO_ZIP_GRANDE = 'Enviá un ZIP de hasta 25 MB.';
export const AYUDA_IMPORTAR = 'Respondé al ZIP del exportador con /importarstickers, o enviá el ZIP con ese comando en el pie.';

const MAX_STICKERS = 30;
const MAX_ENTRADAS = 120;
const MAX_IMAGEN_BYTES = 5 * 1024 * 1024;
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

function leerEntradas(zip) {
    if (zip.length > MAX_ZIP_STICKERS) throw new ErrorDeVideo(AVISO_ZIP_GRANDE);
    const fin = finDelDirectorio(zip);
    const cantidad = zip.readUInt16LE(fin + 10);
    const inicio = zip.readUInt32LE(fin + 16);
    estructuraValida(zip.readUInt32LE(fin + 4) === 0 && zip.readUInt16LE(fin + 8) === cantidad &&
        inicio + zip.readUInt32LE(fin + 12) === fin);
    if (cantidad > MAX_ENTRADAS) throw new ErrorDeVideo('El ZIP contiene demasiados archivos. Exportá hasta 30 stickers por lote.');

    const entradas = [];
    let posicion = inicio;
    for (let i = 0; i < cantidad; i++) {
        estructuraValida(posicion + 46 <= fin && zip.readUInt32LE(posicion) === 0x02014b50);
        const largoNombre = zip.readUInt16LE(posicion + 28);
        const finNombre = posicion + 46 + largoNombre;
        const siguiente = finNombre + zip.readUInt16LE(posicion + 30) + zip.readUInt16LE(posicion + 32);
        estructuraValida(siguiente <= fin && zip.readUInt16LE(posicion + 34) === 0);
        const nombre = zip.subarray(posicion + 46, finNombre);
        const ruta = nombre.toString('utf8').replaceAll('\\', '/');
        const extension = extname(ruta).toLowerCase();
        if (EXTENSIONES.has(extension) && !ruta.split('/').some(parte => parte.startsWith('.') || parte === '__MACOSX')) {
            entradas.push({
                nombre, extension,
                flags: zip.readUInt16LE(posicion + 8),
                metodo: zip.readUInt16LE(posicion + 10),
                checksum: zip.readUInt32LE(posicion + 16),
                comprimido: zip.readUInt32LE(posicion + 20),
                bytes: zip.readUInt32LE(posicion + 24),
                local: zip.readUInt32LE(posicion + 42),
            });
        }
        posicion = siguiente;
    }
    estructuraValida(posicion === fin);
    if (!entradas.length) throw new ErrorDeVideo('El ZIP no contiene stickers compatibles.');
    if (entradas.length > MAX_STICKERS) throw new ErrorDeVideo('Exportá hasta 30 stickers por lote y volvé a intentarlo.');
    if (entradas.reduce((total, entrada) => total + entrada.bytes, 0) > MAX_ZIP_STICKERS) {
        throw new ErrorDeVideo('Las imágenes del ZIP superan los 25 MB al descomprimirse. Dividí el lote.');
    }
    return { entradas, hasta: inicio };
}

function leerImagen(zip, entrada, hasta) {
    const { local, flags, metodo, nombre, comprimido, bytes, checksum } = entrada;
    estructuraValida(local + 30 <= hasta && zip.readUInt32LE(local) === 0x04034b50 &&
        zip.readUInt16LE(local + 6) === flags && zip.readUInt16LE(local + 8) === metodo &&
        zip.readUInt16LE(local + 26) === nombre.length);
    if ((flags & 1) || ![0, 8].includes(metodo)) {
        throw new ErrorDeVideo('Usá un ZIP sin contraseña, descargado con ZtwoM.');
    }
    const finNombre = local + 30 + nombre.length;
    const datos = finNombre + zip.readUInt16LE(local + 28);
    estructuraValida(datos + comprimido <= hasta &&
        zip.subarray(local + 30, finNombre).equals(nombre) && (metodo !== 0 || comprimido === bytes));
    if (!bytes || bytes > MAX_IMAGEN_BYTES) return null;
    const bloque = zip.subarray(datos, datos + comprimido);
    let imagen;
    try {
        imagen = metodo === 0 ? bloque : inflateRawSync(bloque, { maxOutputLength: bytes });
    } catch {
        estructuraValida(false);
    }
    estructuraValida(imagen.length === bytes && crc32(imagen) === checksum);
    return imagen;
}

export async function prepararLoteStickers(archivo, directorio) {
    const zip = await readFile(archivo);
    const { entradas, hasta } = leerEntradas(zip);
    const stickers = [];
    const vistos = new Set();
    let duplicados = 0;
    let omitidos = 0;
    for (const registro of entradas) {
        const imagen = leerImagen(zip, registro, hasta);
        if (!imagen) {
            omitidos++;
            continue;
        }
        const huella = createHash('sha256').update(imagen).digest('hex');
        if (vistos.has(huella)) {
            duplicados++;
            continue;
        }
        vistos.add(huella);
        const original = join(directorio, 'entrada' + registro.extension);
        await writeFile(original, imagen);
        try {
            stickers.push(await convertirStickerImportado(original, directorio, registro.extension, imagen));
        } catch (error) {
            if (!(error instanceof ErrorDeVideo)) throw error;
            omitidos++;
        }
    }
    if (!stickers.length) throw new ErrorDeVideo('No pude convertir ningún sticker del ZIP.');
    return { stickers, duplicados, omitidos };
}
