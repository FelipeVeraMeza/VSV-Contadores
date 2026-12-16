// ============================================================================
// RRHH → Trabajadores → Contratos · SOLICITUDES DE CONTRATO · 16-12-2026
// La bandeja que reemplaza la planilla del Google Form (PAGADO, Realizado…).
// Servicio: src/services/rrhh/solicitudesContrato.js.
// ============================================================================
import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Loader2, Link2, RefreshCw, Upload, Search, CheckCircle2, CircleDashed, Building2, KeyRound, Eye, UserPlus, Ban, RotateCcw, Banknote, FileSpreadsheet,
} from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { toast } from '@/components/ui/use-toast';
import { useAuth } from '@/hooks/useAuth';
import { fetchWithAuth } from '@/services/apiClient';
import NuevoEmpleadoModal from '@/components/rrhh/modals/NuevoEmpleadoModal';
import {
  pesos, jornadaEnTexto, nombreTipoContrato, nombreGratificacion, nombreEstadoCivil, fichaDesdeSolicitud, AFP_PRIMERA_VEZ,
} from '@/lib/contratosTrabajo';

const API = '/contratos-trabajo';
const FILTROS = [
  ['abiertas', 'Por hacer'], ['por_pagar', 'Por pagar'], ['nuevas', 'Empresas nuevas'], ['clave', 'Clave por confirmar'],
  ['realizadas', 'Realizadas'], ['anuladas', 'Anuladas'], ['todas', 'Todas'],
];
const BTN = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#efe8dd] bg-white px-3 h-9 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50';
const BTN_PRIMARIO = 'inline-flex items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-purple-500 to-violet-600 px-3 h-9 text-sm font-medium text-white shadow hover:opacity-95 disabled:opacity-50';
const fecha = (v) => (v ? new Date(v).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Santiago' }) : '—');
const fechaDia = (f) => (f ? f.split('-').reverse().join('-') : '—');

const usarApi = () => {
  const { user } = useAuth();
  return async (ruta, opciones = {}) => {
    const res = await fetchWithAuth(`${API}${ruta}`, user?.sessionId, opciones);
    const d = await res.json().catch(() => ({}));
    if (!res.ok || d.success === false) throw new Error(d.message || 'Algo falló.');
    return d;
  };
};

const Fila = ({ k, v }) => (v || v === 0 ? (
  <div className="grid grid-cols-[minmax(0,38%)_1fr] gap-3 border-b border-slate-100 py-1.5 text-sm last:border-0">
    <dt className="text-slate-500">{k}</dt><dd className="whitespace-pre-line break-words text-slate-900">{v}</dd>
  </div>
) : null);

// ---------------------------------------------------------------------------
// EL DETALLE
// ---------------------------------------------------------------------------
function Detalle({ id, onCerrar, onCambio, esAdmin }) {
  const api = usarApi();
  const qc = useQueryClient();
  const [trabajando, setTrabajando] = useState('');
  const [clave, setClave] = useState(null);
  const [motivo, setMotivo] = useState('');
  const [anulando, setAnulando] = useState(false);
  const [notaOtro, setNotaOtro] = useState('');
  const [ficha, setFicha] = useState(null);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['contrato-solicitud', id], enabled: Boolean(id),
    queryFn: async () => (await api(`/solicitudes/${id}`)).solicitud,
  });
  const s = data;
  const { data: pago } = useQuery({
    queryKey: ['contrato-pago', s?.empresaId], enabled: Boolean(s?.empresaId && !s?.pagado && s?.estado !== 'anulada'),
    queryFn: async () => api(`/pagos/sugerencias?empresaId=${s.empresaId}`),
  });

  const hacer = (que, fn, ok) => async () => {
    setTrabajando(que);
    try {
      const r = await fn();
      if (ok) toast({ title: typeof ok === 'function' ? ok(r) : ok });
      await refetch(); onCambio();
      qc.invalidateQueries({ queryKey: ['contrato-pago'] });
    } catch (e) { toast({ variant: 'destructive', title: 'No se pudo', description: e.message }); } finally { setTrabajando(''); }
  };
  const estado = (nuevo, extra = {}) => hacer(nuevo, () => api(`/solicitudes/${id}/estado`, { method: 'PATCH', body: { estado: nuevo, ...extra } }),
    nuevo === 'realizada' ? 'Marcada como realizada' : nuevo === 'anulada' ? 'Solicitud anulada' : 'Volvió a «por hacer»');

  const verLaClave = async () => {
    setTrabajando('clave');
    try { setClave(await api(`/solicitudes/${id}/clave-unica/ver`, { method: 'POST' })); } catch (e) { toast({ variant: 'destructive', title: 'No se pudo', description: e.message }); } finally { setTrabajando(''); }
  };

  const abrirFicha = () => {
    const f = fichaDesdeSolicitud(s.datos);
    setFicha({
      empresaId: s.empresaId, nombre: [f.nombres, f.apellidoPaterno, f.apellidoMaterno].filter(Boolean).join(' '), rut: s.trabajadorRut || '',
      fechaNacimiento: f.fechaNacimiento || '', direccion: f.direccion, comuna: f.comuna, telefono: f.telefono, email: f.email,
      estadoCivil: f.estadoCivil || '', sexo: f.sexo || '', nacionalidad: f.nacionalidad || 'Chilena',
      tipoJornada: s.datos?.horasSemanales && s.datos.horasSemanales < 30 ? 'parcial' : 'completa',
      fechaInicio: f.fechaIngreso || '', cargo: f.cargo, tipoContrato: f.tipoContrato || '', sueldoBase: f.sueldoBase || 0,
      afpNombre: s.datos?.afp === AFP_PRIMERA_VEZ ? '' : (s.datos?.afp || ''), saludNombre: s.datos?.salud || '',
    });
  };

  if (!id) return null;
  const d = s?.datos || {};
  const honorarios = d.tipoContrato === 'honorarios';
  return (
    <Dialog open={Boolean(id)} onOpenChange={(v) => !v && onCerrar()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        {isLoading || !s ? <div className="flex justify-center py-16"><Loader2 className="animate-spin text-slate-400" /></div> : (
          <>
            <DialogHeader>
              <DialogTitle>{s.trabajador}</DialogTitle>
              <DialogDescription>
                {s.empresa} · enviado el {fecha(s.enviadoAt)}{s.origen === 'planilla' ? ' (planilla Google)' : ''}
              </DialogDescription>
            </DialogHeader>

            <div className="flex flex-wrap gap-2">
              {s.estado === 'recibida' && <button className={BTN_PRIMARIO} disabled={!!trabajando} onClick={estado('realizada')}><CheckCircle2 size={16} />Marcar realizada</button>}
              {s.estado !== 'recibida' && <button className={BTN} disabled={!!trabajando} onClick={estado('recibida')}><RotateCcw size={16} />Volver a «por hacer»</button>}
              {s.empresaNueva && <button className={BTN} disabled={!!trabajando} onClick={hacer('alta', () => api(`/solicitudes/${id}/alta`, { method: 'POST' }), (r) => (r.yaExistia ? `Ligada a ${r.razonSocial}` : `${r.razonSocial} quedó en el CRM`))}><Building2 size={16} />Dar de alta en el CRM</button>}
              {!s.empresaNueva && !s.trabajadorId && !honorarios && s.estado !== 'anulada' && <button className={BTN} onClick={abrirFicha}><UserPlus size={16} />Crear ficha en RRHH</button>}
              {s.trabajadorId && <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-3 h-9 text-sm text-emerald-700"><CheckCircle2 size={16} />Ficha creada</span>}
              {s.estado !== 'anulada' && !s.pagado && <button className={BTN} onClick={() => setAnulando((v) => !v)}><Ban size={16} />Anular</button>}
            </div>
            {anulando && (
              <div className="flex gap-2">
                <input className="flex-1 rounded-lg border border-slate-300 px-3 text-sm" placeholder="¿Por qué se anula?" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
                <button className={BTN} disabled={motivo.trim().length < 3 || !!trabajando} onClick={estado('anulada', { motivo })}>Anular</button>
              </div>
            )}
            {s.anuladaMotivo && <p className="rounded-lg bg-slate-100 p-3 text-sm">Anulada: {s.anuladaMotivo}</p>}
            {s.avisos?.length > 0 && <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{s.avisos.map((a) => <p key={a}>⚠ {a}</p>)}</div>}

            {/* EL PAGO */}
            <section className="rounded-xl border border-[#efe8dd] p-4">
              <h3 className="mb-2 flex items-center gap-2 font-semibold"><Banknote size={17} />Pago · {pesos(s.total)}</h3>
              {s.pago ? (
                <div className="space-y-2 text-sm">
                  <p className="text-emerald-700">Pagado el {fechaDia(s.pago.fecha)} · {s.pago.medio === 'transferencia' ? 'transferencia' : s.pago.medio === 'planilla' ? 'según la planilla' : 'otro medio'}{s.pago.via === 'automatico' ? ' (reconocido solo en la cartola)' : ''}</p>
                  {s.pago.movimiento && <p className="text-slate-600">Cartola: {s.pago.movimiento.fecha} · {s.pago.movimiento.descripcion} · {pesos(s.pago.movimiento.abono)}</p>}
                  {s.pago.nota && <p className="text-slate-600">{s.pago.nota}</p>}
                  {s.pago.medio !== 'planilla' && <button className={BTN} disabled={!!trabajando} onClick={hacer('deshacer', () => api(`/solicitudes/${id}/deshacer-pago`, { method: 'POST' }), 'Pago deshecho')}>Deshacer el pago</button>}
                </div>
              ) : s.empresaNueva ? (
                <p className="text-sm text-slate-600">Primero da de alta la empresa en el CRM; después se busca su pago en la cartola.</p>
              ) : s.estado === 'anulada' ? null : (
                <div className="space-y-3 text-sm">
                  {pago?.porPagar?.length > 1 && <p className="text-slate-600">La empresa debe {pago.porPagar.length} contratos ({pesos(pago.total)}). Un abono paga primero los más antiguos.</p>}
                  {pago?.sinCartola && <p className="text-slate-500">No está la cartola de la oficina en Bancos.</p>}
                  {pago?.abonos?.length ? pago.abonos.map((a) => (
                    <div key={a.id} className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 p-2.5">
                      <div>
                        <p className="font-medium">{pesos(a.abono)} · {fechaDia(a.fecha)}</p>
                        <p className="text-slate-500">{a.descripcion}{a.deQuien ? ' · es de esta empresa' : ''}</p>
                        <p className="text-xs text-slate-500">{a.paga ? `Paga ${a.paga} contrato(s): ${pago.porPagar.slice(0, a.paga).map((x) => x.trabajador).join(', ')}` : 'No calza con lo que debe'}</p>
                      </div>
                      <button className={BTN} disabled={!a.paga || !!trabajando}
                        onClick={hacer('pagar', () => api('/pagos', { method: 'POST', body: { ids: pago.porPagar.slice(0, a.paga).map((x) => x.id), movimientoId: a.id } }), (r) => `Pagado: ${r.pagadas} contrato(s)`)}>
                        Es este pago
                      </button>
                    </div>
                  )) : !pago?.sinCartola && <p className="text-slate-500">No hay abonos en la cartola que calcen o que sean de esta empresa.</p>}
                  <div className="flex gap-2">
                    <input className="flex-1 rounded-lg border border-slate-300 px-3 h-9" placeholder="Pagó por otro medio: ¿cómo? (efectivo, Flow…)" value={notaOtro} onChange={(e) => setNotaOtro(e.target.value)} />
                    <button className={BTN} disabled={notaOtro.trim().length < 3 || !!trabajando}
                      onClick={hacer('otro', () => api('/pagos', { method: 'POST', body: { ids: [id], medio: 'otro', nota: notaOtro } }), 'Pago registrado')}>Registrar</button>
                  </div>
                </div>
              )}
            </section>

            {/* LA CLAVE ÚNICA */}
            <section className="rounded-xl border border-[#efe8dd] p-4 text-sm">
              <h3 className="mb-2 flex items-center gap-2 font-semibold"><KeyRound size={17} />Clave Única del representante legal</h3>
              <p className="text-slate-600">
                {s.claveUnica === 'por_confirmar' ? (s.empresaNueva ? 'Vino con la solicitud. Pasa a la ficha cuando des de alta la empresa.' : 'La solicitud trae una clave DISTINTA a la de la ficha: decide si la reemplaza.')
                  : s.claveUnica === 'guardada' ? 'Vino con la solicitud y quedó en la ficha (no había otra).'
                    : s.claveUnica === 'igual' ? 'Vino la misma que ya estaba en la ficha.'
                      : s.claveUnica === 'reemplazada' ? 'Vino una nueva y reemplazó a la de la ficha.'
                        : s.claveUnica === 'descartada' ? 'Vino una distinta y se descartó.'
                          : s.claveFicha?.tiene ? `Está en la ficha${s.claveFicha.desde ? ` desde el ${s.claveFicha.desde}` : ''}.` : 'No tenemos la Clave Única de esta empresa.'}
              </p>
              {esAdmin && (s.claveFicha?.tiene || s.claveEnSolicitud) && (
                <div className="mt-2 space-y-2">
                  {!clave ? <button className={BTN} disabled={!!trabajando} onClick={verLaClave}><Eye size={16} />Ver clave (queda registrado)</button> : (
                    <div className="rounded-lg bg-slate-50 p-3 font-mono text-[13px]">
                      {clave.ficha && <p>Ficha: RUT {clave.ficha.rut || '—'} · {clave.ficha.clave}</p>}
                      {clave.propuesta && <p>Nueva: RUT {clave.propuesta.rut || '—'} · {clave.propuesta.clave}</p>}
                    </div>
                  )}
                  {s.claveUnica === 'por_confirmar' && !s.empresaNueva && (
                    <div className="flex gap-2">
                      <button className={BTN_PRIMARIO} disabled={!!trabajando} onClick={hacer('usar', () => api(`/solicitudes/${id}/clave-unica`, { method: 'POST', body: { accion: 'usar' } }), 'La clave nueva quedó en la ficha')}>Usar la nueva</button>
                      <button className={BTN} disabled={!!trabajando} onClick={hacer('descartar', () => api(`/solicitudes/${id}/clave-unica`, { method: 'POST', body: { accion: 'descartar' } }), 'Clave descartada')}>Mantener la de la ficha</button>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* LOS DATOS */}
            <section className="rounded-xl border border-[#efe8dd] p-4">
              <h3 className="mb-1 font-semibold">El trabajador y el contrato</h3>
              <dl>
                <Fila k="RUT" v={s.trabajadorRut} />
                <Fila k="Nacimiento" v={fechaDia(d.fechaNacimiento)} />
                <Fila k="Sexo · estado civil" v={[d.sexo === 'F' ? 'Femenino' : d.sexo === 'M' ? 'Masculino' : null, d.estadoCivil ? nombreEstadoCivil(d.estadoCivil) : null].filter(Boolean).join(' · ')} />
                <Fila k="Nacionalidad" v={d.nacionalidad} />
                <Fila k="Domicilio" v={[d.direccion, d.comuna].filter(Boolean).join(', ')} />
                <Fila k="Correo · teléfono" v={[d.correo, d.telefono].filter(Boolean).join(' · ')} />
                <Fila k="Salud · AFP" v={[d.salud, d.afp].filter(Boolean).join(' · ')} />
                <Fila k="Contrato" v={d.tipoContrato ? `${nombreTipoContrato(d.tipoContrato)}${d.fechaTermino ? ` hasta el ${fechaDia(d.fechaTermino)}` : ''}${d.obra ? `: ${d.obra}` : ''}` : null} />
                <Fila k="Inicio" v={d.fechaInicio ? fechaDia(d.fechaInicio) : null} />
                <Fila k="Cargo" v={d.cargo} />
                <Fila k="Funciones" v={d.funciones} />
                <Fila k="Lugar de trabajo" v={d.lugarTrabajo} />
                <Fila k="Jornada" v={jornadaEnTexto(d) || d.horario} />
                <Fila k="Sueldo" v={d.sueldo ? `${pesos(d.sueldo)} ${d.tipoSueldo === 'liquido' ? 'líquido' : 'bruto'}` : null} />
                <Fila k="Gratificación" v={d.gratificacion ? nombreGratificacion(d.gratificacion) : null} />
                <Fila k="Colación · movilización" v={d.colacion || d.movilizacion ? `${pesos(d.colacion)} · ${pesos(d.movilizacion)}` : null} />
                <Fila k="Anticipo de quincena" v={d.quincena ? pesos(d.quincena) : null} />
                <Fila k="Bonos y comisiones" v={d.bonos} />
                <Fila k="Otras cláusulas" v={d.clausulas} />
                <Fila k="Cotiza desde" v={d.mesCotizacion} />
              </dl>
            </section>
            <section className="rounded-xl border border-[#efe8dd] p-4">
              <h3 className="mb-1 font-semibold">La empresa</h3>
              <dl>
                <Fila k="Razón social" v={s.empresa} />
                {s.razonSocialEscrita && s.razonSocialEscrita !== s.empresa && <Fila k="Escribió" v={s.razonSocialEscrita} />}
                <Fila k="RUT" v={s.empresaRut} />
                <Fila k="Representante legal" v={s.rutRepresentante} />
                <Fila k="Contacto" v={[s.contacto?.nombre, s.contacto?.correo, s.contacto?.telefono].filter(Boolean).join(' · ')} />
                {s.mismoEnvio?.length > 0 && <Fila k="En el mismo envío" v={s.mismoEnvio.map((x) => x.trabajador).join(', ')} />}
              </dl>
            </section>
            {s.original && (
              <details className="rounded-xl border border-[#efe8dd] p-4 text-sm">
                <summary className="cursor-pointer font-semibold">La fila de la planilla, tal cual</summary>
                <dl className="mt-2">{Object.entries(s.original).map(([k, v]) => <Fila key={k} k={k} v={v} />)}</dl>
              </details>
            )}
            <NuevoEmpleadoModal isOpen={Boolean(ficha)} setIsOpen={(v) => !v && setFicha(null)} empresaId={s.empresaId} inicial={ficha}
              onAddEmpleado={async (t) => {
                setFicha(null);
                if (t?.id) await hacer('vincular', () => api(`/solicitudes/${id}/trabajador`, { method: 'POST', body: { trabajadorId: t.id } }), 'Ficha creada y ligada a la solicitud')();
              }} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// IMPORTAR LA PLANILLA DEL GOOGLE FORM
// ---------------------------------------------------------------------------
function Importar({ abierto, onCerrar, onListo }) {
  const api = usarApi();
  const [texto, setTexto] = useState('');
  const [vista, setVista] = useState(null);
  const [trabajando, setTrabajando] = useState(false);
  const previsualizar = async () => {
    setTrabajando(true);
    try { setVista(await api('/planilla/previsualizar', { method: 'POST', body: { texto } })); } catch (e) { toast({ variant: 'destructive', title: 'No se pudo leer', description: e.message }); } finally { setTrabajando(false); }
  };
  const importar = async () => {
    setTrabajando(true);
    try {
      const r = await api('/planilla/importar', { method: 'POST', body: { texto } });
      toast({ title: `Importadas ${r.importadas} solicitud(es)`, description: r.clavesGuardadas ? `${r.clavesGuardadas} Clave(s) Única(s) quedaron cifradas en la ficha.` : undefined });
      setTexto(''); setVista(null); onListo(); onCerrar();
    } catch (e) { toast({ variant: 'destructive', title: 'No se pudo importar', description: e.message }); } finally { setTrabajando(false); }
  };
  const r = vista?.resumen;
  return (
    <Dialog open={abierto} onOpenChange={(v) => !v && onCerrar()}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Importar la planilla del Google Form</DialogTitle>
          <DialogDescription>En Google Sheets selecciona todo (con la fila de títulos), copia y pega acá. Primero verás lo que se va a importar; nada se guarda hasta que confirmes. Importar dos veces no duplica.</DialogDescription>
        </DialogHeader>
        {!vista ? (
          <>
            <textarea rows={10} className="w-full rounded-lg border border-slate-300 p-3 font-mono text-xs" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="PAGADO	Realizado	Marca temporal	Razon social de la empresa	…" />
            <button className={BTN_PRIMARIO} disabled={texto.trim().length < 20 || trabajando} onClick={previsualizar}>{trabajando && <Loader2 size={16} className="animate-spin" />}Ver lo que se importaría</button>
          </>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              <div className="rounded-lg bg-slate-50 p-3"><p className="text-slate-500">Nuevas</p><p className="text-xl font-semibold">{r.nuevas}</p>{r.yaImportadas ? <p className="text-xs text-slate-500">{r.yaImportadas} ya estaban</p> : null}</div>
              <div className="rounded-lg bg-slate-50 p-3"><p className="text-slate-500">Empresa en el CRM</p><p className="text-xl font-semibold">{r.enCrm}</p><p className="text-xs text-slate-500">{r.sinCrm} sin CRM (quedan por dar de alta)</p></div>
              <div className="rounded-lg bg-slate-50 p-3"><p className="text-slate-500">Pagadas · realizadas</p><p className="text-xl font-semibold">{r.pagadas} · {r.realizadas}</p></div>
              <div className="rounded-lg bg-slate-50 p-3"><p className="text-slate-500">Claves Únicas</p><p className="text-sm">{r.claves.guardar} a la ficha · {r.claves.iguales} iguales · {r.claves.porConfirmar} por confirmar</p></div>
            </div>
            {r.conAvisos > 0 && <p className="text-sm text-amber-800">{r.conAvisos} fila(s) con avisos (RUT inválido, sueldo en miles, sin fecha): se importan igual y quedan marcadas.</p>}
            <div className="max-h-[45vh] overflow-auto rounded-lg border border-[#efe8dd]">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-50 text-left text-slate-500"><tr><th className="p-2">Fila</th><th className="p-2">Fecha</th><th className="p-2">Empresa</th><th className="p-2">Trabajador</th><th className="p-2">Pagado</th><th className="p-2">Realizado</th><th className="p-2">Clave</th><th className="p-2">Avisos</th></tr></thead>
                <tbody>
                  {vista.filas.map((f) => (
                    <tr key={f.n} className={`border-t border-slate-100 ${f.yaImportada ? 'opacity-40' : ''}`}>
                      <td className="p-2">{f.n}</td><td className="p-2 whitespace-nowrap">{f.enviadoAt ? f.enviadoAt.slice(0, 10).split('-').reverse().join('-') : '—'}</td>
                      <td className="p-2">{f.empresa}{!f.enCrm && <span className="ml-1 rounded bg-amber-100 px-1 text-amber-800">sin CRM</span>}</td>
                      <td className="p-2">{f.trabajador}</td><td className="p-2">{f.pagado === true ? 'Sí' : f.pagado === false ? 'No' : '—'}</td>
                      <td className="p-2">{f.realizado === true ? 'Sí' : f.realizado === false ? 'No' : '—'}</td>
                      <td className="p-2">{{ guardada: 'a la ficha', igual: 'igual', por_confirmar: 'por confirmar', no: '—' }[f.claveUnica]}</td>
                      <td className="p-2 text-amber-800">{f.yaImportada ? 'ya importada' : f.avisos.join(' · ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex gap-2">
              <button className={BTN} onClick={() => setVista(null)}>Volver</button>
              <button className={BTN_PRIMARIO} disabled={!r.nuevas || trabajando} onClick={importar}>{trabajando && <Loader2 size={16} className="animate-spin" />}Importar {r.nuevas} solicitud(es)</button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
export default function SolicitudesContrato() {
  const { user } = useAuth();
  const api = usarApi();
  const esAdmin = user?.rol === 'Administrador';
  const [filtro, setFiltro] = useState('abiertas');
  const [q, setQ] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const [abierta, setAbierta] = useState(null);
  const [importando, setImportando] = useState(false);
  const [buscandoPagos, setBuscandoPagos] = useState(false);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['contratos-solicitudes', filtro, busqueda],
    queryFn: async () => api(`/solicitudes?filtro=${filtro}&q=${encodeURIComponent(busqueda)}`),
    enabled: Boolean(user?.sessionId),
  });
  const r = data?.resumen;
  const enlace = useMemo(() => `${window.location.origin}/formulario-contrato`, []);

  const copiarEnlace = async () => {
    try { await navigator.clipboard.writeText(enlace); toast({ title: 'Link copiado', description: enlace }); } catch { toast({ title: enlace }); }
  };
  const buscarPagos = async () => {
    setBuscandoPagos(true);
    try {
      const x = await api('/pagos/conciliar', { method: 'POST' });
      toast({
        title: x.pagadas?.length ? `${x.pagadas.reduce((s, p) => s + p.pagadas, 0)} contrato(s) quedaron pagados` : 'No hay pagos nuevos que calcen sin duda',
        description: x.dudosas ? `${x.dudosas} abono(s) con duda: revísalos en cada solicitud.` : x.sinCartola ? 'No está la cartola de la oficina en Bancos.' : undefined,
      });
      refetch();
    } catch (e) { toast({ variant: 'destructive', title: 'No se pudo', description: e.message }); } finally { setBuscandoPagos(false); }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-slate-900">Solicitudes de contrato de trabajo</h3>
          <p className="text-sm text-slate-500">Lo que piden los clientes en el formulario. {pesos(11900)} por trabajador (con IVA).</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className={BTN} onClick={copiarEnlace}><Link2 size={16} />Copiar link del formulario</button>
          <button className={BTN} disabled={buscandoPagos} onClick={buscarPagos}>{buscandoPagos ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}Buscar pagos en la cartola</button>
          {esAdmin && <button className={BTN} onClick={() => setImportando(true)}><Upload size={16} />Importar planilla</button>}
        </div>
      </div>

      {r && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            ['abiertas', 'Por hacer', r.abiertas, null],
            ['por_pagar', 'Por pagar', r.porPagar, pesos(r.montoPorPagar)],
            ['nuevas', 'Empresas nuevas', r.nuevas, 'por dar de alta'],
            ['clave', 'Clave por confirmar', r.clave, null],
          ].map(([f, l, n, sub]) => (
            <button key={f} onClick={() => setFiltro(f)} className={`rounded-xl border p-4 text-left ${filtro === f ? 'border-purple-400 bg-purple-50' : 'border-[#efe8dd] bg-white hover:bg-slate-50'}`}>
              <p className="text-xs text-slate-500">{l}</p><p className="text-2xl font-semibold text-slate-900">{n}</p>{sub && <p className="text-xs text-slate-500">{sub}</p>}
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5">
          {FILTROS.map(([f, l]) => (
            <button key={f} onClick={() => setFiltro(f)} className={`rounded-full px-3 h-8 text-sm ${filtro === f ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 border border-[#efe8dd] hover:bg-slate-50'}`}>{l}</button>
          ))}
        </div>
        <form className="ml-auto flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); setBusqueda(q); }}>
          <div className="relative">
            <Search size={15} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input className="h-9 w-64 rounded-lg border border-[#efe8dd] pl-8 pr-3 text-sm" placeholder="Trabajador, empresa o RUT" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </form>
      </div>

      <div className="overflow-x-auto rounded-xl border border-[#efe8dd] bg-white">
        {isLoading ? <div className="flex justify-center py-16"><Loader2 className="animate-spin text-slate-400" /></div> : !data?.solicitudes?.length ? (
          <div className="flex flex-col items-center py-16 text-slate-400">
            <FileSpreadsheet className="mb-3 h-12 w-12 opacity-30" />
            <p className="text-sm">No hay solicitudes en esta vista.</p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="p-3">Enviada</th><th className="p-3">Empresa</th><th className="p-3">Trabajador</th><th className="p-3">Cargo · contrato</th><th className="p-3">Inicio</th><th className="p-3">Pago</th><th className="p-3">Estado</th></tr>
            </thead>
            <tbody>
              {data.solicitudes.map((s) => (
                <tr key={s.id} onClick={() => setAbierta(s.id)} className="cursor-pointer border-t border-slate-100 hover:bg-purple-50/40">
                  <td className="p-3 whitespace-nowrap text-slate-600">{fecha(s.enviadoAt)}</td>
                  <td className="p-3">
                    <span className="text-slate-900">{s.empresa}</span>
                    {s.empresaNueva && <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-800">nueva</span>}
                    {s.claveUnica === 'por_confirmar' && <span className="ml-1.5 rounded bg-violet-100 px-1.5 py-0.5 text-[11px] text-violet-800">clave</span>}
                  </td>
                  <td className="p-3 font-medium text-slate-900">{s.trabajador}{s.avisos.length > 0 && <span title={s.avisos.join('\n')} className="ml-1 text-amber-600">⚠</span>}</td>
                  <td className="p-3 text-slate-600">{[s.cargo, s.tipoContrato ? nombreTipoContrato(s.tipoContrato) : null].filter(Boolean).join(' · ') || '—'}</td>
                  <td className="p-3 whitespace-nowrap text-slate-600">{fechaDia(s.fechaInicio)}</td>
                  <td className="p-3 whitespace-nowrap">{s.pagado
                    ? <span className="inline-flex items-center gap-1 text-emerald-700"><CheckCircle2 size={15} />Pagado</span>
                    : s.estado === 'anulada' ? <span className="text-slate-400">—</span>
                      : <span className="inline-flex items-center gap-1 text-amber-700"><CircleDashed size={15} />{pesos(s.total)}</span>}</td>
                  <td className="p-3 whitespace-nowrap">{s.estado === 'realizada' ? <span className="text-emerald-700">Realizada</span> : s.estado === 'anulada' ? <span className="text-slate-400">Anulada</span> : <span className="text-slate-700">Por hacer</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {abierta && <Detalle key={abierta} id={abierta} onCerrar={() => setAbierta(null)} onCambio={refetch} esAdmin={esAdmin} />}
      {esAdmin && <Importar abierto={importando} onCerrar={() => setImportando(false)} onListo={refetch} />}
    </div>
  );
}
