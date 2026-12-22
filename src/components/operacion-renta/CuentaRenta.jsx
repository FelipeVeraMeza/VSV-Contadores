// ============================================================================
// OPERACIÓN RENTA · LA CUENTA BANCARIA DE LA EMPRESA (lo que ve el equipo)
// 21-12-2026
// ----------------------------------------------------------------------------
// El SII deposita ahí la devolución. El formulario la pide desde el 21-12; los
// que llegaron antes no la traen. El cliente la completa con su link; si la dice
// por teléfono o WhatsApp, el equipo la anota acá. Las respuestas no cambian.
// ============================================================================
import React, { useState } from 'react';
import { Boton, inputCls } from '@/components/declaraciones/comunes';
import { toast } from '@/components/ui/use-toast';
import { BANCOS, TIPOS_CUENTA, validarCuenta } from '@/lib/rentaFormulario';
import { cuentaRentaApi } from '@/services/rentaService';

const Fila = ({ label, children }) => (
    <div className="flex justify-between gap-4 border-b border-slate-100 py-1.5 text-[13px] last:border-0">
        <span className="text-slate-500">{label}</span>
        <span className="min-w-0 break-words text-right text-slate-900">{children || '—'}</span>
    </div>
);

/** `editable`: solo el último envío. `onGuardado` refresca el detalle y la lista. */
export const CuentaRenta = ({ sid, formularioId, cuenta, editable = false, onGuardado }) => {
    const [form, setForm] = useState(null);
    const [errores, setErrores] = useState({});
    const [guardando, setGuardando] = useState(false);
    const poner = (campo, valor) => {
        setForm((x) => ({ ...x, [campo]: valor }));
        setErrores(({ [campo]: _, ...resto }) => resto);
    };
    const guardar = async (ev) => {
        ev.preventDefault();
        const r = validarCuenta(form);
        if (Object.keys(r.errores).length) { setErrores(r.errores); return; }
        setGuardando(true);
        try {
            await cuentaRentaApi(sid, formularioId, r.datosBancarios);
            await onGuardado?.();
            setForm(null);
            toast({ title: 'Cuenta bancaria guardada', duration: 2500 });
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo guardar', description: e.message });
        } finally { setGuardando(false); }
    };
    const lista = (campo, label, opciones) => (
        <label className="block text-[12px] text-slate-600">{label}
            <select value={form[campo]} onChange={(e) => poner(campo, e.target.value)} className={`mt-0.5 ${inputCls}`}>
                <option value="">Elige una opción</option>
                {opciones.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
            {errores[campo] && <span className="text-red-600" role="alert">{errores[campo]}</span>}
        </label>
    );
    return (
        <>
            <div className="flex items-center justify-between gap-2 pb-1 pt-4">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Datos bancarios de la empresa (devolución)</p>
                {editable && !form && (
                    <Boton onClick={() => { setErrores({}); setForm({ banco: '', tipoCuenta: '', numeroCuenta: '', ...cuenta }); }}>
                        {cuenta ? 'Cambiar la cuenta' : 'Anotar la cuenta'}
                    </Boton>
                )}
            </div>
            {form ? (
                <form onSubmit={guardar} noValidate className="space-y-2 rounded-lg bg-slate-50 p-3">
                    <p className="text-[12px] text-slate-600">La cuenta tiene que estar a nombre de la empresa, con su RUT.</p>
                    {lista('banco', 'Banco', BANCOS)}
                    {lista('tipoCuenta', 'Tipo de cuenta', TIPOS_CUENTA)}
                    <label className="block text-[12px] text-slate-600">Número de cuenta
                        <input value={form.numeroCuenta} onChange={(e) => poner('numeroCuenta', e.target.value)} inputMode="numeric" autoComplete="off" maxLength={30} className={`mt-0.5 ${inputCls}`} />
                        {errores.numeroCuenta && <span className="text-red-600" role="alert">{errores.numeroCuenta}</span>}
                    </label>
                    <div className="flex items-center gap-3 pt-1">
                        <button type="submit" disabled={guardando} className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50">{guardando ? 'Guardando…' : 'Guardar la cuenta'}</button>
                        <button type="button" onClick={() => setForm(null)} disabled={guardando} className="text-xs text-slate-600 hover:underline">Cancelar</button>
                    </div>
                </form>
            ) : cuenta ? (
                <>
                    <Fila label="Banco">{cuenta.banco}</Fila>
                    <Fila label="Tipo de cuenta">{cuenta.tipoCuenta}</Fila>
                    <Fila label="N° de cuenta">{cuenta.numeroCuenta}</Fila>
                </>
            ) : <p className="py-1.5 text-[13px] text-amber-800">Falta la cuenta bancaria.</p>}
        </>
    );
};
