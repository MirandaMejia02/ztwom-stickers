import { MAX_SEGUNDOS } from './media.js';

export const COMANDO_MUDO = '/sticker';
export const COMANDO_CON_SONIDO = '/stickersonido';

export function ayudaOpciones(avanzado, comando = COMANDO_CON_SONIDO) {
    if (!avanzado) {
        return `Para elegir el inicio, usá minutos y segundos. Por ejemplo, ${comando} original 0:20. Para elegir un tramo, usá ${comando} loop 0:00-0:10.`;
    }
    return `Elegí los segundos de inicio y fin. Por ejemplo, ${comando} avanzado inicio=12 fin=20. También podés usar ${comando} avanzado primeros 10 segundos en bucle o ${comando} avanzado calidad máxima. El final debe ir después del inicio y cada tramo puede durar hasta 45 segundos.`;
}

const numeros = new Map('cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince'.split(' ')
    .map((palabra, numero) => [palabra, numero]));
const tiempo = String.raw`(\d{1,4}(?::[0-5]\d|[.,]\d{1,3})?|${[...numeros.keys(), 'un'].join('|')})`;
const unidad = String.raw`(?:\s*(?:segundos?|s))?`;
const segundo = String.raw`(?:(?:el\s+)?segundo\s+)?`;
const patron = fuente => new RegExp(String.raw`^${fuente}(?=$|[\s,.])`);
const reglas = [
    [patron(String.raw`(?:(?:primeros?|durante|(?:me\s+)?reproduzca(?:\s+solo)?)\s+|duracion\s*=\s*)${tiempo}${unidad}`), 'duracion'],
    [patron(String.raw`(?:inicio\s*=\s*|(?:(?:inicie|empiece|comience)\s+)?desde\s+${segundo}|del\s+segundo\s+)${tiempo}${unidad}`), 'inicio'],
    [patron(String.raw`(?:fin\s*=\s*|(?:(?:termine|acabe)\s+)?(?:hasta|al|en)\s+${segundo})${tiempo}${unidad}`), 'finSegundos'],
    [patron(String.raw`${tiempo}\s*-\s*${tiempo}`), 'rango'],
    [patron(/(?:calidad\s+)?maxima/.source), 'maxima'],
    [patron(/original|calidad/.source), 'original'],
    [patron(/loop|bucle/.source), 'loop'],
];
const conectores = /^(?:[\s,.]+|(?:quiero que|por favor|el video|el sticker|solo|los|que|y|en|con)(?=\s|$))+/;

function normalizar(texto) {
    return texto.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

export function esModoAvanzado(modo) {
    return ['avanzado', 'config', 'configuracion'].includes(normalizar(modo ?? ''));
}

function segundos(marca) {
    if (marca === 'un') return 1;
    if (numeros.has(marca)) return numeros.get(marca);
    const [minutos, resto] = marca.split(':');
    return resto === undefined ? Number(marca.replace(',', '.')) : Number(minutos) * 60 + Number(resto);
}

function validar(inicio, fin) {
    if (fin === undefined) return true;
    const milisegundos = Math.round((fin - inicio) * 1000);
    return milisegundos >= 200 && milisegundos <= MAX_SEGUNDOS * 1000;
}

function opcionesAvanzadas(argumentos) {
    let texto = normalizar(argumentos.join(' '));
    const valores = {};
    while (texto) {
        texto = texto.replace(conectores, '');
        if (!texto) break;
        const [regla, opcion] = reglas.find(([patron]) => patron.test(texto)) ?? [];
        if (!regla) return null;
        const [frase, marca, final] = regla.exec(texto);
        if (opcion === 'rango') {
            if (valores.inicio !== undefined || valores.finSegundos !== undefined) return null;
            valores.inicio = segundos(marca);
            valores.finSegundos = segundos(final);
        } else {
            if (valores[opcion] !== undefined) return null;
            valores[opcion] = marca === undefined || segundos(marca);
        }
        texto = texto.slice(frase.length);
    }
    if (Object.keys(valores).length === 0) return null;

    const { inicio = 0, duracion, finSegundos, maxima, original, loop } = valores;
    if ((duracion !== undefined && finSegundos !== undefined) || (maxima && original)) return null;
    const opciones = {
        maxima, original, loop, audioConAnimacion: true,
        finSegundos: duracion === undefined ? finSegundos : inicio + duracion,
    };
    return validar(inicio, opciones.finSegundos) ? { inicio, opciones } : null;
}

export function leerOpciones(argumentos) {
    const [primero, ...resto] = argumentos;
    if (esModoAvanzado(primero)) return opcionesAvanzadas(resto);

    const modo = normalizar(primero ?? '');
    const original = modo === 'original' || modo === 'calidad';
    const repetir = modo === 'repetir';
    const loop = modo === 'loop' || repetir;
    const maxima = modo === 'maxima';
    const tiempos = original || loop || maxima ? resto : argumentos;
    const marca = /^(\d{1,4}:[0-5]\d)(?:-(\d{1,4}:[0-5]\d))?$/.exec(tiempos[0] ?? '0:00');
    if (!marca || tiempos.length > 1) return null;
    const inicio = segundos(marca[1]);
    const opciones = { original, loop, repetir, maxima, finSegundos: marca[2] && segundos(marca[2]) };
    return validar(inicio, opciones.finSegundos) ? { inicio, opciones } : null;
}
