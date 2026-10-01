// =====================================================================
// VÍNCULOS DE UNA TAREA
// ---------------------------------------------------------------------
// «En una tarea hay un hijo y ese hijo lo completé; yo puedo vincular ese
// hijo a otro hijo de otra tarea para indicar que está ok?»
//
// Antes esto se escribía a mano en la descripción —un UUID pegado— y el
// sistema no sabía nada. Acá el vínculo es un dato, se ve desde las dos
// tareas y se puede deshacer.
//
// LO QUE ESTE PANEL NO HACE
// No cierra nada solo. Al completar una tarea, `SugerenciasAlCompletar`
// AVISA de lo que quedaría resuelto y ofrece un botón; pulsarlo es un acto
// explícito. `tarea` no guarda historial de estados, así que un cierre
// automático equivocado no se podría deshacer.
// =====================================================================
import React from 'react';
import { Link2, X, Search, ArrowRight, ArrowLeft, Ban, Copy, Check } from 'lucide-react';
import {
    listarVinculosApi, crearVinculoApi, eliminarVinculoApi,
    listarTareasApi,
} from '@/services/crmService';
import { ESTADO_PUNTO } from './estilos';
import { conExito } from '@/services/apiClient';
import { toast } from '@/components/ui/use-toast';

// Cómo se dice cada vínculo EN LA FICHA DE ESTA TAREA. Los tipos entrantes ya
// vienen invertidos del servidor: «A bloquea a B» leído desde B es «me bloquea».
const ETIQUETA = {
    duplica:        { texto: 'es lo mismo que',  icono: Copy,      color: 'text-violet-600' },
    duplicada_por:  { texto: 'es lo mismo que',  icono: Copy,      color: 'text-violet-600' },
    bloquea:        { texto: 'bloquea a',        icono: Ban,       color: 'text-red-600' },
    bloqueada_por:  { texto: 'está bloqueada por', icono: Ban,     color: 'text-red-600' },
    relacionada:    { texto: 'tiene que ver con', icono: Link2,    color: 'text-slate-500' },
};

const TIPOS_ELEGIBLES = [
    { valor: 'duplica',     nombre: 'Es lo mismo que…',  ayuda: 'la misma cosa anotada en dos lugares' },
    { valor: 'bloquea',     nombre: 'Bloquea a…',        ayuda: 'la otra no puede avanzar hasta que esta termine' },
    { valor: 'relacionada', nombre: 'Tiene que ver con…', ayuda: 'se relacionan, sin que una dependa de la otra' },
];

export default function VinculosTarea({ sessionId, tareaId, onCambio }) {
    const [vinculos, setVinculos] = React.useState([]);
    const [cargando, setCargando] = React.useState(true);
    const [abriendo, setAbriendo] = React.useState(false);

    const cargar = React.useCallback(async () => {
        if (!tareaId) return;
        setCargando(true);
        try {
            // `fetchWithAuth` devuelve la Response cruda, no los datos: sin
            // el .json() la lista sale siempre vacía y sin ningún error.
            const r = await listarVinculosApi(sessionId, tareaId);
            const d = await r.json();
            setVinculos(d?.vinculos || []);
        } catch { setVinculos([]); }
        finally { setCargando(false); }
    }, [sessionId, tareaId]);

    React.useEffect(() => { cargar(); }, [cargar]);

    // conExito: el servidor rechaza vínculos inválidos (consigo misma, de otra
    // organización, repetidos) y antes la pantalla los daba por hechos.
    const quitar = async (id) => {
        try {
            await conExito(eliminarVinculoApi(sessionId, id));
            await cargar();
            onCambio?.();
        } catch (e) { toast({ variant: 'destructive', title: 'No se pudo quitar el vínculo', description: e.message }); }
    };

    return (
        <section className="mt-4">
            <header className="flex items-center justify-between mb-2">
                <h4 className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
                    <Link2 size={13} />
                    Vínculos{vinculos.length ? ` · ${vinculos.length}` : ''}
                </h4>
                <button
                    type="button"
                    onClick={() => setAbriendo(v => !v)}
                    className="text-xs text-slate-500 hover:text-slate-900 px-1.5 py-0.5 rounded hover:bg-slate-100"
                >
                    {abriendo ? 'Cancelar' : 'Vincular'}
                </button>
            </header>

            {abriendo && (
                <BuscadorDeTarea
                    sessionId={sessionId}
                    excluir={tareaId}
                    onElegir={async ({ destinoId, tipo, nota }) => {
                        try {
                            await conExito(crearVinculoApi(sessionId, tareaId, { destinoId, tipo, nota }));
                            setAbriendo(false);
                            await cargar();
                            onCambio?.();
                        } catch (e) { toast({ variant: 'destructive', title: 'No se pudo vincular', description: e.message }); }
                    }}
                />
            )}

            {cargando ? (
                <p className="text-xs text-slate-400 py-1">Cargando…</p>
            ) : !vinculos.length ? (
                <p className="text-xs text-slate-400 py-1">
                    Sin vínculos. Sirven para decir «esto ya está resuelto allá» o «esto me bloquea».
                </p>
            ) : (
                <ul className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                    {vinculos.map(v => {
                        const e = ETIQUETA[v.tipo] || ETIQUETA.relacionada;
                        const Icono = e.icono;
                        const Flecha = v.sentido === 'saliente' ? ArrowRight : ArrowLeft;
                        return (
                            <li key={v.id} className="flex items-center gap-2 px-2.5 py-1.5 text-sm group">
                                <Icono size={13} className={`shrink-0 ${e.color}`} />
                                <span className="text-[11px] text-slate-400 shrink-0 w-[104px]">{e.texto}</span>
                                <Flecha size={11} className="text-slate-300 shrink-0" />

                                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${ESTADO_PUNTO?.[v.tarea.estado] || 'bg-slate-300'}`} />
                                <span className={`truncate ${v.tarea.completada ? 'line-through text-slate-400' : 'text-slate-700'}`}>
                                    {v.tarea.titulo}
                                </span>
                                {v.tarea.madre && (
                                    <span className="text-[11px] text-slate-400 truncate shrink-0">
                                        en {v.tarea.madre}
                                    </span>
                                )}
                                {v.tarea.completada && <Check size={12} className="text-emerald-600 shrink-0" />}

                                <button
                                    type="button"
                                    onClick={() => quitar(v.id)}
                                    title="Quitar el vínculo"
                                    className="ml-auto shrink-0 opacity-0 group-hover:opacity-100 text-slate-400 hover:text-red-600 p-0.5 rounded"
                                >
                                    <X size={13} />
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </section>
    );
}

// ── Buscar la otra tarea ────────────────────────────────────────────────
// Se busca por texto en vez de listar todo: con 329 tareas abiertas, un
// desplegable con todas es inservible.
function BuscadorDeTarea({ sessionId, excluir, onElegir }) {
    const [texto, setTexto] = React.useState('');
    const [tipo, setTipo] = React.useState('duplica');
    const [nota, setNota] = React.useState('');
    const [resultados, setResultados] = React.useState([]);
    const [elegida, setElegida] = React.useState(null);
    const [buscando, setBuscando] = React.useState(false);

    // Espera a que deje de escribir: sin esto sale una petición por tecla.
    React.useEffect(() => {
        if (texto.trim().length < 2) { setResultados([]); return; }
        const t = setTimeout(async () => {
            setBuscando(true);
            try {
                const r = await listarTareasApi(sessionId, { q: texto.trim(), limite: 8 });
                const d = await r.json();
                setResultados((d?.tareas || []).filter(x => x.id !== excluir));
            } catch { setResultados([]); }
            finally { setBuscando(false); }
        }, 300);
        return () => clearTimeout(t);
    }, [texto, sessionId, excluir]);

    return (
        <div className="border border-slate-200 rounded-md p-2.5 mb-2 bg-slate-50/60">
            <div className="flex gap-2 mb-2">
                <select
                    value={tipo}
                    onChange={e => setTipo(e.target.value)}
                    className="text-xs border border-slate-200 rounded px-1.5 py-1 bg-white"
                >
                    {TIPOS_ELEGIBLES.map(t => (
                        <option key={t.valor} value={t.valor}>{t.nombre}</option>
                    ))}
                </select>
                <span className="text-[11px] text-slate-400 self-center">
                    {TIPOS_ELEGIBLES.find(t => t.valor === tipo)?.ayuda}
                </span>
            </div>

            {elegida ? (
                <div className="flex items-center gap-2 text-sm bg-white border border-slate-200 rounded px-2 py-1.5">
                    <span className="truncate text-slate-700">{elegida.titulo}</span>
                    <button
                        type="button"
                        onClick={() => setElegida(null)}
                        className="ml-auto text-slate-400 hover:text-slate-700"
                    >
                        <X size={13} />
                    </button>
                </div>
            ) : (
                <>
                    <div className="relative">
                        <Search size={13} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                            autoFocus
                            value={texto}
                            onChange={e => setTexto(e.target.value)}
                            placeholder="Buscar la otra tarea por su título…"
                            className="w-full text-sm border border-slate-200 rounded pl-7 pr-2 py-1.5 bg-white"
                        />
                    </div>
                    {buscando && <p className="text-[11px] text-slate-400 mt-1">Buscando…</p>}
                    {!!resultados.length && (
                        <ul className="mt-1 max-h-44 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded bg-white">
                            {resultados.map(t => (
                                <li key={t.id}>
                                    <button
                                        type="button"
                                        onClick={() => setElegida(t)}
                                        className="w-full text-left px-2 py-1.5 text-sm hover:bg-slate-50 truncate"
                                    >
                                        {t.titulo}
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </>
            )}

            <input
                value={nota}
                onChange={e => setNota(e.target.value)}
                placeholder="Por qué se vinculan (opcional)"
                className="w-full text-xs border border-slate-200 rounded px-2 py-1 mt-2 bg-white"
            />

            <button
                type="button"
                disabled={!elegida}
                onClick={() => onElegir({ destinoId: elegida.id, tipo, nota })}
                className="mt-2 text-xs px-2.5 py-1 rounded bg-slate-900 text-white disabled:bg-slate-200 disabled:text-slate-400"
            >
                Vincular
            </button>
        </div>
    );
}

// ── Lo que quedaría resuelto al completar ───────────────────────────────
// Se muestra al marcar una tarea como completada. AVISA y OFRECE; no cierra.
export function SugerenciasAlCompletar({ sugerencias, onCerrarTarea, onDescartar }) {
    const { seResuelven = [], seDesbloquean = [] } = sugerencias || {};
    if (!seResuelven.length && !seDesbloquean.length) return null;

    return (
        <div className="border border-amber-200 bg-amber-50/70 rounded-md p-2.5 text-sm">
            {!!seResuelven.length && (
                <>
                    <p className="text-xs text-slate-600 mb-1.5">
                        Esto también quedaría resuelto:
                    </p>
                    <ul className="space-y-1 mb-2">
                        {seResuelven.map(v => (
                            <li key={v.id} className="flex items-center gap-2">
                                <span className="truncate text-slate-700">{v.tarea.titulo}</span>
                                {v.tarea.madre && (
                                    <span className="text-[11px] text-slate-400 shrink-0">en {v.tarea.madre}</span>
                                )}
                                <button
                                    type="button"
                                    onClick={() => onCerrarTarea?.(v.tarea.id)}
                                    className="ml-auto shrink-0 text-xs px-2 py-0.5 rounded border border-slate-300 bg-white hover:bg-slate-50"
                                >
                                    Cerrarla también
                                </button>
                            </li>
                        ))}
                    </ul>
                </>
            )}

            {!!seDesbloquean.length && (
                <>
                    <p className="text-xs text-slate-600 mb-1.5">Esto se destraba:</p>
                    <ul className="space-y-1 mb-2">
                        {seDesbloquean.map(v => (
                            <li key={v.id} className="truncate text-slate-700">{v.tarea.titulo}</li>
                        ))}
                    </ul>
                </>
            )}

            <button
                type="button"
                onClick={onDescartar}
                className="text-xs text-slate-500 hover:text-slate-800"
            >
                Dejarlas como están
            </button>
        </div>
    );
}
