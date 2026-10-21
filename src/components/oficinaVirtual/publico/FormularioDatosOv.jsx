// OFICINA VIRTUAL · PASO 3: LOS DATOS DEL CONTRATO · 20-10-2026
// Primero: ¿empresa o persona natural? Si es persona, su inicio de actividades
// (define el documento tributario y no se deduce del código de actividad).
// Para una persona natural no hay representante aparte: el contrato es con ella
// (Matías, 20-10-2026, 18:41). El domicilio es donde VIVE el representante,
// nunca la oficina virtual. La región sale de la comuna.
// La validación es la misma del servidor (src/lib/ovSolicitud.js).
import React, { useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { validarDatos, ETIQUETA_CATEGORIA } from '@/lib/ovSolicitud';
import { COMUNAS, buscarComuna } from '@/lib/comunasChile';
import { BOTON, BOTON_SECUNDARIO, CAMPO } from './OvMarco';

const VACIO = {
  tipoCliente: '', categoriaSii: '', razonSocial: '', rutEmpresa: '', repNombre: '', repRut: '', repDireccion: '',
  repComuna: '', repCorreo: '', repTelefono: '', giro: '', codigoActividad: '', situacion: '', domicilioActual: '',
};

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
            <Campo id="ov-giro" etiqueta="Giro o actividad económica" error={errores.giro}>
              <input id="ov-giro" className={CAMPO} value={d.giro} onChange={set('giro')} />
            </Campo>
            <Campo id="ov-codigoActividad" etiqueta="Código de actividad del SII" error={errores.codigoActividad} ayuda="6 dígitos, como aparece en el SII.">
              <input id="ov-codigoActividad" className={CAMPO} value={d.codigoActividad} onChange={(e) => set('codigoActividad')(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" placeholder="620200" />
            </Campo>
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
