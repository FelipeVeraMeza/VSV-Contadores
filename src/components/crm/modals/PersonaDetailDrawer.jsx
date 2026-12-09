import { conExito } from '@/services/apiClient';
import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { X, User, Edit, Save, Send, Clock, Building2, Loader2, History, ChevronDown, Trash2, CheckCircle2, UserMinus, Tag, Briefcase, Plus, Search, Pencil, GitMerge, Phone, Mail, Target, ArrowRight, Video, ListChecks } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/use-toast';
import {
    obtenerPersonaApi, actualizarPersonaApi, agregarNotaPersonaApi, cambiarEstadoPersonaApi, eliminarPersonaApi,
    getCatalogosApi, getEmpresasListaApi, asociarEmpresaApi, desasociarEmpresaApi, editarNotaApi, eliminarNotaApi, fusionarPersonaApi, listarPersonasApi, crearEmpresaParaPersonaApi,
    listarAccionesApi, crearAccionApi, completarAccionApi, eliminarAccionApi, crearServicioApi
} from '@/services/personaService';
import { crearReunionApi } from '@/services/reunionesService';
import CotizacionesPersona from '@/components/crm/modals/CotizacionesPersona';
import ProcesoCreacionEmpresa from '@/components/crm/modals/ProcesoCreacionEmpresa';
import SelectorServicios from '@/components/crm/ui/SelectorServicios';
import ConvertirClienteModal from '@/components/crm/modals/ConvertirClienteModal';
import { CabeceraProspecto, ProximoPaso, ConversacionWhatsapp, LineaDeTiempo, VentaProspecto } from '@/components/crm/prospectos/FichaPiezas';
import { posiblesDuplicadosApi, restaurarPersonaApi } from '@/services/prospectosService';

const getSessionId = () => {
    try { return JSON.parse(localStorage.getItem('user') || '{}').sessionId; }
    catch { return null; }
};

const ESTADO_STYLE = {
    prospecto: 'text-amber-700 border-amber-400/30 bg-amber-400/10',
    activo: 'text-emerald-700 border-emerald-400/30 bg-emerald-400/10',
    inactivo: 'text-slate-600 border-gray-400/30 bg-gray-400/10',
};
const ESTADOS = ['prospecto', 'activo', 'inactivo', 'perdido'];

const inputClass = "bg-slate-50 border border-[#efe8dd] rounded-lg p-2 text-xs text-slate-900 outline-none focus:border-emerald-500 w-full";

const Field = ({ label, children }) => (
    <div className="flex flex-col gap-1">
        <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest">{label}</span>
        {children}
    </div>
);

// `modo="panel"` (08-12-2026): la ficha nueva de Prospectos, ancha y con
// cabecera de venta (src/components/crm/prospectos/FichaPiezas.jsx). Sin `modo`
// se ve como siempre (Interacciones la usa así).
const PersonaDetailDrawer = ({
    personaId, onClose, onChanged, modo = 'lateral', resumenLista = null, posicion = null,
    onAnterior = null, onSiguiente = null, onRegistrar = null, onPerder = null, onConvertir = null,
}) => {
    const panel = modo === 'panel';
    // UN SOLO «CONVERTIR» · 08-12-2026 (#52). Este botón solo cambiaba el estado
    // a «activo», sin crear la empresa, mientras el de la lista abría el
    // formulario que sí la crea: convertidos sin empresa. Ahora es siempre el formulario.
    const [convirtiendo, setConvirtiendo] = useState(null);
    const convertirPersona = (p) => (onConvertir ? onConvertir(p) : setConvirtiendo(p));
    const [duplicados, setDuplicados] = useState([]);
    useEffect(() => {
        if (!panel || !personaId) return;
        posiblesDuplicadosApi(getSessionId(), personaId).then((d) => setDuplicados(d.duplicados || [])).catch(() => setDuplicados([]));
    }, [panel, personaId]);
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [isEditing, setIsEditing] = useState(false);
    const [form, setForm] = useState({});
    const [newNote, setNewNote] = useState('');
    const [savingNote, setSavingNote] = useState(false);
    const [saving, setSaving] = useState(false);
    const [showEstado, setShowEstado] = useState(false);
    const [showHist, setShowHist] = useState(false);
    const [showNotasTop, setShowNotasTop] = useState(false);   // historial de notas, en la cabecera
    const [catalogos, setCatalogos] = useState({ ejecutivos: [], servicios: [], estadosComerciales: [], accionesSugeridas: [] });
    const [serviciosSel, setServiciosSel] = useState([]);
    const [creandoServicio, setCreandoServicio] = useState(false);   // alta al vuelo desde la ficha
    // Empresas
    const [empQuery, setEmpQuery] = useState('');
    const [empResults, setEmpResults] = useState([]);
    // Notas
    const [notaSearch, setNotaSearch] = useState('');
    const [editNotaId, setEditNotaId] = useState(null);
    const [editNotaTxt, setEditNotaTxt] = useState('');
    // Crear empresa nueva
    const [nuevaEmpOpen, setNuevaEmpOpen] = useState(false);
    const [nuevaEmp, setNuevaEmp] = useState({ razonSocial: '', rut: '', giro: '' });
    const [savingEmp, setSavingEmp] = useState(false);
    // Fusionar
    const [mergeOpen, setMergeOpen] = useState(false);
    const [mergeQuery, setMergeQuery] = useState('');
    const [mergeResults, setMergeResults] = useState([]);

    useEffect(() => {
        (async () => {
            try {
                const res = await getCatalogosApi(getSessionId());
                const d = await res.json();
                if (d.success) setCatalogos({ ejecutivos: d.ejecutivos || [], servicios: d.servicios || [], estadosComerciales: d.estadosComerciales || [], accionesSugeridas: d.accionesSugeridas || [] });
            } catch { /* */ }
        })();
    }, []);

    const cargar = async () => {
        setLoading(true);
        try {
            const res = await obtenerPersonaApi(getSessionId(), personaId);
            const payload = await res.json();
            if (payload.success) {
                setData(payload.persona);
                const p = payload.persona;
                setForm({
                    nombre: p.nombre || '', segundoNombre: p.segundoNombre || '', apellidos: p.apellidos || '',
                    fechaNacimiento: p.fechaNacimiento ? String(p.fechaNacimiento).slice(0, 10) : '',
                    rut: p.rut || '',
                    telefonos: (p.telefonos || []).map(t => t.telefono).join(', '),
                    correos: (p.correos || []).map(c => c.correo).join(', '),
                    direccion: p.direccion || '', comuna: p.comuna || '', region: p.region || '',
                    rubro: p.rubro || '', observaciones: p.observaciones || '',
                    ejecutivoId: p.ejecutivoId || '', etiquetasStr: (p.etiquetas || []).join(', '),
                    proximoContacto: p.proximoContacto ? String(p.proximoContacto).slice(0, 10) : '',
                    consentimiento: p.consentimiento !== false,
                    necesidad: p.necesidad || '', estadoComercial: p.estadoComercial || '', accionSiguiente: p.accionSiguiente || '',
                });
                setServiciosSel((p.serviciosInteres || []).map(s => s.id));
            }
        } catch { /* */ } finally { setLoading(false); }
    };

    // Al cambiar de persona se vuelve al estado de lectura y con el historial de
    // notas plegado: si quedara abierto, la ficha del siguiente prospecto se
    // abriría estirada por las notas de otro.
    useEffect(() => { cargar(); setIsEditing(false); setShowNotasTop(false); }, [personaId]);

    // ---- Agenda de acciones del prospecto (#5/#6/#7) ----
    const [acciones, setAcciones] = useState([]);
    const [nuevaAccion, setNuevaAccion] = useState({ tipo: 'llamar', fechaHora: '', titulo: '' });
    // La respuesta se descarta si mientras tanto se abrió OTRO prospecto: con la
    // red lenta, la agenda del anterior llegaba después y quedaba pintada en la
    // ficha del nuevo.
    const personaActual = React.useRef(personaId);
    personaActual.current = personaId;
    const cargarAcciones = async () => {
        const pedidoPara = personaId;
        try {
            const r = await listarAccionesApi(getSessionId(), pedidoPara);
            const d = await r.json();
            if (d.success && personaActual.current === pedidoPara) setAcciones(d.acciones || []);
        } catch { /* */ }
    };
    useEffect(() => { if (personaId) cargarAcciones(); }, [personaId]);
    const addAccion = async () => {
        if (!nuevaAccion.titulo.trim() && !nuevaAccion.fechaHora) { toast({ variant: 'destructive', title: 'Falta info', description: 'Pon un título o una fecha/hora.' }); return; }
        try {
            const r = await crearAccionApi(getSessionId(), personaId, { tipo: nuevaAccion.tipo, titulo: nuevaAccion.titulo.trim() || null, fechaHora: nuevaAccion.fechaHora || null });
            const d = await r.json(); if (!d.success) throw new Error(d.message);
            setNuevaAccion({ tipo: 'llamar', fechaHora: '', titulo: '' });
            cargarAcciones(); cargar();
        } catch (e) { toast({ variant: 'destructive', title: 'Error', description: e.message }); }
    };
    const toggleAccion = async (a) => {
        const nuevo = a.estado === 'completada' ? 'pendiente' : 'completada';
        setAcciones(prev => prev.map(x => x.id === a.id ? { ...x, estado: nuevo } : x));
        try { await conExito(completarAccionApi(getSessionId(), a.id, nuevo)); cargarAcciones(); cargar(); }
        catch (e) {
            // Antes se recargaba en silencio: el tilde desaparecía sin decir por qué.
            toast({ variant: 'destructive', title: 'No se pudo actualizar la acción', description: e.message });
            cargarAcciones();
        }
    };
    const delAccion = async (a) => {
        setAcciones(prev => prev.filter(x => x.id !== a.id));
        try { await conExito(eliminarAccionApi(getSessionId(), a.id)); cargar(); }
        catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo eliminar la acción', description: e.message });
            cargarAcciones();
        }
    };

    const set = (k) => (e) => setForm(prev => ({ ...prev, [k]: e.target.value }));

    // Arma el payload completo desde el formulario. Siempre se manda entero
    // (no parcial) porque el backend sobrescribe cada campo: un envío parcial
    // borraría los que no vengan.
    const construirPayload = (extra = {}) => ({
        ...form,
        telefonos: (form.telefonos || '').split(',').map(s => s.trim()).filter(Boolean),
        correos: (form.correos || '').split(',').map(s => s.trim()).filter(Boolean),
        ejecutivoId: form.ejecutivoId || null,
        etiquetas: (form.etiquetasStr || '').split(',').map(s => s.trim()).filter(Boolean),
        serviciosInteres: serviciosSel,
        proximoContacto: form.proximoContacto || null,
        consentimiento: form.consentimiento !== false,
        ...extra,
    });

    const guardar = async () => {
        setSaving(true);
        try {
            const res = await actualizarPersonaApi(getSessionId(), personaId, construirPayload());
            const payload = await res.json();
            if (!payload.success) throw new Error(payload.message);
            toast({ title: 'Cliente actualizado' });
            setIsEditing(false);
            await cargar();
            if (onChanged) onChanged();
        } catch (e) {
            toast({ variant: 'destructive', title: 'Error', description: e.message });
        } finally { setSaving(false); }
    };

    // Guardado al vuelo de un campo del resumen (Estado del cliente / Acción),
    // sin abrir el modo edición. Actualiza el formulario y persiste el todo.
    //
    // SOLO EL CAMPO QUE CAMBIÓ · 02-10-2026
    // Mandaba el formulario ENTERO (`construirPayload`). Con la ficha en modo
    // edición, eso guardaba de paso lo que la persona estaba escribiendo sin
    // haber apretado «Guardar»; y siempre reenviaba la lista de teléfonos y
    // correos, que el servidor borra y vuelve a insertar sin su `tipo`: cada
    // cambio rápido de estado le borraba el tipo a todos los teléfonos. El
    // servidor ya actualiza solo lo que llega.
    const guardarRapido = async (campo, valor) => {
        const previo = form[campo];
        setForm(prev => ({ ...prev, [campo]: valor }));
        try {
            const res = await actualizarPersonaApi(getSessionId(), personaId, { [campo]: valor });
            const payload = await res.json();
            if (!payload.success) throw new Error(payload.message);
            setData(prev => ({ ...prev, [campo]: valor }));
            if (onChanged) onChanged();
        } catch (e) {
            // La pantalla no puede quedar mostrando un valor que no se guardó.
            setForm(prev => ({ ...prev, [campo]: previo }));
            toast({ variant: 'destructive', title: 'Error', description: e.message });
        }
    };

    const addNota = async () => {
        if (!newNote.trim()) return;
        setSavingNote(true);
        try {
            const res = await agregarNotaPersonaApi(getSessionId(), personaId, newNote);
            const payload = await res.json();
            if (!payload.success) throw new Error(payload.message);
            setData(prev => ({ ...prev, notas: [payload.nota, ...(prev.notas || [])] }));
            setNewNote('');
        } catch (e) {
            toast({ variant: 'destructive', title: 'Error', description: e.message });
        } finally { setSavingNote(false); }
    };

    const [confirmDel, setConfirmDel] = useState(false);
    const eliminar = async () => {
        try {
            const res = await eliminarPersonaApi(getSessionId(), personaId);
            const payload = await res.json();
            if (!payload.success) throw new Error(payload.message);
            // A la papelera, con «Deshacer» (08-12-2026, #64).
            toast({
                title: 'Enviado a la papelera', description: 'Se puede restaurar desde la papelera de Prospectos.',
                action: <button className="text-[12px] font-medium underline" onClick={async () => {
                    try { await restaurarPersonaApi(getSessionId(), personaId); toast({ title: 'Restaurado' }); if (onChanged) onChanged(); }
                    catch (err) { toast({ variant: 'destructive', title: 'No se restauró', description: err.message }); }
                }}>Deshacer</button>,
            });
            if (onChanged) onChanged();
            onClose();
        } catch (e) {
            toast({ variant: 'destructive', title: 'Error', description: e.message });
        }
    };

    const cambiarEstado = async (estado) => {
        setShowEstado(false);
        if (estado === data.estado) return;
        // Al inactivar o perder, se pide el motivo (queda en el historial)
        let motivo = '';
        if (estado === 'inactivo' || estado === 'perdido') {
            motivo = window.prompt(`Motivo de "${estado}" (opcional):`, '') ?? '';
        }
        try {
            const res = await cambiarEstadoPersonaApi(getSessionId(), personaId, estado, motivo);
            const payload = await res.json();
            if (!payload.success) throw new Error(payload.message);
            toast({ title: 'Estado actualizado', description: estado });
            await cargar();
            if (onChanged) onChanged();
        } catch (e) {
            toast({ variant: 'destructive', title: 'Error', description: e.message });
        }
    };

    // ---- CONVOCAR UNA REUNIÓN CON ESTE CLIENTE ----
    // Se pide la fecha y se crea acá mismo. La reunión queda ligada a la persona
    // (persona_id), y por eso el servidor le manda solo la confirmación por
    // WhatsApp y correo, y su nota vuelve después a esta misma ficha.
    const [convocando, setConvocando] = useState(false);
    const convocarReunion = async () => {
        const ahora = new Date(Date.now() + 24 * 60 * 60 * 1000);   // mañana a esta hora
        ahora.setMinutes(0, 0, 0);
        const sugerido = `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}-${String(ahora.getDate()).padStart(2, '0')} ${String(ahora.getHours()).padStart(2, '0')}:00`;
        const texto = window.prompt(
            `¿Cuándo es la reunión con ${data.nombre || 'este cliente'}?\n\nFormato: AAAA-MM-DD HH:MM`, sugerido);
        if (!texto) return;
        const cuando = new Date(texto.trim().replace(' ', 'T'));
        if (Number.isNaN(cuando.getTime())) {
            toast({ variant: 'destructive', title: 'Fecha no válida', description: 'Usa el formato AAAA-MM-DD HH:MM' });
            return;
        }
        setConvocando(true);
        try {
            const nombre = [data.nombre, data.apellidos].filter(Boolean).join(' ');
            const r = await crearReunionApi(getSessionId(), {
                titulo: `Reunión con ${nombre || 'cliente'}`,
                iniciaAt: cuando.toISOString(),
                duracionMin: 30,
                personaId: personaId,
            });
            const d = await r.json();
            if (!d.success) throw new Error(d.message);
            const c = d.confirmacion || {};
            toast({
                title: 'Reunión agendada',
                description: (c.whatsapp || c.correo)
                    ? `Se le avisó por ${[c.whatsapp && 'WhatsApp', c.correo && 'correo'].filter(Boolean).join(' y ')}.`
                    : `No se pudo avisar al cliente: ${c.motivo || 'sin datos de contacto'}.`,
            });
            cargar();
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo agendar', description: e.message });
        } finally { setConvocando(false); }
    };

    const toggleServicio = (id) => setServiciosSel(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);

    // Marca o desmarca un servicio y lo GUARDA al toque, sin pasar por "editar".
    // El toggle de arriba solo mueve el estado local y sirve dentro del formulario
    // de edición; acá el vendedor está mirando la ficha y anota lo que le pidieron.
    const toggleServicioYGuardar = async (id) => {
        const nuevos = serviciosSel.includes(id) ? serviciosSel.filter(x => x !== id) : [...serviciosSel, id];
        setServiciosSel(nuevos);
        try {
            // Solo los servicios: el formulario entero reescribía teléfonos y
            // correos (ver guardarRapido).
            const res = await actualizarPersonaApi(getSessionId(), personaId,
                { serviciosInteres: nuevos });
            const payload = await res.json();
            if (!payload.success) throw new Error(payload.message);
            if (onChanged) onChanged();
        } catch (e) {
            setServiciosSel(serviciosSel);   // se deshace: la pantalla no miente
            toast({ variant: 'destructive', title: 'Error', description: e.message });
        }
    };

    // Crea un servicio que no está en el catálogo y lo deja marcado. Nace de la
    // realidad de la planilla: "bloqueo de factura" lo pedían 47 de 133 prospectos
    // y no existía como servicio, así que se escribía a mano en el texto libre.
    // Recibe el nombre por parámetro —y no de un input propio— porque ahora el
    // texto lo tiene el desplegable de servicios.
    const agregarServicioPorNombre = async (texto) => {
        const nombre = (texto || '').trim();
        if (!nombre || creandoServicio) return;
        const yaEsta = catalogos.servicios.find(s => s.nombre.toLowerCase() === nombre.toLowerCase());
        if (yaEsta) {                       // no se duplica: se marca el que ya existe
            if (!serviciosSel.includes(yaEsta.id)) await toggleServicioYGuardar(yaEsta.id);
            return;
        }
        setCreandoServicio(true);
        try {
            const r = await crearServicioApi(getSessionId(), nombre);
            const d = await r.json();
            if (!d.success) throw new Error(d.message);
            setCatalogos(prev => ({ ...prev, servicios: [...prev.servicios, d.servicio] }));
            await toggleServicioYGuardar(d.servicio.id);
        } catch (e) {
            toast({ variant: 'destructive', title: 'Error', description: e.message });
        } finally { setCreandoServicio(false); }
    };

    // Buscar empresas para asociar
    useEffect(() => {
        if (!empQuery.trim()) { setEmpResults([]); return; }
        const t = setTimeout(async () => {
            try { const r = await getEmpresasListaApi(getSessionId(), empQuery); const d = await r.json(); if (d.success) setEmpResults(d.empresas || []); } catch { /* */ }
        }, 350);
        return () => clearTimeout(t);
    }, [empQuery]);

    const asociar = async (empresaId) => {
        try {
            const r = await asociarEmpresaApi(getSessionId(), personaId, { empresaId, principal: (data.empresas || []).length === 0 });
            const d = await r.json(); if (!d.success) throw new Error(d.message);
            setEmpQuery(''); setEmpResults([]); await cargar();
        } catch (e) { toast({ variant: 'destructive', title: 'Error', description: e.message }); }
    };
    const crearEmpresa = async () => {
        if (!nuevaEmp.razonSocial.trim() || !nuevaEmp.rut.trim()) { toast({ variant: 'destructive', title: 'Faltan datos', description: 'Razón social y RUT son obligatorios.' }); return; }
        setSavingEmp(true);
        try {
            const r = await crearEmpresaParaPersonaApi(getSessionId(), personaId, nuevaEmp);
            const d = await r.json(); if (!d.success) throw new Error(d.message);
            toast({ title: d.empresa?.reusada ? 'Empresa asociada (ya existía)' : 'Empresa creada y asociada' });
            setNuevaEmp({ razonSocial: '', rut: '', giro: '' }); setNuevaEmpOpen(false);
            await cargar();
        } catch (e) { toast({ variant: 'destructive', title: 'Error', description: e.message }); }
        finally { setSavingEmp(false); }
    };

    const desasociar = async (empresaId) => {
        try { const r = await desasociarEmpresaApi(getSessionId(), personaId, empresaId); const d = await r.json(); if (!d.success) throw new Error(d.message); await cargar(); }
        catch (e) { toast({ variant: 'destructive', title: 'Error', description: e.message }); }
    };

    const guardarNotaEdit = async (notaId) => {
        try {
            const r = await editarNotaApi(getSessionId(), notaId, editNotaTxt);
            const d = await r.json(); if (!d.success) throw new Error(d.message);
            setData(prev => ({ ...prev, notas: prev.notas.map(n => n.id === notaId ? { ...n, texto: editNotaTxt } : n) }));
            setEditNotaId(null); setEditNotaTxt('');
        } catch (e) { toast({ variant: 'destructive', title: 'Error', description: e.message }); }
    };

    const [confirmNota, setConfirmNota] = useState(null); // id de nota pendiente de confirmar borrado
    const eliminarNota = async (notaId) => {
        // Optimista: quita la nota de inmediato; si falla, se recarga.
        setData(prev => ({ ...prev, notas: (prev.notas || []).filter(n => n.id !== notaId) }));
        setConfirmNota(null);
        try {
            const r = await eliminarNotaApi(getSessionId(), notaId);
            const d = await r.json(); if (!d.success) throw new Error(d.message);
        } catch (e) {
            toast({ variant: 'destructive', title: 'Error', description: e.message });
            cargar();
        }
    };

    // Buscar personas para fusionar
    useEffect(() => {
        if (!mergeOpen || !mergeQuery.trim()) { setMergeResults([]); return; }
        const t = setTimeout(async () => {
            try {
                const r = await listarPersonasApi(getSessionId(), { q: mergeQuery });
                const d = await r.json();
                if (d.success) setMergeResults((d.personas || []).filter(p => p.id !== personaId).slice(0, 6));
            } catch { /* */ }
        }, 350);
        return () => clearTimeout(t);
    }, [mergeOpen, mergeQuery, personaId]);

    const fusionar = async (dupId) => {
        if (!window.confirm('Se absorberá ese registro en este cliente y se eliminará. ¿Continuar?')) return;
        try {
            const r = await fusionarPersonaApi(getSessionId(), personaId, dupId);
            const d = await r.json(); if (!d.success) throw new Error(d.message);
            toast({ title: 'Registros fusionados' });
            setMergeOpen(false); setMergeQuery('');
            await cargar(); if (onChanged) onChanged();
        } catch (e) { toast({ variant: 'destructive', title: 'Error', description: e.message }); }
    };

    const nombreCompleto = data ? [data.nombre, data.segundoNombre, data.apellidos].filter(Boolean).join(' ') || '(sin nombre)' : '';

    return (
        <motion.div
            initial={{ opacity: 0, x: 50 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 50 }}
            className={panel
                ? 'w-full h-full bg-[#faf7f2] border-l border-[#efe8dd] flex flex-col overflow-hidden shadow-2xl'
                : 'w-full lg:w-2/5 bg-white backdrop-blur-3xl border border-[#efe8dd] rounded-2xl flex flex-col overflow-hidden shadow-2xl h-full min-h-[560px]'}
        >
            {loading || !data ? (
                <div className="flex-1 flex items-center justify-center text-slate-400"><Loader2 className="animate-spin" /></div>
            ) : (
                <>
                    {panel ? (
                        <CabeceraProspecto data={data} resumen={resumenLista} posicion={posicion} sessionId={getSessionId()}
                            onAnterior={onAnterior} onSiguiente={onSiguiente} onClose={onClose}
                            onEditar={() => setIsEditing((v) => !v)} editando={isEditing}
                            onEliminar={() => { if (window.confirm('¿Enviar a la papelera? Se puede restaurar.')) eliminar(); }}
                            onRegistrar={(p, canal) => onRegistrar?.({ ...p, id: personaId }, canal)}
                            onPerder={(p) => onPerder?.({ ...p, id: personaId })}
                            onConvertir={(p) => convertirPersona({ ...p, id: personaId, rut: data.rut })}
                            onEtapa={async (e) => { await guardarRapido('estadoComercial', e); await cargar(); }}
                            onConvocar={convocarReunion} convocando={convocando}
                            onCotizar={() => document.getElementById('ficha-cotizaciones')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                            onRevivido={() => { cargar(); if (onChanged) onChanged(); }} />
                    ) : (<>
                    {/* Cabecera */}
                    <div className="p-5 border-b border-[#efe8dd] bg-gradient-to-r from-blue-900/30 to-transparent shrink-0">
                        <div className="flex gap-3 items-center">
                            <div className="w-12 h-12 rounded-xl bg-blue-500/20 flex items-center justify-center text-blue-600 shrink-0"><User size={24} /></div>
                            <div className="min-w-0 flex-1">
                                <h2 className="text-base font-black text-slate-900 truncate">{nombreCompleto}</h2>
                                {data.rut && <span className="text-xs text-slate-500 font-mono">{data.rut}</span>}
                            </div>
                            <div className="flex gap-1">
                                <button onClick={() => setIsEditing(!isEditing)} className={`p-2 rounded-xl border transition-colors ${isEditing ? 'bg-blue-500/20 border-blue-500/50 text-blue-600' : 'bg-slate-50 border-transparent text-slate-500 hover:text-slate-900'}`}><Edit size={16} /></button>
                                {confirmDel ? (
                                    <button onClick={eliminar} title="Confirmar eliminación" className="px-2.5 py-2 rounded-xl bg-red-600 text-white text-[10px] font-black uppercase">¿Eliminar?</button>
                                ) : (
                                    <button onClick={() => setConfirmDel(true)} title="Eliminar (a papelera)" className="p-2 rounded-xl bg-slate-50 text-slate-500 hover:text-red-500"><Trash2 size={16} /></button>
                                )}
                                <button onClick={onClose} className="p-2 rounded-xl bg-slate-50 text-slate-500 hover:text-red-500"><X size={16} /></button>
                            </div>
                        </div>

                        {/* Contacto directo en el resumen */}
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2">
                            {(data.telefonos || []).slice(0, 1).map((t, i) => (
                                <a key={i} href={`tel:${t.telefono}`} className="flex items-center gap-1.5 text-xs text-slate-600 hover:text-emerald-600"><Phone size={12} className="text-emerald-600" /> {t.telefono}</a>
                            ))}
                            {(data.correos || []).slice(0, 1).map((c, i) => (
                                <a key={i} href={`mailto:${c.correo}`} className="flex items-center gap-1.5 text-xs text-slate-600 hover:text-emerald-600 truncate max-w-[220px]"><Mail size={12} className="text-slate-400" /> {c.correo}</a>
                            ))}
                            {(data.telefonos || []).length === 0 && (data.correos || []).length === 0 && (
                                <span className="text-[10px] text-slate-400 italic">Sin contacto registrado</span>
                            )}
                            {/* CONVOCAR DESDE ACÁ. Uno se da cuenta de que hay que
                                reunirse mirando la ficha del cliente, no entrando a
                                la sección de reuniones: obligar a cambiar de pantalla
                                y volver a buscar a la persona es perder el impulso.
                                La reunión nace ligada a este cliente, así que su nota
                                vuelve sola a esta misma ficha. */}
                            <button onClick={convocarReunion} disabled={convocando}
                                title="Agendar una reunión con este cliente"
                                className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-emerald-700 ml-auto disabled:opacity-50">
                                {convocando ? <Loader2 size={12} className="animate-spin" /> : <Video size={12} />} Convocar
                            </button>
                        </div>

                        {/* Estado del ciclo (prospecto/activo/…) — controla la conversión a cliente.
                            La conversión va ACÁ, al lado del estado que cambia, y no como una
                            barra ancha al final del bloque: es la acción que más se usa en esta
                            pantalla y antes había que bajar la vista para encontrarla. */}
                        <div className="flex items-center gap-2 mt-3 relative">
                            <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest">Estado:</span>
                            <button onClick={() => setShowEstado(!showEstado)} className={`flex items-center gap-1 text-[10px] font-black px-2.5 py-1 rounded-full border uppercase ${ESTADO_STYLE[data.estado] || 'text-red-700 border-red-400/30 bg-red-400/10'}`}>
                                {data.estado} <ChevronDown size={12} />
                            </button>
                            {showEstado && (
                                <div className="absolute top-full left-12 mt-1 bg-white border border-[#efe8dd] rounded-xl shadow-2xl p-1 z-20">
                                    {ESTADOS.map(e => (
                                        <button key={e} onClick={() => cambiarEstado(e)} className={`block w-full text-left px-4 py-1.5 text-[10px] uppercase font-bold rounded-lg hover:bg-slate-100 ${e === data.estado ? 'text-blue-600' : 'text-slate-600'}`}>{e}</button>
                                    ))}
                                </div>
                            )}
                            {data.estado === 'prospecto' && (
                                <button onClick={() => convertirPersona({ id: personaId, nombreCompleto: [data.nombre, data.apellidos].filter(Boolean).join(' '), rut: data.rut })} title="Convertir en cliente: crea su empresa"
                                    className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider transition-colors">
                                    <CheckCircle2 size={12} /> Convertir
                                </button>
                            )}
                            {data.estado === 'activo' && (
                                <button onClick={() => cambiarEstado('inactivo')} title="Marcar este cliente como inactivo"
                                    className="flex items-center gap-1.5 bg-white hover:bg-slate-50 border border-[#efe8dd] text-slate-600 rounded-lg px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider transition-colors">
                                    <UserMinus size={12} /> Inactivar
                                </button>
                            )}
                            <span className="text-[9px] text-slate-400 ml-auto uppercase tracking-widest">{data.origen}</span>
                        </div>

                        {/* QUÉ NECESITA · dos partes, a propósito.
                            Era un solo cuadro de texto y ahí se mezclaban dos cosas distintas:
                            QUÉ servicio quiere ("ce", "conta", "bloqueo") y EL CASO ("barra
                            móvil", "deuda de 5 millones en 6 meses"). Con todo junto no se
                            podía contar cuántos piden cada servicio —y era lo que más se
                            preguntaba—. Arriba se marca el servicio, abajo se cuenta el caso;
                            el detalle sigue siendo libre porque cada venta es distinta. */}
                        <div className="mt-3">
                            <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1 mb-1.5"><Target size={11} /> Qué necesita</span>
                            {/* Los 18 servicios ya no se pintan todos: ocupaban seis filas de
                                una ficha angosta y empujaban las notas fuera de la vista.
                                Ahora solo se ven los elegidos, como burbujas, y el resto vive
                                en el desplegable con buscador. El alta al vuelo no se perdió:
                                si lo escrito no está en el catálogo, el desplegable lo ofrece
                                crear. */}
                            <div className="mb-1.5">
                                <SelectorServicios
                                    servicios={catalogos.servicios}
                                    seleccionados={serviciosSel}
                                    onToggle={toggleServicioYGuardar}
                                    onCrear={agregarServicioPorNombre}
                                    creando={creandoServicio}
                                />
                            </div>
                            <textarea key={`nec-top-${personaId}`} defaultValue={data.necesidad || ''} rows={2}
                                onBlur={(e) => { const v = e.target.value.trim(); if (v !== (data.necesidad || '')) guardarRapido('necesidad', v); }}
                                placeholder="El caso: rubro, socios, deuda, lo que haya que recordar…"
                                className="w-full bg-white border border-[#efe8dd] rounded-lg p-2 text-xs text-slate-900 outline-none focus:border-emerald-500 resize-none placeholder:text-slate-400" />
                        </div>

                        {/* Estado del cliente (situación comercial) + Acción — editables al vuelo */}
                        <div className="grid grid-cols-2 gap-2 mt-3">
                            <div className="flex flex-col gap-1">
                                <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1"><Target size={11} /> Estado del cliente</span>
                                {/* Lista CERRADA a propósito. Como campo libre terminó con 65
                                    valores distintos para 133 prospectos —y con claves del SII
                                    escritas dentro—, así que dejó de servir para filtrar. Lo
                                    que no es un estado va a las notas o a la agenda. */}
                                <select value={data.estadoComercial || ''} key={`ec-${personaId}`}
                                    onChange={(e) => guardarRapido('estadoComercial', e.target.value)}
                                    className="bg-white border border-[#efe8dd] rounded-lg px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-emerald-500 cursor-pointer">
                                    <option value="">Sin definir</option>
                                    {(catalogos.estadosComerciales || []).map(s => <option key={s} value={s}>{s}</option>)}
                                </select>
                            </div>
                            <div className="flex flex-col gap-1">
                                <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1"><ArrowRight size={11} /> Acción (próximo paso)</span>
                                <input list="drawer-acciones" defaultValue={data.accionSiguiente || ''} key={`ac-${personaId}`}
                                    onBlur={(e) => { const v = e.target.value.trim(); if (v !== (data.accionSiguiente || '')) guardarRapido('accionSiguiente', v); }}
                                    placeholder="Llamar, WhatsApp…"
                                    className="bg-white border border-[#efe8dd] rounded-lg px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-emerald-500 placeholder:text-slate-400" />
                                <datalist id="drawer-acciones">
                                    {(catalogos.accionesSugeridas || []).map(s => <option key={s} value={s} />)}
                                </datalist>
                            </div>
                        </div>

                        {/* La conversión y el marcar inactivo subieron junto al estado, arriba. */}
                        {data.estado === 'inactivo' && (
                            <button onClick={() => cambiarEstado('activo')} className="mt-3 w-full flex items-center justify-center gap-2 bg-emerald-600/80 hover:bg-emerald-600 text-white rounded-xl py-2 text-[10px] font-black uppercase tracking-widest transition-colors">
                                <CheckCircle2 size={14} /> Reactivar Cliente
                            </button>
                        )}

                        {/* LA ÚLTIMA NOTA, ARRIBA · pedido de Felipe (08-09):
                            «lo primero que el vendedor quiere ver son qué necesita y las
                            últimas notas y su historial. Sugiero poner la última nota y al
                            apretar un botón desplegar el resto del historial».

                            Las notas existían solo en la tarjeta de abajo, que quedaba fuera
                            de la vista: para saber en qué había quedado la conversación
                            —que es justo lo que uno mira antes de llamar— había que bajar.
                            Acá va SOLO la última; el resto se despliega y se lee en su
                            propio cuadro con scroll, para no volver a estirar la cabecera.
                            Escribir, buscar y editar notas siguen abajo: son otra tarea. */}
                        {(data.notas || []).length > 0 && (
                            <div className="mt-3 border-t border-[#efe8dd] pt-3">
                                <div className="flex items-center gap-1 mb-1.5">
                                    <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1"><Clock size={11} /> Última nota</span>
                                    {data.notas.length > 1 && (
                                        <button onClick={() => setShowNotasTop(!showNotasTop)}
                                            title={showNotasTop ? 'Ocultar el historial' : 'Ver el resto del historial'}
                                            className="ml-auto flex items-center gap-1 text-[9px] font-black uppercase tracking-widest text-slate-400 hover:text-emerald-700">
                                            {showNotasTop ? 'Ocultar' : `Historial (${data.notas.length})`}
                                            <ChevronDown size={11} className={showNotasTop ? 'rotate-180' : ''} />
                                        </button>
                                    )}
                                </div>
                                <p className="text-xs text-slate-700 whitespace-pre-wrap">{data.notas[0].texto}</p>
                                <p className="text-[9px] text-slate-400 mt-0.5">{data.notas[0].fecha} · {data.notas[0].autor}</p>
                                {showNotasTop && (
                                    <div className="mt-2 space-y-2 max-h-40 overflow-y-auto pr-1 border-t border-[#efe8dd] pt-2 scrollbar-thin scrollbar-thumb-white/10">
                                        {data.notas.slice(1).map(n => (
                                            <div key={n.id}>
                                                <p className="text-[11px] text-slate-600 whitespace-pre-wrap">{n.texto}</p>
                                                <p className="text-[9px] text-slate-400">{n.fecha} · {n.autor}</p>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    </>)}
                    {/* Contenido */}
                    <div className="flex-1 overflow-y-auto p-4 md:p-5 space-y-4 scrollbar-thin scrollbar-thumb-white/10">
                        {panel && (<>
                            {/* Qué necesita: servicio + el caso (#27) */}
                            <section className="bg-white border border-[#efe8dd] rounded-xl p-3">
                                <h3 className="text-[13px] font-semibold text-slate-900 mb-2 flex items-center gap-1.5"><Target size={14} /> Qué necesita</h3>
                                <div className="mb-2">
                                    <SelectorServicios servicios={catalogos.servicios} seleccionados={serviciosSel}
                                        onToggle={toggleServicioYGuardar} onCrear={agregarServicioPorNombre} creando={creandoServicio} />
                                </div>
                                <textarea key={`nec-panel-${personaId}`} defaultValue={data.necesidad || ''} rows={2}
                                    onBlur={(e) => { const v = e.target.value.trim(); if (v !== (data.necesidad || '')) guardarRapido('necesidad', v); }}
                                    placeholder="El caso: rubro, socios, deuda, lo que pidió…"
                                    className="w-full bg-white border border-[#e5ddd0] rounded-lg p-2 text-[13px] text-slate-900 outline-none focus:border-[#199b4d] resize-none placeholder:text-slate-400" />
                            </section>
                            <ProximoPaso personaId={personaId} acciones={acciones}
                                onCambio={() => { cargarAcciones(); cargar(); if (onChanged) onChanged(); }}
                                onCompletar={(a) => toggleAccion(a)} onBorrar={(a) => delAccion(a)} />
                            <ConversacionWhatsapp personaId={personaId} sessionId={getSessionId()} />
                            <LineaDeTiempo data={data} acciones={acciones} guardandoNota={savingNote}
                                onNota={async (t) => {
                                    setSavingNote(true);
                                    try {
                                        const res = await agregarNotaPersonaApi(getSessionId(), personaId, t);
                                        const payload = await res.json();
                                        if (!payload.success) throw new Error(payload.message);
                                        setData(prev => ({ ...prev, notas: [{ ...payload.nota, at: new Date().toISOString() }, ...(prev.notas || [])] }));
                                        if (onChanged) onChanged();
                                        return true;
                                    } catch (e) { toast({ variant: 'destructive', title: 'No se guardó la nota', description: e.message }); return false; }
                                    finally { setSavingNote(false); }
                                }}
                                onEditarNota={async (id, t) => {
                                    try {
                                        const r = await editarNotaApi(getSessionId(), id, t);
                                        const d = await r.json(); if (!d.success) throw new Error(d.message);
                                        setData(prev => ({ ...prev, notas: prev.notas.map(n => n.id === id ? { ...n, texto: t } : n) }));
                                    } catch (e) { toast({ variant: 'destructive', title: 'Error', description: e.message }); }
                                }}
                                onBorrarNota={(id) => eliminarNota(id)} />
                        </>)}
                        {!panel && (<>
                        {/* AGENDA DE ACCIONES · qué hacer y cuándo (#5/#6/#7)
                            BAJÓ DESDE LA CABECERA (08-09). La cabecera no tiene scroll —es
                            `shrink-0`— así que todo lo que crecía ahí se lo comía al cuerpo:
                            con la agenda arriba quedaba una franja de unos pocos píxeles para
                            recorrer notas, tickets, reuniones e información. Es el pedido
                            «queda un pequeño espacio para moverse haciendo scroll». Arriba
                            queda lo que se LEE de un vistazo; acá abajo lo que se TRABAJA. */}
                        <div className="bg-white border border-[#efe8dd] rounded-2xl p-4">
                            <h3 className="text-[13px] font-semibold text-slate-900 mb-3 flex items-center gap-2"><Clock size={14} /> Agenda de acciones</h3>
                            <div className="space-y-1 mb-2">
                                {acciones.length === 0 && <p className="text-[10px] text-slate-400 italic">Sin acciones agendadas.</p>}
                                {acciones.map(a => {
                                    const hecha = a.estado === 'completada';
                                    return (
                                        <div key={a.id} className="flex items-start gap-2 group bg-slate-50 border border-[#efe8dd] rounded-lg px-2 py-1.5">
                                            <button onClick={() => toggleAccion(a)} className="shrink-0 mt-0.5" title={hecha ? 'Reabrir' : 'Completar'}>
                                                {hecha ? <CheckCircle2 size={14} className="text-emerald-500" /> : <Clock size={14} className="text-slate-300 hover:text-emerald-500" />}
                                            </button>
                                            <div className="min-w-0 flex-1">
                                                <p className={`text-[11px] font-bold ${hecha ? 'text-slate-400 line-through' : 'text-slate-700'}`}>{a.titulo || a.tipo}</p>
                                                <p className="text-[9px] text-slate-400 capitalize">{a.tipo}{a.fechaHora ? ` · ${new Date(a.fechaHora).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}</p>
                                            </div>
                                            <button onClick={() => delAccion(a)} className="text-slate-300 hover:text-red-500 opacity-0 group-hover:opacity-100 shrink-0 mt-0.5"><Trash2 size={11} /></button>
                                        </div>
                                    );
                                })}
                            </div>
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-1.5">
                                <select value={nuevaAccion.tipo} onChange={(e) => setNuevaAccion(a => ({ ...a, tipo: e.target.value }))} className="bg-white border border-[#efe8dd] rounded-lg px-2 py-1.5 text-xs outline-none focus:border-emerald-500 cursor-pointer">
                                    <option value="llamar">Llamar</option><option value="reunion">Reunión</option><option value="seguimiento">Seguimiento</option><option value="prospectar">Prospectar</option><option value="otro">Otro</option>
                                </select>
                                <input type="datetime-local" value={nuevaAccion.fechaHora} onChange={(e) => setNuevaAccion(a => ({ ...a, fechaHora: e.target.value }))} className="bg-white border border-[#efe8dd] rounded-lg px-2 py-1.5 text-xs outline-none focus:border-emerald-500" />
                                <input value={nuevaAccion.titulo} onChange={(e) => setNuevaAccion(a => ({ ...a, titulo: e.target.value }))} placeholder="Ej: Llamar a Marleny 13:30" className="bg-white border border-[#efe8dd] rounded-lg px-2 py-1.5 text-xs outline-none focus:border-emerald-500" />
                                <button onClick={addAccion} className="bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg px-2 py-1.5 text-[10px] font-black uppercase tracking-widest flex items-center justify-center gap-1"><Plus size={12} /> Agendar</button>
                            </div>
                        </div>

                        {/* Notas — lo primero de la ficha: es el trabajo del día a día */}
                        <div className="bg-white border border-[#efe8dd] rounded-2xl p-4">
                            <h3 className="text-[13px] font-semibold text-slate-900 mb-3 flex items-center gap-2"><Clock size={14} /> Notas</h3>
                            <div className="flex gap-2 mb-4">
                                <input value={newNote} onChange={(e) => setNewNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addNota()} placeholder="Escribe una nota..." className="flex-1 bg-slate-50 border border-[#efe8dd] rounded-xl p-2.5 text-xs text-slate-900 outline-none focus:border-emerald-500 placeholder:text-slate-400" />
                                <Button onClick={addNota} disabled={savingNote || !newNote.trim()} className="bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl px-4 h-auto"><Send size={16} /></Button>
                            </div>
                            {(data.notas || []).length > 0 && (
                                <div className="relative mb-3">
                                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={13} />
                                    <input value={notaSearch} onChange={(e) => setNotaSearch(e.target.value)} placeholder="Buscar en notas..." className="w-full bg-slate-50 border border-[#efe8dd] rounded-lg pl-9 pr-3 py-1.5 text-xs text-slate-900 outline-none focus:border-emerald-500 placeholder:text-slate-400" />
                                </div>
                            )}
                            {(() => {
                                const filtradas = (data.notas || []).filter(n => !notaSearch.trim() || n.texto.toLowerCase().includes(notaSearch.trim().toLowerCase()));
                                if (filtradas.length === 0) return <p className="text-xs text-slate-400 italic text-center py-2">{notaSearch ? 'Sin coincidencias.' : 'Sin notas aún.'}</p>;
                                return (
                                    <div className="space-y-3 max-h-60 overflow-y-auto pr-2 scrollbar-thin scrollbar-thumb-white/10">
                                        {filtradas.map((n) => (
                                            <div key={n.id} className="border-b border-[#efe8dd] pb-2 last:border-0">
                                                <div className="flex items-center gap-1.5 mb-1 text-slate-400">
                                                    <Clock size={10} /> <span className="text-[9px] font-black tracking-widest">{n.fecha}</span>
                                                    <span className="text-[9px] text-slate-400">· {n.autor}</span>
                                                    {n.esIa && <span className="text-[8px] text-purple-600 font-black">IA</span>}
                                                    {editNotaId !== n.id && (
                                                        <div className="ml-auto flex items-center gap-1.5">
                                                            {confirmNota === n.id ? (
                                                                <>
                                                                    <button onClick={() => eliminarNota(n.id)} className="text-[9px] font-black uppercase text-red-600 hover:text-red-700">Eliminar</button>
                                                                    <button onClick={() => setConfirmNota(null)} className="text-[9px] font-bold text-slate-400 hover:text-slate-600">Cancelar</button>
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <button onClick={() => { setEditNotaId(n.id); setEditNotaTxt(n.texto); }} title="Editar" className="text-slate-400 hover:text-blue-600"><Pencil size={11} /></button>
                                                                    <button onClick={() => setConfirmNota(n.id)} title="Eliminar" className="text-slate-400 hover:text-red-500"><Trash2 size={11} /></button>
                                                                </>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                                {editNotaId === n.id ? (
                                                    <div className="flex flex-col gap-1.5">
                                                        <textarea rows={2} value={editNotaTxt} onChange={(e) => setEditNotaTxt(e.target.value)} className="bg-slate-50 border border-[#efe8dd] rounded-lg p-2 text-xs text-slate-900 outline-none focus:border-emerald-500 resize-none" />
                                                        <div className="flex gap-2">
                                                            <button onClick={() => setEditNotaId(null)} className="flex-1 text-[10px] font-bold text-slate-500 bg-slate-50 rounded py-1">Cancelar</button>
                                                            <button onClick={() => guardarNotaEdit(n.id)} disabled={!editNotaTxt.trim()} className="flex-1 text-[10px] font-bold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-40 rounded py-1">Guardar</button>
                                                        </div>
                                                    </div>
                                                ) : <p className="text-xs text-slate-700">{n.texto}</p>}
                                            </div>
                                        ))}
                                    </div>
                                );
                            })()}
                        </div>

                        </>)}
                        {/* REUNIONES CON ESTE CLIENTE, Y LO QUE SE ACORDÓ.
                            La nota de una reunión vivía solo dentro de la reunión,
                            así que al mes siguiente —cuando uno viene a buscar «qué
                            le dijimos a este cliente»— había que acordarse de que
                            hubo una y de la fecha. Acá es donde se busca. */}
                        {/* COTIZACIONES · 01-12-2026 (VENTA · Cotizaciones). Al enviar una,
                            la etapa avanza a «Propuesta enviada» y queda una nota: se recarga la ficha. */}
                        <div id="ficha-cotizaciones" className="scroll-mt-2"><CotizacionesPersona personaId={personaId} sessionId={getSessionId()} onCambio={() => { cargar(); if (onChanged) onChanged(); }} /></div>
                        {/* 01-12-2026: usar una plantilla de tareas (p. ej. «Formaliza tu pyme», 18 pasos)
                            ya ligada a esta ficha. Lo creado sale en «Tickets». */}
                        <ProcesoCreacionEmpresa personaId={personaId} sessionId={getSessionId()} onCreado={cargar}
                            />

                        {/* LOS TICKETS DE ESTE PROSPECTO · CRM-003.
                            El caso Miguel: contrató creación de empresa, existe
                            un ticket con su nombre, y las dos cosas vivían
                            separadas. `tarea.persona_id` existía desde siempre y
                            el formulario de tarea ya dejaba elegir prospecto,
                            pero acá no se veía el resultado —así que vincular no
                            servía de nada y nadie lo hacía—. */}
                        {(data.tareas || []).length > 0 && (
                            <div className="bg-white border border-[#efe8dd] rounded-2xl p-4">
                                <h3 className="text-[13px] font-semibold text-slate-900 mb-3 flex items-center gap-2">
                                    <ListChecks size={14} /> Tickets ({data.tareas.length})
                                </h3>
                                <div className="space-y-2">
                                    {data.tareas.map(t => {
                                        const cerrada = t.estado === 'completada' || t.estado === 'cancelada';
                                        return (
                                            <div key={t.id} className="border-b border-[#efe8dd] pb-2 last:border-0 last:pb-0">
                                                <div className="flex items-center gap-2 min-w-0">
                                                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                                        t.estado === 'completada' ? 'bg-slate-300'
                                                        : t.estado === 'cancelada' ? 'bg-red-300'
                                                        : t.prioridad === 'critica' ? 'bg-rose-500'
                                                        : t.prioridad === 'alta' ? 'bg-orange-400' : 'bg-emerald-500'}`} />
                                                    <span className={`text-[11px] truncate flex-1 ${
                                                        cerrada ? 'text-slate-400' : 'text-slate-700'}`}>
                                                        {t.titulo}
                                                    </span>
                                                    {t.subtareas > 0 && (
                                                        <span className="text-[10px] text-slate-400 shrink-0 tabular-nums">
                                                            {t.subtareasHechas}/{t.subtareas}
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="flex items-center gap-2 mt-0.5 pl-3.5 text-[10px] text-slate-400">
                                                    {t.proyectoNombre && <span className="truncate">{t.proyectoNombre}</span>}
                                                    {t.responsableNombre && <span className="truncate">· {t.responsableNombre}</span>}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        {!panel && (data.reuniones || []).length > 0 && (
                            <div className="bg-white border border-[#efe8dd] rounded-2xl p-4">
                                <h3 className="text-[13px] font-semibold text-slate-900 mb-3 flex items-center gap-2">
                                    <Video size={14} /> Reuniones ({data.reuniones.length})
                                </h3>
                                <div className="space-y-2">
                                    {data.reuniones.map(r => (
                                        <div key={r.id} className="border-b border-[#efe8dd] pb-2 last:border-0 last:pb-0">
                                            <div className="flex items-center gap-2 min-w-0">
                                                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                                    r.estado === 'terminada' ? 'bg-slate-300'
                                                    : r.estado === 'cancelada' ? 'bg-red-300' : 'bg-emerald-500'}`} />
                                                <span className={`text-[11px] truncate flex-1 ${
                                                    r.estado === 'cancelada' ? 'line-through text-slate-400' : 'text-slate-700'}`}>
                                                    {r.titulo}
                                                </span>
                                                {r.fecha && <span className="text-[10px] text-slate-400 shrink-0 tabular-nums">{r.fecha}</span>}
                                            </div>
                                            {/* La nota es la razón de tener las reuniones acá adentro
                                                y no en Meet: es lo que se acordó. */}
                                            {r.notas && (
                                                <p className="text-[10px] text-slate-500 mt-1 pl-3.5 whitespace-pre-wrap">{r.notas}</p>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* Historial de estado (en el panel va dentro del Historial único) */}
                        {!panel && (data.historialEstado || []).length > 0 && (
                            <div className="bg-white border border-[#efe8dd] rounded-2xl p-4">
                                <button onClick={() => setShowHist(!showHist)} className="w-full flex items-center justify-between text-[10px] font-black text-slate-500 uppercase tracking-widest">
                                    <span className="flex items-center gap-2"><History size={14} /> Historial de estado ({data.historialEstado.length})</span>
                                    <ChevronDown size={14} className={showHist ? 'rotate-180' : ''} />
                                </button>
                                {showHist && (
                                    <div className="space-y-1.5 mt-3">
                                        {data.historialEstado.map((h, i) => (
                                            <div key={i} className="text-[10px] border-b border-[#efe8dd] pb-1 last:border-0">
                                                <span className="text-slate-600">{h.anterior || '—'} → <span className="text-blue-700">{h.nuevo}</span></span>
                                                <span className="text-slate-400"> · {h.fecha} · {h.autor}{h.motivo ? ` · ${h.motivo}` : ''}</span>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}

                        {panel && <VentaProspecto key={`venta-${personaId}`} data={data} sessionId={getSessionId()} onCambio={() => { cargar(); if (onChanged) onChanged(); }} />}
                        {/* Datos */}
                        <div className="bg-white border border-[#efe8dd] rounded-2xl p-4">
                            <h3 className="text-[13px] font-semibold text-slate-900 mb-3 flex items-center gap-2"><User size={14} /> Información</h3>

                            {/* "Qué necesita" subió al resumen, arriba: tenerlo dos veces en la
                                misma pantalla invitaba a editarlo en un lado y leerlo en el otro. */}

                            {isEditing ? (
                                <div className="grid grid-cols-2 gap-3">
                                    <Field label="Nombre"><input className={inputClass} value={form.nombre} onChange={set('nombre')} /></Field>
                                    <Field label="Apellidos"><input className={inputClass} value={form.apellidos} onChange={set('apellidos')} /></Field>
                                    <Field label="RUT"><input className={inputClass} value={form.rut} onChange={set('rut')} /></Field>
                                    <Field label="Fecha nac."><input type="date" className={inputClass} value={form.fechaNacimiento} onChange={set('fechaNacimiento')} /></Field>
                                    <Field label="Teléfonos (coma)"><input className={inputClass} value={form.telefonos} onChange={set('telefonos')} /></Field>
                                    <Field label="Correos (coma)"><input className={inputClass} value={form.correos} onChange={set('correos')} /></Field>
                                    <Field label="Dirección"><input className={inputClass} value={form.direccion} onChange={set('direccion')} /></Field>
                                    <Field label="Comuna"><input className={inputClass} value={form.comuna} onChange={set('comuna')} /></Field>
                                    <Field label="Región"><input className={inputClass} value={form.region} onChange={set('region')} /></Field>
                                    <Field label="Rubro"><input className={inputClass} value={form.rubro} onChange={set('rubro')} /></Field>
                                    <Field label="Ejecutivo">
                                        <select className={`${inputClass} cursor-pointer`} value={form.ejecutivoId} onChange={set('ejecutivoId')}>
                                            <option value="">— Sin asignar —</option>
                                            {catalogos.ejecutivos.map(u => <option key={u.id} value={u.id}>{u.nombre}</option>)}
                                        </select>
                                    </Field>
                                    <Field label="Próxima acción"><input type="date" className={inputClass} value={form.proximoContacto || ''} onChange={set('proximoContacto')} /></Field>
                                    <Field label="Contacto autorizado">
                                        <button type="button" onClick={() => setForm(prev => ({ ...prev, consentimiento: !(prev.consentimiento !== false) }))}
                                            className={`${inputClass} text-left cursor-pointer flex items-center justify-between ${form.consentimiento !== false ? 'text-emerald-700' : 'text-red-600'}`}>
                                            {form.consentimiento !== false ? 'Sí — se puede contactar' : 'No contactar'}
                                            <span>{form.consentimiento !== false ? '✓' : '⛔'}</span>
                                        </button>
                                    </Field>
                                    <div className="col-span-2"><Field label="Etiquetas (coma)"><input className={inputClass} value={form.etiquetasStr} onChange={set('etiquetasStr')} placeholder="VIP, referido..." /></Field></div>
                                    {/* Mismo control que arriba, con la diferencia de siempre: acá
                                        dentro del formulario el cambio queda pendiente hasta
                                        "Guardar" (toggleServicio, local), arriba se graba al toque. */}
                                    {catalogos.servicios.length > 0 && (
                                        <div className="col-span-2"><Field label="Servicios de interés">
                                            <SelectorServicios
                                                servicios={catalogos.servicios}
                                                seleccionados={serviciosSel}
                                                onToggle={toggleServicio}
                                            />
                                        </Field></div>
                                    )}
                                    <div className="col-span-2"><Field label="Observaciones"><textarea rows={2} className={`${inputClass} resize-none`} value={form.observaciones} onChange={set('observaciones')} /></Field></div>
                                </div>
                            ) : (
                                <div className="grid grid-cols-2 gap-3 text-xs">
                                    <div><span className="text-[11px] text-slate-500 block">Teléfonos</span><span className="text-slate-700">{(data.telefonos || []).map(t => t.telefono).join(', ') || '—'}</span></div>
                                    <div><span className="text-[11px] text-slate-500 block">Correos</span><span className="text-slate-700 break-all">{(data.correos || []).map(c => c.correo).join(', ') || '—'}</span></div>
                                    <div><span className="text-[11px] text-slate-500 block">Dirección</span><span className="text-slate-700">{[data.direccion, data.comuna, data.region].filter(Boolean).join(', ') || '—'}</span></div>
                                    <div><span className="text-[11px] text-slate-500 block">Rubro</span><span className="text-slate-700">{data.rubro || '—'}</span></div>
                                    <div><span className="text-[11px] text-slate-500 block">Ejecutivo</span><span className="text-slate-700">{data.ejecutivoNombre || '—'}</span></div>
                                    <div><span className="text-[11px] text-slate-500 block">Último contacto</span><span className="text-slate-700">{data.fechaUltimoContacto ? new Date(data.fechaUltimoContacto).toLocaleDateString('es-CL') : '—'}</span></div>
                                    <div><span className="text-[11px] text-slate-500 block">Próxima acción</span><span className="text-slate-700">{data.proximoContacto ? new Date(data.proximoContacto).toLocaleDateString('es-CL') : '—'}</span></div>
                                    <div><span className="text-[11px] text-slate-500 block">Contacto</span><span className={data.consentimiento !== false ? 'text-emerald-700' : 'text-red-600 font-bold'}>{data.consentimiento !== false ? 'Autorizado' : '⛔ No contactar'}</span></div>
                                    {(data.etiquetas || []).length > 0 && (
                                        <div className="col-span-2"><span className="text-[11px] text-slate-500 block mb-1">Etiquetas</span>
                                            <div className="flex flex-wrap gap-1">{data.etiquetas.map((e, i) => <span key={i} className="text-[9px] font-bold px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-700 border border-blue-500/30">{e}</span>)}</div>
                                        </div>
                                    )}
                                    {(data.serviciosInteres || []).length > 0 && (
                                        <div className="col-span-2"><span className="text-[11px] text-slate-500 block mb-1">Servicios de interés</span>
                                            <div className="flex flex-wrap gap-1">{data.serviciosInteres.map(s => <span key={s.id} className="text-[9px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-[#efe8dd]">{s.nombre}</span>)}</div>
                                        </div>
                                    )}
                                    {data.observaciones && <div className="col-span-2"><span className="text-[11px] text-slate-500 block">Observaciones</span><span className="text-slate-700">{data.observaciones}</span></div>}
                                </div>
                            )}
                            {/* Empresas asociadas — atributo editable dentro de Información */}
                            <div className="mt-4 pt-4 border-t border-[#efe8dd]">
                                <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-2 flex items-center gap-1.5"><Building2 size={13} /> Empresas asociadas</span>
                                {(data.empresas || []).length > 0 ? (
                                    <div className="space-y-1.5 mb-3">
                                        {data.empresas.map((e, i) => (
                                            <div key={i} className="flex items-center justify-between text-xs gap-2">
                                                <span className="text-slate-700 font-bold truncate">{e.razonSocial}{e.principal ? <span className="text-[9px] text-indigo-500"> · principal</span> : ''}</span>
                                                <button onClick={() => desasociar(e.empresaId)} className="text-slate-400 hover:text-red-500 shrink-0"><Trash2 size={12} /></button>
                                            </div>
                                        ))}
                                    </div>
                                ) : <p className="text-[10px] text-slate-400 italic mb-3">Sin empresas asociadas (persona natural).</p>}
                                {/* Asociar empresa */}
                                <div className="relative">
                                    <div className="relative">
                                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={13} />
                                        <input value={empQuery} onChange={(e) => setEmpQuery(e.target.value)} placeholder="Asociar empresa..." className="w-full bg-slate-50 border border-[#efe8dd] rounded-lg pl-9 pr-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 placeholder:text-slate-400" />
                                    </div>
                                    {empResults.length > 0 && (
                                        <div className="absolute z-20 w-full mt-1 bg-white border border-[#efe8dd] rounded-lg shadow-2xl max-h-44 overflow-y-auto">
                                            {empResults.map(e => (
                                                <button key={e.id} onClick={() => asociar(e.id)} className="w-full text-left px-3 py-2 text-xs text-slate-600 hover:bg-slate-100 truncate">{e.razonSocial}</button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                                {/* Crear empresa nueva */}
                                <button onClick={() => setNuevaEmpOpen(!nuevaEmpOpen)} className="mt-2 flex items-center gap-1 text-[10px] font-bold text-indigo-500 hover:text-indigo-600">
                                    <Plus size={12} /> Crear empresa nueva
                                </button>
                                {nuevaEmpOpen && (
                                    <div className="mt-2 space-y-2 bg-slate-50 border border-[#efe8dd] rounded-xl p-3">
                                        <input value={nuevaEmp.razonSocial} onChange={(e) => setNuevaEmp(p => ({ ...p, razonSocial: e.target.value }))} placeholder="Razón social *" className={inputClass} />
                                        <div className="grid grid-cols-2 gap-2">
                                            <input value={nuevaEmp.rut} onChange={(e) => setNuevaEmp(p => ({ ...p, rut: e.target.value }))} placeholder="RUT empresa *" className={inputClass} />
                                            <input value={nuevaEmp.giro} onChange={(e) => setNuevaEmp(p => ({ ...p, giro: e.target.value }))} placeholder="Giro" className={inputClass} />
                                        </div>
                                        <Button onClick={crearEmpresa} disabled={savingEmp} className="w-full bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg h-8 text-[10px] font-black uppercase tracking-widest flex items-center justify-center gap-2">
                                            {savingEmp ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />} Crear y asociar
                                        </Button>
                                    </div>
                                )}
                            </div>

                            {isEditing && (
                                <div className="flex gap-2 mt-4 pt-4 border-t border-[#efe8dd]">
                                    <Button variant="ghost" onClick={() => { setIsEditing(false); cargar(); }} className="flex-1 bg-slate-50 text-slate-600 rounded-lg text-[10px] font-black uppercase h-9">Cancelar</Button>
                                    <Button onClick={guardar} disabled={saving} className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-[10px] font-black uppercase h-9 flex items-center justify-center gap-2">{saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Guardar</Button>
                                </div>
                            )}
                        </div>

                        {/* Fusionar duplicado. En el panel, solo si hay un posible
                            duplicado (mismo teléfono o RUT) (#63). */}
                        {panel && duplicados.length > 0 && (
                            <p className="text-[12px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                                Posible duplicado: {duplicados.map((d) => d.nombreCompleto || '(sin nombre)').join(', ')}. Revísalo y fusiónalo abajo.
                            </p>
                        )}
                        {(!panel || duplicados.length > 0) && <div className="bg-white border border-[#efe8dd] rounded-2xl p-4">
                            <button onClick={() => setMergeOpen(!mergeOpen)} className="w-full flex items-center justify-between text-[10px] font-black text-slate-500 uppercase tracking-widest">
                                <span className="flex items-center gap-2"><GitMerge size={14} /> Fusionar duplicado</span>
                                <ChevronDown size={14} className={mergeOpen ? 'rotate-180' : ''} />
                            </button>
                            {mergeOpen && (
                                <div className="mt-3">
                                    <p className="text-[10px] text-slate-400 mb-2">Busca el registro duplicado; se absorberá en este cliente y se eliminará.</p>
                                    <div className="relative">
                                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={13} />
                                        <input value={mergeQuery} onChange={(e) => setMergeQuery(e.target.value)} placeholder="Buscar cliente a fusionar..." className="w-full bg-slate-50 border border-[#efe8dd] rounded-lg pl-9 pr-3 py-2 text-xs text-slate-900 outline-none focus:border-red-500 placeholder:text-slate-400" />
                                    </div>
                                    <div className="space-y-1 mt-2">
                                        {mergeResults.map(p => (
                                            <button key={p.id} onClick={() => fusionar(p.id)} className="w-full text-left px-3 py-2 text-xs text-slate-600 hover:bg-red-500/10 rounded-lg flex justify-between">
                                                <span className="truncate">{p.nombreCompleto || '(sin nombre)'}</span>
                                                <span className="text-[10px] text-slate-400">{p.rut || p.estado}</span>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>}
                    </div>
                </>
            )}
            {convirtiendo && (
                <ConvertirClienteModal persona={convirtiendo} onClose={() => setConvirtiendo(null)}
                    onConverted={() => { setConvirtiendo(null); cargar(); if (onChanged) onChanged(); }} />
            )}
        </motion.div>
    );
};

export default PersonaDetailDrawer;
