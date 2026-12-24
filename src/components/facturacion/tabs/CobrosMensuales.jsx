import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Loader2, Search, AlertTriangle, RefreshCw, Zap, X, ChevronLeft, ChevronRight, FileText,
  MessageCircle, Mail, Download, ArrowUpDown, Layers, User as UserRound, MoreHorizontal, SlidersHorizontal,
  Wrench, Send, Ban, Link2, Receipt, Undo2, Wallet } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { toast } from '@/components/ui/use-toast';
// Distinguir al moroso del pago que nadie registró. La regla vive aparte para
// poder probarla y para que diga lo mismo en todas las pantallas.
import { esMoraSospechosa, motivoMoraSospechosa } from '@/lib/moraSospechosa';
import {
  getCobrosApi, getResumenCobrosApi, generarCobrosApi,
  cambiarEstadoCobroApi, editarMontoCobroApi,
  editarDatosFacturacionApi, guardarFormaPagoDefaultApi,
  // Pagos parciales (17-09-2026): el cliente que abona una parte.
  getAbonosApi, registrarAbonoApi, eliminarAbonoApi,
  previsualizarFacturacionApi, facturarMasivoApi, progresoFacturacionApi, vincularFoliosApi,
  getPlanesTramosApi, cambiarPlanCobroApi,
  // Gestión de cobranza (27-10-2026).
  getResumenGestionApi, getSugerenciasPagoApi, registrarGestionApi,
} from '@/services/cobrosService';
import { pagarCobroApi, marcasTarjetasApi } from '@/services/conciliacionService';
import {
  diasDeAtraso, TRAMOS, tramoDe, resumenTramos, agruparPorEmpresa, motivoSuspension,
  estadoPromesa,
} from '@/lib/cobranza';
import FichaCobranza from '@/components/facturacion/cobranza/FichaCobranza';
import RecordatoriosProgramados from '@/components/facturacion/cobranza/RecordatoriosProgramados';
import { exportarCobrosExcel } from '@/components/facturacion/cobranza/utilsCobranza';
// COBRANZA · 21-12-2026: Cobro del Mes y Envío de facturas son UNA pantalla.
import { useCorreosCobranza } from '@/components/facturacion/cobranza/useCorreosCobranza';
import ConfirmarEnvio from '@/components/facturacion/cobranza/ConfirmarEnvio';
import FacturacionMensual from '@/components/facturacion/cobranza/FacturacionMensual';
import FacturasFueraDeCiclo from '@/components/facturacion/cobranza/FacturasFueraDeCiclo';
import PlanillaCobranza from '@/components/facturacion/cobranza/PlanillaCobranza';
import WhatsappCobranza from '@/components/facturacion/cobranza/WhatsappCobranza';
import { envioDe, correoConProblema, puedeEnviarFactura, enPlazo, correoValido, filaSinCobro, ENVIO } from '@/lib/envioFactura';
import CobranzaHoy from '@/components/facturacion/cobranza/CobranzaHoy';
import CobranzaControl from '@/components/facturacion/cobranza/CobranzaControl';
import { getWhatsappCobranza } from '@/services/cobranzaPlanService';
import { getCorreosLog } from '@/services/apiDTE.js';
import { Estado } from '@/components/sistema/Estado';
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
// El campo de plata se dibuja con puntos y guarda solo dígitos: "59.500" leído
// como número daría 59,5 —el punto es separador de MILES, no decimal—.
import { soloDigitos, formatearMiles } from '@/components/facturacion/utils/montos';
import { hoyChile, mesChile } from '@/lib/hoyChile';
import { mesPagoSugerido, vencimientoDe, textoFecha } from '@/lib/vencimiento';
import SelectorMesPago from '@/components/facturacion/SelectorMesPago';
import { enlacePagoCobroApi } from '@/services/conciliacionService';
import RegistrarPagoCobro from '@/components/facturacion/modals/RegistrarPagoCobro';
import SelectorFecha from '@/components/ui/SelectorFecha';
import RevisionExcelCobros from '@/components/facturacion/tabs/RevisionExcelCobros';
import { comoSePago, NOMBRE_MEDIO } from '@/lib/pagoDeCobro';

const clp = (n) => `$${Number(n || 0).toLocaleString('es-CL')}`;
const mesActual = () => mesChile(); // YYYY-MM
// «2026-10-01» → «octubre de 2026». El aviso de segunda factura decía «agosto»
// fijo (28-10-2026). Día 2 a mediodía para que GMT-3 no lo corra al mes anterior.
const nombreMesDe = (periodo) => {
    const p = String(periodo || '').slice(0, 7);
    return /^\d{4}-\d{2}$/.test(p)
        ? new Date(`${p}-02T12:00:00Z`).toLocaleDateString('es-CL', { month: 'long', year: 'numeric' })
        : 'este mes';
};

// Un periodo ('2026-08-01' o '2026-08') escrito como «ago 2026».
// El día 2 y no el 1: '2026-03-01' leído como fecha cae en febrero en GMT-3,
// que es el mismo cuidado que ya toma mesRelativo más abajo.
const mesCorto = (periodo) => {
  const p = String(periodo || '').slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(p)) return '';
  return new Date(`${p}-02`).toLocaleDateString('es-CL', { month: 'short', year: 'numeric' });
};

// ---------------------------------------------------------------------------
// DATOS DE FACTURACIÓN · orden de compra, crédito/débito y fecha (11-09-2026)
// ---------------------------------------------------------------------------
// Tres pedidos del módulo FACTURADOR. Van en un panel por fila y NO en tres
// columnas nuevas: la tabla ya tiene seis y en 100 filas lo que se viene a
// mirar son montos y estados. Son datos que se consultan de a uno, cuando hay
// una pregunta concreta sobre ESA factura.
//
// LA REGLA DEL DÍA 9 se comprueba en el servidor, que es donde no se puede
// saltar. Acá el `min` del calendario la adelanta para que no se pueda ni
// elegir: decir «no se puede» antes de escribir es mejor que después.
const mismoMes = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

// Desde qué fecha se puede elegir. Hasta el día 8 vale el mes anterior; del 9
// en adelante, solo este mes.
const minFechaFacturacion = (hoy = new Date()) => {
  if (hoy.getDate() >= 9) return `${mismoMes(hoy)}-01`;
  const ant = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1);
  return `${mismoMes(ant)}-01`;
};

// LA PREDETERMINADA (17-09-2026). «Debe poder marcarse AHÍ qué opción quiere
// uno como predeterminada»: se marca en este mismo panel, junto a los botones.
// El servidor la guardaba desde el 11-09, pero ninguna pantalla la ofrecía.
//
// Se PREMARCA solo en cobros abiertos que no tienen forma elegida. En uno ya
// pagado o anulado no: guardarle una forma de pago que nadie eligió en su
// momento sería inventar contabilidad —los 958 cobros cerrados no la tienen—.
const PanelDatosFacturacion = ({ cobro, formaDefault, onGuardar, onGuardarDefault, onCerrar }) => {
  const abierto = cobro.estado !== 'PAGADA' && cobro.estado !== 'ANULADA';
  const premarcada = !cobro.formaPago && abierto && formaDefault ? formaDefault : '';
  const [oc, setOc] = useState(cobro.ordenCompra || '');
  const [forma, setForma] = useState(cobro.formaPago || premarcada);
  const [esDefault, setEsDefault] = useState(false);
  const [fecha, setFecha] = useState(cobro.fechaFacturacion ? String(cobro.fechaFacturacion).slice(0, 10) : '');
  // PERIODO DEL SERVICIO · 24-09-2026
  //
  // «ayer me llega un cliente para facturar, 21 de septiembre, pero los
  //  servicios son de agosto» (Felipe, 23-09-2026).
  //
  // Se pide como mes (input type=month) y no como fecha: lo que se cobra es un
  // MES de servicio, no un día. El backend lo normaliza al día 1 igual, pero
  // pedir un día obligaría a elegir uno cualquiera y a explicar cuál da lo
  // mismo.
  //
  // Arranca en el periodo del cobro, que es el caso normal —el ciclo y el
  // servicio suelen coincidir— y se corre a mano cuando no. Así el caso de
  // Felipe es un clic, no escribir la fecha entera.
  const mesDe = (v) => (v ? String(v).slice(0, 7) : '');
  const [servDesde, setServDesde] = useState(mesDe(cobro.servicioDesde) || mesDe(cobro.periodo));
  const [servHasta, setServHasta] = useState(mesDe(cobro.servicioHasta) || mesDe(cobro.periodo));
  const [guardando, setGuardando] = useState(false);

  const hoy = new Date();
  const min = minFechaFacturacion(hoy);
  const max = `${mismoMes(hoy)}-${String(new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0).getDate()).padStart(2, '0')}`;

  const guardar = async () => {
    setGuardando(true);
    // Solo lo que CAMBIÓ: el endpoint deja intacto lo que no viaja, así que
    // mandar los tres siempre haría que tocar uno pisara los otros dos.
    const datos = {};
    if ((cobro.ordenCompra || '') !== oc) datos.ordenCompra = oc;
    if ((cobro.formaPago || '') !== forma) datos.formaPago = forma || null;
    const fechaOriginal = cobro.fechaFacturacion ? String(cobro.fechaFacturacion).slice(0, 10) : '';
    if (fechaOriginal !== fecha) datos.fechaFacturacion = fecha || null;

    // El periodo de servicio se compara contra lo GUARDADO, no contra lo que
    // muestra el campo: arranca premarcado con el periodo del cobro, así que
    // comparar contra el valor inicial haría que abrir y cerrar el panel
    // guardara un dato que nadie eligió.
    const desdeOriginal = mesDe(cobro.servicioDesde);
    const hastaOriginal = mesDe(cobro.servicioHasta);
    if (desdeOriginal !== servDesde) datos.servicioDesde = servDesde ? `${servDesde}-01` : null;
    if (hastaOriginal !== servHasta) datos.servicioHasta = servHasta ? `${servHasta}-01` : null;

    // La predeterminada se guarda aparte: es de la organización, no del cobro.
    if (esDefault && forma && forma !== formaDefault) await onGuardarDefault(forma);

    if (!Object.keys(datos).length) { setGuardando(false); onCerrar(); return; }
    await onGuardar(cobro, datos);
    setGuardando(false);
  };

  return createPortal(
    <div className="ventana fixed inset-0 z-[140] bg-slate-900/45 flex items-center justify-center p-4" onClick={onCerrar}>
      <div className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-2xl"
           onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="min-w-0">
            <h3 className="text-[13px] font-semibold text-slate-900 truncate">Datos de facturación</h3>
            <p className="text-xs text-slate-500 truncate">{cobro.razonSocial}</p>
          </div>
          <button onClick={onCerrar} className="text-slate-400 hover:text-slate-700 shrink-0"><X size={16} /></button>
        </div>

        <div className="px-5 py-4 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Orden de compra <span className="text-slate-400 font-normal">· opcional</span>
            </label>
            <input value={oc} onChange={(e) => setOc(e.target.value)} maxLength={40}
              placeholder="La que entregó el cliente"
              className="w-full border border-slate-300 rounded-md px-2.5 py-1.5 text-[13px] text-slate-900 focus:outline-none focus:border-slate-500" />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Crédito o débito</label>
            <div className="flex gap-2">
              {[['credito', 'Crédito'], ['debito', 'Débito']].map(([v, t]) => (
                <button key={v} type="button"
                  onClick={() => setForma(forma === v ? '' : v)}
                  className={`flex-1 text-[12px] px-3 py-1.5 rounded-md border transition-colors ${
                    forma === v
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-300 hover:border-slate-400'}`}>
                  {t}
                </button>
              ))}
            </div>
            {/* Se puede dejar sin elegir: los 1.083 cobros anteriores están así
                y no se les inventa un valor. */}
            <p className="text-xs text-slate-400 mt-1">
              {premarcada && forma === premarcada
                ? 'Viene marcada porque es la predeterminada. Vuelve a tocar para dejarla sin elegir.'
                : 'Vuelve a tocar para dejarlo sin elegir.'}
            </p>
            {forma && (
              <label className="mt-1.5 flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
                <input type="checkbox" checked={esDefault || forma === formaDefault}
                  disabled={forma === formaDefault}
                  onChange={(e) => setEsDefault(e.target.checked)} />
                {forma === formaDefault
                  ? `${forma === 'credito' ? 'Crédito' : 'Débito'} es la predeterminada`
                  : `Dejar ${forma === 'credito' ? 'crédito' : 'débito'} como predeterminada`}
              </label>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Fecha de facturación</label>
            <SelectorFecha value={fecha} min={min} max={max} onChange={setFecha} ariaLabel="Fecha de facturación" />
            <p className="text-xs text-slate-400 mt-1">
              {hoy.getDate() >= 9
                ? 'Hoy es día 9 o más: solo se puede fechar en este mes.'
                : 'Hasta el día 8 se puede fechar en el mes anterior.'}
            </p>
          </div>

          {/* QUÉ MES DE SERVICIO SE ESTÁ COBRANDO · 24-09-2026
              El caso que lo pidió: facturar el 21 de septiembre un servicio de
              agosto. La factura decía la fecha de emisión y nada más, así que
              el cliente no sabía cuál de los dos meses le estaban cobrando.

              OJO: acá NO rige la regla del día 9. Esa limita la FECHA DE
              FACTURACIÓN —de qué mes es el documento tributario— y el punto de
              este campo es justamente poder cobrar un mes ya pasado. */}
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Periodo del servicio
            </label>
            <div className="flex items-center gap-2">
              <input type="month" value={servDesde} aria-label="Servicio desde"
                onChange={(e) => {
                  const v = e.target.value;
                  setServDesde(v);
                  // Un servicio de un mes es el caso normal: arrastrar el
                  // «hasta» evita tener que tocar dos campos para lo de todos
                  // los días. Si ya lo corrieron a un mes posterior, se respeta.
                  if (!servHasta || servHasta < v) setServHasta(v);
                }}
                className="flex-1 border border-slate-300 rounded-md px-2.5 py-1.5 text-[13px] text-slate-900 focus:outline-none focus:border-slate-500" />
              <span className="text-xs text-slate-400 shrink-0">a</span>
              <input type="month" value={servHasta} min={servDesde} aria-label="Servicio hasta"
                onChange={(e) => setServHasta(e.target.value)}
                className="flex-1 border border-slate-300 rounded-md px-2.5 py-1.5 text-[13px] text-slate-900 focus:outline-none focus:border-slate-500" />
            </div>
            <p className="text-xs text-slate-400 mt-1">
              {servDesde && servHasta && servDesde !== servHasta
                ? 'Servicio de varios meses: va a salir el rango completo en la factura.'
                : 'El mes que cubre el servicio. Puede ser anterior al de la factura.'}
            </p>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2">
          <button onClick={onCerrar}
            className="text-[12px] text-slate-500 hover:text-slate-800 px-3 py-1.5">Cancelar</button>
          <button onClick={guardar} disabled={guardando}
            className="text-[12px] font-medium bg-emerald-600 text-white px-3.5 py-1.5 rounded-md hover:bg-emerald-700 disabled:opacity-50">
            {guardando ? 'Guardando…' : 'Guardar'}
          </button>
        </div>
      </div>
    </div>,
    document.body);
};

// ---------------------------------------------------------------------------
// PAGOS PARCIALES · el cliente que abona una parte (17-09-2026)
// ---------------------------------------------------------------------------
// «Agregar un monto de pago parcial que se pueda ingresar manual» + «un mostrador
// que diga de lo facturado cuánto ya se pagó y cuánto falta por pagar».
//
// EL MONTO SE PIDE CON IVA, y el panel lo dice en grande: es lo que el cliente
// transfiere. La tabla guarda el neto, así que sin ese aviso alguien escribe
// $50.000 sobre una factura de $59.500 y el cobro queda «pagado» con $9.500 de
// menos — que ya no los persigue nadie porque el cobro está cerrado.
const PanelPagosParciales = ({ cobro, sessionId, onCambio, onCerrar }) => {
  const [abonos, setAbonos] = useState([]);
  const [saldo, setSaldo] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [monto, setMonto] = useState('');
  const [fecha, setFecha] = useState(hoyChile());
  const [medio, setMedio] = useState('');

  const traer = useCallback(async () => {
    setCargando(true);
    try {
      const res = await getAbonosApi(sessionId, cobro.id);
      const d = await res.json();
      if (d?.success) { setAbonos(d.abonos || []); setSaldo(d.saldo || null); }
    } catch { /* se queda con lo último que tenía */ }
    setCargando(false);
  }, [sessionId, cobro.id]);

  useEffect(() => { traer(); }, [traer]);

  const registrar = async (e) => {
    e?.preventDefault?.();
    if (!soloDigitos(monto)) return;
    setGuardando(true);
    try {
      let res = await registrarAbonoApi(sessionId, cobro.id, {
        monto: soloDigitos(monto), fecha, medioPago: medio || null });
      let d = await res.json();
      // PAGÓ DE MÁS (27-10-2026): si el cliente de verdad transfirió más, lo
      // que sobra queda como saldo a favor para su próxima factura.
      if (!d?.success && d?.excede?.sobra > 0 && window.confirm(
        `El pago se pasa por ${clp(d.excede.sobra)}: la factura debía ${clp(d.excede.falta)}.\n\n`
        + `¿El cliente de verdad pagó de más? Aceptar = la factura queda pagada y ${clp(d.excede.sobra)} quedan como saldo a favor del cliente.\n`
        + 'Cancelar = revisar el monto (si fue un dígito de más).')) {
        res = await registrarAbonoApi(sessionId, cobro.id, {
          monto: soloDigitos(monto), fecha, medioPago: medio || null, excedenteASaldoFavor: true });
        d = await res.json();
      }
      if (d?.success) {
        setMonto('');
        toast({ title: '✅ Pago registrado', description: d.message });
        await traer();
        onCambio?.();
      } else {
        // El servidor explica el porqué —«faltan $29.500 de $59.500»—, así que
        // se muestra tal cual: un «revisa los datos» obliga a adivinar.
        toast({ variant: 'destructive', title: 'No se registró', description: d?.message || 'Revisa el monto.' });
      }
    } catch {
      toast({ variant: 'destructive', title: 'Error', description: 'No se pudo registrar el pago.' });
    }
    setGuardando(false);
  };

  const borrar = async (abono) => {
    try {
      const res = await eliminarAbonoApi(sessionId, cobro.id, abono.id);
      const d = await res.json();
      if (d?.success) {
        toast({
          title: 'Pago borrado',
          description: `Quedan ${clp(d.saldo?.falta)} por cobrar.${d.correccion
            ? (d.correccion.enviado ? ` Se le mandó la corrección al cliente (${d.correccion.para}).` : ` Ojo: al cliente se le había avisado el pago y la corrección no salió (${d.correccion.motivo}).`)
            : ''}`,
        });
        await traer();
        onCambio?.();
      } else {
        toast({ variant: 'destructive', title: 'Error', description: d?.message || 'No se pudo borrar.' });
      }
    } catch {
      toast({ variant: 'destructive', title: 'Error', description: 'No se pudo borrar el pago.' });
    }
  };

  const avance = saldo && saldo.bruto > 0 ? Math.min(100, Math.round((saldo.pagado / saldo.bruto) * 100)) : 0;

  return createPortal(
    <div className="ventana fixed inset-0 z-[140] bg-slate-900/45 flex items-center justify-center p-4" onClick={onCerrar}>
      <div className="w-full max-w-lg bg-white rounded-xl border border-slate-200 shadow-2xl"
           onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="min-w-0">
            <h3 className="text-[13px] font-semibold text-slate-900 truncate">Pagos de esta factura</h3>
            <p className="text-xs text-slate-500 truncate">
              {cobro.razonSocial}{cobro.folio ? ` · folio ${cobro.folio}` : ''}
            </p>
          </div>
          <button onClick={onCerrar} className="text-slate-400 hover:text-slate-700 shrink-0"><X size={16} /></button>
        </div>

        {/* EL MOSTRADOR DE ESTA FACTURA. Las tres cifras que se preguntan al
            teléfono: por cuánto es, cuánto entró y cuánto falta. */}
        <div className="px-5 py-4 border-b border-slate-100">
          <div className="flex items-end justify-between gap-3 mb-2">
            <div>
              <p className="text-xs text-slate-400">Total con IVA</p>
              <p className="text-[18px] font-semibold text-slate-900 tabular-nums">{clp(saldo?.bruto)}</p>
              <p className="text-xs text-slate-400 tabular-nums">
                neto {clp(saldo?.neto)} + IVA {clp(saldo?.iva)}
              </p>
            </div>
            <div className="text-right">
              <p className="text-xs text-emerald-700 tabular-nums">pagado {clp(saldo?.pagado)}</p>
              <p className={`text-[13px] font-semibold tabular-nums ${saldo?.falta > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                {saldo?.falta > 0 ? `faltan ${clp(saldo.falta)}` : 'pagada por completo'}
              </p>
            </div>
          </div>
          <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden flex">
            <div className="bg-emerald-600 h-full transition-all" style={{ width: `${avance}%` }} />
          </div>
        </div>

        {/* Alta de un pago. El monto va con IVA y el campo lo repite: es el error
            que más caro sale acá. */}
        {cobro.estado !== 'ANULADA' && saldo?.falta > 0 && (
          <form onSubmit={registrar} className="px-5 py-4 border-b border-slate-100 grid grid-cols-2 gap-3">
            <div className="col-span-1">
              <label className="block text-xs font-medium text-slate-600 mb-1">Monto recibido · con IVA</label>
              <input value={monto} onChange={(e) => setMonto(formatearMiles(e.target.value))}
                // El placeholder dice «falta …» y no el número pelado: en gris
                // claro, «416.500» solo se leía como un valor ya escrito, y el
                // botón deshabilitado parecía una falla.
                inputMode="numeric" placeholder={`falta ${clp(saldo?.falta).replace('$', '')}`}
                className="w-full border border-slate-300 rounded-md px-2.5 py-1.5 text-[13px] text-slate-900 tabular-nums focus:outline-none focus:border-slate-500" />
            </div>
            <div className="col-span-1">
              <label className="block text-xs font-medium text-slate-600 mb-1">Fecha del pago</label>
              <SelectorFecha value={fecha} max={hoyChile()} onChange={setFecha} ariaLabel="Fecha del pago" />
            </div>
            <div className="col-span-1">
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Medio <span className="text-slate-400 font-normal">· opcional</span>
              </label>
              <input value={medio} onChange={(e) => setMedio(e.target.value)} maxLength={30}
                placeholder="transferencia, efectivo…"
                className="w-full border border-slate-300 rounded-md px-2.5 py-1.5 text-[13px] text-slate-900 focus:outline-none focus:border-slate-500" />
            </div>
            <div className="col-span-1 flex items-end">
              <button type="submit" disabled={guardando || !soloDigitos(monto)}
                className="w-full text-[12px] font-medium bg-emerald-600 text-white px-3.5 py-1.5 rounded-md hover:bg-emerald-700 disabled:opacity-40">
                {guardando ? 'Registrando…' : 'Registrar pago'}
              </button>
            </div>
          </form>
        )}

        {/* Lo ya cargado. Con el botón de borrar, porque un dígito de más se
            arregla acá o se arregla en la base a mano. */}
        <div className="px-5 py-3 max-h-56 overflow-auto">
          {cargando ? (
            <p className="text-xs text-slate-400 py-3 text-center">Cargando…</p>
          ) : abonos.length === 0 ? (
            <p className="text-xs text-slate-400 py-3 text-center">
              {cobro.estado === 'PAGADA'
                ? 'Se marcó pagada sin detalle de pagos.'
                : 'Todavía no hay pagos cargados.'}
            </p>
          ) : abonos.map(a => (
            <div key={a.id} className="flex items-center justify-between gap-3 py-1.5 border-b border-slate-50 last:border-0">
              <div className="min-w-0">
                <span className="text-[13px] text-slate-800 tabular-nums">{clp(a.monto)}</span>
                <span className="text-xs text-slate-400">
                  {' · '}{new Date(a.fecha).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: '2-digit' })}
                  {a.medioPago ? ` · ${a.medioPago}` : ''}
                </span>
                {a.registradoPor && (
                  <p className="text-xs text-slate-400 truncate">lo cargó {a.registradoPor}</p>
                )}
              </div>
              <button onClick={() => borrar(a)}
                className="text-xs text-slate-400 hover:text-red-600 shrink-0">borrar</button>
            </div>
          ))}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 flex justify-end">
          <button onClick={onCerrar}
            className="text-[12px] font-medium text-slate-600 hover:text-slate-900 px-3 py-1.5">Cerrar</button>
        </div>
      </div>
    </div>,
    document.body);
};

// Desplaza un 'YYYY-MM' N meses. Se construye con día 1 y en UTC: con `new Date`
// local, un periodo como '2026-03' en zona GMT-3 caía en febrero.
const mesRelativo = (periodo, delta) => {
  const [a, m] = periodo.split('-').map(Number);
  const d = new Date(Date.UTC(a, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
};

// Etiqueta y color por estado del cobro. Un punto de color + texto normal: en una
// tabla de 100 filas, cien píldoras en mayúscula compiten entre sí y no dejan leer
// los montos, que es a lo que uno viene.
// COBRO EN $0 = ESE MES NO SE FACTURA · 30-09-2026
// Es una decisión (la oficina dijo «a Globalink no se le factura»), no un dato
// que falte. Se mostraba como «Sin precio» en naranjo, «Por emitir» y con un
// vencimiento al 05-10 de una factura que no va a existir: parecía trabajo
// pendiente con el mes ya cerrado.
const noSeFactura = (c) => c.estado === 'POR_EMITIR' && !(Number(c.montoEsperado) > 0);
// Pagó y nunca se le hizo la factura (22-12-2026): se perdía entre las pagadas.
const pagadaSinFactura = (c) => c.estado === 'PAGADA' && !c.sinCobro && !String(c.folio || '').trim();

const estiloEstado = (c) => {
  // Anulada por nota de crédito: no se cobra y no cuenta como mora.
  if (c.estado === 'ANULADA')          return { label: 'Anulada',      punto: 'bg-slate-300',   texto: 'text-slate-400' };
  if (noSeFactura(c))                  return { label: 'No se factura', punto: 'bg-slate-300',  texto: 'text-slate-400',
                                                title: 'Cobro en $0: este mes no se le factura. Si corresponde, ponle el monto.' };
  // Por emitir de un cliente que debe: el botón no lo factura salvo que se
  // autorice en la revisión. Antes se veía igual que los demás.
  if (c.estado === 'POR_EMITIR' && c.moraMonto > 0)
                                       return { label: 'Por emitir · debe', punto: 'bg-amber-500', texto: 'text-amber-700',
                                                title: `Debe ${clp(c.moraMonto)} vencidos${c.moraDesde ? ` desde ${new Date(`${String(c.moraDesde).slice(0, 7)}-02`).toLocaleDateString('es-CL', { month: 'long' })}` : ''}. No entra al lote salvo que marques «Facturar igual» en la revisión.` };
  if (c.estado === 'POR_EMITIR')       return { label: 'Por emitir',   punto: 'bg-slate-400',   texto: 'text-slate-600' };
  if (c.estado === 'PAGADA')           return { label: 'Pagada',       punto: 'bg-emerald-500', texto: 'text-slate-600' };
  if (c.estado === 'PENDIENTE_RECIBO') return { label: 'Pend. recibo', punto: 'bg-sky-500',     texto: 'text-slate-600' };
  if (c.vencido)                       return { label: 'Vencida',      punto: 'bg-red-500',     texto: 'text-red-600 font-medium' };
  // Emitida y dentro del plazo: se está cobrando, pero NO es deuda todavía.
  // «Pend. pago» en ámbar la hacía parecer mora el mismo día de la emisión.
  return { label: 'Por cobrar', punto: 'bg-sky-400', texto: 'text-slate-600' };
};

// Indicador del encabezado. `acento` tiñe solo la cifra, para que el color
// signifique algo (rojo = hay que actuar) en vez de decorar la tarjeta entera.
const Kpi = ({ label, value, sub, acento = 'text-slate-900', onClick, activo, title }) => {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      onClick={onClick}
      title={title}
      className={`text-left min-w-0 px-3 py-2 transition-colors ${activo ? 'bg-slate-50' : ''} ${onClick ? 'hover:bg-slate-50 cursor-pointer' : ''}`}
    >
      {/* Nombre, cifra y detalle en una línea (22-12-2026): las cuatro tarjetas eran
          una franja alta para cuatro números. En el teléfono, el nombre va arriba. */}
      <span className="flex flex-wrap items-baseline gap-x-1.5 min-w-0">
        <span className="w-full lg:w-auto text-xs text-slate-500 truncate">{label}</span>
        {/* Un cero es ausencia de dato, no un dato: en gris no compite con las
            cifras que sí importan. */}
        <span className={`text-[15px] font-semibold leading-tight tabular-nums ${
          Number(String(value).replace(/\D/g, '')) === 0 ? 'text-slate-400' : acento}`}>{value}</span>
        {sub && <span className="text-xs text-slate-500 tabular-nums truncate">{sub}</span>}
      </span>
    </Tag>
  );
};

// ¿Le llegó la factura? El estado, la fecha del envío y, si falta, el botón para
// mandarla. La dirección y el motivo completo van en el tooltip.
const CeldaCorreo = ({ c, correos }) => {
  const e = envioDe(c);
  if (!e) return <span className="text-xs text-slate-300">—</span>;
  const falta = correoConProblema(c);
  const direccion = c.correoEnvio?.correo || c.correo;
  return (
    <div className="max-w-[112px] min-[1500px]:max-w-[150px]">
      <Estado tono={e.tono} title={[e.motivo, direccion].filter(Boolean).join('\n')}>
        {e.label}{e.estado === 'enviado' && e.fecha ? ` ${new Date(e.fecha).toLocaleDateString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit' })}` : ''}
      </Estado>
      {falta ? (
        <button onClick={() => correos.reenviarFila(c)} disabled={correos.ocupado}
          title={`${e.motivo}\nManda la factura con su PDF a ${direccion || 'la dirección que tenga'}`}
          className="mt-0.5 ml-1.5 text-xs font-medium text-blue-700 hover:underline inline-flex items-center gap-1 disabled:opacity-50">
          {correos.reenviando === String(c.folio) ? <Loader2 size={11} className="animate-spin" /> : <Send size={11} />} Enviar factura
        </button>
      ) : direccion ? (
        <span className="block ml-1.5 text-xs text-slate-400 lowercase truncate" title={direccion}>{direccion}</span>
      ) : null}
    </div>
  );
};

// Lo marcado sobrevive a cambiar de sección y volver (como en Envío de facturas).
const LLAVE_MARCADOS = 'cobranza.marcados';
const leerMarcados = () => {
  try { const x = JSON.parse(sessionStorage.getItem(LLAVE_MARCADOS) || '[]'); return new Set(Array.isArray(x) ? x.map(String) : []); }
  catch { return new Set(); }
};

const CobrosMensuales = () => {
  const { user, selectedCompany: empresaElegida } = useAuth();
  // El mes puede venir en la dirección (?periodo=2026-01), desde el Resumen:
  // «quedó por emitir en enero → revisar». Nunca un mes futuro.
  const [periodo, setPeriodo] = useState(() => {
    try {
      const p = new URLSearchParams(window.location.search).get('periodo');
      return /^\d{4}-(0[1-9]|1[0-2])$/.test(p || '') && p <= mesActual() ? p : mesActual();
    } catch { return mesActual(); }
  });
  const [cobros, setCobros] = useState([]);
  const [resumen, setResumen] = useState(null);
  // El filtro puede llegar desde el Resumen (?filtro=VENCIDOS): cada bloque del
  // dashboard lleva a la lista ya filtrada en lo que muestra.
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const irATarjetas = () => { try { localStorage.setItem('bancos.pestana', 'tarjetas'); } catch { /* nada */ } navigate('/bancos'); };
  const FILTROS_VALIDOS = ['TODOS', 'POR_EMITIR', 'PENDIENTE_PAGO', 'EN_PLAZO', 'VENCIDOS', 'PENDIENTE_RECIBO', 'PAGADA', 'ANULADA', 'EN_CERO', 'CORREO', 'SIN_COBRO', 'SIN_FACTURA'];
  const filtroUrl = searchParams.get('filtro');
  const [filtro, setFiltro] = useState(FILTROS_VALIDOS.includes(filtroUrl) ? filtroUrl : 'TODOS');
  useEffect(() => {
    if (FILTROS_VALIDOS.includes(filtroUrl)) setFiltro(filtroUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtroUrl]);
  // La búsqueda también se lee de la dirección (?q=): volver atrás o compartir el
  // enlace deja la pantalla como estaba.
  const [busqueda, setBusqueda] = useState(() => searchParams.get('q') || '');
  // Los filtros finos también viven en la dirección.
  const [filtroPlan, setFiltroPlan] = useState(() => searchParams.get('plan') || '');
  const [filtroResp, setFiltroResp] = useState(() => searchParams.get('resp') || '');
  const [filtroEnvio, setFiltroEnvio] = useState(() => searchParams.get('envio') || '');
  const [filtroMedio, setFiltroMedio] = useState(() => searchParams.get('medio') || '');
  const [filtroCorreo, setFiltroCorreo] = useState(() => searchParams.get('correo') || '');
  const [verFiltros, setVerFiltros] = useState(false);
  const [verHerramientas, setVerHerramientas] = useState(false);
  const [loading, setLoading] = useState(true);

  // RECORDAR DÓNDE SE ESTABA · 27-10-2026
  // Mes, filtro y búsqueda quedan en la dirección: al volver de otra sección o
  // recargar la página, la lista vuelve igual. `replace` para no llenar el
  // historial del navegador con cada letra; se conservan los otros parámetros
  // (la pestaña de Facturación vive en ?sub=).
  useEffect(() => {
    const t = setTimeout(() => {
      setSearchParams((prev) => {
        const p = new URLSearchParams(prev);
        const poner = (k, v) => (v ? p.set(k, v) : p.delete(k));
        poner('periodo', periodo !== mesActual() ? periodo : '');
        poner('filtro', filtro !== 'TODOS' ? filtro : '');
        poner('q', busqueda.trim());
        poner('plan', filtroPlan); poner('resp', filtroResp);
        poner('envio', filtroEnvio); poner('medio', filtroMedio); poner('correo', filtroCorreo);
        return p.toString() === prev.toString() ? prev : p;
      }, { replace: true });
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodo, filtro, busqueda, filtroPlan, filtroResp, filtroEnvio, filtroMedio, filtroCorreo]);
  const [generando, setGenerando] = useState(false);
  const [editando, setEditando] = useState(null);   // id del cobro en edición
  const [montoTmp, setMontoTmp] = useState('');
  const [datosDe, setDatosDe] = useState(null);     // cobro con el panel de datos abierto
  const [pagosDe, setPagosDe] = useState(null);     // cobro con el panel de pagos abierto
  const [pagarDe, setPagarDe] = useState(null);     // cobro con «Marcar pagada» abierto (23-10-2026)
  // GESTIÓN DE COBRANZA · 27-10-2026
  const [gestion, setGestion] = useState({});         // por empresa: último contacto, promesa, saldo a favor, teléfono, responsable
  const [sugerencias, setSugerencias] = useState({}); // por cobro: pagos por aprobar que calzan
  const [tarjetas, setTarjetas] = useState({});       // por cobro: si el cliente tiene su tarjeta guardada (lib/cargoTarjeta)
  const [fichaDe, setFichaDe] = useState(null);       // empresaId con la ficha de cobranza abierta
  const [marcados, setMarcados] = useState(leerMarcados); // ids marcados en la tabla (acciones masivas)
  useEffect(() => {
    try { sessionStorage.setItem(LLAVE_MARCADOS, JSON.stringify([...marcados])); } catch { /* modo privado */ }
  }, [marcados]);
  const [whatsappDe, setWhatsappDe] = useState(null);  // cobro con el WhatsApp abierto
  // Las tres vistas de Cobranza: la lista, qué hacer hoy y el control del mes.
  const vista = ['hoy', 'control'].includes(searchParams.get('vista')) ? searchParams.get('vista') : 'facturas';
  const setVista = (v) => setSearchParams((prev) => { const p = new URLSearchParams(prev); if (v === 'facturas') p.delete('vista'); else p.set('vista', v); return p; });
  const soloCobranza = user?.soloCobranza === true;
  const [nHoy, setNHoy] = useState(null);
  const [whatsapps, setWhatsapps] = useState({});      // por empresa: si llegó, se leyó o contestó
  const [folioSuelto, setFolioSuelto] = useState('');  // enviar una factura por su N°
  const [cobrosMes, setCobrosMes] = useState({ periodo: '', lista: [] }); // el mes, aunque se miren las vencidas
  const [sinCobros, setSinCobros] = useState({ periodo: '', lista: [] });      // facturas del mes sin cobro (salen de documentos emitidos)
  const [ordenTabla, setOrdenTabla] = useState({ campo: '', dir: 'asc' });
  const [filtroTramo, setFiltroTramo] = useState('');
  const [soloSuspender, setSoloSuspender] = useState(false);
  const [soloPromesas, setSoloPromesas] = useState(false);
  const [soloSospechosas, setSoloSospechosas] = useState(false);   // «¿ya pagó?» (22-12-2026)
  const [agrupar, setAgrupar] = useState(false);
  const [pagoMasivo, setPagoMasivo] = useState(null);  // { medio, fecha, nota } con el panel abierto
  const [trabajandoMasivo, setTrabajandoMasivo] = useState(false);
  // Facturación masiva (robot SII)
  const [showConfirm, setShowConfirm] = useState(false);
  const [facturando, setFacturando] = useState(false);
  const [progreso, setProgreso] = useState(null);   // { activo, total, actual, exitos, errores, rutActual }
  const pollRef = useRef(null);
  // Previsualización editable antes de emitir
  const [preparando, setPreparando] = useState(false);
  const [lista, setLista] = useState([]);                 // TODAS las candidatas del periodo
  const [planes, setPlanes] = useState([]);               // planes + tramos, para el selector de la fila
  const [cambiandoPlan, setCambiandoPlan] = useState(null); // _key de la fila que se está guardando
  const [seleccion, setSeleccion] = useState(new Set());  // _keys marcadas para emitir
  const [buscarModal, setBuscarModal] = useState('');
  const [orden, setOrden] = useState({ campo: 'razonSocial', dir: 'asc' });
  const [confirmando, setConfirmando] = useState(false);  // paso final de confirmación
  const [resultado, setResultado] = useState(null);       // resumen tras emitir
  const [resumenMora, setResumenMora] = useState(null);   // { morosos, monto } del preview
  const [aceptaDesvio, setAceptaDesvio] = useState(false); // aprobó los montos fuera de lo pactado
  // MES DE PAGO DEL LOTE · 06-10-2026: vencen el día 5 de ese mes. Por defecto,
  // el siguiente al mes que se factura (septiembre → 5 de octubre).
  const [mesPago, setMesPago] = useState(() => mesPagoSugerido(periodo, hoyChile()));
  // El enlace de pago de Flow de una factura (06-10-2026).
  const [enlaceDe, setEnlaceDe] = useState(null);
  const copiarEnlacePago = async (c) => {
    setEnlaceDe(c.id);
    try {
      const res = await enlacePagoCobroApi(user.sessionId, c.id);
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d?.success) throw new Error(d?.message || 'No se pudo crear el enlace.');
      try { await navigator.clipboard.writeText(d.enlace); } catch { /* sin portapapeles: se muestra igual */ }
      toast({
        title: d.reutilizado ? 'Enlace vigente copiado' : 'Enlace de pago creado y copiado',
        description: `${clp(d.monto)} · factura ${c.folio}. ${d.enlace}`,
      });
    } catch (e) {
      toast({ variant: 'destructive', title: 'Enlace de pago', description: e.message });
    } finally {
      setEnlaceDe(null);
    }
  };
  useEffect(() => { setMesPago(mesPagoSugerido(periodo, hoyChile())); }, [periodo]);
  // Deudores que se decidió facturar igual (_key). Por defecto ninguno.
  const [autorizadasMora, setAutorizadasMora] = useState(new Set());

  // Corta el sondeo de progreso si se desmonta el componente
  useEffect(() => () => { if (pollRef.current) clearInterval(pollRef.current); }, []);

  // RETOMA UNA EMISIÓN EN CURSO AL VOLVER A LA PANTALLA.
  //
  // El robot corre en el SERVIDOR, pero la barra de progreso vivía solo en el
  // estado local: bastaba cambiar de sección para que el componente se
  // desmontara y, al volver, `facturando` arrancaba en false. La emisión seguía
  // avanzando sin que nadie la viera, y no había forma de saber cuánto llevaba
  // ni cuándo terminó. Al montar se le pregunta al servidor si hay un lote
  // activo y, si lo hay, se reengancha el sondeo.
  useEffect(() => {
    if (!user?.sessionId) return;
    let cancelado = false;
    (async () => {
      try {
        const r = await progresoFacturacionApi(user.sessionId);
        const p = await r.json();
        if (!cancelado && p?.activo) {
          setProgreso(p);
          setFacturando(true);
          seguirProgreso(p.total || 0);
        }
      } catch { /* si falla, la pantalla queda como siempre */ }
    })();
    return () => { cancelado = true; };
    // Solo al montar: reengancharse en cada cambio dispararía sondeos duplicados.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.sessionId]);

  // LA RESPUESTA VIEJA NO PISA A LA NUEVA · 01-12-2026
  // Al pasar de mes con las flechas (dic → nov → oct → sep) salen varias
  // peticiones seguidas, y no vuelven en orden. Si la de octubre llegaba
  // después que la de septiembre, la pantalla decía «Servicio septiembre» y
  // mostraba la lista de octubre: la oficina vio la 1695 (octubre) bajo
  // septiembre y concluyó que la 1480 había desaparecido. Solo se pinta la
  // respuesta de la ÚLTIMA petición.
  const ultimaCarga = useRef(0);

  const cargar = useCallback(async () => {
    if (!user?.sessionId) return;
    const estaCarga = ++ultimaCarga.current;
    const vigente = () => estaCarga === ultimaCarga.current;
    setLoading(true);
    try {
      // Con el filtro "Vencidos" se pide la mora completa, sin acotar al mes.
      const [rc, rr] = await Promise.all([
        getCobrosApi(user.sessionId, filtro === 'VENCIDOS' ? { vencidos: true } : { periodo }),
        getResumenCobrosApi(user.sessionId, periodo)
      ]);
      const dc = await rc.json();
      const dr = await rr.json();
      if (!vigente()) return;
      if (dc?.success) {
        setCobros(dc.cobros || []);
        if (filtro !== 'VENCIDOS') setCobrosMes({ periodo, lista: dc.cobros || [] });
      }
      if (dr?.success) setResumen(dr);
      // El seguimiento y los pagos que calzan van aparte y sin bloquear: si
      // fallan, la lista se ve igual, solo sin esas marcas.
      getResumenGestionApi(user.sessionId).then(r => r.json())
        .then(d => { if (d?.success) setGestion(d.porEmpresa || {}); }).catch(() => {});
      getSugerenciasPagoApi(user.sessionId).then(r => r.json())
        .then(d => { if (d?.success) setSugerencias(d.porCobro || {}); }).catch(() => {});
      marcasTarjetasApi(user.sessionId).then(r => r.json())
        .then(d => { if (d?.success) setTarjetas(d.porCobro || {}); }).catch(() => {});
      getWhatsappCobranza(user.sessionId).then(d => setWhatsapps(d.porEmpresa || {})).catch(() => {});
    } catch {
      if (vigente()) toast({ variant: 'destructive', title: 'Error', description: 'No se pudieron cargar los cobros.' });
    } finally {
      if (vigente()) setLoading(false);
    }
  }, [user?.sessionId, periodo, filtro]);

  useEffect(() => { cargar(); }, [cargar]);

  // FACTURAS DEL MES SIN COBRO: existen en el SII y nadie las cobra. No salen de
  // cobro_mensual, así que se piden aparte, una vez por mes elegido.
  const cargarSinCobros = useCallback(async () => {
    if (!user?.sessionId) return;
    try {
      const r = await getCorreosLog(periodo);
      const d = r.ok ? await r.json() : null;
      setSinCobros({ periodo, lista: (d?.correos || []).filter((x) => x.folio && !x.cobroId).map(filaSinCobro) });
    } catch { /* la lista se ve igual, sin ese filtro */ }
  }, [user?.sessionId, periodo]);
  useEffect(() => { cargarSinCobros(); }, [cargarSinCobros]);
  // Una respuesta de otro mes que llega tarde no se muestra.
  const sinCobrosMes = useMemo(() => (sinCobros.periodo === periodo ? sinCobros.lista : []), [sinCobros, periodo]);

  const recargarTodo = useCallback(() => { cargar(); cargarSinCobros(); }, [cargar, cargarSinCobros]);
  const correos = useCorreosCobranza({ sessionId: user?.sessionId, recargar: recargarTodo });

  // BÚSQUEDA POR FOLIO · 27-10-2026
  //
  // «Quiero filtrar por número de factura y no aparece» (Felipe). La lista solo
  // tiene el mes elegido, y la factura 1576 puede ser de cualquier otro. Cuando
  // lo escrito es un número de 3+ dígitos se pregunta al servidor por ese folio
  // en todos los períodos y lo que vuelva se suma a la lista (la columna de
  // período aparece sola si mezcla meses). Depende de `cobros` para refrescarse
  // después de cada `cargar()`: así un pago marcado sobre esa fila se ve al tiro.
  const [cobrosPorFolio, setCobrosPorFolio] = useState([]);
  // Uno o varios folios: «1576» o «1576, 1580». Un monto con puntos
  // («107.100») no cuenta como folio: se busca por monto en la lista.
  const folioBuscado = /^\d{3,}([\s,;]+\d{3,})*$/.test(busqueda.trim()) ? busqueda.trim().replace(/[\s,;]+/g, ',') : '';
  useEffect(() => {
    if (!folioBuscado || !user?.sessionId) { setCobrosPorFolio([]); return; }
    let cancelado = false;
    const t = setTimeout(async () => {
      try {
        const r = await getCobrosApi(user.sessionId, { folio: folioBuscado });
        const d = await r.json();
        if (!cancelado) setCobrosPorFolio(d?.success ? (d.cobros || []) : []);
      } catch { if (!cancelado) setCobrosPorFolio([]); }
    }, 350);
    return () => { cancelado = true; clearTimeout(t); };
  }, [folioBuscado, user?.sessionId, cobros]);

  // `delMes`: viene de «Preparar»; al terminar se muestra lo que quedó por emitir.
  const generar = async (delMes = false) => {
    setGenerando(true);
    try {
      const res = await generarCobrosApi(user.sessionId);
      const d = await res.json().catch(() => ({}));
      // Un 500 también llega acá (fetch no lanza por status): antes salía
      // «✅ Cobros sincronizados» con «Error al generar los cobros» debajo.
      if (!res.ok || d?.success === false) {
        toast({ variant: 'destructive', title: 'No se pudo sincronizar con el CRM', description: d?.message || `Error ${res.status}` });
        return;
      }
      if (delMes) {
        toast({ title: 'Mes preparado', description: `${d?.generados ?? 0} cobros creados. Revisa la lista y después factura: todavía no se emite nada.` });
        setFiltro('POR_EMITIR');
      } else toast({ title: '✅ Cobros sincronizados con el CRM', description: d?.message || '' });
      cargar();
    } catch {
      toast({ variant: 'destructive', title: 'Error', description: 'No se pudieron generar los cobros.' });
    } finally {
      setGenerando(false);
    }
  };

  // ¿Esta fila se puede emitir? Un solo criterio para toda la pantalla: la
  // selección por defecto, el "marcar todas", el contador y el lote que se manda
  // al robot. Cuando cada uno lo calculaba por su lado, bastaba con olvidar una
  // condición en uno para que se emitiera algo que no correspondía.
  const esEmitible = (it) => Boolean(it.rut) && Number(it.monto) > 0
    && (!(it.moraCobros > 0) || autorizadasMora.has(it._key));

  // Ya tiene factura de este mes. Se PUEDE emitir otra (a veces corresponde: una
  // por un servicio puntual y otra por el honorario del ciclo), pero nunca por
  // defecto — hay que marcarla a mano.
  const yaFacturadoEsteMes = (it) => Boolean(it.folioDelMes);

  // Abre la previsualización: trae TODO lo del periodo y lo deja listo para revisar.
  // `soloRuts` (27-10-2026): al reintentar las que fallaron en un lote, la
  // revisión se abre con SOLO esas marcadas. Desde el botón llega el evento
  // del clic, que no es un Set y se ignora.
  // Solo el cuerpo del RUT: el robot reporta «12345678» y la revisión «12.345.678-9».
  const rutLimpio = (r) => String(r || '').split('-')[0].replace(/\D/g, '');
  const abrirPreview = async (soloRuts = null) => {
    const ruts = soloRuts instanceof Set ? soloRuts : null;
    setPreparando(true);
    try {
      // EL MES QUE SE ESTÁ MIRANDO · 29-09-2026: antes la revisión traía siempre
      // el mes en curso, aunque en pantalla estuviera elegido otro.
      const res = await previsualizarFacturacionApi(user.sessionId, periodo);
      const d = await res.json();
      if (!d?.success) {
        toast({ variant: 'destructive', title: 'Error', description: d?.message || 'No se pudo previsualizar.' });
        return;
      }
      // `montoPactado` guarda el precio con el que llegó el cobro. Sin ese ancla no
      // hay forma de saber que un monto se editó: si el usuario escribe 500.000
      // donde decía 50.000, el sistema solo ve 500.000 y lo emite tan campante.
      // Ya pasó (PARTY CARS, junio 2026: $50.000 pactados, $500.000 facturados).
      const norm = (arr, p) => (arr || []).map((it, i) => ({
        ...it, _key: it.cobroId || `${p}${i}`,
        monto: Number(it.monto) || 0,
        montoPactado: Number(it.monto) || 0,
      }));
      const todas = [...norm(d.facturar, 'f'), ...norm(d.omitidas, 'o')];
      setLista(todas);
      // Los planes para el selector de cada fila. Si fallan, la fila sigue
      // mostrando el plan como texto: no es motivo para no poder emitir.
      getPlanesTramosApi(user.sessionId)
        .then(r => r.json()).then(p => { if (p?.success) setPlanes(p.planes || []); })
        .catch(() => {});
      // Se marcan las que se pueden emitir. Quedan fuera por regla —no por
      // olvido— los deudores y quienes ya tienen factura de este mes: ambos se
      // ven en la lista, y la segunda factura se marca a mano si corresponde.
      setSeleccion(new Set(
        todas.filter(it => esEmitible(it) && !yaFacturadoEsteMes(it)
          && (!ruts || ruts.has(rutLimpio(it.rut)))).map(it => it._key)
      ));
      if (ruts) setBuscarModal('');
      setResumenMora({ morosos: d.morosos || 0, monto: d.montoMoroso || 0 });
      setAutorizadasMora(new Set());
      setBuscarModal('');
      setOrden({ campo: 'razonSocial', dir: 'asc' });
      setConfirmando(false);
      setAceptaDesvio(false);
      setShowConfirm(true);
    } catch {
      toast({ variant: 'destructive', title: 'Error', description: 'No se pudo previsualizar la facturación.' });
    } finally {
      setPreparando(false);
    }
  };

  // Motivo por el que una fila NO se factura (null = sí se factura).
  //
  // La REGLA DEL DESPACHO: al que arrastra una factura vencida no se le emite otra.
  // Seguir facturándole agranda una deuda que ya no se está pagando y ensucia la
  // cobranza. Por eso la mora es un impedimento como cualquier otro y el checkbox
  // queda bloqueado: si hiciera falta emitirle igual, primero se le registra el
  // pago (o se marca la factura vencida como pagada) y deja de estar en mora.
  //
  // Desde el 29-09-2026 la deuda deja de ser un impedimento absoluto: el deudor
  // queda fuera por defecto, y se le factura si se marca «Facturar igual».
  const motivoNoEmitible = (it) =>
    !it.rut ? 'Sin RUT'
    : Number(it.monto) <= 0 ? 'Monto inválido'
    : it.moraCobros > 0 && !autorizadasMora.has(it._key) ? `Debe ${clp(it.moraMonto)}`
    : null;

  // «Facturar igual» / «quitar»: autoriza al deudor y lo marca (o lo saca).
  const alternarMora = (it) => {
    const k = it._key;
    const autorizar = !autorizadasMora.has(k);
    setAutorizadasMora(prev => { const n = new Set(prev); autorizar ? n.add(k) : n.delete(k); return n; });
    setSeleccion(prev => { const n = new Set(prev); autorizar ? n.add(k) : n.delete(k); return n; });
  };

  // ¿El monto a emitir se aparta de lo pactado? Devuelve el % de diferencia, o
  // null si está dentro de lo normal.
  //
  // Un ajuste chico es rutina (un mes con trabajo extra). Un salto grande suele
  // ser un dedazo: PARTY CARS se facturó por $500.000 con $50.000 pactados —un
  // cero de más— y nadie lo vio hasta que estaba pagada. No se bloquea (a veces
  // el cambio es legítimo), pero hay que verlo y confirmarlo.
  const TOLERANCIA = 20; // %
  const desvio = (it) => {
    const pactado = Number(it.montoPactado) || 0;
    const actual = Number(it.monto) || 0;
    if (pactado <= 0 || actual === pactado) return null;
    const pct = ((actual - pactado) / pactado) * 100;
    return Math.abs(pct) >= TOLERANCIA ? Math.round(pct) : null;
  };

  // CAMBIAR EL PLAN DESDE LA REVISIÓN · 28-09-2026
  // Cambia el plan del cliente de verdad —el CRM lee el mismo plan— y el precio
  // pasa al de la lámina «Valores Contabilidad» en el MISMO tramo en que está el
  // cliente. Se pide confirmación porque no es un ajuste de este lote: queda
  // como el precio del cliente para los meses siguientes.
  const cambiarPlanFila = async (it, planId) => {
    const plan = planes.find(p => p.id === planId);
    if (!plan || !it.cobroId) return;
    const ok = window.confirm(
      `Cambiar el plan de ${it.razonSocial} a ${plan.nombre}.\n\n` +
      'El precio pasa al de la tabla de tramos (mismo tramo en que está hoy) y queda ' +
      'así también en el CRM y en los meses siguientes.'
    );
    if (!ok) return;
    setCambiandoPlan(it._key);
    try {
      const r = await cambiarPlanCobroApi(user.sessionId, it.cobroId, planId);
      const d = await r.json();
      if (!d?.success) {
        toast({ variant: 'destructive', title: 'No se cambió el plan', description: d?.message || 'Intenta de nuevo.' });
        return;
      }
      // El precio nuevo es el pactado de ahora en adelante: se mueve también el
      // ancla del 20%, o la fila quedaría marcada como «desviada» de un precio
      // que ya no existe.
      setLista(prev => prev.map(x => x._key === it._key
        ? { ...x, plan: d.plan, monto: d.monto, montoPactado: d.monto } : x));
      toast({
        title: `${it.razonSocial}: ${d.plan}`,
        description: `${clp(it.monto)} → ${clp(d.monto)}`
          + (d.tramo ? ` · tramo ${d.tramo}` : '')
          + (d.inferido === false && d.tramo ? ' · el precio anterior era negociado: revisa el tramo' : ''),
      });
    } catch {
      toast({ variant: 'destructive', title: 'Error', description: 'No se pudo cambiar el plan.' });
    } finally {
      setCambiandoPlan(null);
    }
  };

  const editarMontoLista = (k, valor) => {
    const monto = Number(String(valor).replace(/[^\d]/g, '')) || 0;
    setLista(prev => prev.map(it => it._key === k ? { ...it, monto } : it));
    // Cambiar un monto invalida la aprobación anterior: se aprobó otra cifra.
    setAceptaDesvio(false);
  };
  const toggleSel = (k) => setSeleccion(prev => {
    const n = new Set(prev); n.has(k) ? n.delete(k) : n.add(k); return n;
  });
  // Marca / desmarca las emitibles visibles de una sola vez. Las que ya tienen
  // factura del mes quedan fuera del atajo: reemitir es siempre uno a uno.
  const toggleTodas = (visibles) => {
    const emitiblesKeys = visibles
      .filter(it => esEmitible(it) && !yaFacturadoEsteMes(it)).map(it => it._key);
    const todasMarcadas = emitiblesKeys.length > 0 && emitiblesKeys.every(k => seleccion.has(k));
    setSeleccion(prev => {
      const n = new Set(prev);
      if (todasMarcadas) emitiblesKeys.forEach(k => n.delete(k));
      else emitiblesKeys.forEach(k => n.add(k));
      return n;
    });
  };
  const ordenarPor = (campo) => setOrden(prev => ({ campo, dir: prev.campo === campo && prev.dir === 'asc' ? 'desc' : 'asc' }));

  // SONDEA EL PROGRESO DEL ROBOT HASTA QUE TERMINA.
  //
  // Vive aparte de `facturarMasivo` porque se usa desde dos lados: al lanzar el
  // lote y al volver a la pantalla con una emisión ya en curso. Estaba embebido
  // en el lanzamiento, así que la única forma de ver el avance era no moverse
  // de la pestaña.
  //
  // `enviadas` sirve para el resumen final. Al reengancharse no se conoce
  // (la pantalla no lanzó el lote), y se usa el total que reporta el robot.
  const seguirProgreso = (enviadas) => {
    if (pollRef.current) clearInterval(pollRef.current);
    let vistoActivo = false;
    let ticks = 0;

    const finalizar = async (p) => {
      clearInterval(pollRef.current);
      pollRef.current = null;
      let vinc = '';
      try {
        const vr = await vincularFoliosApi(user.sessionId);
        const vd = await vr.json();
        vinc = vd?.message || '';
      } catch { /* la vinculación se puede reintentar luego */ }
      const detalle = Array.isArray(p?.resultados) ? p.resultados : [];
      const exitos = p?.exitos ?? detalle.filter(r => r.estado === 'exito').length;
      const errores = p?.errores ?? detalle.filter(r => r.estado === 'error').length;
      const total = enviadas || p?.total || (exitos + errores);

      // El robot corta el lote cuando el SII deja de aceptar el ingreso; hay que
      // decirlo, si no parece que "terminó" con la mitad de las facturas.
      if (p?.detenidoPorSii) {
        toast({
          variant: 'destructive',
          title: '🛑 El SII cortó la sesión',
          description: p.motivoDetencion || 'Se detuvo la emisión. Las facturas ya emitidas quedaron registradas; retoma con las que faltan.',
        });
      }

      setResultado({
        enviadas: total, exitos, errores,
        noProcesadas: Math.max(0, total - exitos - errores),
        detalle, vinc,
        detenidoPorSii: Boolean(p?.detenidoPorSii),
        motivoDetencion: p?.motivoDetencion || '',
      });
      setFacturando(false);
      setProgreso(null);
      cargar();
    };

    pollRef.current = setInterval(async () => {
      ticks++;
      try {
        const pr = await progresoFacturacionApi(user.sessionId);
        const p = await pr.json();
        setProgreso(p);
        if (p?.activo) vistoActivo = true;
        if (vistoActivo && p && p.activo === false) await finalizar(p);
        else if (!vistoActivo && ticks >= 6) await finalizar(p || {});
      } catch { /* reintenta en el próximo ciclo */ }
    }, 3000);
  };

  // Emite el lote con las empresas SELECCIONADAS, y sigue el progreso.
  // Se llama solo tras la confirmación final (setConfirmando).
  const facturarMasivo = async () => {
    const finales = lista
      .filter(it => esEmitible(it) && seleccion.has(it._key))
      .map(({ _key, moraCobros, cobroId, empresaId, rut, razonSocial, plan, monto, correo, folioDelMes,
              servicioDesde, servicioHasta, periodo }) =>
        ({ cobroId, empresaId, rut, razonSocial, plan, monto: Number(monto), correo,
           // Deudor autorizado a mano: sin esta marca el servidor lo saca del lote.
           facturarConDeuda: moraCobros > 0 && autorizadasMora.has(_key),
           // Marcarla equivale a decir «sí, emítele una segunda de este mes»: el
           // robot descarta por defecto a quien ya tiene factura del período.
           reemitir: Boolean(folioDelMes),
           // EL MES QUE VA A DECIR LA FACTURA · 24-09-2026
           //
           // Tiene que viajar en la lista revisada. El backend usa lo que manda
           // el navegador cuando viene `facturas` en el body, y solo arma la
           // lista desde la base cuando no viene: sin estos tres campos, emitir
           // desde la previsualización —que es el camino normal— perdía el
           // periodo de servicio y la glosa volvía al mes de hoy.
           servicioDesde, servicioHasta, periodo }));
    if (finales.length === 0) {
      return toast({ variant: 'destructive', title: 'Nada que emitir', description: 'No hay empresas seleccionadas con monto válido.' });
    }
    const enviadas = finales.length;
    setConfirmando(false);
    setShowConfirm(false);
    setFacturando(true);
    setProgreso(null);
    try {
      const res = await facturarMasivoApi(user.sessionId, finales, periodo, mesPago);
      const d = await res.json();
      if (!d?.success) {
        toast({ variant: 'destructive', title: 'No se pudo iniciar', description: d?.message || 'El robot está ocupado.' });
        setFacturando(false);
        return;
      }
      toast({ title: '🚀 Facturación masiva iniciada', description: d.message });

      // La pantalla manda la lista que tenía cargada. Si mientras tanto se creó un
      // cobro nuevo, queda fuera del lote sin que nadie se entere (le pasó a VIMAGU
      // TRUCKS dos veces el 2026-07-28). El backend los detecta y los devuelve.
      if (Array.isArray(d.noIncluidas) && d.noIncluidas.length > 0) {
        toast({
          variant: 'destructive',
          title: `⚠️ ${d.noIncluidas.length} cobro(s) quedaron fuera`,
          description: `${d.noIncluidas.join(', ')}. Se crearon después de abrir esta pantalla: refresca y factúralos aparte.`,
        });
      }

      // El seguimiento vive en `seguirProgreso`, que también se usa al volver a
      // la pantalla con un lote ya corriendo.
      seguirProgreso(enviadas);
    } catch {
      toast({ variant: 'destructive', title: 'Error', description: 'No se pudo iniciar la facturación masiva.' });
      setFacturando(false);
    }
  };

  const marcar = async (cobro, estado) => {
    // REVERTIR CON MOTIVO (27-10-2026): deshacer un pago registrado pide por qué.
    let motivo;
    if (cobro.estado === 'PAGADA' && estado !== 'PAGADA') {
      motivo = window.prompt(`¿Por qué se revierte el pago de la factura ${cobro.folio || ''} de ${cobro.razonSocial}?\n(queda en la bitácora y en el seguimiento del cliente)`);
      if (motivo === null) return;
      if (motivo.trim().length < 5) {
        return toast({ variant: 'destructive', title: 'Falta el motivo', description: 'Escribe por qué se revierte (al menos 5 letras).' });
      }
    }
    try {
      const res = await cambiarEstadoCobroApi(user.sessionId, cobro.id, estado, motivo?.trim());
      const d = await res.json();
      if (d?.success) {
        if (d.correccion) {
          toast({
            title: d.correccion.enviado ? 'Se le avisó al cliente' : 'No se pudo avisar al cliente',
            description: d.correccion.enviado
              ? `Le habíamos dicho que su pago estaba registrado: se le mandó la corrección a ${d.correccion.para}.`
              : `Le habíamos dicho que su pago estaba registrado y la corrección no salió (${d.correccion.motivo}). Avísale tú.`,
            ...(d.correccion.enviado ? {} : { variant: 'destructive' }),
          });
        }
        setCobros(prev => prev.map(c => c.id === cobro.id ? { ...c, estado, vencido: false } : c));
        cargar();
      } else {
        toast({ variant: 'destructive', title: 'Error', description: d?.message || 'No se pudo actualizar.' });
      }
    } catch {
      toast({ variant: 'destructive', title: 'Error', description: 'No se pudo actualizar el cobro.' });
    }
  };

  // Corrige el monto a mano (excepciones negociadas / planes sin precio)
  const guardarMonto = async (cobro) => {
    const monto = Number(String(montoTmp).replace(/[^\d]/g, ''));
    setEditando(null);
    if (!Number.isFinite(monto) || monto === cobro.montoEsperado) return;
    try {
      const res = await editarMontoCobroApi(user.sessionId, cobro.id, monto);
      const d = await res.json();
      if (d?.success) {
        setCobros(prev => prev.map(c => c.id === cobro.id ? { ...c, montoEsperado: monto } : c));
        toast({ title: '✅ Monto actualizado', description: `${cobro.razonSocial}: ${clp(monto)}` });
        cargar();
      } else {
        toast({ variant: 'destructive', title: 'Error', description: d?.message || 'No se pudo guardar.' });
      }
    } catch {
      toast({ variant: 'destructive', title: 'Error', description: 'No se pudo guardar el monto.' });
    }
  };

  // Orden de compra, crédito/débito y fecha. Solo viaja lo que cambió: el
  // endpoint deja intacto lo que no recibe.
  // La forma de pago predeterminada de la organización (se marca en el panel).
  const guardarFormaDefault = async (formaPago) => {
    try {
      const res = await guardarFormaPagoDefaultApi(user.sessionId, formaPago);
      const d = await res.json();
      if (d?.success) {
        setResumen(prev => prev ? { ...prev, formaPagoDefault: d.formaPagoDefault } : prev);
        toast({ title: '✅ Predeterminada guardada',
                description: `${formaPago === 'credito' ? 'Crédito' : 'Débito'} vendrá marcada en los cobros abiertos.` });
      } else {
        toast({ variant: 'destructive', title: 'No se guardó la predeterminada', description: d?.message || '' });
      }
    } catch {
      toast({ variant: 'destructive', title: 'Error', description: 'No se pudo guardar la predeterminada.' });
    }
  };

  const guardarDatosFacturacion = async (cobro, datos) => {
    try {
      const res = await editarDatosFacturacionApi(user.sessionId, cobro.id, datos);
      const d = await res.json();
      if (d?.success) {
        setCobros(prev => prev.map(c => c.id === cobro.id ? {
          ...c,
          ordenCompra: d.cobro?.orden_compra || '',
          formaPago: d.cobro?.forma_pago || null,
          fechaFacturacion: d.cobro?.fecha_facturacion || null,
          // Sin esto la fila seguiría mostrando el periodo viejo hasta recargar,
          // y quien acaba de corregirlo creería que no se guardó.
          servicioDesde: d.cobro?.servicio_desde || null,
          servicioHasta: d.cobro?.servicio_hasta || null,
        } : c));
        setDatosDe(null);
        toast({ title: '✅ Datos guardados', description: cobro.razonSocial });
      } else {
        // El mensaje del servidor explica POR QUÉ —la regla del día 9, por
        // ejemplo—, así que se muestra tal cual en vez de un texto genérico.
        toast({ variant: 'destructive', title: 'No se pudo guardar',
                description: d?.message || 'Revisa los datos.' });
      }
    } catch {
      toast({ variant: 'destructive', title: 'Error', description: 'No se pudieron guardar los datos.' });
    }
  };

  // CANDIDATOS A SUSPENDER · 27-10-2026: dos o más facturas vencidas, o una con
  // más de 60 días (src/lib/cobranza.js). Solo se ve completo en «Vencidas»,
  // que es la vista que trae la mora de todos los meses.
  const candidatosSuspender = useMemo(() => {
    const m = new Map();
    for (const g of agruparPorEmpresa(cobros.filter(c => c.vencido), hoyChile())) {
      const motivo = motivoSuspension(g);
      if (motivo) m.set(g.empresaId, motivo);
    }
    return m;
  }, [cobros]);

  // Agrupar, tramos y «a suspender» son de Vencidas: sus controles solo se ven
  // ahí. Al cambiar de pestaña seguían aplicados sin que nada lo dijera.
  const agrupado = agrupar && filtro === 'VENCIDOS';
  const filtrados = useMemo(() => {
    // El RUT se compara sin puntos ni guion: quien busca escribe "12345678" o
    // "12.345.678-9" indistintamente y ambas formas tienen que encontrar la fila.
    const term = busqueda.trim().toLowerCase();
    const termRut = term.replace(/[.\-\s]/g, '');
    // Lo encontrado por folio en otros meses se suma sin repetir lo que ya está.
    const ids = new Set(cobros.map(c => c.id));
    const conFolio = cobrosPorFolio.length
      ? [...cobros, ...cobrosPorFolio.filter(c => !ids.has(c.id))]
      : cobros;
    // Las facturas sin cobro no se mezclan con las del mes salvo que se busquen
    // o se esté mirando justo eso.
    const base = filtro === 'SIN_COBRO' || filtro === 'CORREO' || (filtro === 'TODOS' && term)
      ? [...conFolio, ...sinCobrosMes] : conFolio;
    // Varios folios («1576, 1580»): cada uno tiene que calzar exacto.
    const folios = folioBuscado ? folioBuscado.split(',') : null;
    // BUSCAR POR MONTO (27-10-2026): «107.100» o «$107100» encuentra la fila
    // por su neto, su total con IVA o lo que falta. Desde 4 dígitos, para que
    // un «12» no traiga media lista.
    const termMonto = /^\$?\s*[\d.]+$/.test(term) ? term.replace(/\D/g, '') : '';
    const porMonto = termMonto.length >= 4 ? Number(termMonto) : null;
    const lista = base.filter(c => {
      // Se busca por empresa, RUT, folio, monto, correo y por las personas
      // asociadas (representante legal, contacto o tercero): en la práctica uno
      // se acuerda del nombre de quien atiende, no siempre de la razón social.
      const personas = (c.personas || [])
        .map(p => `${p?.nombre || ''} ${p?.cargo || ''} ${p?.correo || ''}`).join(' ');
      const heno = `${c.razonSocial || ''} ${c.correo || ''} ${c.nombreRep || ''} ${personas}`.toLowerCase();
      const matchTexto = !term
        || heno.includes(term)
        || (folios ? folios.includes(String(c.folio || '').trim()) : (!!c.folio && String(c.folio).includes(term)))
        || (porMonto !== null && [c.montoEsperado, c.montoBruto, c.falta, c.montoFacturado].some(v => Math.round(Number(v) || 0) === porMonto))
        || (!!termRut && String(c.rut || '').replace(/[.\-\s]/g, '').toLowerCase().includes(termRut));
      if (!matchTexto) return false;
      // Filtros de la línea de abajo: plan, responsable, tramo de mora,
      // candidatos a suspender y promesas abiertas.
      if (filtroPlan && c.plan !== filtroPlan) return false;
      if (filtroResp && (gestion[c.empresaId]?.responsable || 'Sin responsable') !== filtroResp) return false;
      if (filtro === 'VENCIDOS' && filtroTramo && tramoDe(diasDeAtraso(c, hoyChile())) !== filtroTramo) return false;
      if (filtro === 'VENCIDOS' && soloSuspender && !candidatosSuspender.has(c.empresaId)) return false;
      if (filtro === 'VENCIDOS' && soloSospechosas && !(c.vencido && esMoraSospechosa(c))) return false;
      if (soloPromesas && !gestion[c.empresaId]?.promesa) return false;
      if (filtroEnvio && envioDe(c)?.estado !== filtroEnvio) return false;
      if (filtroMedio && !(filtroMedio === 'sin' ? c.estado === 'PAGADA' && !c.medioPago : c.medioPago === filtroMedio)) return false;
      if (filtroCorreo && correoValido(c.correo) !== (filtroCorreo === 'con')) return false;
      if (filtro === 'TODOS') return true;
      if (filtro === 'VENCIDOS') return c.vencido;
      // «Por emitir» es lo que de verdad falta emitir: sin los de $0, igual
      // que la tarjeta. Esos tienen su propio filtro, desde la línea de abajo.
      if (filtro === 'POR_EMITIR') return c.estado === 'POR_EMITIR' && !noSeFactura(c);
      if (filtro === 'EN_CERO') return noSeFactura(c);
      if (filtro === 'EN_PLAZO') return enPlazo(c);
      if (filtro === 'CORREO') return correoConProblema(c);
      if (filtro === 'SIN_COBRO') return c.sinCobro === true;
      if (filtro === 'SIN_FACTURA') return pagadaSinFactura(c);
      return c.estado === filtro;
    });
    // ORDENAR POR COLUMNA (27-10-2026). Sin columna elegida, el orden del
    // servidor (razón social). Agrupado por cliente, el que más debe arriba.
    const { campo, dir } = ordenTabla;
    const valor = (c) => campo === 'atraso' ? diasDeAtraso(c, hoyChile())
      : campo === 'vence' ? String(c.fechaVencimiento || '')
      : campo === 'folio' ? Number(c.folio) || 0
      : campo === 'razonSocial' ? String(c.razonSocial || '').toLowerCase()
      : Number(c[campo]) || 0;
    const ordenada = campo ? [...lista].sort((a, b) => {
      const va = valor(a), vb = valor(b);
      const r = typeof va === 'string' ? va.localeCompare(vb) : va - vb;
      return dir === 'asc' ? r : -r;
    }) : lista;
    if (!agrupado) return ordenada;
    const deuda = {};
    for (const c of ordenada) deuda[c.empresaId] = (deuda[c.empresaId] || 0) + (Number(c.falta) || 0);
    return [...ordenada].sort((a, b) => (deuda[b.empresaId] - deuda[a.empresaId])
      || String(a.razonSocial).localeCompare(String(b.razonSocial)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cobros, cobrosPorFolio, filtro, busqueda, filtroPlan, filtroResp, filtroTramo, soloSuspender, soloSospechosas, soloPromesas,
      ordenTabla, agrupado, gestion, candidatosSuspender, sinCobrosMes, filtroEnvio, filtroMedio, filtroCorreo]);

  // Los tramos de la mora y las promesas de pago que vencieron sin pago.
  const tramos = useMemo(() => resumenTramos(cobros, hoyChile()), [cobros]);
  const promesasVencidas = useMemo(() => Object.values(gestion)
    .filter(g => g.promesa && estadoPromesa({ promesaFecha: g.promesa.fecha, promesaEstado: 'pendiente' }, hoyChile()) === 'vencida').length,
  [gestion]);
  const nPromesas = useMemo(() => Object.values(gestion).filter(g => g.promesa).length, [gestion]);
  // Las acciones van SOLO a lo marcado que se ve: con un filtro puesto no se le
  // escribe a una fila escondida.
  const marcadosLista = filtrados.filter(c => marcados.has(c.id));
  const aptas = {
    pagar: marcadosLista.filter(c => c.estado === 'PENDIENTE_PAGO' || c.estado === 'PENDIENTE_RECIBO'),
    recordar: marcadosLista.filter(c => c.estado === 'PENDIENTE_PAGO' && c.folio),
    suspender: marcadosLista.filter(c => c.vencido && c.folio),
    enviar: marcadosLista.filter(puedeEnviarFactura),
  };
  // Atajos para marcar, sobre lo que se ve.
  const atajos = [
    { label: 'vencidas', filas: filtrados.filter(c => c.vencido) },
    { label: 'en plazo', filas: filtrados.filter(enPlazo) },
    // Las pagadas no entran al atajo: si hay que mandarles la factura, se marca a mano.
    { label: 'con correo pendiente', filas: filtrados.filter(c => correoConProblema(c) && c.estado !== 'PAGADA') },
  ].filter(a => a.filas.length);
  const marcarFilas = (filas) => setMarcados(new Set(filas.map(c => c.id)));
  const toggleMarcado = (id) => setMarcados(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const todosMarcados = filtrados.length > 0 && filtrados.every(c => marcados.has(c.id));
  const marcarTodos = () => setMarcados(todosMarcados ? new Set() : new Set(filtrados.map(c => c.id)));
  const ordenarTabla = (campo) => setOrdenTabla(prev => ({ campo, dir: prev.campo === campo && prev.dir === 'asc' ? 'desc' : 'asc' }));
  const mediosDisponibles = useMemo(() => [...new Set(cobros.map(c => c.medioPago).filter(Boolean))].sort(), [cobros]);
  const nFiltros = [filtroPlan, filtroResp, filtroEnvio, filtroMedio, filtroCorreo].filter(Boolean).length;
  const limpiarFiltros = () => {
    setFiltroPlan(''); setFiltroResp(''); setFiltroEnvio(''); setFiltroMedio(''); setFiltroCorreo('');
    setBusqueda(''); setFiltroTramo(''); setSoloSuspender(false); setSoloSospechosas(false); setSoloPromesas(false);
  };
  const planesDisponibles = useMemo(() => [...new Set(cobros.map(c => c.plan).filter(Boolean))].sort(), [cobros]);
  const responsables = useMemo(() => [...new Set(Object.values(gestion).map(g => g.responsable || 'Sin responsable'))].sort(), [gestion]);

  // Deja anotado en el seguimiento lo que se hizo desde la fila.
  const anotarGestion = async (c, tipo, texto) => {
    try {
      await registrarGestionApi(user.sessionId, { empresaId: c.empresaId, cobroId: c.id, tipo, texto });
      getResumenGestionApi(user.sessionId).then(r => r.json())
        .then(d => { if (d?.success) setGestion(d.porEmpresa || {}); }).catch(() => {});
    } catch { /* la acción ya se hizo; el seguimiento es lo de menos */ }
  };

  // RECORDATORIO Y AVISO DE SUSPENSIÓN: solo a estas facturas. Cómo sale (cuenta
  // atrás o ventana con la lista) lo decide useCorreosCobranza.
  const recordatorioCorreo = async (lista, tipo = 'recordatorio') => {
    const conFolio = lista.filter(c => c.estado === 'PENDIENTE_PAGO' && c.folio && (tipo !== 'suspension' || c.vencido));
    if (!conFolio.length) {
      return toast({ title: tipo === 'suspension' ? 'Nadie a quien avisar' : 'Nada que recordar',
        description: tipo === 'suspension' ? 'El aviso de suspensión es solo para facturas vencidas.' : 'Solo se recuerdan facturas emitidas y pendientes de pago.' });
    }
    // LO QUE HAY QUE SABER ANTES DE ENVIAR · 23-11-2026
    // Las facturas de octubre recibieron 5 recordatorios en noviembre, entre
    // ellas las «¿ya pagó?». La ventana lo dice antes.
    const dudosas = conFolio.filter(c => c.vencido && esMoraSospechosa(c));
    const hace7 = Date.now() - 7 * 86400000;
    const recientes = new Set(conFolio.filter(c => {
      const u = gestion[c.empresaId]?.ultimo;
      return u?.tipo === 'correo' && new Date(u.fecha).getTime() >= hace7;
    }).map(c => c.empresaId)).size;
    const avisos = [
      dudosas.length ? `${dudosas.length} ${dudosas.length === 1 ? 'tiene' : 'tienen'} la marca «¿ya pagó?»: quizá pagaron y falta registrarlo.` : '',
      recientes ? `A ${recientes} ${recientes === 1 ? 'cliente se le' : 'clientes se les'} escribió en los últimos 7 días.` : '',
    ].filter(Boolean);
    // El seguimiento lo anota el servidor por cada correo que SALE (23-11-2026).
    await correos.enviarAviso(tipo, conFolio, avisos);
  };

  // UN PAGO PARA VARIAS FACTURAS: marca pagadas las seleccionadas con el mismo
  // medio y fecha. Se hace una por una con el mismo endpoint de «Marcar
  // pagada», así cada factura deja su línea en la bitácora.
  const pagarMarcadas = async () => {
    const lista = marcadosLista.filter(c => c.estado === 'PENDIENTE_PAGO' || c.estado === 'PENDIENTE_RECIBO');
    if (!lista.length) return toast({ title: 'Nada que marcar', description: 'Ninguna de las seleccionadas está pendiente de pago.' });
    setTrabajandoMasivo(true);
    const fallas = [];
    for (const c of lista) {
      try {
        const r = await pagarCobroApi(user.sessionId, c.id, { medio: pagoMasivo.medio, fecha: pagoMasivo.fecha, nota: pagoMasivo.nota || null });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d?.success) fallas.push(`${c.folio || c.razonSocial}: ${d?.message || r.status}`);
      } catch (e) { fallas.push(`${c.folio || c.razonSocial}: ${e.message}`); }
    }
    setTrabajandoMasivo(false);
    setPagoMasivo(null);
    setMarcados(new Set());
    toast(fallas.length
      ? { variant: 'destructive', title: `${lista.length - fallas.length} de ${lista.length} quedaron pagadas`, description: fallas.join(' · ') }
      : { title: `${lista.length} factura(s) marcadas pagadas` });
    cargar();
  };

  // ¿LA LISTA MEZCLA MESES? · 24-09-2026
  //
  // «que me salgan todos los pendientes de pago, me va a salir el periodo, los
  //  folios» (Felipe, 23-09-2026).
  //
  // El periodo se muestra arriba, en el selector de mes, y con una lista de UN
  // mes eso alcanza. Pero el filtro de vencidos pide la mora COMPLETA —mirar
  // `cargar`: manda { vencidos: true } sin acotar al periodo— y entonces el
  // encabezado dice «septiembre de 2026» mientras abajo conviven cobros de
  // once meses distintos. Dos filas de la misma empresa por dos meses se ven
  // idénticas salvo por el folio. ROVIRA tiene ocho cobros en ocho periodos.
  //
  // Se calcula sobre lo que de verdad quedó en pantalla y no sobre el nombre
  // del filtro: si mañana otro filtro trae varios meses, la columna aparece
  // sola. Y si la mora resulta ser toda del mismo mes, no se muestra de más.
  const variosMeses = useMemo(() => {
    const meses = new Set(filtrados.map(c => String(c.periodo || '').slice(0, 7)));
    meses.delete('');
    // Buscando un folio de OTRO mes (01-12-2026): una sola fila de agosto con
    // «Servicio septiembre» arriba hacía creer que el selector no servía. Si lo
    // que se ve no es del mes elegido, la columna del período tiene que estar.
    if (folioBuscado && [...meses].some(m => m !== periodo)) return true;
    return meses.size > 1;
  }, [filtrados, folioBuscado, periodo]);

  // CUÁNTAS HAY EN CADA PESTAÑA. Del mes elegido, salvo «Vencidas», que suma
  // todos los meses. Mirando las vencidas sin haber cargado el mes, se usa el
  // resumen del servidor.
  const conteo = useMemo(() => {
    const mes = cobrosMes.periodo === periodo ? cobrosMes.lista : null;
    const n = (f, resp) => (mes ? mes.filter(f).length : resp);
    const deEstado = (e) => (c) => c.estado === e;
    return {
      TODOS: mes?.length,
      POR_EMITIR: n(c => c.estado === 'POR_EMITIR' && !noSeFactura(c), resumen?.porEmitir),
      PENDIENTE_PAGO: n(deEstado('PENDIENTE_PAGO'), resumen?.pendientePago),
      EN_PLAZO: n(enPlazo),
      VENCIDOS: resumen?.vencidos,
      PENDIENTE_RECIBO: n(deEstado('PENDIENTE_RECIBO'), resumen?.pendienteRecibo),
      PAGADA: n(deEstado('PAGADA'), resumen?.pagada),
      ANULADA: n(deEstado('ANULADA'), resumen?.anuladas),
      EN_CERO: n(noSeFactura, resumen?.enCero),
      CORREO: mes ? mes.filter(correoConProblema).length + sinCobrosMes.filter(correoConProblema).length : undefined,
      SIN_COBRO: sinCobrosMes.length,
      SIN_FACTURA: n(pagadaSinFactura, resumen?.pagadasSinFactura),
    };
  }, [cobrosMes, periodo, resumen, sinCobrosMes]);

  const montoDe = {
    POR_EMITIR: resumen?.porEmitir > 0 ? `${clp(resumen.montoPorEmitir)} neto` : '',
    PENDIENTE_PAGO: resumen?.pendientePago > 0 ? `${clp(resumen?.cobranza?.falta)} c/IVA` : '',
    VENCIDOS: resumen?.vencidos > 0 ? `${clp(resumen.faltaVencida ?? resumen.montoVencido)} c/IVA` : '',
  };
  // Primero lo que falta, después lo pagado y todo lo demás (Felipe, 30-11-2026).
  // Las de abajo aparecen solo si hay alguna: vacías eran ruido.
  const FILTROS = [
    { id: 'POR_EMITIR', label: 'Por emitir' },
    { id: 'PENDIENTE_PAGO', label: 'Por cobrar' },
    { id: 'VENCIDOS', label: 'Vencidas', title: 'Las vencidas de todos los meses, no solo del elegido' },
    { id: 'PAGADA', label: 'Pagadas' },
    { id: 'TODOS', label: 'Todas' },
    { id: 'CORREO', label: 'Correo con problema', title: 'La factura no le llegó al cliente: falló el envío o nunca se mandó' },
    ...[
      { id: 'EN_PLAZO', label: 'En plazo', oculta: conteo.EN_PLAZO === conteo.PENDIENTE_PAGO },
      { id: 'PENDIENTE_RECIBO', label: 'Pend. recibo' },
      { id: 'ANULADA', label: 'Anuladas' },
      { id: 'EN_CERO', label: 'No se facturan' },
      { id: 'SIN_FACTURA', label: 'Sin factura', title: 'Pagaron y todavía no se les hace la factura' },
      { id: 'SIN_COBRO', label: 'Sin cobro', title: 'Facturas emitidas este mes que no tienen un cobro que las siga' },
    ].filter(f => filtro === f.id || (conteo[f.id] > 0 && !f.oculta)),
  ];

  // Lo que realmente se emitiría en la facturación masiva.
  //
  // El conteo (`n`) viene del backend, que es el único que sabe qué clientes están
  // en mora —eso se calcula sobre TODOS los períodos, y esta pantalla solo tiene
  // cargado el mes elegido—. Calculado acá, el botón prometía facturas que después
  // el servidor no emitía.
  //
  // `sinPrecio` sí sale de la lista local: son los del mes sin plan ni precio
  // negociado. No es un detalle menor, es plata que no se cobra.
  const porEmitir = useMemo(() => {
    const todos = cobros.filter(c => c.estado === 'POR_EMITIR');
    return {
      n: resumen?.facturables ?? todos.filter(c => c.montoEsperado > 0).length,
      sinPrecio: todos.filter(c => !(c.montoEsperado > 0)),
    };
  }, [cobros, resumen?.facturables]);

  // Lista visible en el modal: filtrada por búsqueda y ordenada por la columna elegida
  const listaVisible = useMemo(() => {
    const t = buscarModal.trim().toLowerCase();
    const arr = lista.filter(it =>
      !t || String(it.razonSocial || '').toLowerCase().includes(t) || String(it.rut || '').toLowerCase().includes(t));
    const { campo, dir } = orden;
    return [...arr].sort((a, b) => {
      // Lo que requiere una decisión va primero: los deudores y los que no se
      // pueden emitir. Ordenados solo por nombre quedaban repartidos entre 100
      // filas y había que ir a buscarlos, aunque el aviso dijera que existían.
      const pesoA = a.moraCobros > 0 ? 0 : (!a.rut || Number(a.monto) <= 0 ? 1 : 2);
      const pesoB = b.moraCobros > 0 ? 0 : (!b.rut || Number(b.monto) <= 0 ? 1 : 2);
      if (pesoA !== pesoB) return pesoA - pesoB;

      if (campo === 'monto' || campo === 'moraMonto') {
        const va = Number(a[campo]) || 0, vb = Number(b[campo]) || 0;
        return dir === 'asc' ? va - vb : vb - va;
      }
      const va = String(a[campo] || '').toLowerCase(), vb = String(b[campo] || '').toLowerCase();
      return dir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va);
    });
  }, [lista, buscarModal, orden]);

  // Resumen de selección (para las cifras del modal)
  const seleccionadas = lista.filter(it => esEmitible(it) && seleccion.has(it._key));
  // Montos que se apartan de lo pactado y correos que faltan: las dos cosas que
  // hay que mirar ANTES de emitir, porque después la factura ya está en el SII.
  const desviadas = seleccionadas.filter(it => desvio(it) !== null);
  const sinCorreo = seleccionadas.filter(it => !it.correo);
  // Clientes a los que se les emitirá una segunda factura del mismo mes
  const segundaFactura = seleccionadas.filter(yaFacturadoEsteMes);
  const totalSel = seleccionadas.reduce((s, it) => s + Number(it.monto), 0);
  const nOmitidas = lista.length - seleccionadas.length;
  // ¿Están todas las emitibles visibles marcadas? (para el check "seleccionar todas")
  const emitiblesVisibles = listaVisible.filter(it => esEmitible(it) && !yaFacturadoEsteMes(it));
  const todasVisiblesMarcadas = emitiblesVisibles.length > 0 && emitiblesVisibles.every(it => seleccion.has(it._key));

  // CON UNA EMPRESA CLIENTE ELEGIDA, SUS COBROS · 30-11-2026
  // Tarea «COBRANZA · Al entrar como empresa cliente, ver SUS cobros»: con AMIL
  // SPA elegida arriba la pantalla mostraba los 103 cobros de la oficina. El Cobro
  // del Mes es la cobranza de la oficina a sus clientes; una empresa cliente no
  // tiene cobranza propia en Octopus, así que se dice eso en vez de mostrar la
  // cartera ajena (MR PASTA, que no cobra a nadie, ve «sin información»).
  if (empresaElegida && empresaElegida.esPrincipal !== true) {
    return (
      <div className="flex flex-1 items-center justify-center p-8" data-testid="cobros-sin-informacion">
        <div className="max-w-md rounded-xl border border-[#efe8dd] bg-white p-6 text-center">
          <p className="text-sm font-semibold text-slate-900">Sin información de cobranza para {empresaElegida.razonSocial || empresaElegida.razon_social || 'esta empresa'}</p>
          <p className="mt-2 text-xs text-slate-500">
            Cobranza es lo que la oficina les cobra a sus clientes. Esta empresa no tiene cobros propios registrados en Octopus.
            Para ver la cobranza de la oficina, elige la empresa principal arriba (o «Todas las empresas»).
          </p>
        </div>
      </div>
    );
  }

  // El pago de una factura que se abre desde «Hoy»: puede no estar en la lista.
  const abrirPago = async (cobroId) => {
    const enLista = [...cobros, ...cobrosMes.lista].find(c => c.id === cobroId);
    if (enLista) return setPagarDe(enLista);
    try {
      const d = await (await getCobrosApi(user.sessionId, { vencidos: true })).json();
      const c = (d?.cobros || []).find(x => x.id === cobroId);
      if (c) return setPagarDe(c);
    } catch { /* se avisa abajo */ }
    return toast({ variant: 'destructive', title: 'No se encontró la factura', description: 'Puede que ya esté pagada: actualiza la lista.' });
  };
  // Un WhatsApp por cliente, con TODAS sus facturas vencidas (o la de la fila si no hay otras).
  const facturasPorEscribir = (c) => {
    const suyas = [...new Map([...cobros, ...cobrosMes.lista].filter(x => x.empresaId === c.empresaId && x.estado === 'PENDIENTE_PAGO' && x.folio && (x.vencido || x.id === c.id)).map(x => [x.id, x])).values()];
    return suyas.length ? suyas : [c];
  };
  const cobrado = resumen?.cobranza || {};
  const avance = cobrado.emitidoBruto > 0 ? Math.round(Math.min(100, (cobrado.pagado / cobrado.emitidoBruto) * 100)) : null;
  const pestanasVista = (
    <div className="flex items-center gap-1 flex-shrink-0" role="tablist" aria-label="Vistas de Cobranza">
      {[['facturas', 'Facturas'], ['hoy', 'Hoy'], ['control', 'Control']].map(([v, t]) => (
        <button key={v} role="tab" aria-selected={vista === v} onClick={() => setVista(v)}
          className={`px-3 py-1.5 rounded-lg text-[13px] ${vista === v ? 'bg-emerald-50 text-emerald-900 font-semibold' : 'text-slate-600 hover:bg-slate-50'}`}>
          {t}{v === 'hoy' && nHoy > 0 ? <span className="ml-1.5 text-xs tabular-nums text-slate-500">{nHoy}</span> : null}
        </button>
      ))}
    </div>
  );
  if (vista !== 'facturas') {
    return (
      <div className="flex flex-col gap-2 h-full min-h-0">
        {pestanasVista}
        <div className="flex-1 min-h-0">
          {vista === 'hoy'
            ? <CobranzaHoy sessionId={user.sessionId} usuarioId={user.id} onFicha={setFichaDe} onPagar={abrirPago} onCuenta={setNHoy} />
            : <CobranzaControl sessionId={user.sessionId} soloCobranza={soloCobranza} onFicha={setFichaDe} />}
        </div>
        {fichaDe && <FichaCobranza key={fichaDe} empresaId={fichaDe} sessionId={user.sessionId} soloCobranza={soloCobranza} onCambio={cargar} onCerrar={() => setFichaDe(null)} />}
        {pagarDe && <RegistrarPagoCobro key={pagarDe.id} cobro={pagarDe} sessionId={user.sessionId} onListo={() => cargar()} onCerrar={() => setPagarDe(null)} />}
      </div>
    );
  }

  return (
    // Ocupa el alto del panel: la tabla se estira hasta el pie y hace scroll ella
    // misma cuando hay más filas de las que caben. Dejarla con alto natural sacaba
    // el pie fuera de la ventana con 100 filas; con `max-h` fijo en vh se cortaba
    // a media fila. El vacío con pocas filas se resuelve en la tabla, no acá.
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
      className="flex flex-col gap-2 h-full min-h-0">

      {/* Sin título propio: el contenedor (Facturacion.jsx) ya rotula la pestaña
          como «Cobranza», y repetirlo acá gastaba dos líneas para decir lo
          mismo. El aviso de cuándo toca facturar se movió junto al selector de mes.

          Cifras del mes: la de vencidos filtra al hacer clic, que es lo que uno
          quiere hacer apenas la ve; antes había un banner que explicaba dónde
          estaba el filtro en vez de llevarte a él. */}
      {/* ① LAS VISTAS, QUÉ MES SE MIRA y el trabajo del mes, en una sola línea (22-12-2026) */}
      <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
        {pestanasVista}
        <span className="hidden md:block h-5 w-px bg-[#efe8dd] mx-1" aria-hidden="true" />
        <div className="flex items-center bg-white border border-[#efe8dd] rounded-lg overflow-hidden flex-shrink-0">
          <button onClick={() => setPeriodo(mesRelativo(periodo, -1))}
            aria-label="Mes anterior"
            className="px-2 py-1.5 text-slate-400 hover:text-slate-800 hover:bg-slate-50 transition-colors">
            <ChevronLeft size={14} />
          </button>
          {/* Es el MES DEL SERVICIO, no el de emisión: la factura de septiembre
              que se emite en octubre vive acá, en septiembre. Desplegable para
              saltar a octubre sin apretar la flecha dos veces. */}
          <label className="flex items-center text-xs text-slate-700" title="Mes del servicio que se cobra (no la fecha de emisión ni de envío)">
            <span className="text-slate-400 pl-1">Servicio</span>
            <select value={periodo} onChange={(e) => setPeriodo(e.target.value)} aria-label="Mes del servicio"
              className="bg-transparent py-1.5 pl-1 pr-1 font-medium text-slate-800 focus:outline-none cursor-pointer">
              {[...new Set([...Array.from({ length: 18 }, (_, i) => mesRelativo(mesActual(), -i)), periodo])].map(m => (
                <option key={m} value={m}>{new Date(`${m}-02`).toLocaleDateString('es-CL', { month: 'long', year: 'numeric' })}</option>
              ))}
            </select>
          </label>
          <button onClick={() => setPeriodo(mesRelativo(periodo, 1))}
            disabled={periodo >= mesActual()}
            aria-label="Mes siguiente"
            className="px-2 py-1.5 text-slate-400 hover:text-slate-800 hover:bg-slate-50 transition-colors disabled:opacity-30 disabled:hover:bg-transparent">
            <ChevronRight size={14} />
          </button>
        </div>
        {periodo !== mesActual() && (
          <button onClick={() => setPeriodo(mesActual())}
            className="text-xs text-slate-500 hover:text-slate-900 underline decoration-dotted underline-offset-2 flex-shrink-0">
            Mes actual
          </button>
        )}
        {/* LAS TRES FECHAS, EN UNA LÍNEA · 30-11-2026. Regla del ciclo: el servicio
            de un mes se factura a fin de ese mes (o a inicios del siguiente) y
            vence el 5 del mes siguiente. */}
        <span className="hidden min-[1500px]:inline text-xs text-slate-500 whitespace-nowrap flex-shrink-0"
              title="El servicio de un mes se factura a fin de ese mes (o a inicios del siguiente) y vence el día 5 del mes siguiente.">
          Se emite a fin de mes · vence el 5 de {new Date(`${mesRelativo(periodo, 1)}-02`).toLocaleDateString('es-CL', { month: 'long' })}
        </span>
        <FacturasFueraDeCiclo sessionId={user.sessionId} />
        <div className="ml-auto flex items-center gap-2 flex-wrap">
          {/* LO QUE ESTÁ SALIENDO: se ve aunque se cambie de filtro, y se puede
              deshacer mientras corre la cuenta atrás. */}
          {(correos.cuenta !== null || correos.tanda || correos.reenvioMasivo) && (
            <div role="status" title="Corre en el servidor: puedes seguir trabajando" className="flex items-center gap-2 text-xs text-slate-700 bg-white border border-slate-300 rounded-lg px-3 py-1.5 flex-shrink-0" data-testid="envio-en-curso">
              {correos.cuenta !== null ? <>
                <Mail size={13} className="text-amber-600" /> El recordatorio sale en <b className="tabular-nums">{correos.cuenta}</b> s
                <button onClick={correos.deshacer} className="ml-2 font-medium text-red-700 underline underline-offset-2">Deshacer</button>
              </> : <>
                <Loader2 size={13} className="animate-spin text-slate-400" />
                {correos.tanda
                  ? <>Enviando {correos.tanda.tipo === 'suspension' ? 'avisos de suspensión' : 'recordatorios'}{correos.tanda.total ? <span className="tabular-nums"> · {correos.tanda.actual || 0} de {correos.tanda.total}</span> : ''}</>
                  : 'Enviando facturas con su PDF'}
              </>}
            </div>
          )}
          <button onClick={recargarTodo} disabled={loading} title="Volver a leer pagos y envíos"
            className="flex items-center gap-1.5 bg-white hover:bg-slate-50 border border-[#efe8dd] text-slate-600 px-3 py-1.5 rounded-lg text-xs disabled:opacity-60">
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refrescar
          </button>
          <button onClick={() => setVerHerramientas(v => !v)} aria-expanded={verHerramientas}
            title="Excel, planillas, recordatorios automáticos, enviar por folio y sincronizar"
            className={`flex items-center gap-1.5 border px-3 py-1.5 rounded-lg text-xs ${verHerramientas ? 'bg-slate-100 border-slate-300 text-slate-800' : 'bg-white hover:bg-slate-50 border-[#efe8dd] text-slate-600'}`}>
            <Wrench size={13} /> Herramientas
          </button>
        </div>
      </div>

      {/* Lo que se usa de vez en cuando. Se esconde, no se desmonta: así una
          revisión de Excel abierta no se pierde al plegarlo. */}
      <div className={`${verHerramientas ? 'flex' : 'hidden'} flex-wrap items-center gap-2 flex-shrink-0 rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-2`} data-testid="herramientas">
        <button onClick={() => exportarCobrosExcel(marcadosLista.length ? marcadosLista : filtrados, gestion, `cobranza_${filtro.toLowerCase()}_${periodo}`)}
          disabled={!filtrados.length}
          title={marcadosLista.length ? 'Excel de las filas marcadas' : 'Excel de lo que se ve en la lista, con contacto y teléfono'}
          className="flex items-center gap-1.5 bg-white hover:bg-slate-50 border border-[#efe8dd] text-slate-600 px-3 py-1.5 rounded-lg text-xs disabled:opacity-40">
          <Download size={13} /> Excel{marcadosLista.length ? ` (${marcadosLista.length})` : ''}
        </button>
        {/* El perfil de solo cobranza no factura ni cambia precios (el servidor lo exige). */}
        {!soloCobranza && <>
          <RecordatoriosProgramados sessionId={user.sessionId} />
          <RevisionExcelCobros sessionId={user.sessionId} periodo={periodo} onAplicado={() => cargar()} />
          <PlanillaCobranza sessionId={user.sessionId} periodo={periodo} onAplicado={recargarTodo}
            onSeleccionar={(filas) => { limpiarFiltros(); setFiltro('TODOS'); marcarFilas(filas); }} />
        </>}
        <form onSubmit={(e) => { e.preventDefault(); correos.reenviarFolio(folioSuelto); setFolioSuelto(''); }}
          className="flex items-center bg-white border border-[#efe8dd] rounded-lg overflow-hidden text-xs">
          <input value={folioSuelto} onChange={(e) => setFolioSuelto(e.target.value.replace(/[^0-9]/g, ''))}
            placeholder="N° de folio" aria-label="Folio de la factura a enviar" inputMode="numeric"
            className="w-24 px-2.5 py-1.5 text-slate-800 focus:outline-none" />
          <button type="submit" disabled={!folioSuelto || correos.ocupado} title="Manda por correo la factura de ese folio, con su PDF"
            className="px-2.5 py-1.5 border-l border-[#efe8dd] text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-40">
            <Send size={12} /> Enviar por folio
          </button>
        </form>
        <button onClick={() => generar()} disabled={generando || facturando} hidden={soloCobranza}
          title="Sincroniza con el CRM: genera el cobro de cada cliente activo y depura los que ya no lo son"
          className="[&:not([hidden])]:flex items-center justify-center gap-1.5 bg-white hover:bg-slate-50 border border-[#efe8dd] text-slate-600 px-3 py-1.5 rounded-lg text-xs transition-colors disabled:opacity-60">
          {generando ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Sincronizar con CRM
        </button>
      </div>

      {/* ② LA FACTURACIÓN DEL MES: en qué paso va y su botón, siempre en el mismo
          lugar (22-12-2026). El perfil de solo cobranza no factura. */}
      {!soloCobranza && marcadosLista.length === 0 && (
        <FacturacionMensual resumen={resumen} periodo={periodo}
          ocupado={generando ? 'Preparando…' : facturando ? 'Facturando…' : preparando ? 'Abriendo la lista…' : ''}
          onPreparar={() => generar(true)} onFacturar={abrirPreview}
          onVer={(f) => { setFiltro(f); setBusqueda(''); }} />
      )}

      {/* ③ QUÉ SE HACE CON LO MARCADO · 21-12-2026
          Una sola barra para pagos y correos. Los atajos para marcar van junto al
          buscador; cada botón dice a cuántas de las marcadas les corresponde. Nada sale
          «a todos»: siempre a lo que está marcado y a la vista. Ocupa el lugar de la
          facturación mensual (22-12-2026): así, al marcar, la lista no salta ni se achica. */}
      {marcadosLista.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 bg-emerald-50/70 border border-emerald-200 rounded-xl px-3 py-2 text-xs flex-shrink-0" data-testid="acciones-marcadas">
          <span className="font-semibold text-slate-900">{marcadosLista.length} marcada{marcadosLista.length === 1 ? '' : 's'}</span>
          <span className="text-slate-600 tabular-nums">faltan {clp(marcadosLista.reduce((a, c) => a + (Number(c.falta) || 0), 0))} c/IVA</span>
          <button onClick={() => setMarcados(new Set())} className="text-slate-500 hover:text-slate-900 underline decoration-dotted underline-offset-2">Quitar marcas</button>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {[
              { id: 'pagar', texto: 'Marcar pagadas', Icono: Wallet, color: 'bg-emerald-600 hover:bg-emerald-700 text-white border-transparent',
                hacer: () => setPagoMasivo({ medio: 'transferencia', fecha: hoyChile(), nota: '' }), quieto: trabajandoMasivo,
                title: 'Registra el pago de varias con el mismo medio y fecha. No le avisa al cliente.', nada: 'Ninguna de las marcadas está pendiente de pago.' },
              { id: 'recordar', texto: 'Recordar pago', Icono: Mail, color: 'bg-white hover:bg-amber-50 text-amber-800 border-amber-300',
                hacer: () => recordatorioCorreo(aptas.recordar), quieto: correos.ocupado,
                title: 'Correo que recuerda pagar, sin la factura adjunta.', nada: 'Ninguna de las marcadas está pendiente de pago.' },
              { id: 'suspender', texto: 'Aviso de suspensión', Icono: Ban, color: 'bg-white hover:bg-red-50 text-red-700 border-red-300',
                hacer: () => recordatorioCorreo(aptas.suspender, 'suspension'), quieto: correos.ocupado,
                title: 'Correo de «último plazo hoy», solo a las vencidas. Muestra a quiénes antes de enviar.', nada: 'Ninguna de las marcadas está vencida.' },
              { id: 'enviar', texto: 'Enviar factura', Icono: Send, color: 'bg-white hover:bg-slate-50 text-slate-700 border-slate-300',
                hacer: () => correos.reenviarFacturas(aptas.enviar), quieto: correos.ocupado,
                title: 'Manda la factura con su PDF. Muestra a quiénes antes de enviar.', nada: 'Ninguna de las marcadas tiene una factura que se pueda enviar.' },
            ].map(({ id, texto, Icono, color, hacer, quieto, title, nada }) => (
              <button key={id} onClick={hacer} disabled={quieto || correos.cuenta !== null || !aptas[id].length} title={aptas[id].length ? title : nada}
                className={`border px-2.5 py-1.5 rounded-md font-medium inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed ${color}`}>
                <Icono size={13} /> {texto} <span className="tabular-nums">({aptas[id].length})</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Solo en el teléfono: en el computador repetía los números de las pestañas
          y le quitaba una fila a la lista (22-12-2026). */}
      <div className="flex flex-shrink-0 flex-col rounded-xl border border-[#efe8dd] bg-white overflow-hidden md:hidden">
      <div className="grid flex-1 min-w-0 grid-cols-2 lg:flex lg:divide-x lg:divide-[#efe8dd]">
        {/* CUATRO TARJETAS, UNA SOLA VARA · 30-09-2026
            Lo que se FACTURA (por emitir, honorarios) va en NETO, como se pacta
            el plan y como viene la planilla. Lo que se COBRA (por cobrar,
            vencidas) va CON IVA, que es lo que transfiere el cliente y lo que
            dice cada fila en «Pagado · falta». Antes todas eran netas y la
            tarjeta de 4,8 millones no cuadraba con la suma de las filas.
            Los cobros en $0 (clientes que ese mes no se facturan) no cuentan en
            ninguna: aparecen aparte, en la línea de abajo. */}
        <Kpi label="Por emitir" value={resumen?.porEmitir ?? 0}
             sub={resumen?.porEmitir > 0 ? `${clp(resumen?.montoPorEmitir)} neto` : resumen?.sinCrear > 0 ? 'falta preparar el mes' : 'todo emitido'}
             onClick={() => setFiltro('POR_EMITIR')} activo={filtro === 'POR_EMITIR'} />
        {/* Era la única tarjeta sin monto: un «3» suelto entre tres cifras que sí
            decían cuánta plata había detrás, y por eso no se podía comparar con
            ninguna de las otras. */}
        <Kpi label="Por cobrar" value={resumen?.pendientePago ?? 0}
             sub={resumen?.pendientePago > 0 ? `${clp(resumen?.cobranza?.falta)} c/IVA` : 'nada por cobrar'}
             title="Facturas de este mes de servicio emitidas y todavía sin pagar (en plazo o vencidas)"
             onClick={() => setFiltro('PENDIENTE_PAGO')} activo={filtro === 'PENDIENTE_PAGO'} />
        {/* La mora no se acota al mes elegido: una factura vencida lo está venga del
            período que venga. Acotada al mes, esta cifra marcaba 0 hasta el día 5
            del mes siguiente y escondía lo que se arrastra de meses anteriores. */}
        <Kpi label="Vencidas" value={resumen?.vencidos ?? 0}
             sub={resumen?.vencidos > 0 ? `${clp(resumen.faltaVencida ?? resumen.montoVencido)} c/IVA` : 'al día'}
             acento={resumen?.vencidos > 0 ? 'text-red-600' : 'text-slate-900'}
             title={resumen?.vencidoMasAntiguo
               ? `De todos los meses, no solo de este. La más antigua venció el ${new Date(resumen.vencidoMasAntiguo).toLocaleDateString('es-CL')}`
               : 'De todos los meses, no solo de este'}
             onClick={() => setFiltro('VENCIDOS')} activo={filtro === 'VENCIDOS'} />
        {/* CÓMO SE SUMA (23-10-2026): «$5.474.940 · 107 empresas» junto a «Por
            emitir 99 · $4.829.940» no cuadraba a la vista. Son COBROS (una
            empresa puede tener dos facturas en el mes) y la cifra es lo por
            emitir más lo ya emitido, sin anuladas ni los de $0. */}
        <Kpi label="Honorarios del mes" value={clp(resumen?.montoEsperado)}
             sub={`neto · ${resumen?.total ?? 0} cobros`}
             title={`Neto de todos los cobros del mes, sin anuladas ni los de $0:
`
               + `· por emitir ${clp(resumen?.montoPorEmitir)} (${resumen?.porEmitir ?? 0}`
               + `${resumen?.bloqueadosMora ? `, de ellos ${resumen.bloqueadosMora} con deuda que no entran al lote` : ''})
`
               + `· ya emitido ${clp(Math.max(0, (Number(resumen?.montoEsperado) || 0) - (Number(resumen?.montoPorEmitir) || 0)))}`} />
      </div>
        {/* Cuánto se ha cobrado y el enlace al detalle, al final de la misma franja. */}
        <div className="flex items-center justify-between gap-3 border-t lg:border-t-0 lg:border-l border-[#efe8dd] px-3 py-2 text-xs text-slate-500 whitespace-nowrap">
          {avance !== null && <span title="De lo emitido este mes, con IVA">cobrado <b className="font-semibold text-slate-800 tabular-nums">{avance}%</b></span>}
          <button onClick={() => navigate('/facturacion?sub=dashboard')} title="Ver resumen del mes"
            className="ml-auto text-slate-600 hover:text-slate-900 underline decoration-dotted underline-offset-2">
            Ver resumen
          </button>
        </div>
      </div>

      {/* LOS AVISOS, EN UNA LÍNEA · 22-12-2026
          Eran hasta cuatro franjas apiladas (los que desentonan, los tramos, las
          promesas y lo que está fuera del ciclo) y en un notebook dejaban la lista en
          dos filas. Cada uno es ahora un botón que filtra o abre su detalle.

          «¿Ya pagó?» (16-09-2026): los que desentonan con su propio historial. No
          afirma que estén pagados —eso lo dice el banco—: dice por dónde partir.
          Los tramos (27-10-2026): lo de 1-30 días se cobra con un correo; lo de
          90+ ya es otra conversación. */}
      <div className="flex flex-wrap items-center gap-1.5 text-xs flex-shrink-0 empty:hidden" data-testid="avisos-cobranza">
        {filtro === 'VENCIDOS' && (() => {
          const sosp = (cobros || []).filter(c => c.estado === 'PENDIENTE_PAGO' && c.vencido && esMoraSospechosa(c));
          // Con IVA y descontando abonos, como el resto de Vencidas (23-11-2026):
          // sumaba el neto y decía $900.504 al lado de cifras con IVA.
          const monto = sosp.reduce((s, c) => s + (Number(c.falta) || 0), 0);
          return <>
            {TRAMOS.map(t => (
              <button key={t.id} onClick={() => setFiltroTramo(filtroTramo === t.id ? '' : t.id)} disabled={!tramos[t.id].n && filtroTramo !== t.id}
                title={`${t.label} de atraso: ${tramos[t.id].n} · ${clp(tramos[t.id].falta)} c/IVA. Clic para ver solo esas.`}
                className={`px-2 py-0.5 rounded-md border tabular-nums ${filtroTramo === t.id
                  ? 'bg-slate-900 text-white border-slate-900'
                  : tramos[t.id].n ? 'bg-white border-[#efe8dd] text-slate-700 hover:border-slate-300' : 'bg-white border-[#efe8dd] text-slate-400'}`}>
                {t.id} días <b className="font-semibold">{tramos[t.id].n}</b> · {clp(tramos[t.id].falta)}
              </button>
            ))}
            {candidatosSuspender.size > 0 && (
              <button onClick={() => setSoloSuspender(v => !v)}
                title="Dos o más facturas vencidas, o una con más de 60 días de atraso. No suspende a nadie: dice a quién revisar."
                className={`px-2 py-0.5 rounded-md border ${soloSuspender ? 'bg-red-600 text-white border-red-600' : 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100'}`}>
                {candidatosSuspender.size} {candidatosSuspender.size === 1 ? 'candidato' : 'candidatos'} a suspender
              </button>
            )}
            {sosp.length > 0 && (
              <button onClick={() => setSoloSospechosas(v => !v)}
                title={`${sosp.length} de ${cobros.length} ${sosp.length === 1 ? 'desentona' : 'desentonan'} con su historial: ${sosp.length === 1 ? 'pagó' : 'pagaron'} medio año o más sin fallar y este es su primer impago. Empieza por ${sosp.length === 1 ? 'ese' : 'esos'}.`}
                className={`px-2 py-0.5 rounded-md border tabular-nums ${soloSospechosas ? 'bg-amber-600 text-white border-amber-600' : 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'}`}>
                {sosp.length} ¿ya pagó?{monto > 0 && <> · {clp(monto)}</>}
              </button>
            )}
          </>;
        })()}
        {nPromesas > 0 && (
          <button onClick={() => setSoloPromesas(v => !v)}
            title={promesasVencidas > 0 ? 'Las vencidas sin pago: toca volver a llamar. Clic para ver solo esas.' : 'Clic para ver solo esas.'}
            className={`px-2 py-0.5 rounded-md border ${
              soloPromesas ? 'bg-sky-600 text-white border-sky-600'
              : promesasVencidas > 0 ? 'bg-red-50 border-red-200 text-red-800' : 'bg-sky-50 border-sky-200 text-sky-800'}`}>
            {nPromesas} promesa{nPromesas === 1 ? '' : 's'} de pago{promesasVencidas > 0 && <> · <b>{promesasVencidas} sin cumplir</b></>}
          </button>
        )}
        {filtro === 'VENCIDOS' && (
          <label title="Una fila por cliente, con todo lo que debe" className="ml-auto inline-flex items-center gap-1 text-slate-600 cursor-pointer select-none">
            <input type="checkbox" checked={agrupar} onChange={(e) => setAgrupar(e.target.checked)} />
            <Layers size={12} /> Agrupar<span className="hidden min-[1500px]:inline">por cliente</span>
          </label>
        )}
      </div>

      {/* COBROS QUE NO VE NADIE.
          `organizacion_id` en NULL los deja fuera del filtro de su dueño y del de
          todos: no salen en esta lista y no suman al «Total del mes». El 15-09
          eran 4 por $642.600, y la pantalla declaraba $4.5M de septiembre cuando
          eran $5.2M. La causa ya está tapada; esto avisa si vuelve a pasar. */}
      {resumen?.huerfanos > 0 && (
        <div className="flex items-center gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 flex-shrink-0">
          <AlertTriangle size={14} className="shrink-0" />
          <span>
            <span className="font-semibold">
              {resumen.huerfanos} cobro{resumen.huerfanos === 1 ? '' : 's'} sin organización
              {resumen.montoHuerfano > 0 && <> · {clp(resumen.montoHuerfano)}</>}
            </span>
            {' '}— no {resumen.huerfanos === 1 ? 'aparece' : 'aparecen'} en esta lista ni {resumen.huerfanos === 1 ? 'suma' : 'suman'} al total del mes.
            {' '}Nadie {resumen.huerfanos === 1 ? 'lo' : 'los'} está cobrando.
          </span>
        </div>
      )}

      {/* ② QUÉ SE VE: pestañas con su número, buscador y filtros */}
      <div className="flex-shrink-0 rounded-xl border border-[#efe8dd] bg-white">
        <div className="min-[1500px]:flex min-[1500px]:items-center">
        <div role="tablist" aria-label="Estado de las facturas" className="flex items-center gap-0.5 overflow-x-auto overflow-y-hidden border-b min-[1500px]:border-b-0 border-[#efe8dd] px-1.5">
          {FILTROS.map(f => {
            const on = filtro === f.id;
            const n = conteo[f.id];
            const alerta = (f.id === 'VENCIDOS' || f.id === 'CORREO') && n > 0;
            return (
              <button key={f.id} role="tab" aria-selected={on} onClick={() => setFiltro(f.id)} title={f.title}
                className={`px-2.5 py-1.5 -mb-px border-b-2 text-[12px] whitespace-nowrap transition-colors inline-flex flex-col items-start justify-center self-stretch ${
                  on ? 'border-[#199b4d] text-slate-900 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
                <span className="inline-flex items-center gap-1.5">{f.label}
                {n !== undefined && (
                  <span className={`px-1.5 min-w-[20px] text-center rounded-full text-xs tabular-nums ${
                    on ? 'bg-slate-900 text-white' : alerta ? 'bg-red-50 text-red-700' : n ? 'bg-slate-100 text-slate-600' : 'bg-slate-50 text-slate-400'}`}>{n}</span>
                )}</span>
                {/* Lo que se factura va en neto; lo que se cobra, con IVA. */}
                {montoDe[f.id] && <span className={`hidden md:block text-xs font-normal tabular-nums ${f.id === 'VENCIDOS' && n > 0 ? 'text-red-700' : 'text-slate-500'}`}>{montoDe[f.id]}</span>}
              </button>
            );
          })}
        </div>
        <div className="px-2.5 py-1.5 flex flex-1 flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[170px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
            <input
              placeholder="Empresa, RUT, folio(s), monto, correo o persona..." value={busqueda} onChange={(e) => setBusqueda(e.target.value)}
              title="Varios folios separados por coma: 1576, 1580 · Monto: 107.100"
              className="w-full pl-9 pr-8 py-1.5 bg-slate-50 border border-[#efe8dd] rounded-lg text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#199b4d] focus:bg-white"
            />
            {busqueda && (
              <button onClick={() => setBusqueda('')} aria-label="Limpiar la búsqueda" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"><X size={13} /></button>
            )}
          </div>
          {/* AL BUSCAR UN FOLIO EL MES NO MANDA · 01-12-2026. El folio se busca en
              todos los meses (27-10), pero nada lo decía: la oficina buscó la 1366
              (agosto) parada en septiembre y concluyó que el selector «no sirve». */}
          {folioBuscado && (
            <span className="text-xs text-sky-800 bg-sky-50 border border-sky-200 rounded-md px-2 py-1 whitespace-nowrap flex-shrink-0">
              Buscando el folio en <strong>todos los meses</strong> · el mes elegido no aplica mientras busques un número
            </span>
          )}
          <button onClick={() => setVerFiltros(v => !v)} aria-expanded={verFiltros || nFiltros > 0}
            className={`px-3 py-1.5 rounded-lg border text-xs inline-flex items-center gap-1.5 ${
              verFiltros || nFiltros > 0 ? 'bg-slate-100 border-slate-300 text-slate-800' : 'bg-white border-[#efe8dd] text-slate-600 hover:bg-slate-50'}`}>
            <SlidersHorizontal size={13} /> Filtros
            {nFiltros > 0 && <span className="px-1.5 rounded-full bg-emerald-600 text-white text-xs tabular-nums">{nFiltros}</span>}
          </button>
          {(nFiltros > 0 || busqueda || soloPromesas || (filtro === 'VENCIDOS' && (filtroTramo || soloSuspender || soloSospechosas))) && (
            <button onClick={limpiarFiltros} className="text-xs text-slate-500 hover:text-slate-900 inline-flex items-center gap-1"><X size={12} /> Limpiar</button>
          )}
        </div>
        </div>
        {/* Abiertos solos si hay alguno puesto: un filtro activo nunca queda escondido. */}
        {(verFiltros || nFiltros > 0) && (
          <div className="px-2.5 pb-2 flex flex-wrap items-center gap-2">
            {[
              ['Plan', filtroPlan, setFiltroPlan, planesDisponibles.map(p => [p, p])],
              ['Responsable', filtroResp, setFiltroResp, responsables.map(p => [p, p])],
              ['Correo de la factura', filtroEnvio, setFiltroEnvio, Object.entries(ENVIO).map(([id, x]) => [id, x.label])],
              ['Medio de pago', filtroMedio, setFiltroMedio, [...mediosDisponibles.map(m => [m, NOMBRE_MEDIO[m] || m]), ['sin', 'Pagadas sin medio registrado']]],
              ['Dirección de correo', filtroCorreo, setFiltroCorreo, [['con', 'Con correo válido'], ['sin', 'Sin correo válido']]],
            ].map(([nombre, valor, poner, opciones]) => (
              <select key={nombre} value={valor} onChange={(e) => poner(e.target.value)} aria-label={`Filtrar por ${nombre.toLowerCase()}`}
                className={`bg-white border rounded-lg text-xs px-2 py-1.5 max-w-[190px] ${valor ? 'border-[#199b4d] text-slate-900' : 'border-[#efe8dd] text-slate-600'}`}>
                <option value="">{nombre}: todos</option>
                {valor && !opciones.some(([v]) => v === valor) && <option value={valor}>{valor}</option>}
                {opciones.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            ))}
          </div>
        )}
      </div>

      {/* Progreso del robot de facturación masiva */}
      {facturando && (
        <div className="flex flex-col gap-2 bg-white border border-[#efe8dd] rounded-xl px-4 py-3 flex-shrink-0">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-700 flex items-center gap-2">
              <Loader2 size={13} className="animate-spin text-slate-400" /> Emitiendo facturas en el SII…
            </span>
            <span className="text-slate-500 tabular-nums">
              {progreso ? `${progreso.actual || 0} / ${progreso.total || porEmitir.n}` : 'Iniciando…'}
              {progreso?.rutActual ? ` · RUT ${progreso.rutActual}` : ''}
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
            <div className="h-full bg-slate-800 transition-all duration-500"
              style={{ width: progreso?.total ? `${Math.round((progreso.actual / progreso.total) * 100)}%` : '8%' }} />
          </div>
          {progreso && (progreso.exitos > 0 || progreso.errores > 0) && (
            <p className="text-xs text-slate-500">
              {progreso.exitos} emitidas{progreso.errores > 0 && <span className="text-red-600"> · {progreso.errores} con error</span>}
            </p>
          )}
          <p className="text-xs text-slate-400">
            El proceso corre en el servidor: puedes cambiar de sección y al volver acá verás el avance.
          </p>
        </div>
      )}

      {pagoMasivo && createPortal(
        <div className="ventana fixed inset-0 z-[140] bg-slate-900/45 flex items-center justify-center p-4" onClick={() => !trabajandoMasivo && setPagoMasivo(null)}>
          <div className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h3 className="text-[13px] font-semibold text-slate-900">Marcar pagadas {aptas.pagar.length} facturas</h3>
              <p className="text-xs text-slate-500">Mismo medio y fecha para todas · {clp(aptas.pagar.reduce((a, c) => a + (Number(c.falta) || 0), 0))} con IVA</p>
            </div>
            <div className="px-5 py-4 space-y-3">
              <div className="max-h-32 overflow-auto text-xs text-slate-600 border border-slate-100 rounded p-2">
                {aptas.pagar.map(c => <div key={c.id}>{c.folio || 'sin folio'} · {c.razonSocial} · {clp(c.falta)}</div>)}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select value={pagoMasivo.medio} onChange={(e) => setPagoMasivo(p => ({ ...p, medio: e.target.value }))}
                  className="border border-slate-300 rounded-md px-2 py-1.5 text-[13px]" aria-label="Medio de pago">
                  <option value="transferencia">Transferencia</option><option value="efectivo">Efectivo</option>
                  <option value="cheque">Cheque</option><option value="tarjeta">Tarjeta</option><option value="otro">Otro</option>
                </select>
                <SelectorFecha value={pagoMasivo.fecha} max={hoyChile()} onChange={(f) => setPagoMasivo(p => ({ ...p, fecha: f }))} ariaLabel="Fecha del pago" />
              </div>
              <input value={pagoMasivo.nota} onChange={(e) => setPagoMasivo(p => ({ ...p, nota: e.target.value }))}
                placeholder={pagoMasivo.medio === 'otro' ? 'Cuál fue el medio (obligatorio)' : 'Nota (opcional): un depósito por los 3 meses…'}
                className="w-full border border-slate-300 rounded-md px-2.5 py-1.5 text-[13px]" />
              <p className="text-xs text-slate-400">Para ligar un pago de Flow o de la cartola usa «Marcar pagada» en cada fila: ahí se elige el pago exacto.</p>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2">
              <button onClick={() => setPagoMasivo(null)} disabled={trabajandoMasivo} className="text-[12px] text-slate-500 px-3 py-1.5">Cancelar</button>
              <button onClick={pagarMarcadas} disabled={trabajandoMasivo || (pagoMasivo.medio === 'otro' && !pagoMasivo.nota.trim())}
                className="text-[12px] font-medium bg-emerald-600 text-white px-3.5 py-1.5 rounded-md disabled:opacity-50 inline-flex items-center gap-1.5">
                {trabajandoMasivo && <Loader2 size={12} className="animate-spin" />} Marcar pagadas
              </button>
            </div>
          </div>
        </div>, document.body)}

      {/* Tabla — ocupa el alto disponible y hace scroll cuando sobran filas.
          El borde envuelve solo las filas reales (va en el hijo, no acá): con 8
          de 93 filas, un recuadro a pantalla completa dejaba media hoja en blanco
          enmarcada como si faltaran datos por cargar. */}
      <div className="flex-1 min-h-0 flex flex-col">
        {loading ? (
          <div className="flex items-center justify-center py-16 rounded-xl border border-[#efe8dd] bg-white">
            <Loader2 className="h-5 w-5 text-slate-400 animate-spin" />
          </div>
        ) : (
          <div className="min-h-0 overflow-auto rounded-xl border border-[#efe8dd] bg-white">
            <table className="tarjetas tabla-cobranza w-full min-w-[720px] text-left border-collapse">
              <thead className="bg-slate-50 sticky top-0 z-10">
                <tr className="border-b border-[#efe8dd] text-xs text-slate-500 whitespace-nowrap">
                  <th className="pl-3 pr-0 py-2 w-[1%]">
                    <input type="checkbox" checked={todosMarcados} onChange={marcarTodos} aria-label="Marcar todas las filas visibles" />
                  </th>
                  <th className="px-2.5 py-2 font-medium">
                    <button onClick={() => ordenarTabla('razonSocial')} className="inline-flex items-center gap-1 hover:text-slate-900">
                      Empresa <ArrowUpDown size={10} className={ordenTabla.campo === 'razonSocial' ? 'text-slate-900' : 'text-slate-300'} />
                    </button>
                  </th>
                  {/* DE QUÉ MES ES CADA FILA · 24-09-2026
                      Solo cuando la lista mezcla meses, que en la práctica es
                      la vista de vencidos: ahí se pide la mora completa y el
                      periodo del encabezado deja de valer para las filas. En
                      la vista de un mes esta columna sería ruido repetido cien
                      veces, y la tabla ya carga seis.
                      El <td> de más abajo cuelga de la MISMA bandera: si una se
                      condiciona y la otra no, la tabla queda corrida. */}
                  {variosMeses && <th className="px-2.5 py-2 font-medium">Periodo</th>}
                  <th className="px-2.5 py-2 font-medium text-right">
                    <button onClick={() => ordenarTabla('montoEsperado')} className="inline-flex items-center gap-1 hover:text-slate-900">
                      Monto <ArrowUpDown size={10} className={ordenTabla.campo === 'montoEsperado' ? 'text-slate-900' : 'text-slate-300'} />
                    </button>
                  </th>
                  <th className="px-2.5 py-2 font-medium text-right">
                    <button onClick={() => ordenarTabla('folio')} className="inline-flex items-center gap-1 hover:text-slate-900">
                      Folio <ArrowUpDown size={10} className={ordenTabla.campo === 'folio' ? 'text-slate-900' : 'text-slate-300'} />
                    </button>
                  </th>
                  {/* SIN FECHAS NO SE PUEDE COBRAR · 16-09-2026
                      La lista no mostraba ninguna: ni cuándo se emitió la factura
                      ni hasta cuándo tiene el cliente para pagarla. Al llamar a
                      cobrar, esas dos son las primeras dos preguntas, y había que
                      salir a buscarlas a otra pantalla. */}
                  <th className="px-2.5 py-2 font-medium">
                    <button onClick={() => ordenarTabla('atraso')} title="Ordenar por días de atraso"
                      className="inline-flex items-center gap-1 hover:text-slate-900">
                      Emitida · vence <ArrowUpDown size={10} className={ordenTabla.campo === 'atraso' ? 'text-slate-900' : 'text-slate-300'} />
                    </button>
                  </th>
                  {/* CUÁNTO ENTRÓ Y CUÁNTO FALTA · 17-09-2026
                      Antes la lista solo sabía decir «pagada» o «pendiente»: el
                      cliente que abonó la mitad no tenía dónde quedar, así que o
                      se le daba por pagado —y se dejaba de perseguir el resto— o
                      se le dejaba impago y el recordatorio le pedía el total a
                      alguien que ya había transferido. */}
                  <th className="px-2.5 py-2 font-medium text-right whitespace-nowrap" title="En pesos con IVA: lo que transfiere el cliente">
                    <button onClick={() => ordenarTabla('falta')} className="inline-flex items-center gap-1 hover:text-slate-900">
                      Pagado · falta <span className="text-slate-400 font-normal">c/IVA</span>
                      <ArrowUpDown size={10} className={ordenTabla.campo === 'falta' ? 'text-slate-900' : 'text-slate-300'} />
                    </button>
                  </th>
                  <th className="px-2.5 py-2 font-medium">Estado</th>
                  {/* ¿LE LLEGÓ LA FACTURA? · 21-12-2026. Era otra pantalla. */}
                  <th className="px-2.5 py-2 font-medium" title="Si la factura le llegó por correo al cliente">Correo</th>
                  <th className="pl-2 pr-3 py-2 font-medium text-right w-[1%] sticky right-0 bg-slate-50"><span className="sr-only">Acciones</span></th>
                </tr>
              </thead>
              <tbody>
                {filtrados.map((c, i) => {
                  if (c.sinCobro) {
                    // Factura sin cobro: se ve y se puede enviar; no hay pago que registrar.
                    return (
                      <tr key={c.id} className={`border-b border-[#f5f0e8] last:border-0 hover:bg-slate-50/60 ${marcados.has(c.id) ? 'bg-emerald-50/50' : ''}`}>
                        <td className="pl-3 pr-0 py-2 align-top">
                          <input type="checkbox" checked={marcados.has(c.id)} onChange={() => toggleMarcado(c.id)} aria-label={`Marcar ${c.razonSocial}`} className="mt-1" />
                        </td>
                        <td className="px-2.5 py-2" colSpan={5 + (variosMeses ? 1 : 0)}>
                          <span className="text-[13px] text-slate-800">{c.razonSocial}</span>
                          <span className="block text-xs text-slate-500">Factura {c.folio} · {clp(c.montoBruto)} con IVA · emitida sin un cobro que la siga: hay que cobrarla aparte o anularla con nota de crédito</span>
                        </td>
                        <td className="px-2.5 py-2"><Estado tono="aviso">Sin cobro</Estado></td>
                        <td className="px-2.5 py-2"><CeldaCorreo c={c} correos={correos} /></td>
                        <td className="pl-2 pr-3 py-2" />
                      </tr>
                    );
                  }
                  const st = estiloEstado(c);
                  const g = gestion[c.empresaId] || {};
                  const sug = (sugerencias[c.id] || [])[0];
                  // Agrupado por cliente: un encabezado antes de su primera fila,
                  // con lo que debe en total y si conviene revisarlo para suspender.
                  const nuevoGrupo = agrupado && (i === 0 || filtrados[i - 1].empresaId !== c.empresaId);
                  const delGrupo = nuevoGrupo ? filtrados.filter(x => x.empresaId === c.empresaId) : null;
                  return (
                    <React.Fragment key={c.id}>
                    {nuevoGrupo && (
                      <tr className="bg-slate-50 border-b border-[#efe8dd]">
                        <td colSpan={variosMeses ? 10 : 9} className="px-4 py-1.5 text-xs">
                          <button onClick={() => setFichaDe(c.empresaId)} className="font-semibold text-slate-800 hover:underline">{c.razonSocial}</button>
                          <span className="text-slate-500"> · {delGrupo.length} factura{delGrupo.length === 1 ? '' : 's'} · debe </span>
                          <span className="font-semibold text-red-700 tabular-nums">{clp(delGrupo.reduce((a, x) => a + (Number(x.falta) || 0), 0))}</span>
                          {candidatosSuspender.has(c.empresaId) && (
                            <span className="ml-2 text-xs text-red-700 bg-red-50 border border-red-200 px-1.5 py-0.5 rounded">revisar suspensión · {candidatosSuspender.get(c.empresaId)}</span>
                          )}
                        </td>
                      </tr>
                    )}
                    <tr className={`border-b border-[#f5f0e8] last:border-0 hover:bg-slate-50/60 transition-colors ${marcados.has(c.id) ? 'bg-emerald-50/50' : ''}`}>
                      <td className="pl-3 pr-0 py-1.5 align-middle">
                        <input type="checkbox" checked={marcados.has(c.id)} onChange={() => toggleMarcado(c.id)} aria-label={`Marcar ${c.razonSocial}`} className="block" />
                      </td>
                      <td className="px-2.5 py-1.5 w-full max-w-0 min-w-[190px]">
                        <span className="flex items-center gap-x-2 gap-y-0.5 min-w-0 flex-wrap min-[1500px]:flex-nowrap">
                          {/* El nombre abre la ficha de cobranza del cliente: todos sus
                              cobros, el seguimiento y los atajos (27-10-2026). */}
                          <button onClick={() => setFichaDe(c.empresaId)}
                            className="text-[13px] text-slate-800 truncate max-w-full text-left hover:underline decoration-dotted underline-offset-2" title={`${c.razonSocial} · ver ficha de cobranza`}>
                            {c.razonSocial}
                          </button>
                          {/* Un pago por aprobar (Flow o cartola) calza con esta
                              factura: un clic abre «Marcar pagada» para ligarlo. */}
                          {sug && c.estado === 'PENDIENTE_PAGO' && (
                            <button type="button" onClick={() => setPagarDe(c)}
                              className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 px-1.5 py-0.5 rounded shrink-0"
                              title={`Hay un pago ${sug.origen === 'flow' ? 'de Flow' : 'en la cartola'} por ${clp(sug.monto)} del ${sug.fecha}${sug.detalle ? ` (${sug.detalle})` : ''} que calza con esta factura. Clic para ligarlo.`}>
                              pago que calza
                            </button>
                          )}
                          {/* La tarjeta guardada (23-12-2026). Con el cobro ya pedido se ve el
                              día: a ese cliente no hay que llamarlo a cobrar. */}
                          {tarjetas[c.id] && ['POR_EMITIR', 'PENDIENTE_PAGO'].includes(c.estado) && (
                            <button type="button" onClick={irATarjetas} title={`${tarjetas[c.id].texto} Clic para ver los cobros con tarjeta.`}
                              className={`text-xs px-1.5 py-0.5 rounded shrink-0 border whitespace-nowrap tabular-nums ${tarjetas[c.id].cobro
                                ? 'text-sky-700 bg-sky-50 border-sky-200 hover:bg-sky-100' : 'text-slate-600 bg-white border-[#efe8dd] hover:bg-slate-50'}`}>
                              {tarjetas[c.id].tarjeta}{tarjetas[c.id].cobro && ` · se cobra el ${tarjetas[c.id].cobro.slice(8, 10)}-${tarjetas[c.id].cobro.slice(5, 7)}`}
                            </button>
                          )}
                          {g.saldoFavor > 0 && (
                            <button type="button" onClick={() => setFichaDe(c.empresaId)}
                              className="text-xs text-emerald-700 bg-white border border-emerald-200 px-1.5 py-0.5 rounded shrink-0"
                              title="Pagó de más antes: ese saldo se puede aplicar a esta factura desde la ficha">
                              a favor {clp(g.saldoFavor)}
                            </button>
                          )}
                          {g.promesa && c.estado === 'PENDIENTE_PAGO' && (() => {
                            const vencida = estadoPromesa({ promesaFecha: g.promesa.fecha, promesaEstado: 'pendiente' }, hoyChile()) === 'vencida';
                            return (
                              <button type="button" onClick={() => setFichaDe(c.empresaId)}
                                className={`text-xs px-1.5 py-0.5 rounded shrink-0 border ${vencida ? 'text-red-700 bg-red-50 border-red-200' : 'text-sky-700 bg-sky-50 border-sky-200'}`}
                                title={`Prometió pagar el ${g.promesa.fecha}${g.promesa.monto ? ` ${clp(g.promesa.monto)}` : ''}${g.promesa.usuario ? ` (anotó ${g.promesa.usuario})` : ''}`}>
                                {vencida ? 'promesa vencida' : `promete ${new Date(`${g.promesa.fecha}T12:00:00`).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit' })}`}
                              </button>
                            );
                          })()}
                          {/* Cliente dado de baja que todavía debe: se le cobra igual,
                              pero ya no es cartera y conviene verlo al llamar. */}
                          {c.suspendida && (
                            <span className="text-xs text-slate-500 bg-slate-100 border border-[#efe8dd] px-1.5 py-0.5 rounded shrink-0"
                              title="Cliente suspendido — la deuda sigue vigente">
                              suspendida
                            </span>
                          )}
                          {/* EL MOROSO QUE PROBABLEMENTE NO LO ES · 16-09-2026
                              Un cliente que pagó medio año seguido sin fallar y de
                              golpe aparece impago casi nunca es un moroso: es un
                              pago que nadie alcanzó a registrar.

                              No lo afirma —eso solo lo dice el banco— pero ordena
                              por dónde empezar. Con 24 impagos en pantalla y sin
                              ninguna pista, se revisan al azar o no se revisan. */}
                          {/* Solo si YA VENCIÓ: una factura emitida ayer no es un
                              impago, y marcarla «¿ya pagó?» ponía la duda sobre
                              clientes que todavía tienen plazo (30-09-2026). */}
                          {/* Clicable (23-10-2026): abre «Marcar pagada», que busca
                              solo el pago de Flow o de la cartola que calza. */}
                          {c.estado === 'PENDIENTE_PAGO' && c.vencido && esMoraSospechosa(c) && (
                            <button type="button" onClick={(e) => { e.stopPropagation(); setPagarDe(c); }}
                              className="text-xs text-amber-700 bg-amber-50 border border-amber-200 hover:bg-amber-100 px-1.5 py-0.5 rounded shrink-0"
                              title={`${motivoMoraSospechosa(c)} Clic para buscar su pago.`}>
                              ¿ya pagó?
                            </button>
                          )}
                        </span>
                        {/* RUT y con quién se habla, en gris bajo el nombre. Al cobrar
                            hace falta saber a quién llamar sin salir a buscarlo al CRM;
                            además explica por qué la fila apareció al buscar a alguien. */}
                        {(() => {
                          const cont = (c.personas || [])[0];
                          const quien = cont?.nombre || c.nombreRep;
                          const cargo = cont?.nombre ? cont.cargo : (c.nombreRep ? 'rep. legal' : '');
                          return (
                            <span className="flex items-center gap-1.5 text-xs text-slate-400 min-w-0 overflow-hidden">
                              {c.rut && <span className="tabular-nums shrink-0">{c.rut}</span>}
                              {/* El plan va acá desde el 21-12-2026: su columna la ocupa el correo. */}
                              <span className="truncate max-w-[150px]" title={c.plan}>{c.rut ? '· ' : ''}{c.plan}</span>
                              {/* Último contacto, en la misma línea (22-12-2026): iba en una tercera.
                                  Solo en lo que se está cobrando. Quién fue, en el tooltip. */}
                              {g.ultimo && c.estado === 'PENDIENTE_PAGO' && (
                                <span className="shrink-0 text-slate-500" title={[g.ultimo.usuario, g.ultimo.texto].filter(Boolean).join(' · ')}>
                                  · {g.ultimo.tipo} {new Date(g.ultimo.fecha).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit' })}
                                </span>
                              )}
                              {quien && <span className="text-slate-300">·</span>}
                              {quien && (
                                <span className="truncate" title={cont?.correo || c.correo || ''}>
                                  {quien}{cargo ? ` (${cargo})` : ''}
                                </span>
                              )}
                            </span>
                          );
                        })()}
                        {/* CÓMO QUEDÓ EL WHATSAPP (solo los míos): llegó, se leyó, contestó. */}
                        {c.estado === 'PENDIENTE_PAGO' && whatsapps[c.empresaId] && (
                          <span className={`block text-xs truncate ${whatsapps[c.empresaId].respuesta ? 'text-emerald-700 font-medium' : 'text-slate-400'}`}
                            title={whatsapps[c.empresaId].respuesta?.texto || ''}>
                            WhatsApp: {whatsapps[c.empresaId].respuesta ? `contestó «${whatsapps[c.empresaId].respuesta.texto || 'archivo'}»`
                              : { leido: 'lo leyó', entregado: 'le llegó', enviado: 'enviado, sin entregar' }[whatsapps[c.empresaId].estado] || 'enviado'}
                          </span>
                        )}
                      </td>
                      {/* EL MES AL QUE PERTENECE ESTE COBRO · 24-09-2026
                          Cuelga de `variosMeses`, la misma bandera que su <th>.
                          Si una se condiciona y la otra no, la tabla queda
                          corrida: no revienta, solo se ve mal.
                          El día 2 y no el 1 para leer la fecha: un periodo como
                          '2026-03-01' en zona GMT-3 cae en febrero. Es el mismo
                          cuidado que ya toma `mesRelativo` más arriba. */}
                      {variosMeses && (
                        <td className="px-2.5 py-1.5">
                          <span className="text-xs text-slate-600 whitespace-nowrap">
                            {c.periodo
                              ? new Date(`${String(c.periodo).slice(0, 7)}-02`)
                                  .toLocaleDateString('es-CL', { month: 'short', year: 'numeric' })
                              : '—'}
                          </span>
                        </td>
                      )}
                      <td className="px-2.5 py-1.5 text-right">
                        {editando === c.id ? (
                          <input
                            autoFocus type="text" value={montoTmp}
                            onChange={(e) => setMontoTmp(e.target.value)}
                            onBlur={() => guardarMonto(c)}
                            onKeyDown={(e) => { if (e.key === 'Enter') guardarMonto(c); if (e.key === 'Escape') setEditando(null); }}
                            className="w-28 text-right bg-white border border-slate-400 rounded-md px-2 py-0.5 text-[13px] text-slate-900 tabular-nums focus:outline-none"
                          />
                        ) : (
                          <button
                            onClick={() => { if (soloCobranza) return; setEditando(c.id); setMontoTmp(String(c.montoEsperado)); }}
                            title="Clic para corregir el monto"
                            className={`text-[13px] tabular-nums hover:underline decoration-dotted underline-offset-2 ${c.montoEsperado > 0 ? 'text-slate-800' : 'text-slate-400'}`}
                          >
                            {c.montoEsperado > 0 ? clp(c.montoEsperado) : '$0'}
                          </button>
                        )}
                        {c.montoFacturado !== null && !c.montoCoincide && c.estado !== 'POR_EMITIR' && (
                          <p className="text-xs text-red-600 tabular-nums">Facturado {clp(c.montoFacturado)}</p>
                        )}
                        {c.montoAnulado > 0 && (
                          <p className="text-xs text-slate-400 tabular-nums">
                            NC −{clp(c.montoAnulado)}
                            {c.estado !== 'ANULADA' && <> · queda {clp(c.montoCobrable)}</>}
                          </p>
                        )}
                        {/* EL IVA Y EL TOTAL · 17-09-2026
                            La columna guarda el NETO —así se pacta el plan— pero
                            el cliente transfiere el total. Al llamar a cobrar se
                            dice la cifra con IVA, y hasta hoy había que calcularla
                            de cabeza en cada llamada. Una exenta no lo muestra
                            porque no lleva. */}
                        {c.iva > 0 && c.estado !== 'ANULADA' && (
                          // whitespace-nowrap: sin él la columna angosta partía la
                          // línea en dos («+IVA $7.600» / «· $47.600») y el total
                          // quedaba suelto, como si fuera otro dato.
                          <p className="text-xs text-slate-400 tabular-nums whitespace-nowrap">
                            <span title={`+ IVA ${clp(c.iva)}`}>{clp(c.montoBruto)} con IVA</span>
                          </p>
                        )}
                      </td>
                      <td className="px-2.5 py-1.5 text-right">
                        <span className="text-xs text-slate-400 tabular-nums">{c.folio || '—'}</span>
                        {/* Si hay orden de compra o forma de pago, se ven acá.
                            Guardadas sin mostrarse serían datos que nadie sabe
                            que están: habría que abrir 100 paneles para saber
                            cuáles tienen OC. */}
                        {(c.ordenCompra || c.formaPago) && (
                          <p className="text-xs text-slate-400 truncate max-w-[140px] ml-auto">
                            {c.ordenCompra && <span title={`Orden de compra ${c.ordenCompra}`}>OC {c.ordenCompra}</span>}
                            {c.ordenCompra && c.formaPago && ' · '}
                            {c.formaPago === 'credito' ? 'Crédito' : c.formaPago === 'debito' ? 'Débito' : ''}
                          </p>
                        )}
                        {/* QUÉ MES CUBRE EL SERVICIO · 24-09-2026
                            Solo se muestra cuando NO coincide con el periodo del
                            cobro. Cuando coinciden —el caso de casi todos— el
                            dato ya está en la columna del periodo o en el
                            encabezado, y repetirlo en cien filas es ruido.
                            Cuando no coinciden es justo lo que hay que ver: es
                            la factura de septiembre que cobra agosto. */}
                        {c.servicioDesde && String(c.servicioDesde).slice(0, 7) !== String(c.periodo || '').slice(0, 7) && (
                          <p className="text-xs text-slate-500 truncate max-w-[160px] ml-auto"
                             title="Mes de servicio que cubre esta factura">
                            servicio {mesCorto(c.servicioDesde)}
                            {c.servicioHasta && String(c.servicioHasta).slice(0, 7) !== String(c.servicioDesde).slice(0, 7)
                              ? `–${mesCorto(c.servicioHasta)}` : ''}
                          </p>
                        )}
                      </td>
                      {/* EMITIDA · VENCE — las dos preguntas de quien cobra.
                          «¿Cuándo se le facturó?» y «¿hasta cuándo tenía para
                          pagar?». La lista no traía ninguna fecha y había que
                          salir a otra pantalla a buscarlas.

                          El plazo se dice en días, no solo con la fecha: «vence
                          05-10» obliga a calcular; «faltan 19 días» o «vencida
                          hace 11 días» se entiende sin pensar, que es lo que
                          hace falta con el cliente al teléfono. */}
                      <td className="px-2.5 py-1.5 whitespace-nowrap">
                        {(() => {
                          const f = (d) => d ? new Date(d).toLocaleDateString('es-CL',
                            { day: '2-digit', month: '2-digit', year: '2-digit' }) : null;
                          const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
                          const vence = c.fechaVencimiento ? new Date(c.fechaVencimiento) : null;
                          if (vence) vence.setHours(0, 0, 0, 0);
                          const dias = vence ? Math.round((vence - hoy) / 86400000) : null;
                          const cerrado = c.estado === 'PAGADA' || c.estado === 'ANULADA';
                          // Sin factura no hay vencimiento que mostrar.
                          if (noSeFactura(c)) return <span className="text-xs text-slate-500">no se factura</span>;

                          return (
                            <>
                              <span className="block text-xs text-slate-600 tabular-nums">
                                {f(c.fechaEmision) || <span className={c.estado === 'PAGADA' ? 'text-amber-700' : 'text-slate-500'}>sin emitir</span>}
                                {vence && <span className="text-slate-300"> → </span>}
                                {vence && <span className="text-slate-500">{f(c.fechaVencimiento)}</span>}
                              </span>
                              {/* El plazo solo importa mientras haya algo que cobrar:
                                  en una pagada o anulada sería ruido. */}
                              {dias !== null && !cerrado && (
                                <span className={`block text-xs tabular-nums ${
                                  dias < 0 ? 'text-red-600 font-medium' : dias <= 5 ? 'text-amber-700' : 'text-slate-400'}`}>
                                  {dias < 0
                                    ? `vencida hace ${Math.abs(dias)} ${Math.abs(dias) === 1 ? 'día' : 'días'}`
                                    : dias === 0 ? 'vence hoy'
                                    : `faltan ${dias} ${dias === 1 ? 'día' : 'días'}`}
                                </span>
                              )}
                              {/* CUÁNDO Y CÓMO SE PAGÓ, en una línea: Flow con su orden, transferencia,
                                  efectivo… Quién lo registró y la orden completa, en el tooltip. */}
                              {c.estado === 'PAGADA' && (
                                <span className="block text-xs truncate max-w-[150px] min-[1500px]:max-w-[230px]"
                                  title={[comoSePago(c), c.pagoNota].filter(Boolean).join(' · ') || 'Se marcó pagada sin decir cómo (antes del 23-10-2026).'}>
                                  {c.fechaPago && <span className="text-emerald-700 tabular-nums">pagada {f(c.fechaPago)}</span>}
                                  <span className={c.medioPago ? 'text-slate-500' : 'text-amber-700'}>{c.fechaPago ? ' · ' : ''}{comoSePago(c) || 'medio sin registrar'}</span>
                                </span>
                              )}
                            </>
                          );
                        })()}
                      </td>
                      {/* PAGADO · FALTA — en pesos recibidos, o sea con IVA.
                          Mientras no se emite no hay nada que cobrar todavía, así
                          que la celda queda vacía en vez de mostrar una deuda que
                          aún no existe. */}
                      <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                        {c.estado === 'POR_EMITIR' || c.estado === 'ANULADA' ? (
                          <span className="text-xs text-slate-300">—</span>
                        ) : c.falta === 0 ? (
                          <span className="text-xs text-emerald-700 tabular-nums">
                            {clp(c.pagado)}
                          </span>
                        ) : (
                          <>
                            {/* Solo se nombra lo abonado cuando de verdad hubo un
                                abono: un «pagado $0» en 90 filas es ruido. */}
                            {c.pagado > 0 && (
                              <span className="block text-xs text-emerald-700 tabular-nums">
                                {clp(c.pagado)} de {clp(c.montoBruto)}
                              </span>
                            )}
                            <span className={`block tabular-nums ${c.pagado > 0
                              ? 'text-xs text-amber-700 font-medium' : 'text-xs text-slate-500'}`}>
                              faltan {clp(c.falta)}
                            </span>
                          </>
                        )}
                      </td>
                      <td className="px-2.5 py-1.5 whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1.5 text-xs ${st.texto} ${st.title ? 'cursor-help' : ''}`} title={st.title}>
                          <span className={`w-1.5 h-1.5 rounded-full ${st.punto}`} />
                          {st.label}
                        </span>
                      </td>
                      <td className="px-2.5 py-1.5"><CeldaCorreo c={c} correos={correos} /></td>
                      <td className={`pl-2 pr-3 py-1.5 whitespace-nowrap sticky right-0 shadow-[-8px_0_8px_-8px_rgba(0,0,0,0.10)] ${marcados.has(c.id) ? 'bg-[#f3fcf8]' : 'bg-white'}`}>
                        {/* LO DE TODOS LOS DÍAS A LA VISTA, LO DEMÁS EN «⋯» · 21-12-2026
                            Eran hasta 8 botones que solo aparecían al pasar el mouse:
                            ocupaban el ancho igual y en un notebook tapaban la fila. */}
                        <div className="flex items-center justify-end gap-1.5">
                          {c.estado !== 'PAGADA' && c.estado !== 'POR_EMITIR' && c.estado !== 'ANULADA' && (
                            <button onClick={() => setPagarDe(c)}
                              className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 px-2.5 h-7 shrink-0 rounded-md transition-colors">
                              Marcar pagada
                            </button>
                          )}
                          {c.estado === 'PENDIENTE_PAGO' && c.folio && (
                            <button onClick={() => setWhatsappDe(c)} title="Mandarle un WhatsApp de cobranza" aria-label={`WhatsApp a ${c.razonSocial}`}
                              className="text-emerald-700 bg-white border border-emerald-200 hover:bg-emerald-50 w-7 h-7 shrink-0 inline-flex items-center justify-center rounded-md">
                              <MessageCircle size={14} className="shrink-0" />
                            </button>
                          )}
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <button aria-label={`Más acciones de ${c.razonSocial}`} className="text-slate-500 bg-white border border-slate-200 hover:bg-slate-50 hover:text-slate-800 w-7 h-7 shrink-0 inline-flex items-center justify-center rounded-md">
                                <MoreHorizontal size={14} className="shrink-0" />
                              </button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="min-w-[220px]">
                              {[
                                { texto: 'Ficha del cliente', Icono: UserRound, hacer: () => setFichaDe(c.empresaId), ver: true },
                                // Orden de compra, crédito/débito, fecha y período del servicio.
                                { texto: 'Datos de facturación', Icono: FileText, hacer: () => setDatosDe(c), ver: !soloCobranza },
                                // Solo sobre lo emitido: no se abona contra un documento que no existe.
                                { texto: `Pagos parciales${c.nAbonos > 0 ? ` (${c.nAbonos})` : ''}`, Icono: Wallet, hacer: () => setPagosDe(c), ver: c.estado !== 'POR_EMITIR' && c.estado !== 'ANULADA' },
                                { linea: true, ver: Boolean(c.folio) && c.estado !== 'ANULADA' && c.estado !== 'POR_EMITIR' },
                                { texto: envioDe(c)?.estado === 'enviado' ? 'Reenviar la factura' : 'Enviar la factura', Icono: Send, hacer: () => correos.reenviarFila(c), ver: puedeEnviarFactura(c), quieto: correos.ocupado },
                                { texto: 'Recordar pago por correo', Icono: Mail, hacer: () => recordatorioCorreo([c]), ver: c.estado === 'PENDIENTE_PAGO' && Boolean(c.folio), quieto: correos.ocupado || correos.cuenta !== null },
                                // El enlace personalizado de ESTA factura, por su saldo. Al pagar,
                                // llega a «Pagos por aprobar» ya ligado (06-10-2026).
                                { texto: enlaceDe === c.id ? 'Creando el enlace…' : 'Copiar enlace de pago', Icono: Link2, hacer: () => copiarEnlacePago(c), ver: c.estado === 'PENDIENTE_PAGO' && Boolean(c.folio), quieto: enlaceDe === c.id },
                                { linea: true, ver: c.estado === 'PENDIENTE_PAGO' || c.estado === 'PAGADA' },
                                { texto: 'Dejar pendiente de recibo', Icono: Receipt, hacer: () => marcar(c, 'PENDIENTE_RECIBO'), ver: c.estado === 'PENDIENTE_PAGO' },
                                { texto: 'Revertir el pago', Icono: Undo2, hacer: () => marcar(c, 'PENDIENTE_PAGO'), ver: c.estado === 'PAGADA' },
                              ].filter(x => x.ver).map((x, k) => (x.linea
                                ? <DropdownMenuSeparator key={`l${k}`} />
                                : (
                                  <DropdownMenuItem key={x.texto} disabled={x.quieto} onSelect={x.hacer} className="text-[12.5px] gap-2 cursor-pointer">
                                    <x.Icono size={14} className="text-slate-400" /> {x.texto}
                                  </DropdownMenuItem>
                                )))}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </td>
                    </tr>
                    </React.Fragment>
                  );
                })}
                {/* colSpan = las columnas de la cabecera. Con un número menor el
                    mensaje queda corrido a la izquierda en vez de centrado.
                    Son 8, más la de periodo cuando la lista mezcla meses: el
                    número fijo dejó de servir el 24-09-2026, cuando esa columna
                    pasó a ser condicional. */}
                {filtrados.length === 0 && (
                  <tr><td colSpan={variosMeses ? 10 : 9} className="p-10 text-center text-slate-400 text-xs">
                    {folioBuscado && filtro !== 'TODOS' && cobrosPorFolio.length > 0
                      ? <>La factura {folioBuscado} existe, pero no está en «{FILTROS.find(f => f.id === filtro)?.label}».{' '}
                          <button onClick={() => setFiltro('TODOS')} className="underline text-slate-600">Ver en Todos</button></>
                      : folioBuscado
                        ? `No hay ninguna factura con folio ${folioBuscado} en ningún mes, ni empresa o RUT que coincida.`
                        : filtro === 'POR_EMITIR' && !busqueda && periodo === mesActual() && resumen?.sinCrear > 0
                          ? `Todavía no se preparan los ${resumen.sinCrear} cobros de este mes. Usa el botón «Preparar» de arriba: no emite nada, solo arma la lista.`
                          : filtro === 'POR_EMITIR' && !busqueda ? 'No queda nada por emitir en este mes.' : 'No hay cobros que coincidan con el filtro.'}
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 flex-shrink-0">
      <p>
        {/* Mismo conteo que la tarjeta «Honorarios del mes»: sin los de $0, que
            van aparte. Decía «109 cobros» junto a «104 empresas». */}
        {(() => {
          // «111 de 106 cobros» (23-10-2026): «Todas» muestra también los de
          // $0, pero el total los restaba. El total es TODO lo del mes; los de
          // $0 se dicen aparte, y las empresas también (una puede tener dos).
          const enCero = cobros.filter(noSeFactura).length;
          const empresas = new Set(cobros.map((c) => c.empresaId)).size;
          return <>{filtrados.length} de {cobros.length} cobros{enCero > 0 ? ` · ${enCero} en $0 (no se facturan)` : ''}{empresas !== cobros.length ? ` · ${empresas} empresas` : ''}
            {(() => {
              // Lo que falta cobrar de lo que se ve, con IVA (venía de Envío de facturas).
              const suma = (f) => filtrados.filter(f).reduce((a, c) => a + (Number(c.falta) || 0), 0);
              const vencido = suma(c => c.vencido), plazo = suma(enPlazo);
              return <>
                {vencido > 0 && <> · vencido <span className="text-red-600 font-medium tabular-nums">{clp(vencido)}</span></>}
                {plazo > 0 && <> · en plazo <span className="text-slate-600 font-medium tabular-nums">{clp(plazo)}</span></>}
                {(vencido > 0 || plazo > 0) && ' c/IVA'}
              </>;
            })()}
          </>;
        })()}
      </p>
      {atajos.length > 0 && (
        <span className="flex flex-wrap items-center gap-x-2" data-testid="atajos">
          Marcar:
          {atajos.map(a => (
            <button key={a.label} onClick={() => marcarFilas(a.filas)}
              className="text-slate-700 underline decoration-dotted underline-offset-2 hover:text-slate-900">{a.filas.length} {a.label}</button>
          ))}
        </span>
      )}
      {/* Los honorarios del mes y cuánto se ha cobrado (antes, una tarjeta arriba). */}
      <span className="hidden md:flex items-center gap-x-3 md:ml-auto lg:mr-[27rem]">
        <span title="Neto de todos los cobros del mes, sin anuladas ni los de $0">Honorarios del mes <b className="font-semibold text-slate-700 tabular-nums">{clp(resumen?.montoEsperado)}</b> neto</span>
        {avance !== null && <span title="De lo emitido este mes, con IVA">cobrado <b className="font-semibold text-slate-700 tabular-nums">{avance}%</b></span>}
        <button onClick={() => navigate('/facturacion?sub=dashboard')} className="underline decoration-dotted underline-offset-2 hover:text-slate-900">Ver resumen</button>
      </span>
      </div>

      {/* Previsualización editable de la facturación masiva (en portal al body
          para que el `fixed` se ancle a la ventana y no a un padre con transform) */}
      {createPortal(
      <AnimatePresence>
        {showConfirm && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="ventana fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/45 p-4"
            onClick={() => { if (!confirmando) setShowConfirm(false); }}
          >
            <motion.div
              initial={{ scale: 0.97, y: 10 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.97, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-6xl max-h-[90dvh] bg-white rounded-2xl border border-[#efe8dd] shadow-2xl overflow-hidden flex flex-col"
            >
              {/* Encabezado */}
              <div className="flex items-start justify-between px-6 py-4 border-b border-[#efe8dd] flex-shrink-0">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Revisar facturación masiva · servicio de {new Date(`${periodo}-02`).toLocaleDateString('es-CL', { month: 'long', year: 'numeric' })}
                  </h3>
                  {/* Facturar un mes pasado es válido (un cliente que llegó tarde),
                      pero tiene que verse: la glosa dirá ese mes, no el de hoy. */}
                  {periodo !== mesActual() && (
                    <p className="text-xs text-amber-700 mt-0.5">
                      Estás facturando un mes anterior: las facturas dirán «{new Date(`${periodo}-02`).toLocaleDateString('es-CL', { month: 'long', year: 'numeric' })}» y se emiten hoy.
                    </p>
                  )}
                  <p className="text-xs text-slate-500 mt-0.5">Revisa los montos y confirma. A quien tiene deuda vencida no se le factura, salvo que marques «Facturar igual».</p>
                </div>
                <button onClick={() => setShowConfirm(false)} className="text-slate-400 hover:text-slate-700 -mr-1"><X size={18} /></button>
              </div>

              {/* Resumen (seleccionadas / total / omitidas) + búsqueda */}
              <div className="px-6 py-3 border-b border-[#efe8dd] flex flex-col lg:flex-row lg:items-center gap-4 flex-shrink-0">
                <div className="flex items-center gap-6">
                  <div>
                    <p className="text-xs text-slate-500">Se emiten</p>
                    <p className="text-lg font-semibold text-slate-900 leading-tight tabular-nums">{seleccionadas.length}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Total neto</p>
                    <p className="text-lg font-semibold text-slate-900 leading-tight tabular-nums">{clp(totalSel)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Quedan fuera</p>
                    <p className={`text-lg font-semibold leading-tight tabular-nums ${nOmitidas > 0 ? 'text-amber-600' : 'text-slate-900'}`}>{nOmitidas}</p>
                  </div>
                </div>
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                  <input placeholder="Buscar por empresa o RUT..." value={buscarModal} onChange={(e) => setBuscarModal(e.target.value)}
                    className="w-full pl-9 pr-3 py-1.5 bg-white border border-[#efe8dd] rounded-lg text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-slate-400" />
                </div>
              </div>

              {/* Deudores: quedan fuera de la emisión por regla, pero a la vista para
                  que se sepa a quién hay que salir a cobrar. */}
              {resumenMora?.morosos > 0 && (
                <div className="flex items-start gap-2.5 px-6 py-2.5 border-b border-[#efe8dd] bg-red-50/50 flex-shrink-0">
                  <AlertTriangle size={14} className="text-red-500 shrink-0 mt-0.5" />
                  <p className="text-xs text-slate-600 leading-relaxed">
                    <span className="font-medium text-slate-900">{resumenMora.morosos} cliente(s) con deuda vencida</span> por{' '}
                    <span className="font-medium text-slate-900 tabular-nums">{clp(resumenMora.monto)}</span> quedan fuera por defecto.
                    Si ya pagaron, registra el pago. Si corresponde facturarles igual, márcalo en su fila con «Facturar igual».
                    {autorizadasMora.size > 0 && (
                      <span className="font-medium text-amber-700"> {autorizadasMora.size} autorizado(s) para facturar igual.</span>
                    )}
                  </p>
                </div>
              )}

              {/* Tabla editable con selección */}
              <div className="flex-1 min-h-0 overflow-auto custom-scrollbar">
                <table className="tarjetas w-full min-w-[820px] text-left border-collapse">
                  <thead className="bg-slate-50/80 sticky top-0 z-10 backdrop-blur">
                    <tr className="border-b border-[#efe8dd] text-xs text-slate-500">
                      <th className="px-3 py-2 w-8">
                        <input type="checkbox" checked={todasVisiblesMarcadas} onChange={() => toggleTodas(listaVisible)}
                          title="Seleccionar / quitar todas las que están al día" className="w-3.5 h-3.5 accent-slate-800 cursor-pointer align-middle" />
                      </th>
                      <th className="px-3 py-2 font-medium">
                        <button onClick={() => ordenarPor('razonSocial')} className="inline-flex items-center gap-1 hover:text-slate-800">Empresa {orden.campo === 'razonSocial' && <span className="text-xs">{orden.dir === 'asc' ? '▲' : '▼'}</span>}</button>
                      </th>
                      <th className="px-3 py-2 font-medium">
                        <button onClick={() => ordenarPor('rut')} className="inline-flex items-center gap-1 hover:text-slate-800">RUT {orden.campo === 'rut' && <span className="text-xs">{orden.dir === 'asc' ? '▲' : '▼'}</span>}</button>
                      </th>
                      <th className="px-3 py-2 font-medium">Plan</th>
                      <th className="px-3 py-2 font-medium text-right">
                        <button onClick={() => ordenarPor('monto')} className="inline-flex items-center gap-1 hover:text-slate-800">Monto neto {orden.campo === 'monto' && <span className="text-xs">{orden.dir === 'asc' ? '▲' : '▼'}</span>}</button>
                      </th>
                      <th className="px-3 py-2 font-medium">Correo</th>
                      <th className="px-3 py-2 font-medium text-right">
                        <button onClick={() => ordenarPor('moraMonto')} className="inline-flex items-center gap-1 hover:text-slate-800">Deuda vencida {orden.campo === 'moraMonto' && <span className="text-xs">{orden.dir === 'asc' ? '▲' : '▼'}</span>}</button>
                      </th>
                      <th className="px-3 py-2 font-medium">Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {listaVisible.map(it => {
                      const motivo = motivoNoEmitible(it);
                      const marcada = seleccion.has(it._key);
                      const seEmite = !motivo && marcada;
                      return (
                        <tr key={it._key} className={`border-b border-[#f5f0e8] last:border-0 hover:bg-slate-50/60 transition-colors ${seEmite ? '' : 'bg-slate-50/40'}`}>
                          <td className="px-3 py-2">
                            <input type="checkbox" checked={marcada && !motivo} disabled={Boolean(motivo)}
                              onChange={() => toggleSel(it._key)}
                              title={motivo || 'Incluir en la emisión'}
                              className="w-3.5 h-3.5 accent-slate-800 cursor-pointer align-middle disabled:cursor-not-allowed disabled:opacity-40" />
                          </td>
                          <td className="px-3 py-2"><span className={`text-[13px] truncate block max-w-[220px] ${seEmite ? 'text-slate-800' : 'text-slate-500'}`} title={it.razonSocial}>{it.razonSocial}</span></td>
                          <td className="px-3 py-2"><span className="text-xs text-slate-500 tabular-nums">{it.rut || '—'}</span></td>
                          <td className="px-3 py-2">
                            {planes.length > 0 && it.cobroId ? (
                              <select
                                value={planes.find(p => p.nombre === it.plan)?.id || ''}
                                disabled={cambiandoPlan === it._key}
                                onChange={(e) => cambiarPlanFila(it, e.target.value)}
                                title="Cambia el plan del cliente (también en el CRM) y su precio según el tramo"
                                className="text-xs text-slate-600 bg-transparent border border-transparent hover:border-[#efe8dd] focus:border-slate-400 rounded-md px-1 py-0.5 cursor-pointer disabled:opacity-50 focus:outline-none">
                                {!planes.some(p => p.nombre === it.plan) && <option value="">{it.plan}</option>}
                                {planes.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                              </select>
                            ) : (
                              <span className="text-xs text-slate-500">{it.plan}</span>
                            )}
                            {/* QUÉ MES VA A DECIR LA FACTURA · 24-09-2026
                                La emisión en el SII es IRREVERSIBLE: si la glosa
                                sale con el mes equivocado, se arregla con una
                                nota de crédito. Así que el mes que va a leer el
                                cliente se muestra acá, antes de emitir.
                                Solo cuando difiere del periodo del cobro: si
                                coincide, es el mes que la pantalla ya anuncia y
                                repetirlo en cada fila es ruido. */}
                            {it.servicioDesde && mesCorto(it.servicioDesde) !== mesCorto(it.periodo) && (
                              <span className="block text-xs text-slate-600"
                                    title="Mes de servicio que va a decir la factura">
                                servicio {mesCorto(it.servicioDesde)}
                                {it.servicioHasta && mesCorto(it.servicioHasta) !== mesCorto(it.servicioDesde)
                                  ? `–${mesCorto(it.servicioHasta)}` : ''}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {(() => {
                              const d = desvio(it);
                              return (
                                <>
                                  <input type="text" inputMode="numeric" disabled={!it.rut}
                                    value={it.monto ? Number(it.monto).toLocaleString('es-CL') : ''}
                                    onChange={(e) => editarMontoLista(it._key, e.target.value)} placeholder="0"
                                    title={d !== null ? `Pactado ${clp(it.montoPactado)}` : ''}
                                    className={`w-24 text-right bg-white border rounded-md px-2 py-0.5 text-[13px] tabular-nums focus:outline-none focus:border-slate-400 disabled:opacity-40 ${
                                      Number(it.monto) <= 0 ? 'border-amber-400 text-amber-600'
                                      : d !== null ? 'border-red-400 text-red-600' : 'border-[#efe8dd] text-slate-800'}`} />
                                  {d !== null && (
                                    <span className="block text-xs text-red-600 tabular-nums">
                                      {d > 0 ? '+' : ''}{d}% · pactado {clp(it.montoPactado)}
                                    </span>
                                  )}
                                  {/* EL DETALLE QUE VA EN EL CORREO · 29-09-2026
                                      Si el monto se edita acá, el detalle NO se manda
                                      (el backend lo descarta): por eso desaparece. */}
                                  {it.notaPrecio && Number(it.monto) === Number(it.montoPactado) && (() => {
                                    const t = it.notaPrecio;
                                    const [txt, cls] = /honorarios suben/.test(t) ? ['↑ sube', 'text-amber-700']
                                      : /honorarios bajan/.test(t) ? ['↓ baja', 'text-emerald-700']
                                      : /^Desde este mes/.test(t) ? ['nuevo', 'text-blue-700']
                                      : ['se mantiene', 'text-slate-400'];
                                    return (
                                      <span className={`block text-xs cursor-help ${cls}`}
                                        title={`Va en el correo de la factura:\n\n${t}`}>{txt}</span>
                                    );
                                  })()}
                                </>
                              );
                            })()}
                          </td>
                          <td className="px-3 py-2">
                            {it.correo
                              ? <span className="text-xs text-slate-400 truncate block max-w-[150px]" title={it.correo}>{it.correo}</span>
                              : <span className="text-xs text-amber-600" title="Se emite la factura pero no se enviará correo">Sin correo</span>}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {it.moraCobros > 0 ? (
                              <span title={it.moraDesde ? `La más antigua venció el ${new Date(it.moraDesde).toLocaleDateString('es-CL')}` : ''}>
                                <span className="text-[13px] text-red-600 tabular-nums">{clp(it.moraMonto)}</span>
                                <span className="block text-xs text-red-500/70">{it.moraCobros} factura(s)</span>
                              </span>
                            ) : (
                              <span className="text-xs text-slate-300">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            {it.moraCobros > 0 && Number(it.monto) > 0 && it.rut
                              ? (autorizadasMora.has(it._key)
                                  ? <span className="inline-flex items-center gap-1.5 text-xs text-amber-700">
                                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                                      Se emite · con deuda
                                      <button onClick={() => alternarMora(it)} className="text-slate-400 hover:text-slate-700 underline decoration-dotted ml-1">quitar</button>
                                    </span>
                                  : <span className="inline-flex items-center gap-1.5 text-xs">
                                      <span className="text-red-600 inline-flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-red-500" />No se factura</span>
                                      <button onClick={() => alternarMora(it)}
                                        title="Emitirle la factura del mes aunque tenga una factura vencida sin pagar"
                                        className="text-xs font-medium text-slate-700 border border-[#efe8dd] hover:border-slate-400 rounded px-1.5 py-0.5 ml-1">
                                        Facturar igual
                                      </button>
                                    </span>)
                            : motivo
                              ? <span className="inline-flex items-center gap-1.5 text-xs text-red-600" title={motivo}>
                                  <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
                                  {motivo}
                                </span>
                              : marcada
                                ? <span className={`inline-flex items-center gap-1.5 text-xs ${it.folioDelMes ? 'text-amber-700' : 'text-slate-600'}`}
                                    title={it.folioDelMes ? `Se le emitirá una SEGUNDA factura de ${it.plan || 'este plan'} en ${nombreMesDe(it.periodo)} (ya tiene la ${it.folioDelMes})` : ''}>
                                    <span className={`w-1.5 h-1.5 rounded-full ${it.folioDelMes ? 'bg-amber-500' : 'bg-emerald-500'}`} />
                                    {it.folioDelMes ? '2ª factura' : 'Se emite'}
                                  </span>
                                : it.folioDelMes
                                  ? <span className="inline-flex items-center gap-1.5 text-xs text-slate-500" title="Ya tiene factura de este mes. Márcala solo si corresponde emitirle otra.">
                                      <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                                      Ya facturada · {it.folioDelMes}
                                    </span>
                                  : <span className="inline-flex items-center gap-1.5 text-xs text-slate-400"><span className="w-1.5 h-1.5 rounded-full bg-slate-300" />Excluida</span>}
                          </td>
                        </tr>
                      );
                    })}
                    {listaVisible.length === 0 && (
                      <tr><td colSpan="8" className="p-8 text-center text-slate-400 text-xs font-medium">
                        No hay empresas que coincidan con la búsqueda.
                      </td></tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pie: acciones — con paso de confirmación final */}
              {!confirmando ? (
                <div className="flex items-center justify-end gap-2 px-6 py-3.5 border-t border-[#efe8dd] bg-slate-50/60 flex-shrink-0">
                  {/* CUPO DE CORREOS · 30-09-2026
                      Resend (plan Free) manda 100 correos al día y el día se corta
                      a las 21:00 de Chile (medianoche UTC). El lote de septiembre
                      fue de 101 facturas: entró justo porque una no tenía correo.
                      Si el lote pasa el cupo, las facturas salen igual, pero los
                      últimos correos fallan y hay que reenviarlos al día siguiente. */}
                  {(() => {
                    const CUPO_DIARIO_CORREOS = 100;
                    const conCorreo = seleccionadas.filter(it => String(it.correo || '').trim()).length;
                    if (conCorreo <= CUPO_DIARIO_CORREOS * 0.8) return null;
                    const pasa = conCorreo > CUPO_DIARIO_CORREOS;
                    return (
                      <span className={`mr-auto text-xs ${pasa ? 'text-red-600' : 'text-amber-700'}`}
                            title="Plan de Resend: 100 correos al día. El día se reinicia a las 21:00 de Chile.">
                        {pasa
                          ? `⚠️ Son ${conCorreo} correos y el cupo es ${CUPO_DIARIO_CORREOS} al día: los últimos ${conCorreo - CUPO_DIARIO_CORREOS} van a fallar. Las facturas salen igual; esos correos se reenvían desde «Correo con problema» después de las 21:00.`
                          : `${conCorreo} correos de un cupo de ${CUPO_DIARIO_CORREOS} al día (sin contar lo que ya se mandó hoy).`}
                      </span>
                    );
                  })()}
                  <button onClick={() => setShowConfirm(false)}
                    className="px-3.5 py-1.5 rounded-lg text-xs text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors">
                    Cancelar
                  </button>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-slate-500">Mes de pago</span>
                    <SelectorMesPago mesServicio={periodo} value={mesPago} onChange={setMesPago} compacto />
                  </div>
                  <button onClick={() => setConfirmando(true)} disabled={seleccionadas.length === 0}
                    className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
                    <Zap size={13} /> Emitir {seleccionadas.length} factura(s)
                  </button>
                </div>
              ) : (
                <div className="flex flex-col gap-3 px-6 py-3.5 border-t border-red-200 bg-red-50/60 flex-shrink-0">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <div className="flex-1 flex items-start gap-2.5">
                      <AlertTriangle size={15} className="text-red-500 shrink-0 mt-0.5" />
                      <p className="text-xs text-slate-700 leading-relaxed">
                        Vas a emitir <span className="font-medium text-slate-900">{seleccionadas.length} factura(s)</span> por{' '}
                        <span className="font-medium text-slate-900 tabular-nums">{clp(totalSel)}</span> de forma definitiva en el SII,
                        y se enviará el correo a cada cliente. Vencen el <span className="font-medium text-slate-900">{textoFecha(vencimientoDe(mesPago))}</span>. No se puede deshacer.
                        {autorizadasMora.size > 0 && (
                          <span className="block mt-1 text-amber-700">
                            {seleccionadas.filter(s => s.moraCobros > 0).length} se emiten <b>aunque deben</b> (autorizado a mano):{' '}
                            {seleccionadas.filter(s => s.moraCobros > 0).map(s => `${s.razonSocial} (debe ${clp(s.moraMonto)})`).join(', ')}.
                          </span>
                        )}
                        {segundaFactura.length > 0 && (
                          <span className="block mt-1 text-amber-700">
                            {segundaFactura.length} recibirá una <b>segunda factura de este mes</b>:{' '}
                            {segundaFactura.map(s => `${s.razonSocial} (ya tiene la ${s.folioDelMes})`).join(', ')}.
                          </span>
                        )}
                        {sinCorreo.length > 0 && (
                          <span className="block mt-1 text-slate-500">
                            {sinCorreo.length} sin correo: se emite la factura pero no le llega al cliente
                            ({sinCorreo.slice(0, 3).map(c => c.razonSocial).join(', ')}{sinCorreo.length > 3 ? '…' : ''}).
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="flex gap-2 flex-shrink-0">
                      <button onClick={() => setConfirmando(false)}
                        className="px-3.5 py-1.5 rounded-lg text-xs text-slate-500 hover:text-slate-800 hover:bg-white transition-colors">
                        Volver
                      </button>
                      <button onClick={facturarMasivo} disabled={desviadas.length > 0 && !aceptaDesvio}
                        className="flex items-center gap-1.5 bg-red-600 hover:bg-red-700 text-white px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
                        <Zap size={13} /> Sí, emitir
                      </button>
                    </div>
                  </div>

                  {/* Montos fuera de lo pactado: hay que aprobarlos a mano. Un cero
                      de más pasa desapercibido en una lista de 89 y ya emitido no
                      se puede deshacer, solo anular con nota de crédito. */}
                  {desviadas.length > 0 && (
                    <label className="flex items-start gap-2.5 bg-white border border-red-300 rounded-lg px-3 py-2 cursor-pointer">
                      <input type="checkbox" checked={aceptaDesvio} onChange={(e) => setAceptaDesvio(e.target.checked)}
                        className="w-3.5 h-3.5 accent-red-600 cursor-pointer mt-0.5 shrink-0" />
                      <span className="text-xs text-slate-700 leading-relaxed">
                        Confirmo que <span className="font-medium text-slate-900">{desviadas.length} monto(s)</span> se
                        apartan de lo pactado y son correctos:{' '}
                        {desviadas.map(d => (
                          <span key={d._key} className="whitespace-nowrap">
                            {d.razonSocial} <span className="tabular-nums">({clp(d.montoPactado)} → {clp(d.monto)})</span>
                          </span>
                        )).reduce((a, b) => [a, ', ', b])}.
                      </span>
                    </label>
                  )}
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      , document.body)}

      {/* Resumen de resultados tras la emisión (también en portal al body) */}
      {createPortal(
      <AnimatePresence>
        {resultado && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="ventana fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/45 p-4"
            onClick={() => setResultado(null)}
          >
            <motion.div
              initial={{ scale: 0.97, y: 10 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.97, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl max-h-[85dvh] bg-white rounded-2xl border border-[#efe8dd] shadow-2xl overflow-hidden flex flex-col"
            >
              <div className="flex items-center justify-between px-6 py-4 border-b border-[#efe8dd] flex-shrink-0">
                <h3 className="text-base font-semibold text-slate-900">Resumen de facturación</h3>
                <button onClick={() => setResultado(null)} className="text-slate-400 hover:text-slate-700 -mr-1"><X size={18} /></button>
              </div>

              <div className="px-6 py-4 flex items-center gap-8 flex-shrink-0 border-b border-[#efe8dd]">
                <div>
                  <p className="text-xs text-slate-500">Emitidas</p>
                  <p className="text-2xl font-semibold text-slate-900 tabular-nums leading-tight">{resultado.exitos}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Con error</p>
                  <p className={`text-2xl font-semibold tabular-nums leading-tight ${resultado.errores > 0 ? 'text-red-600' : 'text-slate-900'}`}>{resultado.errores}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">No procesadas</p>
                  <p className="text-2xl font-semibold text-slate-500 tabular-nums leading-tight">{resultado.noProcesadas}</p>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-auto custom-scrollbar px-6 py-3 space-y-4">
                {resultado.detalle.filter(r => r.estado === 'error').length > 0 && (
                  <div>
                    <p className="text-xs font-medium text-slate-900 mb-2">Empresas que fallaron</p>
                    <div className="flex flex-col divide-y divide-[#f5f0e8] border border-[#efe8dd] rounded-lg overflow-hidden">
                      {resultado.detalle.filter(r => r.estado === 'error').map((r, i) => (
                        <div key={`e${i}`} className="flex items-start justify-between gap-3 px-3 py-2">
                          <span className="text-xs text-slate-700 truncate">{r.razonSocial || r.nombre || r.rut}</span>
                          <span className="text-xs text-red-600 text-right max-w-[55%]">{r.error || 'Error desconocido'}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {resultado.detalle.filter(r => r.estado === 'exito').length > 0 && (
                  <div>
                    <p className="text-xs font-medium text-slate-900 mb-2">Emitidas correctamente</p>
                    <div className="flex flex-col divide-y divide-[#f5f0e8] border border-[#efe8dd] rounded-lg overflow-hidden">
                      {resultado.detalle.filter(r => r.estado === 'exito').map((r, i) => (
                        <div key={`s${i}`} className="flex items-center justify-between gap-3 px-3 py-2">
                          <span className="text-xs text-slate-700 truncate">{r.razonSocial || r.nombre || r.rut}</span>
                          <span className="text-xs text-slate-500 tabular-nums text-right">
                            Folio {r.folio}
                            {/* Emitida en el SII pero sin guardar en el sistema: si no se
                                registra, el próximo lote no la ve y la vuelve a emitir. */}
                            {r.aviso && <span className="block text-red-600 max-w-[260px]">{r.aviso}</span>}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {/* LAS OMITIDAS, CON NOMBRE · 28-09-2026
                    Antes solo se veía «1 no se procesó», sin decir cuál: justo el
                    caso de «mandé 86 y salieron 85». Ahora el robot dice a quién
                    dejó fuera y por qué. */}
                {resultado.detalle.filter(r => r.estado === 'omitida').length > 0 && (
                  <div>
                    <p className="text-xs font-medium text-slate-900 mb-2">No se emitieron</p>
                    <div className="flex flex-col divide-y divide-[#f5f0e8] border border-[#efe8dd] rounded-lg overflow-hidden">
                      {resultado.detalle.filter(r => r.estado === 'omitida').map((r, i) => (
                        <div key={`o${i}`} className="flex items-start justify-between gap-3 px-3 py-2">
                          <span className="text-xs text-slate-700 truncate">{r.razonSocial || r.rut}</span>
                          <span className="text-xs text-slate-500 text-right max-w-[55%]">{r.error}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {resultado.noProcesadas > resultado.detalle.filter(r => r.estado === 'omitida').length && (
                  <p className="text-xs text-slate-400">
                    {resultado.noProcesadas - resultado.detalle.filter(r => r.estado === 'omitida').length} no alcanzaron a procesarse (el lote se detuvo antes). Siguen en «Por emitir».
                  </p>
                )}
                {resultado.vinc && <p className="text-xs text-slate-500">{resultado.vinc}</p>}
              </div>

              <div className="flex items-center justify-end gap-2 px-6 py-3.5 border-t border-[#efe8dd] bg-slate-50/60 flex-shrink-0">
                {/* REINTENTAR LAS QUE FALLARON · 27-10-2026: abre la revisión
                    con solo esas marcadas. Las emitidas ya tienen folio y la
                    revisión no las vuelve a marcar. */}
                {(() => {
                  const fallaron = resultado.detalle.filter(r => r.estado === 'error' && r.rut);
                  if (!fallaron.length) return null;
                  return (
                    <button onClick={() => { const ruts = new Set(fallaron.map(r => rutLimpio(r.rut))); setResultado(null); abrirPreview(ruts); }}
                      className="bg-white border border-[#efe8dd] hover:bg-slate-50 text-slate-700 px-4 py-1.5 rounded-lg text-xs font-medium">
                      Reintentar las {fallaron.length} que fallaron
                    </button>
                  );
                })()}
                <button onClick={() => setResultado(null)}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-1.5 rounded-lg text-xs font-medium transition-colors">
                  Cerrar
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      , document.body)}

      {/* Orden de compra, crédito/débito y fecha de facturación de UNA factura.
          Con `key` para que al abrir otra fila el panel se reconstruya: sin
          ella, React reusa el componente y deja los valores de la anterior. */}
      {datosDe && (
        <PanelDatosFacturacion
          key={datosDe.id}
          cobro={datosDe}
          formaDefault={resumen?.formaPagoDefault || null}
          onGuardar={guardarDatosFacturacion}
          onGuardarDefault={guardarFormaDefault}
          onCerrar={() => setDatosDe(null)}
        />
      )}

      {/* Los pagos parciales de UNA factura. Recarga la lista al cerrar porque un
          abono puede haber cerrado el cobro: si la fila se quedara en «pendiente»
          después de completarlo, habría que recargar la página para creerle. */}
      {correos.confirmacion && <ConfirmarEnvio datos={correos.confirmacion} onCerrar={correos.cerrarConfirmacion} />}
      {whatsappDe && (
        <WhatsappCobranza
          key={whatsappDe.id}
          empresaId={whatsappDe.empresaId}
          razonSocial={whatsappDe.razonSocial}
          facturas={facturasPorEscribir(whatsappDe)}
          telefono={gestion[whatsappDe.empresaId]?.telefono}
          contacto={(whatsappDe.personas || [])[0]?.nombre || whatsappDe.nombreRep || ''}
          yaContactado={gestion[whatsappDe.empresaId]?.ultimo ? 1 : 0}
          sessionId={user.sessionId}
          onEnviado={(texto) => (texto ? anotarGestion(whatsappDe, 'whatsapp', texto) : cargar())}
          onCerrar={() => setWhatsappDe(null)} />
      )}
      {pagarDe && (
        <RegistrarPagoCobro
          key={pagarDe.id}
          cobro={pagarDe}
          sessionId={user.sessionId}
          onListo={() => cargar()}
          onCerrar={() => setPagarDe(null)} />
      )}
      {fichaDe && (
        <FichaCobranza
          key={fichaDe}
          empresaId={fichaDe}
          soloCobranza={soloCobranza}
          sessionId={user.sessionId}
          onCambio={cargar}
          onCerrar={() => setFichaDe(null)} />
      )}
      {pagosDe && (
        <PanelPagosParciales
          key={pagosDe.id}
          cobro={pagosDe}
          sessionId={user.sessionId}
          onCambio={cargar}
          onCerrar={() => setPagosDe(null)}
        />
      )}
    </motion.div>
  );
};

export default CobrosMensuales;
