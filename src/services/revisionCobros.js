// EXCEL DE REVISIÓN ANTES DE FACTURAR · 23-10-2026
// Arma el archivo, lee el que vuelve y aplica los cambios. La regla de qué se
// puede cambiar está en src/lib/revisionExcel.js.
import * as XLSXmod from 'xlsx';
import { pool } from '../database/db.js';
import { decrypt } from '../utils/crypto.js';
import { montosDeCobro } from '../lib/montosCobro.js';
import { COLUMNAS, ACCIONES_EXCEL, alertasDe, compararRevision } from '../lib/revisionExcel.js';

const XLSX = XLSXmod.utils ? XLSXmod : XLSXmod.default;

const fecha = (d) => (d ? new Date(d).toLocaleDateString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
const rutDe = (enc) => { try { return decrypt(enc) || ''; } catch { return ''; } };

/** Los cobros del mes (por defecto, los por emitir), con lo que el Excel muestra. */
export async function cobrosParaRevision(organizacionId, { periodo, soloPorEmitir = true } = {}, cliente = pool) {
  const per = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(periodo || '')) ? `${periodo}-01` : null;
  const { rows } = await cliente.query(
    `SELECT cm.id, cm.estado, cm.monto_esperado, cm.monto_facturado, cm.monto_anulado, cm.tipo_dte::text AS tipo_dte,
            to_char(cm.periodo, 'YYYY-MM') AS periodo, cm.fecha_vencimiento, cm.nota_precio,
            e.razon_social, e.rut_encrypted, e.email_corporativo, e.nombre_rep,
            -- El plan de ESTE cobro (28-10-2026: un cobro por plan contratado).
            COALESCE((SELECT pl.nombre FROM empresa_plan ep JOIN plan pl ON pl.id = ep.plan_id
                       WHERE ep.id = cm.empresa_plan_id),
                     (SELECT string_agg(pl.nombre, ' + ' ORDER BY ep.principal DESC, pl.nombre)
                        FROM empresa_plan ep JOIN plan pl ON pl.id = ep.plan_id
                       WHERE ep.empresa_id = e.id AND ep.fecha_termino IS NULL), p.nombre) AS plan,
            COALESCE(e.precio_mensual, p.precio_base) AS precio_plan,
            (SELECT COALESCE(SUM(COALESCE(v.monto_facturado, v.monto_esperado)), 0) FROM cobro_mensual v
              WHERE v.empresa_id = cm.empresa_id AND v.id <> cm.id AND v.estado = 'PENDIENTE_PAGO'
                AND v.fecha_vencimiento < (now() AT TIME ZONE 'America/Santiago')::date) AS mora,
            -- Duplicado = otro cobro DEL MISMO PLAN en el mes. La oficina virtual
            -- y la mensualidad de un mismo cliente no son duplicado.
            (SELECT count(*) FROM cobro_mensual d WHERE d.empresa_id = cm.empresa_id AND d.periodo = cm.periodo
                AND d.empresa_plan_id IS NOT DISTINCT FROM cm.empresa_plan_id
                AND d.estado <> 'ANULADA')::int AS en_el_mes
       FROM cobro_mensual cm
       JOIN empresa e ON e.id = cm.empresa_id
       LEFT JOIN plan p ON p.id = e.plan_id
      WHERE cm.organizacion_id IS NOT DISTINCT FROM $1::uuid
        AND cm.es_prueba IS NOT TRUE
        AND cm.periodo = COALESCE($2::date, date_trunc('month', (now() AT TIME ZONE 'America/Santiago')::date)::date)
        AND ($3::boolean IS FALSE OR cm.estado = 'POR_EMITIR')
      ORDER BY e.razon_social`, [organizacionId || null, per, soloPorEmitir]);
  return rows.map((r) => {
    const m = montosDeCobro({
      montoEsperado: Number(r.monto_esperado) || 0,
      montoFacturado: r.monto_facturado === null ? null : Number(r.monto_facturado),
      montoAnulado: Number(r.monto_anulado) || 0, tipoDte: r.tipo_dte,
    });
    const base = {
      id: r.id, empresa: r.razon_social, rut: rutDe(r.rut_encrypted), plan: r.plan || '',
      montoEsperado: Number(r.monto_esperado) || 0, precioPlan: r.precio_plan === null ? null : Number(r.precio_plan),
      moraMonto: Number(r.mora) || 0, correo: r.email_corporativo || '', duplicado: r.en_el_mes > 1,
    };
    return {
      ...base,
      estado: r.estado,
      neto: Math.round(m.neto), iva: Math.round(m.iva), total: Math.round(m.bruto),
      mes: r.periodo, vence: fecha(r.fecha_vencimiento),
      alertas: alertasDe(base).join(' · '),
      representante: r.nombre_rep || '',
      observacion: r.nota_precio || '',
    };
  });
}

/** El .xlsx: hoja «Revisión», hoja «Alertas» e «Instrucciones». Devuelve un Buffer. */
export function armarExcel(filas, { periodo } = {}) {
  const wb = XLSX.utils.book_new();
  const encabezado = COLUMNAS.map((c) => c.titulo);
  const datos = filas.map((f) => COLUMNAS.map((c) => {
    if (c.clave === 'accion') return 'facturar';
    if (c.clave === 'netoNuevo') return '';
    if (c.clave === 'estado') return ({ POR_EMITIR: 'Por emitir', PENDIENTE_PAGO: 'Por cobrar', PAGADA: 'Pagada', ANULADA: 'Anulada' }[f.estado] || f.estado);
    return f[c.clave] ?? '';
  }));
  const ws = XLSX.utils.aoa_to_sheet([encabezado, ...datos]);
  ws['!cols'] = COLUMNAS.map((c) => ({ wch: c.ancho }));
  ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(datos.length, 1), c: COLUMNAS.length - 1 } }) };
  XLSX.utils.book_append_sheet(wb, ws, 'Revisión');

  const conAlertas = filas.filter((f) => f.alertas);
  const wsA = XLSX.utils.aoa_to_sheet([['Empresa', 'Neto', 'Alertas'], ...conAlertas.map((f) => [f.empresa, f.neto, f.alertas])]);
  wsA['!cols'] = [{ wch: 42 }, { wch: 11 }, { wch: 80 }];
  XLSX.utils.book_append_sheet(wb, wsA, 'Alertas');

  const wsI = XLSX.utils.aoa_to_sheet([
    [`Revisión del cobro de ${periodo || 'este mes'} · Simple Pyme`],
    [''],
    ['Qué puedes cambiar (solo estas columnas; lo demás se ignora):'],
    [`· Acción: ${ACCIONES_EXCEL.join(' / ')}.`],
    ['· Neto nuevo: el monto sin IVA que corresponde (con «cambiar monto», o solo escribiéndolo).'],
    ['· Correo de envío: a dónde va la factura (varios separados por coma).'],
    ['· Observación: queda como nota del cobro.'],
    [''],
    ['No borres ni cambies la columna ID: es la que liga cada fila con su cobro.'],
    ['Después súbelo en Cobro del Mes → «Subir Excel revisado». Verás cada cambio antes de aplicarlo.'],
    ['Subirlo NO emite facturas: se emiten después con el botón «Facturar».'],
  ]);
  wsI['!cols'] = [{ wch: 110 }];
  XLSX.utils.book_append_sheet(wb, wsI, 'Instrucciones');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

/** Lee el Excel que volvió: la hoja «Revisión» (o la primera). */
export function leerExcel(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const hoja = wb.Sheets['Revisión'] || wb.Sheets[wb.SheetNames[0]];
  if (!hoja) throw new Error('El archivo no tiene hojas.');
  const matriz = XLSX.utils.sheet_to_json(hoja, { header: 1, defval: '', raw: true });
  const [enc = [], ...resto] = matriz;
  const indice = Object.fromEntries(COLUMNAS.map((c) => [c.clave, enc.findIndex((t) => String(t).trim() === c.titulo)]));
  if (indice.id < 0) throw new Error('No encuentro la columna «ID (no tocar)». Usa el Excel que descargaste del Cobro del Mes.');
  return resto.map((fila) => Object.fromEntries(COLUMNAS.map((c) => [c.clave, indice[c.clave] >= 0 ? fila[indice[c.clave]] : undefined])));
}

/** Antes → después, sin tocar nada. */
export async function previsualizar(organizacionId, buffer, cliente = pool) {
  const filas = leerExcel(buffer);
  const ids = filas.map((f) => String(f.id || '').trim()).filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  const { rows } = ids.length ? await cliente.query(
    `SELECT cm.id, cm.estado, cm.monto_esperado, cm.nota_precio, e.razon_social, e.email_corporativo, e.id AS empresa_id
       FROM cobro_mensual cm JOIN empresa e ON e.id = cm.empresa_id
      WHERE cm.id = ANY($1::uuid[]) AND cm.organizacion_id IS NOT DISTINCT FROM $2::uuid`, [ids, organizacionId || null]) : { rows: [] };
  const actuales = new Map(rows.map((r) => [r.id, {
    id: r.id, empresa: r.razon_social, empresaId: r.empresa_id, estado: r.estado,
    montoEsperado: Number(r.monto_esperado) || 0, correo: r.email_corporativo || '', observacion: r.nota_precio || '',
  }]));
  return { ...compararRevision(filas, actuales), filas: filas.length, actuales };
}

/** Aplica lo que la vista previa mostró. Todo o nada. Devuelve cuántos cambios quedaron. */
export async function aplicarRevision(organizacionId, buffer) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const { cambios, rechazos, actuales } = await previsualizar(organizacionId, buffer, c);
    for (const x of cambios) {
      const actual = actuales.get(x.id);
      if (x.campo === 'monto') {
        const { rowCount } = await c.query(
          `UPDATE cobro_mensual SET monto_esperado = $2, updated_at = now() WHERE id = $1 AND estado = 'POR_EMITIR'`, [x.id, x.despues]);
        if (!rowCount) throw new Error(`El cobro de ${x.empresa} ya no está por emitir: vuelve a descargar el Excel.`);
      } else if (x.campo === 'correo') {
        await c.query(`UPDATE empresa SET email_corporativo = $2, updated_at = now() WHERE id = $1`, [actual.empresaId, x.despues]);
      } else if (x.campo === 'observacion') {
        await c.query(`UPDATE cobro_mensual SET nota_precio = NULLIF($2, ''), updated_at = now() WHERE id = $1`, [x.id, x.despues]);
      }
    }
    await c.query('COMMIT');
    return { aplicados: cambios, rechazos };
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
