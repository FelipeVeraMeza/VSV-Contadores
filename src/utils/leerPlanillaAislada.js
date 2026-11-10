// ============================================================================
// LEER LA PLANILLA DEL CLIENTE EN UN HILO APARTE · 10-11-2026
// ----------------------------------------------------------------------------
// El paquete `xlsx` instalado es 0.18.5, que tiene fallas conocidas al LEER
// archivos armados a propósito: contaminación de prototipos (CVE-2023-30533,
// corregida en 0.19.3) y una expresión regular que se puede colgar
// (CVE-2024-22363, corregida en 0.20.2). Mientras solo se leían archivos
// propios daba lo mismo; con «Gastos menores» el archivo lo sube el cliente.
//
// La versión corregida no está en npm (SheetJS la publica en su CDN) y
// actualizarla queda pendiente. Mientras tanto, la lectura corre en un
// worker_thread: otro motor de JavaScript con su propia memoria. Lo que un
// archivo trucado contamine queda allá adentro y muere con el hilo; si se
// cuelga, se corta a los 8 segundos; si pide memoria de más, se corta también.
// Lo único que vuelve es JSON plano.
// ============================================================================
import { Worker } from 'node:worker_threads';

const TIEMPO_MAX_MS = 8000;
const FIRMA_ZIP = [0x50, 0x4b, 0x03, 0x04];   // un .xlsx es un ZIP: empieza con «PK\x03\x04»

/** ¿Los primeros bytes son los de un .xlsx (ZIP)? */
export const pareceXlsx = (buffer) => buffer?.length > 4 && FIRMA_ZIP.every((b, i) => buffer[i] === b);

/** Lee la planilla en un hilo aislado. Rechaza si tarda, revienta o pide memoria de más. */
export function leerPlanillaAislada(buffer, { hoy } = {}) {
    return new Promise((resolver, rechazar) => {
        const hilo = new Worker(new URL('./leerPlanillaWorker.mjs', import.meta.url), {
            workerData: { bytes: buffer, hoy },
            resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 32 },
        });
        let listo = false;
        const terminar = (fn, v) => { if (listo) return; listo = true; clearTimeout(reloj); hilo.terminate().catch(() => {}); fn(v); };
        const reloj = setTimeout(() => terminar(rechazar, new Error('La lectura de la planilla tardó demasiado.')), TIEMPO_MAX_MS);
        hilo.once('message', (m) => (m?.ok ? terminar(resolver, m.r) : terminar(rechazar, new Error(m?.error || 'No se pudo leer.'))));
        hilo.once('error', (e) => terminar(rechazar, e));
        hilo.once('exit', (codigo) => terminar(rechazar, new Error(`La lectura terminó sin respuesta (código ${codigo}).`)));
    });
}
