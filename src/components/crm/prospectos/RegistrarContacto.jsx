// REGISTRAR UN CONTACTO · 08-12-2026 (#7, #50, #51)
// Canal + resultado + próximo paso, en dos o tres clics. Sin próximo paso no se
// guarda (salvo «no le interesa» o «número equivocado», que cierran la puerta):
// así ningún prospecto abierto queda sin fecha.
import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { registrarIntentoApi } from '@/services/prospectosService';
import { CANALES, RESULTADOS } from '@/lib/embudoProspectos';
import { Ventana, Opciones, BTN, BTN_VERDE, INPUT, PROXIMOS } from './piezas';

const PROXIMO_SUGERIDO = { respondio: 'manana', agendado: '3d', no_contesta: '3d', enviado: '3d' };

export default function RegistrarContacto({ persona, sessionId, canalInicial = 'whatsapp', onCerrar, onListo, onProponerPerder }) {
  const [canal, setCanal] = useState(canalInicial);
  const [resultado, setResultado] = useState(null);
  const [proximo, setProximo] = useState(null);
  const [fecha, setFecha] = useState('');
  const [titulo, setTitulo] = useState('');
  const [nota, setNota] = useState('');
  const [guardando, setGuardando] = useState(false);
  const cierra = resultado === 'no_interesa' || resultado === 'numero_malo';
  const cuando = fecha || proximo;

  const elegirResultado = (r) => { setResultado(r); if (!proximo && PROXIMO_SUGERIDO[r]) setProximo(PROXIMO_SUGERIDO[r]); };

  const guardar = async () => {
    if (!resultado || (!cierra && !cuando)) return;
    setGuardando(true);
    try {
      const d = await registrarIntentoApi(sessionId, persona.id, { canal, resultado, proximo: cierra ? null : cuando, nota, tituloProximo: titulo });
      toast({ title: 'Contacto registrado', description: d.proximo ? `Próximo contacto: ${d.proximo.split('-').reverse().join('-')}` : 'Quedó en su historial.' });
      onListo?.(d);
      if (d.proponerPerder) onProponerPerder?.(d.proponerPerder);
      onCerrar?.();
    } catch (e) {
      toast({ variant: 'destructive', title: e.datos?.tope ? 'Tope de hoy' : 'No se registró', description: e.message });
    }
    setGuardando(false);
  };

  return (
    <Ventana titulo="Registrar contacto" subtitulo={persona.nombreCompleto || '(sin nombre)'} onCerrar={onCerrar} ocupado={guardando}
      pie={<>
        <button className={BTN} onClick={onCerrar} disabled={guardando}>Cancelar</button>
        <button className={BTN_VERDE} onClick={guardar} disabled={guardando || !resultado || (!cierra && !cuando)}>
          {guardando && <Loader2 size={13} className="animate-spin" />} Guardar
        </button>
      </>}>
      <div className="space-y-3">
        <div>
          <p className="text-[12px] font-medium text-slate-600 mb-1.5">Por dónde</p>
          <Opciones opciones={Object.entries(CANALES)} valor={canal} onCambio={setCanal} />
        </div>
        <div>
          <p className="text-[12px] font-medium text-slate-600 mb-1.5">Qué pasó</p>
          <Opciones opciones={Object.entries(RESULTADOS)} valor={resultado} onCambio={elegirResultado} />
        </div>
        {!cierra && (
          <div>
            <p className="text-[12px] font-medium text-slate-600 mb-1.5">Próximo paso <span className="text-rose-600">*</span></p>
            <Opciones opciones={PROXIMOS} valor={fecha ? null : proximo} onCambio={(k) => { setProximo(k); setFecha(''); }} />
            <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} className={INPUT} aria-label="Otra fecha" />
              <input value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder="Qué hacer (opcional): «Enviar cotización»" className={INPUT} />
            </div>
          </div>
        )}
        {cierra && (
          <p className="text-[12px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2">
            Al guardar te propondremos marcarlo como perdido con su motivo.
          </p>
        )}
        <div>
          <p className="text-[12px] font-medium text-slate-600 mb-1.5">Nota (opcional)</p>
          <textarea rows={2} value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Lo que dijo, lo que se le prometió…" className={`${INPUT} resize-none`} />
        </div>
      </div>
    </Ventana>
  );
}
