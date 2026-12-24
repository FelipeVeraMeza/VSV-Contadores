// ============================================================================
// EXTRAER DEL SII TODAS LAS EMPRESAS · 23-12-2026
// ----------------------------------------------------------------------------
// Es el MISMO trabajo del botón «Extraer del SII» de una empresa, repetido con
// cada una: su clave, sus meses, sus libros. Acá solo vive el reparto:
//   · hasta 4 a la vez (con 10 el contenedor se quedó sin recursos y 55
//     empresas fallaron sin entrar al SII, 15-12-2026);
//   · si el navegador no abre, esa empresa vuelve a la cola y el cupo baja;
//   · sin clave no se abre el navegador: se anota y se sigue;
//   · una que falla no detiene a las demás;
//   · «Detener» deja terminar las que van y no empieza otras.
//
// No toca la base ni el SII por sí mismo: los pasos entran como parámetros. Así
// se prueba entero sin abrir un navegador.
// ============================================================================
import { enParalelo, crearCupo } from '../lib/enParalelo.js';
import { tipoFallaExtraccion } from '../lib/declaraciones.js';
import { loQueFalto } from '../lib/panelContable.js';

export const nuevoLote = ({ empresas, desde, hasta, paralelo, lanzadoPor = null }) => ({
    activo: true, detener: false, total: empresas.length, terminadas: 0, listas: 0, conProblema: 0, omitidas: 0,
    compras: 0, ventas: 0, honorarios: 0, desde, hasta, paralelo, lanzadoPor,
    iniciado: new Date().toISOString(), terminado: null,
    filas: empresas.map(e => ({ empresaId: e.empresaId, razonSocial: e.razonSocial, etapa: 'en_cola' })),
});

/**
 * @param {object} estado           lo que ve la pantalla; se va llenando acá
 * @param {(e) => Promise} credencialesDe  lanza si a la empresa le falta la clave o el RUT
 * @param {(e, cred) => Promise} extraer   la extracción de UNA empresa; devuelve su resultado
 * @param {(e) => boolean} ocupada         ¿ya la está extrayendo alguien aparte?
 * @param {(e, r) => any} alTerminarEmpresa  deja el registro (una vez por empresa)
 */
export async function correrLote(empresas, estado, {
    credencialesDe, extraer, ocupada = () => false, alTerminarEmpresa = async () => {}, alAvanzar = () => {},
    paralelo = estado.paralelo, esperaMs = 30000, intentos = 3, pausaBajarMs = 60000,
}) {
    const cupo = crearCupo(paralelo, { pausaBajarMs });
    const filaDe = new Map(estado.filas.map(f => [f.empresaId, f]));

    const cerrar = async (e, fila, etapa, datos = {}, resultado = null) => {
        Object.assign(fila, { detalle: null, ...datos, etapa, fin: new Date().toISOString() });
        estado.terminadas++;
        estado[etapa === 'listo' ? 'listas' : etapa === 'omitida' ? 'omitidas' : 'conProblema']++;
        for (const k of ['compras', 'ventas', 'honorarios']) estado[k] += Number(fila[k]) || 0;
        // El registro nunca puede tumbar el lote.
        if (resultado) { try { await alTerminarEmpresa(e, resultado); } catch (err) { console.warn(`⚠️ [CONTAB] Sin registro de ${fila.razonSocial}: ${err.message}`); } }
        alAvanzar(estado);
    };

    /** true = no había recursos para abrir el navegador y quedan intentos. */
    const una = async (e, fila, intento) => {
        if (estado.detener) { await cerrar(e, fila, 'omitida', { motivo: 'Se detuvo antes de empezar con esta empresa.' }); return false; }
        if (ocupada(e)) { await cerrar(e, fila, 'omitida', { motivo: 'Alguien ya la está extrayendo aparte.' }); return false; }
        let cred;
        try { cred = await credencialesDe(e); } catch (err) {
            // Sin entrar al SII no hay extracción que registrar: esto ya lo dice la ficha.
            await cerrar(e, fila, 'error', { motivo: err.message, tipo: tipoFallaExtraccion(err.message) });
            return false;
        }
        Object.assign(fila, { etapa: 'extrayendo', inicio: fila.inicio || new Date().toISOString(), detalle: 'Abriendo el SII…' });
        alAvanzar(estado);
        let r;
        try { r = await extraer(e, cred); } catch (err) {
            r = { ok: false, error: err.message, falla: tipoFallaExtraccion(err.message), meses: [], avisos: [] };
        }
        if (!r.ok && r.falla === 'servidor' && intento < intentos && !(r.meses || []).length) return true;
        const falta = loQueFalto(r);
        await cerrar(e, fila, falta ? 'error' : 'listo', {
            compras: r.compras || 0, ventas: r.ventas || 0, honorarios: r.honorarios?.nuevas || 0, omitidos: r.omitidos || 0,
            meses: (r.meses || []).length,
            motivo: falta?.motivo || null, tipo: falta?.tipo || null,
        }, r);
        return false;
    };

    await enParalelo(empresas, paralelo, async (e) => {
        const fila = filaDe.get(e.empresaId);
        for (let intento = 1; ; intento++) {
            await cupo.tomar();
            let repetir;
            try { repetir = await una(e, fila, intento); } finally { cupo.soltar(); }
            if (!repetir) return;
            if (cupo.bajar()) estado.paralelo = cupo.limite;
            Object.assign(fila, { etapa: 'en_cola', detalle: `El servidor no pudo abrir el navegador. Se reintenta (${intento + 1} de ${intentos}).` });
            alAvanzar(estado);
            await new Promise(ok => setTimeout(ok, esperaMs));
        }
    });
    return estado;
}
