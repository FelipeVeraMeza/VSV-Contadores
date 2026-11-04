// ============================================================================
// LA MEMORIA DE VSV AI · lo que sabe, lo que falla y qué modelo está en uso
// ----------------------------------------------------------------------------
//   Reglas  → «si preguntan X, responde Y» y «X significa Y», con quién las enseñó.
//   Base    → las preguntas con su fuente. Corregir acá sirve sin desplegar.
//   Frases  → lo que el modelo puede aprender. Solo entra lo que alguien aprueba.
//   Errores → qué le preguntan y no sabe. De acá sale qué enseñarle.
//   Modelos → entrenar, medir, activar y volver atrás. Uno peor no se puede activar.
// ============================================================================
import React, { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, RotateCcw, Trash2, X } from 'lucide-react';
import {
  listarReglas, olvidarRegla, leerBase, corregirEntrada, revisarEntrada, retirarEntrada,
  leerEjemplos, proponerEjemplo, decidirEjemplo, panelDeErrores,
  leerModelos, entrenarCandidato, activarModelo, descartarModelo,
} from '@/services/asistenteService';

export const PESTANAS_MEMORIA = [
  ['reglas', 'Reglas'], ['base', 'Base'], ['frases', 'Frases'], ['errores', 'Errores'], ['modelos', 'Modelos'],
];

const fecha = (f) => {
  try { return new Date(f).toLocaleDateString('es-CL', { day: 'numeric', month: 'short', year: '2-digit' }); } catch { return ''; }
};
const pct = (v) => (typeof v === 'number' ? `${Math.round(v * 100)} %` : '—');
const hoyMas = (dias) => new Date(Date.now() + dias * 864e5).toISOString().slice(0, 10);

const Tarjeta = ({ children, className = '' }) => (
  <div className={`rounded-lg border border-[#efe8dd] bg-white px-3 py-2 ${className}`}>{children}</div>
);
const Pie = ({ children }) => <p className="mt-1 text-[10px] text-slate-400">{children}</p>;
const Vacio = ({ children }) => <p className="py-4 text-center text-[12px] text-slate-400">{children}</p>;
const Boton = ({ children, tono = 'suave', ...props }) => (
  <button {...props}
    className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium disabled:opacity-40
      ${tono === 'fuerte' ? 'bg-[#199b4d] text-white' : tono === 'peligro' ? 'text-red-600 hover:bg-red-50' : 'text-slate-600 hover:bg-slate-100'}`}>
    {children}
  </button>
);
const Etiqueta = ({ children, tono = 'gris' }) => {
  const tonos = {
    gris: 'bg-slate-100 text-slate-500', verde: 'bg-[#199b4d]/10 text-[#167a3e]',
    ambar: 'bg-amber-100 text-amber-700', rojo: 'bg-red-100 text-red-700',
  };
  return <span className={`rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold ${tonos[tono]}`}>{children}</span>;
};

// Carga con su estado de error: sin la migración aplicada, la API lo dice y se muestra.
function useCarga(leer, deps = []) {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState(null);
  const recargar = async () => {
    try { setError(null); setDatos(await leer()); } catch (e) { setError(e.message); }
  };
  useEffect(() => { recargar(); }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return { datos, error, setError, recargar };
}

function Reglas({ credenciales }) {
  const { datos: reglas, error, setError, recargar } = useCarga(() => listarReglas(credenciales));
  const olvidar = async (id) => {
    try { await olvidarRegla(id, credenciales); await recargar(); } catch (e) { setError(e.message); }
  };
  return (
    <Marco error={error} cargando={reglas === null}>
      <p className="text-[12px] text-slate-500">
        Se enseñan conversando: «si preguntan por el horario, responde…» o «cuando diga los colgados me refiero a morosos».
        Sirven de inmediato en tu organización, pero nunca reemplazan un dato de VSV PRO ni una respuesta con fuente.
      </p>
      {reglas?.length === 0 && <Vacio>Todavía no hay reglas.</Vacio>}
      {reglas?.map((r) => (
        <Tarjeta key={r.id} className="flex items-start gap-2">
          <div className="min-w-0 flex-1 text-[12.5px] text-slate-700">
            {r.tipo === 'responde' ? <>Si preguntan «{r.origen}»: {r.destino}</> : <>«{r.origen}» significa «{r.destino}»</>}
            <Pie>{r.esMio ? 'Tú' : (r.autor || 'Alguien del equipo')} · {r.alcance === 'personal' ? 'solo para ti' : 'para el equipo'} · {fecha(r.fecha)}</Pie>
          </div>
          <Boton tono="peligro" title="Olvidar" onClick={() => olvidar(r.id)}><Trash2 className="h-3.5 w-3.5" /></Boton>
        </Tarjeta>
      ))}
    </Marco>
  );
}

function Base({ credenciales }) {
  const { datos: entradas, error, setError, recargar } = useCarga(() => leerBase(credenciales));
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState('todas');
  const [editando, setEditando] = useState(null);
  const [borrador, setBorrador] = useState({});
  const limite = hoyMas(30);

  const visibles = useMemo(() => (entradas || []).filter((e) => {
    if (filtro === 'sin_revisar' && e.revisadoAt) return false;
    if (filtro === 'por_caducar' && !(e.caducaEl && e.caducaEl <= limite)) return false;
    const q = busca.trim().toLowerCase();
    return !q || `${e.pregunta} ${e.respuesta} ${e.fuente}`.toLowerCase().includes(q);
  }), [entradas, busca, filtro, limite]);

  const hacer = async (fn) => {
    try { await fn(); setEditando(null); await recargar(); } catch (e) { setError(e.message); }
  };

  return (
    <Marco error={error} cargando={entradas === null}>
      <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar en la base…"
        className="w-full rounded-lg border border-[#efe8dd] bg-white px-3 py-1.5 text-[12.5px] focus:outline-none" />
      <div className="flex gap-1">
        {[['todas', `Todas · ${entradas?.length ?? 0}`],
          ['sin_revisar', `Sin revisar · ${(entradas || []).filter((e) => !e.revisadoAt).length}`],
          ['por_caducar', `Por caducar · ${(entradas || []).filter((e) => e.caducaEl && e.caducaEl <= limite).length}`]].map(([id, n]) => (
            <button key={id} onClick={() => setFiltro(id)}
              className={`rounded-full border px-2 py-0.5 text-[10.5px] ${filtro === id ? 'border-[#199b4d]/40 bg-[#199b4d]/10 text-[#167a3e]' : 'border-[#efe8dd] text-slate-500'}`}>{n}</button>
        ))}
      </div>
      {visibles.length === 0 && entradas && <Vacio>Nada con ese filtro.</Vacio>}
      {visibles.slice(0, 60).map((e) => (
        <Tarjeta key={e.id}>
          <p className="text-[12.5px] font-medium text-slate-700">{e.pregunta}</p>
          {editando === e.id ? (
            <div className="mt-1 space-y-1">
              <textarea rows={3} value={borrador.respuesta ?? ''} onChange={(x) => setBorrador({ ...borrador, respuesta: x.target.value })}
                className="w-full rounded border border-[#efe8dd] p-1.5 text-[12px] focus:outline-none" />
              <input value={borrador.fuente ?? ''} onChange={(x) => setBorrador({ ...borrador, fuente: x.target.value })} placeholder="Fuente"
                className="w-full rounded border border-[#efe8dd] p-1.5 text-[11.5px] focus:outline-none" />
              <label className="flex items-center gap-1 text-[11px] text-slate-500">
                Caduca el <input type="date" value={borrador.caducaEl ?? ''} onChange={(x) => setBorrador({ ...borrador, caducaEl: x.target.value || null })}
                  className="rounded border border-[#efe8dd] px-1 text-[11px]" />
              </label>
              <div className="flex justify-end gap-1">
                <Boton onClick={() => setEditando(null)}>Cancelar</Boton>
                <Boton tono="fuerte" onClick={() => hacer(() => corregirEntrada(e.id, { ...borrador, pregunta: e.pregunta }, credenciales))}>Guardar versión nueva</Boton>
              </div>
            </div>
          ) : (
            <>
              <p className="mt-0.5 whitespace-pre-line text-[12px] leading-relaxed text-slate-600">{e.respuesta}</p>
              <div className="mt-1 flex flex-wrap items-center gap-1">
                <Etiqueta tono={e.nivel === 'oficial' ? 'verde' : e.nivel === 'secundaria' ? 'ambar' : 'gris'}>{e.nivel}</Etiqueta>
                {e.revisadoAt ? <Etiqueta tono="verde">Revisó {e.revisadoPor}</Etiqueta> : <Etiqueta tono="ambar">Sin revisar</Etiqueta>}
                {e.caducaEl && <Etiqueta tono={e.caducaEl <= limite ? 'rojo' : 'gris'}>Caduca {e.caducaEl}</Etiqueta>}
              </div>
              <Pie>{e.fuente}</Pie>
              <div className="mt-1 flex justify-end gap-1">
                {!e.revisadoAt && <Boton onClick={() => hacer(() => revisarEntrada(e.id, credenciales))}><Check className="h-3 w-3" /> Revisada</Boton>}
                <Boton onClick={() => { setEditando(e.id); setBorrador({ respuesta: e.respuesta, fuente: e.fuente, caducaEl: e.caducaEl, fuenteUrl: e.fuenteUrl, formas: e.formas, prueba: e.prueba }); }}>Corregir</Boton>
                <Boton tono="peligro" onClick={() => { if (window.confirm('¿Retirar esta pregunta de la base?')) hacer(() => retirarEntrada(e.id, credenciales)); }}>Retirar</Boton>
              </div>
            </>
          )}
        </Tarjeta>
      ))}
      {visibles.length > 60 && <Pie>Mostrando 60 de {visibles.length}. Busca para acotar.</Pie>}
    </Marco>
  );
}

function Frases({ credenciales }) {
  const { datos, error, setError, recargar } = useCarga(() => leerEjemplos('pendiente', credenciales));
  const [frase, setFrase] = useState('');
  const [intencion, setIntencion] = useState('');
  const decidir = async (id, d) => {
    try { await decidirEjemplo(id, d, credenciales); await recargar(); } catch (e) { setError(e.message); }
  };
  const agregar = async () => {
    try {
      await proponerEjemplo({ frase, intencion, uso: 'medir', origen: 'real' }, credenciales);
      setFrase(''); await recargar();
    } catch (e) { setError(e.message); }
  };
  const conteo = datos?.conteo;
  return (
    <Marco error={error} cargando={datos === null}>
      <p className="text-[12px] text-slate-500">
        El modelo solo aprende de lo aprobado. Revisa que la frase no traiga el nombre de un cliente: el modelo es uno para todos.
      </p>
      {conteo && (
        <div className="flex flex-wrap gap-1">
          <Etiqueta tono="verde">{conteo.entrenar} para entrenar</Etiqueta>
          <Etiqueta tono={conteo.medir >= datos.minimoParaMedir ? 'verde' : 'ambar'}>{conteo.medir} de {datos.minimoParaMedir} para medir</Etiqueta>
          <Etiqueta>{conteo.pendientes} pendientes</Etiqueta>
        </div>
      )}
      {datos?.ejemplos?.length === 0 && <Vacio>No hay frases pendientes.</Vacio>}
      {datos?.ejemplos?.map((e) => (
        <Tarjeta key={e.id} className="flex items-start gap-2">
          <div className="min-w-0 flex-1 text-[12.5px] text-slate-700">
            «{e.frase}» → <b className="font-medium">{e.intencion}</b>
            <Pie>{e.uso === 'medir' ? 'Para medir' : 'Para entrenar'} · {e.propuesto_nombre || 'Sin autor'} · {fecha(e.created_at)}</Pie>
          </div>
          <Boton title="Aprobar" onClick={() => decidir(e.id, 'aprobar')}><Check className="h-3.5 w-3.5 text-[#199b4d]" /></Boton>
          <Boton title="Rechazar" tono="peligro" onClick={() => decidir(e.id, 'rechazar')}><X className="h-3.5 w-3.5" /></Boton>
        </Tarjeta>
      ))}
      <Tarjeta>
        <p className="text-[11px] font-semibold text-slate-500">Agregar una pregunta real para medir</p>
        <p className="text-[10.5px] text-slate-400">Nunca entra al entrenamiento: es con lo que se comprueba un modelo nuevo.</p>
        <input value={frase} onChange={(e) => setFrase(e.target.value)} placeholder="La pregunta, como la haría el equipo"
          className="mt-1 w-full rounded border border-[#efe8dd] p-1.5 text-[12px] focus:outline-none" />
        <div className="mt-1 flex gap-1">
          <input value={intencion} onChange={(e) => setIntencion(e.target.value)} placeholder="Intención correcta (ej: consultar_f29)"
            className="min-w-0 flex-1 rounded border border-[#efe8dd] p-1.5 text-[12px] focus:outline-none" />
          <Boton tono="fuerte" disabled={frase.trim().length < 3 || !intencion.trim()} onClick={agregar}>Agregar</Boton>
        </div>
      </Tarjeta>
    </Marco>
  );
}

function Errores({ credenciales }) {
  const [dias, setDias] = useState(30);
  const { datos, error } = useCarga(() => panelDeErrores(dias, credenciales), [dias]);
  const t = datos?.totales;
  return (
    <Marco error={error} cargando={datos === null}>
      <div className="flex items-center justify-between">
        <p className="text-[12px] text-slate-500">Preguntas de tu organización. Se borran solas a los 90 días.</p>
        <select value={dias} onChange={(e) => setDias(Number(e.target.value))} className="rounded border border-[#efe8dd] bg-white px-1 text-[11px]">
          {[7, 30, 90].map((d) => <option key={d} value={d}>{d} días</option>)}
        </select>
      </div>
      {t && (
        <div className="grid grid-cols-3 gap-1.5 text-center">
          {[['Preguntas', t.total], ['Respondió', t.respondio], ['Corregidas', t.corregidas], ['No supo', t.no_supo], ['Aclaró', t.aclaro], ['Error', t.error]].map(([n, v]) => (
            <Tarjeta key={n} className="!px-1"><p className="text-[15px] font-semibold text-slate-700">{v}</p><p className="text-[10px] text-slate-400">{n}</p></Tarjeta>
          ))}
        </div>
      )}
      {datos?.frases?.length === 0 && <Vacio>Sin fallas registradas en este período.</Vacio>}
      {datos?.frases?.map((f) => (
        <Tarjeta key={`${f.pregunta}-${f.ultima}`}>
          <p className="text-[12.5px] text-slate-700">{f.pregunta}</p>
          <div className="mt-1 flex flex-wrap gap-1">
            <Etiqueta tono="ambar">{f.veces} {f.veces === 1 ? 'vez' : 'veces'}</Etiqueta>
            <Etiqueta>{f.corregida ? 'Corregida' : f.resultado}</Etiqueta>
            {f.intencion && <Etiqueta>{f.intencion}</Etiqueta>}
          </div>
        </Tarjeta>
      ))}
    </Marco>
  );
}

function Modelos({ credenciales }) {
  const { datos, error, setError, recargar } = useCarga(() => leerModelos(credenciales));
  const [ocupado, setOcupado] = useState(null);
  const hacer = async (quien, fn) => {
    setOcupado(quien); setError(null);
    try { await fn(); await recargar(); } catch (e) { setError(e.message); } finally { setOcupado(null); }
  };
  const activar = (m) => {
    const motivo = window.prompt(m.yaEstuvoActivo
      ? `¿Por qué vuelves al modelo v${m.version}?`
      : `¿Por qué activas el modelo v${m.version}?`);
    if (motivo) hacer(m.id, () => activarModelo(m.id, motivo, credenciales));
  };
  const administra = datos?.administraLoGeneral;
  return (
    <Marco error={error} cargando={datos === null}>
      <p className="text-[12px] text-slate-500">
        Entrenar crea un candidato y lo mide contra el activo con las mismas preguntas. Uno que mide peor no se puede activar; volver a uno anterior siempre se puede.
      </p>
      {administra && (
        <Boton tono="fuerte" disabled={!!ocupado} onClick={() => hacer('entrenar', () => entrenarCandidato(credenciales))}>
          {ocupado === 'entrenar' ? <><Loader2 className="h-3 w-3 animate-spin" /> Entrenando, demora un par de minutos…</> : 'Entrenar un candidato'}
        </Boton>
      )}
      {datos?.modelos?.length === 0 && <Vacio>Todavía no hay modelos en la base.</Vacio>}
      {datos?.modelos?.map((m) => {
        const md = m.metricas || {};
        return (
          <Tarjeta key={m.id}>
            <div className="flex items-center justify-between gap-2">
              <p className="text-[12.5px] font-semibold text-slate-700">Modelo v{m.version}</p>
              <Etiqueta tono={m.estado === 'activo' ? 'verde' : m.estado === 'candidato' ? 'ambar' : 'gris'}>{m.estado}</Etiqueta>
            </div>
            <dl className="mt-1 grid grid-cols-2 gap-x-2 text-[11px] text-slate-500">
              <dt>Preguntas reales</dt><dd className="text-right">{md.medicion?.total ? `${pct(md.medicion.tasa)} de ${md.medicion.total}${md.medicion.tasaActivo !== undefined ? ` (activo ${pct(md.medicion.tasaActivo)})` : ''}` : 'sin medir'}</dd>
              <dt>Benchmark</dt><dd className="text-right">{md.benchmark ? `${pct(md.benchmark.total)}${md.benchmark.totalActivo !== undefined ? ` (activo ${pct(md.benchmark.totalActivo)})` : ''}` : '—'}</dd>
              <dt>Validación cruzada</dt><dd className="text-right">{pct(md.validacion?.tasa)}</dd>
            </dl>
            <Pie>{fecha(m.fecha)} · {m.frases ?? '?'} frases{m.activadoPor ? ` · activó ${m.activadoPor}` : ''}{m.motivo ? ` · «${m.motivo}»` : ''}</Pie>
            {administra && m.estado !== 'activo' && m.estado !== 'descartado' && m.conArtefacto && (
              <div className="mt-1 flex justify-end gap-1">
                {m.estado === 'candidato' && <Boton tono="peligro" disabled={!!ocupado} onClick={() => hacer(m.id, () => descartarModelo(m.id, credenciales))}>Descartar</Boton>}
                <Boton tono="fuerte" disabled={!!ocupado} onClick={() => activar(m)}>
                  {m.yaEstuvoActivo ? <><RotateCcw className="h-3 w-3" /> Volver a este</> : 'Activar'}
                </Boton>
              </div>
            )}
          </Tarjeta>
        );
      })}
    </Marco>
  );
}

function Marco({ error, cargando, children }) {
  return (
    <div className="custom-scrollbar flex-1 space-y-2 overflow-y-auto p-4">
      {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700">{error}</p>}
      {cargando && !error ? <Loader2 className="mx-auto h-4 w-4 animate-spin text-slate-300" /> : children}
    </div>
  );
}

export default function MemoriaIA({ pestana, credenciales }) {
  const Vista = { reglas: Reglas, base: Base, frases: Frases, errores: Errores, modelos: Modelos }[pestana];
  return Vista ? <Vista credenciales={credenciales} /> : null;
}
