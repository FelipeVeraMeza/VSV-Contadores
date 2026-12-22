// «MES DE PAGO» · 06-10-2026
//
// Se elige al facturar (manual, masiva por archivo y lote del Cobro del Mes): la
// factura vence el día 5 de ese mes. Por defecto, el mes siguiente al del
// servicio (septiembre → 5 de octubre). La regla vive en src/lib/vencimiento.js,
// la misma que usa el servidor.
//
// Si ese día 5 ya pasó hoy, la factura nacería VENCIDA: al cliente le llega un
// atraso que no le corresponde y queda fuera del próximo lote. Desde el
// 21-12-2026 esos meses no se pueden elegir (la 1833 nació 5 días vencida); si
// el valor quedó en uno pasado —se dejó la pantalla abierta—, se avisa y se
// ofrece el mes siguiente.
import { AlertTriangle } from 'lucide-react';
import { opcionesMesPago, vencimientoDe, naceVencida, textoFecha, sumarMeses } from '@/lib/vencimiento';
import { hoyChile } from '@/lib/hoyChile';

export default function SelectorMesPago({ mesServicio, value, onChange, disabled = false, compacto = false }) {
  const opciones = opcionesMesPago(mesServicio);
  const vence = vencimientoDe(value);
  const hoy = hoyChile();
  const vencida = naceVencida(vence, hoy);
  // El primer mes cuyo día 5 todavía no pasa, para el atajo del aviso.
  let siguienteSano = value;
  for (let i = 0; i < 24 && naceVencida(vencimientoDe(siguienteSano), hoy); i++) siguienteSano = sumarMeses(siguienteSano, 1);

  return (
    <div className={compacto ? 'flex flex-wrap items-center gap-2' : 'space-y-1.5'}>
      <select value={value || ''} onChange={(e) => onChange(e.target.value)} disabled={disabled || !opciones.length}
        aria-label="Mes de pago"
        className={`${compacto ? 'h-9 text-xs rounded-lg px-2' : 'w-full h-12 text-sm rounded-xl px-3'} bg-slate-50 border border-[#efe8dd] font-bold text-slate-800 outline-none focus:border-blue-500 disabled:opacity-50`}>
        {opciones.map((o) => (
          <option key={o.valor} value={o.valor} disabled={naceVencida(o.vence, hoy) && o.valor !== value}>
            {o.texto}{naceVencida(o.vence, hoy) ? ' (ya pasó)' : o.sugerida ? ' (sugerido)' : ''}
          </option>
        ))}
        {value && !opciones.some((o) => o.valor === value) && (
          <option value={value}>Vence el {textoFecha(vence)}</option>
        )}
      </select>
      {vencida && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs leading-snug text-amber-800">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />
          <span>
            El {textoFecha(vence)} ya pasó: la factura <b>nace vencida</b> y el cliente quedará como moroso
            para el próximo lote.{' '}
            {siguienteSano && siguienteSano !== value && (
              <button type="button" onClick={() => onChange(siguienteSano)} disabled={disabled}
                className="font-bold underline underline-offset-2 hover:text-amber-950">
                Usar el {textoFecha(vencimientoDe(siguienteSano))}
              </button>
            )}
          </span>
        </div>
      )}
    </div>
  );
}
