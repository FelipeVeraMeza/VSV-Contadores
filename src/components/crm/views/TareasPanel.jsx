import { conExito } from '@/services/apiClient';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useEmpresaDeArriba } from '@/hooks/useEmpresaDeArriba';
import {
    Plus, Search, Loader2, X, Trash2, Check, Clock, Folder, FolderPlus,
    MessageSquare, ListChecks, ChevronRight, Circle, CircleDot, CheckCircle2,
    Flag, User, Users, Calendar, Send, Paperclip, Download, Eye, Archive, ArchiveRestore,
    List, Kanban, LayoutTemplate, Network, SlidersHorizontal, Building2, Link2, CheckSquare, Square, ArrowDown,
} from 'lucide-react';
import { PRIO, PRIO_BARRA, ESTADO_PUNTO, iniciales, soyColaborador } from '@/components/tareas/estilos';
import TableroTareas from '@/components/tareas/TableroTareas';
import ArbolTareas from '@/components/tareas/ArbolTareas';
import { usePlantillas, SelectorPlantillas, PlantillasModal } from '@/components/tareas/PlantillasTarea';
import { avisarFinalizada, avisarSubtareaReabierta } from '@/components/tareas/deshacer';
import SelectorPersonas from '@/components/tareas/SelectorPersonas';
import CampoDescripcion from '@/components/tareas/CampoDescripcion';
import { toast } from '@/components/ui/use-toast';
import {
    listarTareasApi, crearTareaApi, actualizarTareaApi, eliminarTareaApi,
    obtenerTareaApi, agregarComentarioApi, eliminarComentarioApi,
    subirAdjuntoApi, descargarAdjuntoApi, eliminarAdjuntoApi,
    listarProyectosApi, crearProyectoApi, eliminarProyectoApi, archivarTareaApi,
    usarPlantillaApi, guardarComoPlantillaApi, buscarEmpresasApi, ordenarSubtareasApi,
} from '@/services/crmService';
import { getCatalogosApi as getCatalogosPersonasApi, listarPersonasApi } from '@/services/personaService';
import VinculosTarea from '@/components/tareas/VinculosTarea';
import BarraLote from '@/components/tareas/BarraLote';
import { Historial, MoverTarea, Parecidas, copiarEnlace } from '@/components/tareas/DetalleExtras';
import { FOCOS, ORDENES, NOMBRE_ESTADO, cuandoTexto, estaAtrasada, diaChile, tareasACsv } from '@/lib/tareas';

// «21-12-2026 15:38», en hora de Chile.
const fechaTarea = (v) => {
    const f = v ? new Date(v) : null;
    if (!f || Number.isNaN(f.getTime())) return '';
    const p = Object.fromEntries(new Intl.DateTimeFormat('es-CL', {
        timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(f).map((x) => [x.type, x.value]));
    return `${p.day}-${p.month}-${p.year} ${p.hour}:${p.minute}`;
};

const getUser = () => { try { return JSON.parse(localStorage.getItem('user') || '{}'); } catch { return {}; } };
const getSessionId = () => getUser().sessionId;

// Completar una madre con subtareas abiertas: el servidor responde 409 con la
// cuenta (T3, 01-12-2026). Se pregunta una vez y, si se confirma, se cierran
// todas junto con ella. Si no, se devuelve el 409 y la pantalla vuelve atrás.
const cambiarEstadoTarea = async (id, estado) => {
    const r = await actualizarTareaApi(getSessionId(), id, { estado });
    if (r.status !== 409) return r;
    const d = await r.clone().json().catch(() => ({}));
    if (!d.hijasAbiertas) return r;
    const plural = d.hijasAbiertas === 1 ? 'la subtarea abierta' : `las ${d.hijasAbiertas} subtareas abiertas`;
    if (!window.confirm(`${d.message}\n\n¿Cerrar ${plural} y completar esta tarea?`)) return r;
    return actualizarTareaApi(getSessionId(), id, { estado, cerrarHijas: true });
};

// Los valores tienen que calzar con los del backend (crm.controllers.js) y con
// las restricciones CHECK de la base. Si acá aparece uno que la base no acepta,
// el guardado revienta; si falta uno que la base sí acepta, la fila se dibuja
// sin color ni etiqueta.

// LA PRIORIDAD, COMO BARRA EN EL MARGEN.
//
// Antes era una pastilla con borde en medio de la fila. De pastilla se lee una
// por una; de barra en el borde izquierdo se lee la columna entera de un
// vistazo vertical, que es como uno pregunta «¿que hay urgente?». Ademas
// devuelve 74 px de ancho al titulo, que es lo que uno si necesita leer.

// EL ESTADO, COMO PUNTO DE COLOR.
//
// «ACTIVA» en mayusculas y negrita, repetido diez veces, compite con el titulo
// —que es lo unico que uno lee de verdad—. Un punto dice lo mismo sin gritar.

// Iniciales para el circulito del responsable. Es como se distingue a una
// persona de un vistazo en Asana, Jira, Linear y GitHub: «VV» se reconoce sin
// leer, «VICTOR IGNACIO VOLLAIRE SILVA» hay que leerlo entero.
const PRIORIDADES = ['baja', 'media', 'alta', 'critica'];

// Los desplegables del panel de filtros, todos iguales.
const SEL = 'bg-[#f6f3ee] border border-transparent rounded-md px-2 py-1 text-[12px] text-slate-600 outline-none focus:border-emerald-500 cursor-pointer';
const ESTADO_META = {
    // «Pendiente» y no «Activa»: «Activas» es el filtro que junta tres estados, y
    // con el mismo nombre no se entendía cuál era cuál (23-12-2026).
    pendiente: { label: 'Pendiente', icon: Circle, c: 'text-blue-600' },
    en_proceso: { label: 'En proceso', icon: CircleDot, c: 'text-amber-600' },
    en_revision: { label: 'En revisión', icon: Eye, c: 'text-sky-600' },
    completada: { label: 'Finalizada', icon: CheckCircle2, c: 'text-emerald-600' },
    cancelada: { label: 'Cancelada', icon: X, c: 'text-slate-400' },
};
// Los botones de estado del detalle, en el orden del flujo.
const ESTADOS_ORDEN = ['pendiente', 'en_proceso', 'en_revision', 'completada'];
// Cuántas tareas se piden por vez. La lista no se trae completa nunca: el resto
// llega con "Ver más". El servidor recorta a 500 aunque se pida más.
const POR_PAGINA = 60;
// El árbol necesita padres e hijos juntos para dibujarse entero, así que pide
// más de una vez. El servidor recorta a 500 igual.
const POR_PAGINA_ARBOL = 500;
// El tablero pide un cupo POR COLUMNA: con un tope general, las pendientes se
// quedaban con todo y las otras columnas salían vacías.
const POR_COLUMNA = 40;

// LOS FILTROS DE ESTADO DE CADA VISTA. El primero es el de partida.
// Al tablero no se le ofrece el archivo: no tiene columna para él, repartía lo
// archivado entre las columnas vivas y arrastrarlo le cambiaba el estado.
const ESTADOS_DE = {
    lista: [['activas', 'Abiertas'], ['pendiente', 'Pendientes'], ['en_proceso', 'En proceso'], ['en_revision', 'En revisión'], ['cerradas', 'Cerradas'], ['todas', 'Todas'], ['archivadas', 'Archivadas']],
    tablero: [['todas', 'Todas']],
    arbol: [['abiertas', 'Con algo abierto'], ['todas', 'Todas'], ['archivadas', 'Archivadas']],
};
// Los focos que ya dicen en qué estado está la tarea: el de estado no se suma.
const focoMandaEstado = (f) => Boolean(f) && f !== 'creadas';

// Las tres formas de ver las tareas. La elegida se recuerda entre visitas.
const VISTAS = ['lista', 'tablero', 'arbol'];
const LLAVE_VISTA = 'tareas:vista';

// A nivel de módulo y no dentro del componente porque hace falta ANTES de
// declarar el estado `vista`: el filtro de estado se inicializa según cuál sea
// la vista guardada, y leerlo de la variable daría error de zona muerta.
const vistaGuardada = () => {
    try {
        const v = localStorage.getItem(LLAVE_VISTA);
        return VISTAS.includes(v) ? v : 'lista';
    } catch { return 'lista'; }
};

const inp = "w-full bg-slate-50 border border-[#efe8dd] rounded-lg px-3 py-2 text-xs text-slate-900 outline-none focus:border-emerald-500";
const fechaCorta = (d) => d ? new Date(d).toLocaleDateString('es-CL', { day: 'numeric', month: 'short' }) : null;

// ---------------------------------------------------------------
// Modal: crear tarea
// ---------------------------------------------------------------
const CrearTareaModal = ({ onClose, onCreated, proyectos, usuarios, proyectoActual, responsableActual, empresaActual }) => {
    const [form, setForm] = useState({
        titulo: '', descripcion: '', prioridad: 'media', venceAt: '',
        // El responsable arranca en el de la vista, igual que el proyecto: creando
        // desde «Mis tareas» —o desde el filtro de otra persona— la tarea nacía a
        // nombre de quien la escribe y quedaba fuera de la lista donde se creó.
        responsableId: responsableActual || getUser().id || '',
        proyectoId: proyectoActual || '', colaboradores: [],
        // De qué cliente es la tarea. Opcional: una tarea interna no tiene.
        personaId: null, personaNombre: '',
        // Arranca en la empresa con la que se está filtrando (10-12-2026): si
        // no, la tarea nueva nacía sin empresa y desaparecía de la lista.
        empresaId: empresaActual?.id || null, empresaNombre: empresaActual?.nombre || '',
        // «Quien crea la tarea puede definir quién la ve». Por defecto la ve todo
        // el proyecto; privada la deja solo para responsable, creador y colaboradores.
        visibilidad: 'proyecto',
    });
    const [saving, setSaving] = useState(false);
    // Los pasos que se escriben al crear. Viven como texto suelto hasta que la
    // tarea madre existe: una subtarea necesita un `parentId` y todavía no hay.
    const [subtareas, setSubtareas] = useState([]);
    const agregarSubtarea = () => setSubtareas(prev => [...prev, '']);

    // ---- CLIENTE DE LA TAREA ----
    // La base y la API ya lo aceptaban (tarea.persona_id); lo que faltaba era
    // poder decirlo al crear. Desde WhatsApp la tarea sí quedaba ligada al
    // contacto, pero una abierta a mano no, y después no había forma de saber
    // de qué cliente era. Se busca contra el CRM en vez de traer la lista
    // entera: son cientos de personas y un desplegable con cientos no se usa.
    const [buscaCliente, setBuscaCliente] = useState('');
    const [clientes, setClientes] = useState([]);
    // EMPRESA · de qué cliente del despacho es esta tarea. Es distinto del
    // «cliente» de arriba, que es una PERSONA del CRM (un prospecto). El pedido
    // fue explícito: «si creo una tarea poder vincular una empresa, para saber a
    // quién le debo trabajar». La base ya lo aceptaba (tarea.empresa_id) y el
    // servidor también; lo que faltaba era poder decirlo al crear.
    const [buscaEmpresa, setBuscaEmpresa] = useState('');
    const [empresas, setEmpresas] = useState([]);
    useEffect(() => {
        const q = buscaCliente.trim();
        if (q.length < 3) { setClientes([]); return; }
        const t = setTimeout(async () => {
            try {
                const r = await listarPersonasApi(getSessionId(), { q });
                const d = await r.json();
                if (d.success) setClientes((d.personas || []).slice(0, 6));
            } catch { /* sin resultados, el campo sigue sirviendo */ }
        }, 300);
        return () => clearTimeout(t);
    }, [buscaCliente]);

    // Se busca contra un endpoint liviano que devuelve solo id, razón social y
    // RUT. La lista completa del CRM trae decenas de campos por empresa
    // —cobranza, F29, renta, credenciales— y para elegir un nombre en un
    // desplegable eso es traer un camión para mover una caja.
    useEffect(() => {
        const q = buscaEmpresa.trim().toLowerCase();
        if (q.length < 2) { setEmpresas([]); return; }
        const t = setTimeout(async () => {
            try {
                const r = await buscarEmpresasApi(getSessionId(), q);
                const d = await r.json();
                if (d.success) setEmpresas(d.empresas || []);
            } catch { /* sin resultados, el campo sigue sirviendo */ }
        }, 300);
        return () => clearTimeout(t);
    }, [buscaEmpresa]);

    // Los archivos se juntan acá y se suben cuando la tarea ya existe (ver
    // `guardar`). Se quedan en memoria: no se sube nada hasta que se crea.
    const [archivos, setArchivos] = useState([]);
    const [arrastrando, setArrastrando] = useState(0);
    const fileRef = useRef(null);
    const sumarArchivos = (lista) => {
        const nuevos = [...lista].filter(f => {
            if (f.size > 7 * 1024 * 1024) {
                toast({ variant: 'destructive', title: 'Archivo muy grande', description: `«${f.name}» pasa de 7 MB.` });
                return false;
            }
            return true;
        });
        if (nuevos.length) setArchivos(prev => [...prev, ...nuevos]);
    };
    const { plantillas, recargar } = usePlantillas();
    const [plantilla, setPlantilla] = useState(null);
    const [verPlantillas, setVerPlantillas] = useState(false);
    const set = (k) => (e) => setForm(p => ({ ...p, [k]: e.target.value }));

    // Elegir una plantilla llena el formulario, no lo reemplaza: lo que la
    // persona ya escribió se respeta, y todo queda editable antes de crear.
    const elegirPlantilla = (p) => {
        setPlantilla(p);
        if (!p) return;
        const fecha = Number.isInteger(p.diasPlazo)
            ? (() => { const f = new Date(); f.setDate(f.getDate() + p.diasPlazo); f.setHours(18, 0, 0, 0);
                       return new Date(f.getTime() - f.getTimezoneOffset() * 60000).toISOString().slice(0, 16); })()
            : '';
        setForm(prev => ({
            ...prev,
            // Solo se sugiere un título si la plantilla guardó uno propio. Antes
            // caía al NOMBRE de la plantilla, así que todas las tareas creadas
            // desde «Alta de cliente nuevo» se llamaban igual y no había forma
            // de distinguirlas en la lista. Sin título sugerido, el campo queda
            // vacío y se escribe de quién es esta vez.
            titulo: prev.titulo.trim() || p.titulo || '',
            descripcion: prev.descripcion.trim() || p.detalle || '',
            prioridad: p.prioridad || prev.prioridad,
            venceAt: fecha || prev.venceAt,
            proyectoId: p.proyectoId || prev.proyectoId,
            responsableId: p.responsableId || prev.responsableId,
            visibilidad: p.visibilidad || prev.visibilidad,
        }));
    };

    const guardar = async () => {
        if (!form.titulo.trim()) { toast({ variant: 'destructive', title: 'Falta el nombre' }); return; }
        setSaving(true);
        try {
            const cuerpo = { ...form, venceAt: form.venceAt || null, proyectoId: form.proyectoId || null };
            // Con plantilla se usa su endpoint: es el único que además crea las
            // subtareas. Lo del formulario viaja igual y manda sobre la plantilla.
            const r = plantilla
                ? await usarPlantillaApi(getSessionId(), plantilla.id, cuerpo)
                : await crearTareaApi(getSessionId(), cuerpo);
            const d = await r.json(); if (!d.success) throw new Error(d.message);
            const nuevaId = d.tarea?.id || null;

            // LOS ARCHIVOS VAN DESPUÉS, Y ES A PROPÓSITO.
            // Un adjunto se guarda contra una tarea que ya existe, así que no se
            // pueden mandar en la misma llamada. Se suben acá, enseguida, para
            // que quien los eligió no note los dos pasos. Si alguno falla, la
            // tarea igual quedó creada: se dice cuál falló y no se pierde nada.
            // LAS SUBTAREAS ESCRITAS EN EL FORMULARIO.
            // Van después y en orden, porque cada una necesita el id de la madre.
            // Si alguna falla, la tarea madre igual quedó creada: se dice cuántas
            // se pudieron y no se pierde el trabajo.
            let subsCreadas = 0, subsFallidas = 0;
            const pasos = subtareas.map(t => t.trim()).filter(Boolean);
            if (nuevaId && pasos.length) {
                for (const titulo of pasos) {
                    try {
                        const rs = await crearTareaApi(getSessionId(), {
                            titulo, parentId: nuevaId,
                            proyectoId: form.proyectoId || null,
                            responsableId: form.responsableId || null,
                        });
                        const ds = await rs.json();
                        if (ds.success) subsCreadas++; else subsFallidas++;
                    } catch { subsFallidas++; }
                }
            }

            let subidos = 0, fallados = [];
            if (nuevaId && archivos.length) {
                for (const f of archivos) {
                    try {
                        const dataBase64 = await new Promise((res, rej) => {
                            const fr = new FileReader();
                            fr.onload = () => res(fr.result); fr.onerror = rej;
                            fr.readAsDataURL(f);
                        });
                        const ra = await subirAdjuntoApi(getSessionId(), nuevaId,
                            { nombre: f.name, mime: f.type, dataBase64 });
                        const da = await ra.json();
                        if (da.success) subidos++; else fallados.push(f.name);
                    } catch { fallados.push(f.name); }
                }
            }

            toast({
                title: 'Tarea creada',
                description: [
                    d.subtareas ? `Con ${d.subtareas} subtareas de «${plantilla.nombre}».` : null,
                    subsCreadas ? `Con ${subsCreadas} subtarea${subsCreadas > 1 ? 's' : ''}.` : null,
                    subsFallidas ? `${subsFallidas} subtarea(s) no se pudieron crear.` : null,
                    subidos ? `${subidos} archivo${subidos > 1 ? 's' : ''} adjunto${subidos > 1 ? 's' : ''}.` : null,
                    fallados.length ? `No se pudo subir: ${fallados.join(', ')}.` : null,
                ].filter(Boolean).join(' ') || undefined,
            });
            // Se devuelve el id para que la pantalla la abra enseguida: recién
            // creada es cuando se le agregan los archivos, la descripción larga
            // o las subtareas. Antes había que buscarla en la lista.
            onCreated(nuevaId); onClose();
        } catch (e) { toast({ variant: 'destructive', title: 'Error', description: e.message }); }
        finally { setSaving(false); }
    };
    return (
        // EL BOTÓN DE CREAR NO PUEDE QUEDAR DENTRO DEL SCROLL.
        //
        // Antes todo —título, campos, colaboradores y el botón— vivía en un solo
        // bloque con scroll. Eligiendo una plantilla con 18 subtareas el
        // formulario crece, el botón se va al fondo del todo y en un portátil
        // desaparece de la pantalla: el 20-08 hubo que bajar el zoom del
        // navegador para poder crear la tarea.
        //
        // Ahora son tres piezas: encabezado fijo, campos con scroll propio, y el
        // botón en un pie que no se mueve. Crezca lo que crezca el formulario, el
        // botón está siempre a la vista.
        <div className="ventana fixed inset-0 z-[120] bg-slate-900/45 flex items-center justify-center p-4" onClick={onClose}>
            <div className="w-full max-w-lg bg-white rounded-2xl border border-[#efe8dd] shadow-2xl max-h-[90dvh] flex flex-col" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between px-5 pt-5 pb-3 shrink-0">
                    <h3 className="text-sm font-semibold text-slate-900">Nueva tarea</h3>
                    <button onClick={onClose} className="text-slate-400 hover:text-red-500"><X size={18} /></button>
                </div>
                <div className="space-y-3 px-5 pb-1 flex-1 min-h-0 overflow-y-auto">
                    {/* Las plantillas van primero: la decisión "¿esto ya lo tengo
                        guardado?" se toma antes de escribir nada. */}
                    <SelectorPlantillas plantillas={plantillas} elegida={plantilla}
                        onElegir={elegirPlantilla} onAdministrar={() => setVerPlantillas(true)} />
                    <input className={inp} placeholder="Nombre de la tarea *" value={form.titulo} onChange={set('titulo')} maxLength={200} autoFocus />
                    <Parecidas sessionId={getSessionId()} titulo={form.titulo} />
                    {/* Crece con lo escrito, igual que en el detalle: con alto
                        fijo, una descripción larga se escribía por una rendija. */}
                    <textarea
                        className={`${inp} resize-none block`}
                        placeholder="Descripción"
                        value={form.descripcion}
                        onChange={set('descripcion')}
                        onInput={(e) => {
                            e.target.style.height = 'auto';
                            const alto = Math.min(Math.max(e.target.scrollHeight, 44), 240);
                            e.target.style.height = `${alto}px`;
                            e.target.style.overflowY = e.target.scrollHeight > 240 ? 'auto' : 'hidden';
                        }}
                        style={{ minHeight: 44 }}
                    />
                    <div className="grid grid-cols-2 gap-2">
                        <label className="block"><span className="text-xs font-medium text-slate-400">Responsable</span>
                            <select className={`${inp} cursor-pointer`} value={form.responsableId} onChange={set('responsableId')}>
                                <option value="">— Sin asignar —</option>
                                {usuarios.map(u => <option key={u.id} value={u.id}>{u.nombre}</option>)}
                            </select>
                        </label>
                        <label className="block"><span className="text-xs font-medium text-slate-400">Prioridad</span>
                            <select className={`${inp} cursor-pointer`} value={form.prioridad} onChange={set('prioridad')}>
                                <option value="critica">Crítica</option>
                                <option value="alta">Alta</option>
                                <option value="media">Media</option>
                                <option value="baja">Baja</option>
                            </select>
                        </label>
                        <label className="block"><span className="text-xs font-medium text-slate-400">Fecha de entrega</span>
                            <input type="datetime-local" className={inp} value={form.venceAt} onChange={set('venceAt')} />
                        </label>
                        <label className="block"><span className="text-xs font-medium text-slate-400">Proyecto</span>
                            <select className={`${inp} cursor-pointer`} value={form.proyectoId} onChange={set('proyectoId')}>
                                <option value="">— Sin proyecto —</option>
                                {proyectos.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                            </select>
                        </label>
                    </div>

                    {/* EMPRESA · a qué cliente del despacho corresponde esta tarea.
                        «Si creo una tarea poder vincular una empresa, para saber a
                        quién le debo trabajar.» Es distinto del CLIENTE de abajo,
                        que es una persona del CRM (un prospecto): una empresa es un
                        cliente ya dado de alta, con su ficha y su cobranza. */}
                    <div>
                        <span className="text-xs font-medium text-slate-400">Empresa (opcional)</span>
                        {form.empresaId ? (
                            <div className="flex items-center gap-2 mt-1 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">
                                <Building2 size={12} className="text-emerald-600 shrink-0" />
                                <span className="text-xs text-slate-700 truncate flex-1">{form.empresaNombre}</span>
                                <button type="button" title="Quitar la empresa"
                                    onClick={() => { setForm(p => ({ ...p, empresaId: null, empresaNombre: '' })); setBuscaEmpresa(''); }}
                                    className="text-slate-400 hover:text-red-600 transition-colors">
                                    <X size={12} />
                                </button>
                            </div>
                        ) : (
                            <div className="relative mt-1">
                                <input value={buscaEmpresa} onChange={(e) => setBuscaEmpresa(e.target.value)}
                                    placeholder="Buscar empresa por nombre o RUT…" className={inp} />
                                {empresas.length > 0 && (
                                    <div className="absolute z-20 left-0 right-0 mt-1 bg-white border border-[#efe8dd] rounded-lg shadow-lg overflow-hidden">
                                        {empresas.map(e => (
                                            <button type="button" key={e.id}
                                                onClick={() => {
                                                    setForm(prev => ({ ...prev, empresaId: e.id, empresaNombre: e.razonSocial }));
                                                    setBuscaEmpresa(''); setEmpresas([]);
                                                }}
                                                className="block w-full text-left px-3 py-1.5 hover:bg-slate-50 transition-colors">
                                                <span className="block text-xs text-slate-700 truncate">{e.razonSocial}</span>
                                                <span className="block text-xs text-slate-400 font-mono">
                                                    {e.rut || 'sin RUT'}{!e.activo && ' · de baja'}
                                                </span>
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    {/* CLIENTE · de quién es esta tarea. Opcional: una tarea interna
                        no tiene cliente. Al elegirlo, la tarea queda colgada de su
                        ficha y se puede ver desde el CRM. */}
                    <div>
                        <span className="text-xs font-medium text-slate-400">Cliente (opcional)</span>
                        {form.personaId ? (
                            <div className="flex items-center gap-2 mt-1 bg-slate-50 border border-[#efe8dd] rounded-lg px-2.5 py-1.5">
                                <User size={12} className="text-slate-400 shrink-0" />
                                <span className="text-xs text-slate-700 truncate flex-1">{form.personaNombre}</span>
                                <button type="button" title="Quitar el cliente"
                                    onClick={() => { setForm(p => ({ ...p, personaId: null, personaNombre: '' })); setBuscaCliente(''); }}
                                    className="text-slate-400 hover:text-red-600 transition-colors">
                                    <X size={12} />
                                </button>
                            </div>
                        ) : (
                            <div className="relative mt-1">
                                <input value={buscaCliente} onChange={(e) => setBuscaCliente(e.target.value)}
                                    placeholder="Buscar cliente por nombre…" className={inp} />
                                {clientes.length > 0 && (
                                    <div className="absolute z-20 left-0 right-0 mt-1 bg-white border border-[#efe8dd] rounded-lg shadow-lg overflow-hidden">
                                        {clientes.map(p => (
                                            <button type="button" key={p.id}
                                                onClick={() => {
                                                    const nombre = [p.nombre, p.apellidos].filter(Boolean).join(' ');
                                                    setForm(prev => ({ ...prev, personaId: p.id, personaNombre: nombre }));
                                                    setBuscaCliente(''); setClientes([]);
                                                }}
                                                className="block w-full text-left px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50 transition-colors truncate">
                                                {[p.nombre, p.apellidos].filter(Boolean).join(' ')}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    {/* ARCHIVOS · se eligen acá y se suben apenas la tarea existe.
                        Antes solo se podía adjuntar con la tarea ya creada, así que
                        quien abría un ticket con un pantallazo tenía que crearlo,
                        buscarlo y recién ahí subir el archivo. Se aceptan las dos
                        formas que se pidieron: el botón y arrastrar. */}
                    <div
                        onDragEnter={(e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); setArrastrando(n => n + 1); } }}
                        onDragOver={(e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); }}
                        onDragLeave={() => setArrastrando(n => Math.max(0, n - 1))}
                        onDrop={(e) => { e.preventDefault(); setArrastrando(0); sumarArchivos(e.dataTransfer?.files || []); }}
                        className={`rounded-lg border border-dashed p-2 transition-colors ${
                            arrastrando > 0 ? 'border-emerald-400 bg-emerald-50' : 'border-[#efe8dd] bg-slate-50'}`}>
                        <div className="flex items-center gap-2">
                            <span className="text-xs font-medium text-slate-400 flex-1">
                                Archivos {archivos.length > 0 && `(${archivos.length})`}
                            </span>
                            <button type="button" onClick={() => fileRef.current?.click()}
                                className="flex items-center gap-1 text-xs font-bold text-slate-500 hover:text-emerald-700 transition-colors">
                                <Paperclip size={11} /> Adjuntar
                            </button>
                            <input ref={fileRef} type="file" multiple className="hidden"
                                onChange={(e) => { sumarArchivos(e.target.files); e.target.value = ''; }} />
                        </div>
                        {archivos.length === 0 ? (
                            <p className="text-xs text-slate-400 mt-0.5">
                                {arrastrando > 0 ? 'Suelta los archivos acá' : 'Arrastra archivos o usa Adjuntar · máx. 7 MB c/u'}
                            </p>
                        ) : (
                            <div className="flex flex-wrap gap-1 mt-1.5">
                                {archivos.map((f, i) => (
                                    <span key={`${f.name}-${i}`}
                                        className="flex items-center gap-1 bg-white border border-[#efe8dd] rounded-md pl-2 pr-1 py-0.5 text-xs text-slate-600 max-w-full">
                                        <span className="truncate max-w-[150px]" title={f.name}>{f.name}</span>
                                        <button type="button" title="Quitar"
                                            onClick={() => setArchivos(prev => prev.filter((_, j) => j !== i))}
                                            className="text-slate-400 hover:text-red-600 transition-colors">
                                            <X size={11} />
                                        </button>
                                    </span>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Quién ve esta tarea. Solo tiene sentido dentro de un proyecto:
                        una tarea suelta ya es privada por naturaleza. */}
                    {form.proyectoId && (
                        <div>
                            <span className="text-xs font-medium text-slate-400">¿Quién la ve?</span>
                            <div className="flex gap-1.5 mt-1">
                                {[
                                    ['proyecto', 'Todo el proyecto', 'La ven todos los integrantes del proyecto'],
                                    ['privada', 'Solo los involucrados', 'Solo el responsable, quien la crea y los colaboradores'],
                                ].map(([v, label, ayuda]) => (
                                    <button type="button" key={v} title={ayuda}
                                        onClick={() => setForm(p => ({ ...p, visibilidad: v }))}
                                        className={`flex-1 text-xs font-bold px-2 py-1.5 rounded-lg border transition-colors ${form.visibilidad === v ? 'bg-slate-900 border-slate-900 text-white' : 'bg-slate-50 border-[#efe8dd] text-slate-500'}`}>
                                        {label}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                    {/* SUBTAREAS AL CREAR.
                        Antes no se podían: el botón «+ Tarea» creaba la tarea y
                        había que abrirla para desglosarla. Pero uno sabe los
                        pasos JUSTO cuando está escribiendo la tarea, no después.
                        Se escriben acá y se crean enseguida, colgando de la
                        recién nacida (ver `guardar`). */}
                    <div>
                        <span className="text-xs font-medium text-slate-400">Subtareas</span>
                        <div className="mt-1 space-y-1">
                            {subtareas.map((t, i) => (
                                <div key={i} className="flex items-center gap-1.5">
                                    <span className="w-1 h-4 rounded-full bg-slate-200 shrink-0" />
                                    <input
                                        value={t}
                                        onChange={(e) => setSubtareas(prev => prev.map((x, j) => j === i ? e.target.value : x))}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') { e.preventDefault(); agregarSubtarea(); }
                                        }}
                                        placeholder={`Paso ${i + 1}`}
                                        className={`${inp} flex-1`} />
                                    <button type="button" onClick={() => setSubtareas(prev => prev.filter((_, j) => j !== i))}
                                        title="Quitar este paso"
                                        className="text-slate-300 hover:text-red-500 shrink-0 p-1">
                                        <Trash2 size={12} />
                                    </button>
                                </div>
                            ))}
                            <button type="button" onClick={agregarSubtarea}
                                className="flex items-center gap-1 text-xs font-semibold text-emerald-600 hover:text-emerald-700 px-1 py-1">
                                <Plus size={11} /> Añadir subtarea
                            </button>
                        </div>
                    </div>

                    {usuarios.length > 0 && (
                        <div>
                            <span className="text-xs font-medium text-slate-400">Colaboradores</span>
                            <div className="mt-1">
                                {/* Desplegable, no una parrilla de botones: con
                                    veinte personas la parrilla obliga a leer una
                                    por una para saber quién está dentro. */}
                                <SelectorPersonas
                                    usuarios={usuarios}
                                    valor={form.colaboradores}
                                    excluir={form.responsableId ? [form.responsableId] : []}
                                    placeholder="Sin colaboradores"
                                    onChange={(ids) => setForm(p => ({ ...p, colaboradores: ids }))}
                                />
                            </div>
                        </div>
                    )}
                </div>
                {/* El pie: fuera del scroll, siempre visible. */}
                <div className="px-5 py-4 shrink-0 border-t border-[#efe8dd] rounded-b-2xl">
                    <button onClick={guardar} disabled={saving} className="w-full bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg h-10 text-xs font-semibold flex items-center justify-center gap-2">
                        {saving ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                        {plantilla && plantilla.pasos.length > 0
                            ? `Crear tarea + ${plantilla.pasos.length} subtareas`
                            : 'Crear tarea'}
                    </button>
                </div>
            </div>

            {verPlantillas && (
                <PlantillasModal plantillas={plantillas} proyectos={proyectos} usuarios={usuarios}
                    onClose={() => setVerPlantillas(false)} onCambio={recargar} />
            )}
        </div>
    );
};

// ¿El adjunto es una imagen? Se mira el mime y, por si viniera vacío, la extensión.
const esImagen = (a) =>
    /^image\//i.test(a?.mime || '') || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(a?.nombre || '');

// ---------------------------------------------------------------
// Miniatura de un adjunto de imagen
// ---------------------------------------------------------------
// Las imágenes viven como binario en la base (tarea_adjunto.contenido). Este
// componente las baja UNA vez, arma un blob en memoria y las muestra en pantalla
// —sin guardarlas en el disco—. Al hacer clic se abren a tamaño completo.
// Si por lo que sea no carga, cae al ícono de clip como cualquier archivo.
// Baja un adjunto UNA vez y lo deja como blob en memoria. Lo usan la miniatura
// de la lista y las imágenes incrustadas en el texto, que necesitan lo mismo.
const useUrlAdjunto = (id) => {
    const [url, setUrl] = useState(null);
    const [error, setError] = useState(false);
    useEffect(() => {
        let vivo = true; let objUrl = null;
        (async () => {
            try {
                const r = await descargarAdjuntoApi(getSessionId(), id);
                if (!r.ok) throw new Error();
                objUrl = URL.createObjectURL(await r.blob());
                if (vivo) setUrl(objUrl); else URL.revokeObjectURL(objUrl);
            } catch { if (vivo) setError(true); }
        })();
        return () => { vivo = false; if (objUrl) URL.revokeObjectURL(objUrl); };
    }, [id]);
    return { url, error };
};

// ---------------------------------------------------------------
// IMÁGENES DENTRO DEL TEXTO  ·  «VISUALIZAR IMAGENES ADJUNTAS»
// ---------------------------------------------------------------
// Al pegar una imagen en un comentario o en la descripción, el archivo se sube
// como adjunto normal y en el texto queda una marca `[img:<id>]`. Al dibujar el
// texto, esa marca se reemplaza por la imagen.
//
// Se hace así y no con un editor de texto enriquecido porque los comentarios ya
// son texto plano en la base (`tarea_comentario.texto`): guardar HTML obligaría
// a migrar lo que ya está escrito y a limpiar el HTML que llegue, que es un
// problema mucho más grande que el que se quiere resolver.
//
// Si la imagen se borró o no carga, se ve un aviso corto en su lugar; el resto
// del comentario se sigue leyendo.
const TOKEN_IMG = /\[img:([0-9a-fA-F-]{36})\]/g;
export const marcaImagen = (id) => `[img:${id}]`;

// Regex APARTE y sin `g` para preguntar "¿tiene imágenes?".
// Con la global no se puede: `.test()` sobre una regex con bandera `g` avanza su
// `lastIndex`, así que la misma pregunta sobre el mismo texto devuelve true y
// después false, y la descripción mostraría sus imágenes un render sí y otro no.
const tieneImagenes = (texto) => /\[img:[0-9a-fA-F-]{36}\]/.test(texto || '');

const ImagenEnTexto = ({ id, onVer }) => {
    const { url, error } = useUrlAdjunto(id);
    if (error) return <span className="text-xs text-slate-400 italic">[imagen no disponible]</span>;
    if (!url) return (
        <span className="inline-flex items-center gap-1 text-xs text-slate-400">
            <Loader2 size={10} className="animate-spin" /> cargando imagen…
        </span>
    );
    return (
        <button type="button" onClick={() => onVer({ url, nombre: 'Imagen', mime: 'image/*' })}
            className="block my-1.5" title="Ver a tamaño completo">
            <img src={url} alt="Imagen pegada"
                 className="max-w-full max-h-64 rounded-lg border border-[#efe8dd] hover:ring-2 hover:ring-emerald-400 transition" />
        </button>
    );
};

// Las direcciones web se pueden pulsar. Solo http y https: nada de `javascript:`.
const conEnlaces = (texto) => String(texto).split(/(https?:\/\/[^\s<>"']+[^\s<>"'.,;:)\]])/g).map((x, i) => (i % 2
    ? <a key={i} href={x} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="text-emerald-700 underline underline-offset-2 break-all">{x}</a>
    : x));

const TextoConImagenes = ({ texto, onVer, className }) => {
    if (!texto) return null;
    const partes = [];
    let desde = 0, m;
    TOKEN_IMG.lastIndex = 0;
    while ((m = TOKEN_IMG.exec(texto)) !== null) {
        if (m.index > desde) partes.push({ tipo: 'txt', valor: texto.slice(desde, m.index) });
        partes.push({ tipo: 'img', valor: m[1] });
        desde = m.index + m[0].length;
    }
    if (desde < texto.length) partes.push({ tipo: 'txt', valor: texto.slice(desde) });

    return (
        <div className={className}>
            {partes.map((p, i) => p.tipo === 'img'
                ? <ImagenEnTexto key={`i${i}`} id={p.valor} onVer={onVer} />
                : <span key={`t${i}`} className="whitespace-pre-wrap break-words">{conEnlaces(p.valor)}</span>)}
        </div>
    );
};

const ImagenAdjunta = ({ adjunto, onVer }) => {
    const { url, error } = useUrlAdjunto(adjunto.id);

    if (error) return <Paperclip size={13} className="text-slate-400 shrink-0" />;
    if (!url) return (
        <div className="w-11 h-11 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
            <Loader2 size={13} className="animate-spin text-slate-400" />
        </div>
    );
    return (
        <button type="button" onClick={() => onVer({ url, nombre: adjunto.nombre, mime: adjunto.mime })}
            className="shrink-0" title="Ver imagen">
            <img src={url} alt={adjunto.nombre}
                 className="w-11 h-11 rounded-lg object-cover border border-[#efe8dd] hover:ring-2 hover:ring-emerald-400 transition" />
        </button>
    );
};

// ---------------------------------------------------------------
// Panel de detalle: subtareas + comentarios + estado
// ---------------------------------------------------------------
// Una subtarea ES una tarea (misma tabla, con parent_id), así que este mismo
// panel sirve para las dos. `onAbrir` permite entrar a una subtarea y volver.
const DetalleTarea = ({ tareaId, onClose, onChanged, usuarios, proyectos = [], onAbrir, onMostrarSubtareas, filtroEstado }) => {
    const [data, setData] = useState(null);
    const [subs, setSubs] = useState([]);
    const [coms, setComs] = useState([]);
    const [adjs, setAdjs] = useState([]);
    const [subiendo, setSubiendo] = useState(false);
    // Los topes los manda el servidor (RNF-TA-03). Estos valores son solo el
    // punto de partida hasta que llega la respuesta; nunca la fuente de verdad.
    const [limites, setLimites] = useState({ porArchivo: 7 * 1024 * 1024, porTarea: 25 * 1024 * 1024, usado: 0 });
    const [loading, setLoading] = useState(true);
    const [nuevaSub, setNuevaSub] = useState('');
    const [nuevoCom, setNuevoCom] = useState('');
    // Candados contra el doble envío: sin esto, dos Enter seguidos duplican.
    const [enviandoCom, setEnviandoCom] = useState(false);
    const [creandoSub, setCreandoSub] = useState(false);
    const [guardandoPlantilla, setGuardandoPlantilla] = useState(false);
    // Archivo abierto en el visor. null = cerrado. Antes solo servía para
    // imágenes; ahora también para PDF, que es el otro adjunto habitual.
    const [verArchivo, setVerArchivo] = useState(null);
    const fileRef = React.useRef(null);
    const [historial, setHistorial] = useState([]);
    // Una tarea borrada, o un enlace viejo, dejaba el panel girando para siempre.
    const [falla, setFalla] = useState(null);

    const cargar = useCallback(async () => {
        try {
            const r = await obtenerTareaApi(getSessionId(), tareaId);
            const d = await r.json();
            setFalla(d.success ? null : (r.status === 404 ? 'Esta tarea ya no existe o no tienes acceso a ella.' : d.message || 'No se pudo abrir la tarea.'));
            if (r.status === 404) setData(null);
            if (d.success) {
                setHistorial(d.historial || []);
                setData(d.tarea); setSubs(d.subtareas || []); setComs(d.comentarios || []); setAdjs(d.adjuntos || []);
                if (d.limites) setLimites(d.limites);
            }
        } catch { setFalla('No se pudo abrir la tarea. Revisa tu conexión.'); } finally { setLoading(false); }
    }, [tareaId]);
    useEffect(() => { setLoading(true); setData(null); cargar(); }, [cargar]);

    // Esc cierra el detalle, salvo que se esté escribiendo o mirando un archivo.
    useEffect(() => {
        const tecla = (e) => {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            if (verArchivo) { cerrarVisor(); return; }
            if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || document.querySelector('.ventana, [role="dialog"]')) return;
            onClose();
        };
        document.addEventListener('keydown', tecla);
        return () => document.removeEventListener('keydown', tecla);
    }, [verArchivo, onClose]);

    // RF-07 y RF-12: los campos se pueden corregir después de crear. Antes solo
    // se fijaban al crear la tarea y ya no había forma de cambiarlos, y las
    // subtareas nacían solo con título.
    const guardarCampo = async (campo, valor, extra = {}) => {
        setData(p => ({ ...p, [campo]: valor }));
        try { await conExito(actualizarTareaApi(getSessionId(), tareaId, { [campo]: valor, ...extra })); onChanged(); cargar(); }
        catch (e) { toast({ variant: 'destructive', title: 'No se pudo guardar', description: e.message }); cargar(); }
    };
    // La descripción viaja con el texto del que se partió. Si alguien la cambió
    // entremedio, se ofrece dejar las dos: nunca se pierde lo que uno escribió.
    const guardarDescripcion = async (texto, base) => {
        const manda = (cuerpo) => actualizarTareaApi(getSessionId(), tareaId, cuerpo);
        try {
            const r = await manda({ descripcion: texto, descripcionBase: base });
            const d = r.status === 409 ? await r.clone().json().catch(() => ({})) : {};
            if (d.descripcionActual === undefined) await conExito(r);
            else if (window.confirm(`${d.message}\n\nAceptar: queda la suya y tu texto se agrega debajo.\nCancelar: queda la suya y tu texto se copia para que lo pegues donde quieras.`)) {
                await conExito(manda({ descripcion: `${d.descripcionActual}\n\n— Agregado por ${getUser().nombre || 'otra persona'} —\n${texto}`, descripcionBase: d.descripcionActual }));
            } else await navigator.clipboard?.writeText(texto).catch(() => {});
            onChanged();
        } catch (e) { toast({ variant: 'destructive', title: 'No se pudo guardar la descripción', description: e.message }); }
        cargar();
    };

    // Las finalizadas se ocultan cuando el filtro de la lista dice «Activas»:
    // es el mismo criterio de afuera aplicado adentro. En los demás filtros se
    // muestran, que es lo que uno espera al pedir «Todas» o «Finalizadas».
    // ── ARRASTRAR SUBTAREAS PARA ORDENARLAS ──────────────────────────
    //
    // «Se debe poder tomar una subtarea y arrastrarla dentro de la lista para
    //  poder ordenarla»
    //
    // Se usa el arrastre nativo del navegador —`draggable` y los eventos
    // `dragStart`/`dragOver`/`drop`— en vez de traer una librería. Para una
    // lista vertical de una sola columna no aporta nada: son tres eventos.
    //
    // `subArrastrada` es el id de la que se está moviendo; `encima`, la que tiene
    // el cursor arriba. Con esos dos se dibuja la línea que indica dónde va a
    // caer, que es lo único que hace entendible el arrastre.
    const [subArrastrada, setSubArrastrada] = useState(null);
    // El mismo dato en un ref: `dragover` lo necesita leer en el mismo tick en
    // que ocurre `dragstart`, y el estado de React no está listo todavía.
    const subArrastradaRef = useRef(null);
    const [encima, setEncima] = useState(null);

    // Se ordena SOLO lo visible y lo no completado: mezclar una subtarea hecha
    // en medio de las pendientes rompe la regla de «lo hecho, abajo» y el orden
    // que se guarda no sería el que se ve.
    const soltar = async (destinoId) => {
        const origenId = subArrastradaRef.current || subArrastrada;
        subArrastradaRef.current = null;
        setSubArrastrada(null);
        setEncima(null);
        if (!origenId || origenId === destinoId) return;

        const lista = subsVisibles.filter(x => x.estado !== 'completada').map(x => x.id);
        const desde = lista.indexOf(origenId);
        const hasta = lista.indexOf(destinoId);
        if (desde < 0 || hasta < 0) return;

        lista.splice(hasta, 0, ...lista.splice(desde, 1));

        // Se pinta primero y se manda después: arrastrar y que la fila vuelva a
        // su sitio medio segundo se siente roto. Si el servidor falla, se
        // recarga y queda lo que dice la base.
        setSubs(prev => {
            const pos = new Map(lista.map((id, i) => [id, i]));
            return [...prev].sort((a, b) => {
                const ha = a.estado === 'completada', hb = b.estado === 'completada';
                if (ha !== hb) return ha ? 1 : -1;
                return (pos.get(a.id) ?? 999) - (pos.get(b.id) ?? 999);
            });
        });

        try {
            await conExito(ordenarSubtareasApi(getSessionId(), tareaId, lista));
        } catch {
            toast({ variant: 'destructive', title: 'No se pudo guardar el orden' });
            cargar();
        }
    };

    const [verSubsHechas, setVerSubsHechas] = useState(filtroEstado !== 'activas');
    useEffect(() => { setVerSubsHechas(filtroEstado !== 'activas'); }, [filtroEstado, tareaId]);

    const esCerrada = (x) => x.estado === 'completada' || x.estado === 'cancelada';
    const subsHechas = subs.filter(esCerrada).length;
    // Para el avance, igual que en la lista: lo cancelado no es trabajo pendiente.
    const subsListas = subs.filter(x => x.estado === 'completada').length;
    const subsCuentan = subs.filter(x => x.estado !== 'cancelada').length;
    const subsVisibles = verSubsHechas ? subs : subs.filter(x => !esCerrada(x));

    // COLABORADORES · se guardan enteros, no de a uno.
    //
    // El servidor reemplaza la lista completa (`setColaboradores`), así que se
    // le manda el conjunto final. Se pinta primero y se manda después para que
    // la ficha aparezca al instante; si falla, se recarga y vuelve a lo que
    // dice la base en vez de quedar mostrando algo que no se guardó.
    const guardarColaboradores = async (ids) => {
        const antes = data.colaboradores || [];
        setData(p => ({
            ...p,
            colaboradores: ids
                .map(id => usuarios.find(u => u.id === id))
                .filter(Boolean)
                .map(u => ({ id: u.id, nombre: u.nombre })),
        }));
        try {
            await conExito(actualizarTareaApi(getSessionId(), tareaId, { colaboradores: ids }));
            onChanged();
        } catch {
            setData(p => ({ ...p, colaboradores: antes }));
            toast({ variant: 'destructive', title: 'No se pudo guardar los colaboradores' });
        }
    };

    // CAMBIAR EL RESPONSABLE DE UNA TAREA CON SUBTAREAS.
    //
    // Pasarle la tarea a otro y dejarle las subtareas al anterior parte el
    // trabajo en dos: en «Mis tareas» del nuevo dueño no aparece ninguna de las
    // partes. Pasó con las 225 de «Tareas Victor» (26-08-2026).
    //
    // Se PREGUNTA en vez de hacerlo solo: hay madres con cada hija en manos
    // distintas a propósito, y arrasarlas sin avisar sería peor.
    const cambiarResponsable = async (valor) => {
        const conSub = data.subtareasTotal || 0;
        const cascadaResponsable = valor && conSub > 0
            ? window.confirm(
                `Esta tarea tiene ${conSub} subtarea${conSub === 1 ? '' : 's'}.\n\n` +
                `Aceptar: se las pasa también a esta persona.\n` +
                `Cancelar: solo cambia esta tarea y las subtareas quedan como están.`)
            : false;
        await guardarCampo('responsableId', valor, cascadaResponsable ? { cascadaResponsable: true } : {});
        if (cascadaResponsable) { cargar(); toast({ title: `Se traspasaron también las ${conSub} subtareas` }); }
    };

    // ESTE es el lugar donde se finaliza una tarea, y a propósito el único:
    // las listas ya no lo hacen de un clic (ver `deshacer.jsx`). Aun así el
    // botón «Finalizada» está al lado de los otros tres y se puede errar, así
    // que el aviso trae vuelta atrás al estado anterior.
    const cambiarEstado = async (estado) => {
        const anterior = data.estado || 'pendiente';
        setData(p => ({ ...p, estado }));
        try {
            await conExito(cambiarEstadoTarea(tareaId, estado));
            if (estado === 'completada' && anterior !== 'completada') {
                avisarFinalizada(data.titulo, () => cambiarEstado(anterior));
            }
            // El caso inverso, y solo si ESTA es una subtarea: al reabrirla sale
            // de «Finalizadas» y la lista normal no la muestra suelta. Se dice
            // dónde quedó en vez de dejar que se busque.
            else if (anterior === 'completada' && estado !== 'completada' && data.parentId) {
                avisarSubtareaReabierta(data.titulo, onMostrarSubtareas);
            }
            onChanged();
        }
        catch (e) { toast({ variant: 'destructive', title: 'No se pudo cambiar el estado', description: e.message }); cargar(); }
    };
    // Mismo cuidado que en los comentarios: se vacía primero y se bloquea
    // mientras viaja, o dos Enter seguidos crean dos subtareas iguales.
    const addSub = async () => {
        const titulo = nuevaSub.trim();
        if (!titulo || creandoSub) return;
        setCreandoSub(true);
        setNuevaSub('');
        try {
            const r = await crearTareaApi(getSessionId(), { titulo, parentId: tareaId });
            const d = await r.json(); if (!d.success) throw new Error(d.message);
            cargar(); onChanged();
        } catch (e) {
            setNuevaSub(titulo);
            toast({ variant: 'destructive', title: 'No se pudo crear la subtarea', description: e.message });
        } finally { setCreandoSub(false); }
    };
    const toggleSub = async (s) => {
        const nuevo = s.estado === 'completada' ? 'pendiente' : 'completada';
        setSubs(prev => prev.map(x => x.id === s.id ? { ...x, estado: nuevo } : x));
        try {
            await conExito(cambiarEstadoTarea(s.id, nuevo));
            // Es un círculo chico al borde de la fila: si se cerró sin querer, se
            // vuelve atrás desde el aviso.
            if (nuevo === 'completada') avisarFinalizada(s.titulo, async () => { try { await conExito(actualizarTareaApi(getSessionId(), s.id, { estado: s.estado })); } catch { /* se ve al recargar */ } cargar(); onChanged(); });
            // Al REABRIRLA se avisa dónde quedó: sale de «Finalizadas» —la única
            // lista que muestra subtareas sueltas— y la lista normal la esconde
            // por `soloRaiz`. Sin este aviso desaparece de la vista sin
            // explicación. Ver `avisarSubtareaReabierta`.
            if (nuevo !== 'completada' && s.estado === 'completada') {
                avisarSubtareaReabierta(s.titulo, onMostrarSubtareas);
            }
            cargar(); onChanged();
        }
        catch { cargar(); }
    };
    const delSub = async (s) => {
        // Borraba al primer clic, con sus comentarios, sus archivos y lo que
        // colgara de ella, y eso no se recupera (23-12-2026).
        if (!window.confirm(`¿Eliminar la subtarea «${s.titulo}»?\n\nSe borran también sus comentarios y archivos. No se puede deshacer.\nSi solo no se va a hacer, ábrela y márcala como cancelada.`)) return;
        setSubs(prev => prev.filter(x => x.id !== s.id));
        try { await conExito(eliminarTareaApi(getSessionId(), s.id)); cargar(); onChanged(); } catch { cargar(); }
    };
    // ⚠️ EL COMENTARIO SE VACÍA ANTES DE ENVIAR, NO DESPUÉS.
    //
    // Antes se limpiaba al volver la respuesta. En esos dos segundos el texto
    // seguía en el campo, así que un segundo Enter —o el clic en el botón
    // después de haber apretado Enter— pasaba el `if` y mandaba el mismo
    // comentario de nuevo. Mati lo dejó duplicado a las 13:37:57 y 13:37:59.
    //
    // Ahora se vacía primero y se bloquea mientras viaja. Si falla, el texto se
    // devuelve al campo para no perder lo escrito.
    const addCom = async () => {
        const texto = nuevoCom.trim();
        if (!texto || enviandoCom) return;
        setEnviandoCom(true);
        setNuevoCom('');
        try {
            const r = await agregarComentarioApi(getSessionId(), tareaId, texto);
            const d = await r.json(); if (!d.success) throw new Error(d.message);
            setComs(prev => [...prev, d.comentario]);
        } catch (e) {
            setNuevoCom(texto);   // no se pierde lo escrito
            toast({ variant: 'destructive', title: 'No se pudo comentar', description: e.message });
        } finally { setEnviandoCom(false); }
    };
    const delCom = async (c) => {
        if (!window.confirm('¿Eliminar este comentario? No se puede deshacer.')) return;
        setComs(prev => prev.filter(x => x.id !== c.id));
        try { await conExito(eliminarComentarioApi(getSessionId(), c.id)); } catch { cargar(); }
    };
    // ---- Adjuntos (se guardan como binario en la base) ----
    // El cuerpo de la subida vive aparte porque tiene DOS entradas: el botón del
    // clip y pegar con Ctrl+V. Antes estaba metido dentro del `onChange` del
    // input, así que pegar habría significado copiar todo el bloque.
    const subirBlob = async (file) => {
        // Se avisa acá antes de gastar la subida; el servidor vuelve a revisarlo
        // igual, porque esta comprobación se puede saltar.
        if (file.size > limites.porArchivo) {
            toast({ variant: 'destructive', title: 'Archivo muy grande', description: `«${file.name}» pesa ${kb(file.size)} y el máximo es ${kb(limites.porArchivo)}.` });
            return null;
        }
        if (limites.usado + file.size > limites.porTarea) {
            const libre = Math.max(0, limites.porTarea - limites.usado);
            toast({ variant: 'destructive', title: 'No cabe en esta tarea', description: `Quedan ${kb(libre)} libres de ${kb(limites.porTarea)}. Elimina algún archivo.` });
            return null;
        }
        setSubiendo(true);
        try {
            const dataBase64 = await new Promise((resolve, reject) => {
                const fr = new FileReader();
                fr.onload = () => resolve(fr.result);
                fr.onerror = reject;
                fr.readAsDataURL(file);
            });
            const r = await subirAdjuntoApi(getSessionId(), tareaId, { nombre: file.name, mime: file.type, dataBase64 });
            const d = await r.json(); if (!d.success) throw new Error(d.message);
            setAdjs(prev => [...prev, d.adjunto]);
            setLimites(l => ({ ...l, usado: l.usado + Number(d.adjunto?.tamano || 0) }));
            // Devuelve el adjunto —y no un true— porque quien pega una imagen en
            // el texto necesita su id para dejar la marca `[img:<id>]`.
            return d.adjunto;
        } catch (err) {
            toast({ variant: 'destructive', title: 'Error', description: err.message });
            return null;
        } finally { setSubiendo(false); }
    };

    const subirArchivo = async (e) => {
        const file = e.target.files?.[0];
        if (fileRef.current) fileRef.current.value = '';
        if (!file) return;
        if (await subirBlob(file)) toast({ title: 'Archivo subido' });
    };

    // ---- ARRASTRAR ARCHIVOS DESDE EL ESCRITORIO ----
    // Era la tercera forma que faltaba: estaba el clip y estaba Ctrl+V, pero
    // soltar un archivo encima del panel no hacía nada —el navegador lo abría
    // en una pestaña, que es lo peor que puede pasar: se pierde la tarea de
    // vista y el archivo no se subió—. Se sube por el mismo camino que el clip.
    //
    // `arrastrando` es un CONTADOR, no un booleano: dragenter y dragleave se
    // disparan también al pasar por los hijos del panel, así que con un booleano
    // el borde parpadea al mover el mouse por dentro. Contando entradas y
    // salidas, solo se apaga cuando se sale de verdad.
    const [arrastrando, setArrastrando] = useState(0);

    const alSoltar = async (e) => {
        // SOLO ARCHIVOS (11-09-2026).
        //
        // Antes esto se quedaba con CUALQUIER drop del panel. Cuando se agregó
        // el arrastre de subtareas, los eventos burbujeaban hasta acá y este
        // handler los daba por atendidos: la subtarea nunca llegaba a
        // reordenarse, y sin ningún error a la vista.
        //
        // Se comprueba el tipo antes de tocar nada. Un drop que no trae
        // archivos no es asunto de este panel.
        if (!e.dataTransfer?.types?.includes('Files')) return;
        e.preventDefault();
        setArrastrando(0);
        const files = [...(e.dataTransfer?.files || [])];
        if (!files.length) return;
        let ok = 0;
        for (const f of files) if (await subirBlob(f)) ok++;
        if (ok) toast({ title: ok === 1 ? 'Archivo subido' : `${ok} archivos subidos` });
    };

    // ---- PEGAR UNA IMAGEN CON Ctrl+V ----
    // Para adjuntar un pantallazo había que guardarlo en el disco, apretar el
    // clip, buscarlo en la carpeta y subirlo. Con esto se pega y ya.
    //
    // DOS DESTINOS SEGÚN DÓNDE ESTÉ EL CURSOR:
    //
    //   · En el comentario o en la descripción → la imagen queda DENTRO del
    //     texto, en el punto donde estaba el cursor. Es lo que se pidió: «como
    //     en Asana, pegar una imagen en los comentarios y descripción».
    //   · En cualquier otro lugar → se adjunta a la tarea, como antes.
    //
    // En los dos casos el archivo se sube igual; lo único que cambia es si
    // además se deja una marca `[img:<id>]` en el texto.
    //
    // El oyente va en `document` porque uno pega apenas abre la tarea, sin haber
    // pulsado antes en ningún lugar determinado. Si en el portapapeles no hay
    // imagen no se toca nada, así que pegar texto sigue funcionando igual.
    useEffect(() => {
        const alPegar = async (e) => {
            const imagenes = [...(e.clipboardData?.items || [])]
                .filter(i => i.kind === 'file' && /^image\//i.test(i.type))
                .map(i => i.getAsFile())
                .filter(Boolean);
            if (!imagenes.length) return;

            e.preventDefault();
            // `data-imagen-inline` marca los campos que aceptan la imagen dentro
            // del texto. Se lee del elemento con el foco al momento de pegar.
            const campo = document.activeElement;
            const destino = campo?.dataset?.imagenInline || null;

            const marcas = [];
            for (const img of imagenes) {
                // El portapapeles entrega todo como «image.png». Con dos
                // pantallazos en la misma tarea quedarían dos archivos con el
                // mismo nombre y no habría forma de distinguirlos en la lista.
                const ext = (img.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
                const sello = new Date().toLocaleString('sv-SE').replace(/[: ]/g, '-');
                const conNombre = new File([img], `pantallazo-${sello}.${ext}`, { type: img.type });
                const adj = await subirBlob(conNombre);
                if (adj?.id) marcas.push(marcaImagen(adj.id));
            }
            if (!marcas.length) return;

            if (!destino) {
                toast({ title: marcas.length === 1 ? 'Imagen adjuntada' : `${marcas.length} imágenes adjuntadas` });
                return;
            }

            // Se inserta donde estaba el cursor, no al final: si alguien escribió
            // «mirá este error:» y pega, la imagen va justo ahí.
            const texto = marcas.join(' ');
            if (destino === 'comentario') {
                const pos = campo.selectionStart ?? nuevoCom.length;
                setNuevoCom(prev => `${prev.slice(0, pos)}${prev.slice(0, pos) ? ' ' : ''}${texto} ${prev.slice(pos)}`.trimStart());
            } else if (destino === 'descripcion') {
                // La descripción es un textarea NO controlado que guarda al salir
                // del campo, así que se escribe su valor y se guarda a mano: si
                // solo cambiara el valor, bastaría con no volver a tocarlo para
                // que la imagen se perdiera.
                const pos = campo.selectionStart ?? campo.value.length;
                const nuevo = `${campo.value.slice(0, pos)}${campo.value.slice(0, pos) ? ' ' : ''}${texto} ${campo.value.slice(pos)}`.trimStart();
                campo.value = nuevo;
                const base = campo.dataset.base;
                campo.dataset.base = nuevo.trim();
                guardarDescripcion(nuevo.trim(), base);
            }
            toast({ title: marcas.length === 1 ? 'Imagen pegada' : `${marcas.length} imágenes pegadas` });
        };
        document.addEventListener('paste', alPegar);
        return () => document.removeEventListener('paste', alPegar);
    }, [tareaId, limites.porArchivo, limites.porTarea, limites.usado, nuevoCom]);
    // Vista previa de un adjunto que NO es imagen (un PDF, sobre todo). La
    // miniatura de imagen ya trae su blob cargado; acá hay que pedirlo.
    //
    // `propio: true` marca que esta URL la creamos nosotros y hay que liberarla
    // al cerrar. Las de las miniaturas NO se liberan acá: son del componente que
    // las dibuja, y soltarlas dejaría la miniatura rota en la lista.
    const abrirPrevia = async (a) => {
        try {
            const r = await descargarAdjuntoApi(getSessionId(), a.id);
            if (!r.ok) throw new Error('No se pudo abrir el archivo.');
            const url = URL.createObjectURL(await r.blob());
            setVerArchivo({ url, nombre: a.nombre, mime: a.mime, propio: true });
        } catch (err) {
            toast({ variant: 'destructive', title: 'Error', description: err.message });
        }
    };
    const cerrarVisor = () => {
        setVerArchivo(v => { if (v?.propio) URL.revokeObjectURL(v.url); return null; });
    };

    const descargar = async (a) => {
        try {
            const r = await descargarAdjuntoApi(getSessionId(), a.id);
            if (!r.ok) throw new Error('No se pudo descargar');
            const blob = await r.blob();
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url; link.download = a.nombre; link.click();
            URL.revokeObjectURL(url);
        } catch (err) { toast({ variant: 'destructive', title: 'Error', description: err.message }); }
    };
    // Guardar esta tarea —con sus subtareas— como plantilla reutilizable.
    const guardarComoPlantilla = async () => {
        if (guardandoPlantilla) return;
        const nombre = window.prompt(
            '¿Con qué nombre guardas esta plantilla?\n\nSe copiarán su descripción, prioridad, proyecto y sus '
            + `${subs.length} ${subs.length === 1 ? 'subtarea' : 'subtareas'}.`,
            data.titulo || ''
        );
        if (nombre === null) return;              // canceló
        if (!nombre.trim()) { toast({ variant: 'destructive', title: 'Falta el nombre' }); return; }
        setGuardandoPlantilla(true);
        try {
            const r = await guardarComoPlantillaApi(getSessionId(), tareaId, nombre.trim());
            const d = await r.json(); if (!d.success) throw new Error(d.message);
            toast({
                title: 'Plantilla guardada',
                description: `Ya aparece al crear una tarea nueva${d.pasos ? ` (${d.pasos} pasos)` : ''}.`,
            });
        } catch (e) { toast({ variant: 'destructive', title: 'No se pudo guardar', description: e.message }); }
        finally { setGuardandoPlantilla(false); }
    };

    const delAdj = async (a) => {
        if (!window.confirm(`¿Eliminar el archivo «${a.nombre}»? No se puede deshacer.`)) return;
        setAdjs(prev => prev.filter(x => x.id !== a.id));
        setLimites(l => ({ ...l, usado: Math.max(0, l.usado - Number(a.tamano || 0)) }));
        try { await conExito(eliminarAdjuntoApi(getSessionId(), a.id)); } catch { cargar(); }
    };
    const kb = (n) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

    if (falla && !data && !loading) return (
        <div className="w-full flex-1 min-w-0 lg:order-2 bg-white border border-[#efe8dd] rounded-2xl flex flex-col items-center justify-center gap-3 min-h-[240px] text-center px-6">
            <p className="text-sm text-slate-600">{falla}</p>
            <div className="flex gap-4 text-xs font-semibold">
                <button onClick={() => { setLoading(true); cargar(); }} className="text-emerald-700">Reintentar</button>
                <button onClick={onClose} className="text-slate-500">Volver a la lista</button>
            </div>
        </div>
    );
    if (loading || !data) return (
        <div className="w-full lg:w-2/5 bg-white border border-[#efe8dd] rounded-2xl flex items-center justify-center min-h-[400px]"><Loader2 className="animate-spin text-slate-400" /></div>
    );

    // EL DETALLE VA AL CENTRO, NO AL COSTADO.
    // `lg:order-2` lo deja entre los proyectos —que se repliegan a una tira de
    // puntos cuando hay una tarea abierta— y la lista, que pasa a la derecha con
    // `order-3`. Es lo que se pidió: «si hago click en una tarea, en el centro
    // debo ver la tarea y las demás tareas pasan a la derecha». En pantallas
    // chicas no hay tres columnas y el orden no aplica.
    return (
        <div
            onDragEnter={(e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); setArrastrando(n => n + 1); } }}
            onDragOver={(e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); }}
            onDragLeave={() => setArrastrando(n => Math.max(0, n - 1))}
            onDrop={alSoltar}
            className={`relative w-full flex-1 min-w-0 lg:order-2 bg-white border rounded-2xl flex flex-col overflow-hidden h-full min-h-[400px] transition-colors ${
                arrastrando > 0 ? 'border-emerald-400 border-dashed' : 'border-[#efe8dd]'}`}>
            {/* El aviso de soltar. `pointer-events-none` es lo que lo hace
                funcionar: si la capa recibiera el mouse, taparía al panel y
                dispararía un dragleave apenas apareciera. */}
            {arrastrando > 0 && (
                <div className="absolute inset-0 z-30 bg-emerald-50/90 flex flex-col items-center justify-center gap-2 pointer-events-none">
                    <Paperclip size={22} className="text-emerald-600" />
                    <span className="text-[12px] font-bold text-emerald-700">Suelta para adjuntar</span>
                    <span className="text-xs text-emerald-600">Máximo {kb(limites.porArchivo)} por archivo</span>
                </div>
            )}
            <div className="p-4 border-b border-[#efe8dd] flex items-start gap-2">
                <div className="min-w-0 flex-1">
                    {data.parentId && (
                        <button
                            onClick={() => onAbrir?.(data.parentId)}
                            className="text-xs font-medium text-slate-500 hover:text-emerald-700 block max-w-full truncate mb-1"
                            title="Abrir la tarea madre"
                        >
                            ← {data.padreTitulo || 'Volver a la tarea principal'}
                        </button>
                    )}
                    {/* EL NOMBRE SE EDITA ACÁ MISMO.
                        Era el único campo de la tarea que no se podía corregir
                        después de crearla: responsable, prioridad, entrega y
                        descripción sí, el nombre no. Un título mal escrito —o
                        el de una plantilla, que se repite— quedaba para siempre.
                        Se guarda al salir del campo o con Enter, igual que la
                        descripción. Vacío no se acepta: se devuelve el anterior,
                        porque una tarea sin nombre no se distingue de otra en la
                        lista. */}
                    <input
                        key={data.id}
                        defaultValue={data.titulo || ''}
                        title="Editar el nombre de la tarea"
                        onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); }}
                        onBlur={(e) => {
                            const v = e.target.value.trim();
                            if (!v) { e.target.value = data.titulo || ''; return; }
                            if (v !== (data.titulo || '')) guardarCampo('titulo', v);
                        }}
                        className="w-full text-sm font-semibold text-slate-900 bg-transparent rounded px-1 -mx-1 outline-none
                                   border border-transparent hover:border-[#efe8dd] focus:border-emerald-500 focus:bg-white"
                    />
                    {data.proyectoNombre && <span className="text-xs font-bold" style={{ color: data.proyectoColor || '#199b4d' }}>● {data.proyectoNombre}</span>}
                </div>
                {/* Guardar como plantilla se ofrece acá y no al crear, porque
                    recién cuando la tarea está armada se ve que va a repetirse.
                    Solo en tareas principales: una subtarea suelta no es un
                    procedimiento. */}
                {!data.parentId && (
                    <button onClick={guardarComoPlantilla} disabled={guardandoPlantilla}
                        title="Guardar esta tarea y sus subtareas como plantilla"
                        className="text-slate-400 hover:text-emerald-600 shrink-0">
                        {guardandoPlantilla ? <Loader2 size={16} className="animate-spin" /> : <LayoutTemplate size={16} />}
                    </button>
                )}
                <button onClick={() => copiarEnlace(data.id)} title="Copiar el enlace de esta tarea" aria-label="Copiar el enlace de esta tarea" className="text-slate-400 hover:text-emerald-600 shrink-0"><Link2 size={16} /></button>
                <button onClick={onClose} aria-label="Cerrar" title="Cerrar (Esc)" className="text-slate-400 hover:text-red-500 shrink-0"><X size={18} /></button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4 scrollbar-thin">
                {!esCerrada(data) && ['completada', 'cancelada'].includes(data.padreEstado) && (
                    <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">Su tarea madre ya está {NOMBRE_ESTADO[data.padreEstado].toLowerCase()}: esta quedó abierta y no se ve en la lista normal. Ciérrala o muévela a otra madre.</p>
                )}
                {/* Estado */}
                <div className="grid grid-cols-2 gap-1.5 md:flex">
                    {ESTADOS_ORDEN.map(e => {
                        const meta = ESTADO_META[e]; const Icon = meta.icon; const on = data.estado === e;
                        return (
                            <button key={e} onClick={() => cambiarEstado(e)}
                                className={`flex-1 flex items-center justify-center gap-1 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${on ? 'bg-slate-900 text-white border-slate-900' : 'bg-slate-50 border-[#efe8dd] text-slate-500 hover:text-slate-900'}`}>
                                <Icon size={12} className={on ? 'text-white' : meta.c} /> {meta.label}
                            </button>
                        );
                    })}
                </div>
                {data.estado === 'cancelada'
                    ? <p className="text-xs text-slate-500 -mt-2">Está cancelada. Elige un estado para volver a abrirla.</p>
                    : data.estado !== 'completada' && (
                        <button type="button" onClick={() => { if (window.confirm(`¿Cancelar «${data.titulo}»?\n\nQueda guardada con todo lo suyo, en «Cerradas». Se puede reabrir.`)) cambiarEstado('cancelada'); }}
                            className="text-xs text-slate-400 hover:text-slate-700 hover:underline underline-offset-2 -mt-2">No se va a hacer: cancelar la tarea</button>
                    )}

                {/* Cuándo se la asignaron y cuándo se creó (21-12-2026). */}
                {(data.asignadaAt || data.createdAt) && (
                    <p className="text-xs text-slate-500">
                        {data.responsableNombre ? `Asignada a ${data.responsableNombre} el ${fechaTarea(data.asignadaAt || data.createdAt)}` : `Sin responsable`}
                        {data.createdAt && data.asignadaAt && fechaTarea(data.createdAt) !== fechaTarea(data.asignadaAt) ? ` · creada el ${fechaTarea(data.createdAt)}` : ''}
                        {data.creadoPorNombre && data.creadoPorNombre !== data.responsableNombre ? ` · la creó ${data.creadoPorNombre}` : ''}
                        {data.updatedAt ? ` · último cambio ${cuandoTexto(data.updatedAt)}` : ''}
                        {data.empresaNombre ? ` · ${data.empresaNombre}` : ''}
                    </p>
                )}

                {/* Meta */}
                <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                        <span className="text-xs text-slate-400 block mb-0.5">Responsable</span>
                        <select
                            value={data.responsableId || ''}
                            onChange={(e) => cambiarResponsable(e.target.value || null)}
                            className="w-full bg-slate-50 border border-[#efe8dd] rounded-lg px-2 py-1 text-xs text-slate-700 outline-none focus:border-emerald-500 cursor-pointer"
                        >
                            <option value="">— Sin responsable —</option>
                            {usuarios.map(u => <option key={u.id} value={u.id}>{u.nombre}</option>)}
                        </select>
                    </div>
                    <div>
                        <span className="text-xs text-slate-400 block mb-0.5">Prioridad</span>
                        <select
                            value={data.prioridad || 'media'}
                            onChange={(e) => guardarCampo('prioridad', e.target.value)}
                            className="w-full bg-slate-50 border border-[#efe8dd] rounded-lg px-2 py-1 text-xs text-slate-700 outline-none focus:border-emerald-500 cursor-pointer capitalize"
                        >
                            {PRIORIDADES.map(x => <option key={x} value={x}>{x === 'critica' ? 'crítica' : x}</option>)}
                        </select>
                    </div>
                    <div>
                        <span className="text-xs text-slate-400 block mb-0.5">Entrega</span>
                        <input
                            type="datetime-local"
                            // Hora LOCAL, no `toISOString()`: eso es UTC, y una
                            // tarea para las 18:00 se mostraba como «21:00».
                            // El servidor lee la hora sin zona como hora de
                            // Chile, así que ida y vuelta calzan. (02-10-2026)
                            value={(() => {
                                if (!data.venceAt) return '';
                                const f = new Date(data.venceAt);
                                if (Number.isNaN(f.getTime())) return '';
                                return new Date(f.getTime() - f.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
                            })()}
                            onChange={(e) => guardarCampo('venceAt', e.target.value || null)}
                            className="w-full bg-slate-50 border border-[#efe8dd] rounded-lg px-2 py-1 text-xs text-slate-700 outline-none focus:border-emerald-500"
                        />
                        <span className="flex flex-wrap gap-x-2.5 gap-y-1 mt-1">
                            {[[0, 'Hoy'], [1, 'Mañana'], [7, 'En 7 días']].map(([mas, texto]) => (
                                <button key={texto} type="button" onClick={() => guardarCampo('venceAt', `${diaChile(new Date(Date.now() + mas * 86400000))}T18:00`)} className="text-xs text-slate-500 hover:text-emerald-700">{texto}</button>
                            ))}
                            {data.venceAt && <button type="button" onClick={() => guardarCampo('venceAt', null)} className="text-xs text-slate-500 hover:text-red-600">Quitar</button>}
                            {estaAtrasada(data) && <b className="text-xs font-medium text-red-600">Venció {cuandoTexto(data.venceAt)}</b>}
                        </span>
                    </div>
                    {/* COLABORADORES · editables.
                        Antes esto era texto plano: se fijaban al crear la tarea y
                        no había ninguna pantalla donde cambiarlos. Si te olvidabas
                        de alguien, la única salida era rehacer la tarea. */}
                    <div className="col-span-2">
                        <span className="text-xs text-slate-400 block mb-0.5">Colaboradores</span>
                        <SelectorPersonas
                            usuarios={usuarios}
                            valor={(data.colaboradores || []).map(c => c.id)}
                            excluir={data.responsableId ? [data.responsableId] : []}
                            placeholder="Sin colaboradores"
                            onChange={(ids) => guardarColaboradores(ids)}
                        />
                    </div>
                </div>
                {/* DESCRIPCIÓN · editable, y también en las subtareas.
                    Antes solo se mostraba si ya tenía texto, así que una subtarea
                    nacida solo con título no había forma de describirla nunca. */}
                <div>
                    <span className="text-xs text-slate-400 block mb-1">Descripción</span>
                    {/* Crece con lo escrito hasta un tope, y las imágenes se
                        dibujan DENTRO del texto y no en un bloque aparte más
                        abajo. Ver CampoDescripcion. */}
                    <CampoDescripcion
                        idCampo={data.id}
                        valor={data.descripcion || ''}
                        hayImagenes={tieneImagenes(data.descripcion)}
                        onGuardar={guardarDescripcion}
                        vista={<TextoConImagenes texto={data.descripcion} onVer={setVerArchivo}
                                   className="text-xs text-slate-700" />}
                    />
                </div>

                {/* EL PROYECTO · se puede cambiar desde acá (11-09-2026).
                    Antes solo se elegía AL CREAR la tarea: una vez guardada no
                    había forma de moverla ni de sacarla. Es el mismo patrón que
                    tenía `responsable_id` —columna viva, sin forma de
                    escribirla— y por eso había 115 subtareas sin proyecto.

                    Al cambiarlo, las subtareas se van con ella: una subtarea en
                    otro proyecto que su madre no significa nada. */}
                <div>
                    <span className="text-xs text-slate-400 block mb-1">Proyecto</span>
                    <select
                        value={data.proyectoId || ''}
                        onChange={(e) => {
                            const v = e.target.value || null;
                            guardarCampo('proyectoId', v);
                            const n = data.subtareasTotal || 0;
                            toast({
                                title: v
                                    ? `Movida a ${proyectos.find(p => p.id === v)?.nombre || 'el proyecto'}`
                                    : 'Sacada del proyecto',
                                description: n ? `Sus ${n} subtarea${n !== 1 ? 's' : ''} se ${n !== 1 ? 'movieron' : 'movió'} también.` : undefined,
                            });
                        }}
                        className="w-full bg-slate-50 border border-[#efe8dd] rounded-lg px-2 py-1.5 text-xs text-slate-900 cursor-pointer hover:border-slate-400">
                        <option value="">Sin proyecto</option>
                        {/* EL PROYECTO ACTUAL SIEMPRE APARECE, aunque no seas
                            integrante (11-09-2026).

                            `listarProyectos` devuelve solo los proyectos de los
                            que uno es integrante —es la regla de visibilidad que
                            pidió esta misma tarea—. Pero si una tarea está en un
                            proyecto donde no estás, el selector no lo traería y
                            se vería «Sin proyecto» sobre una tarea que sí lo
                            tiene: al tocar cualquier otra cosa, la sacaría de su
                            proyecto sin querer.

                            Se agrega solo el suyo, sin abrir los demás. */}
                        {data.proyectoId && !proyectos.some(p => p.id === data.proyectoId) && (
                            <option value={data.proyectoId}>
                                {data.proyectoNombre || 'Su proyecto actual'}
                            </option>
                        )}
                        {proyectos.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                    </select>
                </div>

                {/* QUIÉN LA VE · solo aplica si está dentro de un proyecto. */}
                {data.proyectoId && (
                    <div>
                        <span className="text-xs text-slate-400 block mb-1">¿Quién la ve?</span>
                        <div className="flex gap-1.5">
                            {[
                                ['proyecto', 'Todo el proyecto'],
                                ['privada', 'Solo los involucrados'],
                            ].map(([v, label]) => (
                                <button key={v} onClick={() => guardarCampo('visibilidad', v)}
                                    className={`flex-1 text-xs font-bold px-2 py-1.5 rounded-lg border transition-colors ${(data.visibilidad || 'proyecto') === v ? 'bg-slate-900 border-slate-900 text-white' : 'bg-slate-50 border-[#efe8dd] text-slate-500 hover:text-slate-900'}`}>
                                    {label}
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                {/* Subtareas · hasta DOS niveles.
                    El equipo pidió poder crear subtareas dentro de subtareas
                    («CREAR SUB TAREAS EN LAS SUBTAREAS»). Antes el tope era uno.
                    Dos alcanza para desglosar un trabajo sin que la pantalla se
                    vuelva un árbol ilegible; el tercero lo rechaza el servidor. */}
                {data.puedeTenerSubtareas !== false && (
                <div>
                    {/* EL FILTRO «ACTIVAS» TAMBIÉN MANDA ACÁ DENTRO.
                        La lista de afuera respeta el filtro, pero esta lista de
                        subtareas mostraba TODAS siempre: con el filtro puesto en
                        «Activas» seguían viéndose las finalizadas, que es lo que
                        se reportó. Ahora se ocultan y se dice cuántas hay, con un
                        interruptor para verlas cuando se quiera. */}
                    <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
                            <ListChecks size={13} /> Subtareas ({subsListas}/{subsCuentan})
                        </span>
                        {subsHechas > 0 && (
                            <button type="button" onClick={() => setVerSubsHechas(v => !v)}
                                title={verSubsHechas ? 'Ocultar las cerradas' : 'Mostrar las cerradas'}
                                className="text-xs font-semibold text-slate-400 hover:text-slate-700">
                                {verSubsHechas
                                    ? 'Ocultar cerradas'
                                    : `Ver ${subsHechas} cerrada${subsHechas > 1 ? 's' : ''}`}
                            </button>
                        )}
                    </div>
                    {/* Cada subtarea muestra lo mismo que se ve de una tarea en la
                        lista: quién responde, para cuándo, con qué prioridad y si
                        trae cosas dentro. Antes solo se veía el título, así que
                        había que abrirlas una por una para saber de qué iban. */}
                    <div className="space-y-0.5">
                        {subsVisibles.map(s => {
                            const vencida = estaAtrasada(s);
                            const hecha = s.estado === 'completada';
                            return (
                            <div key={s.id}
                                // Las completadas NO se arrastran: van abajo por
                                // definición, y moverlas entre las pendientes
                                // daría un orden que no se puede mostrar.
                                draggable={!hecha}
                                onDragStart={(e) => {
                                    // El id viaja en el `dataTransfer`, no solo en
                                    // el estado de React: `dragover` necesita saber
                                    // AL INSTANTE si lo que se arrastra es una
                                    // subtarea, y el estado todavía no se propagó.
                                    e.dataTransfer.effectAllowed = 'move';
                                    try { e.dataTransfer.setData('text/subtarea', s.id); } catch { /* Safari viejo */ }
                                    subArrastradaRef.current = s.id;
                                    setSubArrastrada(s.id);
                                }}
                                onDragEnd={() => {
                                    subArrastradaRef.current = null;
                                    setSubArrastrada(null);
                                    setEncima(null);
                                }}
                                onDragOver={(e) => {
                                    // SE MIRA EL REF, NO EL ESTADO (11-09-2026).
                                    //
                                    // Con `subArrastrada` —estado de React— el primer
                                    // `dragover` salía por este `return` antes de
                                    // llamar a preventDefault, porque el estado aún
                                    // no se había propagado. Sin ese preventDefault
                                    // el navegador NO deja soltar, así que el `drop`
                                    // no llegaba nunca y el arrastre no hacía nada,
                                    // sin ningún error a la vista.
                                    if (hecha || !subArrastradaRef.current) return;
                                    e.preventDefault();
                                    e.dataTransfer.dropEffect = 'move';
                                    if (encima !== s.id) setEncima(s.id);
                                }}
                                onDrop={(e) => {
                                    // `stopPropagation` además del preventDefault:
                                    // el panel de arriba también escucha `drop`
                                    // —para los adjuntos— y sin esto recibiría el
                                    // de la subtarea.
                                    e.preventDefault();
                                    e.stopPropagation();
                                    soltar(s.id);
                                }}
                                className={`flex items-start gap-2 group rounded-lg px-1.5 py-1 hover:bg-slate-50 transition-colors ${
                                    subArrastrada === s.id ? 'opacity-40' : ''} ${
                                    encima === s.id && subArrastrada && subArrastrada !== s.id
                                        ? 'border-t-2 border-emerald-500' : 'border-t-2 border-transparent'} ${
                                    !hecha ? 'cursor-grab active:cursor-grabbing' : ''}`}>
                                {/* La prioridad, MISMA barra que en la lista y no una
                                    pastilla al otro extremo de la fila. Con 225
                                    subtareas colgando de una sola tarea, esa columna
                                    de pastillas rojas «CRÍTICA» era lo primero que se
                                    veía del panel, por encima de los títulos. Acá se
                                    lee igual de rápido recorriendo el borde, y no
                                    compite con nada. */}
                                <span className={`w-[3px] self-stretch min-h-[16px] rounded-full shrink-0 ${
                                    hecha ? 'bg-transparent' : (PRIO_BARRA[s.prioridad] || PRIO_BARRA.media)}`}
                                    title={`Prioridad ${s.prioridad || 'media'}`} />
                                <button onClick={() => toggleSub(s)} className="shrink-0 mt-0.5" title={hecha ? 'Reabrir' : 'Finalizar'}>
                                    {hecha ? <CheckCircle2 size={15} className="text-emerald-500" /> : <Circle size={15} className="text-slate-300 hover:text-emerald-500" />}
                                </button>
                                <div className="min-w-0 flex-1">
                                    <button
                                        onClick={() => onAbrir?.(s.id)}
                                        title="Abrir la subtarea"
                                        className={`text-xs text-left block w-full truncate hover:text-emerald-600 hover:underline underline-offset-2 ${hecha ? 'text-slate-400 line-through' : 'text-slate-700'}`}
                                    >
                                        {s.titulo}
                                    </button>
                                    {/* La segunda línea solo aparece si hay algo que
                                        contar; una subtarea recién creada no arrastra
                                        una fila de guiones vacíos. */}
                                    {(s.responsableNombre || s.venceAt || s.subtareasTotal > 0 || s.comentarios > 0 || s.adjuntos > 0 || s.descripcion) && (
                                        <div className="flex items-center gap-2 flex-wrap mt-0.5">
                                            {s.responsableNombre && (
                                                <span className="text-xs text-slate-500 flex items-center gap-0.5"><User size={9} /> {s.responsableNombre}</span>
                                            )}
                                            {s.venceAt && (
                                                <span className={`text-xs font-bold flex items-center gap-0.5 ${vencida ? 'text-red-600' : 'text-slate-500'}`}>
                                                    <Calendar size={9} /> {fechaCorta(s.venceAt)}
                                                </span>
                                            )}
                                            {s.subtareasTotal > 0 && (
                                                <span className="text-xs text-slate-500 flex items-center gap-0.5"><ListChecks size={9} /> {s.subtareasHechas}/{s.subtareasTotal}</span>
                                            )}
                                            {s.comentarios > 0 && (
                                                <span className="text-xs text-slate-500 flex items-center gap-0.5"><MessageSquare size={9} /> {s.comentarios}</span>
                                            )}
                                            {s.adjuntos > 0 && (
                                                <span className="text-xs text-slate-500 flex items-center gap-0.5"><Paperclip size={9} /> {s.adjuntos}</span>
                                            )}
                                            {s.descripcion && (
                                                <span className="text-xs text-slate-400 italic truncate max-w-[9rem]" title={s.descripcion}>{s.descripcion}</span>
                                            )}
                                        </div>
                                    )}
                                </div>
                                <button onClick={() => delSub(s)} title="Eliminar la subtarea" className="text-slate-300 hover:text-red-500 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 shrink-0 mt-0.5"><Trash2 size={12} /></button>
                            </div>
                            );
                        })}
                    </div>
                    <div className="flex gap-2 mt-2">
                        <input value={nuevaSub} onChange={(e) => setNuevaSub(e.target.value)} disabled={creandoSub}
                            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addSub(); } }}
                            placeholder="Nueva subtarea..." className="flex-1 bg-slate-50 border border-[#efe8dd] rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-emerald-500 disabled:opacity-60" />
                        <button onClick={addSub} disabled={creandoSub || !nuevaSub.trim()} className="bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-600 rounded-lg px-2.5">
                            {creandoSub ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                        </button>
                    </div>
                </div>
                )}

                {/* Archivos (binario en la base) */}
                <div>
                    <div className="flex items-center justify-between gap-2 mb-2">
                        <span className="text-xs font-medium text-slate-500 flex items-center gap-1.5"><Paperclip size={13} /> Archivos ({adjs.length})</span>
                        {/* Cuánto lleva ocupado de su cupo. Se avisa en amarillo
                            cuando queda poco, para que nadie se entere recién al
                            intentar subir. */}
                        {adjs.length > 0 && (
                            <span className={`text-xs font-bold ${limites.usado > limites.porTarea * 0.8 ? 'text-amber-600' : 'text-slate-400'}`}>
                                {kb(limites.usado)} de {kb(limites.porTarea)}
                            </span>
                        )}
                    </div>
                    <div className="space-y-1 mb-2">
                        {adjs.map(a => (
                            <div key={a.id} className="flex items-center gap-2 bg-slate-50 border border-[#efe8dd] rounded-lg px-2.5 py-1.5 group">
                                {esImagen(a)
                                    ? <ImagenAdjunta adjunto={a} onVer={setVerArchivo} />
                                    : <button type="button" onClick={() => abrirPrevia(a)} title="Vista previa"
                                        className="shrink-0 text-slate-400 hover:text-emerald-600"><Paperclip size={13} /></button>}
                                {/* El nombre también abre la previa: apuntarle al clip de
                                    13 píxeles es más puntería de la que corresponde. */}
                                <button type="button" onClick={() => abrirPrevia(a)}
                                    className="min-w-0 flex-1 text-left" title="Vista previa">
                                    <p className="text-xs font-bold text-slate-700 truncate hover:text-emerald-700">{a.nombre}</p>
                                    <p className="text-xs text-slate-400">{kb(a.tamano)} · {a.autor}</p>
                                </button>
                                <button onClick={() => descargar(a)} title="Descargar" className="text-slate-400 hover:text-emerald-600 shrink-0"><Download size={13} /></button>
                                <button onClick={() => delAdj(a)} title="Eliminar" className="text-slate-300 hover:text-red-500 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 shrink-0"><Trash2 size={12} /></button>
                            </div>
                        ))}
                        {adjs.length === 0 && <p className="text-xs text-slate-400 italic">Sin archivos adjuntos.</p>}
                    </div>
                    <input ref={fileRef} type="file" className="hidden" onChange={subirArchivo} />
                    <button onClick={() => fileRef.current?.click()} disabled={subiendo}
                        className="w-full flex items-center justify-center gap-1.5 border border-dashed border-[#e5ddd0] hover:border-emerald-500/50 rounded-lg py-2 text-xs font-semibold text-slate-500 hover:text-emerald-700">
                        {subiendo ? <Loader2 size={13} className="animate-spin" /> : <Paperclip size={13} />} Adjuntar archivo (máx. {kb(limites.porArchivo)})
                    </button>
                </div>

                {/* Vinculos con otras tareas. No cierran nada solos: ver
                    components/tareas/VinculosTarea.jsx */}
                <VinculosTarea sessionId={getSessionId()} tareaId={tareaId} onCambio={cargar} />
                <MoverTarea sessionId={getSessionId()} tarea={data} onMovida={() => { cargar(); onChanged(); }} />
                <Historial filas={historial} />

                {/* Comentarios */}
                <div>
                    <span className="text-xs font-medium text-slate-500 flex items-center gap-1.5 mb-2"><MessageSquare size={13} /> Comentarios ({coms.length})</span>
                    <div className="space-y-2 mb-2">
                        {coms.map(c => (
                            <div key={c.id} className="bg-slate-50 border border-[#efe8dd] rounded-lg p-2 group">
                                <div className="flex items-center gap-1.5 mb-0.5">
                                    <span className="text-xs font-semibold text-slate-600">{c.autor}</span>
                                    <span className="text-xs text-slate-400">· {c.fecha}</span>
                                    <button onClick={() => delCom(c)} aria-label="Eliminar el comentario" className="ml-auto text-slate-300 hover:text-red-500 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100"><Trash2 size={11} /></button>
                                </div>
                                <TextoConImagenes texto={c.texto} onVer={setVerArchivo}
                                    className="text-xs text-slate-700" />
                            </div>
                        ))}
                        {coms.length === 0 && <p className="text-xs text-slate-400 italic">Aún no hay comentarios.</p>}
                    </div>
                    <div className="flex gap-2 items-end">
                        {/* Los comentarios promedian 560 letras y se escribían por una
                            rendija de una línea. Crece hasta ocho. */}
                        <textarea value={nuevoCom} onChange={(e) => setNuevoCom(e.target.value)} disabled={enviandoCom}
                            data-imagen-inline="comentario" maxLength={10000} aria-label="Escribe un comentario"
                            rows={Math.min(8, Math.max(2, nuevoCom.split('\n').length, Math.ceil(nuevoCom.length / 70)))}
                            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); addCom(); } }}
                            placeholder="Escribe un comentario. Enter lo envía, Mayús + Enter baja de línea, Ctrl + V pega una imagen."
                            className="flex-1 min-w-0 resize-none bg-slate-50 border border-[#efe8dd] rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-emerald-500 disabled:opacity-60" />
                        <button onClick={addCom} disabled={enviandoCom || !nuevoCom.trim()} aria-label="Enviar el comentario" className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg px-2.5 h-8">
                            {enviandoCom ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                        </button>
                    </div>
                </div>
            </div>

            {/* Visor a tamaño completo (clic afuera o en Cerrar para salir).
                Antes solo dibujaba imágenes; un PDF adjunto había que bajarlo al
                computador y abrirlo aparte para saber qué decía. */}
            {verArchivo && (
                <div className="fixed inset-0 z-[130] bg-black/80 flex items-center justify-center p-6"
                     onClick={() => cerrarVisor()}>
                    <div className="w-full max-w-4xl max-h-[90dvh] flex flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
                        {/^image\//i.test(verArchivo.mime || '') || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(verArchivo.nombre || '') ? (
                            <img src={verArchivo.url} alt={verArchivo.nombre}
                                 className="max-w-full max-h-[80dvh] rounded-lg object-contain shadow-2xl" />
                        ) : /pdf/i.test(verArchivo.mime || '') || /\.pdf$/i.test(verArchivo.nombre || '') ? (
                            <iframe src={verArchivo.url} title={verArchivo.nombre}
                                    className="w-full h-[80dvh] rounded-lg bg-white shadow-2xl" />
                        ) : (
                            // Word, Excel y demás no los dibuja el navegador. Se
                            // dice claro en vez de mostrar un recuadro en blanco.
                            <div className="bg-white rounded-lg p-8 flex flex-col items-center gap-3 max-w-sm text-center">
                                <Paperclip size={28} className="text-slate-400" />
                                <p className="text-xs text-slate-600">
                                    Este tipo de archivo no se puede previsualizar en el navegador.
                                </p>
                                <a href={verArchivo.url} download={verArchivo.nombre}
                                   className="bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5">
                                    <Download size={13} /> Descargar
                                </a>
                            </div>
                        )}
                        <div className="flex items-center gap-4">
                            <span className="text-white/90 text-xs font-semibold truncate max-w-[60vw]">{verArchivo.nombre}</span>
                            <button onClick={() => cerrarVisor()}
                                    className="text-white/70 hover:text-white text-xs font-semibold">
                                Cerrar ✕
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

// ---------------------------------------------------------------
// Panel principal
// ---------------------------------------------------------------
// `modo` es la sección que lo monta: 'todas' | 'mias' | 'equipo'. Antes el panel
// traía un interruptor Mías/Equipo adentro; ahora la sección ya decidió el
// alcance y volver a preguntarlo dentro solo confunde (y permitía quedar en
// "Equipo" dentro de "Mis tareas").
// ============================================================================
// LA REJILLA DE LA LISTA · una sola definicion para el encabezado y las filas
// ----------------------------------------------------------------------------
// Antes cada fila era un `flex` de dos lineas y nada quedaba alineado entre una
// fila y la siguiente, asi que la lista no se podia recorrer con la mirada.
// Ahora es una tabla: columnas fijas y una fila por tarea.
//
// COLUMNAS QUE SE COLAPSAN SOLAS
// Si TODAS las filas visibles tienen el mismo proyecto —o el mismo
// responsable— esa columna no informa nada: repite el mismo texto hacia abajo
// gastando 148 px de ancho que el titulo si necesita. Cuando pasa, la columna
// se quita y el valor se muestra UNA vez encima de la lista.
//
// Por eso hay cuatro plantillas y no una. No se pueden armar al vuelo con
// `grid-cols-[${n}px]`: Tailwind solo compila las clases que ve escritas en el
// archivo, asi que una clase construida en tiempo de ejecucion no existiria en
// el CSS. (Es la misma trampa que ya esta anotada en ArbolTareas con la
// sangria.) Escritas a mano, las cuatro existen.
//
//   base  · terminar · titulo ................ acciones
//   md    · + responsable + vence
//   lg    · + estado
//   xl    · + proyecto
// ============================================================================
// LA COLUMNA DE RESPONSABLE SON 64 px, NO 140.
// Antes llevaba la inicial Y el nombre escrito, y ese nombre se repetía idéntico
// hacia abajo —«Administrador master» cien veces— gastando 140 px que el título
// sí necesita. Ahora es solo la inicial, con el nombre en una burbuja al posarse
// encima: la misma información, sin el ruido. Los 76 px liberados se los queda
// el título, que es lo que uno viene a leer.
const REJILLAS = {
    // con proyecto · con responsable
    'PR': [
        'grid-cols-[34px_minmax(0,1fr)_46px]',
        'md:grid-cols-[34px_minmax(0,1fr)_64px_78px_46px]',
        'lg:grid-cols-[34px_minmax(0,1fr)_64px_78px_100px_46px]',
        'xl:grid-cols-[34px_minmax(0,1fr)_148px_64px_78px_100px_46px]',
    ],
    // sin proyecto · con responsable
    'R': [
        'grid-cols-[34px_minmax(0,1fr)_46px]',
        'md:grid-cols-[34px_minmax(0,1fr)_64px_78px_46px]',
        'lg:grid-cols-[34px_minmax(0,1fr)_64px_78px_100px_46px]',
        'xl:grid-cols-[34px_minmax(0,1fr)_64px_78px_100px_46px]',
    ],
    // con proyecto · sin responsable
    'P': [
        'grid-cols-[34px_minmax(0,1fr)_46px]',
        'md:grid-cols-[34px_minmax(0,1fr)_78px_46px]',
        'lg:grid-cols-[34px_minmax(0,1fr)_78px_100px_46px]',
        'xl:grid-cols-[34px_minmax(0,1fr)_148px_78px_100px_46px]',
    ],
    // sin proyecto · sin responsable
    '': [
        'grid-cols-[34px_minmax(0,1fr)_46px]',
        'md:grid-cols-[34px_minmax(0,1fr)_78px_46px]',
        'lg:grid-cols-[34px_minmax(0,1fr)_78px_100px_46px]',
        'xl:grid-cols-[34px_minmax(0,1fr)_78px_100px_46px]',
    ],
};
// CON UNA TAREA ABIERTA LA LISTA MIDE UN TERCIO, Y ES OTRA REJILLA.
// Las siete columnas de arriba necesitan ~700 px. Metidas en 500 px se montan
// unas sobre otras —el nombre encima del proyecto, el contador encima del punto
// de color— que es exactamente lo que se veía. Acá quedan solo las cuatro que
// sirven para elegir a qué tarea saltar: marcar, título, quién y estado.
const REJILLA_ANGOSTA = 'grid items-center gap-x-2 grid-cols-[28px_minmax(0,1fr)_36px_70px_32px]';

const rejilla = (verProy, verResp, angosta) =>
    angosta
        ? REJILLA_ANGOSTA
        : ['grid items-center gap-x-3', ...REJILLAS[(verProy ? 'P' : '') + (verResp ? 'R' : '')]].join(' ');

// Un valor que se repite en TODAS las filas no es informacion, es ruido.
// Devuelve ese valor cuando todas coinciden; null cuando hay variedad (o
// cuando hay una sola fila, donde colapsar no ahorra nada y solo confunde).
const valorUnico = (lista, campo) => {
    if (lista.length < 2) return null;
    const primero = lista[0]?.[campo];
    if (!primero) return null;
    return lista.every(t => t[campo] === primero) ? primero : null;
};

// Los títulos de columna ordenan. Otro clic vuelve al orden normal.
const TituloColumna = ({ campo, orden, onOrden, className, title, children }) => (
    <button type="button" onClick={() => onOrden(orden === campo ? '' : campo)} aria-pressed={orden === campo}
        title={title || (orden === campo ? 'Volver al orden normal' : `Ordenar: ${ORDENES[campo].toLowerCase()}`)}
        className={`${className} text-left hover:text-slate-700 ${orden === campo ? 'text-emerald-700' : ''}`}>
        {children}{orden === campo && <ArrowDown size={10} className="inline ml-0.5 -mt-0.5" />}
    </button>
);

const EncabezadoLista = ({ verProy, verResp, angosta, orden, onOrden }) => {
    const th = 'text-xs font-semibold text-slate-400';
    // `angosta` = hay una tarea abierta y la lista quedó en un tercio de la
    // pantalla. Las clases `xl:`/`lg:`/`md:` miran el ancho de la VENTANA, no el
    // del contenedor: en un monitor grande Tailwind las mostraba todas aunque la
    // lista midiera 500 px, y las columnas se montaban unas sobre otras. Con la
    // lista angosta se ocultan de verdad —proyecto y vence— y quedan las tres
    // que se necesitan para elegir a cuál saltar.
    const ocultaProy = angosta ? 'hidden' : 'hidden xl:block';
    const ocultaVence = angosta ? 'hidden' : 'hidden md:block';
    return (
        <div className={`${rejilla(verProy, verResp, angosta)} px-4 py-2 border-b border-[#efe8dd] bg-[#fbf9f6] sticky top-0 z-20`}>
            <span />
            <TituloColumna campo="titulo" orden={orden} onOrden={onOrden} className={th}>Tarea</TituloColumna>
            {verProy && <span className={`${ocultaProy} ${th}`}>Proyecto</span>}
            {/* «Resp.» y no «Responsable»: la columna son 64 px y el título
                completo se cortaría a la mitad. */}
            {verResp && <TituloColumna campo="responsable" orden={orden} onOrden={onOrden} className={`hidden md:block ${th}`}>Resp.</TituloColumna>}
            <TituloColumna campo="vence" orden={orden} onOrden={onOrden} className={`${ocultaVence} ${th}`}>Vence</TituloColumna>
            <span className={`hidden lg:block ${th}`}>Estado</span>
            <span />
        </div>
    );
};

const TareasPanel = ({ modo = 'todas' }) => {
    const [searchParams, setSearchParams] = useSearchParams();
    const [tareas, setTareas] = useState([]);
    const [proyectos, setProyectos] = useState([]);
    const [usuarios, setUsuarios] = useState([]);
    const [loading, setLoading] = useState(true);
    // ------------------------------------------------------------------
    // LOS FILTROS VIVEN EN LA DIRECCIÓN · 23-12-2026
    // ------------------------------------------------------------------
    // Antes estaban en la memoria de la pantalla: al recargar, o al volver
    // atrás, se perdían; y las tarjetas de Inicio no podían llevar a una lista
    // ya filtrada. Así el enlace se puede guardar, compartir y recargar.
    //
    // `poner` parte de un ref y no de `searchParams`: dos cambios en el mismo
    // instante (crear una tarea abre la nueva Y cierra el formulario) leían la
    // misma foto vieja y el segundo borraba al primero.
    const paramsRef = useRef(searchParams);
    paramsRef.current = searchParams;
    const montado = useRef(true);
    useEffect(() => { montado.current = true; return () => { montado.current = false; }; }, []);
    const poner = useCallback((cambios, { historia = false } = {}) => {
        if (!montado.current) return;
        const p = new URLSearchParams(paramsRef.current);
        for (const [k, v] of Object.entries(cambios)) if (v) p.set(k, v); else p.delete(k);
        paramsRef.current = p;
        setSearchParams(p, { replace: !historia });
    }, [setSearchParams]);
    const enUrl = (k) => searchParams.get(k) || '';

    // El proyecto elegido vive en la URL (`?proyecto=`) y no en el estado: así
    // "entrar a un proyecto" desde la pantalla de Proyectos es solo navegar, y
    // el enlace se puede compartir o recargar sin perder el filtro.
    const proyectoSel = searchParams.get('proyecto') || ''; // '' = todos
    const elegirProyecto = (id) => poner({ proyecto: id });
    // `?empresa=<id>` deja solo las tareas de ese cliente · 17-09-2026.
    // Lo usa el botón «Tareas» de la ficha del cliente, que antes llevaba a la
    // lista COMPLETA aunque dijera «las tareas pendientes con este cliente».
    // Va en la URL, como el proyecto, para que el enlace se pueda compartir.
    //
    // LA EMPRESA DE ARRIBA MANDA (10-12-2026). Pedido en la reunión: «arriba se
    // selecciona una empresa y deberían salir solo las cosas de esa empresa».
    // Sin `?empresa=` en la URL, la lista queda en la empresa del selector
    // global. Con «Todas las empresas» arriba no hay filtro. La ✕ del aviso deja
    // ver todas en esta pantalla sin cambiar el selector (Contabilidad, por
    // ejemplo, necesita una empresa elegida); al cambiar de empresa arriba
    // vuelve a filtrar. Con la principal no filtra: es la firma, ve todo
    // (regla en src/hooks/useEmpresaDeArriba.js).
    const alcanceArriba = useEmpresaDeArriba();
    const nombreArriba = alcanceArriba.nombre;
    const empresaUrl = searchParams.get('empresa') || '';
    const empresaSel = empresaUrl || alcanceArriba.empresaFiltro || '';
    const porEmpresaArriba = !empresaUrl && !!empresaSel;
    const quitarFiltroEmpresa = () => {
        if (empresaUrl) poner({ empresa: '' });
        if (alcanceArriba.puedeFiltrar) alcanceArriba.setVerTodas(true);
    };

    const [busq, setBusq] = useState(() => searchParams.get('q') || '');
    // `?tarea=<id>` abre esa tarea al entrar. Es lo que permite que un aviso de
    // la campana lleve a LA tarea del aviso y no a la lista completa: antes
    // dejaba en «todas» y había que buscarla a mano, que era justo lo que la
    // notificación venía a evitar.
    //
    // Sirve para cualquier tarea, incluidas las subtareas: el panel de detalle
    // pide sus propios datos por id, así que no necesita que esté en la lista.
    //
    // Abrir una tarea deja una entrada en el historial del navegador: en el
    // celular, «atrás» vuelve a la lista en vez de sacarte del módulo.
    const selId = searchParams.get('tarea') || null;
    const setSelId = useCallback((id) => poner({ tarea: id || '' }, { historia: Boolean(id) }), [poner]);
    const enLista = (k, validos) => (Object.hasOwn(validos, enUrl(k)) ? enUrl(k) : '');
    const foco = enLista('foco', FOCOS);
    const orden = enLista('orden', ORDENES);
    const filtroPrioridad = PRIORIDADES.includes(enUrl('prioridad')) ? enUrl('prioridad') : '';
    const setFiltroPrioridad = (v) => poner({ prioridad: v });
    const filtroResponsable = enUrl('responsable');
    const setFiltroResponsable = (v) => poner({ responsable: v });

    // CÓMO SE VEN LAS TAREAS · «VISUALIZACIÓN DE TAREAS»
    // Antes había una sola forma: una lista plana. Ahora son tres, y la elección
    // se recuerda entre visitas porque cada persona tiende a quedarse con una.
    //
    //   lista   · plana, solo las raíces
    //   tablero · por estado, se arrastra
    //   arbol   · la jerarquía completa, padres e hijos juntos
    const [vista, setVista] = useState(vistaGuardada);
    const cambiarVista = (v) => {
        setVista(v);
        try { localStorage.setItem(LLAVE_VISTA, v); } catch { /* modo privado */ }
    };
    // Cada vista tiene sus estados (ver ESTADOS_DE). Uno que no le corresponde
    // —por venir de otra vista o de un enlace viejo— cae al de partida.
    const estadosVista = ESTADOS_DE[vista];
    const estadoInicial = estadosVista[0][0];
    const filtroEstado = estadosVista.some(([v]) => v === enUrl('estado')) ? enUrl('estado') : estadoInicial;
    const setFiltroEstado = (v) => poner({ estado: v === estadoInicial ? '' : v });
    // Traer también las subtareas sueltas en la lista. Apagado por omisión —una
    // subtarea se ve dentro de su madre—. Un foco las trae siempre: lo atrasado
    // es casi todo subtareas.
    const conSubtareas = enUrl('subtareas') === '1';

    // El panel de filtros arranca cerrado: son seis controles que casi siempre
    // estan en su valor por omision, y tenerlos siempre a la vista costaba dos
    // filas de pantalla todos los dias por algo que se toca una vez por semana.
    const [panelFiltros, setPanelFiltros] = useState(false);

    // La columna de proyectos, ahora opcional y recordada. Ocupaba 180 px fijos
    // para tres lineas; el filtro por proyecto vive en el panel de filtros, y
    // administrarlos se hace en la seccion Proyectos, que es su lugar.
    const [verProyectos, setVerProyectos] = useState(() => {
        try { return localStorage.getItem('tareasVerProyectos') === '1'; } catch { return false; }
    });
    React.useEffect(() => {
        try { localStorage.setItem('tareasVerProyectos', verProyectos ? '1' : '0'); } catch { /* incognito */ }
    }, [verProyectos]);

    // ELEGIR VARIAS. null = apagado; si no, el conjunto de ids marcados.
    const [elegidas, setElegidas] = useState(null);
    const ultimaTocada = useRef(null);
    const cupo = useRef(POR_COLUMNA);
    const [porEstado, setPorEstado] = useState(null);

    // Agrupar la lista. '' = una sola lista corrida, como estaba.
    const [agrupar, setAgrupar] = useState('');
    const [total, setTotal] = useState(0);
    const [hayMas, setHayMas] = useState(false);
    const [cargandoMas, setCargandoMas] = useState(false);

    // La búsqueda ahora la resuelve el servidor, así que no se puede disparar
    // una consulta por cada tecla. Se espera a que la persona deje de escribir.
    const [busqAplicada, setBusqAplicada] = useState(() => busq.trim());
    useEffect(() => {
        const t = setTimeout(() => { setBusqAplicada(busq.trim()); if ((paramsRef.current.get('q') || '') !== busq.trim()) poner({ q: busq.trim() }); }, 350);
        return () => clearTimeout(t);
    }, [busq, poner]);

    // `?nueva=1` abre el formulario al entrar: es cómo el botón "+ Tarea" de la
    // pantalla Inicio llega hasta acá, sin duplicar el modal en cada pantalla.
    const [crear, setCrear] = useState(searchParams.get('nueva') === '1');
    const cerrarCrear = () => { setCrear(false); if (paramsRef.current.get('nueva')) poner({ nueva: '' }); };
    const cerrarDetalle = useCallback(() => poner({ tarea: '' }), [poner]);

    const [nuevoProy, setNuevoProy] = useState(false);
    const [proyNombre, setProyNombre] = useState('');
    const [creandoProy, setCreandoProy] = useState(false);

    // Todos los filtros viajan al servidor (RNF-TA-02). Antes se traía la lista
    // completa y se filtraba en el navegador: con pocas tareas da igual, con
    // dos mil el navegador se arrastra y además hay que esperar a que baje todo
    // para ver tres resultados.
    const filtros = useCallback((desplazamiento) => {
        // soloRaiz: las subtareas se ven dentro de su tarea, no sueltas en la lista.
        //
        // El ÁRBOL es la excepción: ahí las subtareas son el punto, así que se
        // piden todas. Y se piden de a más por página, porque un árbol al que le
        // falta la mitad de las ramas se dibuja mal: un hijo cuyo padre quedó en
        // la página siguiente aparecería suelto arriba, como si fuera una raíz.
        // FINALIZADAS es la otra excepción. Al terminar una subtarea desaparecía
        // de todas partes: de la lista no estaba nunca (por `soloRaiz`) y en
        // «Finalizadas» tampoco salía, así que lo que uno cerraba se esfumaba y
        // no había dónde revisar lo hecho. Ahí sí se muestran sueltas, con el
        // nombre de su tarea madre al lado para saber de dónde salieron.
        //
        // Y hay un tercer caso, que era un agujero: REABRIR una subtarea
        // finalizada la hacía desaparecer de todas partes. Estaba en
        // «Finalizadas» —la única lista que las muestra sueltas—, se marcaba
        // como activa, dejaba de calzar con ese filtro y ya no había dónde
        // entrar en ella: la lista normal las esconde por `soloRaiz`. Quedaba
        // viva pero inalcanzable salvo entrando a su tarea madre o al árbol.
        // Por eso el interruptor «Con subtareas», que las trae en cualquier
        // filtro cuando uno las anda buscando.
        const esArbol = vista === 'arbol';
        const verSubtareas = esArbol || foco || ['cerradas', 'en_proceso', 'en_revision'].includes(filtroEstado) || conSubtareas;
        const o = { ambito: modo };
        if (vista === 'tablero') o.porColumna = String(cupo.current);
        else { o.limite = String(esArbol ? POR_PAGINA_ARBOL : POR_PAGINA); o.desplazamiento = String(desplazamiento); }
        if (!verSubtareas) o.soloRaiz = '1';
        if (proyectoSel) o.proyectoId = proyectoSel;
        if (empresaSel) o.empresaId = empresaSel;
        if (foco) o.foco = foco;
        // El archivo es una vista aparte: o se ve lo vivo, o se ve lo archivado.
        if (filtroEstado === 'archivadas') o.archivadas = 'solo';
        else if (focoMandaEstado(foco)) { /* el foco ya dice en qué estado está */ }
        else if (filtroEstado === 'abiertas') o.ramas = 'abiertas';
        else if (filtroEstado !== 'todas') o.estado = filtroEstado;
        if (orden) o.orden = orden;
        if (filtroPrioridad) o.prioridad = filtroPrioridad;
        if (filtroResponsable) o.responsableId = filtroResponsable;
        if (busqAplicada) o.q = busqAplicada;
        return o;
    }, [vista, modo, proyectoSel, empresaSel, filtroEstado, filtroPrioridad, filtroResponsable, busqAplicada, conSubtareas, foco, orden]);

    // Al cambiar de filtro lo elegido deja de estar a la vista: se suelta, para
    // no cambiar después algo que ya no se ve.
    useEffect(() => { setElegidas((e) => (e ? new Set() : e)); cupo.current = POR_COLUMNA; }, [filtros]);

    // Cuántas filas hay cargadas ahora mismo. Va en un ref y no en el estado a
    // propósito: si `refrescar` dependiera de `tareas.length`, cambiaría en cada
    // carga y el efecto que lo dispara se llamaría solo, en bucle.
    const cargadas = useRef(0);

    // La última pedida manda. Cambiando rápido de filtro, una respuesta lenta del
    // anterior llegaba después y dejaba en pantalla la lista equivocada.
    const pedido = useRef(0);
    const [fallo, setFallo] = useState(false);
    const recibir = (t) => {
        setTareas(t.tareas || []); setTotal(t.total || 0); setHayMas(!!t.hayMas); setPorEstado(t.porEstado ? Object.fromEntries(t.porEstado.map(x => [x.estado, x.n])) : null);
        cargadas.current = (t.tareas || []).length;
    };

    const cargar = useCallback(async () => {
        const mio = ++pedido.current;
        setLoading(true); setFallo(false);
        try {
            const [tRes, pRes] = await Promise.all([
                listarTareasApi(getSessionId(), filtros(0)),
                listarProyectosApi(getSessionId()),
            ]);
            const t = await tRes.json(); const p = await pRes.json();
            if (mio !== pedido.current) return;
            if (!t.success) throw new Error(t.message);
            recibir(t);
            if (p.success) setProyectos(p.proyectos || []);
        } catch {
            // Una falla no es una lista vacía: decía «No hay tareas» sin conexión.
            if (mio === pedido.current) { setFallo(true); recibir({}); }
        } finally { if (mio === pedido.current) setLoading(false); }
    }, [filtros]);
    useEffect(() => { cargar(); }, [cargar]);

    // ------------------------------------------------------------------
    // REFRESCAR DESPUÉS DE TOCAR UNA TAREA · sin devolver la pantalla al inicio
    // ------------------------------------------------------------------
    // Cambiar el estado de una tarea llamaba a `cargar()`, y eso hacía DOS cosas
    // que no se pedían: encendía el spinner —que reemplaza la lista entera, así
    // que se pierde dónde estabas mirando— y volvía a pedir la PRIMERA página,
    // tirando a la basura todo lo que hubieras traído con «Ver más». Con 200
    // tareas, cerrar una te mandaba de vuelta al principio. Reportado el 25-08.
    //
    // Acá se pide de nuevo lo mismo que ya estaba cargado, en silencio: el
    // servidor sigue siendo el único que filtra y ordena —no se toca la lista a
    // mano en el navegador, que es como se desincronizan el contador y las
    // filas— pero la pantalla no parpadea ni se mueve.
    const refrescar = useCallback(async (limite = 0) => {
        const mio = ++pedido.current;
        try {
            const o = filtros(0);
            if (!o.porColumna) o.limite = String(Math.min(Math.max(cargadas.current, Number(o.limite), limite), 500));
            const r = await listarTareasApi(getSessionId(), o);
            const d = await r.json();
            if (d.success && mio === pedido.current) { recibir(d); setFallo(false); setLoading(false); return d.tareas || []; }
        } catch { /* se queda con lo que ya tenía */ }
        return null;
    }, [filtros]);

    // "Ver más" pide la página siguiente y la agrega al final, sin recargar lo
    // que la persona ya está mirando.
    const verMas = async () => {
        setCargandoMas(true);
        try {
            if (vista === 'tablero') { cupo.current = Math.min(200, cupo.current + POR_COLUMNA); await refrescar(); return; }
            const mio = pedido.current;
            const r = await listarTareasApi(getSessionId(), filtros(tareas.length));
            const d = await r.json();
            if (d.success && mio === pedido.current) {
                // Si mientras tanto alguien creó una, la página corre un lugar y una se repite.
                setTareas(prev => { const ya = new Set(prev.map(x => x.id)); const todas = [...prev, ...(d.tareas || []).filter(x => !ya.has(x.id))]; cargadas.current = todas.length; return todas; });
                setTotal(d.total || 0);
                setHayMas(!!d.hayMas);
            }
        } catch { /* se queda con lo que ya tenía */ } finally { setCargandoMas(false); }
    };

    const limpiarFiltros = () => {
        setBusq(''); setBusqAplicada(''); setAgrupar('');
        poner({ q: '', prioridad: '', responsable: '', estado: '', foco: '', orden: '', subtareas: '', proyecto: '', empresa: '' });
    };
    // La empresa de arriba no cuenta como filtro puesto: es el contexto de toda
    // la app, y «Limpiar filtros» no la quita (se quita con su propia ✕).
    const hayFiltros = !!(busqAplicada || filtroPrioridad || filtroResponsable || proyectoSel || empresaUrl || foco || filtroEstado !== estadoInicial);

    // Cuantos filtros hay puestos, para el numerito del boton. Sin esto,
    // esconder los filtros los haria invisibles: alguien deja el responsable
    // filtrado, cierra el panel, y al dia siguiente cree que faltan tareas.
    // El buscador y «Mirar» no cuentan: se ven puestos en su propia caja.
    const filtrosPuestos = [
        filtroPrioridad, filtroResponsable, proyectoSel, empresaUrl,
        filtroEstado !== estadoInicial ? filtroEstado : '',
        conSubtareas ? 'sub' : '', agrupar, orden,
    ].filter(Boolean).length;

    // ── ELEGIR VARIAS ───────────────────────────────────────────────
    const tocar = (t, e) => {
        const ids = lista.map(x => x.id);
        const desde = ids.indexOf(ultimaTocada.current); const hasta = ids.indexOf(t.id);
        setElegidas(prev => {
            const s = new Set(prev); const poner1 = !s.has(t.id);
            // Con Mayús se marca todo el tramo, como en cualquier planilla.
            const tramo = e?.shiftKey && desde >= 0 ? ids.slice(Math.min(desde, hasta), Math.max(desde, hasta) + 1) : [t.id];
            for (const x of tramo) if (poner1) { if (s.size < 200) s.add(x); } else s.delete(x);
            return s;
        });
        ultimaTocada.current = t.id;
    };
    const elegirTodas = async () => {
        if (elegidas.size && elegidas.size >= Math.min(lista.length, 200) && (!hayMas || elegidas.size >= 200)) { setElegidas(new Set()); return; }
        const todas = hayMas && lista.length < 200 ? await refrescar(200) : lista;
        if (todas) setElegidas(new Set(todas.slice(0, 200).map(x => x.id)));
    };
    const exportar = async () => {
        const o = filtros(0); delete o.porColumna; o.limite = '500'; o.desplazamiento = '0';
        try {
            const d = await (await listarTareasApi(getSessionId(), o)).json();
            if (!d.success) throw new Error(d.message);
            const url = URL.createObjectURL(new Blob([tareasACsv(d.tareas || [])], { type: 'text/csv;charset=utf-8' }));
            const a = document.createElement('a'); a.href = url; a.download = `tareas-${diaChile(new Date())}.csv`; a.click();
            setTimeout(() => URL.revokeObjectURL(url), 5000);
            toast({ title: `${d.tareas.length} tarea${d.tareas.length === 1 ? '' : 's'} en el archivo`, description: d.total > d.tareas.length ? `Hay ${d.total}: el archivo trae las primeras 500. Filtra para acotar.` : undefined });
        } catch (e) { toast({ variant: 'destructive', title: 'No se pudo exportar', description: e.message }); }
    };

    // «/» busca y «n» crea, salvo que se esté escribiendo.
    const buscador = useRef(null);
    useEffect(() => {
        const tecla = (e) => {
            if (e.ctrlKey || e.metaKey || e.altKey || document.activeElement?.closest?.('input, textarea, select, [contenteditable="true"]') || document.querySelector('.ventana, [role="dialog"]')) return;
            if (e.key === '/') { e.preventDefault(); buscador.current?.focus(); }
            if (e.key === 'n') { e.preventDefault(); setCrear(true); }
        };
        document.addEventListener('keydown', tecla);
        return () => document.removeEventListener('keydown', tecla);
    }, []);

    // Usuarios de la organización (responsable / colaboradores)
    useEffect(() => {
        (async () => {
            try { const r = await getCatalogosPersonasApi(getSessionId()); const d = await r.json(); if (d.success) setUsuarios(d.ejecutivos || []); } catch { /* */ }
        })();
    }, []);

    // Ya no se filtra acá: lo que llega del servidor es exactamente lo que se
    // muestra. Dejar un segundo filtro en el navegador solo servía para que los
    // dos se desincronizaran y el contador no calzara con la lista.
    const lista = tareas;

    // Las columnas que no informan nada porque todas las filas dicen lo mismo.
    // Se recalculan con la lista: al filtrar por un proyecto, esa columna pasa a
    // repetirse y se colapsa sola, que es justo cuando sobra.
    const proyectoComun = valorUnico(lista, 'proyectoNombre');
    const responsableComun = valorUnico(lista, 'responsableNombre');
    const verProy = !proyectoComun;
    const verResp = !responsableComun;
    // Con el detalle abierto la lista queda en un tercio de la pantalla: ahí no
    // caben las siete columnas y hay que mostrar menos, no apretarlas.
    const angosta = !!selId;
    const REJ = rejilla(verProy, verResp, angosta);


    // AGRUPAR · parte la misma lista en bloques con encabezado.
    // Se agrupa sobre lo que ya está en pantalla, no sobre el total: con la
    // lista paginada, decir "Proyecto X (3)" cuando el proyecto tiene 40 sería
    // mentir. Por eso el encabezado dice cuántas hay *acá*.
    const ORDEN_PRIO = { critica: 0, alta: 1, media: 2, baja: 3 };
    const grupos = React.useMemo(() => {
        if (!agrupar) return null;
        const mapa = new Map();
        for (const t of lista) {
            let clave, label, color = null;
            if (agrupar === 'proyecto') {
                clave = t.proyectoId || '_';
                label = t.proyectoNombre || 'Sin proyecto';
                color = t.proyectoColor || null;
            } else if (agrupar === 'responsable') {
                clave = t.responsableId || '_';
                label = t.responsableNombre || 'Sin responsable';
            } else {
                clave = t.prioridad || 'media';
                label = clave === 'critica' ? 'Crítica' : clave.charAt(0).toUpperCase() + clave.slice(1);
            }
            if (!mapa.has(clave)) mapa.set(clave, { clave, label, color, tareas: [] });
            mapa.get(clave).tareas.push(t);
        }
        const arr = [...mapa.values()];
        // Por prioridad manda la urgencia; en el resto, alfabético y "sin ..." al
        // final: un bloque llamado "Sin responsable" arriba de todo estorba.
        if (agrupar === 'prioridad') {
            arr.sort((a, b) => (ORDEN_PRIO[a.clave] ?? 9) - (ORDEN_PRIO[b.clave] ?? 9));
        } else {
            arr.sort((a, b) => (a.clave === '_') - (b.clave === '_') || a.label.localeCompare(b.label, 'es'));
        }
        return arr;
    }, [lista, agrupar]);

    // Mover una tarjeta de columna en el tablero. Se pinta al tiro y se manda
    // después; si el servidor rechaza, `refrescar()` deja la pantalla como la base.
    const moverEstado = async (t, estado) => {
        const anterior = t.estado || 'pendiente';
        setTareas(prev => prev.map(x => x.id === t.id ? { ...x, estado } : x));
        try {
            const r = await cambiarEstadoTarea(t.id, estado);
            const d = await r.json(); if (!d.success) throw new Error(d.message);
            // Soltar en «Finalizadas» es el único movimiento que saca la tarea de
            // circulación, así que es el único que ofrece volver atrás.
            if (estado === 'completada') avisarFinalizada(t.titulo, () => moverEstado(t, anterior));
            refrescar();
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo mover', description: e.message });
            refrescar();
        }
    };

    const eliminar = async (t, e) => {
        e.stopPropagation();
        if (!window.confirm(
            `¿Eliminar la tarea "${t.titulo}" y sus subtareas?\n\nEsto NO se puede deshacer.\nSi solo quieres sacarla de la lista, usa Archivar.`
        )) return;
        setTareas(prev => prev.filter(x => x.id !== t.id));
        if (selId === t.id) setSelId(null);
        try { await conExito(eliminarTareaApi(getSessionId(), t.id)); refrescar(); } catch { refrescar(); }
    };

    // Archivar y desarchivar (RF-TA-17). La tarea desaparece de la lista actual
    // porque el filtro no la incluye, no porque se haya borrado.
    const archivar = async (t, e) => {
        e.stopPropagation();
        const volver = !!t.archivada;
        setTareas(prev => prev.filter(x => x.id !== t.id));
        if (selId === t.id) setSelId(null);
        try {
            const r = await archivarTareaApi(getSessionId(), t.id, !volver);
            const d = await r.json(); if (!d.success) throw new Error(d.message);
            toast({
                title: volver ? 'Tarea recuperada' : 'Tarea archivada',
                description: volver
                    ? 'Volvió a la lista con el estado que tenía.'
                    : `Está en el filtro "Archivadas"${d.subtareas ? ` junto a sus ${d.subtareas} subtareas` : ''}.`,
            });
            refrescar();
        } catch (err) { toast({ variant: 'destructive', title: 'Error', description: err.message }); refrescar(); }
    };
    // Acá empezó el problema de los duplicados: sin candado, dos Enter seguidos
    // creaban dos proyectos iguales. La base ahora también lo impide.
    const crearProyecto = async () => {
        const nombre = proyNombre.trim();
        if (!nombre || creandoProy) return;
        setCreandoProy(true);
        setProyNombre('');
        try {
            const r = await crearProyectoApi(getSessionId(), { nombre });
            const d = await r.json(); if (!d.success) throw new Error(d.message);
            setNuevoProy(false); cargar();
        } catch (e) {
            setProyNombre(nombre);
            toast({ variant: 'destructive', title: 'No se pudo crear el proyecto', description: e.message });
        } finally { setCreandoProy(false); }
    };
    const borrarProyecto = async (p, e) => {
        e.stopPropagation();
        if (!window.confirm(`¿Eliminar el proyecto "${p.nombre}"? Sus tareas quedarán sin proyecto.`)) return;
        try { await conExito(eliminarProyectoApi(getSessionId(), p.id)); if (proyectoSel === p.id) elegirProyecto(''); cargar(); }
        catch { toast({ variant: 'destructive', title: 'Error' }); }
    };

    return (
        <div className="flex-1 min-h-0 flex flex-col gap-3 h-full">
            {/* ═══ BARRA ÚNICA ═══
                Antes eran dos grupos que se repartían el ancho y, al no caber,
                se envolvían en dos y tres filas de pastillas negras en
                mayúsculas: unos 140 px de adornos antes de la primera tarea.
                Ahora: vista, un botón de filtros que dice cuántos hay puestos,
                el buscador y crear. El resto se despliega solo si se pide. */}
            <div className="flex items-center gap-2 flex-wrap flex-shrink-0">
                {/* Vista. Control segmentado, no tres botones sueltos. */}
                <div className="flex bg-[#f6f3ee] rounded-lg p-0.5">
                    {[['lista', 'Lista', List], ['tablero', 'Tablero', Kanban], ['arbol', 'Árbol', Network]].map(([v, label, Icono]) => (
                        <button key={v} onClick={() => cambiarVista(v)} title={`Ver como ${label.toLowerCase()}`}
                            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[12px] font-semibold transition-colors ${
                                vista === v ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}>
                            <Icono size={12} /> {label}
                        </button>
                    ))}
                </div>

                {/* QUÉ MIRAR · los cortes que de verdad se usan para decidir qué
                    hacer. Son los mismos que cuenta Inicio. */}
                <select value={foco} onChange={(e) => poner({ foco: e.target.value })} aria-label="Qué mirar" data-testid="mirar"
                    className={`border rounded-lg px-2 py-1.5 text-[12px] font-semibold outline-none cursor-pointer max-w-[12.5rem] ${foco ? 'border-emerald-500/60 text-emerald-700 bg-emerald-50' : 'border-[#efe8dd] text-slate-600 bg-white hover:border-slate-300'}`}>
                    <option value="">Mirar: todo</option>
                    {Object.entries(FOCOS).map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                </select>

                {/* Filtros, con el número de los que están puestos. Es lo que
                    permite tenerlos guardados sin perder de vista que existen. */}
                <button onClick={() => setPanelFiltros(v => !v)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[12px] font-semibold transition-colors ${
                        panelFiltros || filtrosPuestos ? 'border-emerald-500/60 text-emerald-700 bg-emerald-50' : 'border-[#efe8dd] text-slate-600 bg-white hover:border-slate-300'}`}>
                    <SlidersHorizontal size={13} /> Filtros
                    {filtrosPuestos > 0 && (
                        <span className="bg-emerald-600 text-white rounded-full text-xs font-bold px-1.5 leading-4">{filtrosPuestos}</span>
                    )}
                </button>

                <div className="flex-1" />

                {vista === 'lista' && lista.length > 0 && (
                    <button onClick={() => setElegidas(e => (e ? null : new Set()))} aria-pressed={Boolean(elegidas)} title="Cambiar varias tareas a la vez"
                        className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium ${elegidas ? 'bg-emerald-50 text-emerald-700' : 'text-slate-500 hover:text-slate-900'}`}>
                        <CheckSquare size={13} /> <span className="hidden xl:inline">Elegir varias</span>
                    </button>
                )}
                {lista.length > 0 && (
                    <button onClick={exportar} title="Bajar a Excel lo que se está mirando" aria-label="Bajar a Excel"
                        className="hidden sm:flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-[12px] font-medium text-slate-500 hover:text-slate-900">
                        <Download size={13} />
                    </button>
                )}
                <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                    <input ref={buscador} value={busq} onChange={(e) => setBusq(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Escape') { setBusq(''); e.target.blur(); } }}
                        placeholder="Buscar…" title="Busca en el nombre, la descripción, los comentarios, la empresa, el proyecto y el responsable. Atajo: /"
                        className="w-40 lg:w-52 bg-white border border-[#efe8dd] rounded-lg pl-9 pr-3 py-1.5 text-[12px] outline-none focus:border-emerald-500" />
                </div>
                <button onClick={() => setCrear(true)}
                    className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg px-3 py-1.5 text-[12px] font-semibold">
                    <Plus size={14} /> Tarea
                </button>
            </div>

            {/* ═══ LOS FILTROS, DESPLEGADOS ═══ */}
            {panelFiltros && (
                <div className="flex items-center gap-2 flex-wrap flex-shrink-0 bg-white border border-[#efe8dd] rounded-xl px-3 py-2.5">
                    {/* Los estados de cada vista (ver ESTADOS_DE). El tablero no
                        ofrece ninguno: sus columnas ya son los estados. Con un
                        foco puesto tampoco, porque el foco ya lo dice. */}
                    {!focoMandaEstado(foco) && estadosVista.length > 1 && (
                        <span className="flex items-center gap-1 flex-wrap">
                            {estadosVista.map(([f, label]) => (
                                <button key={f} onClick={() => setFiltroEstado(f)} aria-pressed={filtroEstado === f}
                                    className={`px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors ${
                                        filtroEstado === f ? 'bg-slate-900 text-white' : 'bg-[#f6f3ee] text-slate-600 hover:text-slate-900'}`}>
                                    {label}
                                </button>
                            ))}
                        </span>
                    )}
                    {vista === 'arbol' && filtroEstado === 'abiertas' && !foco && (
                        <span className="text-xs text-slate-400">una madre cerrada se ve solo si le queda algo abierto</span>
                    )}

                    <span className="w-px h-5 bg-[#efe8dd]" />

                    <select value={proyectoSel} onChange={(e) => elegirProyecto(e.target.value)} aria-label="Filtrar por proyecto"
                        className={SEL}>
                        <option value="">Todos los proyectos</option>
                        {proyectos.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                    </select>
                    <select value={filtroPrioridad} onChange={(e) => setFiltroPrioridad(e.target.value)} title="Filtrar por prioridad"
                        className={`${SEL} capitalize`}>
                        <option value="">Toda prioridad</option>
                        {PRIORIDADES.map(p => <option key={p} value={p}>{p === 'critica' ? 'crítica' : p}</option>)}
                    </select>
                    <select value={filtroResponsable} onChange={(e) => setFiltroResponsable(e.target.value)} title="Filtrar por responsable"
                        className={`${SEL} max-w-[10rem]`}>
                        <option value="">Todo responsable</option>
                        {usuarios.map(u => <option key={u.id} value={u.id}>{u.nombre}</option>)}
                    </select>
                    <select value={orden} onChange={(e) => poner({ orden: e.target.value })} title="Ordenar" aria-label="Ordenar" className={`${SEL} max-w-[13rem]`}>
                        {Object.entries(ORDENES).map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                    </select>
                    {vista === 'lista' && (
                        <select value={agrupar} onChange={(e) => setAgrupar(e.target.value)} title="Agrupar la lista" className={SEL}>
                            <option value="">Sin agrupar</option>
                            <option value="proyecto">Agrupar: proyecto</option>
                            <option value="responsable">Agrupar: responsable</option>
                            <option value="prioridad">Agrupar: prioridad</option>
                        </select>
                    )}
                    {/* La lista muestra solo tareas madre. Esto saca a la luz las
                        subtareas sueltas, con el nombre de la suya al lado. */}
                    {vista !== 'arbol' && !foco && (
                        <button onClick={() => poner({ subtareas: conSubtareas ? '' : '1' })}
                            title="Mostrar también las subtareas sueltas, con el nombre de su tarea madre"
                            className={`px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors ${
                                conSubtareas ? 'bg-slate-900 text-white' : 'bg-[#f6f3ee] text-slate-600 hover:text-slate-900'}`}>
                            Con subtareas
                        </button>
                    )}

                    <div className="flex-1" />
                    <button onClick={() => setVerProyectos(v => !v)}
                        title="Mostrar u ocultar la columna de proyectos"
                        className="text-[12px] font-medium text-slate-500 hover:text-emerald-700 flex items-center gap-1.5">
                        <Folder size={13} /> {verProyectos ? 'Ocultar' : 'Ver'} proyectos
                    </button>
                </div>
            )}

            {/* Cuántas calzan con el filtro. El total lo cuenta el servidor, así
                que no miente cuando la lista está paginada. */}
            {!loading && (total > 0 || hayFiltros || empresaSel || (alcanceArriba.puedeFiltrar && alcanceArriba.verTodas)) && (
                <div className="flex items-center gap-2 flex-wrap text-xs text-slate-500 -mt-1 flex-shrink-0">
                    <span className="font-bold">
                        {fallo ? 'No se pudo traer la lista' : total === 0 ? 'Ninguna tarea calza con el filtro'
                            : `${lista.length} de ${total} ${total === 1 ? 'tarea' : 'tareas'}`}
                    </span>
                    {foco && <span>{FOCOS[foco]}, con subtareas</span>}
                    {/* Se entra acá desde la ficha de un cliente. Sin este aviso
                        uno ve una lista corta y cree que faltan tareas, sin
                        ninguna pista de que hay un filtro puesto. */}
                    {empresaSel && (
                        <span className="flex items-center gap-1.5 bg-sky-500/10 border border-sky-500/25 text-sky-700 rounded-lg px-2 py-0.5">
                            <span className="font-bold">{porEmpresaArriba ? `Solo ${nombreArriba}` : 'Solo las de un cliente'}</span>
                            <button onClick={quitarFiltroEmpresa}
                                    title="Ver las tareas de todas las empresas"
                                    className="font-semibold hover:text-sky-900">✕</button>
                        </span>
                    )}
                    {!empresaSel && alcanceArriba.puedeFiltrar && alcanceArriba.verTodas && (
                        <button onClick={() => alcanceArriba.setVerTodas(false)} className="text-sky-700 hover:text-sky-900">
                            Ver solo {nombreArriba}
                        </button>
                    )}
                    {hayFiltros && (
                        <button onClick={limpiarFiltros} className="text-emerald-600 hover:text-emerald-700 font-semibold text-xs">
                            Limpiar filtros
                        </button>
                    )}
                </div>
            )}

            {elegidas && vista === 'lista' && (
                <BarraLote sessionId={getSessionId()} ids={[...elegidas]} visibles={lista.length} total={total}
                    todasElegidas={elegidas.size > 0 && elegidas.size >= Math.min(200, hayMas ? total : lista.length)}
                    onElegirTodas={elegirTodas} onSalir={() => setElegidas(null)}
                    onListo={(limpiar) => { if (limpiar) setElegidas(new Set()); refrescar(); }}
                    usuarios={usuarios} proyectos={proyectos} archivadas={filtroEstado === 'archivadas'} />
            )}

            <div className="flex-1 min-h-0 flex gap-3 lg:gap-4">
                {/* PROYECTOS · se REPLIEGA cuando hay una tarea abierta.
                    Con el detalle abierto la pantalla queda en tres columnas y la
                    del medio —la lista— se apretaba tanto que los títulos se
                    cortaban. Los proyectos no dejan de servir por eso: se siguen
                    necesitando para cambiar de proyecto sin cerrar la tarea. Por
                    eso se replieg­a a una tira de puntos de color en vez de
                    esconderse: se ve dónde estás parado y se puede cambiar de un
                    clic, que es lo que pedía «manteniendo cierta visibilidad para
                    poder clickearlas de forma ágil». */}
                {selId ? (
                    <div className={`w-11 shrink-0 bg-white border border-[#efe8dd] rounded-2xl py-3 px-1.5 flex-col gap-1.5 overflow-y-auto items-center ${verProyectos ? 'hidden md:flex' : 'hidden'}`}>
                        <button onClick={() => elegirProyecto('')} title="Todas las tareas"
                            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                                !proyectoSel ? 'bg-emerald-500/10 text-emerald-700' : 'text-slate-400 hover:bg-slate-50'}`}>
                            <ListChecks size={14} />
                        </button>
                        {proyectos.map(p => (
                            <button key={p.id} onClick={() => elegirProyecto(p.id)} title={p.nombre}
                                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                                    proyectoSel === p.id ? 'bg-emerald-500/10 ring-1 ring-emerald-300' : 'hover:bg-slate-50'}`}>
                                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: p.color || '#199b4d' }} />
                            </button>
                        ))}
                    </div>
                ) : (
                <div className={`w-44 xl:w-52 shrink-0 bg-white border border-[#efe8dd] rounded-2xl p-3 flex-col gap-2 overflow-y-auto ${verProyectos ? 'hidden md:flex' : 'hidden'}`}>
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-slate-400 flex items-center gap-1"><Folder size={12} /> Proyectos</span>
                        <button onClick={() => setNuevoProy(v => !v)} className="text-slate-400 hover:text-emerald-600"><FolderPlus size={14} /></button>
                    </div>
                    {nuevoProy && (
                        <div className="flex gap-1">
                            <input value={proyNombre} onChange={(e) => setProyNombre(e.target.value)} disabled={creandoProy}
                                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); crearProyecto(); } }}
                                placeholder="Nombre..." className="flex-1 min-w-0 bg-slate-50 border border-[#efe8dd] rounded-lg px-2 py-1 text-xs outline-none focus:border-emerald-500 disabled:opacity-60" autoFocus />
                            <button onClick={crearProyecto} className="bg-emerald-600 text-white rounded-lg px-2"><Check size={12} /></button>
                        </div>
                    )}
                    <button onClick={() => elegirProyecto('')} className={`text-left px-2 py-1.5 rounded-lg text-xs font-bold ${!proyectoSel ? 'bg-emerald-500/10 text-emerald-700' : 'text-slate-600 hover:bg-slate-50'}`}>Todas las tareas</button>
                    {proyectos.map(p => (
                        <button key={p.id} onClick={() => elegirProyecto(p.id)} className={`text-left px-2 py-1.5 rounded-lg group ${proyectoSel === p.id ? 'bg-emerald-500/10' : 'hover:bg-slate-50'}`}>
                            <div className="flex items-center gap-1.5">
                                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: p.color || '#199b4d' }} />
                                <span className="text-xs font-bold text-slate-700 truncate flex-1">{p.nombre}</span>
                                <span onClick={(e) => borrarProyecto(p, e)} className="text-slate-300 hover:text-red-500 opacity-0 group-hover:opacity-100 cursor-pointer"><Trash2 size={11} /></span>
                            </div>
                            <div className="flex items-center gap-1.5 mt-1">
                                <div className="flex-1 h-1 bg-slate-100 rounded-full overflow-hidden"><div className="h-full bg-emerald-500" style={{ width: `${p.avance}%` }} /></div>
                                <span className="text-xs text-slate-400">{p.tareasHechas}/{p.tareasTotal}</span>
                            </div>
                        </button>
                    ))}
                    {proyectos.length === 0 && !nuevoProy && <p className="text-xs text-slate-400 italic">Sin proyectos aún.</p>}
                </div>
                )}

                {/* LISTA DE TAREAS · con una tarea abierta se va A LA DERECHA.
                    `order` lo hace sin mover el JSX: la tarea abierta queda al
                    centro —que es donde mira uno— y las demás del proyecto pasan
                    al costado, como se pidió. En pantallas chicas no hay tres
                    columnas, así que el orden no aplica y manda el flujo normal. */}
                {/* `basis` + `shrink-0` y NO `flex-1`: los dos juntos se pelean
                    —flex-1 fuerza a crecer e ignora el ancho— y las columnas
                    terminaban montadas unas sobre otras. Acá la lista tiene un
                    ancho fijo y el detalle se queda con lo que sobra. */}
                <div className={`min-h-0 bg-white border border-[#efe8dd] rounded-2xl flex flex-col overflow-hidden transition-all ${
                    selId ? 'hidden lg:flex lg:basis-[34%] lg:shrink-0 lg:order-3' : 'flex-1'}`}>
                    {/* El tablero desplaza en horizontal y maneja el alto de sus
                        columnas; la lista desplaza en vertical. Son dos modos de
                        scroll distintos, así que el contenedor cambia con la vista. */}
                    {/* Los encabezados solo en la LISTA: el tablero y el árbol
                        tienen su propia forma y unas columnas encima no
                        corresponderían a nada. */}
                    {!loading && lista.length > 0 && vista === 'lista' && (
                        <>
                            {/* Lo que TODAS comparten, dicho una vez. Sin esto,
                                colapsar la columna escondería el dato y la
                                pantalla parecería haber perdido información. */}
                            {(proyectoComun || responsableComun) && (
                                <div className="flex items-center gap-3 flex-wrap px-4 py-1.5 border-b border-[#efe8dd] bg-white text-xs text-slate-500">
                                    <span className="text-slate-400">Todas:</span>
                                    {proyectoComun && (
                                        <span className="flex items-center gap-1.5">
                                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />{proyectoComun}
                                        </span>
                                    )}
                                    {responsableComun && (
                                        <span className="flex items-center gap-1.5">
                                            <span className="w-4 h-4 rounded-full bg-slate-100 text-slate-600 text-xs font-bold flex items-center justify-center">
                                                {iniciales(responsableComun)}
                                            </span>{responsableComun}
                                        </span>
                                    )}
                                </div>
                            )}
                            <EncabezadoLista verProy={verProy} verResp={verResp} angosta={angosta} orden={orden} onOrden={(v) => poner({ orden: v })} />
                        </>
                    )}

                    <div className={`flex-1 min-h-0 ${vista === 'tablero' ? 'flex flex-col p-2 gap-2' : 'overflow-y-auto'}`}>
                        {loading ? (
                            <div className="flex items-center justify-center py-16 text-slate-400"><Loader2 className="animate-spin" /></div>
                        ) : lista.length === 0 ? (
                            <div className="flex flex-col items-center justify-center py-16 text-slate-400 text-sm gap-2 text-center px-6">
                                <ListChecks size={28} />
                                {fallo ? (
                                    <>
                                        <span>No se pudieron traer las tareas. Revisa tu conexión.</span>
                                        <button onClick={cargar} className="text-emerald-600 font-bold text-xs">Reintentar</button>
                                    </>
                                ) : hayFiltros ? (
                                    <>
                                        <span>Ninguna tarea calza con lo que buscaste.</span>
                                        <button onClick={limpiarFiltros} className="text-emerald-600 font-bold text-xs">Limpiar los filtros</button>
                                    </>
                                ) : filtroEstado === 'archivadas'
                                    ? <span>No hay tareas archivadas.</span>
                                    : <span>No hay tareas. Usa <span className="text-emerald-600 font-bold">+ Tarea</span>.</span>}
                            </div>
                        ) : vista === 'tablero' ? (
                            <TableroTareas tareas={lista} selId={selId} onAbrir={setSelId} onMover={moverEstado} totales={porEstado} />
                        ) : vista === 'arbol' ? (
                            <ArbolTareas tareas={lista} selId={selId} onAbrir={setSelId} />
                        ) : (grupos || [{ clave: '_todo', label: null, tareas: lista }]).map(g => (
                          <div key={g.clave}>
                            {g.label && (
                                <div className="sticky top-0 z-10 bg-[#faf7f2]/95 backdrop-blur-sm border-b border-[#efe8dd] px-4 py-1.5 flex items-center gap-2">
                                    {g.color && <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: g.color }} />}
                                    <span className="text-xs font-semibold text-slate-600">{g.label}</span>
                                    <span className="text-xs font-medium text-slate-400 tabular-nums">{g.tareas.length}</span>
                                </div>
                            )}
                            {g.tareas.map(t => {
                            const meta = ESTADO_META[t.estado] || ESTADO_META.pendiente;
                            const vencida = estaAtrasada(t);
                            const marcada = elegidas?.has(t.id);
                            return (
                                <div key={t.id} onClick={(e) => (elegidas ? tocar(t, e) : setSelId(t.id))} data-tarea={t.id}
                                    tabIndex={0} role="button" onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); if (elegidas) tocar(t, e); else setSelId(t.id); } }}
                                    className={`${REJ} px-4 py-2 border-b border-[#efe8dd] cursor-pointer hover:bg-slate-50 group focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-600 ${marcada ? 'bg-emerald-50 select-none' : selId === t.id ? 'bg-emerald-500/5' : ''}`}>

                                    {/* 1 · Prioridad (barra) + estado
                                           EL CÍRCULO NO FINALIZA. Era un botón
                                           de un clic, sin confirmación, pegado
                                           al borde de una fila clicable entera:
                                           el 27-08-2026 se cerraron varias
                                           tareas por accidente así. Ahora es un
                                           indicador y el clic abre la tarea —el
                                           estado se cambia adentro, que es un
                                           gesto que uno hace a propósito. */}
                                    <div className="flex items-center gap-2">
                                        <span className={`w-[3px] h-4 rounded-full shrink-0 ${PRIO_BARRA[t.prioridad] || PRIO_BARRA.media}`}
                                              title={`Prioridad ${t.prioridad}`} />
                                        {elegidas ? (marcada
                                            ? <CheckSquare size={16} className="text-emerald-600 shrink-0" />
                                            : <Square size={16} className="text-slate-300 shrink-0" />)
                                        : <span className="shrink-0" title={`${meta.label} · ábrela para cambiar el estado`}>
                                            {t.estado === 'completada'
                                                ? <CheckCircle2 size={15} className="text-emerald-500" />
                                                : <Circle size={15} className="text-slate-300 group-hover:text-slate-400" />}
                                        </span>}
                                    </div>

                                    {/* 2 · Título en UNA línea. La madre va DELANTE
                                           y no debajo: con 225 subtareas, media
                                           pantalla eran segundos renglones. */}
                                    <div className="min-w-0 flex items-center flex-wrap md:flex-nowrap gap-x-2">
                                        {t.padreTitulo && (
                                            <button
                                                onClick={(e) => { e.stopPropagation(); setSelId(t.parentId); }}
                                                title={`Abrir la tarea madre: ${t.padreTitulo}`}
                                                className="hidden sm:flex text-xs text-slate-400 hover:text-emerald-600 items-center gap-1 max-w-[8rem] shrink-0"
                                            >
                                                <span className="truncate">{t.padreTitulo}</span>
                                                <ChevronRight size={10} className="shrink-0" />
                                            </button>
                                        )}
                                        <span className={`text-[13px] font-semibold line-clamp-2 md:block md:truncate ${t.estado === 'completada' ? 'text-slate-400 line-through' : t.estado === 'cancelada' ? 'text-slate-400' : 'text-slate-900'}`} title={t.titulo}>{t.titulo}</span>
                                        {/* En el celular no hay columnas: quién, para cuándo y en
                                            qué está van en un segundo renglón. */}
                                        <span className="md:hidden order-last basis-full flex flex-wrap gap-x-2 text-xs text-slate-500">
                                            {t.padreTitulo && <span className="basis-full truncate text-slate-400">{t.padreTitulo}</span>}
                                            <span>{meta.label}</span>
                                            {t.responsableNombre && <span>{t.responsableNombre.split(' ')[0].toLowerCase().replace(/^./, c => c.toUpperCase())}</span>}
                                            {t.venceAt && <span className={vencida ? 'text-red-600 font-semibold' : ''}>{vencida ? 'venció' : 'vence'} {cuandoTexto(t.venceAt)}</span>}
                                        </span>
                                        {t.empresaNombre && !empresaSel && !angosta && <span className="hidden md:inline text-xs text-slate-500 truncate max-w-[10rem] shrink-0" title={t.empresaNombre}>{t.empresaNombre}</span>}
                                        {t.subtareasAtrasadas > 0 && <span className="text-xs text-red-600 shrink-0 whitespace-nowrap" title="Subtareas atrasadas">{t.subtareasAtrasadas} atrasada{t.subtareasAtrasadas === 1 ? '' : 's'}</span>}
                                        {t.subtareasTotal > 0 && (
                                            <span className="text-xs text-slate-400 flex items-center gap-0.5 shrink-0 tabular-nums" title="Subtareas">
                                                <ListChecks size={10} /> {t.subtareasHechas}/{t.subtareasTotal}
                                            </span>
                                        )}
                                        {t.comentarios > 0 && (
                                            <span className="text-xs text-slate-400 flex items-center gap-0.5 shrink-0 tabular-nums" title="Comentarios">
                                                <MessageSquare size={10} /> {t.comentarios}
                                            </span>
                                        )}
                                    </div>

                                    {/* 3 · Proyecto — solo si aporta, y nunca con la
                                           lista angosta: no cabe. */}
                                    {verProy && <span className={`${angosta ? 'hidden' : 'hidden xl:flex'} items-center gap-1.5 min-w-0`}>
                                        {t.proyectoNombre ? (
                                            <>
                                                <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: t.proyectoColor || '#199b4d' }} />
                                                <span className="text-xs text-slate-600 truncate">{t.proyectoNombre}</span>
                                            </>
                                        ) : <span className="text-slate-300 text-xs">—</span>}
                                    </span>}

                                    {/* 4 · Responsable — solo si aporta.
                                        Con la marca de COLABORAS al lado: en «Mis
                                        tareas» entra lo asignado y también donde
                                        uno colabora, pero la fila solo mostraba al
                                        responsable. Viendo el nombre de otro, la
                                        tarea parecía colada (bug del 26-08). */}
                                    {verResp && <span className={`${angosta ? 'flex' : 'hidden md:flex'} items-center gap-1.5 min-w-0`}>
                                        {/* SOLO LA INICIAL, EL NOMBRE EN LA BURBUJA.
                                            El nombre escrito gastaba 140 px por fila
                                            repitiendo «Administrador master» hacia
                                            abajo, y ese ancho lo necesita el título,
                                            que es lo que uno viene a leer. La burbuja
                                            aparece al posarse encima. */}
                                        {t.responsableNombre ? (
                                            <span className="relative group/resp flex items-center shrink-0">
                                                <span className="w-6 h-6 rounded-full bg-slate-100 text-slate-600 text-xs font-bold flex items-center justify-center shrink-0 cursor-default">
                                                    {iniciales(t.responsableNombre)}
                                                </span>
                                                {/* `pointer-events-none` para que la burbuja no se
                                                    coma el clic de la fila que tiene debajo. */}
                                                <span className="pointer-events-none absolute left-1/2 -translate-x-1/2 top-full mt-1 z-30 opacity-0 group-hover/resp:opacity-100 transition-opacity whitespace-nowrap bg-slate-900 text-white text-xs rounded-md px-2 py-1 shadow-lg">
                                                    {t.responsableNombre}
                                                </span>
                                            </span>
                                        ) : <span className="text-slate-300 text-xs">—</span>}
                                        {/* Un punto y no la palabra: la columna mide 64px y
                                            «COLABORAS» junto al avatar se montaba sobre la
                                            fecha de vencimiento. */}
                                        {soyColaborador(t) && (
                                            <span title="Colaboras en esta tarea"
                                                className="shrink-0 w-2 h-2 rounded-full bg-emerald-500">
                                                <span className="sr-only">colaboras</span>
                                            </span>
                                        )}
                                    </span>}

                                    {/* 5 · Vence — se oculta con la lista angosta. La
                                           fecha está en el detalle, que es lo que se
                                           está mirando al lado. */}
                                    <span className={`${angosta ? 'hidden' : 'hidden md:block'} text-xs tabular-nums ${vencida ? 'text-red-600 font-semibold' : 'text-slate-500'}`} title={t.venceAt ? `Vence ${cuandoTexto(t.venceAt)}` : 'Sin fecha de entrega'}>
                                        {t.venceAt ? fechaCorta(t.venceAt) : <span className="text-slate-300">—</span>}
                                    </span>

                                    {/* 6 · Estado, punto + palabra en tono normal */}
                                    <span className={`${angosta ? 'flex' : 'hidden lg:flex'} items-center gap-1.5 min-w-0`}>
                                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${ESTADO_PUNTO[t.estado] || ESTADO_PUNTO.pendiente}`} />
                                        <span className="text-xs text-slate-600 truncate">{meta.label}</span>
                                    </span>

                                    {/* 7 · Acciones */}
                                    <div className="flex items-center justify-end gap-1.5">
                                        <button onClick={(e) => archivar(t, e)}
                                            title={t.archivada ? 'Devolver a la lista' : 'Archivar (no se borra)'}
                                            aria-label={t.archivada ? 'Devolver a la lista' : 'Archivar'} className={`text-slate-300 hover:text-amber-600 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 ${elegidas ? 'hidden' : ''}`}>
                                            {t.archivada ? <ArchiveRestore size={13} /> : <Archive size={13} />}
                                        </button>
                                        <button onClick={(e) => eliminar(t, e)} title="Eliminar definitivamente"
                                            aria-label="Eliminar" className={`text-slate-300 hover:text-red-500 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 ${elegidas ? 'hidden' : ''}`}><Trash2 size={13} /></button>
                                    </div>
                                </div>
                            );
                            })}
                          </div>
                        ))}

                        {/* Paginación: la lista no se trae completa nunca. */}
                        {!loading && hayMas && (
                            <button onClick={verMas} disabled={cargandoMas}
                                className="w-full py-3 text-xs font-semibold text-slate-500 hover:text-emerald-700 hover:bg-slate-50 flex items-center justify-center gap-2">
                                {cargandoMas ? <Loader2 size={13} className="animate-spin" /> : null}
                                Ver más ({total - lista.length} restantes)
                            </button>
                        )}
                    </div>
                </div>

                {/* Detalle */}
                {selId && <DetalleTarea tareaId={selId} onClose={cerrarDetalle} onChanged={() => refrescar()} usuarios={usuarios} proyectos={proyectos} onAbrir={setSelId} onMostrarSubtareas={() => poner({ subtareas: '1', estado: '', foco: '' })} filtroEstado={['cerradas', 'todas', 'archivadas'].includes(filtroEstado) && vista !== 'tablero' ? 'todas' : 'activas'} />}
            </div>

            {crear && <CrearTareaModal onClose={cerrarCrear}
                onCreated={(id) => { cargar(); if (id) setSelId(id); }}
                proyectos={proyectos} usuarios={usuarios} proyectoActual={proyectoSel}
                responsableActual={filtroResponsable || (['mias', 'asignadas'].includes(modo) ? getUser().id : '')}
                empresaActual={porEmpresaArriba ? { id: empresaSel, nombre: nombreArriba } : null} />}
        </div>
    );
};

export default TareasPanel;
