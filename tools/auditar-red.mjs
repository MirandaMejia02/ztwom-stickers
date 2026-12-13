// Prueba voluntaria previa a la vinculación. No usa .env ni la sesión del usuario.
import { channel } from 'node:diagnostics_channel';
import { spawn } from 'node:child_process';
import { writeSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

if (process.argv[2] !== '--aislado') {
    const carpeta = await mkdtemp(join(tmpdir(), 'ztwom-prueba-red-'));
    try {
        const env = { WA_ADMIN_NUMBER: '15550100001', ZTWOM_DATA_DIR: carpeta };
        for (const key of ['SystemRoot', 'PATH', 'TEMP', 'TMP', 'TMPDIR', 'ZTWOM_FFMPEG', 'ZTWOM_FFPROBE']) {
            if (process.env[key]) env[key] = process.env[key];
        }
        const hijo = spawn(process.execPath, [fileURLToPath(import.meta.url), '--aislado'], {
            cwd: carpeta, env, stdio: ['ignore', 'pipe', 'ignore'], timeout: 35000,
        });
        let salida = '';
        hijo.stdout.on('data', data => { salida += data; });
        const codigo = await new Promise((resolve, reject) => {
            hijo.once('error', reject);
            hijo.once('close', resolve);
        });
        const registro = salida.split('\n').find(linea => linea.startsWith('RESULTADO '));
        if (!registro) throw new Error('El proceso de prueba terminó sin resultados.');
        console.log(registro);
        if (codigo !== 0) process.exitCode = 1;
    } finally {
        await rm(carpeta, { recursive: true, force: true, maxRetries: 3 });
    }
} else {
    if (process.env.ZTWOM_DATA_DIR !== process.cwd() || process.env.WA_ADMIN_NUMBER !== '15550100001') {
        throw new Error('Falta el entorno temporal de la prueba.');
    }
    const destinos = new Set();
    const tls = new Set();
    let qr = false;
    function terminar() {
        writeSync(1, 'RESULTADO ' + JSON.stringify({ qr, destinosTCP: [...destinos], servidoresTLS: [...tls] }) + '\n');
        process.exit(qr && destinos.size ? 0 : 1);
    }
    // No imprimir el QR ni los registros del cliente.
    process.stdout.write = texto => {
        if (!qr && String(texto).includes('Escaneá este QR')) {
            qr = true;
            setTimeout(terminar, 2000);
        }
        return true;
    };
    channel('net.client.socket').subscribe(({ socket }) => {
        socket.once('secureConnect', () => {
            if (socket.authorized && socket.servername) tls.add(socket.servername);
        });
        socket.once('connect', () => {
            const host = socket.servername || socket.remoteAddress;
            destinos.add(host + ':' + socket.remotePort);
        });
    });
    setTimeout(terminar, 30000);
    await import('../index.js');
}
