// MEDIDOR DE CLAVE · 01-12-2026
// Uno solo para Administración (crear/editar usuario), Mi perfil y «Elige tu
// clave». Dice lo que falta con la MISMA regla que aplica el servidor
// (src/lib/politicaClave.js): si aquí sale verde, el servidor la acepta.
import { Check, X } from 'lucide-react';
import { fuerzaDeClave, problemasDeClave } from '@/lib/politicaClave';

const COLORES = ['bg-red-400', 'bg-amber-400', 'bg-lime-500', 'bg-emerald-500', 'bg-emerald-600'];

export default function MedidorClave({ clave, datos }) {
  if (!clave) return null;
  const { nivel, texto } = fuerzaDeClave(clave, datos);
  const problemas = problemasDeClave(clave, datos);
  return (
    <div className="mt-1.5" data-testid="medidor-clave" aria-live="polite">
      <div className="flex gap-1" aria-hidden="true">
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={`h-1 flex-1 rounded-full ${nivel >= i ? COLORES[nivel] : nivel === 0 && i === 1 ? COLORES[0] : 'bg-slate-200'}`} />
        ))}
      </div>
      {problemas.length ? (
        <ul className="mt-1 space-y-0.5">
          {problemas.map((p) => (
            <li key={p} className="flex items-start gap-1 text-[11px] text-red-600"><X size={12} className="mt-px shrink-0" />{p}</li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 flex items-center gap-1 text-[11px] text-emerald-700"><Check size={12} />{texto}</p>
      )}
    </div>
  );
}
