// =====================================================================
// CLAVES DEL SII EN EL F29 · 16-11-2026
// ---------------------------------------------------------------------
// «Si sale que la clave es incorrecta debe decir colocar nueva clave» y
// «una extracción masiva de todas las empresas y decir cuáles tienen
// problemas de clave». Dos piezas:
//   · ListaProblemasSii: los clientes que no se pueden extraer y por qué
//     (clave rechazada, sin clave, faltan RUT, otro), con el botón para
//     arreglar cada uno. Se abre desde «Por resolver», en el Dashboard.
//   · ModalClaveSii: la «Clave SII · Empresa» nueva sin ir a la ficha del
//     cliente; con «Guardar y extraer de nuevo». Desde el 14-12-2026 el robot
//     entra con el RUT de la empresa y esa clave, no con la del representante.
// La clasificación vive en src/lib/declaraciones.js (tipoFallaExtraccion).
// =====================================================================
import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { FALLA_EXTRACCION } from '@/lib/declaraciones';
import { guardarClaveSiiApi, leerOFallar } from '@/services/declaracionesService';
import { Modal, Campo, inputCls, Boton } from './comunes';

const ORDEN = ['clave', 'sin_clave', 'datos', 'servidor', 'otro'];
const agrupar = (problemas) => ORDEN.map(t => [t, problemas.filter(p => p.tipo === t)]).filter(([, l]) => l.length);

/** «Sin clave 34 · Faltan datos 5» */
export const resumenProblemas = (problemas) => agrupar(problemas).map(([t, l]) => `${FALLA_EXTRACCION[t].corto} ${l.length}`).join(' · ');

/** Ventana para colocar la clave del SII de la empresa (la misma de la ficha del CRM). */
export const ModalClaveSii = ({ sid, problema, puedeReextraer = true, origen, onGuardado, onCerrar }) => {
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
                ...(origen ? { origen } : {}), // desde qué pantalla, para la bitácora
            }));
            toast({ title: r.message || 'Guardado', description: problema.razonSocial });
            await onGuardado?.({ reextraer });
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se guardó', description: e.message });
        } finally { setGuardando(null); }
    };

    const titulo = problema.tipo === 'clave' ? 'La clave del SII no es correcta'
        : problema.tipo === 'datos' ? 'Completar RUT del representante' : 'Colocar clave del SII de la empresa';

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
                <Campo label={problema.tipo === 'clave' ? 'Clave SII · Empresa nueva' : 'Clave SII · Empresa'} ayuda="con el RUT de la empresa se entra al SII">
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
            <p className="text-xs text-slate-500">
                Reemplaza la «Clave SII · Empresa» de la ficha del cliente en el CRM (se guarda cifrada).
                Queda anotado quién la cambió, nunca la clave.
            </p>
        </Modal>
    );
};

/** Quiénes no se pueden extraer, agrupados por la causa. */
export const ListaProblemasSii = ({ problemas = [], esAdmin, onArreglar, onAbrir }) => (
    <div className="border-t border-[#f5f0e8] max-h-80 overflow-y-auto pb-2">
        {agrupar(problemas).map(([t, l]) => (
            <div key={t}>
                <p className="px-5 pt-2 pb-1 text-xs font-medium text-slate-500">
                    {FALLA_EXTRACCION[t].t} · {l.length}
                </p>
                {l.map(p => (
                    <div key={p.id} className="flex items-center gap-3 px-5 py-1.5 border-t border-slate-100 text-[12px]">
                        <button type="button" onClick={() => onAbrir?.(p)}
                            className="font-medium text-slate-800 hover:underline truncate max-w-[260px] text-left shrink-0">
                            {p.razonSocial}
                        </button>
                        <span className="text-slate-500 truncate flex-1 min-w-0" title={p.motivo}>{p.motivo}</span>
                        {esAdmin && (FALLA_EXTRACCION[t].boton || p.faltaRut) && (
                            <button type="button" onClick={() => onArreglar?.(p)}
                                className="shrink-0 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded-md px-2 py-0.5 hover:bg-slate-50">
                                {FALLA_EXTRACCION[t].boton || 'Completar RUT'}
                            </button>
                        )}
                    </div>
                ))}
            </div>
        ))}
    </div>
);
