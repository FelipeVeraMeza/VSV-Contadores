// OFICINA VIRTUAL · PASO 3: LOS DATOS DEL CONTRATO · 20-10-2026
// Primero: ¿empresa o persona natural? Si es persona, su inicio de actividades
// (define el documento tributario y no se deduce del código de actividad).
// Para una persona natural no hay representante aparte: el contrato es con ella
// (Matías, 20-10-2026, 18:41). El domicilio es donde VIVE el representante,
// nunca la oficina virtual. La región sale de la comuna.
// La validación es la misma del servidor (src/lib/ovSolicitud.js).
import React, { useMemo, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import { validarDatos, ETIQUETA_CATEGORIA, MAX_ACTIVIDADES } from '@/lib/ovSolicitud';
import { buscarActividades, actividadPorCodigo } from '@/lib/actividadesSii';
import { COMUNAS, buscarComuna } from '@/lib/comunasChile';
import { BOTON, BOTON_SECUNDARIO, CAMPO } from './OvMarco';

const VACIO = {
  tipoCliente: '', categoriaSii: '', razonSocial: '', rutEmpresa: '', repNombre: '', repRut: '', repDireccion: '',
  repComuna: '', repCorreo: '', repTelefono: '', actividades: [], situacion: '', domicilioActual: '', operacion: '',
};

// GIROS DE LA LISTA DEL SII (Matías, 22-10-2026): se buscan por palabras o por
// código, el código va solo y se pueden agregar varios. El primero es el
// principal. Lo que se guarda es la lista de códigos: la glosa la pone el SII.
export function SelectorGiros({ valor = [], onChange, error }) {
  const [q, setQ] = useState('');
  const [abierto, setAbierto] = useState(false);
  const elegidos = valor.map((a) => (typeof a === 'string' ? actividadPorCodigo(a) : actividadPorCodigo(a?.codigo) || a)).filter(Boolean);
  const resultados = useMemo(() => buscarActividades(q, 12).filter((a) => !elegidos.some((e) => e.codigo === a.codigo)), [q, valor]);
  const agregar = (a) => { if (elegidos.length >= MAX_ACTIVIDADES) return; onChange([...elegidos, { codigo: a.codigo, glosa: a.glosa }]); setQ(''); setAbierto(false); };
  const quitar = (codigo) => onChange(elegidos.filter((e) => e.codigo !== codigo));
  const principal = (codigo) => { const e = elegidos.find((x) => x.codigo === codigo); onChange([e, ...elegidos.filter((x) => x.codigo !== codigo)]); };
  return (
    <div>
      <label htmlFor="ov-actividades" className="block text-[14px] font-medium text-[#2f3a40]">Giro o actividad económica</label>
      <p className="mt-0.5 text-[12px] text-slate-500">Búscalo en la lista del SII por palabras o por código. El código se completa solo. Puedes agregar más de uno.</p>
      {elegidos.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {elegidos.map((a, i) => (
            <li key={a.codigo} className="flex items-start gap-2 rounded-lg border border-[#1fa34a]/30 bg-[#1fa34a]/5 px-3 py-2">
              <span className="mt-0.5 shrink-0 rounded bg-white px-1.5 py-px font-mono text-[12px] text-[#188a3e] ring-1 ring-[#1fa34a]/30">{a.codigo}</span>
              <span className="min-w-0 flex-1 text-[13px] leading-snug text-[#2f3a40]">
                {a.glosa}
                {i === 0 ? <span className="ml-1.5 text-[11px] font-medium text-[#188a3e]">· Principal</span>
                  : <button type="button" onClick={() => principal(a.codigo)} className="ml-1.5 text-[11px] text-slate-500 underline-offset-2 hover:underline">hacer principal</button>}
              </span>
              <button type="button" onClick={() => quitar(a.codigo)} aria-label={`Quitar ${a.glosa}`} className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-white hover:text-rose-600"><X size={15} /></button>
            </li>
          ))}
        </ul>
      )}
      {elegidos.length < MAX_ACTIVIDADES && (
        <div className="relative mt-2">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input id="ov-actividades" className={`${CAMPO} pl-9`} value={q} autoComplete="off"
            onChange={(e) => { setQ(e.target.value); setAbierto(true); }} onFocus={() => setAbierto(true)}
            onBlur={() => setTimeout(() => setAbierto(false), 150)}
            placeholder={elegidos.length ? 'Agregar otro giro' : 'Ej.: consultoría, venta por internet, 620200'} aria-describedby="ov-actividades-error" />
          {abierto && q.trim().length >= 2 && (
            <ul className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg" role="listbox">
              {resultados.length ? resultados.map((a) => (
                <li key={a.codigo}>
                  <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => agregar(a)} className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-[#1fa34a]/5" role="option" aria-selected="false">
                    <span className="mt-0.5 shrink-0 font-mono text-[12px] text-[#188a3e]">{a.codigo}</span>
                    <span className="min-w-0">
                      <span className="block text-[13px] leading-snug text-[#2f3a40]">{a.glosa}</span>
                      <span className="block truncate text-[11px] text-slate-400">{a.rubro}</span>
                    </span>
                  </button>
                </li>
              )) : <li className="px-3 py-2 text-[13px] text-slate-500">No encontramos ese giro. Prueba con otra palabra o con el código del SII.</li>}
            </ul>
          )}
        </div>
      )}
      {error && <p className="mt-1 text-[12px] text-rose-700" id="ov-actividades-error">{error}</p>}
    </div>
  );
}

function Campo({ id, etiqueta, ayuda, error, children }) {
  return (
    <div>
      <label htmlFor={id} className="block text-[14px] font-medium text-[#2f3a40]">{etiqueta}</label>
      <div className="mt-1.5">{children}</div>
      {error ? <p className="mt-1 text-[12px] text-rose-700" id={`${id}-error`}>{error}</p>
        : ayuda ? <p className="mt-1 text-[12px] text-slate-500">{ayuda}</p> : null}
    </div>
  );
}

function Opciones({ nombre, valor, onChange, opciones, error }) {
  return (
    <div role="radiogroup" aria-label={nombre} className="grid gap-2 sm:grid-cols-2">
      {opciones.map(([v, t, d]) => (
        <label key={v} className={`flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-[14px] transition-colors ${
          valor === v ? 'border-[#1fa34a] bg-[#1fa34a]/5' : error ? 'border-rose-300' : 'border-slate-300 hover:border-slate-400'}`}>
          <input type="radio" name={nombre} value={v} checked={valor === v} onChange={() => onChange(v)} className="mt-0.5 accent-[#1fa34a]" />
          <span><span className="block font-medium text-[#2f3a40]">{t}</span>{d && <span className="block text-[12px] text-slate-500">{d}</span>}</span>
        </label>
      ))}
    </div>
  );
}

export default function FormularioDatosOv({ inicial, correoPago, onEnviar, onCancelar, enviando, erroresServidor }) {
  const [d, setD] = useState(() => ({ ...VACIO, repCorreo: correoPago || '', ...(inicial || {}) }));
  const [tocado, setTocado] = useState(false);
  const set = (k) => (e) => setD((x) => ({ ...x, [k]: e?.target ? e.target.value : e }));
  const v = useMemo(() => validarDatos(d), [d]);
  const errores = tocado ? { ...v.errores, ...(erroresServidor || {}) } : (erroresServidor || {});
  const persona = d.tipoCliente === 'persona';
  const comuna = buscarComuna(d.repComuna);

  const enviar = (e) => {
    e.preventDefault();
    setTocado(true);
    if (!v.ok) {
      const primero = Object.keys(v.errores)[0];
      document.getElementById(`ov-${primero}`)?.focus();
      return;
    }
    onEnviar(d);
  };

  return (
    <form onSubmit={enviar} noValidate className="space-y-6">
      <fieldset className="space-y-3">
        <legend className="text-[16px] font-semibold text-[#2f3a40]">¿Quién contrata?</legend>
        <Opciones nombre="tipoCliente" valor={d.tipoCliente} onChange={set('tipoCliente')} error={errores.tipoCliente}
          opciones={[['empresa', 'Una empresa', 'SpA, Ltda., EIRL u otra'], ['persona', 'Una persona natural', 'El contrato queda a tu nombre']]} />
        {errores.tipoCliente && <p className="text-[12px] text-rose-700">{errores.tipoCliente}</p>}
        {persona && (
          <div className="space-y-2">
            <p className="text-[14px] font-medium text-[#2f3a40]">¿Tienes inicio de actividades?</p>
            <div className="grid gap-2">
              {Object.entries(ETIQUETA_CATEGORIA).map(([k, t]) => (
                <label key={k} className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2.5 text-[14px] ${d.categoriaSii === k ? 'border-[#1fa34a] bg-[#1fa34a]/5' : 'border-slate-300'}`}>
                  <input type="radio" name="categoriaSii" checked={d.categoriaSii === k} onChange={() => set('categoriaSii')(k)} className="accent-[#1fa34a]" id={k === 'primera' ? 'ov-categoriaSii' : undefined} /> {t}
                </label>
              ))}
            </div>
            {errores.categoriaSii && <p className="text-[12px] text-rose-700">{errores.categoriaSii}</p>}
          </div>
        )}
      </fieldset>

      {d.tipoCliente && (
        <>
          <fieldset className="grid gap-4 sm:grid-cols-2">
            <legend className="mb-3 text-[16px] font-semibold text-[#2f3a40] sm:col-span-2">{persona ? 'Tus datos' : 'La empresa y su representante legal'}</legend>
            {!persona && (
              <>
                <Campo id="ov-razonSocial" etiqueta="Razón social" error={errores.razonSocial}>
                  <input id="ov-razonSocial" className={CAMPO} value={d.razonSocial} onChange={set('razonSocial')} autoComplete="organization" />
                </Campo>
                <Campo id="ov-rutEmpresa" etiqueta="RUT de la empresa" error={errores.rutEmpresa}>
                  <input id="ov-rutEmpresa" className={CAMPO} value={d.rutEmpresa} onChange={set('rutEmpresa')} placeholder="76.123.456-7" inputMode="text" />
                </Campo>
              </>
            )}
            <Campo id="ov-repNombre" etiqueta={persona ? 'Tu nombre completo' : 'Nombre completo del representante legal'} error={errores.repNombre}>
              <input id="ov-repNombre" className={CAMPO} value={d.repNombre} onChange={set('repNombre')} autoComplete="name" />
            </Campo>
            <Campo id="ov-repRut" etiqueta={persona ? 'Tu RUT' : 'RUT del representante'} error={errores.repRut}>
              <input id="ov-repRut" className={CAMPO} value={d.repRut} onChange={set('repRut')} placeholder="12.345.678-9" />
            </Campo>
            <div className="sm:col-span-2">
              <Campo id="ov-repDireccion" etiqueta={persona ? 'Dirección donde vives' : 'Dirección donde vive el representante'} error={errores.repDireccion}
                ayuda="Calle, número y departamento. No es la dirección de la oficina virtual: es el domicilio que va en el contrato.">
                <input id="ov-repDireccion" className={CAMPO} value={d.repDireccion} onChange={set('repDireccion')} autoComplete="street-address" />
              </Campo>
            </div>
            <Campo id="ov-repComuna" etiqueta="Comuna" error={errores.repComuna} ayuda={comuna ? `Región: ${comuna.region}` : 'Escribe y elige de la lista'}>
              <input id="ov-repComuna" className={CAMPO} value={d.repComuna} onChange={set('repComuna')} list="ov-comunas" autoComplete="address-level2" />
              <datalist id="ov-comunas">{COMUNAS.map((x) => <option key={x.comuna} value={x.comuna} />)}</datalist>
            </Campo>
            <Campo id="ov-repTelefono" etiqueta="Teléfono" error={errores.repTelefono}>
              <input id="ov-repTelefono" className={CAMPO} value={d.repTelefono} onChange={set('repTelefono')} placeholder="+56 9 1234 5678" inputMode="tel" autoComplete="tel" />
            </Campo>
            <div className="sm:col-span-2">
              <Campo id="ov-repCorreo" etiqueta="Correo para el contrato" error={errores.repCorreo} ayuda="Ahí te llegan el contrato y la firma de MiGrup.">
                <input id="ov-repCorreo" type="email" className={CAMPO} value={d.repCorreo} onChange={set('repCorreo')} inputMode="email" autoComplete="email" />
              </Campo>
            </div>
          </fieldset>

          <fieldset className="grid gap-4 sm:grid-cols-2">
            <legend className="mb-3 text-[16px] font-semibold text-[#2f3a40] sm:col-span-2">La actividad</legend>
            <div className="sm:col-span-2">
              <SelectorGiros valor={d.actividades} onChange={(lista) => setD((x) => ({ ...x, actividades: lista }))} error={errores.actividades} />
            </div>
            {/* Contrato nuevo (16-11-2026): el ANEXO A pide qué hace y dónde opera de verdad. */}
            <div className="sm:col-span-2">
              <Campo id="ov-operacion" etiqueta="¿A qué se dedica y dónde trabaja realmente?" error={errores.operacion}
                ayuda="Va en el contrato. La oficina virtual es solo el domicilio: cuéntanos dónde se hace el trabajo de verdad (tu casa, donde el cliente, en línea).">
                <textarea id="ov-operacion" rows={3} maxLength={600} className={`${CAMPO} resize-y`} value={d.operacion || ''} onChange={set('operacion')}
                  placeholder="Ej.: Asesorías contables a pymes; trabajo desde mi casa en Ñuñoa y en las oficinas de los clientes." />
              </Campo>
            </div>
            <div className="space-y-2 sm:col-span-2">
              <p className="text-[14px] font-medium text-[#2f3a40]">¿Es una empresa nueva o un traslado?</p>
              <Opciones nombre="situacion" valor={d.situacion} onChange={set('situacion')} error={errores.situacion}
                opciones={[['nueva', 'Empresa nueva', 'Su domicilio será Padre Mariano 103, of. 201'], ['traslado', 'Traslado', 'Ya tiene domicilio y lo cambia a esta oficina']]} />
              {errores.situacion && <p className="text-[12px] text-rose-700" id="ov-situacion">{errores.situacion}</p>}
            </div>
            {d.situacion === 'traslado' && (
              <div className="sm:col-span-2">
                <Campo id="ov-domicilioActual" etiqueta="Domicilio actual de la empresa" error={errores.domicilioActual}>
                  <input id="ov-domicilioActual" className={CAMPO} value={d.domicilioActual} onChange={set('domicilioActual')} />
                </Campo>
              </div>
            )}
          </fieldset>
        </>
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {onCancelar && <button type="button" onClick={onCancelar} className={BOTON_SECUNDARIO}>Volver al contrato</button>}
        <button type="submit" disabled={enviando || !d.tipoCliente} className={BOTON}>
          {enviando && <Loader2 size={18} className="animate-spin" />} Ver el contrato
        </button>
      </div>
    </form>
  );
}
