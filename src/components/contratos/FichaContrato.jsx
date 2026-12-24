// La ficha de un contrato: datos, archivo, acciones e historial · 24-12-2026
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Copy, FileText } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/components/ui/use-toast';
import { Boton, Modal, PanelLateral, Seccion, inputCls } from '@/components/declaraciones/comunes';
import { leerOFallar } from '@/services/declaracionesService';
import { abrirPdf, contratosApi, pdfContrato } from '@/services/contratosService';
import { ESTADOS, pesos, puede } from '@/lib/documentoFirma';
import { Estado, EVENTO, PASO, dia, diaHora } from './piezas';

const MOTIVO = { actual: 'Cliente actual', nuevo: 'Cliente nuevo', cambio_plan: 'Cambio de plan', prueba: 'Prueba' };
const CONFIRMAR = {
  enviar: { titulo: 'Enviar a firmar', texto: (d) => `Se manda el correo con el enlace a ${d.correo}. Esto no se puede deshacer.`, boton: 'Enviar' },
  revocar: { titulo: 'Desactivar el enlace', texto: () => 'El enlace que ya se mandó deja de abrir. El contrato queda listo para enviarlo de nuevo.', boton: 'Desactivar' },
  anular: { titulo: 'Anular el contrato', texto: () => 'El cliente ya no podrá firmarlo. Después se puede generar otro.', boton: 'Anular', pide: 'Motivo (opcional)' },
  devolver: { titulo: 'Devolver al cliente', texto: () => 'El cliente podrá firmarlo o subirlo otra vez con el mismo enlace, y verá este mensaje al abrirlo.', boton: 'Devolver', pide: 'Qué tiene que corregir', obligatorio: true },
  validar: { titulo: 'Aceptar el contrato firmado', texto: () => 'Queda como firmado, se le manda la copia al cliente y ya no se puede cambiar. Confirma que abriste el archivo y que está firmado.', boton: 'Aceptar como firmado' },
  regenerar: { titulo: 'Rehacer el contrato', texto: () => 'Se anula este y se arma otro con los datos de hoy de la ficha. Queda pendiente de revisión.', boton: 'Rehacer' },
};

const Linea = ({ t, children }) => <div className="flex justify-between gap-4 py-1"><dt className="text-slate-500">{t}</dt><dd className="min-w-0 break-words text-right text-slate-800">{children || '—'}</dd></div>;

export default function FichaContrato({ id, cliente, esAdmin, onCerrar, onAbrir, onCambio, onCompletar }) {
  const { user } = useAuth(); const sid = user?.sessionId;
  const { data, error, refetch } = useQuery({ queryKey: ['contrato', id, sid], queryFn: () => leerOFallar(contratosApi.ver(sid, id)).then((r) => r.contrato), enabled: Boolean(sid && id) });
  const [paso, setPaso] = useState(null); const [texto, setTexto] = useState(''); const [ocupado, setOcupado] = useState(null);
  const d = data;
  const hacer = async (accion) => {
    setOcupado(accion);
    try {
      if (accion === 'regenerar') { const r = await leerOFallar(contratosApi.generar(sid, cliente.empresaId, true)); toast({ title: PASO.generar }); setPaso(null); onCambio(); onAbrir(r.contrato.id); return; }
      const cuerpo = accion === 'validar' ? { aceptar: true } : accion === 'devolver' ? { aceptar: false, motivo: texto } : { motivo: texto };
      await leerOFallar(contratosApi.mover(sid, id, accion === 'devolver' ? 'validar' : accion, cuerpo));
      toast({ title: accion === 'devolver' ? 'Devuelto al cliente' : PASO[accion] }); setPaso(null); setTexto(''); onCambio(); refetch();
    } catch (e) { toast({ variant: 'destructive', title: 'No se pudo', description: e.message }); } finally { setOcupado(null); }
  };
  const verPdf = (clase) => abrirPdf(pdfContrato(sid, id, clase)).catch((e) => toast({ variant: 'destructive', title: 'No se pudo abrir', description: e.message }));
  const copiar = () => navigator.clipboard.writeText(d.enlace).then(() => toast({ title: 'Enlace copiado' }), () => toast({ variant: 'destructive', title: 'No se pudo copiar' }));
  const si = (a) => d && puede(a, d.estado);
  const pedir = (a) => { setTexto(''); setPaso(a); };

  return (
    <PanelLateral abierto onCerrar={onCerrar} titulo={d?.razonSocial || cliente?.empresa || 'Contrato'} subtitulo={d && <><Estado estado={d.estado} /><span>{d.codigo}</span>{d.prueba && <span className="text-red-600">Prueba, sin validez</span>}</>}>
      {error && <p className="m-5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{error.message}</p>}
      {!d && !error && <p className="p-8 text-center text-sm text-slate-500">Cargando…</p>}
      {d && (
        <div className="space-y-3 p-4 text-[13px]">
          {d.observacion && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">{d.estado === 'observado' ? 'El cliente pidió corregir: ' : d.estado === 'rechazado' ? 'Lo rechazó: ' : ''}{d.observacion}</p>}
          <div className="flex flex-wrap gap-2">
            <Boton onClick={() => verPdf(d.archivos.some((a) => a.clase !== 'original') ? null : 'original')}><FileText size={14} /> {d.estado === 'firmado' ? 'Ver el firmado' : d.estado === 'por_validar' ? 'Ver lo que subió' : 'Ver el contrato'}</Boton>
            {d.archivos.some((a) => a.clase !== 'original') && d.archivos.some((a) => a.clase === 'original') && <Boton onClick={() => verPdf('original')}>Ver el original</Boton>}
            {esAdmin && si('aprobar') && <Boton primario cargando={ocupado === 'aprobar'} onClick={() => hacer('aprobar')}>Está bien, dejar listo para enviar</Boton>}
            {esAdmin && si('enviar') && <Boton primario={!d.enviado} onClick={() => pedir('enviar')}>{d.enviado ? 'Enviar de nuevo' : 'Enviar a firmar'}</Boton>}
            {esAdmin && si('validar') && <><Boton primario onClick={() => pedir('validar')}>Aceptar como firmado</Boton><Boton onClick={() => pedir('devolver')}>Devolver</Boton></>}
            {cliente && !d.prueba && d.estado !== 'firmado' && <Boton onClick={() => onCompletar(cliente)}>Corregir datos</Boton>}
            {cliente && !d.prueba && si('regenerar') && <Boton onClick={() => pedir('regenerar')}>Rehacer</Boton>}
            {d.enlace && <Boton onClick={copiar}><Copy size={13} /> Copiar enlace</Boton>}
            {esAdmin && si('revocar') && <Boton onClick={() => pedir('revocar')}>Desactivar enlace</Boton>}
            {esAdmin && si('anular') && <Boton peligro onClick={() => pedir('anular')}>Anular</Boton>}
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <Seccion titulo="Contrato"><dl>
              <Linea t="Plan">{d.plan}</Linea><Linea t="Valor base">{d.valor ? `${pesos(d.valor)} más IVA` : null}</Linea><Linea t="Motivo">{MOTIVO[d.motivo]}</Linea>
              <Linea t="Plantilla">{d.version ? `Versión ${d.version}` : 'Cargado a mano'}</Linea><Linea t="Domicilio">{[d.domicilio, d.comuna].filter(Boolean).join(', ')}</Linea><Linea t="Firma">{d.firmante}</Linea><Linea t="Correo">{d.correo}</Linea>
            </dl></Seccion>
            <Seccion titulo="Fechas"><dl>
              <Linea t="Generado">{diaHora(d.creado)}</Linea><Linea t="Revisado por">{d.revisadoPor}</Linea><Linea t="Enviado">{diaHora(d.enviado)}</Linea><Linea t="Abierto por el cliente">{diaHora(d.visto)}</Linea>
              <Linea t="Recordatorios">{d.recordatorios ? String(d.recordatorios) : null}</Linea><Linea t="El enlace vence">{dia(d.vence)}</Linea><Linea t="Firmado">{d.firmado ? `${diaHora(d.firmado)}${d.manual ? ' (a mano)' : ''}` : null}</Linea>
            </dl></Seccion>
          </div>
          <Seccion titulo="Historial">
            <ol className="divide-y divide-[#f5f0e8]">
              {d.eventos.map((e, n) => <li key={n} className="grid grid-cols-[118px_1fr] gap-3 py-1.5"><span className="tabular-nums text-slate-500">{diaHora(e.createdAt)}</span><span className="min-w-0 break-words text-slate-800">{EVENTO[e.accion] || e.accion}{e.detalle ? `: ${e.detalle}` : ''}<span className="text-slate-500">{[e.actor, e.ip].filter(Boolean).length ? ` (${[e.actor, e.ip].filter(Boolean).join(', ')})` : ''}</span></span></li>)}
            </ol>
          </Seccion>
          {d.otros.length > 0 && <Seccion titulo="Otros contratos de este cliente"><ul className="divide-y divide-[#f5f0e8]">
            {d.otros.map((o) => <li key={o.id} className="flex items-center justify-between gap-3 py-1.5"><button type="button" onClick={() => onAbrir(o.id)} className="text-emerald-700 hover:underline">{o.codigo}</button><span className="truncate text-slate-600">{o.plan}, {ESTADOS[o.estado].toLowerCase()} {dia(o.firmado || o.creado)}</span></li>)}
          </ul></Seccion>}
          {d.huella && <p className="break-all text-xs text-slate-500">Huella SHA-256: {d.huella}</p>}
        </div>
      )}
      {paso && d && (
        <Modal titulo={CONFIRMAR[paso].titulo} subtitulo={d.razonSocial} onCerrar={() => setPaso(null)}
          pie={<><Boton onClick={() => setPaso(null)}>Cancelar</Boton><Boton primario={paso !== 'anular'} peligro={paso === 'anular'} cargando={ocupado === paso} disabled={CONFIRMAR[paso].obligatorio && !texto.trim()} onClick={() => hacer(paso)}>{CONFIRMAR[paso].boton}</Boton></>}>
          <p className="text-[13px] text-slate-700">{CONFIRMAR[paso].texto(d)}</p>
          {CONFIRMAR[paso].pide && <textarea autoFocus rows={3} maxLength={500} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder={CONFIRMAR[paso].pide} aria-label={CONFIRMAR[paso].pide} className={inputCls} />}
        </Modal>
      )}
    </PanelLateral>
  );
}
