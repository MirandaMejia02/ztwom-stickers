// Un temporizador por enlace, con un máximo de 200 por conexión.
// La caducidad también se comprueba al leer por si el proceso estaba suspendido.
const VIGENCIA = 15 * 60 * 1000;
export function crearEnlacesRecientes() {
    const datos = new Map();
    function borrar(clave) {
        clearTimeout(datos.get(clave)?.alarma);
        datos.delete(clave);
    }
    return {
        get(clave) {
            const dato = datos.get(clave);
            if (!dato) return;
            if (dato.vence <= Date.now()) return borrar(clave);
            return { id: dato.id, enlace: dato.enlace };
        },
        guardar(clave, chat, id, enlace) {
            borrar(clave);
            if (datos.size >= 200) borrar(datos.keys().next().value);
            const alarma = setTimeout(() => borrar(clave), VIGENCIA);
            alarma.unref();
            datos.set(clave, { chat, id, enlace, alarma, vence: Date.now() + VIGENCIA });
        },
        olvidar(chat) {
            for (const [clave, dato] of datos) if (dato.chat === chat) borrar(clave);
        },
        cerrar() {
            for (const clave of datos.keys()) borrar(clave);
        },
    };
}
