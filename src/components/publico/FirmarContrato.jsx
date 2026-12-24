// ============================================================================
// FIRMAR EL CONTRATO · /firmar/:token · 24-12-2026
// ----------------------------------------------------------------------------
// Pública: se llega desde el correo. Leer, pedir el código, firmar con el dedo o
// el mouse, y descargar la copia. También se puede pedir una corrección, no
// aceptarlo o subirlo firmado a mano. Servidor: src/services/documentos/firmaPublica.js
// ============================================================================
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, Download, HelpCircle, Loader2 } from 'lucide-react';
import { API_BASE_URL } from '../../../config.js';
import LienzoFirma from '../contratos/LienzoFirma';
import { leerArchivo } from '../../services/contratosService';

const BOTON = 'inline-flex h-11 items-center justify-center gap-2 rounded-lg px-5 text-sm font-medium disabled:opacity-50';
const VERDE = `${BOTON} bg-emerald-600 text-white hover:bg-emerald-700`;
const BLANCO = `${BOTON} border border-[#e5ddd0] bg-white text-slate-700 hover:bg-slate-50`;
const CAMPO = 'mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 outline-none focus:border-emerald-600 sm:text-sm';
const dia = (v) => (v ? new Date(v).toLocaleDateString('es-CL', { timeZone: 'America/Santiago', day: 'numeric', month: 'long', year: 'numeric' }) : '');
const Girando = () => <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />;

const Marco = ({ children, ancho = 'max-w-md' }) => (
  <main className="min-h-screen bg-[#f7f5f0] px-3 py-6 sm:p-8">
    <div className={`mx-auto w-full ${ancho} rounded-2xl border border-[#e8e2d6] bg-white p-5 shadow-sm sm:p-8`} aria-live="polite">
      {children}
      <p className="mt-8 text-center text-xs text-slate-500">Simple Pyme · VOLLAIRE &amp; OLIVOS SIMPLE PYME LTDA</p>
    </div>
  </main>
);
const Final = ({ bien, titulo, children }) => (
  <Marco>
    {bien ? <CheckCircle2 className="mx-auto mb-4 h-12 w-12 text-emerald-600" aria-hidden="true" /> : <HelpCircle className="mx-auto mb-4 h-12 w-12 text-slate-500" aria-hidden="true" />}
    <h1 className="text-center text-xl font-semibold text-slate-900">{titulo}</h1>
    <div className="mt-3 text-center text-sm leading-relaxed text-slate-600">{children}</div>
  </Marco>
);

export default function FirmarContrato() {
  const { token } = useParams();
  const base = `${API_BASE_URL}/firma/${encodeURIComponent(token || '')}`;
  const [d, setD] = useState(null); const [falla, setFalla] = useState(null);
  const [f, setF] = useState({ nombre: '', rut: '', codigo: '', acepta: false, firma: null });
  const [pedido, setPedido] = useState(null); const [espera, setEspera] = useState(0);
  const [ocupado, setOcupado] = useState(null); const [aviso, setAviso] = useState(null);
  const [otra, setOtra] = useState(null); const [texto, setTexto] = useState(''); const [archivo, setArchivo] = useState(null);
  const [copia, setCopia] = useState(true);

  const pedir = useCallback(async (ruta = '', cuerpo = null) => {
    const r = await fetch(`${base}${ruta}`, cuerpo ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) } : {}).catch(() => { throw new Error('No hay conexión. Revisa tu internet e intenta de nuevo.'); });
    const x = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(x.message || 'No se pudo completar. Intenta de nuevo en unos minutos.'), { estado: x.estado });
    return x;
  }, [base]);
  const cargar = useCallback(async () => {
    try { const x = await pedir(); setD(x.contrato); setF((a) => ({ ...a, nombre: a.nombre || x.contrato.firmante || '' })); } catch (e) { setFalla(e); }
  }, [pedir]);
  useEffect(() => { document.title = 'Firmar contrato · Simple Pyme'; cargar(); }, [cargar]);
  useEffect(() => { if (espera <= 0) return undefined; const t = setTimeout(() => setEspera((s) => s - 1), 1000); return () => clearTimeout(t); }, [espera]);

  const hacer = async (clave, fn) => { setOcupado(clave); setAviso(null); try { await fn(); } catch (e) { setAviso(e.message); } finally { setOcupado(null); } };
  const codigo = () => hacer('codigo', async () => { setPedido(await pedir('/codigo', {})); setEspera(60); });
  const firmar = () => hacer('firmar', async () => { const r = await pedir('/firmar', f); setCopia(r.copia); await cargar(); window.scrollTo(0, 0); });
  const responder = () => hacer('otra', async () => {
    if (otra === 'subir') await pedir('/subir', { archivo: await leerArchivo(archivo) }); else await pedir('/responder', { tipo: otra, texto });
    await cargar(); window.scrollTo(0, 0);
  });

  if (falla) return <Final titulo={falla.estado === 'invalido' ? 'Este enlace no sirve' : 'No pudimos abrir el contrato'}><p>{falla.message}</p></Final>;
  if (!d) return <Marco><p className="flex items-center justify-center gap-2 py-6 text-sm text-slate-500"><Girando /> Cargando el contrato…</p></Marco>;
  if (d.estado === 'firmado') {
    return (
      <Final bien titulo="Contrato firmado">
        <p>{d.empresa}, {dia(d.firmado)}.</p>
        <p className="mt-1">{copia ? `La copia va en camino a ${d.correo}.` : 'No pudimos mandarte la copia por correo: descárgala acá.'}</p>
        <a className={`${VERDE} mt-5`} href={`${base}/pdf?bajar=1`}><Download className="h-4 w-4" aria-hidden="true" /> Descargar mi contrato</a>
      </Final>
    );
  }
  if (d.estado === 'por_validar') return <Final bien titulo="Recibimos tu contrato">{<p>Lo vamos a revisar y te mandamos la copia definitiva a {d.correo}.</p>}</Final>;
  if (d.estado === 'observado') return <Final bien titulo="Recibimos tu comentario"><p>Vamos a corregir el contrato y te mandamos uno nuevo a {d.correo}.</p></Final>;
  if (d.estado === 'rechazado') return <Final titulo="Contrato no aceptado"><p>Quedó anotado y te vamos a contactar. Si fue un error, responde el correo que te mandamos.</p></Final>;
  if (d.estado === 'vencido') return <Final titulo="El enlace venció"><p>Responde el correo que te mandamos y te enviamos otro.</p></Final>;
  if (d.estado !== 'firmable') return <Final titulo="Este contrato ya no está disponible"><p>Revisa si te llegó uno más nuevo, o responde el correo y te ayudamos.</p></Final>;

  const listo = f.acepta && f.firma && f.nombre.trim().length > 4 && f.rut.trim().length > 7 && f.codigo.length === 6;
  const falta = !f.nombre.trim() || f.rut.trim().length <= 7 ? 'tu nombre y RUT' : !f.firma ? 'tu firma' : f.codigo.length !== 6 ? 'el código' : !f.acepta ? 'aceptar el contrato' : null;
  return (
    <Marco ancho="max-w-3xl">
      {d.prueba && <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-center text-sm text-red-700">Contrato de prueba, sin validez.</p>}
      <h1 className="text-xl font-semibold text-slate-900">Revisa y firma tu contrato</h1>
      <p className="mt-1 text-sm text-slate-600">{d.empresa}{d.plan ? `, plan ${d.plan}` : ''}{d.valor ? `, ${d.valor} más IVA` : ''}</p>
      {d.observacion && <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">Revisamos lo que subiste y falta corregir: {d.observacion}</p>}

      <article className="mt-5 max-h-[55vh] overflow-y-auto rounded-xl border border-[#e8e2d6] bg-[#fdfcfa] p-4 text-[15px] leading-relaxed text-slate-800 sm:p-6 sm:text-sm" tabIndex={0} aria-label="Texto del contrato">
        <h2 className="mb-4 text-center font-semibold text-slate-900">{d.titulo}</h2>
        {d.bloques.map((b, i) => (b.tipo === 'titulo' ? <h3 key={i} className="mb-2 mt-5 font-semibold text-slate-900">{b.texto}</h3>
          : b.tipo === 'punto' ? <p key={i} className="mb-1.5 flex gap-2 pl-2"><span aria-hidden="true">•</span><span>{b.texto}</span></p> : <p key={i} className="mb-3">{b.texto}</p>))}
      </article>
      <a href={`${base}/pdf`} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1.5 text-sm text-emerald-700 underline underline-offset-2"><Download className="h-4 w-4" aria-hidden="true" /> Ver o descargar el PDF</a>

      <section className="mt-7">
        <h2 className="text-base font-semibold text-slate-900">Tu firma</h2>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <label className="text-sm text-slate-700">Nombre completo<input autoComplete="name" maxLength={150} value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} className={CAMPO} /></label>
          <label className="text-sm text-slate-700">Tu RUT<input maxLength={12} placeholder="12.345.678-5" value={f.rut} onChange={(e) => setF({ ...f, rut: e.target.value })} className={CAMPO} /></label>
        </div>
        <div className="mt-4"><LienzoFirma onCambio={(firma) => setF((a) => ({ ...a, firma }))} /></div>

        <div className="mt-5 rounded-xl border border-[#e8e2d6] p-4">
          {!pedido ? <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-slate-700">Te mandamos un código a <strong className="font-medium">{d.correo}</strong> para comprobar que eres tú.</p>
            <button type="button" className={`${BLANCO} shrink-0`} disabled={Boolean(ocupado)} onClick={codigo}>{ocupado === 'codigo' && <Girando />}Enviar el código</button>
          </div> : <>
            <label className="text-sm text-slate-700">Código de 6 números que llegó a {pedido.correo}
              <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={f.codigo} onChange={(e) => setF({ ...f, codigo: e.target.value.replace(/\D/g, '') })} className={`${CAMPO} max-w-[180px] !text-lg tracking-[0.3em] block`} /></label>
            <p className="mt-2 text-xs text-slate-500">Dura {pedido.minutos} minutos. Si no llega, mira el correo no deseado. {espera > 0 ? `Puedes pedir otro en ${espera} s.` : <button type="button" className="text-emerald-700 underline underline-offset-2" disabled={Boolean(ocupado)} onClick={codigo}>Pedir otro código</button>}</p>
          </>}
        </div>

        <label className="mt-5 flex cursor-pointer items-start gap-3 text-sm leading-relaxed text-slate-700"><input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-emerald-600" checked={f.acepta} onChange={(e) => setF({ ...f, acepta: e.target.checked })} />{d.acepto}</label>
        {aviso && !otra && <p role="alert" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{aviso}</p>}
        <button type="button" className={`${VERDE} mt-5 w-full sm:w-auto`} disabled={!listo || Boolean(ocupado)} onClick={firmar}>{ocupado === 'firmar' && <Girando />}Firmar el contrato</button>
        {falta && <p className="mt-2 text-xs text-slate-500">Falta {falta}.</p>}
      </section>

      <section className="mt-8 border-t border-[#f1ece2] pt-5 text-sm">
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {[['observado', 'Hay un dato que corregir'], ['subir', 'Prefiero subirlo ya firmado'], ['rechazado', 'No quiero firmarlo']].map(([k, t]) => <button key={k} type="button" aria-expanded={otra === k} onClick={() => { setOtra(otra === k ? null : k); setTexto(''); setAviso(null); }} className={`underline underline-offset-2 ${otra === k ? 'text-slate-900' : 'text-slate-500 hover:text-slate-800'}`}>{t}</button>)}
        </div>
        {otra && <div className="mt-4 rounded-xl border border-[#e8e2d6] p-4">
          {otra === 'subir' ? <>
            <p className="text-slate-700">Descarga el PDF, fírmalo a mano o con firma electrónica avanzada, y súbelo acá en PDF (hasta 6 MB).</p>
            <input type="file" accept="application/pdf" aria-label="Contrato firmado en PDF" className="mt-3 w-full" onChange={(e) => setArchivo(e.target.files?.[0] || null)} />
          </> : <label className="text-slate-700">{otra === 'observado' ? 'Cuéntanos qué dato está mal y te mandamos el contrato corregido.' : 'Cuéntanos por qué.'}<textarea rows={3} maxLength={1000} value={texto} onChange={(e) => setTexto(e.target.value)} className={`${CAMPO} h-auto py-2`} /></label>}
          {aviso && <p role="alert" className="mt-3 text-amber-900">{aviso}</p>}
          <button type="button" className={`${BLANCO} mt-3`} disabled={Boolean(ocupado) || (otra === 'subir' ? !archivo : texto.trim().length < 5)} onClick={responder}>{ocupado === 'otra' && <Girando />}{otra === 'subir' ? 'Subir el contrato' : 'Enviar'}</button>
        </div>}
      </section>
    </Marco>
  );
}
