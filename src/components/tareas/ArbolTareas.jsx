// =====================================================================
// ÁRBOL · las tareas con su jerarquía a la vista
// ---------------------------------------------------------------------
// POR QUÉ EXISTE
// La lista pide `soloRaiz`, así que de 59 tareas mostraba 10. Las otras 49
// vivían dentro del panel de detalle, de a una: para saber qué había bajo
// «SISTEMA DE TAREAS» (14 subtareas) había que abrirla, mirar, volver y
// repetir con la siguiente. El trabajo real estaba escondido.
//
// Acá el padre y sus hijos se ven juntos, y cada fila muestra al lado su
// estado, prioridad, responsable y vencimiento. La jerarquía llega a tres
// niveles (raíz → subtarea → sub-subtarea), así que el dibujo es recursivo.
//
// IGUAL QUE EL TABLERO: no vuelve a pedir nada al servidor. Arma el árbol con
// las tareas que la lista ya trajo, con los mismos filtros. Si pidiera las
// suyas, los contadores de una vista y otra dejarían de calzar.
// =====================================================================
import React, { useState, useMemo } from 'react';
import {
    ChevronRight, ChevronDown, Circle, CircleDot, Eye, CheckCircle2, X,
    User, Calendar, FolderOpen,
} from 'lucide-react';
import { PRIO_BARRA, soyColaborador } from '@/components/tareas/estilos';
import { cuandoTexto, estaAbierta, estaAtrasada } from '@/lib/tareas';

const ESTADO = {
    pendiente:   { label: 'Pendiente',  icon: Circle,       c: 'text-blue-600' },
    en_proceso:  { label: 'En proceso', icon: CircleDot,    c: 'text-amber-600' },
    en_revision: { label: 'Revisión',   icon: Eye,          c: 'text-sky-600' },
    completada:  { label: 'Finalizada', icon: CheckCircle2, c: 'text-emerald-600' },
    cancelada:   { label: 'Cancelada',  icon: X,            c: 'text-slate-400' },
};

// La prioridad «media» no se pinta: es la de casi todas (26 de 39 abiertas) y
// marcarlas todas hace que ninguna destaque, que es lo contrario de para lo que
// sirve una prioridad.

const fechaCorta = (d) => d
    ? new Date(d).toLocaleDateString('es-CL', { day: 'numeric', month: 'short' })
    : null;

// Solo el primer nombre y la inicial del apellido: «MATIAS IGNACIO OLIVOS
// BUSTAMANTE» completo empuja las columnas fuera de la pantalla.
const nombreCorto = (n) => {
    if (!n) return null;
    const partes = String(n).trim().split(/\s+/);
    if (partes.length === 1) return partes[0];
    return `${partes[0]} ${partes[partes.length - 1][0]}.`;
};

// ---------------------------------------------------------------------
// Una fila. Se dibuja a sí misma y después a sus hijos, un nivel más adentro.
// ---------------------------------------------------------------------
const Fila = ({ t, nivel, hijosDe, colapsados, alternar, selId, onAbrir }) => {
    const hijos = hijosDe.get(t.id) || [];
    const abierto = !colapsados.has(t.id);
    const meta = ESTADO[t.estado] || ESTADO.pendiente;
    const Icono = meta.icon;
    const hecha = t.estado === 'completada';
    const vencida = estaAtrasada(t);

    return (
        <>
            <div
                onClick={() => onAbrir(t.id)} tabIndex={0} role="button"
                // Con las flechas se abre y se cierra la rama, como en cualquier árbol.
                onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter') onAbrir(t.id);
                    else if (hijos.length && ((e.key === 'ArrowRight' && !abierto) || (e.key === 'ArrowLeft' && abierto))) { e.preventDefault(); alternar(t.id); }
                }}
                className={`flex items-center gap-2 pr-3 py-2 border-b border-[#efe8dd] cursor-pointer hover:bg-slate-50 group
                    ${selId === t.id ? 'bg-emerald-500/5' : ''}`}
                // La sangría va en el estilo y no en una clase de Tailwind porque
                // el nivel es un dato, y Tailwind solo compila las clases que ve
                // escritas en el archivo: `pl-${n*18}` no existiría en el CSS.
                style={{ paddingLeft: 12 + nivel * 22 }}
            >
                {/* La prioridad, misma barra que en la lista. Va pegada al
                    contenido y no al borde de la pantalla: en un árbol la
                    sangría ya significa algo —el nivel— y una barra al borde
                    se leería como parte de esa jerarquía. */}
                <span className={`w-[3px] h-4 rounded-full shrink-0 ${PRIO_BARRA[t.prioridad] || PRIO_BARRA.media}`}
                      title={`Prioridad ${t.prioridad || 'media'}`} />
                {/* Desplegar. Ocupa su lugar aunque no haya hijos, para que los
                    títulos de un mismo nivel queden alineados entre sí. */}
                {hijos.length > 0 ? (
                    <button
                        onClick={(e) => { e.stopPropagation(); alternar(t.id); }}
                        title={abierto ? 'Contraer' : 'Desplegar'}
                        aria-expanded={abierto} aria-label={abierto ? 'Contraer' : 'Desplegar'}
                        className="shrink-0 text-slate-400 hover:text-slate-900"
                    >
                        {abierto ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    </button>
                ) : <span className="w-[14px] shrink-0" />}

                {/* EL ESTADO, NO UN BOTÓN. Igual que en la lista: era un clic
                    sin confirmación y con eso se cerraron tareas por accidente.
                    El clic cae en la fila, que abre la tarea; el estado se
                    cambia adentro. Ver `deshacer.jsx`. */}
                <span className="shrink-0" title={`${meta.label} · ábrela para cambiar el estado`}>
                    {hecha
                        ? <CheckCircle2 size={15} className="text-emerald-500" />
                        : <Circle size={15} className="text-slate-300 group-hover:text-slate-400" />}
                </span>

                <span className={`flex-1 min-w-0 truncate text-[12px] ${
                    hecha ? 'text-slate-400 line-through' : 'text-slate-900'
                } ${nivel === 0 ? 'font-semibold' : 'font-medium'}`}>
                    {t.titulo}
                    {/* Su madre quedó fuera de lo que se está mirando: se dice cuál es. */}
                    {nivel === 0 && t.padreTitulo && <span className="font-normal text-slate-400"> · en {t.padreTitulo}</span>}
                </span>

                {/* El avance lo cuenta el servidor sobre TODAS sus hijas, no sobre
                    las que se ven: sin las cerradas a la vista daría 0/12. */}
                {t.subtareasTotal > 0 && (
                    <span className="shrink-0 text-xs font-medium text-slate-400 tabular-nums" title="Subtareas hechas">
                        {t.subtareasHechas}/{t.subtareasTotal}
                    </span>
                )}
                {!abierto && t.subtareasAtrasadas > 0 && <span className="shrink-0 text-xs text-red-600">{t.subtareasAtrasadas} atrasada{t.subtareasAtrasadas === 1 ? '' : 's'}</span>}

                <span className={`shrink-0 hidden sm:flex items-center gap-1 text-xs font-bold ${meta.c}`}>
                    <Icono size={11} /> {meta.label}
                </span>

                {/* El responsable, y la marca de COLABORAS cuando el responsable
                    es otro: sin ella, en «Mis tareas» la fila parece ajena. */}
                <span className="shrink-0 hidden md:flex items-center gap-1 w-24 text-xs text-slate-500 truncate">
                    {t.responsableNombre && <><User size={10} className="text-slate-400 shrink-0" />{nombreCorto(t.responsableNombre)}</>}
                </span>

                <span className="shrink-0 hidden md:block w-16">
                    {soyColaborador(t) && (
                        <span title="Colaboras en esta tarea"
                            className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1 py-0.5">
                            colaboras
                        </span>
                    )}
                </span>

                <span title={t.venceAt ? `Vence ${cuandoTexto(t.venceAt)}` : undefined} className={`shrink-0 hidden md:flex items-center gap-1 w-16 text-xs font-bold ${
                    vencida ? 'text-red-600' : 'text-slate-400'
                }`}>
                    {t.venceAt && <><Calendar size={10} /> {fechaCorta(t.venceAt)}</>}
                </span>
            </div>

            {abierto && hijos.map(h => (
                <Fila key={h.id} t={h} nivel={nivel + 1}
                    hijosDe={hijosDe} colapsados={colapsados} alternar={alternar}
                    selId={selId} onAbrir={onAbrir} />
            ))}
        </>
    );
};

const ArbolTareas = ({ tareas, selId, onAbrir }) => {
    // Se guardan los CONTRAÍDOS y no los desplegados: el árbol nace abierto,
    // que es justamente lo que se venía a buscar acá («verlo todo de una»).
    // Lo contraído se recuerda: quien trabaja con una madre de 225 hijas la
    // tenía que cerrar cada vez que entraba.
    const [colapsados, setColapsados] = useState(() => { try { return new Set(JSON.parse(localStorage.getItem('tareas:contraidas') || '[]')); } catch { return new Set(); } });
    const guardar = (s) => { try { localStorage.setItem('tareas:contraidas', JSON.stringify([...s].slice(-300))); } catch { /* modo privado */ } return s; };

    const alternar = (id) => setColapsados(prev => {
        const s = new Set(prev);
        if (s.has(id)) s.delete(id); else s.add(id);
        return guardar(s);
    });

    const { raices, hijosDe, conHijos } = useMemo(() => {
        const hijosDe = new Map();
        const presentes = new Set(tareas.map(t => t.id));

        for (const t of tareas) {
            // Una hija cuyo padre NO vino en esta página —o quedó fuera por un
            // filtro— se trata como raíz. Si no, desaparecería de la pantalla:
            // ningún padre la dibujaría y el total dejaría de cuadrar.
            if (!t.parentId || !presentes.has(t.parentId)) continue;
            if (!hijosDe.has(t.parentId)) hijosDe.set(t.parentId, []);
            hijosDe.get(t.parentId).push(t);
        }

        const raices = tareas.filter(t => !t.parentId || !presentes.has(t.parentId));
        const conHijos = tareas.filter(t => hijosDe.has(t.id)).map(t => t.id);
        return { raices, hijosDe, conHijos };
    }, [tareas]);

    // Las raíces se juntan por proyecto: son los «epics». Con un proyecto que
    // concentra casi todo, el encabezado igual sirve de separador.
    const grupos = useMemo(() => {
        const m = new Map();
        for (const t of raices) {
            const clave = t.proyectoId || '_sin';
            if (!m.has(clave)) {
                m.set(clave, {
                    clave,
                    nombre: t.proyectoNombre || 'Sin proyecto',
                    color: t.proyectoColor || '#94a3b8',
                    tareas: [],
                });
            }
            m.get(clave).tareas.push(t);
        }
        return [...m.values()];
    }, [raices]);

    const todoAbierto = !conHijos.some(id => colapsados.has(id));
    const abiertas = tareas.filter(estaAbierta).length;

    return (
        <div>
            {conHijos.length > 0 && (
                <div className="sticky top-0 z-20 bg-white/95 backdrop-blur-sm border-b border-[#efe8dd] px-3 py-1.5 flex justify-between items-center">
                    <span className="text-xs text-slate-500 tabular-nums">{abiertas} abierta{abiertas === 1 ? '' : 's'}</span>
                    <button
                        onClick={() => setColapsados(guardar(todoAbierto ? new Set(conHijos) : new Set()))}
                        className="text-xs font-semibold text-slate-500 hover:text-slate-900"
                    >
                        {todoAbierto ? 'Contraer todo' : 'Desplegar todo'}
                    </button>
                </div>
            )}

            {grupos.map(g => (
                <div key={g.clave}>
                    <div className="sticky top-[29px] z-10 bg-[#faf7f2]/95 backdrop-blur-sm border-b border-[#efe8dd] px-4 py-1.5 flex items-center gap-2">
                        <FolderOpen size={11} style={{ color: g.color }} className="shrink-0" />
                        <span className="text-xs font-semibold text-slate-600 truncate">{g.nombre}</span>
                        <span className="text-xs font-medium text-slate-400 tabular-nums">{g.tareas.length}</span>
                    </div>
                    {g.tareas.map(t => (
                        <Fila key={t.id} t={t} nivel={0}
                            hijosDe={hijosDe} colapsados={colapsados} alternar={alternar}
                            selId={selId} onAbrir={onAbrir} />
                    ))}
                </div>
            ))}
        </div>
    );
};

export default ArbolTareas;
