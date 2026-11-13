// OFICINA VIRTUAL · EL CONTRATO PARA LEER EN LA PÁGINA · 20-10-2026
// Los navegadores del celular no muestran un PDF dentro de la página (el
// recuadro sale en blanco). Esta vista arma el MISMO contrato —la misma
// plantilla (src/lib/ovContrato.js) con los mismos datos y fechas— como texto,
// para leerlo cómodo en cualquier pantalla. El PDF que se acepta es el del
// servidor; si la versión de la plantilla no calza, no se muestra esta vista
// (la página cae al PDF).
import React, { useMemo } from 'react';
import { armarContrato, versionDelContrato } from '@/lib/ovContrato';
import { cleanRut } from '@/lib/rut';

export function puedeLeerse(s) {
  return Boolean(s?.datos && s?.contrato && s.borrador?.contratoVersion === versionDelContrato(s.plan?.meses ?? 12));
}

export default function LecturaContrato({ s }) {
  const c = useMemo(() => {
    try {
      const d = s.datos;
      return armarContrato({
        ...d, rutEmpresa: cleanRut(d.rutEmpresa || ''), repRut: cleanRut(d.repRut || ''), meses: s.plan?.meses ?? d.meses ?? 12,
        fechaContrato: s.borrador?.fechaContrato || s.contrato.fechaContrato, inicioVigencia: s.contrato.inicio, finVigencia: s.contrato.fin,
      });
    } catch { return null; }
  }, [s]);
  if (!c) return null;
  const texto = (p) => (typeof p === 'string' ? p : p.texto);
  return (
    <article className="max-h-[65vh] overflow-y-auto bg-white px-4 py-5 text-[14px] leading-relaxed text-[#2f3a40] sm:px-8 sm:py-7" aria-label="Texto del contrato">
      <h2 className="text-center text-[16px] font-bold">{c.titulo}</h2>
      <p className="mt-2 text-center text-[13px] font-semibold">{c.encabezado.join(' · ')}</p>
      <p className="mt-4 font-semibold">{c.lugarFecha}</p>
      {c.comparecencia.map((p, i) => <p key={i} className="mt-2 text-left sm:text-justify">{p}</p>)}
      {c.clausulas.map((cl) => (
        <section key={cl.numero} className="mt-4">
          <h3 className="text-[14px] font-bold text-[#1fa34a]">{cl.numero} · {cl.titulo}</h3>
          {cl.parrafos.map((p, i) => <p key={i} className={`mt-1.5 text-left sm:text-justify ${typeof p !== 'string' && p.sangria ? 'pl-4 font-medium' : ''}`}>{texto(p)}</p>)}
        </section>
      ))}
      <div className="mt-8 grid gap-6 sm:grid-cols-2">
        {c.firmas.map((f, i) => (
          <div key={i} className="border-t border-slate-400 pt-2 text-center text-[13px]">
            <p className="font-semibold">{f[0]}</p>{f.slice(1).map((l) => <p key={l}>{l}</p>)}
          </div>
        ))}
      </div>
    </article>
  );
}
