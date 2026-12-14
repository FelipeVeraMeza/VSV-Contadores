// ============================================================================
// BOTÓN «EXTRAER DEL SII» DE CONTABILIDAD · en segundo plano desde el 04-12-2026
// ----------------------------------------------------------------------------
// Era una sola petición que duraba todo el trabajo: un minuto por mes. Con un año
// completo la conexión se cortaba y la pantalla mostraba un error aunque el robot
// siguiera trabajando. Ahora responde al toque y la pantalla consulta el avance.
// ============================================================================
import { credencialesSiiDeEmpresa } from '../utils/credencialesSii.js';
import { progresoManual, claveProgresoManual, marcarProgresoManual } from '../utils/progresoExtraccionManual.js';
import { extraerRangoSii, rangoDeMeses, periodoDeIndice } from '../services/extraccionSii.js';
import { refrescarF29TrasDescarga } from './iva.controllers.js';
import { avisarQueHayQueContabilizar } from '../utils/avisoContabilizar.js';
import { ejecutarRobotBheRecibidas } from '../sii_core/sii_boleta_honorarios/bheRecibidas.mjs';
import { guardarHonorariosSii } from '../services/honorariosSii.js';

const GUARDAR_RESULTADO_MS = 30 * 60 * 1000;
const sumar = (meses, campo) => meses.reduce((s, m) => s + (m[campo] || 0), 0);

export const iniciarExtraccionSii = async (req, res) => {
    const { empresaId } = req.body;
    const clave = claveProgresoManual(req.user?.organizacionId, empresaId);
    const enCurso = progresoManual.get(clave);
    if (enCurso && enCurso.etapa !== 'fin') return res.json({ success: true, iniciado: true, yaEnCurso: true });

    let rango, credenciales;
    // Se marca antes de esperar a la base: dos clics seguidos no abren dos robots.
    marcarProgresoManual(clave, { etapa: 'inicio', detalle: 'Abriendo el SII…' });
    try {
        rango = rangoDeMeses(req.body);
        // Las credenciales se leen de la base, NUNCA del cuerpo del POST.
        credenciales = await credencialesSiiDeEmpresa(empresaId, req.user?.organizacionId);
    } catch (e) {
        progresoManual.delete(clave);
        return res.status(400).json({ success: false, message: e.message });
    }

    marcarProgresoManual(clave, {
        etapa: 'inicio', detalle: 'Abriendo el SII…', desde: periodoDeIndice(rango.desde), hasta: periodoDeIndice(rango.hasta),
    });
    trabajar({ clave, empresaId, credenciales, rango, usuario: { user: { ...req.user } } });
    return res.json({ success: true, iniciado: true, message: 'La extracción empezó. Puedes seguir trabajando mientras tanto.' });
};

async function trabajar({ clave, empresaId, credenciales, rango, usuario }) {
    let resultado;
    try {
        const r = await extraerRangoSii({
            empresaId, credenciales, ...rango, onProgreso: (p) => marcarProgresoManual(clave, p),
        });
        const resumen = {
            compras: sumar(r.meses, 'compras'), ventas: sumar(r.meses, 'ventas'), omitidos: sumar(r.meses, 'omitidos'),
            resumenes: sumar(r.meses, 'resumenes'), errores: sumar(r.meses, 'errores'),
        };
        // Boletas de honorarios recibidas (14-12-2026): mismo rango de meses,
        // después del RCV. Si el RCV no pudo ni entrar (clave mala), no se intenta.
        // Una falla acá queda como aviso: no echa abajo lo que el RCV ya guardó.
        let honorarios = null;
        if (r.ok || r.meses.length) {
            honorarios = await extraerHonorarios({ clave, empresaId, credenciales, rango });
            r.avisos = [...(r.avisos || []), ...honorarios.avisos];
        }
        // El F29 de esos meses queda al día. Del más antiguo al más nuevo: el
        // remanente de un mes es el punto de partida del siguiente.
        let f29 = [];
        if (r.meses.length) {
            marcarProgresoManual(clave, { etapa: 'f29', detalle: 'Actualizando el F29 de esos meses…' });
            f29 = await refrescarF29TrasDescarga(empresaId, r.meses.map(m => m.periodo).sort(), usuario, resumen);
        }
        resultado = { ...r, ...resumen, honorarios, f29, pedidos: rango.hasta - rango.desde + 1, desde: periodoDeIndice(rango.desde), hasta: periodoDeIndice(rango.hasta) };
        // A quien la lanzó: «hay que contabilizar» (10-12-2026). Con los meses
        // que de verdad se leyeron, no los pedidos.
        if (resumen.compras + resumen.ventas > 0) {
            const periodos = r.meses.map(m => m.periodo).filter(Boolean).sort();
            await avisarQueHayQueContabilizar({
                usuarioId: usuario.user?.usuarioId, organizacionId: usuario.user?.organizacionId,
                empresaId, razonSocial: credenciales.razonSocial,
                desde: periodos[0] || resultado.desde, hasta: periodos[periodos.length - 1] || resultado.hasta,
                compras: resumen.compras, ventas: resumen.ventas,
            });
        }
    } catch (e) {
        console.error('❌ [SII] Se cortó la extracción:', e);
        resultado = { ok: false, error: 'La extracción se cortó por un problema del servidor.', falla: 'otro', avisos: [], meses: [] };
    }
    marcarProgresoManual(clave, { etapa: 'fin', detalle: 'Terminado.', resultado });
    const final = progresoManual.get(clave);
    setTimeout(() => { if (progresoManual.get(clave) === final) progresoManual.delete(clave); }, GUARDAR_RESULTADO_MS).unref?.();
}

/** Lee y guarda las BHE recibidas del rango. Nunca lanza. */
async function extraerHonorarios({ clave, empresaId, credenciales, rango }) {
    const meses = [];
    for (let i = rango.desde; i <= rango.hasta; i++) meses.push({ anio: Math.floor(i / 12), mes: (i % 12) + 1 });
    const total = { nuevas: 0, actualizadas: 0, leidas: 0, anuladas: 0, error: null, avisos: [] };
    try {
        const r = await ejecutarRobotBheRecibidas({
            rutLogin: credenciales.rutLogin, clave: credenciales.clave, rutEmpresa: credenciales.rutEmpresa, meses,
            etiqueta: `la extracción de honorarios de ${credenciales.razonSocial || 'otra empresa'}`,
            onProgreso: (p) => marcarProgresoManual(clave, p),
            onMesListo: async ({ boletas }) => {
                const g = await guardarHonorariosSii(empresaId, boletas);
                total.nuevas += g.nuevas; total.actualizadas += g.actualizadas;
                total.leidas += boletas.length; total.anuladas += boletas.filter((b) => b.anulada).length;
                if (g.anuladasContabilizadas.length) {
                    total.avisos.push(`El SII anuló boletas de honorarios que ya estaban contabilizadas: ${g.anuladasContabilizadas.join(', ')}. Revisa sus asientos.`);
                }
            },
        });
        total.avisos.push(...(r.avisos || []));
        if (!r.success) {
            total.error = r.error;
            total.avisos.push(`No se pudieron leer todas las boletas de honorarios: ${r.error}`);
        }
    } catch (e) {
        console.error('⚠️ [SII] Honorarios:', e.message);
        total.error = e.message;
        total.avisos.push(`No se pudieron guardar las boletas de honorarios: ${e.message}`);
    }
    return total;
}

export const progresoExtraccionSii = (req, res) => {
    const avance = progresoManual.get(claveProgresoManual(req.user?.organizacionId, req.query.empresaId));
    res.json({ success: true, activo: !!avance && avance.etapa !== 'fin', ...(avance || {}) });
};
