import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Check, Search, AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { hoyChile, sumarDias } from '@/lib/hoyChile';
import SelectorFecha from '@/components/ui/SelectorFecha';
import { candidatosDeCobroApi, pagarCobroApi, sincronizarFlowApi } from '@/services/conciliacionService';
import { registrarAbonoApi } from '@/services/cobrosService';
import { sincronizarCuentaApi } from '@/services/bancoService';
import { MEDIOS_PAGO, NOMBRE_MEDIO, MEDIO_CON_VINCULO, coincideBusqueda, facturasQueCubre, repartirPago, decidirPagoManual, textoPagoDoble } from '@/lib/pagoDeCobro';

// «MARCAR PAGADA» CON EL MEDIO DE PAGO · 23-10-2026
// Flow → se elige el pago de Flow (el sistema sugiere «¿es este?»).
// Transferencia → se puede ligar el abono de la cartola, o registrarla a mano.
// Efectivo, cheque, tarjeta, otro → a mano, con fecha, quién pagó y nota.
// A mano también se puede pagar MENOS que la factura (10-11-2026): queda como
// abono por el endpoint de siempre (/cobros/:id/abonos) y la factura sigue
// pendiente por la diferencia. Ver decidirPagoManual.
// «Avisar al cliente» (10-11-2026): al guardar, el servidor le manda al cliente
// el correo de pago registrado. Viene marcado; se desmarca si no corresponde.
// Lógica pura y textos: src/lib/pagoDeCobro.js. Servidor: pagosFlow.pagarCobro.
// PAGOS DE FLOW RECIÉN HECHOS (11-11-2026): la lista sale de lo ya traído de
// Flow. Si se elige Flow y nada calza, se le pregunta a Flow en ese momento por
// los últimos días (una vez por diálogo) y también hay un botón para hacerlo.
// Antes, un pago de las 10:03 no aparecía hasta la pasada del día siguiente.
const DIAS_FLOW_AHORA = 3;

const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const fechaCorta = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('-') : '');
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const mesCorto = (p) => (p && /^\d{4}-\d{2}/.test(p) ? `${MESES[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}` : p || '');
// Una cartola con más de esto sin movimientos nuevos se avisa como atrasada.
const DIAS_CARTOLA_VIEJA = 7;
// Entre dos bajadas automáticas de la cartola (el robot tarda 1-2 minutos y
// entra al banco: no se repite por cada factura que se abre).
const HORAS_ENTRE_BAJADAS = 3;
const diasDesde = (iso) => Math.floor((Date.parse(`${hoyChile()}T12:00:00Z`) - Date.parse(`${String(iso).slice(0, 10)}T12:00:00Z`)) / 864e5);

// Un pago mayor a lo que debe esta factura puede pagar otras de la misma empresa
// (04-11-2026, KEOA GROUP: $35.700 por tres facturas de $11.900).
const FacturasDelPago = ({ monto, facturas, abierta, elegidas, onAlternar }) => {
  const marcadas = facturas.filter((f) => elegidas.includes(f.id));
  const { sobra, falta } = repartirPago(monto, marcadas);
  const debe = marcadas.reduce((s, f) => s + f.saldo, 0);
  const cubierto = debe >= monto - 1;
  return (
    <div className="rounded-lg border border-slate-200">
      <p className="px-3 py-2 text-[12px] font-medium text-slate-700 border-b border-slate-100">
        Este pago de {clp(monto)} supera la factura. ¿Paga también otras de la empresa?
      </p>
      {facturas.map((f) => {
        const marcada = elegidas.includes(f.id);
        return (
          <label key={f.id} className={`flex items-center gap-2.5 px-3 py-1.5 border-b border-slate-100 text-[12px] ${marcada ? 'bg-emerald-50/70' : ''} ${f.id === abierta ? '' : 'cursor-pointer'}`}>
            <input type="checkbox" className="accent-emerald-600" checked={marcada}
              disabled={f.id === abierta || (!marcada && cubierto)} onChange={() => onAlternar(f.id)} />
            <span className="flex-1 min-w-0 text-slate-800">N° {f.folio || 's/f'} · servicio {mesCorto(f.periodo)}{f.vence ? ` · vence ${fechaCorta(f.vence)}` : ''}</span>
            <span className="tabular-nums text-slate-700 shrink-0">{clp(f.saldo)}</span>
          </label>
        );
      })}
      <p className="px-3 py-2 text-[11px] text-slate-600">
        {marcadas.length} {marcadas.length === 1 ? 'factura' : 'facturas'} por <span className="tabular-nums">{clp(debe)}</span>
        {!sobra && !falta && <span className="text-emerald-700"> · calza exacto</span>}
        {sobra > 0 && <span className="text-amber-700"> · sobran {clp(sobra)}</span>}
        {falta > 0 && <span className="text-amber-700"> · la más nueva queda con abono parcial, faltan {clp(falta)}</span>}
      </p>
    </div>
  );
};

const FilaPago = ({ c, elegido, onElegir }) => (
  <button type="button" onClick={() => onElegir(c)}
    className={`w-full text-left px-3 py-2 border-b border-slate-100 last:border-0 flex items-start gap-2.5 hover:bg-slate-50 ${elegido ? 'bg-emerald-50/70' : ''}`}>
    <span className={`mt-0.5 h-3.5 w-3.5 rounded-full border shrink-0 flex items-center justify-center ${elegido ? 'border-emerald-600 bg-emerald-600' : 'border-slate-300'}`}>
      {elegido && <Check size={9} className="text-white" />}
    </span>
    <span className="min-w-0 flex-1">
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-[12px] text-slate-800 truncate">
          {c.pagadorNombre || c.pagador || c.detalle || 'Sin datos de quién pagó'}
        </span>
        <span className="text-[12px] font-medium text-slate-900 tabular-nums shrink-0">{clp(c.monto)}</span>
      </span>
      <span className="block text-[11px] text-slate-500 truncate">
        {fechaCorta(c.fecha)}
        {c.orden ? ` · orden ${c.orden}` : ''}
        {c.pagadorNombre && c.pagador ? ` · ${c.pagador}` : ''}
        {c.empresasPagador?.length ? ` · ${c.empresasPagador.slice(0, 2).join(', ')}` : ''}
      </span>
      {c.razones?.length > 0 && (
        <span className={`block text-[11px] truncate ${c.propuesto || c.puntos >= 90 ? 'text-emerald-700' : 'text-slate-400'}`}>
          {c.razones.join(' · ')}
        </span>
      )}
      {c.posibleDoble && (
        <span className="block text-[11px] text-amber-700 whitespace-normal" title={textoPagoDoble(c.posibleDoble)}>
          <AlertTriangle size={10} className="inline -mt-0.5 mr-1" />{textoPagoDoble(c.posibleDoble)}
        </span>
      )}
      {c.otraFactura && (
        <span className="block text-[11px] text-amber-700 truncate">
          El sistema lo asocia a la factura {c.otraFactura.folio || 's/folio'} de {c.otraFactura.empresa}
        </span>
      )}
    </span>
  </button>
);

const RegistrarPagoCobro = ({ cobro, sessionId, onListo, onCerrar }) => {
  const [medio, setMedio] = useState('');
  const [datos, setDatos] = useState(null);       // { cobro, sugerido, candidatos, cartola }
  const [cargando, setCargando] = useState(true);
  const [elegido, setElegido] = useState(null);   // candidato elegido
  const [sinVinculo, setSinVinculo] = useState(false); // transferencia registrada a mano
  const [buscar, setBuscar] = useState('');
  const [fecha, setFecha] = useState(hoyChile());
  const [pagadoPor, setPagadoPor] = useState('');
  const [nota, setNota] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [diferencia, setDiferencia] = useState(null); // mensaje del servidor a confirmar
  const [facturasPago, setFacturasPago] = useState([cobro.id]); // las que paga el pago elegido
  const [montoTexto, setMontoTexto] = useState('');   // vacío = paga todo lo que debe
  const [avisarCliente, setAvisarCliente] = useState(true);
  const [trayendoFlow, setTrayendoFlow] = useState(false);
  const [flowTraido, setFlowTraido] = useState(null); // { nuevos } de la última consulta a Flow
  const vivo = useRef(true);
  const yaPregunto = useRef(false);
  useEffect(() => { vivo.current = true; return () => { vivo.current = false; }; }, []);

  // `inicial`: al abrir. Si el sistema ya sabe que entró por Flow, parte ahí.
  const cargar = useCallback(async (inicial = false) => {
    try {
      const res = await candidatosDeCobroApi(sessionId, cobro.id);
      const d = await res.json();
      if (!vivo.current) return null;
      if (d?.success) {
        setDatos(d);
        if (inicial && d.sugerido?.flow) { setMedio('flow'); setElegido(d.sugerido.flow); }
        return d;
      }
      toast({ variant: 'destructive', title: 'No se pudieron buscar los pagos', description: d?.message || '' });
    } catch {
      if (vivo.current) toast({ variant: 'destructive', title: 'Error', description: 'No se pudieron buscar los pagos.' });
    }
    return null;
  }, [sessionId, cobro.id]);

  useEffect(() => {
    (async () => { await cargar(true); if (vivo.current) setCargando(false); })();
  }, [cargar]);

  // Le pregunta a Flow por los pagos de los últimos días y vuelve a buscar.
  // `solo`: la consulta automática; no molesta con avisos si no hubo nada.
  const traerDeFlow = useCallback(async (solo = false) => {
    if (trayendoFlow) return;
    yaPregunto.current = true;
    setTrayendoFlow(true);
    try {
      const hoy = hoyChile();
      const res = await sincronizarFlowApi(sessionId, sumarDias(hoy, -(DIAS_FLOW_AHORA - 1)), hoy, { desdeMarcarPagada: true });
      const r = await res.json();
      if (!vivo.current) return;
      if (!r?.success) {
        if (!solo) toast({ variant: 'destructive', title: 'No se pudo consultar Flow', description: r?.message || '' });
        return;
      }
      setFlowTraido({ nuevos: r.nuevos || 0 });
      if (r.nuevos || r.pagados) {
        const d = await cargar(false);
        // Si con lo nuevo hay uno que calza claro, se propone; lo elegido a mano no se toca.
        if (d?.sugerido?.flow) setElegido((e) => e || d.sugerido.flow);
      }
    } catch {
      if (vivo.current && !solo) toast({ variant: 'destructive', title: 'No se pudo consultar Flow' });
    } finally {
      if (vivo.current) setTrayendoFlow(false);
    }
  }, [sessionId, cargar, trayendoFlow]);

  // BAJAR LA CARTOLA SOLA · 16-11-2026. Al elegir «Transferencia» con la
  // cartola atrasada, se corre el robot del banco (el mismo de Bancos →
  // sincronizar) y se vuelven a buscar los pagos. Solo si la cuenta tiene la
  // clave guardada y no se intentó en las últimas horas: así no se lanza un
  // robot por cada factura que se abre. El botón «Actualizar ahora» lo fuerza.
  const [bajando, setBajando] = useState(false);
  const [resultadoBajada, setResultadoBajada] = useState(null); // { ok, texto }
  const yaIntento = useRef(false);
  const cuentaBanco = datos?.cuentaBanco || null;
  const cartolaAtrasada = !!datos?.cartolaHasta && diasDesde(datos.cartolaHasta) > DIAS_CARTOLA_VIEJA;
  const bajarCartola = useCallback(async () => {
    if (!cuentaBanco?.id || bajando) return;
    yaIntento.current = true;
    setBajando(true);
    setResultadoBajada(null);
    try {
      const res = await sincronizarCuentaApi(sessionId, cuentaBanco.id);
      const d = await res.json().catch(() => ({}));
      if (!vivo.current) return;
      if (res.ok) {
        setResultadoBajada({ ok: true, texto: d.nuevos ? `Cartola actualizada: ${d.nuevos} movimiento(s) nuevo(s).` : 'Cartola revisada: el banco no tenía movimientos nuevos.' });
        await cargar(false);
      } else {
        setResultadoBajada({ ok: false, texto: d.message || 'No se pudo bajar la cartola del banco.' });
      }
    } catch {
      if (vivo.current) setResultadoBajada({ ok: false, texto: 'No se pudo bajar la cartola del banco.' });
    }
    if (vivo.current) setBajando(false);
  }, [sessionId, cuentaBanco?.id, bajando, cargar]);
  // LA CARTOLA NO TIENE LAS FECHAS DE ESTA FACTURA · 01-12-2026 (folio 1366).
  // El servidor avisa cuando no hay ni un movimiento en los 60 días desde la
  // emisión (hoy: el hueco de junio a octubre). Buscar ahí no sirve —la lista
  // ofrecía abonos de noviembre de otros clientes— así que la transferencia se
  // registra directo con su fecha, y la fecha parte VACÍA: con «hoy» por
  // defecto, un pago de agosto quedaba fechado el día en que se anotó.
  const sinFechaEnCartola = datos?.cartolaSinFecha || null;
  useEffect(() => {
    if (medio !== 'transferencia' || sinVinculo || !cartolaAtrasada || !cuentaBanco?.conClave || yaIntento.current) return;
    const ultima = cuentaBanco.ultimaSincronizacion ? Date.parse(cuentaBanco.ultimaSincronizacion) : 0;
    if (Date.now() - ultima < HORAS_ENTRE_BAJADAS * 36e5) return;
    bajarCartola();
  }, [medio, sinVinculo, cartolaAtrasada, cuentaBanco, bajarCartola]);

  useEffect(() => {
    const alTeclear = (e) => { if (e.key === 'Escape') onCerrar(); };
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
  }, [onCerrar]);

  const origen = MEDIO_CON_VINCULO[medio] || null;
  const sugerencia = origen ? datos?.sugerido?.[origen] : null;

  // Eligió Flow y nada calza claro: puede ser un pago de hace un rato que aún no
  // se trae. Se pregunta una sola vez por diálogo.
  useEffect(() => {
    if (!cargando && origen === 'flow' && !sugerencia && !yaPregunto.current) traerDeFlow(true);
  }, [cargando, origen, sugerencia, traerDeFlow]);
  // MONTOS PARECIDOS PRIMERO · 01-12-2026. «No tiene mucho sentido que aparezca
  // una transferencia de 12 lucas para una factura de más de 300» (oficina,
  // folio 1368). Cuando nada calzaba, el orden era por fecha y el monto casi no
  // pesaba. Ahora: lo que propone el motor, después lo que tiene una pista
  // fuerte (orden de Flow, folio o correo del cliente: 50 puntos o más), y el
  // resto por cercanía al monto que se debe. Los abonos de menos de la mitad
  // de lo que debe, sin pista, quedan detrás de un botón; buscando se ve todo.
  const [verMenores, setVerMenores] = useState(false);
  const saldoLista = Math.round(datos?.cobro?.saldo ?? cobro.falta ?? 0);
  const { lista, menores } = useMemo(() => {
    const pista = (c) => !!c.propuesto || c.puntos >= 50;
    const todos = (datos?.candidatos || [])
      .filter((c) => c.origen === origen)
      .filter((c) => coincideBusqueda(c, buscar))
      .sort((a, b) => (Number(!!b.propuesto) - Number(!!a.propuesto))
        || (Number(pista(b)) - Number(pista(a)))
        || (Math.abs(Number(a.monto) - saldoLista) - Math.abs(Number(b.monto) - saldoLista))
        || String(b.fecha || '').localeCompare(String(a.fecha || '')));
    if (buscar.trim() || !saldoLista) return { lista: todos, menores: 0 };
    const esMenor = (c) => !pista(c) && Number(c.monto) < saldoLista / 2;
    const n = todos.filter(esMenor).length;
    return { lista: verMenores ? todos : todos.filter((c) => !esMenor(c)), menores: n };
  }, [datos, origen, buscar, saldoLista, verMenores]);

  const cambiarMedio = (m) => {
    setMedio(m);
    setDiferencia(null);
    const aMano = m === 'transferencia' && !!sinFechaEnCartola;
    setSinVinculo(aMano);
    if (aMano) setFecha('');
    setBuscar('');
    const o = MEDIO_CON_VINCULO[m];
    setElegido(o && !aMano ? (datos?.sugerido?.[o] || null) : null);
  };
  const registrarAMano = () => { setSinVinculo(true); setElegido(null); };

  const ligando = !!origen && !sinVinculo;
  const saldo = datos?.cobro?.saldo ?? cobro.falta ?? 0;
  const puedeGuardar = !!medio && !guardando && (
    ligando ? !!elegido : (!!fecha && (medio !== 'otro' || nota.trim().length > 0))
  );

  // Al cambiar de pago, se marcan solas las facturas solo si calzan exacto.
  const facturasEmpresa = useMemo(() => datos?.facturasEmpresa || [], [datos]);
  useEffect(() => {
    setDiferencia(null);
    setFacturasPago(elegido ? facturasQueCubre(elegido.monto, facturasEmpresa, cobro.id, elegido.fecha).ids : [cobro.id]);
  }, [elegido, facturasEmpresa, cobro.id]);
  const repartible = ligando && !!elegido && elegido.monto > saldo + 1 && facturasEmpresa.length > 1;
  const nFacturas = repartible ? facturasPago.length : 1;
  const alternarFactura = (id) => {
    setDiferencia(null);
    setFacturasPago((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id]));
  };

  const decision = !ligando ? decidirPagoManual(montoTexto, saldo) : null;

  // El texto del aviso que vuelve del servidor, para el toast.
  const textoAviso = (aviso) => (!avisarCliente || !aviso) ? ''
    : aviso.enviado ? ` · aviso enviado a ${aviso.para}` : ` · no se avisó al cliente: ${aviso.motivo}`;

  // Pago a mano por MENOS de lo que debe: es un abono.
  const guardarAbono = async () => {
    const res = await registrarAbonoApi(sessionId, cobro.id, {
      monto: String(decision.monto), fecha, medioPago: medio,
      nota: [pagadoPor ? `Pagó: ${pagadoPor}` : '', nota].filter(Boolean).join(' · ') || null,
      avisarCliente,
    });
    const d = await res.json();
    if (d?.success) {
      toast({ title: 'Abono registrado', description: `${cobro.razonSocial}${cobro.folio ? ` · folio ${cobro.folio}` : ''} · ${clp(decision.monto)} · ${NOMBRE_MEDIO[medio]} · quedan ${clp(d.saldo?.falta ?? decision.falta)}${textoAviso(d.aviso)}` });
      onListo?.();
      onCerrar();
    } else {
      toast({ variant: 'destructive', title: 'No se registró', description: d?.message || 'Revisa los datos.' });
    }
  };

  const guardar = async (aceptarDiferencia = false) => {
    if (!puedeGuardar) return;
    if (decision?.tipo === 'error') {
      toast({ variant: 'destructive', title: 'Revisa el monto', description: decision.mensaje });
      return;
    }
    setGuardando(true);
    try {
      if (decision?.tipo === 'abono') { await guardarAbono(); setGuardando(false); return; }
      const cuerpo = ligando
        ? {
          medio, pago: { origen: elegido.origen, id: elegido.id }, nota: nota || null, pagadoPor: pagadoPor || null, aceptarDiferencia,
          otrasFacturas: repartible ? facturasPago.filter((id) => id !== cobro.id) : [], avisarCliente,
        }
        : { medio, fecha, pagadoPor: pagadoPor || null, nota: nota || null, avisarCliente };
      const res = await pagarCobroApi(sessionId, cobro.id, cuerpo);
      const d = await res.json();
      if (d?.success) {
        const varias = d.ligado && d.aplicado?.length > 1;
        const abono = d.ligado && d.aplicado?.[0] && !varias && !d.aplicado[0].pagada;
        const folios = varias ? ` · folios ${d.aplicado.map((a) => a.folio).join(', ')}` : cobro.folio ? ` · folio ${cobro.folio}` : '';
        toast({
          title: varias ? `Pago aplicado a ${d.aplicado.length} facturas` : abono ? 'Abono registrado' : 'Factura pagada',
          description: `${cobro.razonSocial}${folios} · ${NOMBRE_MEDIO[medio]}${d.sobra ? ` · sobran ${clp(d.sobra)} por revisar` : ''}${textoAviso(d.aviso)}`,
        });
        onListo?.();
        onCerrar();
      } else if (d?.diferencia) {
        setDiferencia(d.message);
      } else {
        toast({ variant: 'destructive', title: 'No se registró', description: d?.message || 'Revisa los datos.' });
      }
    } catch {
      toast({ variant: 'destructive', title: 'Error', description: 'No se pudo registrar el pago.' });
    }
    setGuardando(false);
  };

  return createPortal(
    <div className="fixed inset-0 z-[140] bg-black/40 flex items-center justify-center p-4" onClick={onCerrar}>
      <div className="w-full max-w-xl bg-white rounded-xl border border-slate-200 shadow-2xl max-h-[92vh] flex flex-col"
           onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="min-w-0">
            <h3 className="text-[13px] font-semibold text-slate-900 truncate">Marcar pagada</h3>
            <p className="text-[11px] text-slate-500 truncate">
              {cobro.razonSocial}{cobro.folio ? ` · folio ${cobro.folio}` : ''} · debe <span className="tabular-nums">{clp(saldo)}</span> con IVA
            </p>
          </div>
          <button onClick={onCerrar} className="text-slate-400 hover:text-slate-700 shrink-0" title="Cerrar (Esc)"><X size={16} /></button>
        </div>

        <div className="px-5 py-3 border-b border-slate-100">
          <p className="text-[11px] font-medium text-slate-600 mb-1.5">¿Cómo se pagó?</p>
          <div className="flex flex-wrap gap-1.5">
            {MEDIOS_PAGO.map((m) => (
              <button key={m} type="button" onClick={() => cambiarMedio(m)}
                className={`text-[12px] px-2.5 py-1 rounded-md border transition-colors ${medio === m
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-white border-slate-200 text-slate-700 hover:border-slate-400'}`}>
                {NOMBRE_MEDIO[m]}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-auto">
          {cargando && (
            <p className="px-5 py-6 text-[12px] text-slate-400 flex items-center gap-2 justify-center">
              <Loader2 size={13} className="animate-spin" /> Buscando pagos sin ligar…
            </p>
          )}

          {!cargando && origen && !sinVinculo && (
            <div className="px-5 py-3 space-y-3">
              {origen === 'banco' && bajando && (
                <div className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 flex items-start gap-2">
                  <Loader2 size={14} className="text-sky-600 mt-0.5 shrink-0 animate-spin" />
                  <p className="text-[12px] text-sky-800">
                    Bajando la cartola del {cuentaBanco?.banco || 'banco'}… tarda uno o dos minutos y la lista se actualiza sola.
                    Si no quieres esperar, registra la transferencia a mano.
                  </p>
                </div>
              )}
              {origen === 'banco' && !bajando && resultadoBajada && (
                <p className={`text-[12px] ${resultadoBajada.ok ? 'text-emerald-700' : 'text-red-600'}`}>{resultadoBajada.texto}</p>
              )}
              {origen === 'banco' && !bajando && cartolaAtrasada && (
                <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 flex items-start gap-2">
                  <AlertTriangle size={14} className="text-amber-600 mt-0.5 shrink-0" />
                  <div className="text-[12px] text-amber-800 flex-1">
                    <p>
                      La cartola de la oficina llega solo hasta el <strong>{fechaCorta(datos.cartolaHasta)}</strong>:
                      los depósitos posteriores todavía no aparecen.
                    </p>
                    {cuentaBanco?.conClave ? (
                      <button type="button" onClick={bajarCartola}
                        className="mt-1.5 text-[12px] font-medium text-amber-900 bg-white border border-amber-300 rounded-md px-2.5 py-0.5 hover:bg-amber-100">
                        Actualizar cartola ahora
                      </button>
                    ) : (
                      <p className="mt-1">
                        {cuentaBanco
                          ? <>La cuenta {cuentaBanco.banco} no tiene la clave guardada, así que no se puede bajar sola. Guárdala una vez en <strong>Bancos → Cuentas</strong> y desde ahí se actualiza al elegir «Transferencia».</>
                          : <>Carga las cartolas nuevas en <strong>Bancos</strong>.</>}
                        {' '}Mientras tanto, registra la transferencia a mano.
                      </p>
                    )}
                  </div>
                </div>
              )}
              {sugerencia ? (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3">
                  <p className="text-[12px] font-medium text-emerald-800 mb-1">
                    ¿Es este {origen === 'flow' ? 'pago de Flow' : 'abono de la cartola'}?
                  </p>
                  <div className="rounded-md bg-white border border-emerald-100">
                    <FilaPago c={sugerencia} elegido={elegido?.id === sugerencia.id} onElegir={setElegido} />
                  </div>
                </div>
              ) : (
                <p className="text-[12px] text-slate-500">
                  {origen === 'flow'
                    ? 'No hay un pago de Flow que calce claro con esta factura. Búscalo en la lista.'
                    : 'Ningún abono de la cartola calza claro. Búscalo en la lista o regístrala a mano.'}
                </p>
              )}

              {/* Arriba y como botón (01-12-2026): abajo de la lista, como
                  enlace, la oficina no lo veía y concluía que no se podía
                  poner la fecha del pago. */}
              {medio === 'transferencia' && (
                <button type="button" onClick={registrarAMano}
                  className="w-full text-left rounded-md border border-slate-300 bg-slate-50 hover:bg-slate-100 px-3 py-2 text-[12px] text-slate-800">
                  <span className="font-medium">¿No está en la lista o pagó en otra fecha?</span>{' '}
                  Registrar la transferencia con la fecha del pago →
                </button>
              )}

              <div>
                <div className="flex items-center gap-2 border border-slate-200 rounded-md px-2.5 py-1.5 focus-within:border-slate-400">
                  <Search size={13} className="text-slate-400 shrink-0" />
                  <input value={buscar} onChange={(e) => setBuscar(e.target.value)}
                    placeholder={origen === 'flow' ? 'Buscar por monto, nombre, correo u orden de Flow' : 'Buscar por monto o glosa'}
                    className="w-full text-[12px] text-slate-800 focus:outline-none" />
                </div>
                <div className="mt-2 border border-slate-200 rounded-md max-h-64 overflow-auto">
                  {lista.length === 0 ? (
                    <p className="px-3 py-4 text-[12px] text-slate-400 text-center">
                      {origen === 'flow'
                        ? (trayendoFlow
                          ? 'Buscando pagos recientes en Flow…'
                          : flowTraido
                            ? `No hay pagos de Flow sin ligar con esa búsqueda. Ya se consultó a Flow por los últimos ${DIAS_FLOW_AHORA} días: si pagó antes, tráelo en Bancos → «Traer pagos de Flow».`
                            : 'No hay pagos de Flow sin ligar con esa búsqueda. Si el pago es reciente, usa «Consultar Flow ahora».')
                        : datos?.cartola ? (menores ? 'Ningún abono se acerca a lo que debe.' : 'No hay abonos sin conciliar con esa búsqueda.') : 'No hay cartola de la oficina cargada.'}
                    </p>
                  ) : lista.map((c) => (
                    <FilaPago key={`${c.origen}-${c.id}`} c={c} elegido={elegido?.id === c.id} onElegir={setElegido} />
                  ))}
                </div>
                {menores > 0 && (
                  <button type="button" onClick={() => setVerMenores((v) => !v)}
                    className="mt-1.5 text-[11px] text-slate-500 hover:text-slate-800 underline underline-offset-2">
                    {verMenores
                      ? 'Ocultar los abonos chicos'
                      : `Ver ${menores} abono${menores === 1 ? '' : 's'} de menos de ${clp(saldoLista / 2)} (la mitad de lo que debe)`}
                  </button>
                )}
                {origen === 'flow' && (
                  <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-400">
                    <span>
                      {trayendoFlow ? (
                        <span className="inline-flex items-center gap-1"><Loader2 size={11} className="animate-spin" /> Consultando a Flow…</span>
                      ) : flowTraido ? (
                        `Flow consultado recién · ${flowTraido.nuevos ? `${flowTraido.nuevos} pago${flowTraido.nuevos === 1 ? '' : 's'} nuevo${flowTraido.nuevos === 1 ? '' : 's'}` : 'sin pagos nuevos'}`
                      ) : 'La lista tiene los pagos ya traídos de Flow.'}
                    </span>
                    <button type="button" disabled={trayendoFlow} onClick={() => traerDeFlow(false)}
                      className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 disabled:opacity-50 shrink-0">
                      <RefreshCw size={11} /> Consultar Flow ahora
                    </button>
                  </div>
                )}
              </div>

              {repartible && (
                <FacturasDelPago monto={Math.round(elegido.monto)} facturas={facturasEmpresa} abierta={cobro.id}
                  elegidas={facturasPago} onAlternar={alternarFactura} />
              )}

              {medio === 'flow' && (
                <p className="text-[11px] text-slate-400">
                  Si pagó por Flow pero el pago no aparece, elige «Otro» y anota la orden de Flow.
                </p>
              )}
            </div>
          )}

          {!cargando && medio && (!origen || sinVinculo) && (
            <div className="px-5 py-3 grid grid-cols-2 gap-3">
              {sinVinculo && sinFechaEnCartola && (
                <div className="col-span-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 flex items-start gap-2">
                  <AlertTriangle size={14} className="text-amber-600 mt-0.5 shrink-0" />
                  <p className="text-[12px] text-amber-800">
                    La cartola cargada no tiene movimientos entre el {fechaCorta(sinFechaEnCartola.desde)} y
                    el {fechaCorta(sinFechaEnCartola.hasta)}, así que este pago no puede aparecer ahí.
                    Indica la <strong>fecha en que se pagó</strong>.
                  </p>
                </div>
              )}
              {sinVinculo && (
                <button type="button" onClick={() => setSinVinculo(false)}
                  className="col-span-2 text-left text-[12px] text-slate-600 underline underline-offset-2 hover:text-slate-900">
                  ← Volver a buscar en la cartola
                </button>
              )}
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Fecha del pago {!fecha && <span className="text-red-600 font-normal">· elige la fecha</span>}
                </label>
                <SelectorFecha value={fecha} max={hoyChile()} onChange={setFecha} ariaLabel="Fecha del pago" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Quién pagó <span className="text-slate-400 font-normal">· opcional</span>
                </label>
                <input value={pagadoPor} onChange={(e) => setPagadoPor(e.target.value)} maxLength={150}
                  placeholder="Nombre de quien pagó"
                  className="w-full border border-slate-300 rounded-md px-2.5 py-1.5 text-[13px] text-slate-900 focus:outline-none focus:border-slate-500" />
              </div>
              <div className="col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Monto pagado <span className="text-slate-400 font-normal">· con IVA · vacío = paga todo ({clp(saldo)})</span>
                </label>
                <input value={montoTexto} onChange={(e) => setMontoTexto(e.target.value)} inputMode="numeric"
                  placeholder={clp(saldo)}
                  className="w-full border border-slate-300 rounded-md px-2.5 py-1.5 text-[13px] text-slate-900 tabular-nums focus:outline-none focus:border-slate-500" />
                {decision?.tipo === 'abono' && (
                  <p className="mt-1 text-[11px] text-amber-700">Queda como abono: la factura sigue pendiente por {clp(decision.falta)}.</p>
                )}
                {decision?.tipo === 'error' && <p className="mt-1 text-[11px] text-red-600">{decision.mensaje}</p>}
              </div>
            </div>
          )}

          {!cargando && medio && (
            <div className="px-5 pb-3">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Nota {medio === 'otro' && !ligando
                  ? <span className="text-red-600 font-normal">· obligatoria: ¿cuál fue el medio?</span>
                  : <span className="text-slate-400 font-normal">· opcional</span>}
              </label>
              <input value={nota} onChange={(e) => setNota(e.target.value)} maxLength={500}
                placeholder={medio === 'otro' ? 'Ej.: depósito en caja, pago de Flow orden SP…' : 'Ej.: comprobante enviado por WhatsApp'}
                className="w-full border border-slate-300 rounded-md px-2.5 py-1.5 text-[13px] text-slate-900 focus:outline-none focus:border-slate-500" />
            </div>
          )}
        </div>

        {diferencia && (
          <div className="mx-5 mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 flex items-start gap-2">
            <AlertTriangle size={14} className="text-amber-600 mt-0.5 shrink-0" />
            <p className="text-[12px] text-amber-800 flex-1">{diferencia}</p>
            <button onClick={() => guardar(true)} disabled={guardando}
              className="text-[12px] font-medium text-amber-900 bg-white border border-amber-300 rounded-md px-2.5 py-1 hover:bg-amber-100 shrink-0">
              Sí, confirmar
            </button>
          </div>
        )}

        {medio && (
          <label className="mx-5 mb-2 flex items-center gap-2 text-[12px] text-slate-700 cursor-pointer">
            <input type="checkbox" className="accent-emerald-600" checked={avisarCliente}
              onChange={(e) => setAvisarCliente(e.target.checked)} />
            Avisar al cliente por correo que su pago quedó registrado
          </label>
        )}

        <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-between gap-3">
          <p className="text-[11px] text-slate-400 truncate">
            {!medio ? 'Elige cómo se pagó.' : ligando
              ? (elegido ? `Se liga el pago de ${clp(elegido.monto)} del ${fechaCorta(elegido.fecha)}.` : 'Elige el pago de la lista.')
              : 'Queda registrado con tu nombre.'}
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <button onClick={onCerrar} className="text-[12px] font-medium text-slate-600 hover:text-slate-900 px-3 py-1.5">Cancelar</button>
            <button onClick={() => guardar(false)} disabled={!puedeGuardar}
              className="text-[12px] font-medium bg-emerald-600 text-white px-3.5 py-1.5 rounded-md hover:bg-emerald-700 disabled:opacity-40">
              {guardando ? 'Guardando…' : ligando ? (nFacturas > 1 ? `Ligar pago y marcar ${nFacturas} pagadas` : 'Ligar pago y marcar pagada') : decision?.tipo === 'abono' ? 'Registrar abono' : 'Marcar pagada'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body);
};

export default RegistrarPagoCobro;
