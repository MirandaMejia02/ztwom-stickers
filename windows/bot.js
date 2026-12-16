import { crearAlbumes, enviarAlbum } from '../albumes.js';
import { enlacePinterest, gifPinterest } from '../pinterest.js';
import { ayudaExtras, crearExtras, leerExtra } from '../extras.js';
import { avisoSubida, falloSubida } from '../subidas.js';
import { crearEnlacesRecientes } from '../privacidad.js';
import * as baileys from '@whiskeysockets/baileys';
import { mkdtemp, readFile, rm, stat, statfs } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { setTimeout as esperar } from 'node:timers/promises';
import { enviarStickerConSonido } from '../envio-sticker.js';
import { guardarGrupos } from '../grupos.js';
import { Pedido, limitarParalelismo } from '../cola.js';
import { AVISO_VIDEO_PESADO, componerFotoConAudio, convertirStickerImportado, convertirVideo, ErrorDeVideo, formatoAudioAdjunto, guardarVideo, MAX_DOCUMENTO_BYTES, MAX_VIDEO_BYTES, prepararVideoParaWhatsApp } from './media.js';
import { ayudaOpciones, COMANDO_CON_SONIDO, COMANDO_MUDO, esModoAvanzado, leerOpciones } from '../opciones-sticker.js';
import { descargarEnlaceVideo, enlaceFacebook, enlaceInstagram, enlaceTikTok, enlaceX } from './descargas.js';
import { AVISO_ZIP_GRANDE, AYUDA_IMPORTAR, COMANDO_IMPORTAR, MAX_ZIP_STICKERS, prepararTandasStickers } from './lotes-stickers.js';

const PAUSA_ENTRE_TANDAS_MS = 10_000;
const COMANDO_DESCARGAR = '/descargar';
const CONTROLES = new Set(['/pausar', '/seguir', '/detener']);
const EXTENSION_IMAGEN = new Map([
    ['image/jpeg', '.jpg'], ['image/png', '.png'], ['image/webp', '.webp'], ['image/gif', '.gif'],
]);
const COMANDOS = new Set([COMANDO_MUDO, COMANDO_CON_SONIDO, COMANDO_DESCARGAR]);
const AYUDA_DESCARGA = 'Pegá un enlace público de TikTok, X, Instagram, Facebook o Pinterest junto a /descargar o respondé al enlace con ese comando. Usá /descargar original para recibir el contenido como archivo.';
const NOMBRES_DESCARGA_DIRECTA = new Map([['x.com', 'X.mp4'], ['www.instagram.com', 'Instagram.mp4'],
    ['www.facebook.com', 'Facebook.mp4'], ['fb.watch', 'Facebook.mp4'],
    ['pin.it', 'Pinterest.mp4'], ['www.pinterest.com', 'Pinterest.mp4']]);
let descargaOriginalEnCurso = false;

function contenidoVisible(message) {
    const contenido = message?.ephemeralMessage?.message ?? message;
    return contenido?.documentWithCaptionMessage?.message ?? contenido;
}

function mensajeDeVideo(contenido) {
    if (contenido?.videoMessage) return { videoMessage: contenido.videoMessage };
    const documento = contenido?.documentMessage;
    if (!documento) return;
    const mime = documento.mimetype?.split(';', 1)[0].trim().toLowerCase();
    const mp4SinTipo = (!mime || mime === 'application/octet-stream') && /\.mp4$/i.test(documento.fileName ?? '');
    if (mime === 'video/mp4' || mime === 'application/mp4' || mp4SinTipo) return { documentMessage: documento };
}

function ayudaGrupo(automatico) {
    return [
        '*Comandos del bot*',
        ...ayudaExtras,
        '/lotesticker — respondé a tu álbum o a una de sus fotos. Mandalas ya recortadas. Pausa de 30 segundos cada 30 stickers.',
        'Pinterest — usá /sticker, /stickersonido, /descargar, /descargar original, /gif o /audio mp3 con un pin público.',
        '',
        '/sticker — respondé a una foto para convertirla completa, sin borde. También acepta videos y fotos públicas de Instagram.',
        'Para GIF o videos públicos de X, Instagram y Facebook, usá /sticker junto al enlace. Si no hay pista de audio, /stickersonido también entrega la animación muda.',
        '/stickersonido — sticker animado con audio.',
        'Los comandos de stickers aceptan videos, documentos MP4 y enlaces públicos de video de TikTok, X, Instagram, Facebook o Pinterest.',
        'Usá calidad, máxima, loop o repetir para cambiar el resultado.',
        '/stickersonido repetir ciclo=7 — repite 7 segundos de imagen con el audio corrido.',
        'Para recortar, elegí el inicio y el fin en formato minutos:segundos. Por ejemplo, /stickersonido 0:04-0:11 toma del segundo 4 al 11.',
        '',
        '/descargar — video de TikTok, X, Instagram, Facebook o Pinterest. También admite fotos de Instagram y fotos o GIF de Pinterest.',
        '/descargar original — recibí el contenido como documento.',
        '/importarstickers — respondé al ZIP del exportador para recibir los stickers en tandas de 30.',
        '/pausar — pausa los pedidos actuales. Podés hacer otro mientras tanto.',
        '/seguir — reanuda lo pausado.',
        '/detener — cancela lo pendiente, incluso lo pausado. El bot sigue activo.',
        'Controlás tus pedidos en este chat. El administrador controla los de todo el chat.',
        '',
        'Respondé al video o al enlace con el comando. También podés pegar el enlace y escribir el comando en la línea de abajo.',
        'Para unir una foto de Instagram con un fragmento, respondé a un audio con el enlace y /descargar o /stickersonido.',
        automatico ? 'Un enlace de TikTok solo genera un sticker con audio en este grupo.'
            : 'En este grupo, los enlaces de TikTok esperan un comando.',
    ].join('\n');
}

function enlaceMultimedia(texto) {
    return enlaceTikTok(texto) ?? enlaceX(texto) ?? enlaceInstagram(texto) ?? enlaceFacebook(texto) ?? enlacePinterest(texto);
}

function leerSolicitud(texto) {
    const [primera, ...resto] = texto.trim().split(/\s+/);
    const enlacePrimero = enlaceMultimedia(primera);
    if (enlacePrimero && resto.length === 0) return { enlace: enlacePrimero };
    const comando = (enlacePrimero ? resto.shift() : primera).toLowerCase();
    if (comando === '/gif' && resto.length === (enlacePrimero ? 0 : 1)) {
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

async function descargarMedioWhatsApp(msg, archivo, medio, aviso, pedido, maxBytes = MAX_VIDEO_BYTES, plazo = 30_000) {
    if (Number(medio.fileLength) > maxBytes) throw new ErrorDeVideo(aviso);
    const signal = AbortSignal.any([pedido, AbortSignal.timeout(plazo)]);
    const descarga = await baileys.downloadMediaMessage(msg, 'stream', { options: { signal } });
    await guardarVideo(descarga, archivo, signal, { maxBytes, aviso });
}

async function descargarVideo(msg, archivo, signal) {
    await descargarMedioWhatsApp(msg, archivo, msg.message.videoMessage ?? msg.message.documentMessage, AVISO_VIDEO_PESADO, signal);
}

async function descargarImagen(msg, archivo, signal) {
    await descargarMedioWhatsApp(msg, archivo, msg.message.imageMessage, 'La imagen supera los 25 MB.', signal);
}

async function descargarZipStickers(msg, archivo, signal) {
    await descargarMedioWhatsApp(msg, archivo, msg.message.documentMessage, AVISO_ZIP_GRANDE, signal, MAX_ZIP_STICKERS, 180_000);
}

export function crearProcesador(sock, {
    adminJid, chats, gruposPath, sinAuto = new Set(), descargar = descargarVideo, descargarFoto = descargarImagen,
    descargarEnlace = descargarEnlaceVideo, pausaSubida = () => undefined,
    bajarAdjunto, enviarConSonido, bajarSticker, obtenerYoutube, descargarZip = descargarZipStickers, prepararTandas = prepararTandasStickers,
    pausaAlbum, convertirFotoAlbum = convertirStickerImportado,
    pausarEntreTandas = signal => esperar(PAUSA_ENTRE_TANDAS_MS, undefined, { signal }),
}) {
    const enlacesRecientes = crearEnlacesRecientes();
    const pedidos = new Map();
    const extras = crearExtras({ sock, reaccionar, avisoSubida, pausaSubida, enlaceMultimedia,
        descargar, descargarEnlace, bajarAdjunto, enviarConSonido, bajarSticker, obtenerYoutube });
    const turnoDescarga = limitarParalelismo(3);
    const albumes = crearAlbumes();
    let loteEnCurso = false;
    let cerrado = false;

    function autores(key) {
        return (key.fromMe ? [sock.user?.id] : [key.participant ?? key.remoteJid, key.participantAlt])
            .filter(Boolean).map(baileys.jidNormalizedUser);
    }

    function privadoAdmitido(key) {
        if (!baileys.isPnUser(key.remoteJid) && !baileys.isLidUser(key.remoteJid)) return false;
        const propios = [sock.user?.id, sock.user?.lid].filter(Boolean).map(baileys.jidNormalizedUser);
        return [key.remoteJid, key.remoteJidAlt].filter(Boolean).map(baileys.jidNormalizedUser)
            .some(id => key.fromMe ? propios.includes(id) : id === adminJid);
    }

    async function procesarAlbum(msg, pedido, referencia) {
        const { key } = msg;
        const responder = text => sock.sendMessage(key.remoteJid, { text }, { quoted: msg });
        if (loteEnCurso) return responder('Ya estoy procesando otro lote. Esperá a que termine.');
        loteEnCurso = true;
        let enviados = 0;
        try {
            const fotos = albumes.buscar(key.remoteJid, autores(key), referencia);
            const comprobar = () => {
                const limite = pausaSubida();
                if (limite) throw new ErrorDeVideo(avisoSubida(limite));
            };
            comprobar();
            const info = pedidos.get(pedido);
            info.album = { total: fotos.length, enviados };
            await reaccionar(sock, key, '⌛️');
            await enviarAlbum({
                fotos, pedido, responder, comprobar, pausa: pausaAlbum, convertir: convertirFotoAlbum,
                progreso: n => { enviados = info.album.enviados = n; },
                descargar: (foto, ruta, signal) => turnoDescarga(() => descargarFoto(foto, ruta, signal), signal),
                enviar: ({ webpBuffer, isAnimated }) => sock.sendMessage(key.remoteJid,
                    { sticker: webpBuffer, isAnimated }, { quoted: msg, upload: sock.waUploadToServer }),
            });
            pedidos.delete(pedido);
            const omitidas = fotos.length - enviados;
            await responder(`Lote terminado. Envié ${enviados} de ${fotos.length} stickers.` +
                (omitidas ? ` Omitidas por error: ${omitidas}.` : ''));
            await reaccionar(sock, key, enviados ? '✅' : '');
        } catch (error) {
            if (pedido.signal.aborted) return;
            await reaccionar(sock, key, '');
            const aviso = falloSubida(error) ? avisoSubida(error) : error instanceof ErrorDeVideo ? error.message
                : 'No pude completar el lote. Revisá la conexión.';
            await responder((enviados ? `Envié ${enviados} stickers antes de la interrupción. ` : '') + aviso);
        } finally {
            loteEnCurso = false;
        }
    }

    async function controlar(msg, comando) {
        const { key } = msg;
        const chat = key.remoteJid;
        const grupo = baileys.isJidGroup(chat);
        if (grupo ? !chats.has(chat) : !baileys.isPnUser(chat) && !baileys.isLidUser(chat)) return;
        const anteriores = [...pedidos.entries()].filter(([, datos]) => datos.chat === chat);
        const admin = await esCuenta(sock, key, adminJid).catch(() => false);
        if (!admin && (grupo ? key.fromMe : !privadoAdmitido(key))) return;
        const propios = autores(key);
        let cantidad = 0;
        for (const [pedido, datos] of anteriores) {
            if (!pedidos.has(pedido) || (!admin && !datos.autores.some(id => propios.includes(id)))) continue;
            const cambio = comando === '/pausar' ? pedido.pausar()
                : comando === '/seguir' ? pedido.seguir() : pedido.detener();
            if (cambio) cantidad++;
        }
        const accion = comando === '/pausar' ? 'Pausé' : comando === '/seguir' ? 'Reanudé' : 'Cancelé';
        const consejo = comando === '/pausar' ? ' Podés hacer otro pedido y después usar /seguir.' : '';
        const text = cantidad ? `${accion} ${cantidad} ${cantidad === 1 ? 'pedido' : 'pedidos'} en este chat.${consejo}`
            : comando === '/seguir' ? 'No hay pedidos pausados para reanudar.'
                : comando === '/pausar' ? 'No hay pedidos activos para pausar.' : 'No hay pedidos pendientes para cancelar.';
        await sock.sendMessage(chat, { text }, { quoted: msg });
    }

    async function importarLote(msg, documento, claveDocumento, pedido) {
        const { key } = msg;
        const chatId = key.remoteJid;
        const responder = text => sock.sendMessage(chatId, { text }, { quoted: msg });
        const esZip = /\.zip$/i.test(documento?.fileName ?? '') ||
            ['application/zip', 'application/x-zip-compressed'].includes(documento?.mimetype);
        if (!esZip || !claveDocumento?.id) {
            await responder(AYUDA_IMPORTAR);
            return false;
        }
        const limite = pausaSubida();
        if (limite) {
            await responder(avisoSubida(limite));
            return false;
        }
        if (loteEnCurso) {
            await responder('Estoy importando otro lote. Probá cuando termine.');
            return false;
        }

        loteEnCurso = true;
        let temporal;
        let falloEnvio;
        let enviados = 0;
        try {
            await reaccionar(sock, key, '⌛️');
            temporal = await mkdtemp(join(tmpdir(), 'bot-stickers-'));
            const archivo = join(temporal, 'lote.zip');
            await pedido.etapa(signal => descargarZip({ key: claveDocumento, message: { documentMessage: documento } }, archivo, signal));
            let duplicados = 0;
            let omitidos = 0;
            for await (const tanda of prepararTandas(archivo, temporal, (...args) =>
                pedido.etapa(signal => convertirStickerImportado(...args, signal)))) {
                await pedido.esperar();
                duplicados += tanda.duplicados;
                omitidos += tanda.omitidos;
                const antes = enviados;
                for await (const sticker of tanda.stickers) {
                    await pedido.esperar();
                    if (!sticker) {
                        omitidos++;
                        continue;
                    }
                    const { webpBuffer, isAnimated } = sticker;
                    try {
                        await sock.sendMessage(chatId, { sticker: webpBuffer, isAnimated }, { quoted: msg });
                    } catch (error) {
                        // Liberar también el siguiente sticker si su conversión está pausada.
                        if (!pedido.signal.aborted) {
                            falloEnvio = true;
                            pedidos.delete(pedido);
                            pedido.detener();
                        }
                        throw error;
                    }
                    enviados++;
                }
                await pedido.esperar();
                if (tanda.numero < tanda.total && enviados > antes) {
                    await responder(`Tanda ${tanda.numero}/${tanda.total} lista. Van ${enviados} stickers.`);
                    await pausarEntreTandas(pedido.signal);
                    await pedido.esperar();
                }
            }
            await pedido.esperar();
            pedidos.delete(pedido);
            if (!enviados) throw new ErrorDeVideo('No pude convertir ningún sticker del ZIP.');
            const detalles = [
                duplicados && `${duplicados} ${duplicados === 1 ? 'duplicado' : 'duplicados'}`,
                omitidos && `${omitidos} ${omitidos === 1 ? 'incompatible' : 'incompatibles'}`,
            ].filter(Boolean);
            await responder(`Envié ${enviados} ${enviados === 1 ? 'sticker' : 'stickers'}.` +
                (detalles.length ? ` Omití ${detalles.join(' y ')}.` : ''));
            await reaccionar(sock, key, '✅');
            return true;
        } catch (error) {
            if (pedido.signal.aborted && !falloEnvio) return false;
            if (!(error instanceof ErrorDeVideo)) sock.logger.warn('No se pudo importar el lote.');
            await reaccionar(sock, key, '');
            const parcial = enviados ? `El envío se interrumpió después de entregar ${enviados} ${enviados === 1 ? 'sticker' : 'stickers'}.` : '';
            if (falloSubida(error)) {
                console.error('Falló la subida del lote a WhatsApp.', error.estado ?? '');
                await responder([parcial, avisoSubida(error)].filter(Boolean).join(' '));
            } else {
                await responder(parcial || (error instanceof ErrorDeVideo ? error.message : 'No pude descargar o enviar el lote. Volvé a intentarlo.'));
            }
            return false;
        } finally {
            try {
                if (temporal) await rm(temporal, { recursive: true, force: true, maxRetries: 3 });
            } finally {
                loteEnCurso = false;
            }
        }
    }

    async function procesarComando(msg, pedido) {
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
        if (!editada && comando === COMANDO_IMPORTAR) {
            const privado = baileys.isPnUser(chatId) || baileys.isLidUser(chatId);
            if (!esGrupo && !privado) return;
            if ((esGrupo && !chats.has(chatId)) || ((!esGrupo || key.fromMe) && !await esCuenta(sock, key, adminJid))) return;
            const contexto = mensajeConComando?.contextInfo;
            const documento = contenido?.documentMessage ?? contenidoVisible(contexto?.quotedMessage)?.documentMessage;
            const clave = contenido?.documentMessage ? key : {
                remoteJid: chatId, id: contexto?.stanzaId, participant: contexto?.participant,
            };
            return importarLote(msg, argumentos.length ? undefined : documento, clave, pedido);
        }
        const privado = !esGrupo && privadoAdmitido(key);
        const contextoOrden = mensajeConComando?.contextInfo;
        if (!editada && comando === '/lotesticker') {
            if (!privado && (!esGrupo || !chats.has(chatId))) return;
            if (esGrupo && key.fromMe && !await esCuenta(sock, key, adminJid)) return;
            return procesarAlbum(msg, pedido, argumentos.length ? undefined : contextoOrden?.stanzaId);
        }
        if (!esGrupo && !privado) return;
        const citado = contenidoVisible(contextoOrden?.quotedMessage);
        const enlaceCitado = leerSolicitud(citado?.conversation ?? citado?.extendedTextMessage?.text ?? '').enlace;
        const solicitud = leerSolicitud(texto);
        const pin = enlacePinterest((solicitud.enlace ?? enlaceCitado)?.href);
        const gifPin = solicitud.comando === '/gif' || (pin && comando === '/gif' && !argumentos.length);
        const extra = !gifPin && leerExtra(texto, enlaceMultimedia, contenido);
        if (privado && comando !== '/estado') {
            const audioPin = extra?.comando === '/audio' && enlacePinterest((extra.origen ?? enlaceCitado)?.href);
            if (!audioPin && !(pin && (gifPin || solicitud.comando))) return;
        }
        if (!editada && argumentos.length === 0 && (comando === '/activar' || comando === '/desactivar')) {
            if (!await esCuenta(sock, key, adminJid)) return;

            const nuevosChats = new Set(chats);
            if (comando === '/activar') nuevosChats.add(chatId);
            else nuevosChats.delete(chatId);
            guardarGrupos(gruposPath, nuevosChats, sinAuto);
            if (comando === '/activar') chats.add(chatId);
            else {
                chats.delete(chatId);
                extras.limpiar(chatId);
                albumes.limpiar(chatId);
                enlacesRecientes.olvidar(chatId);
                for (const [activo, datos] of pedidos) if (datos.chat === chatId) activo.detener();
            }
            const texto = comando === '/activar'
                ? 'Bot activado. Escribí /ayuda para ver los comandos.'
                : 'Bot desactivado para este grupo.';
            await sock.sendMessage(chatId, { text: texto }, { quoted: msg });
            return;
        }

        if (!editada && comando === '/auto') {
            if (!await esCuenta(sock, key, adminJid)) return;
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

        if (!privado && !chats.has(chatId)) return;
        if (!editada && comando === '/ayuda' && argumentos.length === 0) {
            await sock.sendMessage(chatId, { text: ayudaGrupo(!sinAuto.has(chatId)) }, { quoted: msg });
            return;
        }
        if (extra) {
            if (editada || (key.fromMe && !privado && !await esCuenta(sock, key, adminJid))) return;
            const autor = key.fromMe ? 'propietario' : autores(key)[0];
            const text = extras.inmediato(extra, chatId, autor, () => {
                const lista = [...pedidos].filter(([p, info]) => p !== pedido && info.chat === chatId && !p.signal.aborted);
                return { total: lista.length, pausados: lista.filter(([p]) => p.pausado).length };
            });
            if (text) {
                const lote = extra.comando === '/estado' && [...pedidos.values()].find(i => i.chat === chatId && i.album)?.album;
                const estado = lote ? ` Lote de fotos: ${lote.enviados}/${lote.total} stickers enviados.` : '';
                return sock.sendMessage(chatId, { text: text + estado }, { quoted: msg });
            }
            const contexto = mensajeConComando?.contextInfo;
            return extras.ejecutar({ msg, extra, contenido, contexto, citado: contenidoVisible(contexto?.quotedMessage),
                chat: chatId, autor, pedido, activo: () => !cerrado && (privado || chats.has(chatId)), entregando: () => pedidos.delete(pedido) });
        }
        if (gifPin) Object.assign(solicitud, { comando: COMANDO_DESCARGAR, argumentos: [], enlace: pin });
        if (!solicitud.argumentos && (!solicitud.enlace || editada || mensajeConComando?.caption)) return;
        const comandoPedido = solicitud.comando ?? COMANDO_CON_SONIDO;
        const descargaDirecta = comandoPedido === COMANDO_DESCARGAR;
        const sinSonido = comandoPedido === COMANDO_MUDO;
        const opcionesPedidas = solicitud.argumentos ?? [];
        const descargaOriginal = descargaDirecta && opcionesPedidas.length === 1 &&
            opcionesPedidas[0].toLowerCase() === 'original';
        const avanzado = !descargaDirecta && esModoAvanzado(opcionesPedidas[0]);
        if (avanzado && opcionesPedidas.length === 1) return;
        if (key.fromMe && !privado && !await esCuenta(sock, key, adminJid)) return;

        const solicitudWhatsApp = editada ? { ...msg, message: contenido } : msg;
        const contexto = contextoOrden;
        const adjunto = descargaDirecta ? undefined : mensajeDeVideo(contenido);
        const video = descargaDirecta ? undefined : (adjunto ?? mensajeDeVideo(citado));
        const imagen = !descargaDirecta && !video && !solicitud.enlace && contexto?.stanzaId &&
            contenido?.extendedTextMessage && !citado?.imageMessage?.viewOnce ? citado?.imageMessage : undefined;
        const extensionImagen = EXTENSION_IMAGEN.get(imagen?.mimetype?.split(';', 1)[0].trim().toLowerCase() || 'image/jpeg');
        if (imagen && (!extensionImagen || opcionesPedidas.length)) {
            const text = !extensionImagen ? 'Enviá una foto JPG, PNG, WebP o GIF y respondé con /sticker.'
                : 'Para convertir la foto completa, respondé solo con /sticker.';
            await sock.sendMessage(chatId, { text }, { quoted: solicitudWhatsApp });
            return;
        }
        const remitente = baileys.jidNormalizedUser(key.fromMe ? sock.user?.id : key.participantAlt ?? key.participant);
        const claveReciente = remitente && JSON.stringify([chatId, remitente]);
        const reciente = enlacesRecientes.get(claveReciente);
        const puedeUsarReciente = comandoPedido !== COMANDO_CON_SONIDO &&
            !contenido?.imageMessage && !contexto?.quotedMessage && !contexto?.stanzaId &&
            reciente && (!editada || reciente.id === key.id);
        const enlace = solicitud.enlace || enlaceCitado || (puedeUsarReciente && reciente.enlace);
        const nombreDescargaDirecta = NOMBRES_DESCARGA_DIRECTA.get(enlace?.hostname);
        const audioCitado = citado?.audioMessage ?? citado?.documentMessage;
        const formatoAudio = !sinSonido && !video && solicitud.comando && contexto?.stanzaId &&
            solicitud.enlace?.hostname === 'www.instagram.com' && !audioCitado?.viewOnce
            ? formatoAudioAdjunto(audioCitado?.mimetype) : undefined;
        if ((!video && !enlace && !imagen) || video?.videoMessage?.viewOnce || key.isViewOnce) {
            const text = descargaDirecta ? AYUDA_DESCARGA
                : `Por favor, respondé al video que querés convertir con ${comandoPedido}, o poné el comando en el pie del video o documento MP4. Para una foto, respondé a la imagen con /sticker. También podés pegar un enlace público de video de TikTok, X, Instagram, Facebook o Pinterest junto al comando o responder al enlace.`;
            await sock.sendMessage(chatId, { text }, { quoted: solicitudWhatsApp });
            return;
        }

        const ajustes = descargaDirecta ? undefined : leerOpciones(opcionesPedidas);
        if (descargaDirecta ? opcionesPedidas.length > 0 && !descargaOriginal : !ajustes) {
            const text = descargaDirecta ? AYUDA_DESCARGA : ayudaOpciones(avanzado, comandoPedido);
            await sock.sendMessage(chatId, { text }, { quoted: solicitudWhatsApp });
            return;
        }
        if (!video && solicitud.enlace && claveReciente) {
            enlacesRecientes.guardar(claveReciente, chatId, key.id, solicitud.enlace);
        }
        if (!solicitud.comando && (nombreDescargaDirecta || sinAuto.has(chatId))) return;
        const limite = pausaSubida();
        if (limite) {
            if (solicitud.comando) await sock.sendMessage(chatId, { text: avisoSubida(limite) }, { quoted: solicitudWhatsApp });
            return false;
        }
        if (descargaOriginal) {
            if (descargaOriginalEnCurso) {
                await sock.sendMessage(chatId, {
                    text: 'El bot está procesando otra descarga original. Volvé a intentar cuando termine.',
                }, { quoted: solicitudWhatsApp });
                return;
            }
            descargaOriginalEnCurso = true;
        }
        let temporal;
        try {
            await reaccionar(sock, key, '⌛️');
            await pedido.esperar();
            temporal = await mkdtemp(join(tmpdir(), 'bot-video-'));
            const archivo = join(temporal, 'entrada.mp4');
            const obtener = tarea => pedido.etapa(signal => turnoDescarga(() => tarea(signal), signal));
            const listo = async () => {
                await pedido.esperar();
                // Un envío ya entregado al cliente de WhatsApp no se puede cancelar ni repetir.
                pedidos.delete(pedido);
            };
            let foto;
            if (imagen) {
                const url = join(temporal, 'imagen' + extensionImagen);
                await obtener(signal => descargarFoto({
                    key: { remoteJid: chatId, id: contexto.stanzaId, participant: contexto.participant },
                    message: { imageMessage: imagen },
                }, url, signal));
                foto = { url, fileName: url };
            } else if (video) {
                const videoKey = adjunto ? key : {
                    remoteJid: chatId,
                    id: contexto.stanzaId,
                    participant: contexto.participant,
                };
                await obtener(signal => descargar({ key: videoKey, message: video }, archivo, signal));
            } else {
                const resultado = await obtener(signal => descargarEnlace(enlace.href, archivo, {
                    sinSonido, paraEnviar: descargaDirecta, original: descargaOriginal, signal,
                    ...(formatoAudio && { permitirFoto: true }),
                }));
                foto = resultado?.foto;
            }
            if (foto && formatoAudio) {
                const audio = join(temporal, 'audio-citado');
                await obtener(signal => descargarMedioWhatsApp({
                    key: { remoteJid: chatId, id: contexto.stanzaId, participant: contexto.participant },
                    message: citado.audioMessage ? { audioMessage: audioCitado } : { documentMessage: audioCitado },
                }, audio, audioCitado, 'El audio es demasiado pesado. Enviá un fragmento de hasta 25 MB.', signal));
                await pedido.etapa(signal => componerFotoConAudio(foto.url, audio, formatoAudio, archivo,
                    descargaOriginal ? MAX_DOCUMENTO_BYTES : MAX_VIDEO_BYTES, signal));
                foto = undefined;
            }
            if (gifPin) {
                if (foto && foto.mimetype !== 'image/gif') throw new ErrorDeVideo('Ese pin es una imagen fija. Usá /sticker.');
                const url = foto?.url ?? await pedido.etapa(signal => gifPinterest(archivo, temporal, signal));
                await listo();
                await sock.sendMessage(chatId, { document: { url }, fileName: 'Pinterest.gif', mimetype: 'image/gif' },
                    { quoted: solicitudWhatsApp, mediaUploadTimeoutMs: 45_000, upload: sock.waUploadToServer });
            } else if (foto && descargaDirecta) {
                const { url, mimetype, fileName } = foto;
                const contenido = descargaOriginal || mimetype === 'image/gif' ? { document: { url }, fileName } : { image: { url } };
                await listo();
                await sock.sendMessage(chatId, {
                    ...contenido, mimetype, ...(enlacePinterest(enlace?.href) ? {} : { caption: 'Instagram solo entregó la foto para este enlace.' }),
                }, { quoted: solicitudWhatsApp, mediaUploadTimeoutMs: 45_000 });
            } else if (descargaOriginal) {
                const [{ size }, { bsize, bavail }] = await Promise.all([stat(archivo), statfs(temporal)]);
                if (bsize * bavail < size + 32) {
                    throw new ErrorDeVideo('Falta espacio temporal para cifrar y enviar el video.');
                }
                await listo();
                await sock.sendMessage(chatId, {
                    document: { url: archivo }, fileName: nombreDescargaDirecta ?? 'TikTok.mp4', mimetype: 'video/mp4',
                }, { quoted: solicitudWhatsApp, mediaUploadTimeoutMs: 120_000 });
            } else if (descargaDirecta) {
                const videoWhatsApp = await pedido.etapa(signal => prepararVideoParaWhatsApp(archivo, signal));
                await listo();
                await sock.sendMessage(chatId, videoWhatsApp, { quoted: solicitudWhatsApp, mediaUploadTimeoutMs: 45_000 });
            } else {
                const medios = await pedido.etapa(async signal => foto
                    ? convertirStickerImportado(foto.url, temporal, extname(foto.fileName), await readFile(foto.url), signal)
                    : convertirVideo(archivo, temporal, ajustes.inicio, {
                        ...ajustes.opciones, sinSonido, admitirAnimacionMuda: !video && Boolean(nombreDescargaDirecta),
                        signal,
                    }));
                await listo();
                if (!medios.audioBuffer) {
                    await sock.sendMessage(chatId, { sticker: medios.webpBuffer, isAnimated: medios.isAnimated }, { quoted: solicitudWhatsApp });
                } else {
                    await enviarStickerConSonido(sock, chatId, medios, solicitudWhatsApp);
                }
            }
            await reaccionar(sock, key, '✅');
            return true;
        } catch (error) {
            if (pedido.signal.aborted) return false;
            if (falloSubida(error)) console.error('Falló la subida a WhatsApp.', error.estado ?? '');
            else if (!(error instanceof ErrorDeVideo)) console.error('No se pudo completar el pedido de multimedia.');
            const mensajeError = descargaDirecta
                ? 'No pude enviar el video. Probá con otro enlace.'
                : 'No pude generar el sticker. Probá con otro video.';
            const text = falloSubida(error) ? avisoSubida(error) : error instanceof ErrorDeVideo ? error.message : mensajeError;
            await reaccionar(sock, key, '');
            await sock.sendMessage(chatId, { text }, { quoted: solicitudWhatsApp });
            return false;
        } finally {
            try {
                if (temporal) await rm(temporal, { recursive: true, force: true, maxRetries: 3 });
            } finally {
                if (descargaOriginal) descargaOriginalEnCurso = false;
            }
        }
    }

    async function procesar(msg, enCurso) {
        if (cerrado) return;
        const { key, message } = msg;
        const contenido = contenidoVisible(message?.editedMessage?.message ?? message);
        const texto = (contenido?.conversation ?? contenido?.extendedTextMessage?.text ??
            contenido?.videoMessage?.caption ?? contenido?.imageMessage?.caption ?? contenido?.documentMessage?.caption ?? '').trim();
        if (!message?.editedMessage && CONTROLES.has(texto.toLowerCase())) return controlar(msg, texto.toLowerCase());
        if (!message?.editedMessage && (chats.has(key.remoteJid) || privadoAdmitido(key))) {
            const interno = contenido?.associatedChildMessage?.message ?? contenido;
            if (!contenido?.viewOnceMessage && !contenido?.viewOnceMessageV2 && !contenido?.viewOnceMessageV2Extension) {
                albumes.registrar(msg, interno, autores(key));
            }
        }
        const solicitud = leerSolicitud(texto);
        const esPedido = leerExtra(texto, enlaceMultimedia, contenido) || solicitud.comando || /^\/(?:importarstickers|lotesticker)(?:\s|$)/i.test(texto) ||
            (solicitud.enlace && !NOMBRES_DESCARGA_DIRECTA.has(solicitud.enlace.hostname));
        if (!esPedido || (baileys.isJidGroup(key.remoteJid) && !chats.has(key.remoteJid))) return procesarComando(msg);
        const tarea = ejecutarPedido(msg);
        if (!enCurso) return tarea;
        enCurso.push(tarea.catch(informarError));
    }

    async function ejecutarPedido(msg) {
        const { key } = msg;
        const pedido = new Pedido();
        pedidos.set(pedido, { chat: key.remoteJid, autores: autores(key) });
        try {
            return await procesarComando(msg, pedido);
        } finally {
            const registrado = pedidos.delete(pedido);
            if (!cerrado && registrado && pedido.signal.aborted) await reaccionar(sock, key, '🛑');
        }
    }
    function informarError(error) {
        console.error('Error al responder en WhatsApp.');
    }
    // Un control puede venir en el mismo paquete que el video. No debe esperar al envío.
    procesar.lote = async mensajes => {
        const enCurso = [];
        for (const msg of mensajes) await procesar(msg, enCurso).catch(informarError);
        await Promise.all(enCurso);
    };
    procesar.cancelarTodo = () => {
        cerrado = true;
        extras.limpiar();
        albumes.limpiar();
        enlacesRecientes.cerrar();
        for (const pedido of pedidos.keys()) pedido.detener();
    };
    return procesar;
}
