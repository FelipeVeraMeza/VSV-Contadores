// OFICINA VIRTUAL · PASO 2: EL PAGO · 20-10-2026
// El pago va ANTES de los datos (Matías, 20-10-2026). Flow necesita un correo,
// así que el paso empieza pidiéndolo, como oficinavirtual.cl («Mail → Datos →
// Pago»). El monto lo calcula el servidor. Si el navegador ya tenía una
// solicitud sin pagar con ese correo, se reutiliza (RF-06).
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Lock, Loader2, AlertTriangle } from 'lucide-react';
import OvMarco, { useContenidoOv, pesos, BOTON, BOTON_SECUNDARIO, CAMPO, Pasos } from './OvMarco';
import { ovPublico } from '@/services/ovApi';
import { validarCorreo } from '@/lib/ovSolicitud';
import { capturarOrigen, origenGuardado, tokenGuardado, correoGuardado, guardarSolicitud } from './sesionOv';

export default function ContratarOficinaVirtual() {
  const { precio, modoPrueba } = useContenidoOv();
  const [correo, setCorreo] = useState(() => correoGuardado() || '');
  const [error, setError] = useState('');
  const [yaExiste, setYaExiste] = useState(false);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => { if (!origenGuardado()) capturarOrigen(); }, []);

  const pagar = async (otra = false) => {
    const email = validarCorreo(correo);
    if (!email) { setError('Escribe un correo válido: ahí te llega el comprobante y el contrato.'); return; }
    setError(''); setYaExiste(false); setEnviando(true);
    const previo = tokenGuardado();
    try {
      const r = await ovPublico.crear({ correo: email, utm: origenGuardado() || {}, tokenPrevio: correoGuardado() === email ? previo : null, otra });
      guardarSolicitud(r.token, email);
      window.location.assign(r.urlPago);
    } catch (e) {
      setEnviando(false);
      if (e.datos?.token) guardarSolicitud(e.datos.token, email);
      if (e.status === 409 && e.datos?.yaExiste) { setYaExiste(true); setError(e.message); return; }
      setError(e.message || 'No pudimos iniciar el pago. Intenta de nuevo.');
    }
  };

  return (
    <OvMarco mostrarContratar={false}>
      <div className="mx-auto max-w-lg px-4 py-8 sm:py-12">
        <Pasos actual="pago" />
        <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
          <h1 className="text-[22px] font-bold text-[#2f3a40]">Contrata tu oficina virtual</h1>
          <p className="mt-1 text-[14px] text-slate-600">Padre Mariano 103, oficina 201, Providencia · 12 meses</p>

          <dl className="mt-5 space-y-1.5 rounded-xl bg-slate-50 p-4 text-[14px]">
            <div className="flex justify-between"><dt className="text-slate-600">Oficina virtual anual</dt><dd className="tabular-nums">{pesos(precio.neto)}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-600">IVA (19%)</dt><dd className="tabular-nums">{pesos(precio.iva)}</dd></div>
            <div className="flex justify-between border-t border-slate-200 pt-1.5 text-[16px] font-semibold"><dt>Total</dt><dd className="tabular-nums">{pesos(precio.total)}</dd></div>
          </dl>

          <form className="mt-5" onSubmit={(e) => { e.preventDefault(); pagar(false); }} noValidate>
            <label htmlFor="ov-correo" className="block text-[14px] font-medium text-[#2f3a40]">Tu correo</label>
            <input id="ov-correo" type="email" inputMode="email" autoComplete="email" value={correo} onChange={(e) => setCorreo(e.target.value)}
              placeholder="nombre@empresa.cl" className={`${CAMPO} mt-1.5`} aria-invalid={Boolean(error)} aria-describedby="ov-correo-ayuda" />
            <p id="ov-correo-ayuda" className="mt-1 text-[12px] text-slate-500">Ahí te llegan el comprobante de Flow, el enlace para seguir y el contrato.</p>
            {error && (
              <p className="mt-3 flex gap-2 rounded-lg bg-amber-50 px-3 py-2 text-[13px] text-amber-900" role="alert">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" /> <span>{error}</span>
              </p>
            )}
            {yaExiste ? (
              <div className="mt-4 flex flex-col gap-2">
                <p className="text-[13px] text-slate-600">¿Es para otra empresa?</p>
                <button type="button" onClick={() => pagar(true)} disabled={enviando} className={BOTON_SECUNDARIO}>Contratar otra oficina virtual con este correo</button>
              </div>
            ) : (
              <button type="submit" disabled={enviando} className={`${BOTON} mt-5 w-full`}>
                {enviando ? <Loader2 size={18} className="animate-spin" /> : <Lock size={16} />}
                {modoPrueba ? 'Continuar sin pagar (modo prueba)' : `Pagar ${pesos(precio.total)} con Flow`}
              </button>
            )}
          </form>
          <p className="mt-4 text-[12px] leading-relaxed text-slate-500">
            Después del pago completas tus datos y revisas el contrato antes de firmarlo. Si pagas y decides no seguir, puedes pedir la devolución antes de firmar.
          </p>
        </div>
        <p className="mt-4 text-center text-[13px]"><Link to="/oficina-virtual" className="text-slate-500 hover:underline">Volver a la información</Link></p>
      </div>
    </OvMarco>
  );
}
