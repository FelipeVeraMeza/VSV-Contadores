// CONCILIACIÓN BANCARIA DE UNA EMPRESA · rehecha el 05-12-2026
// Antes cruzaba solo por monto en el navegador, juntaba todos los pagos en un
// asiento con la fecha del primero y no marcaba nada como conciliado. Ahora cada
// pago queda en Recaudaciones con su fecha y su asiento, y se puede deshacer.
// La oficina se concilia en Bancos › Pagos por aprobar: una sola conciliación.
// Backend: src/services/bancos/conciliacionEmpresa.js
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/components/ui/use-toast';
import { conciliacionApi, conciliarApi } from '@/services/tesoreriaService';
import { BTN_VERDE, CAMPO, Cargando, Falla, Panel, Vacio, clp, diaCorto } from '@/components/bancos/piezas';

export default function ConciliacionBancaria({ empresaId }) {
  const { user, selectedCompany } = useAuth();
  const sid = user?.sessionId;
  const id = empresaId || selectedCompany?.id;
  const qc = useQueryClient();
  const [cambios, setCambios] = useState({});        // movimiento → factura elegida ('' = ninguna)
  const [ocupado, setOcupado] = useState(false);
  const { data, isLoading, error } = useQuery({ queryKey: ['conciliacion-empresa', id], queryFn: () => conciliacionApi(sid, id), enabled: !!sid && !!id && id !== 'ALL' });
  const elegidaDe = (a) => cambios[a.id] ?? (a.seguro ? a.factura.id : '');
  const pares = useMemo(() => (data?.abonos || []).map((a) => ({ movimientoId: a.id, documentoId: cambios[a.id] ?? (a.seguro ? a.factura.id : '') })).filter((p) => p.documentoId), [data, cambios]);
  if (!id || id === 'ALL') return <Falla>Elige una empresa para conciliar su banco.</Falla>;
  if (isLoading) return <Cargando />;
  if (error) return <Falla>{error.message}</Falla>;
  if (data.principal) return <Panel titulo="Conciliación bancaria"><p className="px-4 py-6 text-sm text-slate-700">Los pagos de la oficina se concilian en <Link to="/bancos" className="font-medium text-emerald-700 underline">Bancos › Pagos por aprobar</Link>.</p></Panel>;

  const conciliar = async () => {
    setOcupado(true);
    try {
      const r = await conciliarApi(sid, id, pares);
      toast({ title: `${r.conciliados} pago(s) conciliados`, description: 'Quedaron en Recaudaciones, cada uno con su fecha.' });
      setCambios({});
      ['conciliacion-empresa', 'comprobantes', 'movimientos-bancarios'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    } catch (e) { toast({ variant: 'destructive', title: 'No se concilió ninguno', description: e.message }); } finally { setOcupado(false); }
  };
  const porId = new Map(data.facturas.map((f) => [f.id, f]));
  return (
    <Panel titulo="Conciliación bancaria" ayuda={`${data.abonos.length} pagos del banco sin conciliar · ${data.facturas.length} facturas por cobrar`}
      accion={<button className={BTN_VERDE} disabled={ocupado || !pares.length} onClick={conciliar}>Conciliar {pares.length || ''}</button>}>
      {!data.abonos.length && <Vacio>No hay pagos del banco por conciliar.</Vacio>}
      <ul className="divide-y divide-slate-100">
        {data.abonos.map((a) => {
          const opciones = [...new Map([a.factura, ...a.posibles].filter(Boolean).map((f) => [f.id, f])).values()];
          const otras = data.facturas.filter((f) => f.saldo >= a.abono - 1 && !opciones.some((o) => o.id === f.id)).slice(0, 100);
          const texto = (f) => `${f.folio} · ${f.cliente} · ${clp(f.saldo)}`;
          return (
            <li key={a.id} className="grid items-center gap-x-4 gap-y-1 px-4 py-2 text-xs sm:grid-cols-[4rem_minmax(0,1fr)_6rem_minmax(0,1.2fr)]">
              <span className="text-slate-500">{diaCorto(a.fecha)}</span>
              <span className="truncate text-slate-900" title={a.descripcion}>{a.descripcion}</span>
              <span className="font-medium tabular-nums sm:text-right">{clp(a.abono)}</span>
              <span>
                <select className={CAMPO} value={elegidaDe(a)} onChange={(e) => setCambios({ ...cambios, [a.id]: e.target.value })} aria-label={`Factura del pago de ${clp(a.abono)}`}>
                  <option value="">Elige la factura…</option>
                  {opciones.length > 0 && <optgroup label="Calzan con el monto">{opciones.map((f) => <option key={f.id} value={f.id}>{texto(f)}</option>)}</optgroup>}
                  {otras.length > 0 && <optgroup label="Abono a otra factura">{otras.map((f) => <option key={f.id} value={f.id}>{texto(f)}</option>)}</optgroup>}
                </select>
                {a.seguro && elegidaDe(a) === a.factura.id && <span className="text-[11px] text-emerald-700">El pagador calza con {porId.get(a.factura.id)?.cliente}</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
