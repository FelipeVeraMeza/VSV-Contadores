// OFICINA VIRTUAL · EL CONTRATO PARA LEER EN LA PÁGINA · 20-10-2026
// Los navegadores del celular no muestran un PDF dentro de la página (el
// recuadro sale en blanco). Esta vista arma el MISMO contrato —la misma
// plantilla (src/lib/ovContrato.js) con los mismos datos y fechas— como texto,
// para leerlo cómodo en cualquier pantalla. El PDF que se acepta es el del
// servidor; si la versión de la plantilla no calza, no se muestra esta vista
// (la página cae al PDF).
import React, { useMemo } from 'react';
import { armarContrato, esPlantillaVigente } from '@/lib/ovContrato';
import { cleanRut } from '@/lib/rut';

export function puedeLeerse(s) {
  // Solo la plantilla vigente (16-11-2026): un borrador viejo se ve en PDF.
  return Boolean(s?.datos && s?.contrato && esPlantillaVigente(s.borrador?.contratoVersion));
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
    <article className="max-h-[65dvh] overflow-y-auto bg-white px-4 py-5 text-[14px] leading-relaxed text-[#2f3a40] sm:px-8 sm:py-7" aria-label="Texto del contrato">
      <h2 className="whitespace-pre-line text-center text-[16px] font-bold">{c.titulo}</h2>
      <p className="mt-2 text-center text-[13px] font-semibold">{c.encabezado.join(' · ')}</p>
      {c.folio && <p className="mt-1 text-center text-[12px] text-slate-500">{c.folio}</p>}
      {c.lugarFecha && <p className="mt-4 font-semibold">{c.lugarFecha}</p>}
      {c.comparecencia.map((p, i) => <p key={i} className="mt-2 text-left sm:text-justify">{p}</p>)}
      {c.clausulas.map((cl) => (
        <section key={cl.numero} className="mt-4">
          <h3 className="text-[14px] font-bold text-[#15803f]">{cl.numero}. {cl.titulo}</h3>
          {cl.parrafos.map((p, i) => <p key={i} className={`mt-1.5 text-left sm:text-justify ${typeof p !== 'string' && p.sangria ? 'pl-4 font-medium' : ''}`}>{texto(p)}</p>)}
        </section>
      ))}
      {c.anexo && (
        <section className="mt-8 border-t border-slate-200 pt-5">
          <h3 className="text-[14px] font-bold text-[#15803f]">{c.anexo.titulo}</h3>
          <p className="mt-1 text-[12px] text-slate-500">{c.anexo.intro}</p>
          <dl className="mt-3 divide-y divide-slate-200 rounded-lg border border-slate-200 text-[13px]">
            {c.anexo.filas.map(([k, v]) => (
              <div key={k} className="grid gap-1 px-3 py-2 sm:grid-cols-[170px_1fr]"><dt className="font-semibold text-slate-600">{k}</dt><dd>{v}</dd></div>
            ))}
          </dl>
          {c.suscripcion && <p className="mt-6 text-center text-[13px] font-semibold">{c.suscripcion}</p>}
        </section>
      )}
      <div className="mt-8 grid gap-6 sm:grid-cols-2">
        {c.firmas.map((f, i) => (
          <div key={i} className="border-t border-slate-400 pt-2 text-center text-[13px]">
            <p className="font-semibold">{f[0]}</p>{f.slice(1).map((l) => <p key={l}>{l}</p>)}
          </div>
        ))}
      </div>
      {(c.notas || []).map((n) => <p key={n} className="mt-4 text-[11px] text-slate-500">{n}</p>)}
    </article>
  );
}
