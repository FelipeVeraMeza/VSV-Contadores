import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Loader2, MessageCircle, ExternalLink, Link2, AlertTriangle } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { telefonoWhatsapp, diasDeAtraso } from '@/lib/cobranza';
import { armarMensaje, PLANTILLAS, plantillaQueToca, fueraDeHorario } from '@/lib/cobranzaPlan';
import { hoyChile } from '@/lib/hoyChile';
import { enlaceWhatsapp, numeroLegible } from '@/lib/whatsapp';
import { getSesionesApi } from '@/services/whatsappService';
import { crearEnlaceDeuda, enviarWhatsappCobranza, getContactosCobranza, getPlanCobranza } from '@/services/cobranzaPlanService';

// ============================================================================
// WHATSAPP DE COBRANZA · 21-12-2026
// ----------------------------------------------------------------------------
// Felipe: «necesito un botón que le mande un mensaje por wsp». SALE desde el
// WhatsApp que cada uno vinculó en Comunicaciones. UN mensaje por cliente, con
// todas sus facturas vencidas y el total. Las reglas (horario, tope, «no me
// escriban», pausa entre envíos) las aplica el servidor; acá se explican.
//
// Nunca sale solo: siempre lo aprieta una persona, de a un cliente. Mandar en
// lote desde un número personal es la forma más rápida de que lo bloqueen.
// ============================================================================
const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;

/** `facturas`: las que puede cobrar [{ id, folio, falta, fechaVencimiento, estado }]. */
const WhatsappCobranza = ({ empresaId, razonSocial, contacto, telefono, facturas, plantilla, yaContactado = 0, sessionId, onEnviado, onCerrar }) => {
  const hoy = hoyChile();
  const [marcadas, setMarcadas] = useState(() => new Set(facturas.map((f) => f.id)));
  const elegidas = useMemo(() => facturas.filter((f) => marcadas.has(f.id)), [facturas, marcadas]);
  const atraso = Math.max(0, ...elegidas.map((f) => diasDeAtraso({ estado: 'PENDIENTE_PAGO', ...f }, hoy)));
  const [caso, setCaso] = useState(plantilla || plantillaQueToca(atraso, yaContactado));
  const [textos, setTextos] = useState({});                 // las que editó la oficina
  const [enlace, setEnlace] = useState(null);
  const [nombre, setNombre] = useState(contacto || '');
  const [numero, setNumero] = useState(() => { const n = telefonoWhatsapp(telefono); return n ? numeroLegible(n) : ''; });
  const [texto, setTexto] = useState('');
  const editado = useRef(false);
  const [contactos, setContactos] = useState([]);
  const [sesiones, setSesiones] = useState(null);           // null = todavía no se sabe
  const [sesion, setSesion] = useState('');
  const [conPdf, setConPdf] = useState(false);
  const [guardarNumero, setGuardarNumero] = useState(!telefonoWhatsapp(telefono));
  const [enviando, setEnviando] = useState(false);
  const [creandoEnlace, setCreandoEnlace] = useState(false);
  const [aviso, setAviso] = useState(null);                 // { mensaje, puedeForzar }
  const [espera, setEspera] = useState(0);

  useEffect(() => {
    let vivo = true;
    getSesionesApi(sessionId).then(async (r) => (r.ok ? r.json() : [])).then((d) => {
      const lista = (Array.isArray(d) ? d : []).filter((s) => s.estado === 'conectado');
      if (vivo) { setSesiones(lista); setSesion(lista[0]?.id || ''); }
    }).catch(() => { if (vivo) setSesiones([]); });
    getPlanCobranza(sessionId).then((d) => { if (vivo) setTextos(d.plan?.plantillas || {}); }).catch(() => { /* quedan los de siempre */ });
    getContactosCobranza(sessionId, empresaId).then((d) => { if (vivo) setContactos(d.contactos || []); }).catch(() => { /* queda el de la ficha */ });
    return () => { vivo = false; };
  }, [sessionId, empresaId]);

  // El mensaje se rearma al cambiar el caso, las facturas o el enlace, salvo que
  // alguien ya lo haya escrito a mano: eso no se pisa.
  useEffect(() => {
    if (!editado.current) setTexto(armarMensaje(textos[caso] || PLANTILLAS[caso].texto, { nombre, empresa: razonSocial, facturas: elegidas, enlace }));
  }, [caso, textos, elegidas, enlace, nombre, razonSocial]);

  useEffect(() => {
    const tecla = (e) => { if (e.key === 'Escape' && !enviando) onCerrar(); };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [onCerrar, enviando]);
  useEffect(() => {
    if (espera <= 0) return undefined;
    const t = setTimeout(() => setEspera((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [espera]);

  const destino = telefonoWhatsapp(numero);
  const cerrado = fueraDeHorario(new Date());
  const listo = Boolean(destino) && texto.trim().length > 0 && elegidas.length > 0;
  const folios = elegidas.map((f) => f.folio).join(', ');

  const agregarEnlace = async () => {
    setCreandoEnlace(true);
    try {
      const d = await crearEnlaceDeuda(sessionId, empresaId, elegidas.map((f) => f.id));
      setEnlace(d.enlace);
      if (editado.current) setTexto((t) => `${t.trimEnd()}\n\nPuede pagar aquí: ${d.enlace}`);
    } catch (e) { toast({ variant: 'destructive', title: 'Enlace de pago', description: e.message }); }
    setCreandoEnlace(false);
  };

  const enviar = async (forzar = false) => {
    if (!listo || !sesion || enviando) return;
    setEnviando(true); setAviso(null);
    try {
      const d = await enviarWhatsappCobranza(sessionId, { sesionId: sesion, telefono: destino, texto: texto.trim(), cobroIds: elegidas.map((f) => f.id), conPdf, forzar, guardarNumero });
      toast({ title: 'WhatsApp enviado', description: `${razonSocial} · ${numeroLegible(destino)}${d.pdfEnCamino ? ' · la factura en PDF sale en un minuto' : ''}` });
      onEnviado?.();
      onCerrar();
    } catch (e) {
      setAviso({ mensaje: e.message, puedeForzar: e.puedeForzar === true });
      if (e.espera) setEspera(e.espera);
      setEnviando(false);
    }
  };

  const abrirWeb = () => {
    if (!listo) return;
    window.open(enlaceWhatsapp(destino, texto.trim()), '_blank', 'noopener');
    onEnviado?.(`WhatsApp de cobranza · factura ${folios} · se abrió el chat`);
    onCerrar();
  };

  return createPortal(
    <div className="ventana fixed inset-0 z-[150] bg-slate-900/45 flex items-center justify-center p-4" onClick={() => !enviando && onCerrar()}>
      <div role="dialog" aria-modal="true" aria-label="WhatsApp de cobranza" data-testid="whatsapp-cobranza"
        className="w-full max-w-lg max-h-[92dvh] flex flex-col bg-white rounded-xl border border-slate-200 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-[14px] font-semibold text-slate-900">WhatsApp de cobranza</h3>
            <p className="text-[12px] text-slate-500 truncate">{razonSocial} · {elegidas.length === 1 ? `factura ${folios}` : `${elegidas.length} facturas`} · {clp(elegidas.reduce((a, f) => a + (Number(f.falta) || 0), 0))}</p>
          </div>
          <button onClick={onCerrar} disabled={enviando} aria-label="Cerrar" className="text-slate-400 hover:text-slate-700"><X size={16} /></button>
        </div>

        <div className="px-5 py-4 space-y-3 overflow-y-auto min-h-0">
          {facturas.length > 1 && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-slate-700">
              {facturas.map((f) => (
                <label key={f.id} className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" className="accent-[#199b4d]" checked={marcadas.has(f.id)}
                    onChange={() => { setEnlace(null); setMarcadas((m) => { const n = new Set(m); n.has(f.id) ? n.delete(f.id) : n.add(f.id); return n; }); }} />
                  {f.folio} · {clp(f.falta)}
                </label>
              ))}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="wa-numero" className="block text-xs font-medium text-slate-600 mb-1">Número</label>
              <input id="wa-numero" value={numero} onChange={(e) => setNumero(e.target.value)} placeholder="9 1234 5678" inputMode="tel"
                className="w-full border border-slate-300 rounded-md px-2.5 py-1.5 text-[13px] text-slate-900 focus:outline-none focus:border-[#199b4d]" />
            </div>
            <div>
              <label htmlFor="wa-caso" className="block text-xs font-medium text-slate-600 mb-1">Tipo de mensaje</label>
              <select id="wa-caso" value={caso} onChange={(e) => { editado.current = false; setCaso(e.target.value); }}
                className="w-full border border-slate-300 rounded-md px-2 py-1.5 text-[13px] text-slate-900">
                {Object.entries(PLANTILLAS).map(([k, p]) => <option key={k} value={k}>{p.nombre}</option>)}
              </select>
            </div>
          </div>
          {contactos.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              {contactos.map((c) => (
                <button key={c.telefono} type="button" onClick={() => { setNumero(numeroLegible(c.telefono)); if (c.nombre) setNombre(c.nombre); }}
                  className={`text-xs border rounded-md px-2 py-1 ${destino === c.telefono ? 'border-[#199b4d] text-emerald-800 bg-emerald-50' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                  {c.nombre || c.rol}{c.nombre ? ` (${c.rol})` : ''}
                </button>
              ))}
            </div>
          )}
          {!destino && <p className="text-xs text-amber-700">{numero ? 'No es un número chileno válido.' : 'La ficha del cliente no tiene teléfono. Escríbelo aquí.'}</p>}
          {!telefonoWhatsapp(telefono) && destino && (
            <label className="flex items-center gap-1.5 text-[12px] text-slate-700"><input type="checkbox" className="accent-[#199b4d]" checked={guardarNumero} onChange={(e) => setGuardarNumero(e.target.checked)} /> Guardar este número en la ficha</label>
          )}
          <div>
            <label htmlFor="wa-texto" className="block text-xs font-medium text-slate-600 mb-1">Mensaje</label>
            <textarea id="wa-texto" value={texto} onChange={(e) => { editado.current = true; setTexto(e.target.value); }} rows={8} maxLength={3000}
              className="w-full border border-slate-300 rounded-md px-2.5 py-2 text-[13px] text-slate-900 leading-relaxed resize-y focus:outline-none focus:border-[#199b4d]" />
            <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-slate-600">
              {!enlace && (
                <button onClick={agregarEnlace} disabled={creandoEnlace || !elegidas.length} className="hover:text-slate-900 inline-flex items-center gap-1.5 disabled:opacity-50">
                  {creandoEnlace ? <Loader2 size={12} className="animate-spin" /> : <Link2 size={12} />} Agregar enlace de pago
                </button>
              )}
              {sesiones?.length !== 0 && <label className="inline-flex items-center gap-1.5"><input type="checkbox" className="accent-[#199b4d]" checked={conPdf} onChange={(e) => setConPdf(e.target.checked)} /> Mandar también la factura en PDF</label>}
            </div>
          </div>
          {sesiones?.length > 1 && (
            <div>
              <label htmlFor="wa-sesion" className="block text-xs font-medium text-slate-600 mb-1">Sale desde</label>
              <select id="wa-sesion" value={sesion} onChange={(e) => setSesion(e.target.value)} className="w-full border border-slate-300 rounded-md px-2 py-1.5 text-[13px]">
                {sesiones.map((s) => <option key={s.id} value={s.id}>{s.nombre}{s.telefono ? ` · ${numeroLegible(s.telefono)}` : ''}</option>)}
              </select>
            </div>
          )}
          {sesiones?.length === 1 && <p className="text-xs text-slate-500">Sale desde {sesiones[0].nombre}{sesiones[0].telefono ? ` (${numeroLegible(sesiones[0].telefono)})` : ''}.</p>}
          {sesiones?.length === 0 && <p className="text-xs text-slate-500">No tienes un WhatsApp conectado en Comunicaciones. Puedes abrir WhatsApp Web con el mensaje escrito.</p>}
          {(aviso || cerrado) && (
            <div role="alert" className="flex items-start gap-2 text-[12px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              <AlertTriangle size={14} className="shrink-0 mt-0.5 text-amber-600" />
              <span className="flex-1">{aviso?.mensaje || cerrado}{espera > 0 ? ` Quedan ${espera} s.` : ''}</span>
              {aviso?.puedeForzar && <button onClick={() => enviar(true)} disabled={enviando} className="shrink-0 font-medium underline underline-offset-2">Enviar igual</button>}
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-end gap-2 flex-wrap">
          <button onClick={abrirWeb} disabled={!listo || enviando || Boolean(cerrado)}
            className={`text-[12.5px] px-3 py-1.5 rounded-md inline-flex items-center gap-1.5 disabled:opacity-40 ${sesiones?.length === 0
              ? 'font-medium text-white bg-emerald-600 hover:bg-emerald-700' : 'text-slate-600 hover:text-slate-900'}`}>
            <ExternalLink size={13} /> Abrir WhatsApp Web
          </button>
          {sesiones?.length !== 0 && (
            <button onClick={() => enviar(false)} disabled={!listo || !sesion || enviando || espera > 0 || Boolean(cerrado)}
              className="text-[12.5px] font-medium text-white bg-emerald-600 hover:bg-emerald-700 px-4 py-1.5 rounded-md inline-flex items-center gap-1.5 disabled:opacity-40">
              {enviando || sesiones === null ? <Loader2 size={13} className="animate-spin" /> : <MessageCircle size={13} />} Enviar WhatsApp
            </button>
          )}
        </div>
      </div>
    </div>, document.body);
};

export default WhatsappCobranza;
