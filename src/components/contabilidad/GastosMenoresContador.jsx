// ============================================================================
// CONTABILIDAD → GASTOS MENORES · la bandeja del contador · 10-11-2026
// ----------------------------------------------------------------------------
// «Los gastos se deben contabilizar automático (obvio que se debe autorizar por
//  el contador y ahí contabilizar) una vez el cliente suba la planilla» (Víctor).
//
// Cada planilla que sube el cliente llega acá con sus gastos y la cuenta que se
// propone por su concepto. El contador revisa (y si quiere cambia) la cuenta de
// cada gasto, elige con qué se pagó y autoriza: se generan los asientos, uno
// por mes. O rechaza con un motivo que le llega al cliente.
// Servidor: src/controllers/gastosMenores.controllers.js.
// ============================================================================
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, CheckCircle2, XCircle, Paperclip, AlertTriangle, FileSpreadsheet, Inbox } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { useAuth } from '@/hooks/useAuth';
import { listarGastosMenoresApi, contabilizarGastosApi, rechazarGastosApi } from '@/services/gastosMenoresService';
import { descargarAdjuntoApi } from '@/services/crmService';
import { asientosDeGastos } from '@/lib/gastosMenores';
import { clp } from '@/lib/montosCobro';

const fecha = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('-') : '');
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const nombreMes = (m) => `${MESES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const ESTADO = {
  pendiente: 'bg-amber-50 text-amber-800 ring-amber-200',
  contabilizado: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  rechazado: 'bg-red-50 text-red-700 ring-red-200',
};

function Envio({ envio, cuentas, contrapartidas, cuentaSinRespaldo, sessionId, onCambio }) {
  const pendiente = envio.estado === 'pendiente';
  const [elegidas, setElegidas] = useState(() => Object.fromEntries(envio.gastos.map((g) => [g.id, g.cuentaFinal || g.cuentaPropuesta])));
  const [contrapartida, setContrapartida] = useState(envio.contrapartida || contrapartidas[0]?.cuenta || '');
  const [trabajando, setTrabajando] = useState(false);
  const nombreCuenta = useMemo(() => Object.fromEntries(cuentas.map((c) => [c.codigo, c.nombre])), [cuentas]);

  // Vista previa de los asientos que se van a generar (la misma regla del servidor).
  const previa = useMemo(() => {
    try {
      return asientosDeGastos(envio.gastos.map((g) => ({ fecha: g.fecha, monto: g.monto, cuenta: elegidas[g.id], rut: g.rut })), contrapartida);
    } catch { return []; }
  }, [envio.gastos, elegidas, contrapartida]);

  const abrirAdjunto = async (a) => {
    try {
      const r = await descargarAdjuntoApi(sessionId, a.id);
      if (!r.ok) throw new Error();
      const url = URL.createObjectURL(await r.blob());
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch { toast({ variant: 'destructive', title: 'No se pudo abrir el archivo' }); }
  };

  const autorizar = async () => {
    if (!window.confirm(`¿Autorizar y contabilizar ${envio.cantidad} gastos por ${clp(envio.total)}? Se ${previa.length === 1 ? 'genera 1 asiento' : `generan ${previa.length} asientos`}.`)) return;
    setTrabajando(true);
    try {
      const cambios = Object.fromEntries(envio.gastos.filter((g) => elegidas[g.id] !== g.cuentaPropuesta).map((g) => [g.id, elegidas[g.id]]));
      const res = await contabilizarGastosApi(sessionId, envio.id, { contrapartida, cuentas: cambios });
      const d = await res.json();
      if (d?.success) {
        toast({ title: 'Gastos contabilizados', description: d.comprobantes.map((c) => `Comprobante N° ${c.numero} (${nombreMes(c.mes)})`).join(' · ') });
        onCambio();
      } else toast({ variant: 'destructive', title: 'No se contabilizó', description: d?.message || '' });
    } catch { toast({ variant: 'destructive', title: 'Error', description: 'No se pudo conectar con el servidor.' }); }
    setTrabajando(false);
  };

  const rechazar = async () => {
    const motivo = window.prompt('¿Qué tiene que corregir el cliente? (se le envía por correo tal cual)');
    if (motivo === null) return;
    if (motivo.trim().length < 5) { toast({ variant: 'destructive', title: 'Escribe el motivo', description: 'Al menos 5 letras: lo va a leer el cliente.' }); return; }
    setTrabajando(true);
    try {
      const res = await rechazarGastosApi(sessionId, envio.id, motivo.trim());
      const d = await res.json();
      if (d?.success) {
        toast({ title: 'Planilla rechazada', description: d.aviso?.enviado ? `Se le avisó al cliente (${d.aviso.para}).` : `No se pudo avisar al cliente (${d.aviso?.motivo}). Avísale tú.` });
        onCambio();
      } else toast({ variant: 'destructive', title: 'No se rechazó', description: d?.message || '' });
    } catch { toast({ variant: 'destructive', title: 'Error', description: 'No se pudo conectar con el servidor.' }); }
    setTrabajando(false);
  };

  return (
    <section className="rounded-2xl border border-[#efe8dd] bg-white shadow-sm">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#efe8dd] px-5 py-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <FileSpreadsheet className="h-4 w-4 text-[#199b4d]" />{envio.archivo || 'Planilla'}
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 ${ESTADO[envio.estado]}`}>{envio.estado}</span>
          </p>
          <p className="text-xs text-slate-500">
            {envio.cantidad} gasto{envio.cantidad === 1 ? '' : 's'} por <span className="font-semibold tabular-nums text-slate-800">{clp(envio.total)}</span>
            {' · '}enviada por {envio.enviadoPor || 'el cliente'} el {new Date(envio.enviadoAt).toLocaleDateString('es-CL')}
            {envio.revisadoPor && ` · revisada por ${envio.revisadoPor} el ${new Date(envio.revisadoAt).toLocaleDateString('es-CL')}`}
          </p>
          {envio.motivoRechazo && <p className="mt-1 text-xs text-red-700">Motivo: {envio.motivoRechazo}</p>}
        </div>
        {envio.adjuntos.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {envio.adjuntos.map((a) => (
              <button key={a.id} onClick={() => abrirAdjunto(a)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-50">
                <Paperclip className="h-3 w-3" />{a.nombre}
              </button>
            ))}
          </div>
        )}
      </header>

      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-3 py-2">Fecha</th><th className="px-3 py-2">Proveedor</th><th className="px-3 py-2">RUT</th>
              <th className="px-3 py-2">Concepto</th><th className="px-3 py-2">Respaldo</th>
              <th className="px-3 py-2 text-right">Monto</th><th className="px-3 py-2">Cuenta</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {envio.gastos.map((g) => {
              const cambiada = elegidas[g.id] !== g.cuentaPropuesta;
              return (
                <tr key={g.id} className={g.respaldo === 'Sin respaldo' ? 'bg-amber-50/40' : ''}>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{fecha(g.fecha)}</td>
                  <td className="px-3 py-2"><span className="font-medium text-slate-800">{g.proveedor}</span>{g.detalle && <span className="block text-slate-400">{g.detalle}</span>}</td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{g.rut || <span className="text-amber-700">sin RUT</span>}</td>
                  <td className="px-3 py-2">{g.concepto}</td>
                  <td className="px-3 py-2">{g.respaldo === 'Sin respaldo' ? <span className="font-semibold text-amber-700">Sin respaldo</span> : g.respaldo}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums font-medium">{clp(g.monto)}</td>
                  <td className="px-3 py-2">
                    {pendiente ? (
                      <select value={elegidas[g.id]} onChange={(e) => setElegidas((x) => ({ ...x, [g.id]: e.target.value }))}
                        className={`w-full min-w-[220px] rounded-md border px-2 py-1 text-xs ${cambiada ? 'border-sky-400 bg-sky-50' : 'border-slate-300'}`}>
                        {cuentas.map((c) => <option key={c.codigo} value={c.codigo}>{c.codigo} · {c.nombre}</option>)}
                      </select>
                    ) : (
                      <span>{g.cuentaFinal || g.cuentaPropuesta} · {nombreCuenta[g.cuentaFinal || g.cuentaPropuesta] || ''}</span>
                    )}
                    {pendiente && g.cuentaPropuesta === cuentaSinRespaldo && (
                      <span className="mt-0.5 block text-[10px] text-amber-700">Propuesta: rechazado tributario (sin respaldo)</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {pendiente && (
        <footer className="space-y-3 border-t border-[#efe8dd] px-5 py-4">
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-xs font-medium text-slate-600">¿Con qué se pagaron?
              <select value={contrapartida} onChange={(e) => setContrapartida(e.target.value)}
                className="ml-2 rounded-md border border-slate-300 px-2 py-1 text-xs">
                {contrapartidas.map((c) => <option key={c.cuenta} value={c.cuenta}>{c.cuenta} · {c.nombre}</option>)}
              </select>
            </label>
          </div>
          {previa.length > 0 && (
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
              <p className="mb-1 font-semibold text-slate-700">Se va a contabilizar (sin IVA: sin factura no hay crédito fiscal)</p>
              {previa.map((a) => {
                const porCuenta = a.lineas.filter((l) => l.debe > 0).reduce((acc, l) => { acc[l.cuenta] = (acc[l.cuenta] || 0) + l.debe; return acc; }, {});
                return (
                  <p key={a.mes} className="tabular-nums">
                    <span className="font-semibold capitalize">{nombreMes(a.mes)}</span> (al {fecha(a.fecha)}):{' '}
                    {Object.entries(porCuenta).map(([c, m]) => `Debe ${c} ${clp(m)}`).join(' · ')} · Haber {contrapartida} {clp(a.total)}
                  </p>
                );
              })}
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button onClick={rechazar} disabled={trabajando}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-50 disabled:opacity-50">
              <XCircle className="h-3.5 w-3.5" />Rechazar
            </button>
            <button onClick={autorizar} disabled={trabajando || !contrapartida}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#199b4d] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#147a3d] disabled:opacity-50">
              {trabajando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}Autorizar y contabilizar
            </button>
          </div>
        </footer>
      )}
    </section>
  );
}

export default function GastosMenoresContador({ empresaId }) {
  const { user } = useAuth();
  const [estado, setEstado] = useState('pendiente');
  const [datos, setDatos] = useState(null);

  const cargar = useCallback(async () => {
    if (!empresaId || !user?.sessionId) return;
    setDatos(null);
    try {
      const res = await listarGastosMenoresApi(user.sessionId, empresaId, estado);
      const d = await res.json();
      setDatos(d?.success ? d : { error: d?.message || 'No se pudieron cargar los gastos menores.' });
    } catch { setDatos({ error: 'No se pudo conectar con el servidor.' }); }
  }, [empresaId, user?.sessionId, estado]);
  useEffect(() => { cargar(); }, [cargar]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-slate-500">
          Las planillas de gastos sin factura que sube el cliente. Revisa la cuenta de cada gasto (viene propuesta por su concepto), elige con qué se pagaron y autoriza: se genera el asiento, uno por mes.
        </p>
        <div className="flex rounded-xl border border-[#efe8dd] bg-white p-1 text-xs font-bold">
          {[['pendiente', 'Por revisar'], ['todos', 'Todas']].map(([k, t]) => (
            <button key={k} onClick={() => setEstado(k)}
              className={`rounded-lg px-3 py-1.5 ${estado === k ? 'bg-[#199b4d] text-white' : 'text-slate-600 hover:bg-slate-50'}`}>{t}</button>
          ))}
        </div>
      </div>

      {!datos ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-[#199b4d]" /></div>
      ) : datos.error ? (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <AlertTriangle className="h-4 w-4" />{datos.error}
        </div>
      ) : datos.envios.length === 0 ? (
        <div className="flex flex-col items-center py-16 text-center text-slate-500">
          <Inbox className="mb-2 h-8 w-8 text-slate-300" />
          <p className="text-sm">{estado === 'pendiente' ? 'No hay planillas por revisar de esta empresa.' : 'Esta empresa todavía no ha enviado planillas.'}</p>
        </div>
      ) : (
        datos.envios.map((e) => (
          <Envio key={e.id} envio={e} cuentas={datos.cuentas} contrapartidas={datos.contrapartidas}
            cuentaSinRespaldo={datos.cuentaSinRespaldo} sessionId={user?.sessionId} onCambio={cargar} />
        ))
      )}
    </div>
  );
}
