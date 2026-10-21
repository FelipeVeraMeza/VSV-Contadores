// OFICINA VIRTUAL · ANEXOS DEL CORREO FINAL · 20-10-2026
// «Dominio Vigente Ene 26.pdf» y «recepción final.pdf» (Matías, 20-10-2026).
// NO van a git (traen nombres y cédulas de los dueños del inmueble): se suben
// acá y se guardan en la base. Los activos van, en este orden, en el correo con
// el contrato firmado.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Upload, Eye, ArrowUp, ArrowDown } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { toast } from '@/components/ui/use-toast';
import { ovAdmin, abrirBlob } from '@/services/ovApi';
import { BTN, Interruptor, ConfirmarEliminar } from '@/components/admin/AdminUI';
import { MAX_PDF_BYTES } from '@/lib/ovSolicitud';
import { kb, fechaHora, Vacio } from './comunesOv';

export default function AnexosOv() {
  const { user } = useAuth();
  const sid = user?.sessionId;
  const [lista, setLista] = useState(null);
  const [subiendo, setSubiendo] = useState(false);
  const [borrando, setBorrando] = useState(null);
  const input = useRef(null);
  const cargar = useCallback(async () => {
    try { setLista((await ovAdmin.anexos(sid)).anexos); }
    catch (e) { toast({ variant: 'destructive', title: 'No se pudieron cargar los anexos', description: e.message }); setLista([]); }
  }, [sid]);
  useEffect(() => { cargar(); }, [cargar]);

  const subir = async (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    if (f.size > MAX_PDF_BYTES) { toast({ variant: 'destructive', title: 'El PDF pesa más de 10 MB' }); return; }
    setSubiendo(true);
    try { await ovAdmin.subirAnexo(sid, f.name, f); toast({ title: `«${f.name}» subido` }); await cargar(); }
    catch (er) { toast({ variant: 'destructive', title: 'No se pudo subir', description: er.message }); }
    finally { setSubiendo(false); }
  };
  const editar = async (a, cambios) => {
    try { await ovAdmin.editarAnexo(sid, a.id, cambios); await cargar(); }
    catch (er) { toast({ variant: 'destructive', title: 'No se pudo guardar', description: er.message }); }
  };
  const mover = async (i, dir) => {
    const a = lista[i]; const b = lista[i + dir];
    if (!b) return;
    await ovAdmin.editarAnexo(sid, a.id, { orden: b.orden }).catch(() => {});
    await editar(b, { orden: a.orden === b.orden ? a.orden + dir : a.orden });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#efe8dd] bg-white px-4 py-3">
        <p className="max-w-xl text-[12px] text-slate-500">Los anexos activos se adjuntan, en este orden, al correo con el contrato firmado. Solo PDF, hasta 10 MB cada uno.</p>
        <input ref={input} type="file" accept="application/pdf" className="hidden" onChange={subir} />
        <button className={BTN.primario} disabled={subiendo} onClick={() => input.current?.click()}>{subiendo ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />} Subir anexo</button>
      </div>
      <div className="overflow-hidden rounded-xl border border-[#efe8dd] bg-white">
        {!lista ? <div className="flex justify-center py-12"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>
          : !lista.length ? <Vacio>No hay anexos. Sube «Dominio Vigente» y «recepción final» para que vayan en el correo final.</Vacio> : (
            <ul className="divide-y divide-[#f5f0e8]">
              {lista.map((a, i) => (
                <li key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                  <div className="flex flex-col">
                    <button aria-label="Subir" disabled={i === 0} onClick={() => mover(i, -1)} className="text-slate-400 hover:text-slate-800 disabled:opacity-20"><ArrowUp size={13} /></button>
                    <button aria-label="Bajar" disabled={i === lista.length - 1} onClick={() => mover(i, 1)} className="text-slate-400 hover:text-slate-800 disabled:opacity-20"><ArrowDown size={13} /></button>
                  </div>
                  <div className="min-w-[160px] flex-1">
                    <p className="truncate text-[13px] font-medium text-slate-800">{a.nombre}</p>
                    <p className="text-[11px] text-slate-400">{kb(a.tamano)} · {fechaHora(a.createdAt)}{a.subidoPor ? ` · ${a.subidoPor}` : ''}</p>
                  </div>
                  <Interruptor checked={a.activo} onChange={(v) => editar(a, { activo: v })} etiqueta={a.activo ? 'Va en el correo' : 'No va'} />
                  <button className={BTN.secundario} onClick={() => ovAdmin.anexoPdf(sid, a.id).then(abrirBlob)}><Eye size={13} /> Ver</button>
                  <ConfirmarEliminar confirmando={borrando === a.id} setConfirmando={(v) => setBorrando(v ? a.id : null)}
                    texto="Se borra el archivo. Si solo no quieres enviarlo, desactívalo."
                    onEliminar={async () => { await ovAdmin.borrarAnexo(sid, a.id).catch((er) => toast({ variant: 'destructive', title: er.message })); setBorrando(null); cargar(); }} />
                </li>
              ))}
            </ul>
          )}
      </div>
    </div>
  );
}
