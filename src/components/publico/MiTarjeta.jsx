// «MI TARJETA» · 23-12-2026
// Pública (/mi-tarjeta/:token): se llega desde los correos con un enlace firmado.
// El cliente ve los últimos 4 números, qué se le va a cobrar, y puede cambiar la
// tarjeta (en la página de Flow) o darla de baja sin escribirnos.
// Servidor: src/services/flow/miTarjeta.js
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CreditCard, HelpCircle, Loader2 } from 'lucide-react';
import { API_BASE_URL } from '../../../config.js';
import { TEXTO_AUTORIZACION, diaEnPalabras } from '../../lib/cargoTarjeta.js';

const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const dma = (f) => String(f || '').split('-').reverse().join('-');
const BOTON = 'inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium disabled:opacity-50';

const Marco = ({ children }) => (
  <main className="min-h-screen bg-[#f7f5f0] flex items-center justify-center p-4">
    <div className="w-full max-w-md rounded-2xl border border-[#e8e2d6] bg-white p-6 shadow-sm sm:p-8" aria-live="polite">
      {children}
      <p className="mt-6 text-center text-xs text-slate-500">Simple Pyme · VOLLAIRE &amp; OLIVOS SIMPLE PYME LTDA</p>
    </div>
  </main>
);

export default function MiTarjeta() {
  const { token } = useParams();
  const [datos, setDatos] = useState(null);
  const [estado, setEstado] = useState('cargando'); // cargando · listo · invalido · error
  const [ocupado, setOcupado] = useState(null);
  const [confirmar, setConfirmar] = useState(false);
  const [aviso, setAviso] = useState(null);

  const pedir = useCallback(async (accion = '') => {
    const r = await fetch(`${API_BASE_URL}/flow/mi-tarjeta/${encodeURIComponent(token || '')}${accion}`, { method: 'POST' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.message || 'No se pudo completar. Intenta de nuevo en unos minutos.'), { estado: d.estado });
    return d;
  }, [token]);

  const cargar = useCallback(async () => {
    try { setDatos(await pedir()); setEstado('listo'); } catch (e) { setEstado(e.estado === 'invalido' ? 'invalido' : 'error'); }
  }, [pedir]);
  useEffect(() => { cargar(); }, [cargar]);

  const hacer = async (clave, fn) => {
    setOcupado(clave); setAviso(null);
    try { await fn(); } catch (e) { setAviso({ mal: true, texto: e.message }); } finally { setOcupado(null); }
  };
  const cambiar = () => hacer('cambiar', async () => {
    const d = await pedir('/cambiar');
    if (!/^https?:\/\//.test(d.ir || '')) throw new Error('No pudimos abrir la página de Flow. Intenta de nuevo en unos minutos.');
    window.location.assign(d.ir);
  });
  const baja = () => hacer('baja', async () => {
    await pedir('/baja');
    setConfirmar(false);
    setAviso({ texto: 'Listo: dimos de baja la tarjeta. No se le hará ningún cargo.' });
    await cargar();
  });

  if (estado === 'cargando') return <Marco><p className="flex items-center justify-center gap-2 py-6 text-sm text-slate-500"><Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> Cargando…</p></Marco>;
  if (estado !== 'listo') {
    return (
      <Marco>
        <HelpCircle className="mx-auto mb-4 h-12 w-12 text-slate-500" aria-hidden="true" />
        <h1 className="text-center text-xl font-semibold text-slate-900">{estado === 'invalido' ? 'Este enlace no sirve' : 'No pudimos abrir la página'}</h1>
        <p className="mt-3 text-center text-sm leading-relaxed text-slate-600">{estado === 'invalido' ? 'Ábrelo desde el último correo que te mandamos, o respóndelo y te ayudamos.' : 'Intenta de nuevo en unos minutos.'}</p>
      </Marco>
    );
  }

  const { tarjeta, proximo, cargos = [], puedeRegistrar, empresa } = datos;
  return (
    <Marco>
      <h1 className="text-xl font-semibold text-slate-900">Mi tarjeta</h1>
      <p className="mt-0.5 text-sm text-slate-500">{empresa}</p>
      {aviso && <p role="status" className={`mt-4 rounded-lg border px-3 py-2 text-sm ${aviso.mal ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>{aviso.texto}</p>}

      <div className="mt-5 flex items-center gap-3 rounded-xl border border-[#e8e2d6] px-4 py-3">
        <CreditCard className={`h-6 w-6 shrink-0 ${tarjeta ? 'text-emerald-600' : 'text-slate-400'}`} aria-hidden="true" />
        {tarjeta
          ? <div className="min-w-0"><p className="font-medium text-slate-900">{tarjeta.tipo || 'Tarjeta'} terminada en {tarjeta.ultimos || '—'}</p><p className="text-xs text-slate-500">Registrada el {dma(tarjeta.desde)}</p></div>
          : <p className="text-sm text-slate-600">No hay una tarjeta registrada. Las facturas se pagan por transferencia o con el enlace de cada correo.</p>}
      </div>

      {proximo && <p className="mt-3 text-sm leading-relaxed text-slate-600">Próximo cargo: <strong className="text-slate-900">{clp(proximo.monto)}</strong> por la factura N° {proximo.folio}, el {diaEnPalabras(proximo.dia)}, si no la pagas antes.</p>}

      <div className="mt-5 space-y-2">
        {puedeRegistrar && <>
          <button type="button" className={`${BOTON} bg-emerald-600 text-white hover:bg-emerald-700`} disabled={!!ocupado} onClick={cambiar}>
            {ocupado === 'cambiar' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}{tarjeta ? 'Cambiar la tarjeta' : 'Registrar una tarjeta'}
          </button>
          <p className="text-xs leading-relaxed text-slate-500">{TEXTO_AUTORIZACION}{tarjeta ? ' La tarjeta actual sigue hasta que registres la nueva.' : ''}</p>
        </>}
        {tarjeta && !confirmar && <button type="button" className={`${BOTON} border border-[#e5ddd0] bg-white text-slate-700 hover:bg-slate-50`} disabled={!!ocupado} onClick={() => setConfirmar(true)}>Dar de baja la tarjeta</button>}
        {tarjeta && confirmar && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4">
            <p className="text-sm text-slate-800">No se hará ningún cargo más. Tus próximas facturas las pagas tú, como antes.</p>
            <div className="mt-3 flex gap-2">
              <button type="button" className={`${BOTON} border border-[#e5ddd0] bg-white text-slate-700`} disabled={!!ocupado} onClick={() => setConfirmar(false)}>Volver</button>
              <button type="button" className={`${BOTON} bg-rose-600 text-white hover:bg-rose-700`} disabled={!!ocupado} onClick={baja}>{ocupado === 'baja' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}Dar de baja</button>
            </div>
          </div>
        )}
      </div>

      {cargos.length > 0 && <section className="mt-6">
        <h2 className="text-sm font-semibold text-slate-900">Últimos cargos</h2>
        <ul className="mt-1 divide-y divide-[#f1ece2] text-sm">
          {cargos.map((c) => <li key={`${c.folio}-${c.dia}`} className="flex justify-between gap-3 py-2"><span className="text-slate-600">{dma(c.dia)} · Factura N° {c.folio}</span><span className="tabular-nums text-slate-900">{clp(c.monto)}</span></li>)}
        </ul>
      </section>}
    </Marco>
  );
}
