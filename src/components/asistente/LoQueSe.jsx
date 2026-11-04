// ============================================================================
// «LO QUE SÉ» · lo que el equipo le enseñó a VSV AI
// ----------------------------------------------------------------------------
// Se le enseña conversando («aprendamos…», «recuerda que…»). Esta vista existe
// para lo otro: VER qué sabe, corregirlo y enseñarle algo escrito con calma.
//
// Lo que se le enseña lo usa con todo el equipo, salvo lo marcado «Solo para
// mí». Por eso se muestra quién lo enseñó: si el asistente responde algo raro,
// acá se ve de dónde lo sacó.
// ============================================================================
import React, { useEffect, useState } from 'react';
import { ArrowLeft, Brain, Loader2, Trash2, Users, User } from 'lucide-react';
import { listarConocimiento, ensenarConocimiento, olvidarConocimiento } from '@/services/asistenteService';
import MemoriaIA, { PESTANAS_MEMORIA } from './MemoriaIA';

const fecha = (f) => {
  try { return new Date(f).toLocaleDateString('es-CL', { day: 'numeric', month: 'short' }); } catch { return ''; }
};

export default function LoQueSe({ credenciales, onVolver }) {
  const [notas, setNotas] = useState(null);
  const [error, setError] = useState(null);
  const [texto, setTexto] = useState('');
  const [alcance, setAlcance] = useState('equipo');
  const [guardando, setGuardando] = useState(false);
  const [borrando, setBorrando] = useState(null);
  const [pestana, setPestana] = useState('notas');

  const cargar = () => listarConocimiento(credenciales).then(setNotas).catch(e => setError(e.message));
  useEffect(() => { cargar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const guardar = async () => {
    if (!texto.trim()) return;
    setGuardando(true); setError(null);
    try {
      await ensenarConocimiento({ texto: texto.trim(), alcance, ...credenciales });
      setTexto('');
      await cargar();
    } catch (e) { setError(e.message); } finally { setGuardando(false); }
  };

  const olvidar = async (id) => {
    setBorrando(id); setError(null);
    try {
      await olvidarConocimiento(id, credenciales);
      setNotas(n => n.filter(x => x.id !== id));
    } catch (e) { setError(e.message); } finally { setBorrando(null); }
  };

  const personales = (notas || []).filter(n => n.alcance === 'personal');
  const delEquipo = (notas || []).filter(n => n.alcance !== 'personal');

  const Lista = ({ titulo, icono: Icono, items }) => items.length > 0 && (
    <div>
      <p className="mb-1.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
        <Icono className="h-3 w-3" /> {titulo} · {items.length}
      </p>
      <ul className="space-y-1.5">
        {items.map(n => (
          <li key={n.id} className="group flex items-start gap-2 rounded-lg border border-[#efe8dd] bg-white px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-[12.5px] leading-relaxed text-slate-700">{n.texto}</p>
              <p className="mt-0.5 text-[10px] text-slate-400">{n.esMio ? 'Tú' : (n.autor || 'Alguien del equipo')} · {fecha(n.fecha)}</p>
            </div>
            {n.puedoOlvidar && (
              <button onClick={() => olvidar(n.id)} disabled={borrando === n.id} title="Olvidar"
                className="shrink-0 rounded-md p-1 text-slate-300 hover:bg-red-50 hover:text-red-500 disabled:opacity-50">
                {borrando === n.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-[#efe8dd] bg-white/60 px-4 py-2">
        <button onClick={onVolver} className="flex items-center gap-1 text-[12px] text-slate-500 hover:text-slate-800">
          <ArrowLeft className="h-3.5 w-3.5" /> Volver a la conversación
        </button>
      </div>

      <div className="flex gap-1 overflow-x-auto border-b border-[#efe8dd] bg-white/40 px-3 py-1.5">
        {[['notas', 'Notas'], ...PESTANAS_MEMORIA].map(([id, nombre]) => (
          <button key={id} onClick={() => setPestana(id)}
            className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium
              ${pestana === id ? 'bg-[#199b4d]/10 text-[#167a3e]' : 'text-slate-500 hover:bg-slate-100'}`}>
            {nombre}
          </button>
        ))}
      </div>

      {pestana !== 'notas' && <MemoriaIA pestana={pestana} credenciales={credenciales} />}

      {pestana === 'notas' && <div className="custom-scrollbar flex-1 space-y-4 overflow-y-auto p-4">
        <div className="flex items-start gap-2">
          <Brain className="mt-0.5 h-4 w-4 shrink-0 text-[#199b4d]" />
          <p className="text-[12.5px] leading-relaxed text-slate-600">
            Esto es lo que me han enseñado. Lo uso al responder; lo del equipo, con todos.
            Para enseñarme, dímelo en la conversación («aprende que…») o escríbelo acá.
          </p>
        </div>

        <div className="rounded-xl border border-[#efe8dd] bg-white p-3">
          <textarea value={texto} onChange={e => setTexto(e.target.value)} rows={2} maxLength={600}
            placeholder="Ej: TELEX paga después del día 10; no marcarla morosa antes."
            className="w-full resize-none bg-transparent text-[13px] text-slate-700 placeholder:text-slate-400 focus:outline-none" />
          <div className="mt-2 flex items-center justify-between">
            <div className="flex gap-1">
              {[['equipo', 'Para el equipo', Users], ['personal', 'Solo para mí', User]].map(([v, l, I]) => (
                <button key={v} onClick={() => setAlcance(v)}
                  className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px]
                    ${alcance === v ? 'border-[#199b4d]/40 bg-[#199b4d]/10 text-[#167a3e]' : 'border-[#efe8dd] text-slate-500'}`}>
                  <I className="h-3 w-3" /> {l}
                </button>
              ))}
            </div>
            <button onClick={guardar} disabled={!texto.trim() || guardando}
              className="flex items-center gap-1 rounded-lg bg-[#199b4d] px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-40">
              {guardando && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Enseñar
            </button>
          </div>
        </div>

        {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700">{error}</p>}

        {notas === null && !error && <Loader2 className="mx-auto h-4 w-4 animate-spin text-slate-300" />}
        {notas?.length === 0 && (
          <p className="text-center text-[12px] text-slate-400">Todavía no me han enseñado nada.</p>
        )}
        <Lista titulo="Solo para ti" icono={User} items={personales} />
        <Lista titulo="Del equipo" icono={Users} items={delEquipo} />
      </div>}
    </div>
  );
}
