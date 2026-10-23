import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Check, Search, AlertTriangle, Loader2 } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { hoyChile } from '@/lib/hoyChile';
import { candidatosDeCobroApi, pagarCobroApi } from '@/services/conciliacionService';
import { MEDIOS_PAGO, NOMBRE_MEDIO, MEDIO_CON_VINCULO, coincideBusqueda } from '@/lib/pagoDeCobro';

// «MARCAR PAGADA» CON EL MEDIO DE PAGO · 23-10-2026
// Flow → se elige el pago de Flow (el sistema sugiere «¿es este?»).
// Transferencia → se puede ligar el abono de la cartola, o registrarla a mano.
// Efectivo, cheque, tarjeta, otro → a mano, con fecha, quién pagó y nota.
// Lógica pura y textos: src/lib/pagoDeCobro.js. Servidor: pagosFlow.pagarCobro.

const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const fechaCorta = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('-') : '');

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

  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const res = await candidatosDeCobroApi(sessionId, cobro.id);
        const d = await res.json();
        if (!vivo) return;
        if (d?.success) {
          setDatos(d);
          // Si el sistema ya sabe que entró por Flow, el diálogo parte ahí.
          if (d.sugerido?.flow) { setMedio('flow'); setElegido(d.sugerido.flow); }
        } else {
          toast({ variant: 'destructive', title: 'No se pudieron buscar los pagos', description: d?.message || '' });
        }
      } catch {
        if (vivo) toast({ variant: 'destructive', title: 'Error', description: 'No se pudieron buscar los pagos.' });
      }
      if (vivo) setCargando(false);
    })();
    return () => { vivo = false; };
  }, [sessionId, cobro.id]);

  useEffect(() => {
    const alTeclear = (e) => { if (e.key === 'Escape') onCerrar(); };
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
  }, [onCerrar]);

  const origen = MEDIO_CON_VINCULO[medio] || null;
  const sugerencia = origen ? datos?.sugerido?.[origen] : null;
  const lista = useMemo(() => (datos?.candidatos || [])
    .filter((c) => c.origen === origen)
    .filter((c) => coincideBusqueda(c, buscar)), [datos, origen, buscar]);

  const cambiarMedio = (m) => {
    setMedio(m);
    setDiferencia(null);
    setSinVinculo(false);
    setBuscar('');
    const o = MEDIO_CON_VINCULO[m];
    setElegido(o ? (datos?.sugerido?.[o] || null) : null);
  };

  const ligando = !!origen && !sinVinculo;
  const saldo = datos?.cobro?.saldo ?? cobro.falta ?? 0;
  const puedeGuardar = !!medio && !guardando && (
    ligando ? !!elegido : (medio !== 'otro' || nota.trim().length > 0)
  );

  const guardar = async (aceptarDiferencia = false) => {
    if (!puedeGuardar) return;
    setGuardando(true);
    try {
      const cuerpo = ligando
        ? { medio, pago: { origen: elegido.origen, id: elegido.id }, nota: nota || null, pagadoPor: pagadoPor || null, aceptarDiferencia }
        : { medio, fecha, pagadoPor: pagadoPor || null, nota: nota || null };
      const res = await pagarCobroApi(sessionId, cobro.id, cuerpo);
      const d = await res.json();
      if (d?.success) {
        const abono = d.ligado && d.aplicado?.[0] && !d.aplicado[0].pagada;
        toast({
          title: abono ? 'Abono registrado' : 'Factura pagada',
          description: `${cobro.razonSocial}${cobro.folio ? ` · folio ${cobro.folio}` : ''} · ${NOMBRE_MEDIO[medio]}${d.sobra ? ` · sobran ${clp(d.sobra)} por revisar` : ''}`,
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
                        ? 'No hay pagos de Flow sin ligar con esa búsqueda. Si el pago es reciente, tráelo en Bancos → «Traer pagos de Flow».'
                        : datos?.cartola ? 'No hay abonos sin conciliar con esa búsqueda.' : 'No hay cartola de la oficina cargada.'}
                    </p>
                  ) : lista.map((c) => (
                    <FilaPago key={`${c.origen}-${c.id}`} c={c} elegido={elegido?.id === c.id} onElegir={setElegido} />
                  ))}
                </div>
              </div>

              {medio === 'transferencia' && (
                <button type="button" onClick={() => { setSinVinculo(true); setElegido(null); }}
                  className="text-[12px] text-slate-600 underline underline-offset-2 hover:text-slate-900">
                  No está en la cartola: registrar la transferencia a mano
                </button>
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
              {sinVinculo && (
                <button type="button" onClick={() => setSinVinculo(false)}
                  className="col-span-2 text-left text-[12px] text-slate-600 underline underline-offset-2 hover:text-slate-900">
                  ← Volver a buscar en la cartola
                </button>
              )}
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Fecha del pago</label>
                <input type="date" value={fecha} max={hoyChile()} onChange={(e) => setFecha(e.target.value)}
                  className="w-full border border-slate-300 rounded-md px-2.5 py-1.5 text-[13px] text-slate-900 focus:outline-none focus:border-slate-500" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Quién pagó <span className="text-slate-400 font-normal">· opcional</span>
                </label>
                <input value={pagadoPor} onChange={(e) => setPagadoPor(e.target.value)} maxLength={150}
                  placeholder="Nombre de quien pagó"
                  className="w-full border border-slate-300 rounded-md px-2.5 py-1.5 text-[13px] text-slate-900 focus:outline-none focus:border-slate-500" />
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
              {guardando ? 'Guardando…' : ligando ? 'Ligar pago y marcar pagada' : 'Marcar pagada'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body);
};

export default RegistrarPagoCobro;
