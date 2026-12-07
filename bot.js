import * as baileys from '@whiskeysockets/baileys';
import { mkdtemp, rm, stat, statfs } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { enviarStickerConSonido } from './envio-sticker.js';
import { guardarGrupos } from './grupos.js';
import { AVISO_VIDEO_PESADO, convertirVideo, ErrorDeVideo, guardarVideo, MAX_VIDEO_BYTES, prepararVideoParaWhatsApp } from './media.js';
import { ayudaOpciones, COMANDO_CON_SONIDO, COMANDO_MUDO, esModoAvanzado, leerOpciones } from './opciones-sticker.js';
import { descargarEnlaceVideo, enlaceInstagram, enlaceTikTok, enlaceX } from './descargas.js';
import { AVISO_ZIP_GRANDE, AYUDA_IMPORTAR, COMANDO_IMPORTAR, MAX_ZIP_STICKERS, prepararLoteStickers } from './lotes-stickers.js';

const VIGENCIA_ENLACE_MS = 15 * 60 * 1000;
const MAX_ENLACES_RECIENTES = 200;
const COMANDO_DESCARGAR = '/descargar';
const COMANDOS = new Set([COMANDO_MUDO, COMANDO_CON_SONIDO, COMANDO_DESCARGAR]);
const AYUDA_DESCARGA = 'Pegá un enlace público de TikTok, X o Instagram junto a /descargar o respondé al enlace con ese comando. Usá /descargar original para recibir el MP4 como archivo.';
const NOMBRES_DESCARGA_DIRECTA = new Map([['x.com', 'X.mp4'], ['www.instagram.com', 'Instagram.mp4']]);
const perfilMovil = process.env.ZTWOM_ANDROID_MEDIA === '1';
const MAX_CHATS_ANDROID = 2;
let trabajoMovilEnCurso = false;
let descargaOriginalEnCurso = false;

function contenidoVisible(message) {
    const contenido = message?.ephemeralMessage?.message ?? message;
    return contenido?.documentWithCaptionMessage?.message ?? contenido;
}

export function esComandoRecuperableAndroid(msg) {
    const contenido = contenidoVisible(msg?.message);
    if (!contenido || contenido.editedMessage) return false;
    const texto = contenido.conversation ?? contenido.extendedTextMessage?.text ??
        contenido.videoMessage?.caption ?? contenido.documentMessage?.caption ?? '';
    const comando = texto.trim().split(/\s+/, 1)[0].toLowerCase();
    return [COMANDO_MUDO, COMANDO_CON_SONIDO, COMANDO_IMPORTAR, '/ayuda'].includes(comando);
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
            if (!esComandoRecuperableAndroid(msg) || !Number.isSafeInteger(recibido)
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
        '',
        '/sticker — sticker animado mudo.',
        '/stickersonido — sticker animado con audio.',
        'Usá calidad, máxima, loop o repetir para cambiar el resultado.',
        'Para recortar, elegí el inicio y el fin en formato minutos:segundos. Por ejemplo, /stickersonido 0:04-0:11 toma del segundo 4 al 11.',
        '',
        ...(aceptaEnlaces ? [
            '/descargar — video completo de TikTok, X o Instagram.',
            '/descargar original — MP4 como documento para guardar el archivo.',
        ] : []),
        '/importarstickers — respondé al ZIP del exportador para recibir hasta 30 stickers.',
        '',
        ...(aceptaEnlaces ? [
            'Respondé al video o al enlace con el comando. También podés pegar el enlace y escribir el comando en la línea de abajo.',
            automatico ? 'Un enlace de TikTok solo genera un sticker con audio en este grupo.'
                : 'En este grupo, los enlaces de TikTok esperan un comando.',
        ] : ['Mandá el video como adjunto en WhatsApp y respondé con el comando.']),
    ].join('\n');
}

function enlaceMultimedia(texto) {
    return enlaceTikTok(texto) ?? enlaceX(texto) ?? enlaceInstagram(texto);
}

function leerSolicitud(texto) {
    const [primera, ...resto] = texto.trim().split(/\s+/);
    const enlacePrimero = enlaceMultimedia(primera);
    if (enlacePrimero && resto.length === 0) return { enlace: enlacePrimero };
    const comando = (enlacePrimero ? resto.shift() : primera).toLowerCase();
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
        sock.logger.warn({ err: error }, 'No se pudo actualizar la reacción al comando.');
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

async function descargarVideo(msg, archivo) {
    if (Number(msg.message.videoMessage.fileLength) > MAX_VIDEO_BYTES) {
        throw new ErrorDeVideo(AVISO_VIDEO_PESADO);
    }

    const signal = AbortSignal.timeout(30_000);
    const descarga = await baileys.downloadMediaMessage(msg, 'stream', { options: { signal } });
    await guardarVideo(descarga, archivo, signal);
}

async function descargarZipStickers(msg, archivo) {
    if (Number(msg.message.documentMessage.fileLength) > MAX_ZIP_STICKERS) {
        throw new ErrorDeVideo(AVISO_ZIP_GRANDE);
    }
    const signal = AbortSignal.timeout(30_000);
    const descarga = await baileys.downloadMediaMessage(msg, 'stream', { options: { signal } });
    await guardarVideo(descarga, archivo, signal, { maxBytes: MAX_ZIP_STICKERS, aviso: AVISO_ZIP_GRANDE });
}

export function crearProcesador(sock, {
    adminJid, chats, gruposPath, sinAuto = new Set(), descargar = descargarVideo, descargarEnlace = descargarEnlaceVideo,
    descargarZip = descargarZipStickers,
}) {
    const enlacesRecientes = new Map();
    let loteEnCurso = false;

    async function importarLote(msg, documento, claveDocumento, estaActivo) {
        const { key } = msg;
        const chatId = key.remoteJid;
        const responder = text => sock.sendMessage(chatId, { text }, { quoted: msg });
        const esZip = /\.zip$/i.test(documento?.fileName ?? '') ||
            ['application/zip', 'application/x-zip-compressed'].includes(documento?.mimetype);
        if (!esZip || !claveDocumento?.id) {
            await responder(AYUDA_IMPORTAR);
            return false;
        }
        if (perfilMovil ? trabajoMovilEnCurso : loteEnCurso) {
            await responder(perfilMovil
                ? 'Estoy procesando otro pedido. Probá cuando termine.'
                : 'Estoy importando otro lote. Probá cuando termine.');
            return false;
        }

        loteEnCurso = true;
        if (perfilMovil) trabajoMovilEnCurso = true;
        let temporal;
        let enviados = 0;
        try {
            await reaccionar(sock, key, '⌛️');
            temporal = await mkdtemp(join(tmpdir(), 'bot-stickers-'));
            const archivo = join(temporal, 'lote.zip');
            await descargarZip({ key: claveDocumento, message: { documentMessage: documento } }, archivo);
            const { stickers, duplicados, omitidos } = await prepararLoteStickers(archivo, temporal);
            for (const { webpBuffer, isAnimated } of stickers) {
                if (perfilMovil && !estaActivo()) return false;
                await sock.sendMessage(chatId, { sticker: webpBuffer, isAnimated }, { quoted: msg });
                enviados++;
            }
            const detalles = [duplicados && `${duplicados} duplicados`, omitidos && `${omitidos} incompatibles`].filter(Boolean);
            await responder(`Envié ${enviados} ${enviados === 1 ? 'sticker' : 'stickers'}.` +
                (detalles.length ? ` Omití ${detalles.join(' y ')}.` : ''));
            await reaccionar(sock, key, '✅');
            return true;
        } catch (error) {
            if (!(error instanceof ErrorDeVideo)) sock.logger.warn({ err: error }, 'No se pudo importar el lote.');
            await reaccionar(sock, key, '');
            await responder(enviados ? `El envío se interrumpió después de entregar ${enviados} stickers.` :
                error instanceof ErrorDeVideo ? error.message : 'No pude descargar o enviar el lote. Volvé a intentarlo.');
            return false;
        } finally {
            try {
                if (temporal) await rm(temporal, { recursive: true, force: true, maxRetries: 3 });
            } finally {
                loteEnCurso = false;
                if (perfilMovil) trabajoMovilEnCurso = false;
            }
        }
    }

    async function procesarComando(msg) {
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
        if (privadoMovil && !control && comando !== '/ayuda' && comando !== COMANDO_IMPORTAR
            && !COMANDOS.has(comando)) return;
        const idsChat = privadoMovil ? await aliasChatPrivado(sock, key, chats, adminJid) : [chatId];
        const estaActivo = () => perfilMovil
            ? [...chats].slice(0, MAX_CHATS_ANDROID).some(id => idsChat.includes(id))
            : chats.has(chatId);
        const esAdmin = () => perfilMovil ? key.fromMe === true : esCuenta(sock, key, adminJid);

        if (!editada && comando === COMANDO_IMPORTAR) {
            if (!esGrupo && !privado) return;
            if (perfilMovil ? !estaActivo()
                : ((esGrupo && !chats.has(chatId)) || ((!esGrupo || key.fromMe) && !await esCuenta(sock, key, adminJid)))) return;
            const contexto = mensajeConComando?.contextInfo;
            const documento = contenido?.documentMessage ?? contenidoVisible(contexto?.quotedMessage)?.documentMessage;
            const clave = contenido?.documentMessage ? key : {
                remoteJid: chatId, id: contexto?.stanzaId, participant: contexto?.participant,
            };
            return importarLote(msg, argumentos.length ? undefined : documento, clave, estaActivo);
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
            if (!activar) for (const id of idsChat) chats.delete(id);
            const texto = activar
                ? 'Bot activado. Escribí /ayuda para ver los comandos.'
                : privadoMovil ? 'Bot desactivado para este chat.' : 'Bot desactivado para este grupo.';
            await sock.sendMessage(chatId, { text: texto }, { quoted: msg });
            return;
        }

        if (esGrupo && !editada && comando === '/auto') {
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

        if (!estaActivo()) return;
        if (!editada && comando === '/ayuda' && argumentos.length === 0) {
            await sock.sendMessage(chatId, { text: ayudaGrupo(!sinAuto.has(chatId)) }, { quoted: msg });
            return;
        }
        const solicitud = leerSolicitud(texto);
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
        const contexto = mensajeConComando?.contextInfo;
        const citado = contenidoVisible(contexto?.quotedMessage);
        const video = descargaDirecta ? undefined : (contenido?.videoMessage ?? citado?.videoMessage);
        const enlaceCitado = leerSolicitud(citado?.conversation ?? citado?.extendedTextMessage?.text ?? '').enlace;
        const remitente = baileys.jidNormalizedUser(key.fromMe ? sock.user?.id : key.participantAlt ?? key.participant);
        const claveReciente = remitente && JSON.stringify([chatId, remitente]);
        const reciente = enlacesRecientes.get(claveReciente);
        const momento = Date.now();
        const puedeUsarReciente = !contexto?.quotedMessage && !contexto?.stanzaId &&
            reciente && reciente.vence > momento && (!editada || reciente.id === key.id);
        const enlace = solicitud.enlace || enlaceCitado || (puedeUsarReciente && reciente.enlace);
        if (!video && enlace && process.env.ZTWOM_WITHOUT_LINKS === '1') {
            if (solicitud.comando) {
                await sock.sendMessage(chatId, {
                    text: 'Esta versión para Android procesa videos de WhatsApp y ZIP de stickers. Enviá el video al chat para convertirlo.',
                }, { quoted: solicitudWhatsApp });
            }
            return;
        }
        const nombreDescargaDirecta = NOMBRES_DESCARGA_DIRECTA.get(enlace?.hostname);
        if ((!video && !enlace) || video?.viewOnce || key.isViewOnce) {
            const text = descargaDirecta ? AYUDA_DESCARGA
                : `Por favor, respondé al video que querés convertir con ${comandoPedido}, o enviá el video con ese comando en el pie. También podés pegar un enlace público de TikTok.`;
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
            enlacesRecientes.delete(claveReciente);
            enlacesRecientes.set(claveReciente, { id: key.id, enlace: solicitud.enlace, vence: momento + VIGENCIA_ENLACE_MS });
            if (enlacesRecientes.size > MAX_ENLACES_RECIENTES) enlacesRecientes.delete(enlacesRecientes.keys().next().value);
        }
        if (!solicitud.comando && (nombreDescargaDirecta || sinAuto.has(chatId))) return;
        if (nombreDescargaDirecta && !descargaDirecta && !video) {
            await sock.sendMessage(chatId, { text: AYUDA_DESCARGA }, { quoted: solicitudWhatsApp });
            return;
        }
        const conversionMovil = perfilMovil && !descargaDirecta;
        if (conversionMovil && trabajoMovilEnCurso) {
            await sock.sendMessage(chatId, {
                text: 'Estoy procesando otro pedido. Probá cuando termine.',
            }, { quoted: solicitudWhatsApp });
            return;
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
        if (conversionMovil) trabajoMovilEnCurso = true;
        let temporal;
        let fallo;
        let fase = 'descarga';
        const mostrarFase = estado => {
            if (conversionMovil) console.log(`Android video: ${estado}`);
        };
        try {
            mostrarFase(fase);
            await reaccionar(sock, key, '⌛️');
            temporal = await mkdtemp(join(tmpdir(), 'bot-video-'));
            const archivo = join(temporal, 'entrada.mp4');
            if (video) {
                const videoKey = contenido?.videoMessage ? key : {
                    remoteJid: chatId,
                    id: contexto.stanzaId,
                    participant: contexto.participant,
                };
                await descargar({ key: videoKey, message: { videoMessage: video } }, archivo);
            } else {
                await descargarEnlace(enlace.href, archivo, { sinSonido, paraEnviar: descargaDirecta, original: descargaOriginal });
            }
            if (descargaOriginal) {
                const [{ size }, { bsize, bavail }] = await Promise.all([stat(archivo), statfs(temporal)]);
                if (bsize * bavail < size + 32) {
                    throw new ErrorDeVideo('Falta espacio temporal para cifrar y enviar el video.');
                }
                await sock.sendMessage(chatId, {
                    document: { url: archivo }, fileName: nombreDescargaDirecta ?? 'TikTok.mp4', mimetype: 'video/mp4',
                }, { quoted: solicitudWhatsApp, mediaUploadTimeoutMs: 120_000 });
            } else if (descargaDirecta) {
                const videoWhatsApp = await prepararVideoParaWhatsApp(archivo);
                await sock.sendMessage(chatId, videoWhatsApp, { quoted: solicitudWhatsApp, mediaUploadTimeoutMs: 45_000 });
            } else {
                fase = 'conversion';
                mostrarFase(fase);
                const medios = await convertirVideo(archivo, temporal, ajustes.inicio, { ...ajustes.opciones, sinSonido, perfilMovil });
                if (conversionMovil && !estaActivo()) {
                    mostrarFase('listo');
                    return false;
                }
                fase = sinSonido ? 'envio' : 'envio con audio';
                mostrarFase(fase);
                if (sinSonido) {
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
            const errorEnvioMovil = conversionMovil && fase.startsWith('envio');
            const detalle = errorEnvioMovil ? detalleEnvio(error) : '';
            mostrarFase(errorEnvioMovil ? `error de envio (${detalle})` : `error de ${fase}`);
            if (!(error instanceof ErrorDeVideo)) console.error(`Error de ${comandoPedido}:`, error.message);
            const mensajeMovil = {
                descarga: 'No pude descargar el video adjunto de WhatsApp. Intentá reenviarlo al grupo.',
                conversion: 'No pude convertir ese video. Probá con un tramo más corto.',
                envio: 'Convertí el sticker, pero falló el envío a WhatsApp. Volvé a intentarlo.',
                'envio con audio': 'Convertí el video, pero falló el envío del sticker con audio a WhatsApp. Volvé a intentarlo.',
            };
            const mensajeError = descargaDirecta
                ? 'No pude enviar el video. Probá con otro enlace.'
                : conversionMovil ? mensajeMovil[fase] : 'No pude generar el sticker. Probá con otro video.';
            fallo = error instanceof ErrorDeVideo ? error.message : mensajeError;
            if (detalle) fallo += ` Detalle del envío: ${detalle}.`;
        } finally {
            try {
                if (temporal) await rm(temporal, { recursive: true, force: true, maxRetries: 3 });
            } finally {
                if (descargaOriginal) descargaOriginalEnCurso = false;
                if (conversionMovil) trabajoMovilEnCurso = false;
            }
        }
        if (fallo) {
            await reaccionar(sock, key, conversionMovil ? '❌' : '');
            await sock.sendMessage(chatId, { text: fallo }, { quoted: solicitudWhatsApp });
            return false;
        }
        await reaccionar(sock, key, '✅');
        return true;
    }

    return procesarComando;
}
