import React, { useEffect, useState } from 'react';
import { Menu } from 'lucide-react';

// ============================================================================
// LA BARRA DE ABAJO DEL TELÉFONO · 22-12-2026
// ----------------------------------------------------------------------------
// En el teléfono todo colgaba de un botón de 24 px arriba a la izquierda, el
// lugar más lejos del pulgar. Acá van las cuatro secciones que más se usan y el
// menú completo, a 60 px de alto y al alcance de una mano.
//
// Va DENTRO del flujo de la página, no flotando: así nunca tapa la última fila
// de una lista. Al escribir se esconde, porque el teclado del teléfono ya se
// lleva media pantalla.
// ============================================================================
const ES_TEXTO = 'input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=range]):not([type=file]), textarea, [contenteditable="true"]';

export function useEscribiendo() {
  const [si, setSi] = useState(false);
  useEffect(() => {
    if (!window.matchMedia?.('(pointer: coarse)').matches) return undefined;
    let espera;
    const entra = (e) => { if (e.target?.matches?.(ES_TEXTO)) { clearTimeout(espera); setSi(true); } };
    // Al pasar de un campo a otro no debe parpadear.
    const sale = () => { clearTimeout(espera); espera = setTimeout(() => setSi(false), 120); };
    document.addEventListener('focusin', entra);
    document.addEventListener('focusout', sale);
    return () => { clearTimeout(espera); document.removeEventListener('focusin', entra); document.removeEventListener('focusout', sale); };
  }, []);
  return si;
}

export default function BarraInferior({ opciones, activa, onIr, onMenu, menuAbierto, onApoyar }) {
  const escribiendo = useEscribiendo();
  useEffect(() => {
    document.documentElement.classList.toggle('con-barra', !escribiendo);
    return () => document.documentElement.classList.remove('con-barra');
  }, [escribiendo]);
  if (escribiendo) return null;

  const clase = (on) => `relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-xs leading-none ${
    on ? 'font-semibold text-emerald-700' : 'font-medium text-slate-500'}`;
  return (
    <nav aria-label="Secciones principales" className="no-imprimir flex-shrink-0 border-t border-[#efe8dd] bg-white md:hidden [@media(max-height:480px)]:hidden" style={{ paddingBottom: 'var(--sa-abajo)' }}>
      <div className="flex h-[3.75rem] items-stretch">
        {opciones.map((o) => {
          const Icono = o.icon; const on = !menuAbierto && activa === o.id;
          return (
            <button key={o.id} type="button" aria-current={on ? 'page' : undefined} className={clase(on)}
              onPointerDown={() => onApoyar?.(o.modulo)} onClick={() => onIr(o)}>
              {on && <span className="absolute inset-x-4 top-0 h-[3px] rounded-b-full bg-emerald-600" aria-hidden="true" />}
              <Icono className="h-[22px] w-[22px]" aria-hidden="true" />
              <span className="max-w-full truncate pt-0.5">{o.nombre}</span>
            </button>
          );
        })}
        <button type="button" onClick={onMenu} aria-expanded={menuAbierto} className={clase(menuAbierto)}>
          <Menu className="h-[22px] w-[22px]" aria-hidden="true" />
          <span className="pt-0.5">Menú</span>
        </button>
      </div>
    </nav>
  );
}
