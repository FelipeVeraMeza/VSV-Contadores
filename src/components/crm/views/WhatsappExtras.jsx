import { conExito } from '@/services/apiClient';
import React, { useState, useEffect, useRef } from 'react';
import { Search, X, Loader2, Send, Building2, Plus, Trash2, Pencil, Check, Paperclip, Download, Phone } from 'lucide-react';
import {
    buscarContactosWaApi, iniciarConversacionApi, vincularClienteWaApi,
    guardarPlantillaWaApi, borrarPlantillaWaApi, descargarAdjuntoWaApi,
} from '@/services/whatsappService';

// ===============================================================
// PIEZAS DEL PANEL DE WHATSAPP · 28-09-2026
// Nuevo chat desde el CRM, vincular un chat a un cliente y editar
// las plantillas. Van aparte para no seguir inflando WhatsappPanel.
// ===============================================================

const inp = 'w-full bg-slate-50 border border-[#efe8dd] rounded-xl px-3 py-2.5 text-xs text-slate-900 outline-none focus:border-emerald-500 placeholder:text-slate-400';

const legible = (n) => {
    const d = String(n || '');
    return d.length === 11 ? `+${d.slice(0, 2)} ${d.slice(2, 3)} ${d.slice(3, 7)} ${d.slice(7)}` : d;
};

// Reemplaza las marcas de una plantilla con los datos del contacto.
export const aplicarMarcas = (texto, { nombre, empresa } = {}) =>
    String(texto || '')
        .replaceAll('{nombre}', (nombre || '').split(' ')[0] || '')
        .replaceAll('{empresa}', empresa || 'su empresa');

const Modal = ({ titulo, onClose, children, ancho = 'max-w-md' }) => (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
        <div className={`bg-white border border-[#efe8dd] rounded-2xl p-5 w-full ${ancho} max-h-[90vh] flex flex-col`}>
            <div className="flex items-center justify-between mb-4 shrink-0">
                <h3 className="font-black text-slate-900 text-sm uppercase tracking-widest">{titulo}</h3>
                <button onClick={onClose} className="text-slate-400 hover:text-slate-900"><X size={18} /></button>
            </div>
            {children}
        </div>
    </div>
);

// Buscador de contactos del CRM (personas, empresas, representantes).
const useContactos = (authSid, q) => {
    const [res, setRes] = useState([]);
    const [buscando, setBuscando] = useState(false);
    useEffect(() => {
        let vivo = true;
        setBuscando(true);
        const t = setTimeout(async () => {
            try {
                const r = await buscarContactosWaApi(authSid, q);
                const d = r.ok ? await r.json() : [];
                if (vivo) setRes(Array.isArray(d) ? d : []);
            } catch { if (vivo) setRes([]); }
            finally { if (vivo) setBuscando(false); }
        }, 300);
        return () => { vivo = false; clearTimeout(t); };
    }, [authSid, q]);
    return { res, buscando };
};

// Una persona sin empresa es un prospecto: «Persona» no le decía nada a nadie.
const ORIGEN = { persona: 'Contacto', empresa: 'Empresa', representante: 'Rep. legal' };
const etiquetaOrigen = (c) => (c.origen === 'persona' && !c.empresaId) ? 'Prospecto' : (ORIGEN[c.origen] || c.origen);
const ESTILO_ORIGEN = {
    Empresa: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    'Rep. legal': 'bg-blue-50 text-blue-700 border-blue-200',
    Contacto: 'bg-slate-50 text-slate-600 border-slate-200',
    Prospecto: 'bg-amber-50 text-amber-700 border-amber-200',
};
const inicial = (t) => (String(t || '').trim()[0] || '#').toUpperCase();

const ListaContactos = ({ res, buscando, onElegir, soloConEmpresa = false }) => {
    const lista = soloConEmpresa ? res.filter(c => c.empresaId) : res;
    return (
        <div className="flex-1 min-h-0 overflow-y-auto space-y-1 mt-2 max-h-72">
            {buscando && <p className="text-[10px] text-slate-400 flex items-center gap-1 py-2"><Loader2 size={12} className="animate-spin" /> Buscando…</p>}
            {!buscando && lista.length === 0 && <p className="text-[10px] text-slate-400 italic py-2">Sin resultados en el CRM.</p>}
            {/* El índice va en la llave: la misma persona puede estar en dos
                empresas con el mismo teléfono, y con llaves repetidas React
                mezcla las filas y el clic puede caer en la equivocada. */}
            {lista.map((c, i) => {
                const nombre = String(c.nombre || '').trim();
                const tipo = etiquetaOrigen(c);
                return (
                <button key={`${c.origen}-${c.telefono}-${c.empresaId || ''}-${i}`} onClick={() => onElegir(c)}
                    className="w-full text-left px-3 py-2 rounded-xl border border-[#efe8dd] hover:bg-emerald-500/10 hover:border-emerald-500/30 transition-colors flex items-center gap-3">
                    {/* La inicial, o el ícono del teléfono si no hay nombre: una
                        fila sin nombre se veía como una caja vacía. */}
                    <span className={`w-8 h-8 shrink-0 rounded-full flex items-center justify-center text-[11px] font-black ${nombre ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-400'}`}>
                        {nombre ? inicial(nombre) : <Phone size={13} />}
                    </span>
                    <span className="flex-1 min-w-0">
                        <span className="flex items-center justify-between gap-2">
                            {nombre
                                ? <span className="text-xs font-bold text-slate-900 truncate">{nombre}</span>
                                : <span className="text-xs font-bold text-slate-900 tabular-nums">{legible(c.telefono)}</span>}
                            <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border shrink-0 ${ESTILO_ORIGEN[tipo] || ESTILO_ORIGEN.Contacto}`}>{tipo}</span>
                        </span>
                        <span className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
                            <span className="truncate flex items-center gap-1">
                                {c.empresa && c.empresa !== nombre
                                    ? <><Building2 size={9} /> {c.empresa}</>
                                    : !nombre && <span className="italic text-slate-400">sin nombre en el CRM</span>}
                            </span>
                            {nombre && <span className="shrink-0 tabular-nums">{legible(c.telefono)}</span>}
                        </span>
                    </span>
                </button>
                );
            })}
        </div>
    );
};

// ---------------------------------------------------------------
// NUEVO CHAT: elegir a quién (del CRM o un número) y el primer mensaje.
// ---------------------------------------------------------------
export const NuevoChatModal = ({ authSid, sesionId, plantillas = [], onClose, onCreado }) => {
    const [q, setQ] = useState('');
    const [destino, setDestino] = useState(null);   // { nombre, empresa, empresaId, telefono }
    const [numero, setNumero] = useState('');
    const [texto, setTexto] = useState('');
    const [enviando, setEnviando] = useState(false);
    const [error, setError] = useState(null);
    const { res, buscando } = useContactos(authSid, q);

    const usarNumero = () => {
        const d = numero.replace(/\D/g, '');
        if (d.length < 8) { setError('Escribe un número completo, por ejemplo 9 1234 5678.'); return; }
        setError(null);
        setDestino({ nombre: '', empresa: '', empresaId: null, telefono: numero });
    };

    const enviar = async () => {
        if (!destino || !texto.trim()) return;
        setEnviando(true); setError(null);
        try {
            const r = await iniciarConversacionApi(authSid, sesionId, {
                telefono: destino.telefono, nombre: destino.nombre || null,
                empresaId: destino.empresaId || null, texto: texto.trim(),
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.message || 'No se pudo enviar.');
            onCreado(d.id);
        } catch (e) { setError(e.message); }
        finally { setEnviando(false); }
    };

    return (
        <Modal titulo="Nuevo chat" onClose={onClose}>
            {!destino ? (
                <>
                    <div className="relative">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                        <input autoFocus value={q} onChange={e => setQ(e.target.value)}
                            placeholder="Buscar cliente, empresa o número…" className={`${inp} pl-9`} />
                    </div>
                    <ListaContactos res={res} buscando={buscando} onElegir={setDestino} />
                    <div className="border-t border-[#efe8dd] mt-3 pt-3 shrink-0">
                        <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1.5">O escribe un número</label>
                        <div className="flex gap-2">
                            <input value={numero} onChange={e => setNumero(e.target.value)}
                                onKeyDown={e => e.key === 'Enter' && usarNumero()}
                                placeholder="9 1234 5678" className={inp} />
                            <button onClick={usarNumero} className="px-3 rounded-xl bg-slate-900 text-white text-[10px] font-black uppercase">Usar</button>
                        </div>
                    </div>
                </>
            ) : (
                <>
                    <div className="flex items-center justify-between gap-2 bg-slate-50 border border-[#efe8dd] rounded-xl px-3 py-2">
                        <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900 truncate">{destino.nombre || legible(destino.telefono)}</p>
                            <p className="text-[10px] text-slate-500 truncate">
                                {destino.empresa && destino.empresa !== destino.nombre ? `${destino.empresa} · ` : ''}{legible(destino.telefono)}
                            </p>
                        </div>
                        <button onClick={() => setDestino(null)} className="text-[10px] text-slate-500 hover:text-slate-900 shrink-0">Cambiar</button>
                    </div>
                    {plantillas.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 mt-3">
                            {plantillas.map(p => (
                                <button key={p.id} onClick={() => setTexto(aplicarMarcas(p.contenido, destino))}
                                    className="text-[10px] px-2 py-1 rounded-lg border border-[#efe8dd] bg-white hover:bg-emerald-500/10 text-slate-600">
                                    {p.nombre}
                                </button>
                            ))}
                        </div>
                    )}
                    <textarea autoFocus value={texto} onChange={e => setTexto(e.target.value)} rows={4}
                        placeholder="Escribe el primer mensaje…" className={`${inp} mt-3 resize-none`} />
                    <p className="text-[10px] text-slate-400 mt-1.5">La IA queda apagada en este chat: si el cliente responde, lo atiende una persona.</p>
                    <button onClick={enviar} disabled={enviando || !texto.trim()}
                        className="mt-3 w-full flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white rounded-xl py-2.5 text-xs font-black">
                        {enviando ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Enviar
                    </button>
                </>
            )}
            {error && <p className="text-[11px] text-red-500 mt-2">{error}</p>}
        </Modal>
    );
};

// ---------------------------------------------------------------
// VINCULAR un chat a un cliente del CRM (número desconocido o @lid).
// ---------------------------------------------------------------
export const VincularClienteModal = ({ authSid, convId, onClose, onVinculado }) => {
    const [q, setQ] = useState('');
    const [error, setError] = useState(null);
    const { res, buscando } = useContactos(authSid, q);
    const [vinculando, setVinculando] = useState(false);
    const elegir = async (c) => {
        if (vinculando) return;
        setVinculando(true);
        try {
            const r = await vincularClienteWaApi(authSid, convId, c.empresaId);
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.message || 'No se pudo vincular.');
            onVinculado(d);
        } catch (e) { setError(e.message); }
        finally { setVinculando(false); }
    };
    return (
        <Modal titulo="Vincular a un cliente" onClose={onClose}>
            <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar empresa o persona…" className={`${inp} pl-9`} />
            </div>
            <ListaContactos res={res} buscando={buscando} onElegir={elegir} soloConEmpresa />
            {error && <p className="text-[11px] text-red-500 mt-2">{error}</p>}
        </Modal>
    );
};

// ---------------------------------------------------------------
// PLANTILLAS: crear, editar y borrar. Marcas: {nombre} y {empresa}.
// ---------------------------------------------------------------
export const PlantillasModal = ({ authSid, plantillas, onClose, onCambio }) => {
    const [editando, setEditando] = useState(null);   // { id?, nombre, contenido }
    const [error, setError] = useState(null);
    const [guardando, setGuardando] = useState(false);

    const guardar = async () => {
        if (!editando?.nombre?.trim() || !editando?.contenido?.trim()) { setError('Falta el nombre o el texto.'); return; }
        setGuardando(true); setError(null);
        try {
            const r = await guardarPlantillaWaApi(authSid, editando);
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.message || 'No se pudo guardar.');
            setEditando(null);
            onCambio();
        } catch (e) { setError(e.message); }
        finally { setGuardando(false); }
    };
    const borrar = async (p) => {
        if (!window.confirm(`¿Borrar la plantilla «${p.nombre}»?`)) return;
        try { await conExito(borrarPlantillaWaApi(authSid, p.id)); }
        catch (e) { window.alert(`No se borró la plantilla: ${e.message}`); }
        onCambio();
    };

    return (
        <Modal titulo="Plantillas de WhatsApp" onClose={onClose} ancho="max-w-lg">
            <p className="text-[10px] text-slate-500 mb-3">Usa <b>{'{nombre}'}</b> y <b>{'{empresa}'}</b>: se reemplazan con los datos del contacto al usarla.</p>
            <div className="flex-1 min-h-0 overflow-y-auto space-y-2">
                {plantillas.map(p => editando?.id === p.id ? null : (
                    <div key={p.id} className="border border-[#efe8dd] rounded-xl px-3 py-2 flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-slate-900">{p.nombre}</p>
                            <p className="text-[10px] text-slate-500 whitespace-pre-wrap">{p.contenido}</p>
                        </div>
                        <button onClick={() => setEditando({ ...p })} title="Editar" className="p-1 text-slate-400 hover:text-slate-900"><Pencil size={13} /></button>
                        <button onClick={() => borrar(p)} title="Borrar" className="p-1 text-slate-400 hover:text-red-500"><Trash2 size={13} /></button>
                    </div>
                ))}
                {editando && (
                    <div className="border border-emerald-500/40 bg-emerald-500/5 rounded-xl p-3 space-y-2">
                        <input autoFocus value={editando.nombre} onChange={e => setEditando(v => ({ ...v, nombre: e.target.value }))} placeholder="Nombre" className={inp} />
                        <textarea value={editando.contenido} onChange={e => setEditando(v => ({ ...v, contenido: e.target.value }))} rows={3} placeholder="Texto" className={`${inp} resize-none`} />
                        <div className="flex gap-2 justify-end">
                            <button onClick={() => { setEditando(null); setError(null); }} className="text-[10px] font-bold text-slate-500 px-3 py-1.5">Cancelar</button>
                            <button onClick={guardar} disabled={guardando} className="text-[10px] font-black text-white bg-emerald-600 rounded-lg px-3 py-1.5 flex items-center gap-1">
                                {guardando ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />} Guardar
                            </button>
                        </div>
                    </div>
                )}
            </div>
            {!editando && (
                <button onClick={() => setEditando({ nombre: '', contenido: '' })}
                    className="mt-3 w-full flex items-center justify-center gap-1.5 border border-dashed border-[#efe8dd] rounded-xl py-2 text-[10px] font-black text-slate-500 hover:text-slate-900 shrink-0">
                    <Plus size={12} /> Nueva plantilla
                </button>
            )}
            {error && <p className="text-[11px] text-red-500 mt-2">{error}</p>}
        </Modal>
    );
};

// ---------------------------------------------------------------
// ARCHIVO dentro de un mensaje: foto (se ve), audio (se escucha),
// documento (se descarga). Se pide con la sesión: la ruta exige login.
// ---------------------------------------------------------------
const kb = (n) => (n ? (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`) : '');

// El texto que el bot guarda cuando el archivo no trae mensaje («[Foto]»,
// «[Documento: x.pdf]»). Con el archivo a la vista, repetirlo es ruido.
export const esEtiquetaDeArchivo = (cuerpo) => /^\[(Foto|Documento|Audio|Nota de voz|Video|Sticker)(: .*)?\]$/.test(String(cuerpo || ''));

export const AdjuntoWa = ({ a, authSid, saliente }) => {
    const [url, setUrl] = useState(null);
    const [error, setError] = useState(null);
    const [cargando, setCargando] = useState(false);
    const urlRef = useRef(null);
    const montado = useRef(true);

    const cargar = async () => {
        if (urlRef.current) return urlRef.current;
        setCargando(true); setError(null);
        try {
            const r = await descargarAdjuntoWaApi(authSid, a.id);
            if (!r.ok) {
                const d = await r.json().catch(() => ({}));
                throw new Error(d.message || 'No se pudo abrir el archivo.');
            }
            const blob = await r.blob();
            // Si el mensaje ya no está en pantalla no se crea la URL: nadie la
            // revocaría y el archivo quedaría retenido en memoria.
            if (!montado.current) return null;
            const u = URL.createObjectURL(blob);
            urlRef.current = u;
            setUrl(u);
            return u;
        } catch (e) { setError(e.message); return null; }
        finally { setCargando(false); }
    };

    // Fotos y audios se cargan solos; los documentos, al pedirlos.
    useEffect(() => {
        montado.current = true;
        if (a.disponible && (a.tipo === 'imagen' || a.tipo === 'audio')) cargar();
        // Además de revocarla hay que OLVIDARLA: `cargar` devuelve la guardada,
        // y una URL revocada pinta una imagen rota (pasaba al remontar).
        return () => {
            montado.current = false;
            if (urlRef.current) URL.revokeObjectURL(urlRef.current);
            urlRef.current = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [a.id]);

    const descargar = async () => {
        const u = await cargar();
        if (!u) return;
        const link = document.createElement('a');
        link.href = u; link.download = a.nombre || 'archivo';
        document.body.appendChild(link); link.click(); link.remove();
    };

    const tono = saliente ? 'text-emerald-50' : 'text-slate-600';
    if (!a.disponible) {
        return <p className={`text-[10px] italic flex items-center gap-1 ${tono}`}><Paperclip size={11} /> {a.motivo || 'El archivo no se guardó.'}</p>;
    }
    if (error) return <p className="text-[10px] text-red-300">{error}</p>;
    if (a.tipo === 'imagen') {
        return url
            ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="Foto enviada por WhatsApp" className="max-h-64 max-w-full rounded-lg mb-1" /></a>
            : <div className="w-40 h-28 rounded-lg bg-black/5 flex items-center justify-center"><Loader2 size={16} className="animate-spin" /></div>;
    }
    if (a.tipo === 'audio') {
        return url ? <audio controls src={url} className="max-w-[240px] h-9" /> : <Loader2 size={14} className="animate-spin" />;
    }
    return (
        <button onClick={descargar} disabled={cargando}
            className={`flex items-center gap-2 rounded-lg px-2.5 py-2 mb-1 border ${saliente ? 'border-white/30 bg-white/10' : 'border-[#efe8dd] bg-white'} text-left`}>
            {cargando ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
            <span className="min-w-0">
                <span className="block text-[11px] font-bold truncate max-w-[200px]">{a.nombre || 'Documento'}</span>
                <span className={`block text-[9px] ${saliente ? 'text-emerald-100' : 'text-slate-400'}`}>{kb(a.tamano)}</span>
            </span>
        </button>
    );
};
