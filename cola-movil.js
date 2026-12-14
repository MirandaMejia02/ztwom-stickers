import { Pedido } from './cola.js';

export const CONTROLES = new Set(['/pausar', '/seguir', '/detener']);

// Un único turno de trabajo. Al pausar se cede solo cuando terminó la etapa
// interrumpida. La posición del ZIP se conserva dentro de su iterador.
export function crearColaMovil(informar) {
    const pendientes = new Set();
    let activo;
    let cerrado = false;

    function avanzar() {
        if (cerrado || activo) return;
        activo = [...pendientes].find(p => !p.pausado && !p.signal.aborted);
        activo?.turno.resolve();
        if (!activo && [...pendientes].some(p => p.pausado)) informar('pausa');
    }

    function liberar(p) {
        if (activo !== p) return;
        activo = undefined;
        p.turno = Promise.withResolvers();
        avanzar();
    }

    function agregar(chat, autores, ejecutar) {
        const vivos = [...pendientes].filter(p => !p.signal.aborted);
        const listos = vivos.filter(p => !p.pausado).length;
        if (cerrado || listos >= 2 || vivos.length >= 3) return;
        const p = new Pedido();
        Object.assign(p, { chat, autores, turno: Promise.withResolvers() });
        const esperar = p.esperar.bind(p);
        p.esperar = async () => {
            for (;;) {
                if (p.pausado) liberar(p);
                await esperar();
                if (!p.pausado && activo === p) return;
                if (!p.pausado) await p.turno.promise;
            }
        };
        const etapa = p.etapa.bind(p);
        p.etapa = tarea => etapa(async signal => {
            try {
                return await tarea(signal);
            } finally {
                if (signal.aborted) liberar(p);
            }
        });
        pendientes.add(p);
        avanzar();
        if (listos) informar('espera');
        const resultado = (async () => {
            try {
                await p.esperar();
                return await ejecutar(p);
            } catch (error) {
                if (!p.signal.aborted) throw error;
                return false;
            } finally {
                pendientes.delete(p);
                liberar(p);
                if (!cerrado && !pendientes.size && p.signal.aborted) informar('listo');
            }
        })();
        return { resultado, espera: listos > 0 };
    }

    function controlar(comando, chat, autores, propietario) {
        let cantidad = 0;
        for (const p of pendientes) {
            if (p.chat !== chat || p.entregando || (!propietario && !p.autores.some(id => autores.includes(id)))) continue;
            const cambio = comando === '/pausar' ? p.pausar()
                : comando === '/seguir' ? p.seguir() : p.detener();
            if (!cambio) continue;
            if (p.signal.aborted) p.turno.resolve();
            cantidad++;
        }
        avanzar();
        if (comando === '/seguir' && cantidad) informar('reanudando');
        return cantidad;
    }

    function cerrar() {
        cerrado = true;
        for (const p of pendientes) {
            p.detener();
            p.turno.resolve();
        }
    }
    function estado(chat) {
        const lista = [...pendientes].filter(p => p.chat === chat && !p.signal.aborted);
        return { total: lista.length, pausados: lista.filter(p => p.pausado).length };
    }
    return { agregar, controlar, cerrar, estado };
}
