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
        // El F29 de esos meses queda al día. Del más antiguo al más nuevo: el
        // remanente de un mes es el punto de partida del siguiente.
        let f29 = [];
        if (r.meses.length) {
            marcarProgresoManual(clave, { etapa: 'f29', detalle: 'Actualizando el F29 de esos meses…' });
            f29 = await refrescarF29TrasDescarga(empresaId, r.meses.map(m => m.periodo).sort(), usuario, resumen);
        }
        resultado = { ...r, ...resumen, f29, pedidos: rango.hasta - rango.desde + 1, desde: periodoDeIndice(rango.desde), hasta: periodoDeIndice(rango.hasta) };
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

export const progresoExtraccionSii = (req, res) => {
    const avance = progresoManual.get(claveProgresoManual(req.user?.organizacionId, req.query.empresaId));
    res.json({ success: true, activo: !!avance && avance.etapa !== 'fin', ...(avance || {}) });
};
