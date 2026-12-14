import { armarZip } from './extension/zip.js';
import { ErrorDeVideo } from './media.js';

const MB = 1024 * 1024;
const CADUCA = 15 * 60_000;
export const MAX_STICKER = 2 * MB;

export async function exportarSticker(bytes, requiereGif = false) {
    if (bytes.length > MAX_STICKER || bytes.toString('ascii', 0, 4) !== 'RIFF' ||
        bytes.toString('ascii', 8, 12) !== 'WEBP') throw new ErrorDeVideo('Necesito un sticker WebP de hasta 2 MB.');
    const { default: sharp } = await import('sharp');
    const imagen = sharp(bytes, { animated: true, limitInputPixels: 512 * 512 * 300 });
    const meta = await imagen.metadata();
    if (meta.format !== 'webp' || meta.width > 512 || (meta.pageHeight ?? meta.height) > 512 || meta.pages > 300) {
        throw new ErrorDeVideo('El sticker supera 512 × 512 o 300 cuadros.');
    }
    if (meta.pages > 1) {
        const gif = await imagen.gif({ loop: 0, delay: meta.delay, keepDuplicateFrames: true, effort: 3 }).toBuffer();
        if (gif.length > 12 * MB) throw new ErrorDeVideo('El GIF supera 12 MB. Probá un sticker más corto.');
        return { ext: 'gif', bytes: gif };
    }
    if (requiereGif) throw new ErrorDeVideo('Ese sticker es fijo. Respondé a uno animado con /gif.');
    return { ext: 'png', bytes: await imagen.png().toBuffer() };
}

// Solo las conversiones pedidas explícitamente. Nunca guardar originales, nombres ni rutas de WhatsApp.
export function crearPacks() {
    const packs = new Map();
    let total = 0;
    function borrar(clave, pack) {
        if (!pack || packs.get(clave) !== pack) return;
        clearTimeout(pack.timer);
        total -= pack.peso;
        packs.delete(clave);
    }
    function abrir(chat, autor, agregar) {
        if (!autor) throw new ErrorDeVideo('No pude identificar al autor del pedido.');
        const clave = JSON.stringify([chat, autor]);
        let pack = packs.get(clave);
        if (!pack && !agregar) throw new ErrorDeVideo('No hay stickers en tu paquete. Respondé a uno con /pack agregar.');
        if (pack?.ocupado) throw new ErrorDeVideo('Tu paquete se está procesando. Esperá a que termine.');
        if (!pack) {
            if (packs.size >= 32) throw new ErrorDeVideo('Hay demasiados paquetes abiertos. Probá más tarde.');
            pack = { chat, archivos: [], peso: 0 };
            packs.set(clave, pack);
        }
        pack.ocupado = true;
        function vigente() {
            if (packs.get(clave) !== pack) throw new ErrorDeVideo('El paquete venció. Volvé a agregar los stickers.');
        }
        return {
            agregar({ ext, bytes }) {
                vigente();
                if (pack.archivos.length >= 30 || pack.peso + bytes.length > 20 * MB || total + bytes.length > 40 * MB) {
                    throw new ErrorDeVideo('No hay espacio para otro sticker. Exportá el paquete actual.');
                }
                const numero = pack.archivos.length + 1;
                pack.archivos.push({ nombre: 'sticker-' + numero + '.' + ext, bytes });
                pack.peso += bytes.length;
                total += bytes.length;
                return numero;
            },
            async zip() {
                vigente();
                return Buffer.from(await armarZip(pack.archivos).arrayBuffer());
            },
            borrar: () => borrar(clave, pack),
            soltar() {
                if (!pack.archivos.length) borrar(clave, pack);
                if (packs.get(clave) !== pack) return;
                pack.ocupado = false;
                clearTimeout(pack.timer);
                pack.timer = setTimeout(() => borrar(clave, pack), CADUCA).unref();
            },
        };
    }
    return { abrir, limpiar(chat) {
        for (const [clave, pack] of packs) if (!chat || pack.chat === chat) borrar(clave, pack);
    } };
}
