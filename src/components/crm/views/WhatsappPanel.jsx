import { conExito } from '@/services/apiClient';
import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
    Search, Send, Sparkles, CheckCheck, ChevronDown, MessageCircle, Phone,
    User, Loader2, QrCode, Bot, Plus, Building2, X, Trash2,
    ClipboardList, CalendarDays, AlertTriangle, Zap, UserPlus
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import {
    getSesionesApi, crearSesionApi, iniciarSesionApi, eliminarSesionApi, setAutoSesionApi,
    getConversacionesApi, getMensajesApi, enviarMensajeApi, setAutoConversacionApi,
    getPlantillasWaApi, decidirProspectoWaApi, setProspectosModoApi,
} from '@/services/whatsappService';
import { NuevoChatModal, VincularClienteModal, PlantillasModal, aplicarMarcas, AdjuntoWa, esEtiquetaDeArchivo } from './WhatsappExtras';
import { crearTareaApi } from '@/services/crmService';
import { toast } from '@/components/ui/use-toast';

// ===============================================================
// MÓDULO WHATSAPP — multi-sesión, persistido en Postgres.
// Administrador: ve solo los números que ÉL vinculó (cada WhatsApp es de su
//                dueño; antes veía todos los de la organización · 05-10-2026).
// Cliente:       ve solo la de su empresa.
// ===============================================================

// Qué es la persona detrás del número, en el encabezado del chat.
const ESTADO_PERSONA = {
    prospecto: { label: 'Prospecto', estilo: 'border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100' },
    activo:    { label: 'Cliente',   estilo: 'border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100' },
    inactivo:  { label: 'Inactivo',  estilo: 'border-slate-300 bg-slate-50 text-slate-600 hover:bg-slate-100' },
    perdido:   { label: 'Perdido · volvió a escribir', estilo: 'border-red-300 bg-red-50 text-red-600 hover:bg-red-100' },
};

const getUser = () => {
    try { return JSON.parse(localStorage.getItem('user') || '{}'); }
    catch { return {}; }
};

// Las plantillas ya no viven acá: se leen de la base y se editan desde el panel
// (ver PlantillasModal en WhatsappExtras.jsx).

const hora = (ts) => ts
    ? new Date(ts).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })
    : '';

const DOT = {
    conectado: 'bg-emerald-400',
    qr: 'bg-amber-400',
    conectando: 'bg-amber-400',
    desconectado: 'bg-gray-500',
};

// ---------- Pestañas de sesiones (multi-WhatsApp) ----------
const SesionTabs = ({ sesiones, activaId, onSelect, onNueva, esAdmin }) => (
    <div className="flex items-center gap-2 overflow-x-auto pr-1">
        {sesiones.map(s => (
            <button
                key={s.id}
                onClick={() => onSelect(s.id)}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-bold whitespace-nowrap transition-all ${s.id === activaId ? 'bg-emerald-50 border-[#199b4d]/40 text-[#199b4d]' : 'bg-white border-[#efe8dd] text-slate-500 hover:text-slate-900'}`}
            >
                <span className={`w-2 h-2 rounded-full ${DOT[s.estado] || DOT.desconectado} ${s.estado === 'conectado' ? 'animate-pulse' : ''}`} />
                {s.nombre}
                {s.empresaNombre && <span className="text-[9px] text-slate-400 hidden xl:inline">({s.empresaNombre})</span>}
            </button>
        ))}
        {esAdmin && (
            <button
                onClick={onNueva}
                className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-50 border border-[#efe8dd] border-dashed text-[10px] font-black uppercase tracking-widest text-slate-500 hover:text-slate-900 shrink-0"
            >
                <Plus size={12} /> Número
            </button>
        )}
    </div>
);

// ---------- Modal: nueva sesión ----------
const NuevaSesionModal = ({ onClose, onCrear }) => {
    const [nombre, setNombre] = useState('');
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState(null);

    const guardar = async () => {
        if (!nombre.trim()) return;
        setGuardando(true); setError(null);
        try { await onCrear(nombre.trim()); }
        catch (e) { setError(e.message); }
        finally { setGuardando(false); }
    };

    return (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <div className="bg-white border border-[#efe8dd] rounded-2xl p-6 w-full max-w-sm">
                <div className="flex items-center justify-between mb-4">
                    <h3 className="font-black text-slate-900 text-sm uppercase tracking-widest">Nuevo número</h3>
                    <button onClick={onClose} className="text-slate-400 hover:text-slate-900"><X size={18} /></button>
                </div>
                <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-2">Nombre</label>
                <input
                    autoFocus
                    value={nombre}
                    onChange={(e) => setNombre(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && guardar()}
                    placeholder="Ej: Ventas, Cobranza, Soporte…"
                    className="w-full bg-slate-50 border border-[#efe8dd] rounded-xl px-3 py-2.5 text-xs text-slate-900 outline-none focus:border-emerald-500 placeholder:text-slate-400"
                />
                <p className="text-[10px] text-slate-400 mt-2">Después podrás vincular el teléfono escaneando su QR.</p>
                {error && <p className="text-[11px] text-red-400 mt-2">{error}</p>}
                <div className="flex gap-2 mt-5">
                    <Button onClick={onClose} className="flex-1 bg-slate-50 hover:bg-slate-100 text-slate-600 rounded-xl">Cancelar</Button>
                    <Button onClick={guardar} disabled={!nombre.trim() || guardando} className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl">
                        {guardando ? <Loader2 size={14} className="animate-spin" /> : 'Crear'}
                    </Button>
                </div>
            </div>
        </div>
    );
};

// ---------- Pantalla de conexión / QR ----------
const PantallaConexion = ({ sesion, onConectar, conectando }) => (
    <div className="flex-1 min-h-0 flex items-center justify-center">
        <div className="max-w-sm w-full bg-white border border-[#efe8dd] rounded-2xl p-8 text-center">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 mb-4">
                <MessageCircle size={26} />
            </div>

            {sesion.estado === 'qr' && sesion.qr ? (
                <>
                    <h3 className="font-black text-slate-900 text-lg mb-1">Escanea el código</h3>
                    <p className="text-xs text-slate-500 mb-4">
                        En el teléfono de <b>{sesion.nombre}</b>: WhatsApp → <b>Dispositivos vinculados</b> → <b>Vincular un dispositivo</b>.
                    </p>
                    <div className="bg-white rounded-xl p-3 inline-block">
                        <img src={sesion.qr} alt="Código QR de WhatsApp" className="w-56 h-56" />
                    </div>
                    <p className="text-[10px] text-slate-400 mt-4 flex items-center justify-center gap-1">
                        <Loader2 size={12} className="animate-spin" /> Esperando la vinculación…
                    </p>
                </>
            ) : sesion.estado === 'conectando' || conectando ? (
                <>
                    <h3 className="font-black text-slate-900 text-lg mb-1">Conectando…</h3>
                    <p className="text-xs text-slate-500 mb-4">Generando el código QR, espera un momento.</p>
                    <Loader2 size={28} className="mx-auto animate-spin text-emerald-400" />
                </>
            ) : (
                <>
                    <h3 className="font-black text-slate-900 text-lg mb-1">Conecta “{sesion.nombre}”</h3>
                    <p className="text-xs text-slate-500 mb-5">
                        Vincula este número para atender desde aquí, con respuestas automáticas de IA.
                    </p>
                    {sesion.error && <p className="text-[11px] text-red-400 mb-3">{sesion.error}</p>}
                    <Button onClick={onConectar} className="bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl px-6 py-2.5 h-auto font-black">
                        <QrCode size={16} className="mr-2" /> Conectar WhatsApp
                    </Button>
                </>
            )}
        </div>
    </div>
);

// ---------- Panel derecho: acciones rápidas sobre el contacto del chat ----------
// Crea tareas/reuniones/tickets en el CRM (tabla `tarea`), ligadas al contacto.
// Aparecen luego en el Dashboard (tareas por prioridad, vencidas, calendario).
const ACCIONES = [
    { tipo: 'tarea', label: 'Tarea', icon: ClipboardList, tpl: (n) => `Tarea: ${n}` },
    { tipo: 'llamada', label: 'Llamada', icon: Phone, tpl: (n) => `Llamar a ${n}` },
    { tipo: 'reunion', label: 'Reunión', icon: CalendarDays, tpl: (n) => `Reunión con ${n}` },
    { tipo: 'ticket', label: 'Ticket', icon: AlertTriangle, tpl: (n) => `Ticket: ${n}` },
];

const AccionesRapidas = ({ detalle, authSid }) => {
    const [tipo, setTipo] = useState(null);
    const [form, setForm] = useState({ titulo: '', prioridad: 'media', venceAt: '', descripcion: '' });
    const [saving, setSaving] = useState(false);
    const inp = "w-full bg-slate-50 border border-[#efe8dd] rounded-lg px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-emerald-500";

    const abrir = (a) => {
        setTipo(a.tipo);
        setForm({ titulo: a.tpl(detalle?.nombre || 'contacto'), prioridad: 'media', venceAt: '', descripcion: `WhatsApp: ${detalle?.telefono || ''}` });
    };
    const guardar = async () => {
        if (!form.titulo.trim()) return;
        setSaving(true);
        try {
            const r = await crearTareaApi(authSid, {
                titulo: form.titulo, tipo, prioridad: form.prioridad,
                venceAt: form.venceAt || null, descripcion: form.descripcion || null,
                personaId: detalle?.personaId || null, empresaId: detalle?.empresaId || null,
            });
            const d = await r.json(); if (!d.success) throw new Error(d.message);
            toast({ title: 'Creado en el CRM', description: 'Aparecerá en el Dashboard.' });
            setTipo(null);
        } catch (e) { toast({ variant: 'destructive', title: 'Error', description: e.message }); }
        finally { setSaving(false); }
    };

    return (
        <div className="w-56 xl:w-64 shrink-0 bg-white border border-[#efe8dd] rounded-2xl p-3 flex-col gap-3 hidden lg:flex">
            <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5"><Zap size={12} /> Acciones rápidas</h4>
            {!tipo ? (
                <div className="grid grid-cols-2 gap-2">
                    {ACCIONES.map(a => {
                        const I = a.icon;
                        return (
                            <button key={a.tipo} onClick={() => abrir(a)}
                                className="flex flex-col items-center gap-1 p-3 rounded-xl border border-[#efe8dd] bg-slate-50 hover:bg-emerald-500/10 hover:border-emerald-500/30 text-slate-600 hover:text-emerald-700 transition-colors">
                                <I size={16} /><span className="text-[10px] font-bold">{a.label}</span>
                            </button>
                        );
                    })}
                </div>
            ) : (
                <div className="space-y-2">
                    <input className={inp} value={form.titulo} onChange={e => setForm(p => ({ ...p, titulo: e.target.value }))} autoFocus />
                    {/* A quién va a quedar ligado. Se dice ANTES de crear, porque
                        después no hay pantalla que lo muestre: si el número no
                        está en el CRM, conviene saberlo ahora y no descubrirlo
                        meses más tarde buscando «todo lo de este cliente». */}
                    <div className={`text-[10px] rounded-lg px-2.5 py-1.5 border ${detalle?.personaId
                        ? 'text-emerald-700 bg-emerald-500/10 border-emerald-500/30'
                        : 'text-amber-700 bg-amber-500/10 border-amber-500/30'}`}>
                        {detalle?.personaId
                            ? <>Queda ligado a <span className="font-bold">{detalle.personaNombre}</span></>
                            : 'Este número no está en el CRM: quedará sin cliente.'}
                    </div>
                    <select className={`${inp} cursor-pointer`} value={form.prioridad} onChange={e => setForm(p => ({ ...p, prioridad: e.target.value }))}>
                        <option value="alta">Prioridad alta</option><option value="media">Prioridad media</option><option value="baja">Prioridad baja</option>
                    </select>
                    <input type="datetime-local" className={inp} value={form.venceAt} onChange={e => setForm(p => ({ ...p, venceAt: e.target.value }))} />
                    <textarea rows={2} className={`${inp} resize-none`} placeholder="Descripción" value={form.descripcion} onChange={e => setForm(p => ({ ...p, descripcion: e.target.value }))} />
                    <div className="flex gap-2">
                        <button onClick={() => setTipo(null)} className="flex-1 text-[10px] font-bold text-slate-500 bg-slate-100 rounded-lg py-1.5">Cancelar</button>
                        <button onClick={guardar} disabled={saving} className="flex-1 text-[10px] font-black text-white bg-emerald-600 rounded-lg py-1.5 flex items-center justify-center gap-1">{saving ? <Loader2 size={12} className="animate-spin" /> : 'Crear'}</button>
                    </div>
                </div>
            )}
            <p className="text-[9px] text-slate-400 mt-auto leading-snug">Se guarda en el CRM con responsable, prioridad y descripción, y aparece en el Dashboard (tareas y calendario).</p>
        </div>
    );
};

const WhatsappPanel = () => {
    const user = useMemo(getUser, []);
    const authSid = user.sessionId; // sesión de login (no confundir con sesionId = número de WhatsApp)
    const esAdmin = user.rol === 'Administrador';

    const [sesiones, setSesiones] = useState([]);
    const [sesionId, setSesionId] = useState(null);
    const [cargando, setCargando] = useState(true);
    const [conectando, setConectando] = useState(false);
    const [showNueva, setShowNueva] = useState(false);

    const [convs, setConvs] = useState([]);
    const [convId, setConvId] = useState(null);
    const [detalle, setDetalle] = useState(null);
    const [search, setSearch] = useState('');
    const [input, setInput] = useState('');
    const [showPlantillas, setShowPlantillas] = useState(false);
    const [plantillas, setPlantillas] = useState([]);
    const [showNuevoChat, setShowNuevoChat] = useState(false);
    const [showVincular, setShowVincular] = useState(false);
    const [showEditarPlantillas, setShowEditarPlantillas] = useState(false);
    const [creandoProspecto, setCreandoProspecto] = useState(false);
    const navigate = useNavigate();
    const esCliente = user.rol === 'Cliente';

    // Para los chats que llegaron antes de que el bot creara prospectos solo, o
    // cuando el número llegó oculto (@lid) y el bot no pudo saber cuál era.
    // El sondeo de cada 3 s trae el prospecto al encabezado apenas se crea.
    const descartarProspecto = async () => {
        if (!detalle?.id) return;
        try {
            const r = await decidirProspectoWaApi(authSid, detalle.id, { decision: 'no' });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.message || 'No se pudo guardar.');
            toast({ title: 'Listo', description: 'Este número no vuelve a aparecer como posible prospecto.' });
            // El chat se refresca solo cada 3 s: ahí aparece el cambio.
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo guardar', description: e.message });
        }
    };
    const cambiarModoProspectos = async (modo) => {
        const previo = sesion?.prospectosModo || 'aprobacion';
        setSesiones(prev => prev.map(s => s.id === sesion.id ? { ...s, prospectosModo: modo } : s));
        try { await conExito(setProspectosModoApi(authSid, sesion.id, modo)); }
        catch (e) {
            setSesiones(prev => prev.map(s => s.id === sesion.id ? { ...s, prospectosModo: previo } : s));
            toast({ variant: 'destructive', title: 'No se pudo cambiar', description: e.message });
        }
    };

    const crearProspecto = async () => {
        const tel = String(detalle?.telefono || '').replace(/\D/g, '');
        if (tel.length < 8) {
            toast({ variant: 'destructive', title: 'Sin número', description: 'WhatsApp no informó el número de este contacto: créalo a mano en Prospectos.' });
            return;
        }
        setCreandoProspecto(true);
        try {
            // El nombre de WhatsApp sirve si es un nombre: si es el mismo número, mejor sin nombre.
            // 23-10-2026: va por la misma vía que la sugerencia de la IA, así
            // queda con «qué necesita» y la fecha de contacto que ella propuso.
            const r = await decidirProspectoWaApi(authSid, detalle.id, { decision: 'si' });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.message || 'No se pudo crear el prospecto.');
            toast(d.creado
                ? { title: 'Prospecto creado', description: 'Quedó en tu cartera, en «A quién contactar».' }
                : { title: 'Ya estaba en el CRM', description: 'Ese número ya es de una persona registrada.' });
            // El chat se refresca solo cada 3 s: ahí aparece el cambio.
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo crear', description: e.message });
        } finally {
            setCreandoProspecto(false);
        }
    };
    const [enviando, setEnviando] = useState(false);
    // Un borrador POR CHAT. Antes el cuadro de texto era uno solo para todos:
    // lo que se escribía para un cliente seguía ahí al abrir otro chat, y un
    // Enter se lo mandaba al cliente equivocado.
    const borradores = useRef({});

    const mensajesRef = useRef(null);
    const sesion = sesiones.find(s => s.id === sesionId) || null;
    const conectado = sesion?.estado === 'conectado';

    // ----- Polling: sesiones (trae estado + QR de cada número) -----
    useEffect(() => {
        if (!authSid) return;
        let vivo = true;
        // Con la pestaña oculta no se pregunta: los tres sondeos de este panel
        // suman ~55 peticiones por minuto, y el límite de la API es por IP —la
        // misma para toda la oficina—. Una pestaña olvidada en WhatsApp
        // agotaba el cupo de todos. Al volver a la pestaña se retoma solo.
        const tick = async () => {
            if (document.hidden) return;
            try {
                const r = await getSesionesApi(authSid);
                if (!r.ok) return;
                const data = await r.json();
                if (!vivo || !Array.isArray(data)) return;
                setSesiones(data);
                // Selecciona la primera automáticamente
                setSesionId(prev => prev && data.some(s => s.id === prev) ? prev : (data[0]?.id ?? null));
            } catch { /* red intermitente */ }
            finally { if (vivo) setCargando(false); }
        };
        tick();
        const id = setInterval(tick, 3000);
        return () => { vivo = false; clearInterval(id); };
    }, [authSid]);

    // ----- Polling: conversaciones de la sesión activa -----
    useEffect(() => {
        if (!authSid || !sesionId || !conectado) { setConvs([]); return; }
        let vivo = true;
        const tick = async () => {
            if (document.hidden) return;   // ver el sondeo de sesiones
            try {
                const r = await getConversacionesApi(authSid, sesionId);
                if (!r.ok) return;
                const data = await r.json();
                if (vivo && Array.isArray(data)) setConvs(data);
            } catch { /* noop */ }
        };
        tick();
        const id = setInterval(tick, 4000);
        return () => { vivo = false; clearInterval(id); };
    }, [authSid, sesionId, conectado]);

    // ----- Plantillas (de la base, editables) -----
    const cargarPlantillas = useCallback(async () => {
        if (!authSid || esCliente) return;
        try {
            const r = await getPlantillasWaApi(authSid);
            if (r.ok) setPlantillas(await r.json());
        } catch { /* sin plantillas el chat sigue funcionando */ }
    }, [authSid, esCliente]);
    useEffect(() => { cargarPlantillas(); }, [cargarPlantillas]);

    // Al cambiar de número, limpia el chat abierto
    useEffect(() => { setConvId(null); setDetalle(null); }, [sesionId]);

    // Al cambiar de chat, cada uno recupera su propio borrador.
    const abrirConv = (id) => {
        if (id === convId) return;
        if (convId) borradores.current[convId] = input;
        setInput(borradores.current[id] || '');
        setShowPlantillas(false);
        setConvId(id);
    };

    // ----- Polling: mensajes de la conversación abierta -----
    useEffect(() => {
        if (!authSid || !convId) { setDetalle(null); return; }
        let vivo = true;
        const tick = async () => {
            if (document.hidden) return;   // ver el sondeo de sesiones
            try {
                const r = await getMensajesApi(authSid, convId);
                if (!r.ok) return;
                const data = await r.json();
                if (vivo) setDetalle(data);
            } catch { /* noop */ }
        };
        tick();
        const id = setInterval(tick, 3000);
        return () => { vivo = false; clearInterval(id); };
    }, [authSid, convId]);

    useEffect(() => {
        mensajesRef.current?.scrollTo({ top: mensajesRef.current.scrollHeight });
    }, [detalle?.mensajes?.length, convId]);

    const convsFiltradas = useMemo(() => {
        const q = search.trim().toLowerCase();
        if (!q) return convs;
        return convs.filter(c => c.nombre?.toLowerCase().includes(q) || c.telefono?.includes(q));
    }, [convs, search]);

    const handleConectar = useCallback(async () => {
        setConectando(true);
        // El sondeo refleja el QR, pero NO un rechazo: si el servidor decía que
        // no (sin permiso, número de otra organización), el botón volvía a su
        // lugar sin explicar nada.
        try { await conExito(iniciarSesionApi(authSid, sesionId)); }
        catch (e) { toast({ variant: 'destructive', title: 'No se pudo conectar', description: e.message }); }
        finally { setConectando(false); }
    }, [authSid, sesionId]);

    const handleCrearSesion = async (nombre) => {
        const r = await crearSesionApi(authSid, { nombre });
        if (!r.ok) {
            const err = await r.json().catch(() => ({}));
            throw new Error(err.message || 'No se pudo crear el número.');
        }
        const nueva = await r.json();
        setShowNueva(false);
        setSesiones(prev => [...prev, { ...nueva, estado: 'desconectado' }]);
        setSesionId(nueva.id);
    };

    const handleEliminarSesion = async () => {
        if (!sesion) return;
        if (!window.confirm(`¿Eliminar el número "${sesion.nombre}"? Se desvinculará el teléfono. El historial de conversaciones se conserva.`)) return;
        try { await conExito(eliminarSesionApi(authSid, sesion.id)); }
        catch (e) { toast({ variant: 'destructive', title: 'No se eliminó el número', description: e.message }); return; }
        setSesiones(prev => prev.filter(s => s.id !== sesion.id));
        setSesionId(prev => (prev === sesion.id ? null : prev));
    };

    // El chat abierto AHORA, para lo que vuelve después de un `await`: si en
    // ese rato se cambió de conversación, la respuesta es de la anterior.
    const convActual = useRef(convId);
    convActual.current = convId;

    const handleSend = async () => {
        const texto = input.trim();
        const destino = convId;
        if (!texto || !destino || enviando) return;
        setEnviando(true);
        setInput('');
        delete borradores.current[destino];
        try {
            await conExito(enviarMensajeApi(authSid, destino, texto));
            const r = await getMensajesApi(authSid, destino);
            // Sin este control, los mensajes del chat anterior se pintaban
            // encima del que se acababa de abrir.
            if (r.ok && convActual.current === destino) setDetalle(await r.json());
        } catch (e) {
            // El texto vuelve a SU chat, no al que esté abierto ahora.
            if (convActual.current === destino) setInput(texto);
            else borradores.current[destino] = texto;
            toast({ variant: 'destructive', title: 'El mensaje no se envió', description: e.message });
        }
        finally { setEnviando(false); }
    };

    const aplicarPlantilla = (p) => {
        setInput(aplicarMarcas(p.contenido, { nombre: detalle?.personaNombre || detalle?.nombre, empresa: detalle?.empresaNombre }));
        setShowPlantillas(false);
    };

    const toggleAutoSesion = async () => {
        if (!sesion) return;
        const nuevo = !sesion.autoIa;
        setSesiones(prev => prev.map(s => s.id === sesion.id ? { ...s, autoIa: nuevo } : s));
        try { await conExito(setAutoSesionApi(authSid, sesion.id, nuevo)); }
        catch (e) {
            setSesiones(prev => prev.map(s => s.id === sesion.id ? { ...s, autoIa: !nuevo } : s));
            toast({ variant: 'destructive', title: 'No se cambió la IA', description: e.message });
        }
    };

    const toggleAutoConv = async () => {
        if (!detalle) return;
        const nuevo = !detalle.autoIa;
        const destino = convId;
        setDetalle(prev => ({ ...prev, autoIa: nuevo }));
        try { await conExito(setAutoConversacionApi(authSid, destino, nuevo)); }
        catch (e) {
            // Se revierte solo si sigue abierto el mismo chat: si no, se le
            // cambiaba el interruptor a otra conversación.
            if (convActual.current === destino) setDetalle(prev => ({ ...prev, autoIa: !nuevo }));
            toast({ variant: 'destructive', title: 'No se cambió la IA del chat', description: e.message });
        }
    };

    // ----- Estados vacíos -----
    if (cargando) {
        return (
            <div className="flex-1 flex items-center justify-center">
                <Loader2 size={28} className="animate-spin text-emerald-400" />
            </div>
        );
    }

    if (!sesiones.length) {
        return (
            <>
                <div className="flex-1 flex items-center justify-center">
                    <div className="max-w-sm w-full bg-white border border-[#efe8dd] rounded-2xl p-8 text-center">
                        <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 mb-4">
                            <MessageCircle size={26} />
                        </div>
                        <h3 className="font-black text-slate-900 text-lg mb-1">Sin números de WhatsApp</h3>
                        <p className="text-xs text-slate-500 mb-5">
                            {esAdmin
                                ? 'Crea un número para empezar a atender clientes desde el CRM.'
                                : 'Todavía no hay un WhatsApp asignado a tu empresa. Contacta a tu contador.'}
                        </p>
                        {esAdmin && (
                            <Button onClick={() => setShowNueva(true)} className="bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl px-6 py-2.5 h-auto font-black">
                                <Plus size={16} className="mr-2" /> Crear número
                            </Button>
                        )}
                    </div>
                </div>
                {showNueva && <NuevaSesionModal onClose={() => setShowNueva(false)} onCrear={handleCrearSesion} />}
            </>
        );
    }

    return (
        <div className="flex-1 min-h-0 flex flex-col gap-3 h-full">
            {/* ===== BARRA SUPERIOR: sesiones + IA ===== */}
            <div className="flex items-center justify-between gap-3 bg-white border border-[#efe8dd] rounded-2xl px-3 py-2.5 shrink-0">
                <SesionTabs
                    sesiones={sesiones}
                    activaId={sesionId}
                    onSelect={setSesionId}
                    onNueva={() => setShowNueva(true)}
                    esAdmin={esAdmin}
                />
                <div className="flex items-center gap-2 shrink-0">
                    {sesion && (
                        <button
                            onClick={toggleAutoSesion}
                            disabled={!sesion.iaDisponible}
                            title={sesion.iaDisponible ? '' : 'Falta configurar GEMINI_API_KEY en el servidor'}
                            className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest border transition-colors disabled:opacity-40 ${sesion.autoIa ? 'bg-purple-600/80 border-purple-500/50 text-white' : 'bg-slate-50 border-[#efe8dd] text-slate-500'}`}
                        >
                            <Bot size={13} /> IA {sesion.autoIa ? 'activada' : 'pausada'}
                        </button>
                    )}
                    {sesion && !sesion.empresaId && (
                        <select value={sesion.prospectosModo || 'aprobacion'} onChange={(e) => cambiarModoProspectos(e.target.value)}
                            title="Cuándo un número nuevo pasa a Prospectos"
                            className="h-8 px-2 rounded-lg border border-[#efe8dd] bg-white text-[11px] text-slate-600 focus:outline-none focus:border-slate-400">
                            <option value="aprobacion">Prospectos: los confirmo yo</option>
                            <option value="automatico">Prospectos: automático si la IA está segura</option>
                            <option value="nunca">Prospectos: nunca (número personal)</option>
                        </select>
                    )}
                    {esAdmin && sesion && (
                        <button onClick={handleEliminarSesion} title="Eliminar número" className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10">
                            <Trash2 size={14} />
                        </button>
                    )}
                </div>
            </div>

            {!sesion ? (
                <div className="flex-1 flex items-center justify-center text-slate-400 text-sm">Selecciona un número</div>
            ) : !conectado ? (
                <PantallaConexion sesion={sesion} onConectar={handleConectar} conectando={conectando} />
            ) : (
                <div className="flex-1 min-h-0 flex gap-3 lg:gap-4">
                    {/* ===== COLUMNA 1: CONVERSACIONES (reducida para ampliar el chat) ===== */}
                    <div className="w-44 lg:w-52 xl:w-56 shrink-0 flex flex-col gap-3 bg-white border border-[#efe8dd] rounded-2xl p-3">
                        {!esCliente && (
                            <button onClick={() => setShowNuevoChat(true)}
                                className="flex items-center justify-center gap-1.5 w-full bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl py-2 text-[10px] font-black uppercase tracking-widest">
                                <Plus size={13} /> Nuevo chat
                            </button>
                        )}
                        <div className="relative">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                            <input
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                                placeholder="Buscar conversación..."
                                className="w-full bg-slate-50 border border-[#efe8dd] rounded-xl pl-9 pr-3 py-2 text-xs text-slate-900 outline-none focus:border-emerald-500 placeholder:text-slate-400"
                            />
                        </div>
                        <div className="flex-1 overflow-y-auto space-y-2 pr-1 scrollbar-thin scrollbar-thumb-white/10">
                            {convsFiltradas.map(c => (
                                <button
                                    key={c.id}
                                    onClick={() => abrirConv(c.id)}
                                    className={`w-full text-left p-3 rounded-xl border transition-all flex items-center gap-3 ${c.id === convId ? 'bg-emerald-500/10 border-emerald-500/40' : 'bg-white border-[#efe8dd] hover:bg-slate-100'}`}
                                >
                                    <div className="w-10 h-10 rounded-full bg-gradient-to-br from-emerald-500/20 to-blue-500/20 border border-[#efe8dd] flex items-center justify-center text-emerald-400 shrink-0">
                                        <User size={18} />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="font-bold text-slate-900 text-xs truncate">{c.nombre}</span>
                                            <span className="text-[9px] text-slate-400 shrink-0">{hora(c.ultimoMensajeAt)}</span>
                                        </div>
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="text-[10px] text-slate-500 truncate">{c.ultimoMensaje || '...'}</span>
                                            {c.noLeidos > 0 && (
                                                <span className="bg-emerald-500 text-white text-[9px] font-black rounded-full px-1.5 py-0.5 shrink-0">{c.noLeidos}</span>
                                            )}
                                        </div>
                                        {c.empresaNombre && (
                                            <span className="text-[9px] text-blue-400/70 flex items-center gap-1 mt-0.5 truncate">
                                                <Building2 size={9} /> {c.empresaNombre}
                                            </span>
                                        )}
                                    </div>
                                </button>
                            ))}
                            {convsFiltradas.length === 0 && (
                                <p className="text-[10px] text-slate-400 italic text-center py-4">
                                    {convs.length === 0 ? 'Aún no hay conversaciones. Cuando alguien escriba, aparecerá aquí.' : 'Sin resultados.'}
                                </p>
                            )}
                        </div>
                    </div>

                    {/* ===== COLUMNA 2: CHAT ===== */}
                    <div className="flex-1 min-w-0 flex flex-col bg-white border border-[#efe8dd] rounded-2xl overflow-hidden">
                        {detalle ? (
                            <>
                                <div className="p-4 border-b border-[#efe8dd] flex items-center gap-3 bg-gradient-to-r from-emerald-50 to-transparent shrink-0">
                                    <div className="w-10 h-10 rounded-full bg-emerald-500/20 border border-[#efe8dd] flex items-center justify-center text-emerald-400">
                                        <User size={18} />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                        <h3 className="font-black text-slate-900 text-sm truncate">{detalle.nombre}</h3>
                                        <span className="text-[10px] text-slate-500 flex items-center gap-1"><Phone size={10} /> {detalle.telefono}</span>
                                        {/* QUÉ ES ESTE NÚMERO PARA LA OFICINA · 05-10-2026
                                            Un contacto nuevo es PROSPECTO; recién al cerrar la
                                            venta pasa a CLIENTE. Antes lo único que ofrecía el
                                            encabezado era «Vincular a un cliente»: se saltaba el
                                            prospecto. Ahora el bot crea el prospecto solo, y
                                            vincular a un cliente queda como opción secundaria. */}
                                        {detalle.empresaNombre ? (
                                            <span className="text-[10px] text-blue-500 flex items-center gap-1 truncate"><Building2 size={10} /> Cliente · {detalle.empresaNombre}</span>
                                        ) : !esCliente && (
                                            <span className="text-[10px] flex items-center gap-2 flex-wrap">
                                                {detalle.personaId ? (
                                                    <button onClick={() => navigate('/CRM?sub=prospectos')}
                                                        title="Abrir Prospectos en el CRM"
                                                        className={`font-bold px-1.5 py-0.5 rounded border flex items-center gap-1 ${ESTADO_PERSONA[detalle.personaEstado]?.estilo || ESTADO_PERSONA.prospecto.estilo}`}>
                                                        <UserPlus size={10} /> {ESTADO_PERSONA[detalle.personaEstado]?.label || 'Prospecto'}
                                                        {detalle.personaNombre ? ` · ${detalle.personaNombre}` : ''}
                                                    </button>
                                                ) : (
                                                    <button onClick={crearProspecto} disabled={creandoProspecto}
                                                        className="font-bold px-1.5 py-0.5 rounded border border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100 flex items-center gap-1 disabled:opacity-50">
                                                        {creandoProspecto ? <Loader2 size={10} className="animate-spin" /> : <UserPlus size={10} />} Crear prospecto
                                                    </button>
                                                )}
                                                {!detalle.personaId && detalle.calificacion?.estado !== 'descartado' && (
                                                    <button onClick={descartarProspecto} title="No vuelve a aparecer como posible prospecto"
                                                        className="text-slate-400 hover:text-red-600 flex items-center gap-1">
                                                        <X size={10} /> No es prospecto
                                                    </button>
                                                )}
                                                <button onClick={() => setShowVincular(true)} className="text-slate-400 hover:text-slate-600 flex items-center gap-1">
                                                    <Building2 size={10} /> ¿Ya es cliente? Vincular
                                                </button>
                                            </span>
                                        )}
                                    </div>
                                    <button
                                        onClick={toggleAutoConv}
                                        disabled={!sesion.iaDisponible}
                                        className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[9px] font-black uppercase tracking-widest border transition-colors disabled:opacity-40 ${detalle.autoIa ? 'bg-purple-600/70 border-purple-500/40 text-white' : 'bg-slate-50 border-[#efe8dd] text-slate-500'}`}
                                        title="Respuesta automática de IA en este chat"
                                    >
                                        <Bot size={12} /> {detalle.autoIa ? 'IA on' : 'IA off'}
                                    </button>
                                </div>

                                {!detalle.personaId && !detalle.empresaNombre && detalle.calificacion?.estado === 'por_confirmar' && (
                                    <div className="px-4 py-2 border-b border-amber-200 bg-amber-50/70 flex items-center gap-3 text-[12px] shrink-0">
                                        <Sparkles size={13} className="text-amber-600 shrink-0" />
                                        <span className="flex-1 min-w-0 text-amber-900">
                                            <strong className="font-semibold">La IA cree que es prospecto</strong>
                                            {detalle.calificacion.necesidad ? `: ${detalle.calificacion.necesidad}` : ''}
                                            {detalle.calificacion.razon && <span className="block text-[11px] text-amber-800/80 truncate">{detalle.calificacion.razon}</span>}
                                        </span>
                                        <button onClick={crearProspecto} disabled={creandoProspecto}
                                            className="px-2.5 py-1 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50">Sí, es prospecto</button>
                                        <button onClick={descartarProspecto}
                                            className="px-2.5 py-1 rounded-md border border-slate-300 bg-white text-slate-700 hover:border-red-300 hover:text-red-700">No</button>
                                    </div>
                                )}
                                <div ref={mensajesRef} className="flex-1 overflow-y-auto p-4 space-y-3 scrollbar-thin scrollbar-thumb-white/10">
                                    {detalle.mensajes.map(m => (
                                        <div key={m.id} className={`flex ${m.direccion === 'out' ? 'justify-end' : 'justify-start'}`}>
                                            <div className={`max-w-[75%] rounded-2xl px-3 py-2 text-xs ${m.direccion === 'out' ? 'bg-emerald-600/80 text-white rounded-br-sm' : 'bg-slate-100 text-slate-700 rounded-bl-sm'}`}>
                                                {m.adjunto && <AdjuntoWa a={m.adjunto} authSid={authSid} saliente={m.direccion === 'out'} />}
                                                {!(m.adjunto && esEtiquetaDeArchivo(m.cuerpo)) && (
                                                    <p className="leading-relaxed whitespace-pre-wrap">{m.cuerpo}</p>
                                                )}
                                                <div className={`flex items-center gap-1 justify-end mt-1 text-[9px] ${m.direccion === 'out' ? 'text-emerald-100/70' : 'text-slate-400'}`}>
                                                    {m.esIa && <Sparkles size={10} className="text-purple-200" />}
                                                    {hora(m.timestamp)}
                                                    {m.direccion === 'out' && <CheckCheck size={11} className={m.estado === 'leido' ? 'text-sky-300' : ''} />}
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                </div>

                                <div className="p-3 border-t border-[#efe8dd] shrink-0 relative">
                                    {showPlantillas && (
                                        <div className="absolute bottom-full left-3 mb-2 w-80 bg-white border border-[#efe8dd] rounded-xl shadow-2xl p-2 z-20">
                                            <div className="flex items-center justify-between px-2 py-1">
                                                <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest">Plantillas</p>
                                                <button onClick={() => { setShowPlantillas(false); setShowEditarPlantillas(true); }}
                                                    className="text-[9px] font-bold text-emerald-600 hover:text-emerald-700">Editar</button>
                                            </div>
                                            {plantillas.length === 0 && <p className="text-[10px] text-slate-400 px-2 py-1">Sin plantillas.</p>}
                                            {plantillas.map(p => (
                                                <button key={p.id} onClick={() => aplicarPlantilla(p)} className="w-full text-left px-2 py-2 rounded-lg hover:bg-slate-100 transition-colors">
                                                    <span className="block text-xs font-bold text-emerald-400">{p.nombre}</span>
                                                    <span className="block text-[10px] text-slate-400 truncate">{p.contenido}</span>
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                    <div className="flex items-center gap-2">
                                        <button
                                            onClick={() => setShowPlantillas(!showPlantillas)}
                                            className="flex items-center gap-1 px-3 py-2.5 rounded-xl bg-slate-50 border border-[#efe8dd] text-[10px] font-black uppercase tracking-widest text-slate-600 hover:text-slate-900 shrink-0"
                                        >
                                            Plantilla <ChevronDown size={12} />
                                        </button>
                                        <input
                                            value={input}
                                            onChange={(e) => setInput(e.target.value)}
                                            onKeyDown={(e) => e.key === 'Enter' && handleSend()}
                                            placeholder="Escribe un mensaje..."
                                            className="flex-1 bg-slate-50 border border-[#efe8dd] rounded-xl px-3 py-2.5 text-xs text-slate-900 outline-none focus:border-emerald-500 placeholder:text-slate-400"
                                        />
                                        <Button onClick={handleSend} disabled={!input.trim() || enviando} className="bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl px-4 h-auto py-2.5">
                                            {enviando ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                                        </Button>
                                    </div>
                                    {detalle.autoIa && sesion.autoIa && sesion.iaDisponible && (
                                        <p className="text-[9px] text-purple-300/70 mt-2 flex items-center gap-1">
                                            <Bot size={10} /> La IA está respondiendo automáticamente en este chat. Desactívala arriba para tomar el control.
                                        </p>
                                    )}
                                </div>
                            </>
                        ) : (
                            <div className="flex-1 flex items-center justify-center text-slate-400 text-sm">Selecciona una conversación</div>
                        )}
                    </div>

                    {/* ===== COLUMNA 3: ACCIONES RÁPIDAS ===== */}
                    {/* `key` por chat: el formulario a medio llenar («Llamar a
                        Juan», «WhatsApp: +56 9…») se quedaba al cambiar de
                        conversación y la tarea se creaba ligada al cliente del
                        chat nuevo con el título y el teléfono del anterior. */}
                    {detalle && <AccionesRapidas key={convId} detalle={detalle} authSid={authSid} />}
                </div>
            )}

            {showNueva && <NuevaSesionModal onClose={() => setShowNueva(false)} onCrear={handleCrearSesion} />}
            {showNuevoChat && sesion && (
                <NuevoChatModal authSid={authSid} sesionId={sesion.id} plantillas={plantillas}
                    onClose={() => setShowNuevoChat(false)}
                    onCreado={(id) => { setShowNuevoChat(false); abrirConv(id); }} />
            )}
            {showVincular && convId && (
                <VincularClienteModal authSid={authSid} convId={convId}
                    onClose={() => setShowVincular(false)}
                    onVinculado={(d) => {
                        setShowVincular(false);
                        setDetalle(prev => prev ? { ...prev, empresaId: d.empresaId, empresaNombre: d.empresaNombre } : prev);
                        toast({ title: 'Chat vinculado', description: d.empresaNombre });
                    }} />
            )}
            {showEditarPlantillas && (
                <PlantillasModal authSid={authSid} plantillas={plantillas}
                    onClose={() => setShowEditarPlantillas(false)} onCambio={cargarPlantillas} />
            )}
        </div>
    );
};

export default WhatsappPanel;
