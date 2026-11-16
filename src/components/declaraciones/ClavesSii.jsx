// =====================================================================
// CLAVES DEL SII EN EL F29 · 16-11-2026
// ---------------------------------------------------------------------
// «Si sale que la clave es incorrecta debe decir colocar nueva clave» y
// «una extracción masiva de todas las empresas y decir cuáles tienen
// problemas de clave». Dos piezas:
//   · PanelProblemasSii: una franja con cuántos clientes no se pueden
//     extraer y por qué (clave rechazada, sin clave, faltan RUT, otro),
//     que se abre en la lista con el botón para arreglar cada uno.
//   · ModalClaveSii: la clave nueva (y el RUT del representante si falta)
//     sin ir a la ficha del cliente; con «Guardar y extraer de nuevo».
// La clasificación vive en src/lib/declaraciones.js (tipoFallaExtraccion).
// =====================================================================
import React, { useState } from 'react';
import { KeyRound, Eye, EyeOff, ChevronDown, ChevronUp } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { FALLA_EXTRACCION } from '@/lib/declaraciones';
import { guardarClaveSiiApi, leerOFallar } from '@/services/declaracionesService';
import { Modal, Campo, inputCls, Boton } from './comunes';

const ORDEN = ['clave', 'sin_clave', 'datos', 'otro'];
const TONO = {
    clave: 'text-red-700 bg-red-50 border-red-200',
    sin_clave: 'text-amber-800 bg-amber-50 border-amber-200',
    datos: 'text-amber-800 bg-amber-50 border-amber-200',
    otro: 'text-slate-700 bg-slate-50 border-slate-200',
};

/** Ventana para colocar la clave del SII (y el RUT del representante si falta). */
export const ModalClaveSii = ({ sid, problema, puedeReextraer = true, onGuardado, onCerrar }) => {
    const [clave, setClave] = useState('');
    const [rutRep, setRutRep] = useState('');
    const [ver, setVer] = useState(false);
    const [guardando, setGuardando] = useState(null); // 'solo' | 'extraer'
    const pideRut = Boolean(problema.faltaRut);
    const pideClave = problema.tipo !== 'datos';
    const listo = (!pideClave || clave.trim()) && (!pideRut || rutRep.trim());

    const guardar = async (reextraer) => {
        if (!listo) return;
        setGuardando(reextraer ? 'extraer' : 'solo');
        try {
            const r = await leerOFallar(guardarClaveSiiApi(sid, problema.empresaId, {
                ...(pideClave ? { clave } : {}), ...(pideRut ? { rutRepresentante: rutRep } : {}),
            }));
            toast({ title: r.message || 'Guardado', description: problema.razonSocial });
            await onGuardado?.({ reextraer });
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se guardó', description: e.message });
        } finally { setGuardando(null); }
    };

    const titulo = problema.tipo === 'clave' ? 'Colocar nueva clave del SII'
        : problema.tipo === 'datos' ? 'Completar RUT del representante' : 'Colocar clave del SII';

    return (
        <Modal titulo={titulo} subtitulo={problema.razonSocial} onCerrar={onCerrar}
            pie={<>
                <Boton onClick={onCerrar}>Cancelar</Boton>
                <Boton onClick={() => guardar(false)} disabled={!listo} cargando={guardando === 'solo'}>Guardar</Boton>
                {puedeReextraer && (
                    <Boton primario onClick={() => guardar(true)} disabled={!listo} cargando={guardando === 'extraer'}>
                        Guardar y extraer de nuevo
                    </Boton>
                )}
            </>}>
            {problema.tipo === 'clave' && (
                <p className="text-[12px] text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
                    {problema.motivo}
                </p>
            )}
            {pideClave && (
                <Campo label="Clave del SII" ayuda="la del representante legal">
                    <div className="relative">
                        <input type={ver ? 'text' : 'password'} value={clave} autoFocus autoComplete="new-password"
                            onChange={(e) => setClave(e.target.value)} maxLength={100}
                            onKeyDown={(e) => { if (e.key === 'Enter') guardar(puedeReextraer); }}
                            className={`${inputCls} pr-9`} />
                        <button type="button" onClick={() => setVer(v => !v)} tabIndex={-1}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                            aria-label={ver ? 'Ocultar clave' : 'Ver clave'}>
                            {ver ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                    </div>
                </Campo>
            )}
            {pideRut && (
                <Campo label="RUT del representante legal" ayuda="con él se entra al SII">
                    <input value={rutRep} onChange={(e) => setRutRep(e.target.value)} placeholder="12.345.678-9"
                        autoFocus={!pideClave} className={inputCls} />
                </Campo>
            )}
            <p className="text-[11px] text-slate-500">
                Se guarda cifrada en la ficha del cliente, la misma que usan los demás robots del SII.
                Queda anotado quién la cambió, nunca la clave.
            </p>
        </Modal>
    );
};

/** Franja «N clientes no se pueden extraer» que se abre en la lista. */
export const PanelProblemasSii = ({ problemas = [], esAdmin, onArreglar, onAbrir }) => {
    const [abierto, setAbierto] = useState(false);
    if (!problemas.length) return null;
    const grupos = ORDEN.map(t => [t, problemas.filter(p => p.tipo === t)]).filter(([, l]) => l.length);
    const rechazadas = problemas.filter(p => p.tipo === 'clave').length;
    return (
        <div className={`rounded-lg border flex-shrink-0 ${rechazadas ? 'border-red-200 bg-red-50/50' : 'border-amber-200 bg-amber-50/50'}`}>
            <button type="button" onClick={() => setAbierto(a => !a)}
                className="w-full flex items-center gap-2.5 px-3 py-1.5 text-[12px] text-left">
                <KeyRound size={15} className={rechazadas ? 'text-red-600 shrink-0' : 'text-amber-600 shrink-0'} />
                <span className="font-medium text-slate-800 shrink-0">
                    {problemas.length} cliente{problemas.length === 1 ? '' : 's'} no se pueden extraer del SII
                </span>
                <span className="flex items-center gap-1.5 flex-wrap min-w-0">
                    {grupos.map(([t, l]) => (
                        <span key={t} className={`rounded-md border px-1.5 py-px text-[11px] ${TONO[t]}`}>
                            {FALLA_EXTRACCION[t].corto} {l.length}
                        </span>
                    ))}
                </span>
                <span className="ml-auto text-slate-500 shrink-0 flex items-center gap-1">
                    {abierto ? 'Ocultar' : 'Ver cuáles'} {abierto ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </span>
            </button>
            {abierto && (
                <div className="border-t border-black/5 max-h-64 overflow-y-auto bg-white rounded-b-lg">
                    {grupos.map(([t, l]) => (
                        <div key={t}>
                            <p className="px-3 pt-2 pb-1 text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                                {FALLA_EXTRACCION[t].t} · {l.length}
                            </p>
                            {l.map(p => (
                                <div key={p.id} className="flex items-center gap-3 px-3 py-1.5 border-t border-slate-100 text-[12px]">
                                    <button type="button" onClick={() => onAbrir?.(p)}
                                        className="font-medium text-slate-800 hover:underline truncate max-w-[260px] text-left shrink-0">
                                        {p.razonSocial}
                                    </button>
                                    <span className="text-slate-500 truncate flex-1 min-w-0" title={p.motivo}>{p.motivo}</span>
                                    {esAdmin && (FALLA_EXTRACCION[t].boton || p.faltaRut) && (
                                        <button type="button" onClick={() => onArreglar?.(p)}
                                            className="shrink-0 text-[11px] font-medium text-slate-900 bg-white border border-slate-300 rounded-md px-2 py-0.5 hover:bg-slate-50">
                                            {FALLA_EXTRACCION[t].boton || 'Completar RUT'}
                                        </button>
                                    )}
                                </div>
                            ))}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};
