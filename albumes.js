import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as esperar } from 'node:timers/promises';
import { ErrorDeVideo } from './media.js';

const VIGENCIA = 15 * 60_000;
const MAX_FOTOS = 100;
const TANDA = 30;
const AYUDA = 'Enviá las fotos ya recortadas en un solo álbum y respondé al álbum o a una de sus fotos con /lotesticker. El bot debe estar conectado al recibirlas.';
const formatos = new Map([['image/jpeg', '.jpg'], ['image/png', '.png'], ['image/webp', '.webp'], ['image/gif', '.gif']]);

function asociacionAlbum(message, contenido) {
    const asociacion = message?.messageContextInfo?.messageAssociation ??
        message?.ephemeralMessage?.message?.messageContextInfo?.messageAssociation ??
        contenido?.messageContextInfo?.messageAssociation;
    if ([1, 'MEDIA_ALBUM'].includes(asociacion?.associationType)) return asociacion;
}

export function esParteDeAlbum({ key, message }, contenido) {
    return Boolean(!key?.isViewOnce && (contenido?.albumMessage ||
        (contenido?.imageMessage && !contenido.imageMessage.viewOnce && asociacionAlbum(message, contenido)?.parentMessageKey?.id)));
}

// Solo referencias de descarga de álbumes identificados por WhatsApp. No guardar fotos ni miniaturas.
export function crearAlbumes() {
    const albumes = new Map();
    function borrar(clave) {
        clearTimeout(albumes.get(clave)?.timer);
        albumes.delete(clave);
    }
    function limpiar(chat) {
        for (const [clave, a] of albumes) if (!chat || a.chat === chat) borrar(clave);
    }
    function registrar({ key, message }, contenido, autores, chat = key.remoteJid) {
        if (!key?.id || key.isViewOnce || !autores.length || !contenido) return;
        const cabecera = contenido.albumMessage;
        const foto = contenido.imageMessage;
        const asociacion = asociacionAlbum(message, contenido);
        const padre = asociacion?.parentMessageKey;
        if (!cabecera && (!foto || foto.viewOnce ||
            !padre?.id || (padre.remoteJid && padre.remoteJid !== key.remoteJid && padre.remoteJid !== chat))) return;
        const id = cabecera ? key.id : padre.id;
        const clave = JSON.stringify([chat, id]);
        let a = albumes.get(clave);
        if (!a) {
            if (albumes.size >= 32) borrar(albumes.keys().next().value);
            const timer = setTimeout(() => borrar(clave), VIGENCIA);
            timer.unref();
            a = { id, chat, autores, fotos: new Map(), timer };
            albumes.set(clave, a);
        }
        if (!autores.some(x => a.autores.includes(x))) return;
        if (cabecera) {
            a.cantidad = Number(cabecera.expectedImageCount);
            return;
        }
        if (a.fotos.has(key.id)) return;
        if (a.fotos.size >= MAX_FOTOS) { a.exceso = true; return; }
        const { url, directPath, mediaKey, fileSha256, fileEncSha256, fileLength, mimetype } = foto;
        a.fotos.set(key.id, {
            indice: asociacion.messageIndex ?? a.fotos.size,
            key: { ...key },
            message: { imageMessage: { url, directPath, mediaKey, fileSha256, fileEncSha256, fileLength, mimetype } },
        });
    }
    function buscar(chat, autores, referencia) {
        if (!referencia) throw new ErrorDeVideo(AYUDA);
        const encontrados = [...albumes.values()].filter(a => a.chat === chat &&
            autores.some(x => a.autores.includes(x)) && (a.id === referencia || a.fotos.has(referencia)));
        if (encontrados.length !== 1) throw new ErrorDeVideo('No encontré ese álbum tuyo en los últimos 15 minutos. ' + AYUDA);
        const a = encontrados[0];
        if (a.exceso || a.cantidad > MAX_FOTOS) throw new ErrorDeVideo('Dividí las fotos en álbumes de hasta 100 imágenes.');
        if (!a.fotos.size || a.cantidad > a.fotos.size) {
            throw new ErrorDeVideo('Todavía no recibí todas las fotos del álbum. Esperá unos segundos y volvé a responder con /lotesticker.');
        }
        return [...a.fotos.values()].sort((x, y) => x.indice - y.indice);
    }
    return { registrar, buscar, limpiar };
}

export async function enviarAlbum({ fotos, pedido, responder, enviar, descargar, comprobar, progreso,
    convertir, pausa = (ms, signal) => esperar(ms, undefined, { signal }) }) {
    const total = fotos.length;
    const tandas = Math.ceil(total / TANDA);
    await responder(`Recibí ${total} fotos. Para obtener el resultado esperado, las imágenes deben estar ya recortadas. Enviaré los stickers uno por uno en ${tandas} ${tandas === 1 ? "tanda" : "tandas"}.`);
    let enviados = 0, ultimoIntervalo = 0;
    for (const foto of fotos) {
        await pedido.esperar();
        if (enviados > ultimoIntervalo) {
            const descanso = enviados % TANDA === 0;
            if (descanso) await responder(`Envié ${enviados} de ${total}. Pausa de 30 segundos antes de continuar.`);
            await pedido.etapa(signal => pausa(descanso ? 30_000 : 2_000, signal));
            ultimoIntervalo = enviados;
        }
        comprobar();
        const ext = formatos.get(foto.message.imageMessage.mimetype?.split(';')[0]?.trim().toLowerCase() || 'image/jpeg');
        if (!ext) continue;
        const dir = await mkdtemp(join(tmpdir(), 'ztwom-album-'));
        let sticker;
        try {
            const ruta = join(dir, 'foto' + ext);
            await pedido.etapa(signal => descargar(foto, ruta, signal));
            sticker = await pedido.etapa(async signal => convertir(ruta, dir, ext, await readFile(ruta), signal));
        } catch (error) {
            pedido.signal.throwIfAborted();
            if (error.code === 'ENOSPC') throw new ErrorDeVideo('Falta espacio temporal para convertir el álbum.');
            continue;
        } finally {
            await rm(dir, { recursive: true, force: true, maxRetries: 3 });
        }
        await pedido.esperar();
        comprobar();
        // Los envíos no se reintentan al reanudar el pedido.
        await enviar(sticker);
        progreso(++enviados);
    }
    await pedido.esperar();
    return enviados;
}
