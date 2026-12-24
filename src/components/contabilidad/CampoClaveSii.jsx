// LA CLAVE DEL SII, ESCRITA DONDE FALLÓ · 24-12-2026
// Felipe: «si falla, debe haber en el dashboard una opción donde yo pueda
// ingresar directamente la clave nueva del cliente». Es un solo campo para la
// ventana de una empresa, la de todas y «Claves y problemas».
//
// Guarda donde siempre: la «Clave SII · Empresa» de la ficha del CRM, cifrada.
//
// El campo NO es de tipo contraseña a propósito: con ese tipo el navegador ofrece
// guardar la clave, y las de los clientes no pueden quedar en un computador. Se
// tapa con estilo y se avisa a los gestores de claves que no la tomen.
import React, { useRef, useState } from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { guardarClaveSiiApi, leerOFallar } from '@/services/declaracionesService';

/** El campo de clave que sigue en la misma lista (el contenedor lleva `data-claves`). */
const elQueSigue = (campo) => {
  const todos = [...(campo?.closest('[data-claves]')?.querySelectorAll('[data-campo-clave]') || [])];
  return todos[todos.indexOf(campo) + 1] || null;
};

/** `onGuardada(saltar)`: `saltar()` lleva el cursor a la empresa siguiente. */
const CampoClaveSii = ({ sid, empresaId, etiqueta = 'Clave del SII de la empresa', placeholder = 'Clave del SII', boton = 'Guardar', grande = false, autoFocus = false, className = '', onGuardada }) => {
  const [clave, setClave] = useState('');
  const [ver, setVer] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState(null);
  const campo = useRef(null);

  const guardar = async () => {
    if (!clave.trim() || guardando) return;
    setGuardando(true); setError(null);
    const siguiente = elQueSigue(campo.current); // antes de guardar: la fila puede desaparecer
    try {
      await leerOFallar(guardarClaveSiiApi(sid, empresaId, { clave, origen: 'contabilidad' }));
      setClave(''); setVer(false);
      onGuardada?.(() => siguiente?.focus());
    } catch (e) { setError(e.message || 'No se guardó la clave.'); } finally { setGuardando(false); }
  };

  const alto = grande ? 'h-10 text-sm' : 'h-8 text-[13px]';
  return (
    <div className={className}>
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <input ref={campo} data-campo-clave type="text" value={clave} maxLength={100} autoFocus={autoFocus} aria-label={etiqueta} aria-invalid={Boolean(error)} placeholder={placeholder}
            autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} data-1p-ignore data-lpignore="true" data-bwignore="true"
            style={ver ? undefined : { WebkitTextSecurity: 'disc' }}
            onChange={e => { setClave(e.target.value); setError(null); }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); guardar(); } }}
            className={`${alto} w-full rounded-lg border bg-white pl-3 pr-9 text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none ${error ? 'border-red-400' : 'border-[#e6dccb]'}`} />
          <button type="button" tabIndex={-1} onClick={() => setVer(v => !v)} aria-label={ver ? 'Ocultar clave' : 'Ver clave'}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700">
            {ver ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        </div>
        <button type="button" onClick={guardar} disabled={!clave.trim() || guardando}
          className={`${alto} inline-flex shrink-0 items-center justify-center rounded-lg bg-emerald-600 px-3 font-medium text-white hover:bg-emerald-700 disabled:bg-slate-100 disabled:text-slate-400`}>
          {guardando ? <Loader2 className="h-4 w-4 animate-spin" aria-label="Guardando" /> : boton}
        </button>
      </div>
      {error && <p role="alert" className="mt-1 text-xs text-red-700">{error}</p>}
    </div>
  );
};

export default CampoClaveSii;
