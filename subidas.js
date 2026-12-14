import { Agent } from 'node:https';
import { getWAUploadToServer, prepareWAMessageMedia } from '@whiskeysockets/baileys';
import { limitarParalelismo } from './cola.js';

const FALLO_HOSTS = 'Media upload failed on all hosts';
const CODIGOS_RED = new Set(['EAI_AGAIN', 'ENOTFOUND', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT',
    'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE', 'CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE']);

export function falloSubida(error) {
    return error?.message === FALLO_HOSTS || error?.code === 'WA_UPLOAD_FAILED';
}

// Una instancia por intento. Nunca registrar URLs, credenciales ni respuestas del servidor.
class AgenteSubida extends Agent {
    createConnection(opciones, callback) {
        // Baileys puede recorrer varios servidores en el mismo intento.
        if (this.estado === 429) {
            queueMicrotask(() => callback(new Error('Subidas pausadas')));
            return;
        }
        return super.createConnection(opciones, callback);
    }

    addRequest(req, opciones) {
        req.once('response', res => {
            this.estado = res.statusCode;
            this.reintentar = res.headers['retry-after'];
            this.codigo = undefined;
        });
        req.once('timeout', () => { this.codigo = 'ETIMEDOUT'; });
        req.once('error', err => {
            if (CODIGOS_RED.has(err.code)) this.codigo = err.code;
        });
        return super.addRequest(req, opciones);
    }
}

function esperaServidor(valor, ahora) {
    const ms = /^\d+$/.test(valor) ? Number(valor) * 1000 : Date.parse(valor) - ahora;
    return Number.isFinite(ms) && ms > 0 ? ms : undefined;
}

export function crearControlSubidas({ fabricar = getWAUploadToServer, avisar = console.warn, reloj = Date.now } = {}) {
    const turno = limitarParalelismo(1);
    let hasta = 0;
    let esperaLocal = 5 * 60_000;
    let indicada;
    let estado;

    function bloquear(codigo, retryAfter) {
        const ahora = reloj();
        estado = codigo;
        indicada = esperaServidor(retryAfter, ahora);
        hasta = ahora + (indicada ?? (codigo === 429 ? esperaLocal : 60_000));
        if (codigo === 429) esperaLocal = Math.min(60 * 60_000, esperaLocal * 2);
        return pausa(ahora);
    }

    function pausa(ahora = reloj()) {
        const restante = hasta - ahora;
        if (restante <= 0) return;
        const minutos = Math.ceil(restante / 60_000);
        const texto = `${minutos} ${minutos === 1 ? 'minuto' : 'minutos'}`;
        const aviso = estado !== 429
            ? `Falló el servidor multimedia de WhatsApp. Volvé a pedir el archivo en ${texto}.`
            : indicada ? `WhatsApp pidió esperar. Volvé a pedir el archivo en ${texto}.`
            : `WhatsApp limitó las subidas. El bot hará una pausa de ${texto}. Después, volvé a pedir el archivo.`;
        return Object.assign(new Error(`HTTP ${estado}. ${aviso}`), { code: 'WA_UPLOAD_FAILED', estado, aviso });
    }

    const paraSocket = sock => (archivo, datos) => turno(async () => {
        const limite = pausa();
        if (limite) throw limite;
        // Solo se repite la transferencia cifrada, nunca el mensaje al chat.
        for (let intento = 0; intento < 2; intento++) {
            const agente = new AgenteSubida({ keepAlive: false });
            const subir = fabricar({
                customUploadHosts: [], fetchAgent: agente, logger: sock.logger,
            }, async forzar => {
                if (agente.estado === 429) throw new Error('Subidas pausadas');
                return sock.refreshMediaConn(forzar || intento > 0);
            });
            try {
                const resultado = await subir(archivo, { ...datos, timeoutMs: datos.timeoutMs ?? 45_000 });
                esperaLocal = 5 * 60_000;
                return resultado;
            } catch (error) {
                if (agente.estado === 429 || (agente.estado >= 500 && agente.estado < 600)) {
                    throw bloquear(agente.estado, agente.reintentar);
                }
                if (!falloSubida(error)) throw error;
                const causa = agente.codigo || (agente.estado ? `HTTP ${agente.estado}` : 'sin respuesta válida');
                if (intento || ![401, 403].includes(agente.estado)) {
                    throw Object.assign(new Error(`Falló la subida a WhatsApp (${causa}).`), {
                        code: 'WA_UPLOAD_FAILED', estado: agente.estado,
                    });
                }
                avisar(`Subida a WhatsApp fallida (${causa}). Renovando la conexión de medios…`);
            } finally {
                agente.destroy();
            }
        }
    });
    return { paraSocket, pausa };
}

export async function probarSubida(upload) {
    // WebP verde de 64 x 64. Cifra y sube el archivo sin crear ni enviar un mensaje.
    const sticker = Buffer.from('UklGRlAAAABXRUJQVlA4IEQAAADQAwCdASpAAEAAPpFIoEwlpCMiIggAsBIJaQB2AAAgbqagCvELcgAA/u7T3//Fuft10h//+LQ60OtDRHvMY3mEAAAAAA==', 'base64');
    return prepareWAMessageMedia({ sticker }, { upload, mediaUploadTimeoutMs: 15_000 });
}

export function avisoSubida(error) {
    if (error.aviso) return error.aviso;
    if (error.estado === 413) return 'WhatsApp rechazó el archivo por su tamaño. Probá con uno más pequeño.';
    return 'Preparé el archivo, pero falló la subida a WhatsApp. Volvé a pedirlo en unos minutos.';
}

// sendMessage usa la función de subida capturada al crear el socket.
// El sticker con audio, en cambio, la toma del socket para las dos partes.
export function instalarSubida(sock, control) {
    const upload = control.paraSocket(sock);
    const enviar = sock.sendMessage.bind(sock);
    sock.waUploadToServer = upload;
    sock.sendMessage = (jid, contenido, opciones) => enviar(jid, contenido, { upload, ...opciones });
}
