// El recuadro para firmar con el dedo, el lápiz o el mouse · 24-12-2026
import { useEffect, useRef, useState } from 'react';

export default function LienzoFirma({ onCambio, alto = 170 }) {
  const ref = useRef(null); const trazo = useRef({ dibujando: false, largo: 0, x: 0, y: 0, lineas: [] });
  const [vacio, setVacio] = useState(true);
  const preparar = () => {
    const c = ref.current; if (!c) return;
    const r = Math.min(window.devicePixelRatio || 1, 2);
    c.width = Math.round(c.clientWidth * r); c.height = Math.round(c.clientHeight * r);
    const g = c.getContext('2d'); g.scale(r, r); g.lineWidth = 2.2; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#1e293b';
  };
  const borrar = () => { preparar(); trazo.current.largo = 0; trazo.current.lineas = []; setVacio(true); onCambio(null); };
  useEffect(() => {
    preparar(); let ancho = ref.current?.clientWidth;
    // Cambiar el tamaño vacía el lienzo: se vuelve a dibujar lo firmado, achicado si ya no cabe.
    const cambio = () => {
      const c = ref.current; if (!c || c.clientWidth === ancho) return;
      const k = Math.min(1, c.clientWidth / ancho); ancho = c.clientWidth; preparar();
      const t = trazo.current; t.lineas = t.lineas.map((l) => l.map((v) => v * k));
      const g = c.getContext('2d'); for (const [a, b, x, y] of t.lineas) { g.beginPath(); g.moveTo(a, b); g.lineTo(x, y); g.stroke(); }
    };
    window.addEventListener('resize', cambio);
    return () => window.removeEventListener('resize', cambio);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const punto = (e) => { const r = ref.current.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const bajar = (e) => { e.preventDefault(); ref.current.setPointerCapture?.(e.pointerId); Object.assign(trazo.current, punto(e), { dibujando: true }); };
  const mover = (e) => {
    const t = trazo.current; if (!t.dibujando) return;
    const p = punto(e); const g = ref.current.getContext('2d'); g.beginPath(); g.moveTo(t.x, t.y); g.lineTo(p.x, p.y); g.stroke();
    t.lineas.push([t.x, t.y, p.x, p.y]);
    t.largo += Math.hypot(p.x - t.x, p.y - t.y); t.x = p.x; t.y = p.y; if (vacio) setVacio(false);
  };
  const soltar = () => {
    if (!trazo.current.dibujando) return; trazo.current.dibujando = false;
    // Un punto o una rayita no es una firma.
    onCambio(trazo.current.largo > 60 ? ref.current.toDataURL('image/png') : null);
  };
  return (
    <div>
      <div className="relative rounded-lg border border-slate-300 bg-white">
        <canvas ref={ref} style={{ height: alto, touchAction: 'none' }} className="block w-full cursor-crosshair" onPointerDown={bajar} onPointerMove={mover} onPointerUp={soltar} onPointerCancel={soltar} role="img" aria-label="Recuadro para dibujar la firma" />
        {vacio && <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-slate-400">Firma aquí con el dedo o el mouse</p>}
      </div>
      {!vacio && <button type="button" onClick={borrar} className="mt-1 text-[13px] text-slate-500 underline underline-offset-2 hover:text-slate-900">Borrar y firmar de nuevo</button>}
    </div>
  );
}
