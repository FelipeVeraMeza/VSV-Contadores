// ============================================================================
// TABLAS QUE EN EL TELÉFONO SE LEEN COMO TARJETAS · 22-12-2026
// ----------------------------------------------------------------------------
// Una tabla de ocho columnas en 390 px obliga a deslizar de lado y se pierde de
// vista de quién es cada cifra. Con la clase `tarjetas` (el dibujo está en
// index.css) cada fila es una tarjeta y cada celda lleva el nombre de su columna.
//
// Este archivo pone esos nombres: lee el encabezado y lo copia en `data-col`.
// Las pantallas no tienen que repetir el nombre de cada columna en cada celda, y
// una tabla nueva se adapta con solo agregar la clase.
//
// Solo trabaja a menos de 768 px. En el computador no hace nada.
// ============================================================================
import { useEffect } from 'react';

const limpio = (t) => String(t || '').replace(/[▲▼↑↓⇅]/g, '').replace(/\s+/g, ' ').trim();
const poner = (e, k, v) => { if (e.getAttribute(k) !== v) e.setAttribute(k, v); };

export function vestirTabla(tabla) {
  const fila = tabla.tHead?.rows?.[tabla.tHead.rows.length - 1];
  if (!fila) return;
  const nombres = [];
  for (const th of fila.cells) { const n = limpio(th.dataset.nombre || th.innerText || th.textContent); for (let i = 0; i < (th.colSpan || 1); i += 1) nombres.push(n); }
  for (const cuerpo of tabla.tBodies) for (const tr of cuerpo.rows) {
    // Si la celda que identifica la fila no es la primera, se marca con `data-titulo`.
    const elegida = tr.querySelector(':scope > td[data-titulo]');
    let col = 0; let titulo = false;
    for (const td of tr.cells) {
      const span = td.colSpan || 1;
      const nombre = nombres[col] || '';
      const casilla = td.querySelector('input[type="checkbox"], [role="checkbox"]');
      const texto = limpio(td.textContent);
      const vacio = !texto && !td.querySelector('button, a, input, select, svg, img');
      let papel = '';
      if (span > 1 && span >= nombres.length - 1) papel = 'completa';
      else if (casilla && !texto) papel = 'marcar';
      else if (vacio || /^[—–-]$/.test(texto)) papel = 'vacia';
      else if (elegida ? td === elegida : !titulo) { papel = 'titulo'; titulo = true; }
      else if (!nombre || /^acci/i.test(nombre)) papel = 'acciones';
      for (const c of ['completa', 'marcar', 'vacia', 'titulo', 'acciones']) if (td.classList.contains(c) !== (c === papel)) td.classList.toggle(c, c === papel);
      poner(td, 'data-col', papel ? '' : nombre);
      col += span;
    }
  }
}

/** Una vez, en MainPage: cuida todas las tablas con la clase `tarjetas` de la página. */
export function useTablasMovil() {
  useEffect(() => {
    // Desde <body>: las ventanas se dibujan fuera de MainPage y también tienen tablas.
    const raiz = document.body;
    if (typeof MutationObserver === 'undefined') return undefined;
    const mq = window.matchMedia('(max-width: 767px)');
    let cuadro = 0; let ojo = null;
    const vestir = () => { cuadro = 0; raiz.querySelectorAll('table.tarjetas').forEach(vestirTabla); };
    const pedir = () => { if (!cuadro) cuadro = requestAnimationFrame(vestir); };
    const partir = () => {
      ojo?.disconnect(); ojo = null;
      if (!mq.matches) return;
      ojo = new MutationObserver(pedir);
      ojo.observe(raiz, { childList: true, subtree: true });
      pedir();
    };
    partir();
    mq.addEventListener?.('change', partir);
    return () => { ojo?.disconnect(); cancelAnimationFrame(cuadro); mq.removeEventListener?.('change', partir); };
  }, []);
}
