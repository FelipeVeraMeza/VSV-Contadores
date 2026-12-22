// ============================================================================
// FICHA DE UN DOCUMENTO · 30-09-2026
// ----------------------------------------------------------------------------
// Se abre al pinchar un folio del Historial de documentos. La fila dice cuánto
// y a quién; esto dice qué pasó con el documento después: si se cobró o está
// vencido, si una nota de crédito lo anuló, a quién se le mandó por correo, si
// está contabilizado. Antes había que buscarlo en cinco pantallas distintas.
//
// Una nota o la factura que anula se abren acá mismo (con «volver»), para
// seguir la cadena sin perder el lugar en la tabla.
// ============================================================================
import React, { useEffect, useState, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X, Download, Loader2, Copy, ArrowLeft, AlertTriangle, FileText, Receipt,
  Mail, BookOpen, Wallet, Link2, Building2,
} from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { obtenerDetalleDocumento } from '@/services/dteConsultasService';
import BotonWhatsappFactura from './BotonWhatsappFactura';
import { comoSePago } from '@/lib/pagoDeCobro';

const NOMBRES_DTE = {
  33: 'Factura electrónica', 34: 'Factura exenta', 39: 'Boleta electrónica',
  41: 'Boleta exenta', 46: 'Factura de compra', 48: 'Comprobante de pago electrónico',
  52: 'Guía de despacho', 56: 'Nota de débito', 61: 'Nota de crédito',
  110: 'Factura de exportación',
};
const nombreDte = (t) => NOMBRES_DTE[t] || `DTE ${t}`;
// Documentos afectos a IVA con tasa general (19 %): se puede comprobar el cálculo.
const AFECTOS = [33, 56, 61];
const TASA_IVA = 0.19;

const clp = (n) => {
  const v = Math.round(Number(n) || 0);
  return `${v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString('es-CL')}`;
};

// La sincronización con el SII guarda solo la fecha (00:00 UTC); el robot, el
// instante exacto. Con hora → hora de Chile; sin hora → la fecha tal cual.
// Misma regla que la tabla (partesFecha en DocumentosDTE).
const fechaDoc = (valor, { conHora = false } = {}) => {
  if (!valor) return '—';
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return '—';
  const soloFecha = d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0;
  const timeZone = soloFecha ? 'UTC' : 'America/Santiago';
  const fecha = d.toLocaleDateString('es-CL', { timeZone });
  if (!conHora || soloFecha) return fecha;
  return `${fecha} · ${d.toLocaleTimeString('es-CL', { timeZone, hour: '2-digit', minute: '2-digit' })}`;
};
// Columnas `date` de Postgres: llegan como medianoche de Chile.
const fechaDia = (valor) => valor
  ? new Date(valor).toLocaleDateString('es-CL', { timeZone: 'America/Santiago' }) : '—';
const mesDe = (valor) => valor
  ? new Date(valor).toLocaleDateString('es-CL', { timeZone: 'America/Santiago', month: 'long', year: 'numeric' }) : '—';
// «agosto de 2026» → «Agosto de 2026». `capitalize` de CSS ponía «Agosto De 2026».
const mayuscula = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);
const dias = (n) => `${n} día${n === 1 ? '' : 's'}`;
// 762114259 / 76.211.425-9 → 76.211.425-9: cada libro lo guarda distinto.
const formatoRut = (rut) => {
  const l = String(rut || '').replace(/[^0-9kK]/g, '').toUpperCase();
  if (l.length < 2) return rut;
  return `${l.slice(0, -1).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}-${l.slice(-1)}`;
};
const diasHasta = (valor) => {
  if (!valor) return null;
  const hoy = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }));
  const dia = new Date(new Date(valor).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' }));
  return Math.round((dia - hoy) / 86400000);
};

const TONOS = {
  verde: 'bg-emerald-500', ambar: 'bg-amber-500', rojo: 'bg-red-500',
  gris: 'bg-slate-400', azul: 'bg-emerald-500',
};
const Estado = ({ tono = 'gris', children }) => (
  <span className="inline-flex items-center gap-1.5 text-xs text-slate-700">
    <span className={`h-2 w-2 rounded-full ${TONOS[tono]}`} />{children}
  </span>
);

const Seccion = ({ icono: Icono, titulo, extra, children }) => (
  <section className="px-5 py-4 border-b border-[#efe8dd] last:border-none">
    <div className="flex items-center justify-between mb-2.5">
      <h3 className="flex items-center gap-2 text-xs font-semibold text-slate-800">
        <Icono size={14} className="text-slate-400" /> {titulo}
      </h3>
      {extra}
    </div>
    {children}
  </section>
);

// Rejilla etiqueta / valor: todas las filas alineadas en la misma columna.
const Dato = ({ label, children, mono }) => (
  <>
    <dt className="text-xs text-slate-500 py-1">{label}</dt>
    <dd className={`text-xs text-slate-900 py-1 min-w-0 break-words ${mono ? 'font-mono tabular-nums' : ''}`}>{children}</dd>
  </>
);
const Datos = ({ children }) => <dl className="grid grid-cols-[140px_1fr] gap-x-3">{children}</dl>;

const Vacio = ({ children }) => <p className="text-xs text-slate-400">{children}</p>;

const Aviso = ({ children }) => (
  <div className="flex gap-2 items-start rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
    <AlertTriangle size={14} className="shrink-0 mt-0.5 text-amber-600" /><div>{children}</div>
  </div>
);

// ¿Qué es este documento hoy? Una sola frase para la cabecera.
const estadoDelDocumento = (d) => {
  const { documento: doc, notas = [], cobro } = d;
  if (doc.tipoDte === 61) return { tono: 'gris', texto: 'Nota de crédito' };
  if (doc.tipoDte === 56) return { tono: 'gris', texto: 'Nota de débito' };
  const nc = notas.filter(n => Number(n.tipo_dte) === 61);
  if (nc.some(n => Number(n.cod_ref) === 1) || cobro?.estado === 'ANULADA') return { tono: 'rojo', texto: 'Anulada por nota de crédito' };
  if (doc.libro === 'COMPRAS') return { tono: 'azul', texto: 'Recibida' };
  if (cobro?.estado === 'PAGADA') return { tono: 'verde', texto: 'Pagada' };
  if (cobro?.estado === 'PENDIENTE_PAGO') {
    const dias = diasHasta(cobro.fecha_vencimiento);
    if (dias !== null && dias < 0) return { tono: 'rojo', texto: `Vencida hace ${-dias} día${dias === -1 ? '' : 's'}` };
    return { tono: 'ambar', texto: dias === null ? 'Por cobrar' : dias === 0 ? 'Vence hoy' : `Por cobrar · vence en ${dias} día${dias === 1 ? '' : 's'}` };
  }
  if (nc.length) return { tono: 'ambar', texto: 'Con nota de crédito' };
  return { tono: 'azul', texto: 'Emitida' };
};

const DetalleDocumento = ({ documentoId, libro, sessionId, onClose, onDescargarPdf, bajando }) => {
  // Pila de documentos abiertos: una nota abre su factura y se puede volver.
  const [pila, setPila] = useState(documentoId ? [documentoId] : []);
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState(null);
  const actual = pila[pila.length - 1];

  useEffect(() => { setPila(documentoId ? [documentoId] : []); }, [documentoId]);

  useEffect(() => {
    if (!actual) return;
    let vigente = true;
    setDatos(null); setError(null);
    obtenerDetalleDocumento(actual, libro, sessionId)
      .then((d) => {
        if (!vigente) return;
        if (d?.ok) setDatos(d); else setError(d?.error || 'No se pudo cargar el documento.');
      })
      .catch(() => vigente && setError('No hay conexión con el servidor.'));
    return () => { vigente = false; };
  }, [actual, libro, sessionId]);

  // Esc cierra: es un panel de consulta, se abre y se cierra mucho.
  // Solo con el panel abierto: cerrado, cada Esc de la página lo «cerraba».
  useEffect(() => {
    if (!documentoId) return;
    const alPulsar = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', alPulsar);
    return () => window.removeEventListener('keydown', alPulsar);
  }, [documentoId, onClose]);

  const abrir = useCallback((id) => id && setPila(p => [...p, id]), []);
  const volver = () => setPila(p => p.slice(0, -1));

  const copiar = (texto, que) => {
    navigator.clipboard?.writeText(String(texto)).then(
      () => toast({ title: `${que} copiado` }),
      () => toast({ variant: 'destructive', title: 'No se pudo copiar' }),
    );
  };

  const doc = datos?.documento;
  const esVenta = libro === 'VENTAS';

  // --- Control contable de los montos ---
  let exento = 0, ivaEsperado = null, avisos = [];
  if (doc) {
    exento = Math.max(0, doc.montoTotal - doc.montoNeto - doc.montoIva);
    if (exento < 2) exento = 0; // redondeo
    if (AFECTOS.includes(doc.tipoDte) && doc.montoNeto > 0) {
      ivaEsperado = Math.round(doc.montoNeto * TASA_IVA);
      if (Math.abs(ivaEsperado - doc.montoIva) > 1) {
        avisos.push(`El IVA no cuadra con el neto: al 19 % serían ${clp(ivaEsperado)} y el documento dice ${clp(doc.montoIva)}.`);
      }
    }
    const anulaciones = (datos.notas || []).filter(n => Number(n.tipo_dte) === 61 && Number(n.cod_ref) === 1);
    if (anulaciones.length > 1) {
      avisos.push(`${anulaciones.length} notas de crédito anulan este mismo documento (folios ${anulaciones.map(n => n.folio).join(' y ')}). Al cliente se le acreditó de más: revisa en el SII cuál corresponde.`);
    }
    if (doc.montoTotal === 0 && doc.montoNeto === 0) {
      avisos.push('El documento quedó registrado sin montos. Revisa el PDF en el SII: los totales de esta pantalla no lo están contando.');
    }
  }
  // Lo que queda vigente después de las notas: las de crédito restan, las de débito suman.
  const notas = datos?.notas || [];
  const anulaTotal = notas.some(n => Number(n.tipo_dte) === 61 && Number(n.cod_ref) === 1);
  const saldo = doc ? notas.reduce((s, n) => {
    const t = Number(n.monto_total) || 0;
    return Number(n.tipo_dte) === 61 ? s - t : Number(n.tipo_dte) === 56 ? s + t : s;
  }, doc.montoTotal) : 0;

  const estado = datos ? estadoDelDocumento(datos) : null;
  const dteParaAcciones = doc ? {
    folio: doc.folio, tipo_dte: doc.tipoDte, rut_cliente: doc.rut,
    monto_total: doc.montoTotal, fecha_emision: doc.fechaEmision, razon_social: doc.razonSocial,
  } : null;

  return (
    <AnimatePresence>
      {documentoId && (
        <>
          <motion.div
            key="fondo" className="fixed inset-0 z-[60] bg-slate-900/20"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.aside
            key="panel" role="dialog" aria-modal="true" aria-label="Detalle del documento"
            className="fixed right-0 top-0 bottom-0 z-[61] w-full sm:w-[480px] bg-white border-l border-[#efe8dd] shadow-2xl flex flex-col"
            initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }}
            transition={{ type: 'tween', duration: 0.2 }}
          >
            {/* CABECERA */}
            <header className="px-5 pt-4 pb-3 border-b border-[#efe8dd]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 min-w-0">
                  {pila.length > 1 && (
                    <button onClick={volver} title="Volver al documento anterior"
                      className="p-1 -ml-1 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900">
                      <ArrowLeft size={16} />
                    </button>
                  )}
                  <span className="text-xs text-slate-500 truncate">
                    {doc ? `${nombreDte(doc.tipoDte)} · ${esVenta ? 'venta' : 'compra'}` : 'Documento'}
                  </span>
                </div>
                <button onClick={onClose} title="Cerrar (Esc)"
                  className="p-1 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900">
                  <X size={16} />
                </button>
              </div>

              {doc && (
                <>
                  <div className="mt-1 flex items-baseline gap-3 flex-wrap">
                    <h2 className="text-xl font-semibold text-slate-900 tabular-nums">Folio {doc.folio}</h2>
                    {estado && <Estado tono={estado.tono}>{estado.texto}</Estado>}
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-xs text-slate-600 min-w-0">
                    <Building2 size={13} className="text-slate-400 shrink-0" />
                    <span className="truncate">{doc.razonSocial || (esVenta ? 'Cliente sin nombre' : 'Proveedor sin nombre')}</span>
                    {doc.rut && (
                      <button onClick={() => copiar(formatoRut(doc.rut), 'RUT')} title="Copiar RUT"
                        className="font-mono text-slate-400 hover:text-slate-700 inline-flex items-center gap-1 shrink-0">
                        {formatoRut(doc.rut)} <Copy size={11} />
                      </button>
                    )}
                  </div>

                  <div className="mt-3 flex items-center gap-2">
                    <button
                      onClick={() => onDescargarPdf?.(dteParaAcciones)}
                      disabled={bajando === String(doc.folio)}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-emerald-600 text-white text-xs hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-wait"
                      title="El PDF se trae del SII en el momento: tarda hasta un minuto y medio"
                    >
                      {bajando === String(doc.folio) ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                      Descargar PDF
                    </button>
                    {esVenta && doc.rut && <BotonWhatsappFactura dte={dteParaAcciones} sessionId={sessionId} />}
                    <button onClick={() => copiar(doc.folio, 'Folio')}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[#efe8dd] text-xs text-slate-600 hover:bg-slate-50">
                      <Copy size={13} /> Copiar folio
                    </button>
                  </div>
                </>
              )}
            </header>

            {/* CUERPO */}
            <div className="flex-1 overflow-y-auto">
              {error && <div className="p-5"><Aviso>{error}</Aviso></div>}
              {!datos && !error && (
                <div className="p-10 flex justify-center"><Loader2 className="animate-spin text-slate-400" size={22} /></div>
              )}

              {doc && (
                <>
                  {avisos.length > 0 && (
                    <div className="px-5 pt-4 space-y-2">{avisos.map((a) => <Aviso key={a}>{a}</Aviso>)}</div>
                  )}

                  <Seccion icono={Receipt} titulo="Montos">
                    <Datos>
                      <Dato label="Neto" mono>{clp(doc.montoNeto)}</Dato>
                      {/* El libro solo guarda neto, IVA y total: lo que sobra puede ser
                          exento o un impuesto adicional (bebidas, alcoholes,
                          combustibles). En 58 de 301 compras era impuesto, no exento. */}
                      {exento > 0 && (
                        <Dato label={AFECTOS.includes(doc.tipoDte) ? 'Exento u otros impuestos' : 'Exento'} mono>
                          {clp(exento)}
                        </Dato>
                      )}
                      <Dato label="IVA (19 %)" mono>
                        {clp(doc.montoIva)}
                        {ivaEsperado !== null && Math.abs(ivaEsperado - doc.montoIva) <= 1 && (
                          <span className="ml-2 font-sans text-[0.6875rem] text-emerald-700">cuadra con el neto</span>
                        )}
                      </Dato>
                      <Dato label="Total" mono><span className="font-semibold">{clp(doc.montoTotal)}</span></Dato>
                      {notas.length > 0 && (
                        <Dato label="Vigente tras notas" mono>
                          <span className="font-semibold">{anulaTotal ? clp(0) : clp(saldo)}</span>
                          {anulaTotal && <span className="ml-2 font-sans text-[0.6875rem] text-slate-500">anulada completa</span>}
                        </Dato>
                      )}
                    </Datos>
                    {doc.tipoDte === 61 && (
                      <p className="mt-2 text-[0.6875rem] text-slate-500">Una nota de crédito resta a las {esVenta ? 'ventas' : 'compras'} del período.</p>
                    )}
                  </Seccion>

                  <Seccion icono={FileText} titulo="Documento">
                    <Datos>
                      <Dato label="Tipo">{nombreDte(doc.tipoDte)} <span className="text-slate-400">({doc.tipoDte})</span></Dato>
                      <Dato label="Emisión">{fechaDoc(doc.fechaEmision, { conHora: true })}</Dato>
                      <Dato label="Libro">
                        {doc.origen === 'firma'
                          ? (esVenta ? 'Ventas de la firma' : 'Compras de la firma')
                          : `${esVenta ? 'Ventas' : 'Compras'} de ${datos.empresa?.razon_social || 'la empresa'}`}
                      </Dato>
                      {doc.periodoTributario && <Dato label="Período tributario">{mesDe(doc.periodoTributario)}</Dato>}
                      <Dato label="Registrado">
                        {fechaDoc(doc.creadoEn, { conHora: true })}
                        {doc.origenRegistro && <span className="text-slate-400"> · {doc.origenRegistro === 'robot' ? 'lo emitió el robot' : doc.origenRegistro === 'backfill' ? 'carga histórica' : doc.origenRegistro}</span>}
                      </Dato>
                      {datos.empresa && doc.origen === 'firma' && esVenta && (
                        <>
                          <Dato label="Plan del cliente">{datos.empresa.planes || datos.empresa.plan || <span className="text-amber-700">sin plan asignado · asígnalo en su ficha del CRM</span>}</Dato>
                          <Dato label="Responsable">{datos.empresa.responsable || <span className="text-slate-400">sin asignar</span>}</Dato>
                        </>
                      )}
                    </Datos>
                  </Seccion>

                  {/* Referencia: esta nota corrige o anula otro documento */}
                  {datos.referencia && (
                    <Seccion icono={Link2} titulo="Referencia">
                      <button
                        onClick={() => abrir(datos.referencia.documento?.id)}
                        disabled={!datos.referencia.documento}
                        className="w-full text-left rounded-lg border border-[#efe8dd] px-3 py-2 hover:bg-slate-50 disabled:hover:bg-white disabled:cursor-default"
                      >
                        <div className="text-xs text-slate-900">
                          {datos.referencia.motivo || 'Referencia'}: {nombreDte(datos.referencia.tipoDte)} folio {datos.referencia.folio}
                        </div>
                        <div className="text-[0.6875rem] text-slate-500 mt-0.5">
                          {datos.referencia.documento
                            ? `${fechaDoc(datos.referencia.documento.fecha_emision)} · ${clp(datos.referencia.documento.monto_total)} · abrir`
                            : 'El documento referenciado no está en el historial.'}
                        </div>
                      </button>
                    </Seccion>
                  )}

                  {/* Notas que apuntan a este documento */}
                  {doc.origen === 'firma' && ![56, 61].includes(doc.tipoDte) && (
                    <Seccion icono={Link2} titulo="Notas de crédito y débito">
                      {notas.length === 0 ? <Vacio>Ninguna nota lo modifica.</Vacio> : (
                        <ul className="divide-y divide-[#efe8dd] border border-[#efe8dd] rounded-lg">
                          {notas.map((n) => (
                            <li key={n.id}>
                              <button onClick={() => abrir(n.id)}
                                className="w-full grid grid-cols-[1fr_auto] gap-2 px-3 py-2 text-left hover:bg-slate-50">
                                <span className="text-xs text-slate-900">
                                  {nombreDte(n.tipo_dte)} folio {n.folio}
                                  <span className="block text-[0.6875rem] text-slate-500">
                                    {fechaDoc(n.fecha_emision)} · {({ 1: 'anula el documento', 2: 'corrige texto', 3: 'corrige montos' })[n.cod_ref] || 'referencia'}
                                  </span>
                                </span>
                                <span className="text-xs font-mono tabular-nums text-slate-900 self-center">
                                  {Number(n.tipo_dte) === 61 ? '-' : '+'}{clp(n.monto_total).replace('-', '')}
                                  {Number(n.monto_total) === 0 && <span className="block text-[0.625rem] font-sans text-amber-700">sin monto registrado</span>}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </Seccion>
                  )}

                  {/* Cobro: solo lo que factura la firma */}
                  {esVenta && doc.origen === 'firma' && ![56, 61].includes(doc.tipoDte) && (
                    <Seccion icono={Wallet} titulo="Cobro">
                      {!datos.cobro ? (
                        <Vacio>No está ligado a un cobro mensual. Si es una factura del servicio, no va a aparecer en la cobranza.</Vacio>
                      ) : (
                        <>
                          <Datos>
                            <Dato label="Mes de servicio">{mayuscula(mesDe(datos.cobro.periodo))}</Dato>
                            <Dato label="Estado">
                              <Estado tono={{ PAGADA: 'verde', PENDIENTE_PAGO: 'ambar', ANULADA: 'rojo' }[datos.cobro.estado] || 'gris'}>
                                {{ PAGADA: 'Pagada', PENDIENTE_PAGO: 'Pendiente de pago', ANULADA: 'Anulada', POR_EMITIR: 'Por emitir' }[datos.cobro.estado] || datos.cobro.estado}
                              </Estado>
                            </Dato>
                            {datos.cobro.estado !== 'PAGADA' && (
                              <Dato label="Vencimiento">
                                {fechaDia(datos.cobro.fecha_vencimiento)}
                                {datos.cobro.estado === 'PENDIENTE_PAGO' && (() => {
                                  const dd = diasHasta(datos.cobro.fecha_vencimiento);
                                  if (dd === null) return null;
                                  return <span className={`ml-2 ${dd < 0 ? 'text-red-600' : 'text-slate-400'}`}>
                                    {dd < 0 ? `vencida hace ${dias(-dd)}` : dd === 0 ? 'vence hoy' : `en ${dias(dd)}`}
                                  </span>;
                                })()}
                              </Dato>
                            )}
                            {datos.cobro.fecha_pago && (
                              <Dato label="Pagada el">
                                {fechaDia(datos.cobro.fecha_pago)}
                                {datos.cobro.pagado_por_nombre && <span className="text-slate-500"> · por {datos.cobro.pagado_por_nombre}</span>}
                              </Dato>
                            )}
                            {datos.cobro.estado === 'PAGADA' && (
                              <Dato label="Cómo se pagó">
                                {comoSePago({
                                  medioPago: datos.cobro.medio_pago, flowOrden: datos.cobro.flow_orden,
                                  pagoRegistradoPor: datos.cobro.pago_registrado_nombre,
                                }) || <span className="text-amber-700">sin registrar</span>}
                                {datos.cobro.pago_nota && <span className="block text-xs text-slate-500">{datos.cobro.pago_nota}</span>}
                              </Dato>
                            )}
                            <Dato label="Honorario del mes" mono>{clp(datos.cobro.monto_facturado ?? datos.cobro.monto_esperado)} <span className="font-sans text-slate-400">+ IVA</span></Dato>
                            {Number(datos.cobro.monto_anulado) > 0 && <Dato label="Anulado" mono>{clp(datos.cobro.monto_anulado)}</Dato>}
                            {datos.cobro.forma_pago && <Dato label="Forma de pago">{datos.cobro.forma_pago}</Dato>}
                            {datos.cobro.orden_compra && <Dato label="Orden de compra" mono>{datos.cobro.orden_compra}</Dato>}
                          </Datos>
                          {datos.cobro.nota_precio && (
                            <blockquote className="mt-2.5 border-l-2 border-[#efe8dd] pl-3 text-xs text-slate-600 leading-relaxed">
                              {datos.cobro.nota_precio}
                            </blockquote>
                          )}
                        </>
                      )}
                    </Seccion>
                  )}

                  {esVenta && (
                    <Seccion icono={Mail} titulo="Envíos por correo">
                      {datos.correos.length === 0 ? <Vacio>No hay envíos registrados de este folio.</Vacio> : (
                        <ul className="space-y-1.5">
                          {datos.correos.map((c, i) => (
                            <li key={i} className="grid grid-cols-[auto_1fr_auto] gap-2 items-baseline text-xs">
                              <Estado tono={c.estado === 'enviado' ? 'verde' : 'rojo'}>{c.estado === 'enviado' ? 'Enviado' : 'Falló'}</Estado>
                              <span className="text-slate-700 truncate" title={c.correo}>
                                {c.correo || 'sin correo'}
                                {c.motivo && <span className="block text-[0.6875rem] text-red-600 whitespace-normal">{c.motivo}</span>}
                              </span>
                              <span className="text-slate-400 tabular-nums">{fechaDoc(c.fecha, { conHora: true })}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </Seccion>
                  )}

                  <Seccion icono={BookOpen} titulo="Contabilidad">
                    {datos.comprobantes.length === 0 ? <Vacio>Sin comprobante contable.</Vacio> : (
                      <Datos>
                        {datos.comprobantes.map((c) => (
                          <Dato key={c.numero_comprobante} label={`Comprobante N° ${c.numero_comprobante}`}>
                            <Estado tono={/contabiliz/i.test(c.estado || '') ? 'verde' : 'ambar'}>{c.estado || '—'}</Estado>
                            <span className="text-slate-500"> · {fechaDia(c.fecha)}{c.contabilizado_por ? ` · ${c.contabilizado_por}` : ''}</span>
                          </Dato>
                        ))}
                      </Datos>
                    )}
                  </Seccion>

                  {datos.caja.length > 0 && (
                    <Seccion icono={Wallet} titulo="Caja">
                      <Datos>
                        {datos.caja.map((m, i) => (
                          <Dato key={i} label={`${m.tipo === 'pago' ? 'Pago' : 'Recaudación'} ${fechaDia(m.fecha)}`} mono>
                            {clp(m.monto)}<span className="font-sans text-slate-500">{m.medio_pago ? ` · ${m.medio_pago}` : ''}</span>
                          </Dato>
                        ))}
                      </Datos>
                    </Seccion>
                  )}
                </>
              )}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
};

export default DetalleDocumento;
