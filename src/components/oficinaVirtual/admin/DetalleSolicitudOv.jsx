// OFICINA VIRTUAL · DETALLE DE UNA SOLICITUD · 20-10-2026
// Datos, línea de tiempo, documentos, pago y las acciones que tocan según el
// estado. Modo guiado de MiGrup: se descarga el contrato aceptado, se sube a
// MiGrup a mano, se marca «enviado» y, al subir el PDF firmado, el correo final
// con los anexos sale solo.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Download, Upload, Send, UserPlus, XCircle, RotateCcw, Mail, ExternalLink, Search } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { toast } from '@/components/ui/use-toast';
import { ovAdmin, descargarBlob } from '@/services/ovApi';
import { nombreArchivoContrato, nombreDelCliente } from '@/lib/ovNombreArchivo';
import { PanelLateral, Seccion, BTN, inputCls } from '@/components/admin/AdminUI';
import { ETIQUETA_ESTADO, ETIQUETA_CATEGORIA, MAX_PDF_BYTES } from '@/lib/ovSolicitud';
import { EstadoOv, Fila, textoDocumento, clp, fechaHora, fechaCorta, kb } from './comunesOv';

const ANTES_DE_FIRMA = ['iniciada', 'pago_pendiente', 'pago_rechazado', 'pagada', 'datos_completos', 'borrador_generado', 'aceptada', 'en_firma'];
const TIPO_DOC = { borrador: 'Borrador', aceptado: 'Aceptado', firmado: 'Firmado' };
// Las claves llegan en camelCase (mapperToCamel).
const NOMBRE_UTM = {
  utmSource: 'Fuente', utmMedium: 'Medio', utmCampaign: 'Campaña', utmTerm: 'Término', utmContent: 'Anuncio',
  gclid: 'Clic de Google', fbclid: 'Clic de Meta', gadSource: 'Google Ads', referrer: 'Venía de', landingUrl: 'Página de entrada',
};

export default function DetalleSolicitudOv({ id, onCerrar, onCambio }) {
  const { user } = useAuth();
  const sid = user?.sessionId;
  const [d, setD] = useState(null);
  const [ocupado, setOcupado] = useState('');
  const [rechazando, setRechazando] = useState(false);
  const [motivo, setMotivo] = useState('');
  // Un contrato del equipo enviado se CORRIGE; rechazarlo es solo si el cliente desiste (11-12-2026).
  const [desiste, setDesiste] = useState(false);
  const [revisado, setRevisado] = useState(false);
  const archivo = useRef(null);

  const cargar = useCallback(async () => {
    try { setD(await ovAdmin.detalle(sid, id)); }
    catch (e) { toast({ variant: 'destructive', title: 'No se pudo abrir la solicitud', description: e.message }); onCerrar(); }
  }, [sid, id, onCerrar]);
  useEffect(() => { setD(null); cargar(); }, [cargar]);
  // Mientras el robot emite la factura, se vuelve a mirar cada 5 segundos.
  const emitiendo = ['pendiente', 'emitiendo'].includes(d?.solicitud?.docEstado);
  useEffect(() => {
    if (!emitiendo) return undefined;
    const t = setTimeout(cargar, 5000);
    return () => clearTimeout(t);
  }, [emitiendo, d, cargar]);

  const hacer = async (clave, fn, exito) => {
    setOcupado(clave);
    try {
      const r = await fn();
      toast({ title: exito(r) });
      await cargar(); onCambio?.();
      return r;
    } catch (e) {
      toast({ variant: 'destructive', title: 'No se pudo completar', description: e.message });
      return null;
    } finally { setOcupado(''); }
  };

  const subirFirmado = (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    if (f.type && f.type !== 'application/pdf') { toast({ variant: 'destructive', title: 'Tiene que ser un PDF' }); return; }
    if (f.size > MAX_PDF_BYTES) { toast({ variant: 'destructive', title: 'El PDF pesa más de 10 MB' }); return; }
    hacer('firmado', () => ovAdmin.subirFirmado(sid, id, f), (r) => (r.solicitud?.estado === 'entregada' ? 'Firmado guardado y correo final enviado' : 'Firmado guardado, pero el correo no salió: revisa el resultado'));
  };

  const s = d?.solicitud;
  // Se baja con el nombre del cliente (02-12-2026), no se abre en otra pestaña sin nombre.
  const descargar = (doc) => ovAdmin.documento(sid, doc.id)
    .then((b) => descargarBlob(b, nombreArchivoContrato({ codigo: s?.codigo, cliente: nombreDelCliente(s || {}), etapa: doc.tipo })))
    .catch((e) => toast({ variant: 'destructive', title: 'No se pudo descargar', description: e.message }));
  const aceptado = d?.documentos?.find((x) => x.tipo === 'aceptado');
  const contratoEnviado = Boolean(s && s.origen === 'equipo' && ['aceptada', 'en_firma'].includes(s.estado) && !s.firmadoAt);

  const acciones = s ? [
    s.estado === 'aceptada' && aceptado && <button key="bajar" className={BTN.secundario} onClick={() => descargar(aceptado)}><Download size={13} /> Contrato aceptado</button>,
    // «Revisar en MiGrup» (11-12-2026): cuando el envío falló. Busca primero y
    // solo reenvía si el contrato NO está: MiGrup a veces da error y lo crea igual.
    s.estado === 'aceptada' && s.migrupEstado === 'error' && <button key="revisarMigrup" disabled={!!ocupado} className={BTN.primario}
      title="Busca el contrato en MiGrup: si ya está, lo liga sin reenviar; si no está, lo vuelve a enviar"
      onClick={() => window.confirm('Se buscará el contrato en MiGrup.\n\n• Si ya está, queda ligado al expediente y NO se reenvía.\n• Si no está, se vuelve a enviar: Matías lo firma con su certificado y al cliente le llega el correo de MiGrup.\n\n¿Seguir?')
        && hacer('revisarMigrup', () => ovAdmin.revisarMigrup(sid, id), (r) => (r.encontrado
          ? `Estaba en MiGrup («${r.estado || '?'}»): quedó ligado, no se reenvió`
          : r.esperaPago ? 'No estaba en MiGrup. Todavía no paga: sube a MiGrup solo cuando pague'
            : r.reenviado ? 'No estaba en MiGrup: se volvió a enviar' : `No estaba en MiGrup y el reenvío falló: ${r.motivo || 'revisa el historial'}`))}>
      {ocupado === 'revisarMigrup' ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />} Revisar en MiGrup</button>,
    s.estado === 'aceptada' && <button key="migrup" disabled={!!ocupado} className={BTN.secundario} onClick={() => hacer('migrup', () => ovAdmin.migrupEnviado(sid, id), () => 'Marcada como enviada a MiGrup')}>{ocupado === 'migrup' ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Marcar enviado a MiGrup</button>,
    ['aceptada', 'en_firma'].includes(s.estado) && <button key="firmado" disabled={!!ocupado} className={BTN.primario} onClick={() => archivo.current?.click()}>{ocupado === 'firmado' ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />} Subir PDF firmado</button>,
    ['firmada', 'entregada', 'error'].includes(s.estado) && <button key="correo" disabled={!!ocupado} className={BTN.secundario} onClick={() => hacer('correo', () => ovAdmin.reenviarCorreo(sid, id), (r) => r.solicitud?.correoResultado || 'Correo reenviado')}>{ocupado === 'correo' ? <Loader2 size={13} className="animate-spin" /> : <Mail size={13} />} Reenviar correo final</button>,
    ['firmada', 'entregada', 'error'].includes(s.estado) && !s.altaAt && <button key="alta" disabled={!!ocupado} className={BTN.guardar} onClick={() => hacer('alta', () => ovAdmin.darDeAlta(sid, id), (r) => (r.avisos?.length ? `Dado de alta. ${r.avisos.join(' ')}` : 'Dado de alta en el CRM'))}>{ocupado === 'alta' ? <Loader2 size={13} className="animate-spin" /> : <UserPlus size={13} />} Dar de alta en el CRM</button>,
    (s.estado === 'devolucion_solicitada' || (s.estado === 'rechazada' && s.pagadoAt && !s.devolucionHechaAt)) && <button key="dev" disabled={!!ocupado} className={BTN.primario} onClick={() => hacer('dev', () => ovAdmin.devolucionHecha(sid, id), () => 'Devolución marcada como hecha')}><RotateCcw size={13} /> Marcar devolución hecha</button>,
    // «Vimos que te interesó»: para quien llegó al pago y no terminó (05-12-2026).
    ['iniciada', 'pago_pendiente', 'pago_rechazado'].includes(s.estado) && !s.pagadoAt && <button key="invitar" disabled={!!ocupado} className={BTN.primario}
      title="Le escribe que su solicitud quedó guardada y que puede terminarla"
      onClick={() => window.confirm(`Se le enviará a ${s.correo} un correo: «Quedaste a un paso de tu oficina virtual», con un botón para terminar y pagar.\n\n¿Enviar?`)
        && hacer('invitar', () => ovAdmin.invitar(sid, id), (r) => `Invitación enviada a ${r.enviadoA}`)}>{ocupado === 'invitar' ? <Loader2 size={13} className="animate-spin" /> : <Mail size={13} />} Invitar a terminar</button>,
    ANTES_DE_FIRMA.includes(s.estado) && <button key="enlace" disabled={!!ocupado} className={BTN.secundario} onClick={() => hacer('enlace', () => ovAdmin.reenviarEnlace(sid, id), (r) => `Enlace enviado a ${r.enviadoA}`)}><Mail size={13} /> Reenviar enlace al cliente</button>,
    ANTES_DE_FIRMA.includes(s.estado) && <button key="rech" disabled={!!ocupado} className={BTN.peligro} onClick={() => setRechazando(true)}><XCircle size={13} /> Rechazar</button>,
  ].filter(Boolean) : null;

  return (
    <PanelLateral abierto titulo={s ? `${s.codigo} · ${s.razonSocial || s.correo}` : 'Solicitud'} subtitulo={s ? ETIQUETA_ESTADO[s.estado] : ''} onCerrar={onCerrar} cargando={!d}
      pie={rechazando ? (
        <div className="flex w-full flex-col gap-2">
          {contratoEnviado && (
            <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[12.5px] text-amber-950">
              <p><strong>¿Quieres cambiar algo del contrato?</strong> No lo rechaces: ábrelo en Oficina Virtual → Contratos y usa «Corregir contrato». Es el mismo contrato, conserva el pago y no se emite otra factura.</p>
              <label className="flex items-start gap-2">
                <input type="checkbox" checked={desiste} onChange={(e) => setDesiste(e.target.checked)} className="mt-0.5 h-4 w-4 accent-rose-600" />
                <span>El cliente <strong>desiste</strong>: ya no quiere la oficina.{s?.pagadoAt ? ' Queda la tarea de devolverle el pago' : ''}{s?.docEstado === 'emitido' ? ` y de anular la factura N° ${s.docFolio}` : ''}{s?.pagadoAt ? '.' : ''}</span>
              </label>
            </div>
          )}
          <textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={2} placeholder="Motivo del rechazo (queda en el historial)" className={`${inputCls} h-auto py-1.5`} />
          <div className="flex justify-end gap-2">
            <button className={BTN.secundario} onClick={() => { setRechazando(false); setMotivo(''); setDesiste(false); }}>Cancelar</button>
            <button className={BTN.peligroLleno} disabled={motivo.trim().length < 5 || !!ocupado || (contratoEnviado && !desiste)}
              onClick={async () => { const r = await hacer('rech', () => ovAdmin.rechazar(sid, id, motivo.trim(), { desiste: contratoEnviado && desiste }), () => 'Solicitud rechazada'); if (r) { setRechazando(false); setMotivo(''); setDesiste(false); } }}>Rechazar solicitud</button>
          </div>
        </div>
      ) : acciones?.length ? <div className="flex flex-wrap gap-2">{acciones}</div> : null}>
      <input ref={archivo} type="file" accept="application/pdf" className="hidden" onChange={subirFirmado} />
      {s && (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-3"><EstadoOv estado={s.estado} /><span className="text-[12px] text-slate-500">Creada {fechaHora(s.createdAt)} · {s.canal}</span></div>

          <Seccion titulo={s.tipoCliente === 'persona' ? 'Persona natural' : 'Empresa y representante'}>
            {s.tipoCliente ? (
              <dl>
                <Fila etiqueta={s.tipoCliente === 'persona' ? 'Nombre' : 'Razón social'}>{s.razonSocial}</Fila>
                <Fila etiqueta="RUT">{s.rutEmpresa}</Fila>
                {s.tipoCliente === 'persona'
                  ? <Fila etiqueta="Inicio de actividades">{ETIQUETA_CATEGORIA[s.categoriaSii]}</Fila>
                  : <Fila etiqueta="Representante">{s.repNombre} · {s.repRut}</Fila>}
                <Fila etiqueta="Domicilio">{s.repDireccion}, {s.repComuna} ({s.repRegion})</Fila>
                <Fila etiqueta="Correo">{s.repCorreo}</Fila>
                <Fila etiqueta="Teléfono">{s.repTelefono}</Fila>
                <Fila etiqueta={(s.actividades || []).length > 1 ? 'Giros' : 'Giro'}>
                  {(s.actividades?.length ? s.actividades : [{ codigo: s.codigoActividad, glosa: s.giro }]).map((a) => <span key={a.codigo} className="block">{a.codigo} · {a.glosa}</span>)}
                </Fila>
                <Fila etiqueta="Situación">{s.situacion === 'traslado' ? `Traslado desde ${s.domicilioActual}` : 'Empresa nueva'}</Fila>
              </dl>
            ) : <p className="text-[13px] text-slate-400">Todavía no completa los datos. Correo del pago: {s.correo}</p>}
          </Seccion>

          <Seccion titulo="Pago" derecha={<Link to="/bancos" className="inline-flex items-center gap-1 text-[12px] text-slate-500 hover:text-slate-800">Pagos por aprobar <ExternalLink size={11} /></Link>}>
            <dl>
              <Fila etiqueta="Plan">{s.plan || 'Anual'}</Fila>
              <Fila etiqueta="Monto">{clp(s.monto)}</Fila>
              <Fila etiqueta="Pagado">{s.pagadoAt ? fechaHora(s.pagadoAt) : 'No'}</Fila>
              {d.pagos.map((p) => <Fila key={p.id} etiqueta={`Flow ${p.commerceOrder}`}>{p.estado} · revisión {p.revision?.replace('_', ' ')}{p.medio ? ` · ${p.medio}` : ''}</Fila>)}
            </dl>
          </Seccion>

          <Seccion titulo="Contrato">
            <dl>
              <Fila etiqueta="Versión">{s.contratoVersion}</Fila>
              <Fila etiqueta="Vigencia">{s.inicioVigencia ? `${fechaCorta(s.inicioVigencia)} al ${fechaCorta(s.finVigencia)}` : null}</Fila>
              <Fila etiqueta="Aceptado">{s.aceptadoAt ? `${fechaHora(s.aceptadoAt)} · IP ${s.aceptadoIp || '—'}` : null}</Fila>
              <Fila etiqueta="Firma (MiGrup)">{s.migrupEstado ? `${s.migrupEstado}${s.firmadoAt ? ` · ${fechaHora(s.firmadoAt)}` : ''}` : null}</Fila>
              <Fila etiqueta="Correo final">{s.correoResultado}</Fila>
              <Fila etiqueta="Documento tributario">{textoDocumento(s.docTipo, s.docEstado, s.docFolio)}{s.docEstado === 'emitiendo' ? ' · el robot del SII está trabajando (1 a 2 minutos)' : ''}</Fila>
              <Fila etiqueta="CRM">{s.altaAt ? `Dado de alta el ${fechaHora(s.altaAt)}` : 'Pendiente'}</Fila>
            </dl>
            {/* LA FACTURA QUE FALLÓ SE VE Y SE REINTENTA DESDE ACÁ (22-10-2026).
                Antes el error quedaba como una línea más del texto. Reintentar pide
                confirmar que se revisó el SII: el robot pudo caerse después de firmar. */}
            {s.docTipo === 'factura' && ['error', 'tarea_manual'].includes(s.docEstado) && !String(s.codigo).startsWith('PRUEBA-') && (
              <div className="mt-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2.5 text-[12px] text-rose-900">
                <p className="font-semibold">La factura no se emitió</p>
                {s.docError && <p className="mt-0.5 break-words text-rose-800">{s.docError}</p>}
                <label className="mt-2 flex cursor-pointer items-start gap-2 text-[12px] text-rose-900">
                  <input type="checkbox" checked={revisado} onChange={(e) => setRevisado(e.target.checked)} className="mt-0.5 accent-rose-600" />
                  <span>Revisé en el SII que esta factura no salió (si salió, no la reintentes: anota el folio).</span>
                </label>
                <button className={`${BTN.primario} mt-2`} disabled={!revisado || !!ocupado}
                  onClick={() => hacer('factura', () => ovAdmin.reintentarFactura(sid, id), () => 'Reintentando la factura: el robot tarda 1 a 2 minutos').then(() => setRevisado(false))}>
                  {ocupado === 'factura' ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />} Reintentar factura
                </button>
              </div>
            )}
            {s.docEstado === 'emitido' && s.docFolio && (
              <p className="mt-2 rounded-md bg-emerald-50 px-3 py-2 text-[12px] text-emerald-800">Factura N° {s.docFolio} emitida. Si el pago de Flow está confirmado, queda pagada y conciliada sola.</p>
            )}
            {d.documentos.length > 0 && (
              <ul className="mt-2 divide-y divide-slate-100 rounded-md border border-slate-100">
                {d.documentos.map((x) => (
                  <li key={x.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[12px]">
                    <span className="min-w-0 truncate text-slate-700">{TIPO_DOC[x.tipo]} v{x.version}{x.tipo === 'borrador' && !x.vigente ? ' (reemplazado)' : ''} · {fechaCorta(x.fechaContrato)} · {kb(x.tamano)} · <span className="font-mono text-slate-400" title={x.sha256}>{x.sha256.slice(0, 10)}</span></span>
                    <button className="shrink-0 text-slate-500 hover:text-slate-900" onClick={() => descargar(x)} aria-label="Descargar"><Download size={14} /></button>
                  </li>
                ))}
              </ul>
            )}
          </Seccion>

          {s.devolucion && (
            <Seccion titulo="Devolución" ayuda="Datos cifrados en la base: se muestran solo acá.">
              <dl>
                <Fila etiqueta="Banco">{s.devolucion.banco} · {s.devolucion.tipoCuenta}</Fila>
                <Fila etiqueta="Cuenta">{s.devolucion.numero}</Fila>
                <Fila etiqueta="Titular">{s.devolucion.titular} · {s.devolucion.rutTitular}</Fila>
                <Fila etiqueta="Pedida">{fechaHora(s.devolucionSolicitadaAt)}</Fila>
                <Fila etiqueta="Hecha">{s.devolucionHechaAt ? fechaHora(s.devolucionHechaAt) : 'Pendiente'}</Fila>
              </dl>
            </Seccion>
          )}

          <Seccion titulo="Origen">
            <dl>{Object.entries(s.utm || {}).length ? Object.entries(s.utm).map(([k, v]) => <Fila key={k} etiqueta={NOMBRE_UTM[k] || k}>{String(v)}</Fila>) : <p className="text-[13px] text-slate-400">Entrada directa, sin campaña.</p>}</dl>
          </Seccion>

          <Seccion titulo="Historial">
            <ol className="relative ml-1 border-l border-slate-200">
              {d.eventos.map((ev, i) => (
                <li key={i} className="mb-2.5 ml-3">
                  <span className="absolute -left-[4.5px] mt-1.5 h-2 w-2 rounded-full bg-slate-300" />
                  <p className="text-[12px] text-slate-800">{ev.de === ev.a ? ev.detalle : `${ETIQUETA_ESTADO[ev.a] || ev.a}${ev.detalle ? ` · ${ev.detalle}` : ''}`}</p>
                  <p className="text-[11px] text-slate-400">{fechaHora(ev.createdAt)} · {ev.actor}</p>
                </li>
              ))}
            </ol>
          </Seccion>
        </>
      )}
    </PanelLateral>
  );
}
