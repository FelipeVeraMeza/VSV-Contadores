// PAPELERA · 08-12-2026 (#64). Lo eliminado se archiva y se puede restaurar.
import React, { useEffect, useState } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { papeleraApi, restaurarPersonaApi } from '@/services/prospectosService';
import { Ventana, BTN, BTN_CHICO, fechaCorta } from './piezas';

export default function PapeleraModal({ sessionId, onCerrar, onCambio }) {
  const [lista, setLista] = useState(null);
  const [ocupado, setOcupado] = useState(null);
  useEffect(() => { papeleraApi(sessionId).then((d) => setLista(d.personas || [])).catch(() => setLista([])); }, [sessionId]);
  const restaurar = async (p) => {
    setOcupado(p.id);
    try {
      await restaurarPersonaApi(sessionId, p.id);
      setLista((l) => l.filter((x) => x.id !== p.id));
      toast({ title: 'Restaurado', description: `${p.nombreCompleto} volvió a la lista.` });
      onCambio?.();
    } catch (e) { toast({ variant: 'destructive', title: 'No se restauró', description: e.message }); }
    setOcupado(null);
  };
  return (
    <Ventana titulo="Papelera" subtitulo="Prospectos eliminados o archivados. Restaurar los devuelve tal como estaban." onCerrar={onCerrar}
      pie={<button className={BTN} onClick={onCerrar}>Cerrar</button>}>
      {lista === null ? <div className="flex justify-center py-6"><Loader2 className="animate-spin text-slate-400" /></div>
        : !lista.length ? <p className="text-[13px] text-slate-500 py-4 text-center">La papelera está vacía.</p>
          : (
            <ul className="divide-y divide-slate-100">
              {lista.map((p) => (
                <li key={p.id} className="flex items-center gap-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] text-slate-900 truncate">{p.nombreCompleto}</p>
                    <p className="text-[11px] text-slate-500">{p.telefonos?.[0] || 'sin teléfono'} · archivado {fechaCorta(p.eliminadoAt)}</p>
                  </div>
                  <button className={BTN_CHICO} disabled={ocupado === p.id} onClick={() => restaurar(p)}>
                    {ocupado === p.id ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />} Restaurar
                  </button>
                </li>
              ))}
            </ul>
          )}
    </Ventana>
  );
}
