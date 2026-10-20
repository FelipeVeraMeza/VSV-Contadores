import fs from 'fs';
import path from 'path';
import { pool } from '../../../database/db.js';
// Boletas (39/41) y comprobantes de pago electrónico (48): el SII los declara
// por TOTAL DEL MES. Ver src/lib/resumenRcv.js.
import {
    aNumero, etiquetaResumen, fechaDelPeriodo, periodoTributario, tipoDteDeNombre,
} from '../../../lib/resumenRcv.js';

const limpiarRut = (rut) => {
    if (!rut) return '';
    return rut.toString().toUpperCase().replace(/[^0-9K]/g, '');
};

/**
 * Guarda —o ACTUALIZA— la fila del mes de un tipo que el SII declara por total:
 * boletas (39, 41) y comprobantes de pago electrónico (48).
 *
 * No tiene folio ni contraparte: son 223 boletas a 223 personas distintas. Van
 * `folio = periodo tributario` (202608) y RUT vacío, y con eso el índice único
 * de la tabla garantiza UNA fila por empresa, tipo y mes.
 *
 * Por eso ACTUALIZA en vez de omitir, al revés que un documento normal: el
 * resumen del SII sigue cambiando mientras el mes está abierto, y omitirlo
 * dejaría congelado el primer número que se alcanzó a ver.
 */
export async function guardarResumenDelMes(client, doc, empresaId, tabla, esVenta) {
    const tipoDte = tipoDteDeNombre(doc.Documento_Origen) || Number(doc.Tipo) || 0;
    const folio = periodoTributario(doc.Periodo);
    if (!tipoDte || !folio) {
        throw new Error(`resumen ilegible: tipo "${doc.Documento_Origen}", periodo "${doc.Periodo}"`);
    }

    const neto = aNumero(doc.Monto_Neto);
    const iva = aNumero(doc.IVA_Recuperable);
    const exento = aNumero(doc.Monto_Exento);
    const total = aNumero(doc.Monto_Total) || (neto + iva + exento);
    const documentos = aNumero(doc.Numero_Documentos);
    const etiqueta = etiquetaResumen(tipoDte, documentos);

    const colRut = esVenta ? 'rut_cliente' : 'rut_proveedor';
    const colNombre = esVenta ? 'razon_social_cliente' : 'razon_social_proveedor';
    // EL PERIODO TAMBIÉN EN EL TOTAL DEL MES · 20-10-2026. Se guardaba sin
    // periodo_tributario y el F29 (que arma el mes por ese campo) no veía las
    // boletas. Solo las tablas _empresa tienen la columna; las de la firma no.
    const conPeriodo = tabla.endsWith('_empresa');
    const periodoMes = `${String(folio).slice(0, 4)}-${String(folio).slice(4, 6)}-01`;

    const existente = await client.query(
        `SELECT id FROM ${tabla} WHERE empresa_id = $1 AND tipo_dte = $2 AND folio = $3`,
        [empresaId, tipoDte, folio]
    );

    if (existente.rowCount > 0) {
        await client.query(
            `UPDATE ${tabla}
                SET monto_neto = $1, monto_iva = $2, monto_total = $3,
                    fecha_emision = $4, ${colNombre} = $5
                    ${conPeriodo ? ', periodo_tributario = $7::date' : ''}
              WHERE id = $6`,
            [neto, iva, total, fechaDelPeriodo(doc.Periodo), etiqueta, existente.rows[0].id,
             ...(conPeriodo ? [periodoMes] : [])]
        );
        return { accion: 'actualizado', etiqueta, documentos, neto };
    }

    await client.query(
        `INSERT INTO ${tabla}
            (empresa_id, ${colRut}, ${colNombre}, tipo_dte, folio, monto_neto, monto_iva, monto_total, fecha_emision
             ${conPeriodo ? ', periodo_tributario' : ''})
         VALUES ($1, '', $2, $3, $4, $5, $6, $7, $8 ${conPeriodo ? ', $9::date' : ''})`,
        [empresaId, etiqueta, tipoDte, folio, neto, iva, total, fechaDelPeriodo(doc.Periodo),
         ...(conPeriodo ? [periodoMes] : [])]
    );
    return { accion: 'insertado', etiqueta, documentos, neto };
}

export async function cargarJSONaBD(empresaId) {
    const rutaArchivo = path.join(process.cwd(), 'src', 'components', 'contabilidad', 'scripts', 'datos_sii', 'reporte_completo_sii.json');

    if (!fs.existsSync(rutaArchivo)) {
        console.error('❌ Archivo JSON no encontrado. Ejecuta el robot primero.');
        return false;
    }

    let client;
    try {
        console.log(`\n📦 Leyendo archivo: ${rutaArchivo}`);
        const documentosRaw = JSON.parse(fs.readFileSync(rutaArchivo, 'utf8'));
        
        // ==========================================
        // 🧹 FILTRO ANTI-FANTASMAS DEL SII
        // ==========================================
        const documentos = documentosRaw.filter(doc => {
            // La fila del mes (boletas, comprobantes) NO pasa por este filtro:
            // no tiene Codigo_I ni las columnas de la tabla de detalle, así que
            // el criterio de «fila fantasma» la descartaría siendo real.
            if (doc.Es_Resumen) return true;

            // Una fila real tiene folio y algún monto. Antes esto miraba
            // «Monto_Exento» y «Codigo_I», y «Codigo_I» era en verdad el Monto
            // Total leído de la columna equivocada: el filtro funcionaba de
            // casualidad. Ahora se pregunta lo que de verdad importa.
            const folio = (doc.Folio || "").trim();
            const neto = (doc.Monto_Neto || "").trim();
            const total = (doc.Monto_Total || "").trim();
            return folio !== "" && (neto !== "" || total !== "");
        });

        console.log(`🚀 Iniciando carga. Se descartaron ${documentosRaw.length - documentos.length} filas fantasma.`);
        console.log(`📊 Total de documentos REALES a procesar: ${documentos.length}`);
        
        client = await pool.connect();

        // ==========================================
        // EN QUÉ LIBRO SE GUARDA
        // ------------------------------------------
        // La firma (empresa.es_principal) lleva su libro en las tablas base; las
        // empresas cliente en las tablas _empresa. Es la MISMA regla que usa la
        // lectura (libroDe en dteConsulta.controllers.js).
        //
        // Antes esto estaba fijo en las tablas _empresa: extraer de la propia
        // firma guardaba los documentos donde su libro no los busca, así que la
        // extracción "funcionaba" y no se veía nada.
        // ==========================================
        const { rows: [emp] } = await client.query(
            'SELECT es_principal, razon_social FROM empresa WHERE id = $1', [empresaId]
        );
        const esFirma = emp?.es_principal === true;
        const tablaCompras = esFirma ? 'documentos_recibidos' : 'documentos_recibidos_empresa';
        const tablaVentas  = esFirma ? 'documentos_emitidos'  : 'documentos_emitidos_empresa';
        console.log(`📚 Libro destino: ${esFirma ? 'la FIRMA (tablas base)' : 'empresa cliente (tablas _empresa)'} — ${emp?.razon_social || empresaId}`);

        await client.query('BEGIN'); // Transacción segura

        let comprasCargadas = 0;
        let ventasCargadas = 0;
        let omitidos = 0;
        let errores = 0;
        // Las filas del mes se cuentan aparte: una sola fila puede valer 3.993
        // documentos, y sumarla a «ventas: 1» diría lo contrario de lo que pasó.
        let resumenes = 0;
        let documentosEnResumen = 0;

        for (const doc of documentos) {
            try {
                // ¿ES LA FILA DEL MES Y NO UN DOCUMENTO?
                // Se resuelve antes que nada: no tiene folio, ni RUT, ni fecha
                // de emisión propia, así que la limpieza de abajo no le sirve.
                if (doc.Es_Resumen) {
                    const esVenta = doc.Categoria === 'Venta';
                    const r = await guardarResumenDelMes(
                        client, doc, empresaId, esVenta ? tablaVentas : tablaCompras, esVenta
                    );
                    resumenes++;
                    documentosEnResumen += r.documentos;
                    console.log(`   Σ ${r.etiqueta}: neto $${r.neto.toLocaleString('es-CL')} — ${r.accion}.`);
                    continue;
                }

                // Limpieza de datos
                const rut = limpiarRut(doc.RUT_Proveedor);
                // El SII la trae en el globito del RUT. Si no vino, va NULL y
                // no una cadena vacía: NULL dice «no lo sé», '' diría «no tiene».
                const razonSocial = (doc.Razon_Social || '').trim() || null;
                const folio = parseInt(doc.Folio) || 0;
                
                const tipoDteMatch = doc.Documento_Origen.match(/\((\d+)\)/);
                const tipoDte = tipoDteMatch ? parseInt(tipoDteMatch[1]) : 33;

                let fechaEmision = null;
                if (doc.Fecha_Docto) {
                    const [dia, mes, anio] = doc.Fecha_Docto.split('/');
                    fechaEmision = `${anio}-${mes}-${dia}`;
                }

                // Ajuste de montos
                const montoNeto = parseFloat((doc.Monto_Neto || '0').replace(/\./g, '')) || 0;
                const montoIva = parseFloat((doc.IVA_Recuperable || '0').replace(/\./g, '')) || 0;
                
                // El total sale de la columna «Monto Total» y ya no de un
                // respaldo: el respaldo era «Codigo_I», que resultó ser esa
                // misma columna leída de más allá. Si viene vacía se suma, que
                // es aritmética y no una suposición.
                const montoTotal = parseFloat((doc.Monto_Total || '').replace(/\./g, '')) || (montoNeto + montoIva);

                // EL PERIODO EN QUE EL SII REGISTRA EL DOCUMENTO · 24-09-2026
                //
                // Punto (A) del briefing de Victor: el SII agrupa por PERIODO
                // TRIBUTARIO y nosotros guardábamos solo fecha_emision. Una
                // factura del 30 de julio que el proveedor registró en agosto
                // pertenece al periodo de agosto; armando el libro por la fecha
                // de emisión se declara en julio y falta en agosto.
                //
                // Medido en MR PASTA: 12 facturas de la última semana de julio
                // ($3.572.015) salieron en la extracción de agosto-septiembre.
                //
                // Sale de doc.Periodo —el mes que se le PIDIÓ al portal, que el
                // sincronizador ya venía guardando en cada fila— y NO de
                // fechaEmision: deducirlo de la fecha repetiría el error que
                // esto viene a corregir.
                //
                // Si el periodo no se puede leer queda NULL. Un mes plausible y
                // falso en un libro contable es peor que uno que falta.
                const periodoTrib = (() => {
                    const m = String(doc.Periodo ?? '').match(/^(\d{1,2})\/(\d{4})$/);
                    if (!m) return null;
                    return `${m[2]}-${String(m[1]).padStart(2, '0')}-01`;
                })();

                // ==========================================
                // 🛡️ INYECCIÓN CON PROTECCIÓN ANTI-DUPLICADOS (RUT + FOLIO)
                // ==========================================
                if (doc.Categoria === 'Compra') {
                    const check = await client.query(`
                        SELECT 1 FROM ${tablaCompras}
                        WHERE empresa_id = $1 AND folio = $2 AND rut_proveedor = $3 AND tipo_dte = $4
                    `, [empresaId, folio, rut, tipoDte]);

                    if (check.rowCount > 0) {
                        omitidos++; // Ya existe
                    } else {
                        const queryCompra = `
                            INSERT INTO ${tablaCompras}
                            (empresa_id, rut_proveedor, razon_social_proveedor, tipo_dte, folio, monto_neto, monto_iva, monto_total, fecha_emision, periodo_tributario)
                            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                        `;
                        await client.query(queryCompra, [empresaId, rut, razonSocial, tipoDte, folio, montoNeto, montoIva, montoTotal, fechaEmision, periodoTrib]);
                        comprasCargadas++;
                    }

                } else if (doc.Categoria === 'Venta') {
                    const check = await client.query(`
                        SELECT 1 FROM ${tablaVentas}
                        WHERE empresa_id = $1 AND folio = $2 AND rut_cliente = $3 AND tipo_dte = $4
                    `, [empresaId, folio, rut, tipoDte]);

                    if (check.rowCount > 0) {
                        omitidos++; // Ya existe
                    } else {
                        const queryVenta = `
                            INSERT INTO ${tablaVentas}
                            (empresa_id, rut_cliente, razon_social_cliente, tipo_dte, folio, monto_neto, monto_iva, monto_total, fecha_emision, periodo_tributario)
                            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                        `;
                        await client.query(queryVenta, [empresaId, rut, razonSocial, tipoDte, folio, montoNeto, montoIva, montoTotal, fechaEmision, periodoTrib]);
                        ventasCargadas++;
                    }
                }
            } catch (err) {
                console.error(`⚠️ Error insertando registro con folio ${doc.Folio}:`, err.message);
                errores++;
            }
        }

        // Confirmamos todos los inserts
        await client.query('COMMIT');
        
        console.log("\n" + "=".repeat(50));
        console.log("🏁 RESUMEN FINAL DE CARGA EN BD:");
        console.log(`🛒 Compras insertadas: ${comprasCargadas}`);
        console.log(`📈 Ventas insertadas: ${ventasCargadas}`);
        console.log(`⏭️  Documentos omitidos (Ya existían): ${omitidos}`);
        if (resumenes > 0) {
            console.log(`Σ  Filas de total del mes (boletas / comprobantes): ${resumenes}`
                + ` — ${documentosEnResumen.toLocaleString('es-CL')} documento(s) representado(s).`);
        }
        if (errores > 0) console.log(`❌ Registros fallidos: ${errores}`);
        console.log("=".repeat(50) + "\n");

        // ==========================================
        // 🗑️ LIMPIEZA DE ARCHIVO TEMPORAL
        // ==========================================
        try {
            fs.unlinkSync(rutaArchivo);
            console.log(`🗑️ Archivo temporal eliminado con éxito: ${rutaArchivo}`);
        } catch (delErr) {
            console.error(`⚠️ No se pudo eliminar el archivo JSON temporal: ${delErr.message}`);
        }

        // Se devuelven los NÚMEROS, no solo `true`. El servidor los necesita para
        // decirle al usuario qué pasó: hasta ahora una carga de cero documentos
        // respondía «Extracción Exitosa» igual que una de doscientos, y quien
        // miraba la pantalla no tenía cómo distinguir «el SII no tenía nada» de
        // «algo se rompió». Se mantiene compatible con `if (cargaExitosa)` porque
        // un objeto también es verdadero.
        return { ok: true, compras: comprasCargadas, ventas: ventasCargadas, omitidos, resumenes, documentosEnResumen };

    } catch (e) {
        if (client) await client.query('ROLLBACK');
        console.error('❌ Error crítico procesando la BD:', e.message);
        return false;
    } finally {
        if (client) client.release(); 
    }
}