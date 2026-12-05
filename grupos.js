import { readFileSync, renameSync, writeFileSync } from 'node:fs';

export function cargarGrupos(ruta) {
    let guardado;
    try {
        guardado = JSON.parse(readFileSync(ruta, 'utf8'));
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        guardado = [];
    }
    const { activos, sinAuto = [] } = Array.isArray(guardado) ? { activos: guardado } : (guardado ?? {});
    if (!Array.isArray(activos) || !Array.isArray(sinAuto)) {
        throw new Error('La configuración de grupos.json no tiene un formato válido.');
    }
    return { chats: new Set(activos), sinAuto: new Set(sinAuto) };
}

export function guardarGrupos(ruta, chats, sinAuto) {
    const activos = [...chats];
    const guardado = sinAuto.size > 0 ? { activos, sinAuto: [...sinAuto] } : activos;
    const temporal = `${ruta}.tmp`;
    writeFileSync(temporal, `${JSON.stringify(guardado, null, 2)}\n`, 'utf8');
    renameSync(temporal, ruta);
}
