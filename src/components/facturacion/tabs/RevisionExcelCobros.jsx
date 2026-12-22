import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileSpreadsheet, Upload, X, Loader2, AlertTriangle } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { descargarRevisionExcelApi, previsualizarRevisionExcelApi, aplicarRevisionExcelApi } from '@/services/cobrosService';

// EXCEL DE REVISIÓN ANTES DE FACTURAR · 23-10-2026
// «Créame un Excel con los nombres y valores; si hay algo que modificar te lo
// edito y me lo arreglas de manera interna» (Felipe). Descargar → editar →
// subir → ver antes/después → aplicar. Nunca emite: después se factura igual.
// Regla: src/lib/revisionExcel.js · servidor: src/services/revisionCobros.js.

const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const NOMBRE_CAMPO = { monto: 'Neto', correo: 'Correo de envío', observacion: 'Observación' };
const valor = (c, v) => (c.campo === 'monto' ? (Number(v) === 0 ? '$0 · no se factura' : clp(v)) : (v || '(vacío)'));

const aBase64 = (archivo) => new Promise((ok, mal) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result));
  r.onerror = () => mal(new Error('No se pudo leer el archivo.'));
  r.readAsDataURL(archivo);
});

export default function RevisionExcelCobros({ sessionId, periodo, onAplicado }) {
  const input = useRef(null);
  const [bajando, setBajando] = useState(false);
  const [leyendo, setLeyendo] = useState(false);
  const [vista, setVista] = useState(null);       // { archivo, cambios, rechazos, sinCambios, filas }
  const [aplicando, setAplicando] = useState(false);

  const descargar = async () => {
    setBajando(true);
    try {
      const res = await descargarRevisionExcelApi(sessionId, periodo);
      if (!res.ok) throw new Error('No se pudo armar el Excel.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `revision-cobro-${periodo}.xlsx`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (e) {
      toast({ variant: 'destructive', title: 'Error', description: e.message });
    }
    setBajando(false);
  };

  const subir = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setLeyendo(true);
    try {
      const archivo = await aBase64(f);
      const res = await previsualizarRevisionExcelApi(sessionId, archivo);
      const d = await res.json();
      if (!d?.success) throw new Error(d?.message || 'No se pudo leer el archivo.');
      setVista({ archivo, nombre: f.name, ...d });
    } catch (err) {
      toast({ variant: 'destructive', title: 'No se pudo leer el Excel', description: err.message });
    }
    setLeyendo(false);
  };

  const aplicar = async () => {
    setAplicando(true);
    try {
      const res = await aplicarRevisionExcelApi(sessionId, vista.archivo);
      const d = await res.json();
      if (!d?.success) throw new Error(d?.message || 'No se aplicaron los cambios.');
      toast({ title: 'Revisión aplicada', description: `${d.aplicados} cambio(s). Nada se emitió: factura con el botón de siempre.` });
      setVista(null);
      onAplicado?.();
    } catch (err) {
      toast({ variant: 'destructive', title: 'No se aplicó', description: err.message });
    }
    setAplicando(false);
  };

  return (
    <>
      <div className="flex items-center rounded-lg border border-[#efe8dd] bg-white overflow-hidden flex-shrink-0">
        <button onClick={descargar} disabled={bajando}
          title="Descarga los cobros por emitir del mes para revisarlos en Excel"
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-60">
          {bajando ? <Loader2 size={13} className="animate-spin" /> : <FileSpreadsheet size={13} />} Excel para revisar
        </button>
        <button onClick={() => input.current?.click()} disabled={leyendo}
          title="Sube el Excel revisado: verás cada cambio antes de aplicarlo"
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 border-l border-[#efe8dd] disabled:opacity-60">
          {leyendo ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />} Subir revisado
        </button>
        <input ref={input} type="file" accept=".xlsx,.xls" className="hidden" onChange={subir} />
      </div>

      {vista && createPortal(
        <div className="ventana fixed inset-0 z-[140] bg-slate-900/45 flex items-center justify-center p-4" onClick={() => !aplicando && setVista(null)}>
          <div className="w-full max-w-3xl bg-white rounded-xl border border-slate-200 shadow-2xl max-h-[90dvh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div className="min-w-0">
                <h3 className="text-[13px] font-semibold text-slate-900">Revisión por Excel · {vista.nombre}</h3>
                <p className="text-xs text-slate-500">
                  {vista.filas} filas · {vista.cambios.length} cambio(s) · {vista.sinCambios} sin cambios · {vista.rechazos.length} con problema
                </p>
              </div>
              <button onClick={() => setVista(null)} className="text-slate-400 hover:text-slate-700"><X size={16} /></button>
            </div>

            <div className="flex-1 overflow-auto px-5 py-3 space-y-4">
              {vista.cambios.length === 0 ? (
                <p className="text-[12px] text-slate-500 py-4 text-center">El Excel no trae cambios: todo queda como está.</p>
              ) : (
                <table className="tarjetas w-full text-[12px]">
                  <thead>
                    <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
                      <th className="py-1.5 pr-3 font-medium">Empresa</th>
                      <th className="py-1.5 pr-3 font-medium">Qué cambia</th>
                      <th className="py-1.5 pr-3 font-medium">Antes</th>
                      <th className="py-1.5 font-medium">Después</th>
                    </tr>
                  </thead>
                  <tbody>
                    {vista.cambios.map((c, i) => (
                      <tr key={`${c.id}-${c.campo}-${i}`} className="border-b border-slate-100 last:border-0 align-top">
                        <td className="py-1.5 pr-3 text-slate-800">{c.empresa}</td>
                        <td className="py-1.5 pr-3 text-slate-600">{NOMBRE_CAMPO[c.campo] || c.campo}</td>
                        <td className="py-1.5 pr-3 text-slate-400 tabular-nums line-through decoration-slate-300">{valor(c, c.antes)}</td>
                        <td className="py-1.5 text-slate-900 tabular-nums">{valor(c, c.despues)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {vista.rechazos.length > 0 && (
                <div className="rounded-md border border-amber-200 bg-amber-50/70 p-3">
                  <p className="text-[12px] font-medium text-amber-900 flex items-center gap-1.5 mb-1.5">
                    <AlertTriangle size={13} /> No se aplican ({vista.rechazos.length})
                  </p>
                  <ul className="space-y-1">
                    {vista.rechazos.map((r, i) => (
                      <li key={`${r.id}-${i}`} className="text-[12px] text-amber-900">
                        <span className="font-medium">{r.empresa}</span> · {r.motivo}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-between gap-3">
              <p className="text-xs text-slate-400">Aplicar no emite facturas. Queda registrado quién cambió qué.</p>
              <div className="flex items-center gap-2">
                <button onClick={() => setVista(null)} className="text-[12px] font-medium text-slate-600 hover:text-slate-900 px-3 py-1.5">Cancelar</button>
                <button onClick={aplicar} disabled={aplicando || vista.cambios.length === 0}
                  className="text-[12px] font-medium bg-emerald-600 text-white px-3.5 py-1.5 rounded-md hover:bg-emerald-700 disabled:opacity-40">
                  {aplicando ? 'Aplicando…' : `Aplicar ${vista.cambios.length} cambio(s)`}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body)}
    </>
  );
}
