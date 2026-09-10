// ============================================================================
// REPORTES CONTABLES · NO FUNCIONA, Y NO LLEGA A NADIE
// ----------------------------------------------------------------------------
// AUDITADO EL 10-09-2026. Este archivo esta roto de dos maneras a la vez:
//
//   1. Llama a getBalance8Columnas, getLibroDiario y getEstadoResultados,
//      que NO EXISTEN ni se importan de ningun lado. Cualquier llamada
//      reventaria con ReferenceError, capturado por el catch como un 500
//      generico «Error al generar el reporte».
//
//   2. `report.routes.js` existe pero NO ESTA MONTADO en server.js, asi que
//      hoy las tres rutas devuelven 404 antes de llegar aca. Comprobado:
//      /reports/generate?tipo=balance_8_columnas -> 404 con HTML de error.
//
// El frontend SI lo llama (src/services/reportService.js), pero ninguna
// pantalla usa ese servicio, asi que nadie ve el 404.
//
// POR QUE SE DEJA COMO ESTA
// No hace dano: no muestra datos inventados —que era el problema de renta y
// rrhh— porque no responde nada. Montarlo seria peor que dejarlo apagado.
//
// SI ALGUIEN LO VA A CONSTRUIR
// Los datos existen: `comprobantes` y `comprobantes_detalle` tienen el libro
// diario real, y accounting.controllers.js ya sabe leerlos. Lo mas probable es
// que este archivo sobre y haya que llevar los reportes alli.
// ============================================================================

export const generateAccountingReport = async (req, res) => {
    const { empresaId, tipo, desde, hasta } = req.query;

    if (!empresaId || !tipo) {
        return res.status(400).json({ message: "Contexto de reporte incompleto" });
    }

    try {
        switch (tipo) {
            case 'balance_8_columnas':
                return await getBalance8Columnas(empresaId, desde, hasta, res);
            case 'libro_diario':
                return await getLibroDiario(empresaId, desde, hasta, res);
            case 'estado_resultados':
                return await getEstadoResultados(empresaId, desde, hasta, res);
            default:
                res.status(404).json({ message: "Tipo de reporte no soportado" });
        }
    } catch (error) {
        res.status(500).json({ message: "Error al generar el reporte" });
    }
};