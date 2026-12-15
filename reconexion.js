// Mantener los reintentos espaciados si la red entra y sale al bloquear la pantalla.
export function crearReconexion(reloj = Date.now) {
    let desde;
    let demora = 2_000;
    return {
        conectado() { desde = reloj(); },
        siguiente(reinicio) {
            if (desde !== undefined && reloj() - desde >= 60_000) demora = 2_000;
            desde = undefined;
            if (reinicio) return 1_000;
            const actual = demora;
            demora = Math.min(60_000, demora * 2);
            return actual;
        },
    };
}
