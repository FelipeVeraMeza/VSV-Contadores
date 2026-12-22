// =====================================================================
// TASA DE PPM DEL MES (código 115 del F29) · 17-11-2026
// ---------------------------------------------------------------------
// «Que salga la información de la tasa de la renta, el 115 del
// formulario.» Al 17-11 ningún cliente tenía la tasa en su ficha: los 223
// F29 de septiembre y octubre calculaban PPM $0. Cargarla de a una, desde
// la ficha de cada cliente, eran 108 viajes. Aquí se escriben todas en una
// sola ventana; al guardar, el F29 del mes se recalcula solo.
//   · ModalTasasPpm: la tabla para escribirlas (primero las que faltan).
//   · TasaPpmEnComenzar: el bloque del «Comenzar proceso» de un cliente.
// =====================================================================
import React, { useMemo, useState } from 'react';
import { Percent } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { nombrePeriodo } from '@/lib/declaraciones';
import { guardarTasasPpmApi, leerOFallar } from '@/services/declaracionesService';
import { Modal, Boton, clp } from './comunes';

const tasaTexto = (t) => (t === null || t === undefined ? '' : String(t).replace('.', ','));
const valida = (txt) => {
    const s = String(txt ?? '').trim();
    if (!s) return null;
    const x = Number(s.replace(',', '.'));
    return Number.isFinite(x) && x >= 0 && x <= 50 ? x : NaN;
};

export const DONDE_SALE_LA_TASA = 'La tasa la fija el SII cada año, después de la Operación Renta de abril. '
    + 'Sale en el F29 propuesto del SII y en el último F29 declarado del cliente, en el código 115.';

/** Ventana para escribir la tasa de PPM de varios clientes a la vez. */
export const ModalTasasPpm = ({ sid, periodo, clientes = [], onGuardado, onCerrar }) => {
    const [verTodos, setVerTodos] = useState(false);
    const [txt, setTxt] = useState({});         // empresaId → lo escrito
    const [guardando, setGuardando] = useState(false);
    const faltan = clientes.filter(c => c.fuente === 'sin_dato');
    const lista = verTodos ? clientes : faltan;
    const cambios = useMemo(() => Object.entries(txt)
        .map(([empresaId, t]) => ({ empresaId, tasa: valida(t), original: clientes.find(c => c.empresaId === empresaId)?.tasa ?? null }))
        .filter(c => c.tasa !== null && c.tasa !== c.original), [txt, clientes]);
    const malas = cambios.filter(c => Number.isNaN(c.tasa)).length;

    const guardar = async () => {
        if (!cambios.length || malas) return;
        setGuardando(true);
        try {
            const r = await leerOFallar(guardarTasasPpmApi(sid, periodo, cambios.map(({ empresaId, tasa }) => ({ empresaId, tasa }))));
            const partes = [`${r.guardadas} tasa${r.guardadas === 1 ? '' : 's'} en la ficha`];
            if (r.recalculadas) partes.push(`${r.recalculadas} F29 recalculado${r.recalculadas === 1 ? '' : 's'}`);
            toast({ title: 'Tasas de PPM guardadas', description: partes.join(' · ') });
            if ((r.yaGuardadasEnSii || []).length) {
                toast({ title: 'Ojo: ya estaban guardadas en el SII',
                    description: `${r.yaGuardadasEnSii.join(', ')}. Vuélvelas a «Datos listos», recalcula y corrige el F29 en el SII.` });
            }
            await onGuardado?.();
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se guardaron', description: e.message });
        } finally { setGuardando(false); }
    };

    return (
        <Modal titulo={`Tasa de PPM (código 115) · F29 de ${nombrePeriodo(periodo)}`} ancho="max-w-2xl"
            subtitulo={`${faltan.length} de ${clientes.length} clientes sin tasa`}
            onCerrar={onCerrar}
            pie={<>
                <span className="mr-auto text-xs text-slate-500 self-center">
                    {malas ? <span className="text-red-600">{malas} tasa{malas === 1 ? '' : 's'} fuera de 0 a 50 %</span>
                        : cambios.length ? `${cambios.length} por guardar` : 'Escribe la tasa en %: 0,25 · 1 · 1,5'}
                </span>
                <Boton onClick={onCerrar}>Cancelar</Boton>
                <Boton primario onClick={guardar} cargando={guardando} disabled={!cambios.length || malas > 0}>
                    Guardar {cambios.length || ''} y recalcular
                </Boton>
            </>}>
            <p className="text-[12px] text-slate-600">
                {DONDE_SALE_LA_TASA} Se guarda en la ficha del cliente y sirve para los meses siguientes.
            </p>
            <div className="flex items-center gap-3 text-[12px]">
                <label className="flex items-center gap-1.5 text-slate-600 cursor-pointer">
                    <input type="checkbox" checked={verTodos} onChange={(e) => setVerTodos(e.target.checked)} />
                    Ver también los que ya tienen tasa
                </label>
            </div>
            {!lista.length ? (
                <p className="text-[13px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-2">
                    Todos los clientes del mes tienen su tasa de PPM.
                </p>
            ) : (
                <div className="border border-slate-200 rounded-lg max-h-[50dvh] overflow-y-auto">
                    <table className="tarjetas w-full text-[12px]">
                        <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500">
                            <tr>
                                <th className="text-left font-normal px-3 py-1.5">Cliente</th>
                                <th className="text-right font-normal px-3 py-1.5">Ingresos del mes</th>
                                <th className="text-right font-normal px-3 py-1.5">Hoy</th>
                                <th className="text-right font-normal px-3 py-1.5 w-28">Tasa %</th>
                            </tr>
                        </thead>
                        <tbody>
                            {lista.map(c => {
                                const v = txt[c.empresaId];
                                const mala = v !== undefined && Number.isNaN(valida(v));
                                return (
                                    <tr key={c.id} className="border-t border-slate-100">
                                        <td className="px-3 py-1 text-slate-800 truncate max-w-[260px]" title={c.razonSocial}>{c.razonSocial}</td>
                                        <td className="px-3 py-1 text-right tabular-nums text-slate-500">{c.ingresos ? clp(c.ingresos) : '—'}</td>
                                        <td className="px-3 py-1 text-right">
                                            {c.fuente === 'sin_dato'
                                                ? <span className="text-red-600">sin tasa</span>
                                                : <span className="text-slate-500 tabular-nums">{tasaTexto(c.tasa)} % <span className="text-slate-400">· {c.fuente === 'manual' ? 'a mano' : 'ficha'}</span></span>}
                                        </td>
                                        <td className="px-3 py-1 text-right">
                                            <input value={v ?? ''} inputMode="decimal" placeholder={c.tasa !== null ? tasaTexto(c.tasa) : ''}
                                                onChange={(e) => setTxt(t => ({ ...t, [c.empresaId]: e.target.value }))}
                                                aria-label={`Tasa de PPM de ${c.razonSocial}`}
                                                className={`w-20 h-7 text-right tabular-nums border rounded-md px-2 text-[12px] focus:outline-none focus:border-slate-400 ${
                                                    mala ? 'border-red-400 bg-red-50' : 'border-slate-200'}`} />
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </Modal>
    );
};

/**
 * El bloque de la tasa en «Comenzar proceso»: la muestra si la hay y, si no,
 * deja escribirla ahí mismo antes de comenzar.
 */
export const TasaPpmEnComenzar = ({ sid, d, onGuardada, pendienteRef }) => {
    const [txt, setTxt] = useState('');
    const [guardando, setGuardando] = useState(false);
    const fuente = d.origen?.tasaPpm?.fuente;
    const conocida = fuente === 'ficha' || fuente === 'manual';
    const x = valida(txt);

    // `silencioso`: lo llama «Comenzar» y no repite el aviso de error; devuelve
    // si se pudo, y el que llama decide si sigue.
    const guardar = async ({ silencioso = false } = {}) => {
        if (x === null || Number.isNaN(x)) return false;
        setGuardando(true);
        try {
            await leerOFallar(guardarTasasPpmApi(sid, d.periodo, [{ empresaId: d.empresaId, tasa: x }]));
            toast({ title: `Tasa de PPM ${tasaTexto(x)} %`, description: 'Quedó en la ficha del cliente.' });
            setTxt('');
            await onGuardada?.();
            return true;
        } catch (e) {
            if (!silencioso) toast({ variant: 'destructive', title: 'No se guardó la tasa', description: e.message });
            throw e;
        } finally { setGuardando(false); }
    };

    // LA TASA ESCRITA Y NO GUARDADA (10-12-2026). En la reunión se escribió
    // «0.125» y se apretó «Extraer del SII y comenzar» sin pasar por «Guardar
    // tasa»: la tasa se perdía y el PPM quedaba en $0. Ahora «Comenzar» la
    // guarda primero. Lo que no es una tasa válida detiene el comienzo, en vez
    // de comenzar sin ella como si nada.
    if (pendienteRef) {
        pendienteRef.current = async () => {
            if (conocida || x === null) return;
            if (Number.isNaN(x)) throw new Error(`«${txt}» no es una tasa de PPM válida (entre 0 y 50 %). Corrígela o bórrala.`);
            await guardar({ silencioso: true });
        };
    }

    if (conocida) {
        return (
            <div className="flex items-center gap-2 text-[12px] text-slate-700 border border-slate-200 rounded-md px-3 py-2">
                <Percent size={14} className="text-slate-400 shrink-0" />
                <span className="flex-1">
                    Tasa de PPM (código 115): <strong className="tabular-nums">{tasaTexto(d.tasaPpm)} %</strong>
                    <span className="text-slate-500"> · {fuente === 'manual' ? 'escrita a mano en este mes' : 'de la ficha del cliente'}</span>
                </span>
            </div>
        );
    }
    return (
        <div className="text-[12px] text-red-800 bg-red-50 border border-red-200 rounded-md px-3 py-2 space-y-1.5">
            <p className="flex items-start gap-2">
                <Percent size={14} className="shrink-0 mt-0.5" />
                <span><strong>Falta la tasa de PPM (código 115).</strong> Sin ella el PPM sale $0. {DONDE_SALE_LA_TASA}</span>
            </p>
            <div className="flex items-center gap-2 pl-6">
                <input value={txt} onChange={(e) => setTxt(e.target.value)} inputMode="decimal" placeholder="ej. 0,25"
                    onKeyDown={(e) => { if (e.key === 'Enter') guardar().catch(() => {}); }} aria-label="Tasa de PPM en %"
                    className={`w-24 h-7 text-right tabular-nums border rounded-md px-2 text-[12px] bg-white focus:outline-none ${
                        Number.isNaN(x) ? 'border-red-500' : 'border-red-200 focus:border-red-400'}`} />
                <span>%</span>
                <Boton onClick={() => guardar().catch(() => {})} cargando={guardando} disabled={x === null || Number.isNaN(x)} className="h-7">Guardar tasa</Boton>
            </div>
        </div>
    );
};
