// ============================================================================
// «PARA HOY» EN EL DASHBOARD · 21-12-2026
// ----------------------------------------------------------------------------
// Lo que pide que alguien haga algo, en orden de urgencia y con el enlace a
// donde se resuelve. Cada consulta va por su cuenta: si una falla, las demás se
// ven igual. Lo que está en cero no aparece. Solo para la oficina.
// ============================================================================
import { pool } from '../database/db.js';
import { hoyChile } from '../lib/hoyChile.js';
import { hayPlan } from './cobranza/plan.js';
import { cobrosSinCrear } from './cobrosPorPlan.js';
import { anioTributarioActual } from '../lib/rentaFormulario.js';
import { diasHasta, nombrePeriodo, periodoQueToca, sumarMesesPeriodo } from '../lib/declaraciones.js';
import { fechasDeRenta, proximaDelMes } from '../lib/fechasOficina.js';
import { feriados } from '../utils/declaracionesComun.js';
import { decrypt } from '../utils/crypto.js';

const pesos = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const s = (n) => (n === 1 ? '' : 's');

/** Puro: arma la lista desde los números ya leídos. Se prueba sin base. */
export function armarPendientes(n = {}) {
  const p = [];
  const poner = (cuando, x) => { if (cuando) p.push(x); };
  poner(n.waCaido > 0, { clave: 'whatsapp', modulo: 'crm', urgente: true, texto: 'Tu WhatsApp está desconectado', detalle: 'No sale ni entra ningún mensaje.', ruta: '/comunicaciones?sub=whatsapp' });
  poner(n.bancoError, { clave: 'banco', modulo: 'facturacion', urgente: true, texto: 'El banco no se está actualizando', detalle: n.bancoError, ruta: '/bancos' });
  poner(n.pagosPorAprobar > 0, { clave: 'pagos', modulo: 'facturacion', urgente: true, texto: `${n.pagosPorAprobar} pago${s(n.pagosPorAprobar)} por aprobar`, detalle: `${pesos(n.montoPorAprobar)} ya entraron por Flow y su factura sigue impaga.`, ruta: '/bancos' });
  poner(n.comprobantes > 0, { clave: 'comprobantes', modulo: 'facturacion', urgente: true, texto: `${n.comprobantes} cliente${s(n.comprobantes)} dice${n.comprobantes === 1 ? '' : 'n'} que ya pagó`.replace('dicen que ya pagó', 'dicen que ya pagaron'), detalle: 'Mandaron un comprobante: falta revisarlo.', ruta: '/facturacion?sub=cobranza&vista=hoy' });
  poner(n.vencidas > 0, { clave: 'vencidas', modulo: 'facturacion', urgente: true, texto: `${n.vencidas} factura${s(n.vencidas)} vencida${s(n.vencidas)}`, detalle: `${pesos(n.montoVencido)} con IVA.`, ruta: '/facturacion?sub=cobranza&filtro=VENCIDOS' });
  poner(n.porEmitirAtrasadas > 0, { clave: 'atrasadas', modulo: 'facturacion', urgente: true, texto: `${n.porEmitirAtrasadas} factura${s(n.porEmitirAtrasadas)} de meses anteriores sin emitir`, detalle: 'Se trabajó y no se ha cobrado.', ruta: `/facturacion?sub=cobranza&periodo=${n.mesAtrasado}&filtro=POR_EMITIR` });
  poner(n.misTareas > 0, { clave: 'tareas', modulo: 'crm', urgente: true, texto: `${n.misTareas} tarea${s(n.misTareas)} tuya${s(n.misTareas)} vencida${s(n.misTareas)}`, detalle: 'Ciérralas o cámbiales la fecha.', ruta: '/tareas?sub=mias' });
  poner(n.porAprobar > 0, { clave: 'aprobar', modulo: 'facturacion', texto: `${n.porAprobar} caso${s(n.porAprobar)} de cobranza por aprobar`, detalle: 'Suspensiones o deudas incobrables.', ruta: '/facturacion?sub=cobranza&vista=hoy' });
  poner(n.correosFallidos > 0, { clave: 'correos', modulo: 'facturacion', texto: `${n.correosFallidos} factura${s(n.correosFallidos)} no le llegó al cliente`.replace('facturas no le llegó', 'facturas no le llegaron'), detalle: 'Falló el correo o no tiene dirección.', ruta: '/facturacion?sub=cobranza&filtro=CORREO' });
  // Pagos de Flow que no dicen de qué factura son: otro trabajo, sin apuro.
  poner(n.pagosSinFactura > 0, { clave: 'identificar', modulo: 'facturacion', texto: `${n.pagosSinFactura} pago${s(n.pagosSinFactura)} de Flow sin identificar`, detalle: `${pesos(n.montoSinFactura)}: falta ver de qué factura son.`, ruta: '/bancos' });
  // El mes en curso se factura desde el 26: antes no es un pendiente.
  poner(n.porEmitir > 0 && n.dia >= 26, { clave: 'emitir', modulo: 'facturacion', texto: `${n.porEmitir} factura${s(n.porEmitir)} del mes por emitir`, detalle: 'Ya es fecha de facturar.', ruta: '/facturacion?sub=cobranza&filtro=POR_EMITIR' });
  poner(n.oficinasVencidas > 0, { clave: 'oficinas', modulo: 'crm', texto: `${n.oficinasVencidas} oficina${s(n.oficinasVencidas)} virtual${n.oficinasVencidas === 1 ? '' : 'es'} vencida${s(n.oficinasVencidas)}`, detalle: 'Hay que renovarlas o darlas de baja.', ruta: '/oficina-virtual-admin?sub=contratos' });
  // F29 (22-12-2026): desde una semana antes del vencimiento, y después mientras
  // falten. Los mismos filtros de «IVA y F29», para que el número calce.
  const df = n.f29Dias;
  poner(n.f29Preparar > 0 && df != null && df <= 7, { clave: 'f29', modulo: 'contabilidad', urgente: df <= 3, texto: `${n.f29Preparar} F29 por preparar`,
    detalle: df < 0 ? `El plazo venció ${df === -1 ? 'ayer' : `hace ${-df} días`}.` : df === 0 ? 'El plazo vence hoy.' : `El plazo vence ${df === 1 ? 'mañana' : `en ${df} días`}.`, ruta: '/declaraciones?sub=iva&filtro=preparar' });
  poner(n.f29Vencidos > 0, { clave: 'f29_vencidos', modulo: 'contabilidad', urgente: true, texto: `${n.f29Vencidos} F29 vencido${s(n.f29Vencidos)}`, detalle: 'Pasó la fecha y no consta el pago.', ruta: '/declaraciones?sub=iva&filtro=vencido' });
  poner(n.sinClaveSii > 0, { clave: 'clave_sii', modulo: 'contabilidad', texto: `${n.sinClaveSii} cliente${s(n.sinClaveSii)} sin clave del SII`, detalle: 'No se les puede extraer el F29.', ruta: '/declaraciones?sub=iva' });
  // Operación Renta (21-12-2026): lo que mandó el cliente y espera al equipo.
  poner(n.rentaPorRevisar > 0, { clave: 'renta', modulo: 'operacion_renta', texto: `${n.rentaPorRevisar} formulario${s(n.rentaPorRevisar)} de renta por revisar`, detalle: 'El cliente ya lo envió.', ruta: '/operacion-renta?sub=clientes&estado=recibido' });
  poner(n.rentaSinCuenta > 0, { clave: 'renta_cuenta', modulo: 'operacion_renta', texto: `${n.rentaSinCuenta} renta${s(n.rentaSinCuenta)} sin cuenta bancaria`, detalle: 'Falta pedirla para la devolución de impuestos.', ruta: '/operacion-renta?sub=clientes&estado=falta_cuenta' });
  return p.sort((a, b) => Number(b.urgente === true) - Number(a.urgente === true)); // lo urgente arriba; entre iguales, el orden de acá
}

/** Solo lo de los módulos que la persona tiene. Sin configurar = ve todo (igual que requireModulo). */
export const soloSusModulos = (pendientes, modulos) => (modulos
  ? pendientes.filter((p) => !p.modulo || modulos[`puede_ver_${p.modulo}`] !== false) : pendientes);

const leer = async (sql, params) => { try { return (await pool.query(sql, params)).rows[0] || {}; } catch (e) { console.warn('⚠️  Dashboard · para hoy:', e.message); return {}; } };

/** El F29 del mes que toca: lo que falta, cuándo vence y a quién no se le puede extraer. */
async function leerF29(org) {
  try {
    const { rows } = await pool.query(
      `SELECT d.estado, to_char(d.vencimiento, 'YYYY-MM-DD') AS vence, ec.web_password_encrypted AS clave
         FROM f29_declaracion d LEFT JOIN empresa_credenciales ec ON ec.empresa_id = d.empresa_id
        WHERE d.organizacion_id IS NOT DISTINCT FROM $1::uuid AND d.periodo = $2::date AND d.vigente AND d.estado NOT IN ('declarado', 'no_declarar')`, [org, `${periodoQueToca()}-01`]);
    const son = (...e) => rows.filter((r) => e.includes(r.estado));
    // Una clave guardada vacía o que no se puede leer es lo mismo que no tenerla
    // (igual que el aviso de «IVA y F29»).
    return {
      preparar: son('pendiente', 'datos_listos').length, vencidos: son('vencido').length,
      vence: rows.map((r) => r.vence).filter(Boolean).sort()[0] || null, sinClave: rows.filter((r) => !String(decrypt(r.clave) || '').trim()).length,
    };
  } catch (e) { console.warn('⚠️  Dashboard · F29:', e.message); return {}; }
}

// Los cobros del mes que todavía no se crean: sin ellos el mes parecía al día (22-12-2026).
const faltanDelMes = (org, hoy) => cobrosSinCrear(pool, { organizacionId: org, mes: `date_trunc('month', '${hoy}'::date)::date` })
  .then((r) => r.n).catch((e) => { console.error('⚠️  Dashboard, cobros sin crear:', e.message); return 0; });

/**
 * LAS PRÓXIMAS FECHAS · 22-12-2026: ya corridas al día hábil, con la cuenta real de cada una.
 * [{ clave, titulo, fecha, corrida, detalle }] en orden.
 */
export async function fechasQueVienen(org, hoy = hoyChile()) {
  const fer = await feriados();
  const at = anioTributarioActual(hoy);
  const f29 = proximaDelMes(20, hoy, fer);
  const periodo = sumarMesesPeriodo(f29.fecha.slice(0, 7), -1);
  const PROPIOS = 'organizacion_id IS NOT DISTINCT FROM $1::uuid AND es_prueba IS NOT TRUE';
  const uno = async (sql, params) => (await pool.query(sql, params)).rows[0];
  const sinCrear = await faltanDelMes(org, hoy);
  const [lote, facturas, declaran, previred, renta] = await Promise.all([
    uno(`SELECT count(*)::int AS n FROM cobro_mensual WHERE ${PROPIOS} AND estado = 'POR_EMITIR' AND periodo = date_trunc('month', $2::date)`, [org, hoy]),
    // La fecha de verdad: la del próximo grupo de facturas que vence.
    uno(`SELECT to_char(min(fecha_vencimiento), 'YYYY-MM-DD') AS fecha, count(*)::int AS n FROM cobro_mensual WHERE ${PROPIOS} AND estado = 'PENDIENTE_PAGO' AND fecha_vencimiento >= $2::date`, [org, hoy]),
    uno(`SELECT count(*)::int AS total, count(*) FILTER (WHERE estado NOT IN ('declarado', 'no_declarar'))::int AS n FROM f29_declaracion WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND periodo = $2::date AND vigente`, [org, `${periodo}-01`]),
    uno(`SELECT count(DISTINCT t.empresa_id)::int AS n FROM rem_trabajador t JOIN empresa e ON e.id = t.empresa_id WHERE e.organizacion_id IS NOT DISTINCT FROM $1::uuid AND t.estado_contrato = 'activo'`, [org]),
    uno(`SELECT count(*) FILTER (WHERE c.estado IN ('por_contratar', 'link_enviado'))::int AS sin_contratar,
                count(*) FILTER (WHERE c.estado IN ('pagada', 'contratada') AND NOT EXISTS (SELECT 1 FROM renta_formulario f WHERE f.empresa_id = c.empresa_id AND f.anio_tributario = c.anio_tributario))::int AS sin_formulario
           FROM renta_contrato c JOIN empresa e ON e.id = c.empresa_id WHERE c.organizacion_id IS NOT DISTINCT FROM $1::uuid AND c.anio_tributario = $2 AND e.es_prueba IS NOT TRUE`, [org, at]).catch(() => null),
  ]);
  const deRenta = {
    renta_precio: { titulo: 'Sube el precio de la renta', detalle: renta ? `${renta.sin_contratar} cliente${s(renta.sin_contratar)} todavía no la contrata${renta.sin_contratar === 1 ? '' : 'n'}` : 'Los links nuevos salen con el precio siguiente' },
    renta: { titulo: `Declaración de renta ${at}`, detalle: renta ? `${renta.sin_formulario} contratada${s(renta.sin_formulario)} sin formulario` : 'Formulario 22' },
  };
  return [
    { clave: 'lote', titulo: 'Emitir el lote del mes', ...proximaDelMes(28, hoy, fer), detalle: `${lote.n + sinCrear} cobro${s(lote.n + sinCrear)} por emitir` },
    ...(facturas.fecha ? [{ clave: 'vencen', titulo: 'Vencen facturas', fecha: facturas.fecha, corrida: null, detalle: `${facturas.n} por cobrar en plazo` }] : []),
    { clave: 'previred', titulo: 'Cotizaciones Previred', ...proximaDelMes(13, hoy, fer), detalle: `${previred.n} empresa${s(previred.n)} con trabajadores` },
    { clave: 'f29', titulo: 'Declaración F29', ...f29, detalle: declaran.total ? `${declaran.n} por declarar de ${nombrePeriodo(periodo)}` : `Período de ${nombrePeriodo(periodo)}` },
    ...fechasDeRenta(hoy, at, fer).map((x) => ({ ...x, ...deRenta[x.clave] })),
  ].sort((a, b) => a.fecha.localeCompare(b.fecha));
}

/** Los números de hoy. `cobranza` y `oficinas` ya los leyó el panel. */
export async function pendientesDeHoy({ org, usuarioId, cobranza = null, oficinas = null }) {
  const hoy = hoyChile();
  const PROPIOS = 'organizacion_id IS NOT DISTINCT FROM $1::uuid AND es_prueba IS NOT TRUE';
  const sinCrear = Number(hoy.slice(8, 10)) >= 26 ? await faltanDelMes(org, hoy) : 0;
  const [flow, emitir, venc, correos, tareas, wa, casos, banco, renta, f29] = await Promise.all([
    leer(`SELECT count(*) FILTER (WHERE cobro_id IS NOT NULL)::int AS n, COALESCE(sum(monto) FILTER (WHERE cobro_id IS NOT NULL), 0)::float8 AS m,
                 count(*) FILTER (WHERE cobro_id IS NULL)::int AS sin, COALESCE(sum(monto) FILTER (WHERE cobro_id IS NULL), 0)::float8 AS msin FROM pago_flow WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND estado = 'pagado' AND revision = 'por_revisar'`, [org]),
    leer(`SELECT count(*) FILTER (WHERE periodo = date_trunc('month', $2::date))::int AS mes, count(*) FILTER (WHERE periodo < date_trunc('month', $2::date))::int AS antes,
                 to_char(min(periodo) FILTER (WHERE periodo < date_trunc('month', $2::date)), 'YYYY-MM') AS cual
            FROM cobro_mensual WHERE ${PROPIOS} AND estado = 'POR_EMITIR' AND monto_esperado > 0 AND periodo > $2::date - interval '6 months'`, [org, hoy]),
    leer(`SELECT count(*)::int AS n FROM cobro_mensual WHERE ${PROPIOS} AND estado = 'PENDIENTE_PAGO' AND fecha_vencimiento < $2::date`, [org, hoy]),
    leer(`SELECT count(*)::int AS n FROM correos_facturas f WHERE f.organizacion_id IS NOT DISTINCT FROM $1::uuid AND f.estado = 'fallido' AND f.fecha > now() - interval '90 days'
             AND NOT EXISTS (SELECT 1 FROM cobro_mensual c WHERE TRIM(c.folio) = f.folio AND c.estado = 'ANULADA')`, [org]),
    usuarioId ? leer(`SELECT count(*)::int AS n FROM tarea WHERE responsable_id = $1 AND estado NOT IN ('completada', 'cancelada') AND archivada_at IS NULL AND es_prueba IS NOT TRUE AND vence_at < now()`, [usuarioId]) : {},
    usuarioId ? leer(`SELECT count(*)::int AS n FROM whatsapp_sesion WHERE creado_por = $1 AND activo AND estado = 'desconectado' AND ultimo_conectado_at > now() - interval '30 days'`, [usuarioId]) : {},
    await hayPlan().catch(() => false)
      ? leer(`SELECT count(*) FILTER (WHERE estado = 'pedido' AND pedido_por IS DISTINCT FROM $2::uuid)::int AS aprobar, count(*) FILTER (WHERE tipo = 'comprobante')::int AS comprobantes
                 FROM cobranza_caso WHERE organizacion_id IS NOT DISTINCT FROM $1::uuid AND estado IN ('pedido', 'aprobado')`, [org, usuarioId]) : {},
    leer(`SELECT c.ultimo_resultado AS resultado, c.ultima_sincronizacion AS actualizado,
                 (SELECT m.saldo::float8 FROM movimientos_bancarios m WHERE m.cuenta_id = c.id ORDER BY m.fecha DESC, m.created_at DESC LIMIT 1) AS saldo
            FROM cuenta_bancaria c JOIN empresa e ON e.id = c.empresa_id WHERE c.organizacion_id IS NOT DISTINCT FROM $1::uuid AND e.es_principal AND c.activo ORDER BY c.ultima_sincronizacion DESC NULLS LAST LIMIT 1`, [org]),
    // El último envío de cada empresa, del año que se está declarando.
    leer(`SELECT count(*) FILTER (WHERE x.revisado_at IS NULL)::int AS revisar, count(*) FILTER (WHERE x.datos->'datosBancarios' IS NULL)::int AS sin_cuenta
            FROM (SELECT DISTINCT ON (f.empresa_id) f.revisado_at, f.datos FROM renta_formulario f JOIN empresa e ON e.id = f.empresa_id
                   WHERE f.organizacion_id IS NOT DISTINCT FROM $1::uuid AND f.anio_tributario = $2 AND e.es_prueba IS NOT TRUE AND e.es_principal IS NOT TRUE
                   ORDER BY f.empresa_id, f.version DESC) x`, [org, anioTributarioActual()]),
    leerF29(org),
  ]);
  const error = /^Error/.test(String(banco.resultado || '')) ? String(banco.resultado).replace(/^Error:\s*/, '') : null;
  return {
    banco: banco.actualizado ? { saldo: banco.saldo ?? null, actualizado: banco.actualizado, error } : null,
    pendientes: armarPendientes({
      dia: Number(hoy.slice(8, 10)), waCaido: wa.n, bancoError: error, pagosPorAprobar: flow.n, montoPorAprobar: flow.m, pagosSinFactura: flow.sin, montoSinFactura: flow.msin, comprobantes: casos.comprobantes, porAprobar: casos.aprobar,
      vencidas: venc.n, montoVencido: cobranza?.vencido, porEmitir: (Number(emitir.mes) || 0) + sinCrear, porEmitirAtrasadas: emitir.antes, mesAtrasado: emitir.cual, misTareas: tareas.n, correosFallidos: correos.n, oficinasVencidas: oficinas?.vencidas, rentaPorRevisar: renta.revisar, rentaSinCuenta: renta.sin_cuenta,
      f29Preparar: f29.preparar, f29Vencidos: f29.vencidos, f29Dias: diasHasta(f29.vence), sinClaveSii: f29.sinClave,
    }),
  };
}
