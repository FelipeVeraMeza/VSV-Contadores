// «TU BANCO» en el dashboard del cliente · 05-12-2026. Solo lectura; si la empresa
// no tiene cuentas cargadas, no aparece.
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/hooks/useAuth.jsx';
import { getBancoPortalApi } from '@/services/portalService';
import { Panel, clp, diaCorto } from '@/components/bancos/piezas';

export default function BancoCliente({ empresaId }) {
  const { user } = useAuth();
  const { data } = useQuery({
    queryKey: ['portal-banco', empresaId], enabled: !!user?.sessionId && !!empresaId,
    queryFn: async () => { const r = await getBancoPortalApi(user.sessionId, empresaId); return r.ok ? r.json() : null; },
  });
  if (!data?.cuentas?.length) return null;
  return (
    <Panel titulo="Tu banco" ayuda={data.cuentas.map((c) => `${c.nombre}: ${clp(c.saldo)} al ${diaCorto(c.al)}`).join(' · ')}>
      <ul className="max-h-72 divide-y divide-slate-100 overflow-auto">
        {data.movimientos.map((m) => (
          <li key={m.id} className="flex items-center gap-3 px-4 py-2 text-xs">
            <span className="w-14 shrink-0 text-slate-500">{diaCorto(m.fecha)}</span>
            <span className="min-w-0 flex-1 truncate text-slate-800">{m.descripcion}</span>
            {m.conciliado && <span className="shrink-0 text-[11px] text-emerald-700">Conciliado</span>}
            <span className={`tabular-nums ${m.monto < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>{m.monto > 0 ? '+' : ''}{clp(m.monto)}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
