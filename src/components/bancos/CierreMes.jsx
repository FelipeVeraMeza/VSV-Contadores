// CIERRE DEL MES: revisado, cuadrado y congelado · 05-12-2026
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Lock, Unlock, ListChecks } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/components/ui/use-toast';
import { hoyChile } from '@/lib/hoyChile';
import { cerrarMesApi, informeMesApi, mesApi, mesConDetalleApi, reabrirMesApi } from '@/services/tesoreriaService';
import { BTN, clp } from './piezas';
import ConciliacionMes from './ConciliacionMes';

// `enLinea` (08-12-2026): va en la fila de los meses, sin franja propia, para
// no gastar un renglón entero de la pantalla. El texto largo queda en el título.
export default function CierreMes({ cuentaId, periodo, enLinea = false }) {
  const BOTON = enLinea ? BTN.replace('h-8 px-3', 'h-7 px-2') : BTN;
  const { user } = useAuth();
  const sid = user?.sessionId;
  const qc = useQueryClient();
  const [ocupado, setOcupado] = useState(false);
  const [viendo, setViendo] = useState(null);           // el mes con sus movimientos (21-12-2026)
  const { data: m } = useQuery({ queryKey: ['banco-mes', cuentaId, periodo], queryFn: () => mesApi(sid, cuentaId, periodo), enabled: !!sid && !!periodo, retry: false });
  if (!m) return null;
  const admin = user?.rol === 'Administrador';
  const hacer = async (fn, listo) => {
    setOcupado(true);
    try { const r = await fn(); if (listo) toast({ title: listo }); qc.invalidateQueries({ queryKey: ['banco-mes', cuentaId] }); return r; } catch (e) { toast({ variant: 'destructive', title: 'No se pudo', description: e.message }); return null; } finally { setOcupado(false); }
  };
  const cerrar = () => {
    const aunque = m.porRevisar > 0;
    if (aunque && !window.confirm(`Quedan ${m.porRevisar} abonos sin revisar en este mes. ¿Cerrarlo igual?`)) return;
    hacer(() => cerrarMesApi(sid, cuentaId, periodo, aunque), 'Mes cerrado');
  };
  const bajar = async () => {
    const b = await hacer(() => informeMesApi(sid, cuentaId, periodo));
    if (!b) return;
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(b), download: `conciliacion-${periodo}.pdf` });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  const largo = m.cerrado ? `Cerrado${m.cerrado.nombre ? ` por ${m.cerrado.nombre}` : ''}: no se puede cambiar.`
    : m.contabilidad.conAsientos ? `Contabilidad dice ${clp(m.contabilidad.saldo)} · diferencia con el banco ${clp(m.contabilidad.diferencia)}`
      : 'La cuenta Banco todavía no tiene asientos en Contabilidad.';
  const corto = m.cerrado ? 'Mes cerrado'
    : m.contabilidad.conAsientos ? `Contabilidad: dif. ${clp(m.contabilidad.diferencia)}`
      : 'Sin asientos en Contabilidad';
  return (
    <div className={enLinea
      ? 'shrink-0 flex items-center gap-1.5 pb-1 text-xs text-slate-500'
      : 'flex flex-wrap items-center gap-2 border-b border-[#efe8dd] bg-slate-50 px-3 py-2 text-xs text-slate-600'}>
      <span className={enLinea ? 'whitespace-nowrap' : 'mr-auto'} title={enLinea ? largo : undefined}>
        {m.cerrado && <Lock size={12} className="mr-1 inline" />}
        {enLinea ? corto : largo}
      </span>
      <button className={BOTON} disabled={ocupado} onClick={async () => { const d = await hacer(() => mesConDetalleApi(sid, cuentaId, periodo)); if (d) setViendo(d); }}
        title={m.listo ? 'El mes está listo para cerrar.' : 'Qué falta para cerrar el mes.'}>
        <ListChecks size={13} /> Conciliación{m.lista ? ` ${m.lista.filter((x) => x.ok).length}/${m.lista.length}` : ''}
      </button>
      <button className={BOTON} disabled={ocupado} onClick={bajar}><FileText size={13} /> Informe PDF</button>
      {viendo && <ConciliacionMes mes={viendo} nombreCuenta={cuentaId} onCerrar={() => setViendo(null)} />}
      {admin && m.cerrado && <button className={BOTON} disabled={ocupado} onClick={() => hacer(() => reabrirMesApi(sid, cuentaId, periodo), 'Mes reabierto')}><Unlock size={13} /> Reabrir</button>}
      {admin && !m.cerrado && periodo < hoyChile().slice(0, 7) && <button className={BOTON} disabled={ocupado} onClick={cerrar}><Lock size={13} /> Cerrar mes</button>}
    </div>
  );
}
