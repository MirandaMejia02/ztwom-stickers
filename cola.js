// Turnos compartidos por los chats y las importaciones. Un fallo también libera el turno.
export function limitarParalelismo(maximo) {
    const espera = [];
    let activos = 0;
    return async function ejecutar(tarea, signal) {
        signal?.throwIfAborted();
        if (activos < maximo) activos++;
        else await new Promise((resolve, reject) => {
            const turno = () => {
                signal?.removeEventListener('abort', retirar);
                resolve();
            };
            function retirar() {
                espera.splice(espera.indexOf(turno), 1);
                reject(signal.reason);
            }
            espera.push(turno);
            signal?.addEventListener('abort', retirar, { once: true });
        });
        try {
            signal?.throwIfAborted();
            return await tarea();
        } finally {
            if (espera.length) espera.shift()();
            else activos--;
        }
    };
}

// Cada pausa afecta solo a los pedidos ya registrados, nunca a los que llegan después.
export class Pedido {
    #fin = new AbortController();
    #intento = new AbortController();
    #espera;

    get signal() { return this.#fin.signal; }
    get pausado() { return Boolean(this.#espera); }

    pausar() {
        if (this.pausado || this.signal.aborted) return false;
        this.#espera = Promise.withResolvers();
        this.#intento.abort();
        return true;
    }

    seguir() {
        if (!this.pausado || this.signal.aborted) return false;
        this.#intento = new AbortController();
        this.#espera.resolve();
        this.#espera = undefined;
        return true;
    }

    detener() {
        if (this.signal.aborted) return false;
        this.#fin.abort();
        this.#intento.abort();
        this.#espera?.resolve();
        this.#espera = undefined;
        return true;
    }

    async esperar() {
        while (this.#espera) await this.#espera.promise;
        this.signal.throwIfAborted();
    }

    // Solo para operaciones repetibles. Nunca reintentar un envío a WhatsApp.
    async etapa(tarea) {
        for (;;) {
            await this.esperar();
            const { signal } = this.#intento;
            if (signal.aborted) continue;
            try {
                const valor = await tarea(signal);
                await this.esperar();
                return valor;
            } catch (error) {
                this.signal.throwIfAborted();
                if (!signal.aborted) throw error;
            }
        }
    }
}

// Adelantar trabajo sin cambiar el orden. Cada posición vuelve a usarse solo al consumir su resultado.
export async function* enOrden(elementos, ancho, tarea) {
    const cancelar = new AbortController();
    const pendientes = [];
    let siguiente = 0;
    try {
        while (siguiente < elementos.length || pendientes.length) {
            while (siguiente < elementos.length && pendientes.length < ancho) {
                const i = siguiente++;
                // Un intento posterior puede fallar antes de que le toque ser leído.
                pendientes.push(Promise.resolve()
                    .then(() => tarea(elementos[i], i % ancho, cancelar.signal))
                    .then(valor => ({ valor }), error => ({ error })));
            }
            const resultado = await pendientes.shift();
            if ('error' in resultado) throw resultado.error;
            yield resultado.valor;
        }
    } finally {
        cancelar.abort();
        await Promise.all(pendientes);
    }
}
