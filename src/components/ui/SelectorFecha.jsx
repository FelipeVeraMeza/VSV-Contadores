import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { aTexto, aISO } from '@/components/ui/CampoFecha';
import { hoyChile } from '@/lib/hoyChile';

// =====================================================================
// SELECTOR DE FECHA · calendario propio que se cierra al elegir el día
// ---------------------------------------------------------------------
// Observación 16-11-2026 (Marcar pagada en Cobro del Mes): el `<input
// type="date">` del navegador se sentía tosco — segmentos dd/mm/aaaa que hay
// que acertar, un ícono chico para abrir el calendario y un calendario que
// no siempre se cierra al elegir. Este campo:
//   · abre el calendario al hacer clic en cualquier parte del campo;
//   · se CIERRA SOLO al elegir el día (y con Esc o clic afuera);
//   · también se puede escribir: 5/11, 05-11-2026, 05112026 (igual que
//     CampoFecha, del que reusa el parseo);
//   · trae «Hoy» y «Ayer», que son el 90 % de los pagos que se anotan.
// El valor que entra y sale es ISO (aaaa-mm-dd), igual que el input nativo,
// así que reemplazarlo no cambia nada de lo que se guarda.
//
// El calendario va por portal con posición fija: los diálogos donde se usa
// tienen el cuerpo con scroll (overflow-auto) y un absolute quedaría cortado.
// Esc se detiene acá para no cerrar también el diálogo de atrás.
// =====================================================================

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const DIAS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

// Todo en UTC y en texto ISO: sin horas locales de por medio no hay corrimientos
// de un día por zona horaria.
const isoDe = (a, m, d) => `${a}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const sumarDias = (iso, n) => {
  const f = new Date(`${iso}T12:00:00Z`);
  f.setUTCDate(f.getUTCDate() + n);
  return f.toISOString().slice(0, 10);
};

// Prefijo con la autocompletación del año: «5/11» → 05-11 del año actual.
const entender = (texto) => {
  const t = String(texto || '').trim();
  const partes = t.split(/\D+/).filter(Boolean);
  if (partes.length === 2) return aISO(`${partes[0]}-${partes[1]}-${hoyChile().slice(0, 4)}`);
  return aISO(t);
};

const SelectorFecha = ({ value, onChange, min, max, ariaLabel = 'Fecha', className = '' }) => {
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState(() => aTexto(value));
  const [aviso, setAviso] = useState('');
  const [vista, setVista] = useState(() => (value || hoyChile()).slice(0, 7)); // aaaa-mm a la vista
  const [pos, setPos] = useState(null);
  const campo = useRef(null);
  const input = useRef(null);
  const panel = useRef(null);

  useEffect(() => { setTexto(aTexto(value)); setAviso(''); }, [value]);

  const fueraDeRango = (iso) => (min && iso < min) || (max && iso > max);

  const abrir = () => {
    if (abierto) return;
    setVista((value || hoyChile()).slice(0, 7));
    setAbierto(true);
  };
  const cerrar = () => setAbierto(false);

  const elegir = (iso) => {
    if (fueraDeRango(iso)) return;
    setAviso('');
    setTexto(aTexto(iso));
    if (iso !== value) onChange(iso);
    cerrar();
    input.current?.blur();
  };

  const confirmarTexto = () => {
    if (aTexto(value) === texto) return;
    const iso = entender(texto);
    if (!iso) { setTexto(aTexto(value)); setAviso(texto.trim() ? 'No se entendió la fecha' : ''); return; }
    if (min && iso < min) { setTexto(aTexto(value)); setAviso(`No puede ser antes del ${aTexto(min)}`); return; }
    if (max && iso > max) { setTexto(aTexto(value)); setAviso(`No puede ser después del ${aTexto(max)}`); return; }
    setAviso('');
    setTexto(aTexto(iso));
    if (iso !== value) onChange(iso);
  };

  // Posición del panel: debajo del campo, o arriba si no cabe.
  useLayoutEffect(() => {
    if (!abierto) return undefined;
    const ubicar = () => {
      const r = campo.current?.getBoundingClientRect();
      if (!r) return;
      const alto = panel.current?.offsetHeight || 300;
      const ancho = 256;
      const abajo = r.bottom + 4 + alto <= window.innerHeight;
      setPos({
        top: abajo ? r.bottom + 4 : Math.max(8, r.top - 4 - alto),
        left: Math.min(Math.max(8, r.left), window.innerWidth - ancho - 8),
      });
    };
    ubicar();
    window.addEventListener('resize', ubicar);
    window.addEventListener('scroll', ubicar, true);
    return () => { window.removeEventListener('resize', ubicar); window.removeEventListener('scroll', ubicar, true); };
  }, [abierto]);

  // Clic afuera cierra (y confirma lo escrito).
  useEffect(() => {
    if (!abierto) return undefined;
    const alClic = (e) => {
      if (campo.current?.contains(e.target) || panel.current?.contains(e.target)) return;
      cerrar();
    };
    document.addEventListener('mousedown', alClic);
    return () => document.removeEventListener('mousedown', alClic);
  }, [abierto]);

  const [anio, mes] = vista.split('-').map(Number); // mes 1-12
  const moverMes = (n) => {
    const f = new Date(Date.UTC(anio, mes - 1 + n, 1));
    setVista(f.toISOString().slice(0, 7));
  };
  const primerDia = (new Date(Date.UTC(anio, mes - 1, 1)).getUTCDay() + 6) % 7; // lunes = 0
  const diasMes = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  const celdas = [...Array(primerDia).fill(null), ...Array.from({ length: diasMes }, (_, i) => i + 1)];
  const hoy = hoyChile();
  const ayer = sumarDias(hoy, -1);
  // El mes anterior tiene algún día elegible si el 1° de este es posterior a min;
  // el siguiente, si el último de este es anterior a max.
  const puedeAntes = !min || `${vista}-01` > min;
  const puedeDespues = !max || isoDe(anio, mes - 1, diasMes) < max;

  return (
    <div ref={campo} className={`relative ${className}`}>
      <div onClick={() => { abrir(); input.current?.focus(); }}
        className={`flex items-center gap-2 w-full border rounded-md px-2.5 py-1.5 bg-white cursor-text transition-colors ${
          abierto ? 'border-slate-500' : aviso ? 'border-red-300' : 'border-slate-300 hover:border-slate-400'}`}>
        <input ref={input} type="text" inputMode="numeric" value={texto} placeholder="dd-mm-aaaa"
          aria-label={ariaLabel}
          onFocus={abrir}
          onChange={(e) => { setTexto(e.target.value); if (aviso) setAviso(''); }}
          onBlur={confirmarTexto}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); confirmarTexto(); cerrar(); e.currentTarget.blur(); }
            if (e.key === 'Escape' && abierto) { e.stopPropagation(); setTexto(aTexto(value)); cerrar(); }
            if (e.key === 'Tab') cerrar();
          }}
          className={`flex-1 min-w-0 bg-transparent text-[13px] tabular-nums focus:outline-none ${aviso ? 'text-red-600' : 'text-slate-900'}`} />
        <CalendarDays size={14} className="text-slate-400 shrink-0" />
      </div>
      {aviso && <p className="mt-1 text-[11px] text-red-600">{aviso}</p>}

      {abierto && createPortal(
        <div ref={panel} role="dialog" aria-label="Elegir fecha"
          // Que el clic en el calendario no le quite el foco al campo: si lo
          // quitara, el blur confirmaría el texto antes de que llegue el día.
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); cerrar(); } }}
          style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999, width: 256 }}
          className="z-[200] bg-white border border-slate-200 rounded-lg shadow-xl p-2.5 select-none">
          <div className="flex items-center justify-between mb-1.5">
            <button type="button" onClick={() => moverMes(-1)} disabled={!puedeAntes}
              className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 disabled:opacity-30" aria-label="Mes anterior">
              <ChevronLeft size={15} />
            </button>
            <span className="text-[12px] font-semibold text-slate-800">{MESES[mes - 1]} {anio}</span>
            <button type="button" onClick={() => moverMes(1)} disabled={!puedeDespues}
              className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 disabled:opacity-30" aria-label="Mes siguiente">
              <ChevronRight size={15} />
            </button>
          </div>
          <div className="grid grid-cols-7 text-center mb-0.5">
            {DIAS.map((d, i) => <span key={i} className="text-[10px] font-medium text-slate-400 py-0.5">{d}</span>)}
          </div>
          <div className="grid grid-cols-7 gap-0.5">
            {celdas.map((d, i) => {
              if (!d) return <span key={`v${i}`} />;
              const iso = isoDe(anio, mes - 1, d);
              const elegido = iso === value;
              const esHoy = iso === hoy;
              const bloqueado = fueraDeRango(iso);
              return (
                <button key={iso} type="button" disabled={bloqueado} onClick={() => elegir(iso)}
                  className={`h-8 rounded-md text-[12px] tabular-nums transition-colors ${
                    elegido ? 'bg-[#199b4d] text-white font-semibold'
                      : bloqueado ? 'text-slate-300 cursor-not-allowed'
                        : esHoy ? 'text-[#199b4d] font-semibold ring-1 ring-inset ring-[#199b4d]/40 hover:bg-emerald-50'
                          : 'text-slate-700 hover:bg-slate-100'}`}>
                  {d}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-1.5 mt-2 pt-2 border-t border-slate-100">
            {[['Hoy', hoy], ['Ayer', ayer]].map(([txt, iso]) => (
              <button key={txt} type="button" disabled={fueraDeRango(iso)} onClick={() => elegir(iso)}
                className="text-[11px] font-medium text-slate-700 border border-slate-200 rounded-md px-2 py-0.5 hover:bg-slate-50 disabled:opacity-30">
                {txt}
              </button>
            ))}
            <span className="ml-auto text-[10px] text-slate-400">o escríbela: 5/11</span>
          </div>
        </div>,
        document.body)}
    </div>
  );
};

export default SelectorFecha;
