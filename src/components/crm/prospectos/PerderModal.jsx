// MARCAR PERDIDO CON MOTIVO · 08-12-2026 (#53)
// Reemplaza el cuadro del navegador con texto libre, que dejó 132 «Cambio
// manual» en el historial. Lista cerrada + un detalle opcional.
import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { perderProspectosApi } from '@/services/prospectosService';
import { MOTIVOS_PERDIDA } from '@/lib/embudoProspectos';
import { Ventana, Opciones, BTN, INPUT } from './piezas';

export default function PerderModal({ ids, nombre, sessionId, motivoInicial = null, onCerrar, onListo }) {
  const [motivo, setMotivo] = useState(motivoInicial);
  const [detalle, setDetalle] = useState('');
  const [guardando, setGuardando] = useState(false);
  const guardar = async () => {
    if (!motivo) return;
    setGuardando(true);
    try {
      const d = await perderProspectosApi(sessionId, ids, motivo, detalle);
      toast({ title: 'Marcado como perdido', description: `${d.perdidos} prospecto(s) · ${motivo}` });
      onListo?.();
      onCerrar?.();
    } catch (e) {
      toast({ variant: 'destructive', title: 'No se guardó', description: e.message });
    }
    setGuardando(false);
  };
  return (
    <Ventana titulo="Marcar como perdido" subtitulo={ids.length === 1 ? nombre : `${ids.length} prospectos`} onCerrar={onCerrar} ocupado={guardando}
      pie={<>
        <button className={BTN} onClick={onCerrar} disabled={guardando}>Cancelar</button>
        <button onClick={guardar} disabled={guardando || !motivo}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-[12px] font-medium bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-40">
          {guardando && <Loader2 size={13} className="animate-spin" />} Marcar perdido
        </button>
      </>}>
      <p className="text-[12px] font-medium text-slate-600 mb-1.5">¿Por qué se perdió? <span className="text-rose-600">*</span></p>
      <Opciones opciones={MOTIVOS_PERDIDA.map((m) => [m, m])} valor={motivo} onCambio={setMotivo} />
      <p className="text-[12px] font-medium text-slate-600 mt-3 mb-1.5">Detalle (opcional)</p>
      <input value={detalle} onChange={(e) => setDetalle(e.target.value)} placeholder="Ej: le pareció caro el plan de $60.000" className={INPUT} />
      <p className="text-[11px] text-slate-500 mt-2">Se puede revivir después desde la pestaña Perdidos.</p>
    </Ventana>
  );
}
