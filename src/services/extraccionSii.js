// ============================================================================
// EXTRAER DEL SII UN RANGO DE MESES · 04-12-2026
// ----------------------------------------------------------------------------
// Guarda cada mes apenas lo lee. Si el portal se corta, vuelve a entrar y sigue
// desde el mes que quedó pendiente: lo ya guardado no se repite ni se pierde.
// ============================================================================
import { ejecutarRobotSII } from '../components/contabilidad/scripts/sincronizador_sii.mjs';
import { cargarJSONaBD } from '../components/contabilidad/scripts/subir_documentos_db.mjs';
import { tipoFallaExtraccion, resumirFallaNavegador } from '../lib/declaraciones.js';
import { esMaximoSesionesSii } from '../utils/siiSesion.js';
import { MENSAJE_ESPERA_AGOTADA } from '../utils/candadoSii.js';

const MAX_FALLOS = 3;
// Esto no mejora reintentando: clave rechazada, demasiadas sesiones abiertas en el
// SII (cada intento abre otra), una empresa que ese representante no tiene, u
// otra extracción con la misma clave que no termina (entrar igual la botaría).
// Se exporta: la extracción del F29 usa el mismo criterio (10-12-2026).
export const sinReintento = (error) => tipoFallaExtraccion(error) === 'clave' || esMaximoSesionesSii(error)
    || /no muestra a la empresa/i.test(error) || String(error || '').includes(MENSAJE_ESPERA_AGOTADA);
// Los errores del navegador vienen en inglés y no le dicen nada a quien los lee.
// «No element found for selector» / «Waiting for selector» son los de Puppeteer
// cuando la página no tiene lo que se buscaba (el «#tabCompra» del 10-12-2026).
// Un Chrome que no pudo abrir por falta de recursos del servidor (15-12-2026)
// no es el SII: se dice en una línea, sin el stderr de Puppeteer.
export const explicar = (error) => (/Failed to launch the browser process/i.test(error)
    ? resumirFallaNavegador(error)
    : /timeout|net::|detached|target closed|protocol error|execution context|session closed|no element found|waiting for selector/i.test(error)
        ? 'El SII dejó de responder o no terminó de cargar la página. Suele pasar cuando el portal está lento.' : error);

const indice = (anio, mes) => Number(anio) * 12 + Number(mes) - 1;
const deIndice = (i) => ({ anio: Math.floor(i / 12), mes: (i % 12) + 1 });
export const periodoDeIndice = (i) => {
    const { anio, mes } = deIndice(i);
    return `${anio}-${String(mes).padStart(2, '0')}`;
};

/** Rango pedido, sin meses futuros (el SII no los ofrece). Lanza si no se entiende. */
export const rangoDeMeses = ({ mesDesde, anioDesde, mesHasta, anioHasta }, hoy = new Date()) => {
    const actual = indice(hoy.getFullYear(), hoy.getMonth() + 1);
    const desde = mesDesde && anioDesde ? indice(anioDesde, mesDesde) : actual;
    const hasta = Math.min(actual, mesHasta && anioHasta ? indice(anioHasta, mesHasta) : actual);
    if (!Number.isInteger(desde) || !Number.isInteger(hasta)) throw new Error('El rango de meses no es válido.');
    if (desde > actual) throw new Error('Ese período todavía no empieza.');
    if (hasta < desde) throw new Error('El mes «Hasta» debe ser igual o posterior al mes «Desde».');
    if (hasta - desde >= 36) throw new Error('El rango máximo es de 36 meses.');
    return { desde, hasta };
};

/**
 * Devuelve { ok, error, falla, avisos, meses: [{ periodo, compras, ventas, omitidos, resumenes, errores }] }.
 * Nunca lanza por un problema del portal. `robot`, `guardar` y `pausaMs` se cambian en las pruebas.
 */
export async function extraerRangoSii({
    empresaId, credenciales, desde, hasta, onProgreso = () => {},
    robot = ejecutarRobotSII, guardar = cargarJSONaBD, pausaMs = 5000,
}) {
    const total = hasta - desde + 1;
    const meses = [];
    const avisos = [];
    let pendiente = hasta;
    let error = null;

    let fallos = 0; // seguidos en el mismo mes
    while (pendiente >= desde && fallos < MAX_FALLOS) {
        if (fallos) {
            onProgreso({ etapa: 'reintento', detalle: 'El SII se cortó. Entrando de nuevo para seguir desde donde quedó…' });
            await new Promise(r => setTimeout(r, pausaMs));
        }
        const d = deIndice(desde), h = deIndice(pendiente);
        const alEmpezar = pendiente;
        let r;
        try {
            r = await robot({
                rutLogin: credenciales.rutLogin, clave: credenciales.clave, rutEmpresa: credenciales.rutEmpresa,
                mesDesde: d.mes, anioDesde: d.anio, mesHasta: h.mes, anioHasta: h.anio,
                etiqueta: `la extracción de Contabilidad de ${credenciales.razonSocial || 'otra empresa'}`,
                onProgreso: (p) => onProgreso({ ...p, totalPeriodos: total, periodosHechos: meses.length, meses }),
                onMesListo: async ({ mes, anio, documentos }) => {
                    const c = await guardar(empresaId, documentos);
                    if (!c) throw new Error(`No se pudieron guardar los documentos de ${mes}/${anio} en la base.`);
                    meses.push({
                        periodo: periodoDeIndice(indice(anio, mes)), compras: c.compras, ventas: c.ventas,
                        omitidos: c.omitidos, resumenes: c.resumenes, errores: c.errores,
                    });
                    pendiente--;
                },
            });
        } catch (e) {
            r = { success: false, error: e.message };
        }
        avisos.push(...(r.avisos || []));
        error = r.success ? null : (r.error || 'El robot no pudo completar la extracción.');
        if (error && sinReintento(error)) break;
        fallos = pendiente < alEmpezar ? 1 : fallos + 1;
    }

    const ok = pendiente < desde;
    return { ok, error: ok ? null : explicar(error), falla: ok ? null : tipoFallaExtraccion(error), avisos: [...new Set(avisos)], meses };
}
