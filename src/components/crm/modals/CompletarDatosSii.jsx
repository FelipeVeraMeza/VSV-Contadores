// «COMPLETAR DATOS DEL SII» · 06-10-2026 (punto G)
// Entra al SII con la «Clave SII · Empresa», muestra qué cambiaría en la ficha
// campo por campo, y aplica solo lo que se marque. Nada se pisa sin mirarlo.
import { useState } from 'react';
import { Loader2, DownloadCloud, X } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { fetchWithAuth } from '@/services/apiClient';

const sesion = () => {
  try { return JSON.parse(localStorage.getItem('user') || '{}').sessionId; } catch { return null; }
};

export default function CompletarDatosSii({ empresaId, tieneClaveEmpresa, onAplicado }) {
  const [leyendo, setLeyendo] = useState(false);
  const [resultado, setResultado] = useState(null);
  const [marcados, setMarcados] = useState(new Set());
  const [aplicando, setAplicando] = useState(false);

  const consultar = async () => {
    setLeyendo(true);
    try {
      const res = await fetchWithAuth(`/clientes/crm/${empresaId}/sii/consultar`, sesion(), { method: 'POST' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.message || 'No se pudo leer el SII.');
      setResultado(d);
      setMarcados(new Set(d.cambios.filter((c) => !c.actual).map((c) => c.campo)));
      if (!d.cambios.length) toast({ title: 'La ficha ya coincide con el SII', description: 'No hay datos nuevos que completar.' });
    } catch (e) {
      toast({ variant: 'destructive', title: 'Datos del SII', description: e.message });
    } finally {
      setLeyendo(false);
    }
  };

  const aplicar = async () => {
    setAplicando(true);
    try {
      const res = await fetchWithAuth(`/clientes/crm/${empresaId}/sii/aplicar`, sesion(), { method: 'POST', body: { campos: [...marcados] } });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.message || 'No se pudo aplicar.');
      toast({ title: 'Ficha actualizada con el SII', description: d.aplicados.join(', ') || 'Sin cambios' });
      setResultado(null);
      onAplicado?.();
    } catch (e) {
      toast({ variant: 'destructive', title: 'Datos del SII', description: e.message });
    } finally {
      setAplicando(false);
    }
  };

  return (
    <>
      <button onClick={consultar} disabled={leyendo}
        title={tieneClaveEmpresa ? 'Entra al SII con la clave de la empresa y propone los datos que faltan o difieren' : 'Falta la «Clave SII · Empresa» en Accesos y credenciales'}
        className="flex items-center gap-1.5 px-3 py-1.5 md:px-4 md:py-2 rounded-xl font-black uppercase tracking-widest text-[9px] md:text-[10px] bg-white text-slate-700 border border-[#efe8dd] hover:bg-slate-50 disabled:opacity-60">
        {leyendo ? <><Loader2 size={14} className="animate-spin" /> Leyendo el SII…</> : <><DownloadCloud size={14} /> Completar datos del SII</>}
      </button>

      {resultado?.cambios?.length > 0 && (
        <div className="fixed inset-0 z-[80] bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setResultado(null)}>
          <div className="bg-white rounded-xl border border-[#efe8dd] shadow-xl w-full max-w-xl max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between px-4 py-3 border-b border-[#efe8dd]">
              <div>
                <p className="text-sm font-semibold text-slate-900">Datos del SII para {resultado.datos?.razonSocial || 'la empresa'}</p>
                <p className="text-xs text-slate-500">Marca lo que quieres pasar a la ficha. Lo vacío viene marcado; lo que ya tiene un valor, no.</p>
              </div>
              <button onClick={() => setResultado(null)} className="text-slate-400 hover:text-slate-700" aria-label="Cerrar"><X size={16} /></button>
            </div>
            <div className="flex-1 overflow-auto divide-y divide-slate-100">
              {resultado.cambios.map((c) => (
                <label key={c.campo} className="flex items-start gap-3 px-4 py-2.5 text-xs cursor-pointer hover:bg-slate-50">
                  <input type="checkbox" className="mt-0.5 accent-emerald-600" checked={marcados.has(c.campo)}
                    onChange={() => setMarcados((m) => { const n = new Set(m); n.has(c.campo) ? n.delete(c.campo) : n.add(c.campo); return n; })} />
                  <span className="flex-1">
                    <span className="block font-medium text-slate-800">{c.etiqueta}</span>
                    <span className="block text-slate-400 line-through">{c.actual || 'vacío'}</span>
                    <span className="block text-emerald-700">{c.sii}</span>
                  </span>
                </label>
              ))}
              {resultado.datos?.actividades?.length > 1 && (
                <p className="px-4 py-2 text-[11px] text-slate-500">
                  Actividades en el SII: {resultado.datos.actividades.map((a) => `${a.descripcion}${a.codigo ? ` (${a.codigo})` : ''}`).join(' · ')}
                </p>
              )}
            </div>
            <div className="flex justify-end gap-2 px-4 py-3 border-t border-[#efe8dd]">
              <button onClick={() => setResultado(null)} className="h-8 px-3 rounded-md text-xs text-slate-600 hover:bg-slate-100">Cancelar</button>
              <button onClick={aplicar} disabled={!marcados.size || aplicando}
                className="h-8 px-3 rounded-md bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-40">
                {aplicando ? 'Aplicando…' : `Aplicar ${marcados.size} dato(s)`}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
