// REVISIÓN DE LA CONCILIACIÓN · 21-12-2026
// Lo que no cuadra entre facturas, pagos de Flow y banco, con qué hacer en cada
// caso. Solo muestra: cada arreglo se hace donde corresponde (deshacer en
// «Pagos por aprobar», corregir la factura en Cobranza).
// Backend: src/services/bancos/salud.js
import { useCallback, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { saludConciliacionApi } from '@/services/conciliacionService';

const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const dia = (f) => (f ? String(f).slice(0, 10).split('-').reverse().join('-') : '—');
const TONO = { rojo: 'border-rose-200 bg-rose-50/40', ambar: 'border-amber-200 bg-amber-50/40' };

async function leer(res) {
  const d = await res.json().catch(() => ({}));
  if (!res.ok || d?.success === false) throw new Error(d?.message || `Error ${res.status}`);
  return d;
}

export function useRevision() {
  const { user } = useAuth();
  const sid = user?.sessionId;
  const [datos, setDatos] = useState(null);
  const cargar = useCallback(async () => {
    if (!sid) return;
    try { setDatos(await leer(await saludConciliacionApi(sid))); } catch { setDatos(null); }
  }, [sid]);
  // La bandeja lo carga junto con su propia lista (y lo recarga después de cada acción).
  return { datos, cargar };
}

const linea = (g, x) => {
  if (g.clave === 'revertidos') return `Orden ${x.orden} · ${clp(x.monto)} · ahora «${x.estado}»${x.folios ? ` · factura ${x.folios}` : ''} · pagado el ${dia(x.fechaPago)}`;
  if (g.clave === 'reabiertas') return `Factura ${x.folio} · ${x.cliente} · ${String(x.estado).toLowerCase().replace(/_/g, ' ')} · ${x.origen === 'flow' ? 'Flow' : 'transferencia'} de ${clp(x.monto)} aprobada el ${dia(x.aprobado)}`;
  return `Factura ${x.folio} · ${x.cliente} · servicio ${x.periodo || '—'} · marcada el ${dia(x.fechaPago)}${x.marcadaPor ? ` por ${x.marcadaPor}` : ''}`;
};

export default function RevisionConciliacion({ datos }) {
  if (!datos) return <div className="px-4 py-3 text-xs text-slate-400">Cargando la revisión…</div>;
  const c = datos.contadores || {};
  const viejos = c.porRevisarViejos || {};
  return (
    <div className="border-t border-[#efe8dd] bg-slate-50/50 px-4 py-2.5">
      <p className="text-xs text-slate-500">
        Lo que no cuadra entre facturas, Flow y banco. {datos.problemas ? `${datos.problemas} caso(s) por mirar.` : 'Nada raro: todo cuadra.'}
      </p>
      <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
        <li>Esperan más de {viejos.dias || 30} días: <strong className="tabular-nums">{viejos.flow?.n || 0}</strong> de Flow ({clp(viejos.flow?.monto)}) y <strong className="tabular-nums">{viejos.banco?.n || 0}</strong> transferencias ({clp(viejos.banco?.monto)})</li>
        <li>Links por anular en Flow: <strong className="tabular-nums">{c.enlacesPorAnular || 0}</strong></li>
        <li>Aprobados solos en 30 días: <strong className="tabular-nums">{c.automaticos30?.n || 0}</strong> ({clp(c.automaticos30?.monto)})</li>
      </ul>
      {datos.grupos.filter((g) => g.lista.length).map((g) => (
        <section key={g.clave} className={`mt-2 rounded-lg border ${TONO[g.tono]}`}>
          <p className="px-3 pt-2 text-xs font-semibold text-slate-900">{g.titulo} <span className="font-normal text-slate-500">· {g.lista.length}</span></p>
          <p className="px-3 text-xs text-slate-600">{g.ayuda}</p>
          <ul className="max-h-48 overflow-auto py-1">
            {g.lista.map((x) => <li key={`${g.clave}-${x.id}`} className="px-3 py-1 text-xs text-slate-700">{linea(g, x)}</li>)}
          </ul>
        </section>
      ))}
    </div>
  );
}
