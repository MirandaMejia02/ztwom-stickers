import { randomUUID } from 'node:crypto';
import { rename } from 'node:fs/promises';
import { join } from 'node:path';
import { useMultiFileAuthState } from '@whiskeysockets/baileys';

function vinculacionPendiente(creds) {
    // Baileys asigna el número y el código antes de recibir la identidad firmada del dispositivo.
    return creds.me && creds.pairingCode && !creds.account;
}

export async function cargarSesion(directorio) {
    let sesion = await useMultiFileAuthState(directorio);
    if (vinculacionPendiente(sesion.state.creds)) {
        await rename(
            join(directorio, 'creds.json'),
            join(directorio, `creds-vinculacion-incompleta-${randomUUID()}.json`),
        );
        sesion = await useMultiFileAuthState(directorio);
    }

    const { state, saveCreds } = sesion;
    return {
        state,
        async saveCreds() {
            if (!vinculacionPendiente(state.creds)) await saveCreds();
        },
    };
}
