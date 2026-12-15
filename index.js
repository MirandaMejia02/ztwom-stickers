import baileys, {
    Browsers,
    DisconnectReason,
    proto,
} from '@whiskeysockets/baileys';
import { createInterface } from 'node:readline/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import { crearFiltroEventosAndroid, crearProcesador, esComandoRecuperableAndroid } from './bot.js';
import { cargarGrupos } from './grupos.js';
import { cargarSesion } from './sesion.js';

// Restringí los permisos de archivos nuevos en Termux y otros sistemas POSIX.
if (process.platform !== 'win32') process.umask(0o077);
const admin = process.env.WA_ADMIN_NUMBER?.trim().replace(/^\+/, '');
if (!admin || !/^[1-9]\d{6,14}$/.test(admin)) {
    console.error('Configura WA_ADMIN_NUMBER en .env con código de país y número.');
    process.exit(1);
}

const adminJid = `${admin}@s.whatsapp.net`;
const directorioDatos = process.env.ZTWOM_DATA_DIR ?? fileURLToPath(new URL('.', import.meta.url));
const gruposPath = join(directorioDatos, 'grupos.json');
const { chats, sinAuto } = cargarGrupos(gruposPath);
const sesionPath = join(directorioDatos, 'sesion_bot');
const logger = pino({ level: 'silent' });
const vincularConCodigo = process.argv.includes('--codigo');
const perfilMovil = process.env.ZTWOM_ANDROID_MEDIA === '1';
// El APK incluye solo el procesador de la raíz y omite la carpeta windows.
const windows = process.platform === 'win32' && !perfilMovil;
const medios = windows || perfilMovil ? await import('./subidas.js') : null;
const reconexion = perfilMovil ? (await import('./reconexion.js')).crearReconexion() : null;
const subidas = medios?.crearControlSubidas();
let probar = windows && process.argv.includes('--probar-subida');
const crearBot = windows
    ? (await import('./windows/bot.js')).crearProcesador
    : crearProcesador;
const filtrarAndroid = perfilMovil ? crearFiltroEventosAndroid() : null;
let telefonoBot = process.argv.includes('--usar-numero-admin') ? admin : undefined;

async function iniciarBot() {
    const { state, saveCreds } = await cargarSesion(sesionPath);
    const solicitarCodigo = vincularConCodigo && !state.creds.me;
    if (solicitarCodigo && !telefonoBot) {
        const terminal = createInterface({ input: process.stdin, output: process.stdout });
        try {
            const numero = await terminal.question('Número de la cuenta del bot, incluido el código de país: ');
            telefonoBot = numero.trim().replace(/^\+/, '').replace(/[\s()-]/g, '');
            if (!/^[1-9]\d{6,14}$/.test(telefonoBot)) {
                throw new Error('Ingresá el número de WhatsApp con el código de país.');
            }
        } finally {
            terminal.close();
        }
    }

    const sock = baileys({
        auth: state,
        logger,
        browser: Browsers.windows('Chrome'),
        syncFullHistory: false,
        // Baileys conserva la sincronización de claves y nombres alternativos.
        shouldSyncHistoryMessage: ({ syncType }) =>
            syncType !== proto.HistorySync.HistorySyncType.RECENT &&
            syncType !== proto.HistorySync.HistorySyncType.FULL,
        ...(perfilMovil ? { keepAliveIntervalMs: 15_000, connectTimeoutMs: 25_000 } : {}),
    });
    let codigoSolicitado = false;
    let codigoMostrado = false;
    let guardado = Promise.resolve();
    let disponible = false;
    let cerrado = false;
    let avisoPendientes;
    let pendientesRecibidos = false;
    let listoAnunciado = false;
    medios?.instalarSubida(sock, subidas);
    const procesar = crearBot(sock, { pausaSubida: subidas?.pausa, adminJid, chats, gruposPath, sinAuto, hayConexion: () => disponible });
    const pendientesAndroid = [];
    sock.ev.on('creds.update', () => {
        guardado = guardado.then(saveCreds).catch(error => {
            console.error('Error al guardar la sesión de WhatsApp:', error.code ?? 'error de escritura');
        });
    });
    function anunciarListoAndroid() {
        if (disponible && pendientesRecibidos && !listoAnunciado) {
            listoAnunciado = true;
            console.log('Bot conectado.');
        }
    }
    sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr, isNewLogin, receivedPendingNotifications }) => {
        if (cerrado) return;
        if (qr && solicitarCodigo && !codigoSolicitado) {
            codigoSolicitado = true;
            try {
                const codigo = await sock.requestPairingCode(telefonoBot);
                codigoMostrado = true;
                console.log(`Código de vinculación: ${codigo.slice(0, 4)}-${codigo.slice(4)}`);
                console.log('En WhatsApp: Dispositivos vinculados → Vincular con el número de teléfono.');
            } catch (error) {
                const estado = error?.output?.statusCode;
                console.error(`No se pudo solicitar el código de vinculación${Number.isInteger(estado) ? ` (${estado})` : ''}.`);
                sock.end();
            }
        } else if (qr && !solicitarCodigo) {
            if (process.stdout.isTTY) console.clear();
            console.log('Escaneá este QR vigente desde WhatsApp → Dispositivos vinculados.');
            qrcode.generate(qr, { small: true });
        }
        if (isNewLogin) console.log('WhatsApp aceptó la vinculación. Abriendo la sesión…');
        if (perfilMovil && receivedPendingNotifications) pendientesRecibidos = true;
        if (connection === 'open') {
            disponible = true;
            if (perfilMovil) {
                reconexion.conectado();
                if (!pendientesRecibidos) {
                    console.log('Bot sincronizando pendientes.');
                    // Algunas reconexiones no traen la notificación de fin de sincronización.
                    avisoPendientes = setTimeout(() => {
                        if (disponible && !listoAnunciado) console.log('Bot conectado. Sincronización pendiente.');
                    }, 12_000);
                }
                void responderAndroid(pendientesAndroid.splice(0));
            } else {
                console.log('Bot conectado.');
                if (probar) {
                    probar = false;
                    medios.probarSubida(sock.waUploadToServer).then(
                        () => console.log('Prueba de subida a WhatsApp correcta.'),
                        error => console.error('Prueba fallida.', error?.code === 'WA_UPLOAD_FAILED' ? error.message : 'Error de subida.'),
                    );
                }
            }
        }
        if (perfilMovil && connection !== 'close') anunciarListoAndroid();
        if (connection !== 'close') return;
        cerrado = true;
        clearTimeout(avisoPendientes);
        disponible = false;
        procesar.cancelarTodo?.();
        pendientesAndroid.length = 0;

        await guardado;
        const estado = lastDisconnect?.error?.output?.statusCode;
        const vinculacionIncompleta = solicitarCodigo && !state.creds.account;
        const reinicioEsperado = estado === DisconnectReason.restartRequired && !vinculacionIncompleta;
        if (!reinicioEsperado) {
            const fase = solicitarCodigo && !codigoMostrado ? ' antes de mostrar el código' : '';
            console.log(`WhatsApp cerró la conexión${fase}${Number.isInteger(estado) ? ` (${estado})` : ''}.`);
        }
        if (estado === DisconnectReason.loggedOut || estado === DisconnectReason.connectionReplaced) return;
        if (vinculacionIncompleta) {
            console.log('Volvé a ejecutar el bot para pedir un código nuevo.');
            return;
        }
        const espera = reconexion?.siguiente(reinicioEsperado) ?? 3000;
        if (perfilMovil) console.log(`Reconectando en ${espera / 1000} s.`);
        setTimeout(conectar, espera);
    });
    async function responderMensajes(messages) {
        if (procesar.lote) return procesar.lote(messages);
        for (const msg of messages) {
            try {
                await procesar(msg);
            } catch (error) {
                console.error('Error al responder en WhatsApp.');
            }
        }
    }
    async function responderAndroid(entradas) {
        if (!disponible) return;
        const nuevos = entradas.filter(({ type, msg }) => filtrarAndroid(type, msg));
        await responderMensajes(nuevos.map(({ msg }) => msg));
    }
    sock.ev.on('messages.upsert', async ({ type, messages }) => {
        if (cerrado) return;
        if (!perfilMovil) {
            if (type === 'notify') await responderMensajes(messages);
            return;
        }
        if (disponible) {
            if (type === 'notify') {
                pendientesRecibidos = true;
                anunciarListoAndroid();
            }
            await responderAndroid(messages.map(msg => ({ type, msg })));
        } else if (type === 'append' || type === 'notify') {
            for (const msg of messages) {
                if (!esComandoRecuperableAndroid(msg)) continue;
                if (pendientesAndroid.length === 20) pendientesAndroid.shift();
                pendientesAndroid.push({ type, msg });
            }
        }
    });
    sock.ev.on('messages.update', async cambios => {
        if (cerrado) return;
        await responderMensajes(cambios
            .filter(({ update }) => update.message?.editedMessage?.message)
            .map(({ key, update }) => ({ key, message: update.message })));
    });
}

function conectar() {
    iniciarBot().catch(error => {
        console.error('No se pudo iniciar el bot. Revisá el número, los permisos y la conexión.');
        process.exitCode = 1;
    });
}

conectar();
