import { crearAlbumes, enviarAlbum, esParteDeAlbum } from './albumes.js';
import { enlacePinterest, gifPinterest } from './pinterest.js';
import { ayudaExtras, crearExtras, leerExtra } from './extras.js';
import { crearColaMovil, CONTROLES } from './cola-movil.js';
import { Pedido } from './cola.js';
import { avisoSubida, falloSubida } from './subidas.js';
import { crearEnlacesRecientes } from './privacidad.js';
import * as baileys from '@whiskeysockets/baileys';
import { mkdtemp, readFile, rm, stat, statfs } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { setTimeout as esperar } from 'node:timers/promises';
import { enviarStickerConSonido } from './envio-sticker.js';
import { guardarGrupos } from './grupos.js';
import {
    AVISO_VIDEO_PESADO, convertirStickerImportado, convertirVideo, ErrorDeVideo,
    guardarVideo, MAX_VIDEO_BYTES, prepararVideoParaWhatsApp,
} from './media.js';
import { ayudaOpciones, COMANDO_CON_SONIDO, COMANDO_MUDO, esModoAvanzado, leerOpciones } from './opciones-sticker.js';
import { descargarEnlaceVideo, enlaceFacebook, enlaceInstagram, enlaceTikTok, enlaceX, MAX_ORIGINAL_ANDROID_BYTES } from './descargas.js';
import {
    avisoZipGrande, AYUDA_IMPORTAR, COMANDO_IMPORTAR, LIMITES_ZIP, LIMITES_ZIP_ANDROID, prepararTandasStickers,
} from './lotes-stickers.js';

const COMANDO_DESCARGAR = '/descargar';
const COMANDOS = new Set([COMANDO_MUDO, COMANDO_CON_SONIDO, COMANDO_DESCARGAR]);
const AYUDA_DESCARGA = 'Pegá un enlace público de TikTok, X, Instagram o Facebook junto a /descargar o respondé al enlace con ese comando. Usá /descargar original para recibir el MP4 como archivo.';
const AYUDA_DESCARGA_ANDROID = 'Pegá un enlace público de TikTok, X, Instagram, Facebook o Pinterest junto a /descargar (25 MB) o /descargar original (documento de hasta 100 MB). También podés responder al enlace con el comando.';
const NOMBRES_DESCARGA_DIRECTA = new Map([['x.com', 'X.mp4'], ['www.instagram.com', 'Instagram.mp4'],
    ['www.facebook.com', 'Facebook.mp4'], ['fb.watch', 'Facebook.mp4'],
    ['pin.it', 'Pinterest.mp4'], ['www.pinterest.com', 'Pinterest.mp4']]);
const perfilMovil = process.env.ZTWOM_ANDROID_MEDIA === '1';
const ayudaDescarga = perfilMovil ? AYUDA_DESCARGA_ANDROID : AYUDA_DESCARGA;
const limitesZip = perfilMovil ? LIMITES_ZIP_ANDROID : LIMITES_ZIP;
const PAUSA_ENTRE_TANDAS_MS = 10_000;
const MAX_CHATS_ANDROID = 2;
// El archivo y la copia para remux o cifrado pueden coexistir.
const ESPACIO_ORIGINAL_ANDROID = 2 * MAX_ORIGINAL_ANDROID_BYTES + 1024 * 1024;
let descargaOriginalEnCurso = false;

async function espacioDisponible(directorio) {
    const { bsize, bavail } = await statfs(directorio);
    return bsize * bavail;
}

function contenidoVisible(message) {
    let contenido = message;
    for (let i = 0; i < 5; i++) {
        if (contenido?.viewOnceMessage || contenido?.viewOnceMessageV2 || contenido?.viewOnceMessageV2Extension) return;
        const interno = contenido?.ephemeralMessage ?? contenido?.documentWithCaptionMessage ?? contenido?.associatedChildMessage;
        if (!interno) return contenido;
        contenido = interno.message;
    }
}

export function esComandoRecuperableAndroid(msg) {
    const contenido = contenidoVisible(msg?.message);
    if (!contenido || contenido.editedMessage) return false;
    const texto = contenido.conversation ?? contenido.extendedTextMessage?.text ??
        contenido.videoMessage?.caption ?? contenido.imageMessage?.caption ?? contenido.documentMessage?.caption ?? '';
    const extra = leerExtra(texto, enlaceMultimedia, contenido);
    if (extra) return extra.comando === '/gif' || extra.comando === 'fotoConAudio' ||
        (extra.comando === '/audio' && process.env.ZTWOM_WITHOUT_LINKS !== '1');
    const primeraPalabra = texto.trim().split(/\s+/, 1)[0].toLowerCase();
    if ([COMANDO_MUDO, COMANDO_CON_SONIDO, COMANDO_IMPORTAR, '/lotesticker', '/ayuda'].includes(primeraPalabra)) return true;
    return process.env.ZTWOM_WITHOUT_LINKS !== '1' && Boolean(leerSolicitud(texto).comando);
}

export function crearFiltroEventosAndroid(ahora = Date.now) {
    const recientes = new Set();
    const inicio = Math.floor(ahora() / 1000);
    return (tipo, msg) => {
        const clave = msg?.key;
        if (!clave?.id || !clave.remoteJid || !msg.message) return false;
        if (tipo === 'append') {
            const recibido = baileys.toNumber(msg.messageTimestamp);
            const actual = Math.floor(ahora() / 1000);
            const contenido = contenidoVisible(msg.message);
            const album = esParteDeAlbum(msg, contenido);
            if ((!album && !esComandoRecuperableAndroid(msg)) || !Number.isSafeInteger(recibido)
                || recibido < Math.max(inicio, actual - 120) || recibido > actual + 10) return false;
        } else if (tipo !== 'notify') {
            return false;
        }
        const id = `${clave.fromMe ? 'saliente' : 'entrante'}:${clave.id}`;
        if (recientes.has(id)) return false;
        recientes.add(id);
        if (recientes.size > 512) recientes.delete(recientes.values().next().value);
        return true;
    };
}

function ayudaGrupo(automatico) {
    const aceptaEnlaces = process.env.ZTWOM_WITHOUT_LINKS !== '1';
    return [
        '*Comandos del bot*',
        ...ayudaExtras,
        ...(perfilMovil ? [
            '/lotesticker — respondé a tu álbum o a una de sus fotos. Hasta 100 fotos ya recortadas. Pausa de 30 segundos cada 30 stickers.',
            '/pausar — deja tus pedidos en pausa y permite pedir otro.',
            '/seguir — reanuda lo pausado.',
            '/detener — cancela tus pedidos de este chat. El dueño puede controlar toda la fila del chat.',
        ] : []),
        '',
        '/sticker — sticker animado mudo.',
        '/stickersonido — sticker animado con audio.',
        'Usá calidad, máxima, loop o repetir para cambiar el resultado.',
        '/stickersonido repetir ciclo=7 — repite 7 segundos de imagen con el audio corrido.',
        'Para recortar, elegí el inicio y el fin en formato minutos:segundos. Por ejemplo, /stickersonido 0:04-0:11 toma del segundo 4 al 11.',
        '',
        ...(aceptaEnlaces ? [
            '/descargar — video completo de TikTok, X, Instagram o Facebook.',
            ...(perfilMovil
                ? ['Pinterest — foto, GIF o video con /descargar, /descargar original, /sticker, /stickersonido, /gif o /audio mp3 según el contenido.',
                    '/descargar original — MP4 como documento de hasta 100 MB.',
                    'Con una foto pública de Instagram, /descargar entrega la imagen y /sticker la convierte en sticker fijo.',
                    'Podés usar /stickersonido con esos enlaces. En Android los enlaces esperan un comando.']
                : ['/descargar original — MP4 como documento para guardar el archivo.',
                    'Con videos públicos de X o Facebook podés usar /sticker o /stickersonido con las mismas opciones que en TikTok.']),
        ] : []),
        perfilMovil
            ? '/importarstickers — hasta 500 stickers por ZIP de 100 MB. Se envían en tandas de 30.'
            : '/importarstickers — respondé al ZIP del exportador para recibir hasta 30 stickers.',
        '',
        ...(aceptaEnlaces ? [
            'Respondé al video o al enlace con el comando. También podés pegar el enlace y escribir el comando en la línea de abajo.',
            ...(!perfilMovil ? [automatico ? 'Un enlace de TikTok solo genera un sticker con audio en este grupo.'
                : 'En este grupo, los enlaces de TikTok esperan un comando.'] : []),
        ] : ['Mandá el video como adjunto en WhatsApp y respondé con el comando.']),
    ].join('\n');
}

function enlaceMultimedia(texto) {
    return enlaceTikTok(texto) ?? enlaceX(texto) ?? enlaceInstagram(texto) ?? enlaceFacebook(texto) ?? (perfilMovil ? enlacePinterest(texto) : null);
}

function leerSolicitud(texto) {
    const [primera, ...resto] = texto.trim().split(/\s+/);
    const enlacePrimero = enlaceMultimedia(primera);
    if (enlacePrimero && resto.length === 0) return { enlace: enlacePrimero };
    const comando = (enlacePrimero ? resto.shift() : primera).toLowerCase();
    if (perfilMovil && comando === '/gif' && resto.length === (enlacePrimero ? 0 : 1)) {
        const pin = enlacePinterest(enlacePrimero?.href ?? resto[0]);
        if (pin) return { comando, argumentos: [], enlace: pin };
    }
    if (!COMANDOS.has(comando)) return {};
    if (enlacePrimero) return { comando, argumentos: resto, enlace: enlacePrimero };

    const enlaceInicio = enlaceMultimedia(resto[0]);
    if (enlaceInicio) return { comando, argumentos: resto.slice(1), enlace: enlaceInicio };
    const enlaceFinal = enlaceMultimedia(resto.at(-1));
    return { comando, argumentos: enlaceFinal ? resto.slice(0, -1) : resto, enlace: enlaceFinal };
}

async function reaccionar(sock, key, text) {
    try {
        await sock.sendMessage(key.remoteJid, { react: { text, key } });
    } catch (error) {
        sock.logger.warn('No se pudo actualizar la reacción al comando.');
    }
}

function detalleEnvio(error) {
    const causa = error?.data instanceof Error ? error.data : error?.cause ?? error;
    const code = causa?.code;
    if (['ABORT_ERR', 'ETIMEDOUT'].includes(code) || ['Upload timeout', 'Timed Out'].includes(causa?.message)
        || causa?.output?.statusCode === 408) return 'tiempo agotado';
    if (['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ENETUNREACH', 'EHOSTUNREACH'].includes(code)) {
        return 'conexión al servidor';
    }
    if (/^Media upload HTTP [45]\d{2}$/.test(causa?.message ?? '')) return `HTTP ${causa.statusCode}`;
    if (error?.message === 'Media upload failed on all hosts') return 'servidor multimedia';
    return 'envío a WhatsApp';
}

async function esCuenta(sock, key, cuentaJid) {
    if (key.fromMe) return baileys.jidNormalizedUser(sock.user?.id) === cuentaJid;

    const remitente = key.participant ?? key.remoteJid;
    const alterno = key.participant ? key.participantAlt : key.remoteJidAlt;
    if ([remitente, alterno].some(jid => baileys.jidNormalizedUser(jid) === cuentaJid)) {
        return true;
    }
    if (!baileys.isLidUser(remitente)) return false;

    const numero = await sock.signalRepository.lidMapping.getPNForLID(remitente);
    return baileys.jidNormalizedUser(numero) === cuentaJid;
}

function esChatPrivado(jid) {
    return baileys.isPnUser(jid) || baileys.isLidUser(jid);
}

async function aliasChatPrivado(sock, key, chats, adminJid) {
    const principal = baileys.jidNormalizedUser(key.remoteJid);
    const propiaLid = baileys.jidNormalizedUser(sock.authState?.creds.me?.lid);
    const chatPropio = principal === adminJid || principal === propiaLid;
    const perteneceAlChat = id => esChatPrivado(id) && (chatPropio || (id !== adminJid && id !== propiaLid));
    // En un mensaje saliente, el identificador alterno puede ser del remitente.
    const alterno = key.fromMe ? undefined : baileys.jidNormalizedUser(key.remoteJidAlt);
    const ids = [principal];
    if (perteneceAlChat(alterno) && baileys.isLidUser(principal) !== baileys.isLidUser(alterno)) ids.push(alterno);
    const mapping = sock.signalRepository?.lidMapping;
    let pn = ids.find(baileys.isPnUser);
    const lid = ids.find(baileys.isLidUser);
    const pnDeLid = async id => baileys.jidNormalizedUser(await mapping?.getPNForLID?.(id));
    if (!pn && lid) {
        const cuenta = sock.authState?.creds.me;
        pn = lid === baileys.jidNormalizedUser(cuenta?.lid)
            ? baileys.jidNormalizedUser(cuenta?.id)
            : await pnDeLid(lid);
    } else if (pn && !ids.some(id => chats.has(id))) {
        // Revisar solo las identidades guardadas, sin consultar otros contactos en WhatsApp.
        const guardados = [...chats].filter(id => baileys.isLidUser(id) && (!chatPropio || id === propiaLid));
        const numeros = await Promise.all(guardados.map(pnDeLid));
        ids.push(...guardados.filter((id, index) => numeros[index] === pn));
    }
    return [...new Set([pn, lid, ...ids].filter(perteneceAlChat))];
}

async function descargarVideo(msg, archivo, pedido) {
    if (Number((msg.message.videoMessage ?? msg.message.documentMessage).fileLength) > MAX_VIDEO_BYTES) {
        throw new ErrorDeVideo(AVISO_VIDEO_PESADO);
    }

    const signal = AbortSignal.any([pedido, AbortSignal.timeout(30_000)]);
    const descarga = await baileys.downloadMediaMessage(msg, 'stream', { options: { signal } });
    await guardarVideo(descarga, archivo, signal);
}

async function descargarImagen(msg, archivo, pedido) {
    const aviso = 'La imagen supera los 25 MB.';
    if (Number(msg.message.imageMessage.fileLength) > MAX_VIDEO_BYTES) throw new ErrorDeVideo(aviso);
    const signal = AbortSignal.any([pedido, AbortSignal.timeout(30_000)]);
    const descarga = await baileys.downloadMediaMessage(msg, 'stream', { options: { signal } });
    await guardarVideo(descarga, archivo, signal, { aviso });
}

async function descargarZipStickers(msg, archivo, pedido) {
    const aviso = avisoZipGrande(limitesZip);
    if (Number(msg.message.documentMessage.fileLength) > limitesZip.bytes) {
        throw new ErrorDeVideo(aviso);
    }
    const signal = AbortSignal.any([pedido, AbortSignal.timeout(perfilMovil ? 180_000 : 30_000)]);
    const descarga = await baileys.downloadMediaMessage(msg, 'stream', { options: { signal } });
    await guardarVideo(descarga, archivo, signal, { maxBytes: limitesZip.bytes, aviso });
}

export function crearProcesador(sock, {
    adminJid, chats, gruposPath, sinAuto = new Set(), descargar = descargarVideo, descargarEnlace = descargarEnlaceVideo,
    bajarAdjunto, enviarConSonido, bajarSticker, obtenerYoutube, descargarZip = descargarZipStickers, prepararTandas = prepararTandasStickers,
    descargarFoto = descargarImagen, pausaAlbum,
    convertirFotoAlbum = (ruta, dir, ext, bytes, signal) => convertirStickerImportado(ruta, dir, ext, bytes, { signal }),
    pausarEntreTandas = signal => esperar(PAUSA_ENTRE_TANDAS_MS, undefined, { signal }),
    pausaSubida = () => undefined,
    hayConexion = () => true, espacioLibre = espacioDisponible,
}) {
    const enlacesRecientes = crearEnlacesRecientes();
    const albumes = crearAlbumes();
    let progresoAlbum;
    let loteEnCurso = false;

    const progreso = fase => {
        if (perfilMovil) console.log(`Android video: ${fase}`);
    };
    const cola = crearColaMovil(progreso);
    const extras = crearExtras({ sock, reaccionar, avisoSubida, pausaSubida, enlaceMultimedia,
        descargar, descargarEnlace, bajarAdjunto, enviarConSonido, bajarSticker, obtenerYoutube, progreso });
    const autores = key => (baileys.isJidGroup(key.remoteJid)
        ? [key.participant, key.participantAlt] : [key.remoteJid, key.remoteJidAlt])
        .filter(Boolean).map(baileys.jidNormalizedUser);
    const idActivo = ids => ids.find(id => chats.has(id));

    async function programarMultimedia(msg, idsChat, puedeProcesar, ejecutar) {
        if (!perfilMovil) return ejecutar(new Pedido());
        if (!puedeProcesar()) return false;
        const responder = text => sock.sendMessage(msg.key.remoteJid, { text }, { quoted: msg });
        const limite = pausaSubida();
        if (limite) {
            await responder(avisoSubida(limite));
            return false;
        }
        const orden = cola.agregar(idActivo(idsChat), msg.key.fromMe ? [] : autores(msg.key), async pedido => {
            if (!puedeProcesar()) return false;
            const espera = pausaSubida();
            if (espera) {
                await responder(avisoSubida(espera));
                return false;
            }
            try {
                return await ejecutar(pedido);
            } finally {
                if (pedido.signal.aborted && puedeProcesar()) await reaccionar(sock, msg.key, '🛑');
            }
        });
        if (orden && !orden.espera) return orden.resultado;
        orden?.resultado.catch(() => sock.logger.warn('Falló un pedido en espera.'));
        await responder(orden ? 'Tu pedido quedó en espera. Lo voy a procesar cuando termine el actual.'
            : 'Ya hay un pedido en espera. Probá cuando se libere el turno.');
        return Boolean(orden);
    }

    async function procesarAlbum(msg, chat, fotos, puedeProcesar, pedido) {
        const { key } = msg;
        const responder = text => sock.sendMessage(key.remoteJid, { text }, { quoted: msg });
        if (loteEnCurso) return responder('Ya estoy procesando otro lote. Esperá a que termine.');
        loteEnCurso = true;
        const estado = { chat, enviados: 0, total: fotos.length };
        progresoAlbum = estado;
        try {
            await reaccionar(sock, key, '⌛️');
            progreso('album');
            const enviados = await enviarAlbum({
                fotos, pedido, responder, pausa: pausaAlbum, convertir: convertirFotoAlbum, descargar: descargarFoto,
                comprobar() {
                    if (!puedeProcesar()) throw new ErrorDeVideo('Se interrumpió el lote.');
                    const limite = pausaSubida();
                    if (limite) throw new ErrorDeVideo(avisoSubida(limite));
                },
                progreso(n) {
                    estado.enviados = n;
                    progreso('enviados ' + n);
                },
                enviar: ({ webpBuffer, isAnimated }) => sock.sendMessage(key.remoteJid, { sticker: webpBuffer, isAnimated },
                    { quoted: msg, mediaUploadTimeoutMs: 30_000 }),
            });
            if (!puedeProcesar()) return false;
            pedido.entregando = true;
            const omitidas = fotos.length - enviados;
            await responder(`Lote terminado. Envié ${enviados} de ${fotos.length} stickers.` +
                (omitidas ? ` Omitidas por error: ${omitidas}.` : ''));
            await reaccionar(sock, key, enviados ? '✅' : '❌');
            progreso('listo');
            return Boolean(enviados);
        } catch (error) {
            if (pedido.signal.aborted || !puedeProcesar()) return false;
            progreso(falloSubida(error) ? 'error de subida' : 'error de album');
            await reaccionar(sock, key, '❌');
            const aviso = falloSubida(error) ? avisoSubida(error) : error instanceof ErrorDeVideo ? error.message
                : 'No pude completar el lote. Revisá la conexión.';
            await responder((estado.enviados ? `Ya envié ${estado.enviados} stickers. ` : '') + aviso);
            return false;
        } finally {
            progresoAlbum = undefined;
            loteEnCurso = false;
        }
    }

    async function solicitarImportacion(msg, documento, claveDocumento, idsChat, puedeProcesar) {
        const esZip = /\.zip$/i.test(documento?.fileName ?? '') ||
            ['application/zip', 'application/x-zip-compressed'].includes(documento?.mimetype);
        if (!esZip || !claveDocumento?.id) {
            await sock.sendMessage(msg.key.remoteJid, { text: AYUDA_IMPORTAR }, { quoted: msg });
            return false;
        }
        return programarMultimedia(msg, idsChat, puedeProcesar, pedido => importarLote(msg, documento, claveDocumento, puedeProcesar, pedido));
    }

    async function importarLote(msg, documento, claveDocumento, puedeProcesar, pedido) {
        const { key } = msg;
        const chatId = key.remoteJid;
        const responder = text => sock.sendMessage(chatId, { text }, { quoted: msg });
        if (loteEnCurso) {
            await responder('Estoy importando otro lote. Probá cuando termine.');
            return false;
        }

        loteEnCurso = true;
        let temporal;
        let enviados = 0;
        try {
            await reaccionar(sock, key, '⌛️');
            temporal = await mkdtemp(join(tmpdir(), 'bot-stickers-'));
            const archivo = join(temporal, 'lote.zip');
            progreso('zip');
            await pedido.etapa(signal => descargarZip({ key: claveDocumento, message: { documentMessage: documento } }, archivo, signal));
            let duplicados = 0;
            let omitidos = 0;
            const convertir = (ruta, dir, extension, bytes) => pedido.etapa(signal =>
                convertirStickerImportado(ruta, dir, extension, bytes, { signal }));
            for await (const tanda of prepararTandas(archivo, temporal, limitesZip, convertir, perfilMovil)) {
                await pedido.esperar();
                progreso(`tanda ${tanda.numero}/${tanda.total}`);
                if (perfilMovil && !puedeProcesar()) return false;
                const antes = enviados;
                for await (const { webpBuffer, isAnimated } of tanda.stickers) {
                    await pedido.esperar();
                    if (perfilMovil && !puedeProcesar()) return false;
                    await sock.sendMessage(chatId, { sticker: webpBuffer, isAnimated }, { quoted: msg });
                    enviados++;
                    if (enviados === 1 || enviados % 5 === 0) progreso(`enviados ${enviados}`);
                }
                duplicados += tanda.duplicados;
                omitidos += tanda.omitidos;
                await pedido.esperar();
                if (tanda.numero < tanda.total && enviados > antes && (!perfilMovil || puedeProcesar())) {
                    await responder(`Tanda ${tanda.numero}/${tanda.total} lista. Van ${enviados} stickers.`);
                    await pedido.etapa(pausarEntreTandas);
                }
                if (perfilMovil && !puedeProcesar()) return false;
            }
            if (!enviados) throw new ErrorDeVideo('No pude convertir ningún sticker del ZIP.');
            const detalles = [
                duplicados && `${duplicados} ${duplicados === 1 ? 'duplicado' : 'duplicados'}`,
                omitidos && `${omitidos} ${omitidos === 1 ? 'incompatible' : 'incompatibles'}`,
            ].filter(Boolean);
            await responder(`Envié ${enviados} ${enviados === 1 ? 'sticker' : 'stickers'}.` +
                (detalles.length ? ` Omití ${detalles.join(' y ')}.` : ''));
            await reaccionar(sock, key, '✅');
            progreso('listo');
            return true;
        } catch (error) {
            if (pedido.signal.aborted) return false;
            progreso('error de zip');
            if (!(error instanceof ErrorDeVideo)) sock.logger.warn('No se pudo importar el lote.');
            if (perfilMovil && !puedeProcesar()) return false;
            await reaccionar(sock, key, '');
            if (falloSubida(error)) {
                progreso('error de subida');
                await responder((enviados ? `Ya envié ${enviados}. ` : '') + avisoSubida(error));
                return false;
            }
            await responder(enviados ? `El envío se interrumpió después de entregar ${enviados} stickers.` :
                error instanceof ErrorDeVideo ? error.message : 'No pude descargar o enviar el lote. Volvé a intentarlo.');
            return false;
        } finally {
            try {
                if (temporal) await rm(temporal, { recursive: true, force: true, maxRetries: 3 });
            } finally {
                loteEnCurso = false;
            }
        }
    }

    async function procesarComando(msg, enCurso) {
        function despachar(tarea) {
            if (!enCurso) return tarea;
            enCurso.push(tarea.catch(() => sock.logger.warn('Falló el procesamiento del pedido.')));
        }
        const { key } = msg;
        const chatId = key?.remoteJid;
        const esGrupo = baileys.isJidGroup(chatId);

        const editada = Boolean(msg.message?.editedMessage);
        const contenido = contenidoVisible(editada ? msg.message.editedMessage.message : msg.message);
        const mensajeConComando = contenido?.extendedTextMessage ?? contenido?.videoMessage ??
            contenido?.imageMessage ?? contenido?.documentMessage;
        const texto = contenido?.conversation ?? mensajeConComando?.text ?? mensajeConComando?.caption ?? '';
        const [primeraPalabra, ...argumentos] = texto.trim().split(/\s+/);
        const comando = primeraPalabra.toLowerCase();
        const privado = esChatPrivado(chatId);
        const control = !editada && argumentos.length === 0 && (comando === '/activar' || comando === '/desactivar');
        const privadoMovil = perfilMovil && privado;
        const solicitud = leerSolicitud(texto);
        const contexto = mensajeConComando?.contextInfo;
        const citado = contenidoVisible(contexto?.quotedMessage);
        const enlaceCitado = leerSolicitud(citado?.conversation ?? citado?.extendedTextMessage?.text ?? '').enlace;
        const gifPin = solicitud.comando === '/gif' ||
            (perfilMovil && comando === '/gif' && !argumentos.length && enlacePinterest(enlaceCitado?.href));
        if (gifPin) Object.assign(solicitud, { comando: COMANDO_DESCARGAR, argumentos: [], enlace: solicitud.enlace ?? enlaceCitado });
        const extra = !gifPin && leerExtra(texto, enlaceMultimedia, contenido);
        const fotoAlbum = perfilMovil && !editada && esParteDeAlbum(msg, contenido);
        if (privadoMovil && !fotoAlbum && comando !== '/lotesticker' && !extra && !control && !CONTROLES.has(comando) && comando !== '/ayuda' && comando !== COMANDO_IMPORTAR
            && !COMANDOS.has(comando) && !solicitud.enlace) return;
        const idsChat = privadoMovil ? await aliasChatPrivado(sock, key, chats, adminJid) : [chatId];
        const estaActivo = () => perfilMovil
            ? [...chats].slice(0, MAX_CHATS_ANDROID).some(id => idsChat.includes(id))
            : chats.has(chatId);
        const puedeProcesar = () => hayConexion() && estaActivo();
        const esAdmin = () => perfilMovil ? key.fromMe === true : esCuenta(sock, key, adminJid);

        if (perfilMovil && !editada && (fotoAlbum || comando === '/lotesticker')) {
            if ((!esGrupo && !privado) || !puedeProcesar()) return;
            const chat = idActivo(idsChat);
            // En un privado ambos participantes comparten el JID del chat, pero no sus álbumes.
            const autor = key.fromMe ? ['propietario'] : esGrupo ? autores(key) : [chat];
            if (fotoAlbum) albumes.registrar(msg, contenido, autor, chat);
            if (comando === '/lotesticker') {
                let fotos;
                try {
                    fotos = albumes.buscar(chat, autor, argumentos.length ? undefined : contexto?.stanzaId);
                } catch (error) {
                    if (!(error instanceof ErrorDeVideo)) throw error;
                    return sock.sendMessage(chatId, { text: error.message }, { quoted: msg });
                }
                return despachar(programarMultimedia(msg, idsChat, puedeProcesar,
                    pedido => procesarAlbum(msg, chat, fotos, puedeProcesar, pedido)));
            }
        }
        if (perfilMovil && !editada && !argumentos.length && CONTROLES.has(comando)) {
            if (!puedeProcesar() || (!esGrupo && !privado)) return;
            const n = cola.controlar(comando, idActivo(idsChat), autores(key), key.fromMe === true);
            const accion = comando === '/pausar' ? 'Pausé' : comando === '/seguir' ? 'Reanudé' : 'Cancelé';
            const text = n ? `${accion} ${n} ${n === 1 ? 'pedido' : 'pedidos'} en este chat.`
                : 'No hay pedidos que puedas controlar con ese comando en este chat.';
            await sock.sendMessage(chatId, { text }, { quoted: msg });
            return;
        }
        if (!editada && comando === COMANDO_IMPORTAR) {
            if (!esGrupo && !privado) return;
            if (perfilMovil ? !estaActivo()
                : ((esGrupo && !chats.has(chatId)) || ((!esGrupo || key.fromMe) && !await esCuenta(sock, key, adminJid)))) return;
            const documento = contenido?.documentMessage ?? contenidoVisible(contexto?.quotedMessage)?.documentMessage;
            const clave = contenido?.documentMessage ? key : {
                remoteJid: chatId, id: contexto?.stanzaId, participant: contexto?.participant,
            };
            return despachar(solicitarImportacion(msg, argumentos.length ? undefined : documento, clave, idsChat, puedeProcesar));
        }
        if (!esGrupo && !privadoMovil) return;
        if (control) {
            if (!await esAdmin()) return;
            const activar = comando === '/activar';
            if (perfilMovil && activar && !estaActivo() && chats.size >= MAX_CHATS_ANDROID) {
                await sock.sendMessage(chatId, {
                    text: 'Android admite dos chats activos. Usá /desactivar en uno antes de activar otro.',
                }, { quoted: msg });
                return;
            }

            const nuevosChats = new Set(chats);
            const alta = activar && !idsChat.some(id => chats.has(id)) ? idsChat[0] : undefined;
            if (alta) nuevosChats.add(alta);
            if (!activar) for (const id of idsChat) nuevosChats.delete(id);
            guardarGrupos(gruposPath, nuevosChats, sinAuto);
            if (alta) chats.add(alta);
            if (perfilMovil && !activar) cola.controlar('/detener', idActivo(idsChat), [], true);
            if (!activar) for (const id of idsChat) {
                extras.limpiar(id);
                albumes.limpiar(id);
                chats.delete(id);
                enlacesRecientes.olvidar(id);
            }
            const texto = activar
                ? 'Bot activado. Escribí /ayuda para ver los comandos.'
                : privadoMovil ? 'Bot desactivado para este chat.' : 'Bot desactivado para este grupo.';
            await sock.sendMessage(chatId, { text: texto }, { quoted: msg });
            return;
        }

        if (esGrupo && !editada && comando === '/auto') {
            if (!await esCuenta(sock, key, adminJid)) return;
            if (perfilMovil) {
                await sock.sendMessage(chatId, { text: 'En Android, usá /stickersonido o /descargar junto al enlace.' }, { quoted: msg });
                return;
            }
            const estado = argumentos[0]?.toLowerCase();
            const cambio = argumentos.length === 1 && (estado === 'on' || estado === 'off');
            const apagar = estado === 'off';
            if (cambio && apagar !== sinAuto.has(chatId)) {
                const nuevosSinAuto = new Set(sinAuto);
                if (apagar) nuevosSinAuto.add(chatId);
                else nuevosSinAuto.delete(chatId);
                guardarGrupos(gruposPath, chats, nuevosSinAuto);
                if (apagar) sinAuto.add(chatId);
                else sinAuto.delete(chatId);
            }
            const estadoActual = sinAuto.has(chatId)
                ? 'Modo automático apagado en este grupo. Los enlaces de TikTok esperan un comando.'
                : 'Modo automático encendido en este grupo. Un enlace de TikTok solo pide un sticker con audio.';
            const text = cambio ? estadoActual : `${estadoActual} Usá /auto on o /auto off para cambiarlo.`;
            await sock.sendMessage(chatId, { text }, { quoted: msg });
            return;
        }

        if (!estaActivo()) return;
        if (!editada && comando === '/ayuda' && argumentos.length === 0) {
            await sock.sendMessage(chatId, { text: ayudaGrupo(!sinAuto.has(chatId)) }, { quoted: msg });
            return;
        }
        if (extra) {
            if (editada || !puedeProcesar() || (key.fromMe && !await esAdmin())) return;
            const autor = key.fromMe ? 'propietario' : autores(key)[0];
            const chat = idActivo(idsChat);
            const text = extras.inmediato(extra, chat, autor, () => cola.estado(chat));
            if (text) {
                const detalle = extra.comando === '/estado' && progresoAlbum?.chat === chat
                    ? ` Lote de fotos: ${progresoAlbum.enviados}/${progresoAlbum.total} stickers enviados.` : '';
                return sock.sendMessage(chatId, { text: text + detalle }, { quoted: msg });
            }
            return despachar(programarMultimedia(msg, idsChat, puedeProcesar, pedido => extras.ejecutar({
                msg, extra, contenido, contexto, citado, chat, autor,
                pedido, activo: puedeProcesar, entregando: () => { pedido.entregando = true; },
            })));
        }
        if (!solicitud.argumentos && (!solicitud.enlace || editada || mensajeConComando?.caption)) return;
        const comandoPedido = solicitud.comando ?? COMANDO_CON_SONIDO;
        const descargaDirecta = comandoPedido === COMANDO_DESCARGAR;
        const sinSonido = comandoPedido === COMANDO_MUDO;
        const opcionesPedidas = solicitud.argumentos ?? [];
        const descargaOriginal = descargaDirecta && opcionesPedidas.length === 1 &&
            opcionesPedidas[0].toLowerCase() === 'original';
        const avanzado = !descargaDirecta && esModoAvanzado(opcionesPedidas[0]);
        if (avanzado && opcionesPedidas.length === 1) return;
        if (key.fromMe && !await esAdmin()) return;

        const solicitudWhatsApp = editada ? { ...msg, message: contenido } : msg;
        const video = descargaDirecta ? undefined : (contenido?.videoMessage ?? citado?.videoMessage);
        const remitente = baileys.jidNormalizedUser(
            key.fromMe ? sock.user?.id : key.participantAlt ?? key.participant ?? (privadoMovil ? chatId : undefined),
        );
        const claveReciente = remitente && JSON.stringify([chatId, remitente]);
        const reciente = enlacesRecientes.get(claveReciente);
        const puedeUsarReciente = comandoPedido !== COMANDO_CON_SONIDO &&
            !contexto?.quotedMessage && !contexto?.stanzaId &&
            reciente && (!editada || reciente.id === key.id);
        const enlace = solicitud.enlace || enlaceCitado || (puedeUsarReciente && reciente.enlace);
        if (!video && enlace && process.env.ZTWOM_WITHOUT_LINKS === '1') {
            if (solicitud.comando) {
                await sock.sendMessage(chatId, {
                    text: 'Esta versión para Android procesa videos de WhatsApp y ZIP de stickers. Enviá el video al chat para convertirlo.',
                }, { quoted: solicitudWhatsApp });
            }
            return;
        }
        const esPin = !video && Boolean(enlacePinterest(enlace?.href));
        const nombreDescargaDirecta = NOMBRES_DESCARGA_DIRECTA.get(enlace?.hostname);
        if ((!video && !enlace) || video?.viewOnce || key.isViewOnce) {
            const ayudaVideo = `Por favor, respondé al video que querés convertir con ${comandoPedido}, o enviá el video con ese comando en el pie.`;
            const enlaceCompatible = perfilMovil
                ? 'También podés pegar un enlace público de video de TikTok, X, Instagram, Facebook o Pinterest junto al comando o responder al enlace.'
                : 'También podés pegar un enlace público de video de TikTok, X o Facebook junto al comando o responder al enlace.';
            const text = descargaDirecta ? ayudaDescarga : `${ayudaVideo} ${enlaceCompatible}`;
            await sock.sendMessage(chatId, { text }, { quoted: solicitudWhatsApp });
            return;
        }

        const ajustes = descargaDirecta ? undefined : leerOpciones(opcionesPedidas);
        if (descargaDirecta ? opcionesPedidas.length > 0 && !descargaOriginal : !ajustes) {
            const text = descargaDirecta ? ayudaDescarga : ayudaOpciones(avanzado, comandoPedido);
            await sock.sendMessage(chatId, { text }, { quoted: solicitudWhatsApp });
            return;
        }
        if (!video && solicitud.enlace && claveReciente) {
            enlacesRecientes.guardar(claveReciente, chatId, key.id, solicitud.enlace);
        }
        if (!solicitud.comando && (perfilMovil || nombreDescargaDirecta || sinAuto.has(chatId))) return;
        if (enlace?.hostname === 'www.instagram.com' && !perfilMovil && !descargaDirecta && !video) {
            await sock.sendMessage(chatId, { text: AYUDA_DESCARGA }, { quoted: solicitudWhatsApp });
            return;
        }
        return despachar(programarMultimedia(solicitudWhatsApp, idsChat, puedeProcesar, ejecutarVideo));

        async function ejecutarVideo(pedido) {
            const conversionMovil = perfilMovil;
            const reservarOriginal = descargaOriginal && !conversionMovil;
            if (reservarOriginal) {
                if (descargaOriginalEnCurso) {
                    await sock.sendMessage(chatId, {
                        text: 'El bot está procesando otra descarga original. Volvé a intentar cuando termine.',
                    }, { quoted: solicitudWhatsApp });
                    return;
                }
                descargaOriginalEnCurso = true;
            }
            let temporal;
            let fallo;
            let fase = 'descarga';
            async function entregar() {
                await pedido.esperar();
                if (perfilMovil && !puedeProcesar()) return false;
                pedido.entregando = true;
                return true;
            }
            const mostrarFase = progreso;
            try {
                mostrarFase(fase);
                await reaccionar(sock, key, '⌛️');
                temporal = await mkdtemp(join(tmpdir(), 'bot-video-'));
                if (descargaOriginal && conversionMovil && await espacioLibre(temporal) < ESPACIO_ORIGINAL_ANDROID) {
                    throw new ErrorDeVideo('Necesito al menos 201 MB libres para descargar el original y preparar el envío.');
                }
                const archivo = join(temporal, 'entrada.mp4');
                let foto;
                if (video) {
                    const videoKey = contenido?.videoMessage ? key : {
                        remoteJid: chatId,
                        id: contexto.stanzaId,
                        participant: contexto.participant,
                    };
                    await pedido.etapa(signal => descargar({ key: videoKey, message: { videoMessage: video } }, archivo, signal));
                } else {
                    const descarga = await pedido.etapa(signal => descargarEnlace(enlace.href, archivo, {
                        sinSonido, paraEnviar: descargaDirecta, original: descargaOriginal,
                    }, signal));
                    foto = descarga?.foto;
                }
                if (conversionMovil && !puedeProcesar()) {
                    mostrarFase('listo');
                    return false;
                }
                if (gifPin) {
                    if (foto && foto.mimetype !== 'image/gif') throw new ErrorDeVideo('Ese pin es una imagen fija. Usá /sticker.');
                    fase = 'conversion';
                    mostrarFase(fase);
                    const url = foto?.url ?? await pedido.etapa(signal => gifPinterest(archivo, temporal, signal));
                    if (!await entregar()) return false;
                    fase = 'envio';
                    mostrarFase(fase);
                    await sock.sendMessage(chatId, { document: { url }, fileName: 'Pinterest.gif', mimetype: 'image/gif' },
                        { quoted: solicitudWhatsApp, mediaUploadTimeoutMs: 45_000 });
                } else if (foto && descargaDirecta) {
                    if (!await entregar()) return false;
                    fase = 'envio de foto';
                    mostrarFase(fase);
                    const { url, mimetype, fileName } = foto;
                    await sock.sendMessage(chatId, {
                        ...(descargaOriginal || mimetype === 'image/gif' ? { document: { url }, fileName } : { image: { url } }),
                        mimetype,
                        ...(esPin ? {} : { caption: 'Instagram solo entregó la foto para este enlace.' }),
                    }, { quoted: solicitudWhatsApp, mediaUploadTimeoutMs: 45_000 });
                } else if (descargaOriginal) {
                    const [{ size }, libre] = await Promise.all([stat(archivo), espacioLibre(temporal)]);
                    if (conversionMovil && size > MAX_ORIGINAL_ANDROID_BYTES) {
                        throw new ErrorDeVideo('El video supera el límite de 100 MB para /descargar original.');
                    }
                    if (libre < size + 32) {
                        throw new ErrorDeVideo('Falta espacio temporal para cifrar y enviar el video.');
                    }
                    if (conversionMovil && !puedeProcesar()) {
                        mostrarFase('listo');
                        return false;
                    }
                    if (!await entregar()) return false;
                    fase = 'envio de video';
                    mostrarFase(fase);
                    await sock.sendMessage(chatId, {
                        document: { url: archivo }, fileName: nombreDescargaDirecta ?? 'TikTok.mp4', mimetype: 'video/mp4',
                    }, { quoted: solicitudWhatsApp, mediaUploadTimeoutMs: 120_000 });
                } else if (descargaDirecta) {
                    const videoWhatsApp = await pedido.etapa(signal => prepararVideoParaWhatsApp(archivo, signal));
                    if (conversionMovil && !puedeProcesar()) {
                        mostrarFase('listo');
                        return false;
                    }
                    if (!await entregar()) return false;
                    fase = 'envio de video';
                    mostrarFase(fase);
                    await sock.sendMessage(chatId, videoWhatsApp, { quoted: solicitudWhatsApp, mediaUploadTimeoutMs: 45_000 });
                } else {
                    fase = 'conversion';
                    mostrarFase(fase);
                    const medios = await pedido.etapa(async signal => foto
                        ? await convertirStickerImportado(foto.url, temporal, extname(foto.fileName), await readFile(foto.url), { fijo: !esPin, signal })
                        : await convertirVideo(archivo, temporal, ajustes.inicio, { ...ajustes.opciones, sinSonido, admitirAnimacionMuda: esPin, perfilMovil, signal }));
                    if (conversionMovil && !puedeProcesar()) {
                        mostrarFase('listo');
                        return false;
                    }
                    if (!await entregar()) return false;
                    const mudo = sinSonido || (esPin && !medios.audioBuffer);
                    fase = mudo ? 'envio' : 'envio con audio';
                    mostrarFase(fase);
                    if (mudo) {
                        await sock.sendMessage(chatId, { sticker: medios.webpBuffer, isAnimated: medios.isAnimated }, {
                            quoted: solicitudWhatsApp,
                            ...(conversionMovil ? { mediaUploadTimeoutMs: 30_000 } : {}),
                        });
                    } else {
                        await enviarStickerConSonido(sock, chatId, medios, solicitudWhatsApp);
                    }
                }
                mostrarFase('listo');
            } catch (error) {
                if (pedido.signal.aborted || (conversionMovil && !puedeProcesar())) return false;
                const errorEnvioMovil = conversionMovil && !descargaDirecta && fase.startsWith('envio');
                const detalle = errorEnvioMovil ? detalleEnvio(error) : '';
                mostrarFase(errorEnvioMovil ? `error de envio (${detalle})` : `error de ${fase}`);
                if (!(error instanceof ErrorDeVideo)) console.error('No se pudo completar el pedido de multimedia.');
                const mensajeMovil = {
                    descarga: video
                        ? 'No pude descargar el video adjunto de WhatsApp. Intentá reenviarlo al grupo.'
                        : 'No pude descargar el video del enlace. Probá con otro enlace público.',
                    conversion: 'No pude convertir ese video. Probá con un tramo más corto.',
                    envio: 'Convertí el sticker, pero falló el envío a WhatsApp. Volvé a intentarlo.',
                    'envio con audio': 'Convertí el video, pero falló el envío del sticker con audio a WhatsApp. Volvé a intentarlo.',
                };
                const mensajeError = descargaDirecta
                    ? (fase === 'envio de foto' ? 'No pude enviar la foto. Volvé a intentarlo.'
                        : 'No pude enviar el video. Probá con otro enlace.')
                    : conversionMovil ? mensajeMovil[fase] : 'No pude generar el sticker. Probá con otro video.';
                fallo = error instanceof ErrorDeVideo ? error.message : mensajeError;
                if (falloSubida(error)) {
                    fallo = avisoSubida(error);
                    mostrarFase('error de subida');
                } else if (detalle) fallo += ` Detalle del envío: ${detalle}.`;
            } finally {
                try {
                    if (temporal) await rm(temporal, { recursive: true, force: true, maxRetries: 3 });
                } finally {
                    if (reservarOriginal) descargaOriginalEnCurso = false;
                }
            }
            if (conversionMovil && !puedeProcesar()) return false;
            if (fallo) {
                await reaccionar(sock, key, conversionMovil ? '❌' : '');
                await sock.sendMessage(chatId, { text: fallo }, { quoted: solicitudWhatsApp });
                return false;
            }
            await reaccionar(sock, key, '✅');
            return true;
        }
    }

    if (perfilMovil) procesarComando.lote = async mensajes => {
        const enCurso = [];
        for (const msg of mensajes) {
            if (!hayConexion()) break;
            await procesarComando(msg, enCurso).catch(() => sock.logger.warn('Falló un comando.'));
        }
        await Promise.all(enCurso);
    };
    procesarComando.cancelarTodo = () => {
        enlacesRecientes.cerrar();
        extras.limpiar();
        albumes.limpiar();
        cola.cerrar();
    };
    return procesarComando;
}
