import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Smartphone, Share, PlusSquare, X } from 'lucide-react';
import { alCambiarInstalacion, comoSeInstala, instalar } from '@/lib/instalarApp';

// «Instalar app» (22-12-2026). En Android y en el computador abre el aviso del
// navegador; en iPhone explica los dos pasos, que es lo único que Apple permite.
// Si ya está instalada, o el navegador no puede, no se dibuja nada.
export default function InstalarApp({ nombre = 'Octopus', className = '' }) {
  const [modo, setModo] = useState(comoSeInstala);
  const [pasos, setPasos] = useState(false);
  useEffect(() => alCambiarInstalacion(() => setModo(comoSeInstala())), []);
  if (modo === 'instalada' || modo === 'no') return null;
  return (
    <>
      <button type="button" onClick={() => (modo === 'boton' ? instalar() : setPasos(true))}
        className={`flex h-11 w-full items-center gap-3 rounded-lg px-3 text-[13.5px] font-medium text-emerald-700 hover:bg-emerald-50 ${className}`}>
        <Smartphone className="h-5 w-5" /> Instalar {nombre} como app
      </button>
      {pasos && createPortal(
        <div className="fixed inset-0 z-[110] flex items-end bg-black/40 sm:items-center sm:justify-center" onClick={() => setPasos(false)}>
          <div role="dialog" aria-label="Instalar en iPhone" className="pie-seguro w-full rounded-t-2xl bg-white p-5 sm:max-w-sm sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[17px] font-semibold text-slate-900">Instalar en tu iPhone</h2>
              <button type="button" aria-label="Cerrar" onClick={() => setPasos(false)} className="-mr-2 flex h-11 w-11 items-center justify-center text-slate-500"><X size={20} /></button>
            </div>
            <ol className="space-y-3 text-[15px] text-slate-700">
              <li className="flex items-center gap-3"><Share className="h-5 w-5 flex-shrink-0 text-emerald-700" /> En Safari, toca el botón Compartir.</li>
              <li className="flex items-center gap-3"><PlusSquare className="h-5 w-5 flex-shrink-0 text-emerald-700" /> Elige «Agregar a inicio» y confirma.</li>
            </ol>
          </div>
        </div>, document.body)}
    </>
  );
}
