// =====================================================================
// OFICINA VIRTUAL · CONTRATOS DEL EQUIPO (RENOVACIONES) · 14-11-2026
// ---------------------------------------------------------------------
// «Seleccionar una empresa y del contrato que ya tenemos poder editarlo…
// que me salga una visual de cómo debería quedar el contrato a mi izquierda
// para ver cómo vamos viviendo el contrato al mismo tiempo y hacer las
// mejoras o cambios que el cliente necesite, y cuando estemos ok hacer la
// información en MiGrup» (Felipe). «No tan wow, pero que se vea bien y
// ordenado».
//
// A la izquierda, el contrato tal como va a salir: desde el 17-11-2026 es el
// PDF real (logo, pie, páginas y marca de agua de prueba), regenerado
// mientras se escribe; lo que falta va entre corchetes. A la derecha, el formulario en cuatro pasos. Se editan
// datos, plazo, precio, fechas y «acuerdos especiales»; las cláusulas de
// Matías no. Enviar = el cliente recibe el contrato y el enlace de pago, y
// va a firma en MiGrup. Servidor: src/services/ov/contratosEquipo.js.
// =====================================================================
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useEmpresaDeArriba } from '@/hooks/useEmpresaDeArriba';
import AvisoEmpresaDeArriba from '@/components/ui/AvisoEmpresaDeArriba';
import {
  ArrowLeft, Building2, CalendarDays, Check, CheckCircle2, CircleDashed, Download, FilePlus2, FileSignature, Loader2,
  Pencil, RefreshCw, Search, Send, Trash2, AlertTriangle,
} from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { toast } from '@/components/ui/use-toast';
import { ovAdmin, descargarBlob } from '@/services/ovApi';
import { nombreArchivoContrato, nombreDelCliente } from '@/lib/ovNombreArchivo';
import { BTN, inputCls } from '@/components/admin/AdminUI';
import { armarContrato } from '@/lib/ovContrato';
import { PLANES_OV, planOv, finDeVigencia, pesos, conPrecioPactado } from '@/lib/ovSolicitud';
import { buscarComuna, COMUNAS } from '@/lib/comunasChile';
import { hoyChile } from '@/lib/hoyChile';
import { SelectorGiros } from '@/components/oficinaVirtual/publico/FormularioDatosOv';
import { EstadoOv, fechaCorta, fechaHora, Vacio } from './comunesOv';
import DetalleSolicitudOv from './DetalleSolicitudOv';

const MAX_ACUERDOS = 4000;
const DATOS_VACIOS = {
  tipoCliente: 'empresa', razonSocial: '', rutEmpresa: '', repNombre: '', repRut: '', repDireccion: '', repComuna: '',
  repCorreo: '', repTelefono: '', actividades: [], operacion: '',
};

// ---------------------------------------------------------------------------
// La lista
// ---------------------------------------------------------------------------
export default function ContratosOv() {
  const { user } = useAuth();
  const sid = user?.sessionId;
  // Marcar pagado sin Flow (transferencia) es solo de administrador (17-11-2026).
  const esAdmin = user?.rol === 'Administrador';
  const [pestana, setPestana] = useState('renovar');
  const [listaToda, setLista] = useState(null);
  const [vencTodo, setVenc] = useState(null);
  // LA EMPRESA DE ARRIBA MANDA (10-12-2026): con un cliente elegido arriba,
  // solo sus contratos y su vencimiento. Ver src/hooks/useEmpresaDeArriba.js.
  const alcanceArriba = useEmpresaDeArriba();
  const { empresaFiltro } = alcanceArriba;
  const lista = useMemo(() => (listaToda && empresaFiltro ? listaToda.filter((c) => c.empresaId === empresaFiltro) : listaToda), [listaToda, empresaFiltro]);
  const venc = useMemo(() => {
    if (!vencTodo || !empresaFiltro) return vencTodo;
    const l = (vencTodo.lista || []).filter((x) => x.empresaId === empresaFiltro);
    const cuenta = (e) => l.filter((x) => x.estado === e).length;
    return { ...vencTodo, lista: l, resumen: { vencidos: cuenta('vencido'), porVencer: cuenta('por_vencer'), sinFecha: cuenta('sin_fecha'), total: l.length } };
  }, [vencTodo, empresaFiltro]);
  // null = la lista; { id } un contrato guardado; { empresa } uno nuevo (con la empresa ya elegida si viene de «Renovar»).
  const [abierto, setAbierto] = useState(null);
  // EL EXPEDIENTE DE UN CONTRATO DEL EQUIPO · 11-12-2026. Solicitudes muestra
  // solo la venta web, así que un contrato del equipo con la firma o la factura
  // fallida (OV-2026-2509) no tenía dónde verse ni cómo reintentarse.
  const [expediente, setExpediente] = useState(null);
  const cargar = useCallback(async () => {
    try { setLista((await ovAdmin.contratos(sid)).contratos); }
    catch (e) { toast({ variant: 'destructive', title: 'No se pudieron cargar los contratos', description: e.message }); setLista([]); }
    try { setVenc(await ovAdmin.vencimientos(sid)); }
    catch (e) { toast({ variant: 'destructive', title: 'No se pudieron calcular los vencimientos', description: e.message }); setVenc({ lista: [], resumen: {} }); }
  }, [sid]);
  useEffect(() => { if (!abierto) cargar(); }, [cargar, abierto]);

  if (abierto) {
    return <EditorContrato sid={sid} esAdmin={esAdmin} id={abierto.id || null} empresaInicial={abierto.empresa || null}
      onVolver={() => setAbierto(null)} onGuardado={(id) => setAbierto({ id })} />;
  }

  const r = venc?.resumen || {};
  const alerta = (r.vencidos || 0) + (r.porVencer || 0);
  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#efe8dd] bg-white px-4 py-3">
        <div className="flex gap-1 rounded-lg bg-[#f4f1ec] p-1">
          {[['renovar', 'Por renovar', alerta], ['contratos', 'Contratos hechos', null]].map(([v, t, n]) => (
            <button key={v} type="button" onClick={() => setPestana(v)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] ${pestana === v ? 'bg-white font-medium text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>
              {t}{n ? <span className="rounded-full bg-rose-500 px-1.5 text-[11px] font-semibold text-white">{n}</span> : null}
            </button>
          ))}
        </div>
        <button type="button" onClick={() => setAbierto({ empresa: null })} className={BTN.guardar}><FilePlus2 size={14} /> Nuevo contrato o renovación</button>
      </div>
      <AvisoEmpresaDeArriba alcance={alcanceArriba} />
      {pestana === 'renovar' ? <PorRenovar venc={venc} onRenovar={(x) => (x.renovacionEnCurso ? setAbierto({ id: x.renovacionEnCurso.id }) : setAbierto({ empresa: { id: x.empresaId, razonSocial: x.razonSocial } }))} />
        : (
      <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-[#efe8dd] bg-white">
        {lista === null ? <p className="flex items-center justify-center gap-2 py-12 text-[13px] text-slate-400"><Loader2 size={14} className="animate-spin" /> Cargando…</p>
          : !lista.length ? <Vacio>Todavía no hay contratos hechos por el equipo. Empieza con «Nuevo contrato o renovación».</Vacio>
            : (
              <table className="w-full text-[13px]">
                <thead className="sticky top-0 bg-[#faf7f2] text-left text-[12px] text-slate-500">
                  <tr>{['Código', 'Empresa', 'Tipo', 'Plan y valor', 'Vigencia', 'Estado', 'Avance', 'Preparado', ''].map((h, i) => <th key={i} className="px-3 py-2 font-medium">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {lista.map((c) => (
                    <tr key={c.id} onClick={() => setAbierto({ id: c.id })} className="cursor-pointer border-t border-[#f3eee6] hover:bg-[#fbf9f5]">
                      <td className="px-3 py-2.5 font-mono text-[12px] text-slate-700">{c.codigo}</td>
                      <td className="px-3 py-2.5 font-medium text-slate-800">{c.razonSocial || '—'}</td>
                      <td className="px-3 py-2.5"><Motivo motivo={c.motivo} /></td>
                      <td className="px-3 py-2.5 text-slate-700">{c.plan} · {pesos(c.monto)}{c.precioPactado && <span className="ml-1 text-[11px] text-amber-700">pactado</span>}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">{fechaCorta(c.inicio)} – {fechaCorta(c.fin)}</td>
                      <td className="px-3 py-2.5">{c.editable ? <span className="inline-flex items-center gap-1.5 text-[12px] text-slate-600"><span className="h-2 w-2 rounded-full bg-slate-300" />Borrador</span> : <EstadoOv estado={c.estado} />}</td>
                      <td className="px-3 py-2.5"><Avance pagado={c.pagado} firmado={c.firmado} entregado={c.entregado} borrador={c.editable} /></td>
                      <td className="px-3 py-2.5 text-[12px] text-slate-500">{c.preparadoPor || '—'}<br />{fechaHora(c.creado)}</td>
                      <td className="px-3 py-2.5 text-right">
                        {!c.editable && (
                          <button type="button" onClick={(e) => { e.stopPropagation(); setExpediente(c.id); }}
                            title="Historial, firma en MiGrup, factura y sus acciones"
                            className={c.migrup === 'error' ? BTN.primario : BTN.secundario}>
                            {c.migrup === 'error' && <AlertTriangle size={13} />} Expediente
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
      </div>
        )}
      {expediente && <DetalleSolicitudOv id={expediente} onCerrar={() => setExpediente(null)} onCambio={cargar} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Por renovar: cada cliente con oficina virtual, su plan y cuándo vence
// ---------------------------------------------------------------------------
const ESTADO_VENCE = {
  vencido: (d) => ({ texto: `Vencido hace ${Math.abs(d)} día${Math.abs(d) === 1 ? '' : 's'}`, clase: 'bg-rose-50 text-rose-700 ring-rose-200' }),
  por_vencer: (d) => ({ texto: d === 0 ? 'Vence hoy' : `Vence en ${d} día${d === 1 ? '' : 's'}`, clase: 'bg-amber-50 text-amber-800 ring-amber-200' }),
  vigente: (d) => ({ texto: `Vigente · ${d} días`, clase: 'bg-emerald-50 text-emerald-700 ring-emerald-200' }),
  sin_fecha: () => ({ texto: 'Sin fecha', clase: 'bg-slate-100 text-slate-600 ring-slate-200' }),
  mensual: () => ({ texto: 'Mensual: no vence', clase: 'bg-slate-50 text-slate-500 ring-slate-200' }),
};
const PERIODO = { anual: 'anual', trienal: 'cada 3 años', quinquenal: 'cada 5 años', mensual: 'mensual' };

function PorRenovar({ venc, onRenovar }) {
  if (!venc) return <div className="flex-1 rounded-xl border border-[#efe8dd] bg-white"><p className="flex items-center justify-center gap-2 py-12 text-[13px] text-slate-400"><Loader2 size={14} className="animate-spin" /> Calculando vencimientos…</p></div>;
  const r = venc.resumen || {};
  const hayEstimadas = venc.lista.some((x) => x.fuente?.tipo === 'factura');
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[['Vencidos', r.vencidos, 'text-rose-700'], [`Vencen en ${venc.diasAviso || 60} días`, r.porVencer, 'text-amber-700'], ['Sin fecha', r.sinFecha, 'text-slate-700'], ['Con oficina virtual', r.total, 'text-slate-900']].map(([t, n, c]) => (
          <div key={t} className="rounded-xl border border-[#efe8dd] bg-white px-4 py-2.5">
            <p className="text-[12px] text-slate-500">{t}</p>
            <p className={`text-[22px] font-semibold leading-tight ${c}`}>{n ?? 0}</p>
          </div>
        ))}
      </div>
      {hayEstimadas && (
        <p className="flex items-start gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
          <AlertTriangle size={13} className="mt-px shrink-0" />
          Los clientes con contrato en Word (MiGrup) no tienen la fecha de término en el sistema: se estima con su última factura del plan.
          Revísala contra el contrato antes de renovar. Desde que se renuevan aquí, la fecha queda exacta.
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-[#efe8dd] bg-white">
        {!venc.lista.length ? <Vacio>No hay clientes con un plan de oficina virtual vigente en el CRM.</Vacio> : (
          <table className="w-full text-[13px]">
            <thead className="sticky top-0 bg-[#faf7f2] text-left text-[12px] text-slate-500">
              <tr>{['Empresa', 'Plan que tiene', 'Vence', 'Estado', ''].map((h, i) => <th key={i} className="px-3 py-2 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody>
              {venc.lista.map((x) => {
                const e = (ESTADO_VENCE[x.estado] || ESTADO_VENCE.sin_fecha)(x.dias);
                return (
                  <tr key={`${x.empresaId}-${x.plan}`} className="border-t border-[#f3eee6] align-top">
                    <td className="px-3 py-2.5">
                      <span className="font-medium text-slate-800">{x.razonSocial}</span>
                      {!x.clienteActivo && <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-px text-[11px] text-slate-500">cliente de baja</span>}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">
                      {x.plan}
                      <span className="block text-[12px] text-slate-500">{pesos(x.precio)} + IVA · {PERIODO[x.periodicidad] || x.periodicidad}{x.pactado ? ' · precio pactado' : ''}</span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="whitespace-nowrap text-slate-800">{x.vence ? fechaCorta(x.vence) : '—'}</span>
                      {x.fuente?.tipo === 'factura' && <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-px text-[11px] text-amber-800">estimada</span>}
                      <span className="block text-[11.5px] text-slate-400">{x.fuente?.texto}</span>
                    </td>
                    <td className="px-3 py-2.5"><span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[12px] ring-1 ${e.clase}`}>{e.texto}</span></td>
                    <td className="px-3 py-2.5 text-right">
                      {x.estado !== 'mensual' && (x.renovacionEnCurso
                        ? <button type="button" onClick={() => onRenovar(x)} className={BTN.secundario}>Ver {x.renovacionEnCurso.codigo}</button>
                        : <button type="button" onClick={() => onRenovar(x)} className={x.estado === 'vencido' || x.estado === 'por_vencer' ? BTN.guardar : BTN.secundario}><RefreshCw size={13} /> Renovar</button>)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

const Motivo = ({ motivo }) => (
  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${motivo === 'renovacion' ? 'bg-sky-50 text-sky-700' : 'bg-emerald-50 text-emerald-700'}`}>
    {motivo === 'renovacion' ? 'Renovación' : 'Nuevo'}
  </span>
);

function Avance({ pagado, firmado, entregado, borrador }) {
  if (borrador) return <span className="text-[12px] text-slate-400">Sin enviar</span>;
  const paso = (ok, texto) => (
    <span className={`inline-flex items-center gap-1 text-[12px] ${ok ? 'text-emerald-700' : 'text-slate-400'}`}>
      {ok ? <CheckCircle2 size={13} /> : <CircleDashed size={13} />}{texto}
    </span>
  );
  return <span className="flex flex-wrap gap-x-2.5 gap-y-0.5">{paso(pagado, 'Pagado')}{paso(firmado, 'Firmado')}{paso(entregado, 'Entregado')}</span>;
}

// ---------------------------------------------------------------------------
// El editor
// ---------------------------------------------------------------------------
function EditorContrato({ sid, esAdmin = false, id, empresaInicial = null, onVolver, onGuardado }) {
  const hoy = hoyChile();
  const [cargando, setCargando] = useState(Boolean(id));
  const [guardado, setGuardado] = useState(null);     // lo que devolvió el servidor
  const [empresa, setEmpresa] = useState(null);       // { id, razonSocial, rut }
  const [contexto, setContexto] = useState(null);     // origen de los datos, planes y contrato anterior
  const [motivo, setMotivo] = useState('renovacion');
  const [meses, setMeses] = useState(12);
  const [precio, setPrecio] = useState('');
  const [inicio, setInicio] = useState(hoy);
  const [acuerdos, setAcuerdos] = useState('');
  // Contrato con poder (16-11-2026): si contrata la tramitación de la patente.
  const [conPoder, setConPoder] = useState(false);
  const [datos, setDatos] = useState(DATOS_VACIOS);
  const [errores, setErrores] = useState({});
  const [ocupado, setOcupado] = useState(null);       // 'guardar' | 'enviar' | 'reenviar' | 'descartar'
  const [cambios, setCambios] = useState(false);
  const [confirmarEnvio, setConfirmarEnvio] = useState(false);
  // ¿Cómo paga? «por_pagar» = enlace de Flow; «pagado» = ya transfirió (17-11-2026).
  const [pagoModo, setPagoModo] = useState('por_pagar');
  const [fechaPago, setFechaPago] = useState(hoy);
  const [notaPago, setNotaPago] = useState('');

  // CORREGIR UN CONTRATO ENVIADO sin la firma del cliente (04-12-2026).
  const [corrigiendo, setCorrigiendo] = useState(false);
  const [anuladoEnMigrup, setAnuladoEnMigrup] = useState(false);
  const [pedirMigrup, setPedirMigrup] = useState(null);       // el motivo, si hay que confirmar a mano
  // Cambiar lo facturado = nota de crédito + factura nueva en el mismo guardado (11-12-2026).
  const [confirmarNC, setConfirmarNC] = useState(false);
  const [pedirRevisarSii, setPedirRevisarSii] = useState(false);
  const [revisadoSii, setRevisadoSii] = useState(false);
  const editable = !guardado || guardado.editable || corrigiendo;
  // Pagado con factura vigente: precio, plazo y RUT son los de la factura. Un
  // administrador puede cambiarlos: al guardar se anula con nota de crédito.
  const fijoPorFactura = corrigiendo && Boolean(guardado?.pagado) && !guardado?.facturaAnulada;
  const conFactura = fijoPorFactura && Boolean(guardado?.docFolio);
  const bloqueadoPorFactura = fijoPorFactura && !(conFactura && esAdmin);

  const aplicarGuardado = (c) => {
    setGuardado(c);
    setMotivo(c.motivo || 'renovacion'); setMeses(c.meses); setPrecio(c.precioNeto ? String(c.precioNeto) : '');
    setInicio(c.inicio || hoy); setAcuerdos(c.acuerdos || ''); setConPoder(Boolean(c.conPoder));
    if (c.datos) setDatos({ ...DATOS_VACIOS, ...c.datos });
    setCambios(false);
  };

  const empezarCorreccion = () => {
    // Conserva su inicio: nuevo o renovación pueden partir en el pasado, hasta
    // un año (16-12-2026, caso FERNANDO FERRUZOLA OV-2026-2837).
    setCorrigiendo(true); setErrores({}); setAnuladoEnMigrup(false); setPedirMigrup(null);
  };
  const limpiarNC = () => { setConfirmarNC(false); setPedirRevisarSii(false); setRevisadoSii(false); };
  const dejarCorreccion = () => { setCorrigiendo(false); limpiarNC(); setErrores({}); aplicarGuardado(guardado); };

  useEffect(() => {
    if (!id) return;
    let vivo = true;
    setContexto(null);
    (async () => {
      try {
        const { contrato } = await ovAdmin.contrato(sid, id);
        if (!vivo) return;
        aplicarGuardado(contrato);
        if (contrato.empresaId) setEmpresa({ id: contrato.empresaId, razonSocial: contrato.datos?.razonSocial || '' });
      } catch (e) { toast({ variant: 'destructive', title: 'No se pudo abrir el contrato', description: e.message }); onVolver(); }
      finally { if (vivo) setCargando(false); }
    })();
    return () => { vivo = false; };
  }, [id, sid]);   // eslint-disable-line react-hooks/exhaustive-deps

  // Desde «Renovar»: la empresa ya viene elegida.
  useEffect(() => { if (!id && empresaInicial?.id) elegirEmpresa(empresaInicial); }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  const elegirEmpresa = async (e) => {
    setEmpresa(e); setOcupado('empresa');
    try {
      const p = await ovAdmin.prepararContrato(sid, e.id);
      setContexto(p);
      setDatos({ ...DATOS_VACIOS, ...p.datos, actividades: p.datos.actividades || [] });
      setMotivo(p.sugerido.motivo); setMeses(p.sugerido.meses); setInicio(p.sugerido.inicio); setPrecio(''); setConPoder(Boolean(p.sugerido.conPoder));
      setErrores({}); setCambios(true);
    } catch (x) { toast({ variant: 'destructive', title: 'No se pudieron leer los datos de la empresa', description: x.message }); }
    finally { setOcupado(null); }
  };

  const cambiar = (k) => (v) => { setDatos((d) => ({ ...d, [k]: v?.target ? v.target.value : v })); setCambios(true); setErrores((e) => ({ ...e, [k]: undefined })); };
  const marcar = (fn) => (v) => { fn(v?.target ? v.target.value : v); setCambios(true); };

  // El contrato, en vivo. La misma plantilla del PDF, sin lanzar si falta algo.
  const planLista = planOv(meses) || PLANES_OV[0];
  const precioNum = Math.round(Number(String(precio).replace(/[^\d]/g, ''))) || null;
  const plan = conPrecioPactado(planLista, precioNum);
  const fin = /^\d{4}-\d{2}-\d{2}$/.test(inicio) ? finDeVigencia(inicio, meses) : '';
  // Lo que cambió respecto de la factura vigente (lo mismo que revisa el servidor).
  const soloRut = (r) => String(r || '').replace(/[^0-9kK]/g, '').toUpperCase();
  const cambiosFactura = conFactura ? [
    plan.total !== Number(guardado.monto) && 'el precio',
    meses !== guardado.meses && 'el plazo',
    soloRut(datos.rutEmpresa) !== soloRut(guardado.datos?.rutEmpresa) && 'el RUT',
    (datos.tipoCliente !== guardado.datos?.tipoCliente || (datos.categoriaSii || null) !== (guardado.datos?.categoriaSii || null)) && 'el tipo de cliente',
  ].filter(Boolean) : [];
  const cambiaFactura = cambiosFactura.length > 0;
  // La empresa ya tiene un contrato enviado y sin firmar: se corrige ese (11-12-2026).
  const otroVivo = !guardado && Boolean(contexto?.contratoVivo);
  const entradaVista = useMemo(() => {
    const comuna = buscarComuna(datos.repComuna);
    return {
      ...datos, repComuna: comuna?.comuna || datos.repComuna, repRegion: comuna?.region || '',
      meses, precioNeto: precioNum, acuerdos, conPoder, folio: guardado?.codigo || '',
      fechaContrato: hoy, inicioVigencia: inicio, finVigencia: fin,
    };
  }, [datos, meses, precioNum, acuerdos, conPoder, guardado?.codigo, hoy, inicio, fin]);
  // Lo que falta para enviar sale de la plantilla; lo que se VE es el PDF real.
  const vista = useMemo(() => { try { return armarContrato(entradaVista, { tolerante: true }); } catch { return null; } }, [entradaVista]);
  // Sin esperar la empresa: la vista se ve apenas se empieza a escribir.
  const pdfVista = usePdfVista(sid, entradaVista);

  const cuerpo = () => ({
    empresaId: empresa?.id, motivo, meses, precioNeto: precioNum, inicio, acuerdos, conPoder,
    datos: { ...datos, actividades: (datos.actividades || []).map((a) => ({ codigo: a.codigo })) },
  });

  const guardar = async () => {
    if (!empresa?.id) { toast({ variant: 'destructive', title: 'Elige primero la empresa' }); return null; }
    setOcupado('guardar');
    try {
      const { contrato } = await ovAdmin.guardarContrato(sid, guardado?.id || null, cuerpo());
      aplicarGuardado(contrato); setErrores({});
      toast({ title: `Contrato ${contrato.codigo} guardado`, description: 'El PDF quedó listo. Revísalo y, cuando esté ok, envíalo.' });
      if (!guardado?.id) onGuardado(contrato.id);
      return contrato;
    } catch (e) {
      setErrores(e.datos?.errores || {});
      toast({ variant: 'destructive', title: e.datos?.errores ? 'Revisa los datos marcados' : 'No se pudo guardar', description: e.datos?.errores ? Object.values(e.datos.errores)[0] : e.message });
      return null;
    } finally { setOcupado(null); }
  };

  const enviar = async () => {
    setConfirmarEnvio(false);
    let c = guardado;
    if (cambios || !c) c = await guardar();
    if (!c) return;
    setOcupado('enviar');
    try {
      const yaPagado = pagoModo === 'pagado';
      const r = await ovAdmin.enviarContrato(sid, c.id, yaPagado ? { yaPagado: true, fecha: fechaPago, nota: notaPago } : null);
      aplicarGuardado(r.contrato);
      const quien = c.datos?.repCorreo || 'el cliente';
      toast({
        title: yaPagado ? 'Enviado · pagado por transferencia' : 'Enviado al cliente',
        description: r.avisos?.length ? r.avisos.join(' ')
          : yaPagado ? `Quedó pagado y ${quien} recibió el contrato (sin enlace de pago). Ya sube a MiGrup para firmar: se ve en el avance.`
            : `${quien} recibió el contrato con el enlace de pago. Cuando pague, el contrato sube solo a MiGrup para firmar.`,
      });
    } catch (e) { toast({ variant: 'destructive', title: 'No se pudo enviar', description: e.message }); }
    finally { setOcupado(null); }
  };

  const guardarCorreccion = async () => {
    const folioAnterior = guardado.docFolio;
    const conNota = cambiaFactura && confirmarNC;
    setOcupado(conNota ? 'anular' : 'corregir');
    try {
      const r = await ovAdmin.corregirContrato(sid, guardado.id, { ...cuerpo(), anuladoEnMigrup, anularFactura: conNota, revisadoSii });
      setCorrigiendo(false); setErrores({}); limpiarNC(); aplicarGuardado(r.contrato);
      const quien = `${r.contrato.datos?.repCorreo || 'El cliente'} recibió el contrato nuevo, que reemplaza al anterior.`;
      const migrup = r.contrato.pagado ? 'Ya está pagado: sube a MiGrup para firmar.' : 'Sube a MiGrup cuando pague.';
      toast({
        title: conNota ? `Factura N° ${folioAnterior} anulada y contrato reenviado` : 'Contrato corregido y reenviado',
        description: [conNota ? 'La factura nueva se está emitiendo, ya pagada.' : null, quien, ...(r.avisos || []), migrup].filter(Boolean).join(' '),
      });
    } catch (e) {
      setErrores(e.datos?.errores || {});
      if (e.datos?.confirmarMigrup) setPedirMigrup(e.message);
      if (e.datos?.revisarSii) { setPedirRevisarSii(true); setRevisadoSii(false); }
      // Si la nota alcanzó a salir y lo que falló fue después, el contrato ya
      // tiene la factura anulada: se recarga para que la pantalla lo muestre.
      if (conNota) ovAdmin.contrato(sid, guardado.id).then(({ contrato }) => setGuardado(contrato)).catch(() => {});
      toast({ variant: 'destructive', title: 'No se reenvió el contrato', description: e.message });
    } finally { setOcupado(null); }
  };

  // Enviado sin pagar y el cliente transfirió después.
  const registrarPago = async ({ fecha, nota }) => {
    setOcupado('pago');
    try {
      const r = await ovAdmin.registrarPagoContrato(sid, guardado.id, { fecha, nota });
      aplicarGuardado(r.contrato);
      toast({ title: 'Pago registrado', description: r.contrato.firmado ? 'Ya estaba firmado: sale la factura, el alta en el CRM y el correo final.' : 'Sale la factura y el contrato sube a MiGrup para firmar. Cuando firme, se cierra solo.' });
      return true;
    } catch (e) { toast({ variant: 'destructive', title: 'No se pudo registrar el pago', description: e.message }); return false; }
    finally { setOcupado(null); }
  };

  const reenviar = async () => {
    setOcupado('reenviar');
    try { const r = await ovAdmin.reenviarContrato(sid, guardado.id); aplicarGuardado(r.contrato); toast({ title: 'Contrato reenviado al cliente' }); }
    catch (e) { toast({ variant: 'destructive', title: 'No se pudo reenviar', description: e.message }); }
    finally { setOcupado(null); }
  };

  const descartar = async () => {
    if (!guardado?.id) { onVolver(); return; }
    setOcupado('descartar');
    try { await ovAdmin.descartarContrato(sid, guardado.id); toast({ title: 'Borrador descartado' }); onVolver(); }
    catch (e) { toast({ variant: 'destructive', title: 'No se pudo descartar', description: e.message }); setOcupado(null); }
  };

  const bajarPdf = async () => {
    const doc = guardado?.documentos?.find((d) => d.tipo === 'firmado') || guardado?.documentos?.find((d) => d.tipo === 'aceptado') || guardado?.documentos?.find((d) => d.tipo === 'borrador');
    if (!doc) return;
    // Con el nombre del cliente (02-12-2026): abierto en otra pestaña el archivo no
    // tenía nombre y después no había cómo saber de quién era.
    const nombre = nombreArchivoContrato({ codigo: guardado?.codigo, cliente: nombreDelCliente(datos) || empresa?.razonSocial, etapa: doc.tipo });
    try { descargarBlob(await ovAdmin.documento(sid, doc.id), nombre); } catch (e) { toast({ variant: 'destructive', title: 'No se pudo descargar el PDF', description: e.message }); }
  };

  // LLEVAR AL CAMPO QUE FALTA (02-12-2026). «No encontré dónde agregar la
  // dirección del representante»: el aviso rojo decía «domicilio» y el campo
  // estaba más abajo, en el paso 3. Ahora cada dato que falta es un enlace.
  const irAlCampo = (k) => {
    const el = document.querySelector(`[data-campo="${k}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.querySelector('input, select, textarea, button')?.focus({ preventScroll: true });
    el.classList.add('ring-2', 'ring-rose-300', 'ring-offset-2', 'rounded-md');
    setTimeout(() => el.classList.remove('ring-2', 'ring-rose-300', 'ring-offset-2', 'rounded-md'), 1800);
  };

  if (cargando) return <p className="flex items-center justify-center gap-2 py-16 text-[13px] text-slate-400"><Loader2 size={14} className="animate-spin" /> Abriendo el contrato…</p>;

  // «giro» y «código de actividad» son el mismo dato en el formulario: se cuentan una vez.
  // Una comuna escrita que no existe deja sin región: se marca como «comuna».
  // El folio lo pone el sistema al guardar: no es algo que falte llenar.
  const faltan = [...new Set((vista?.faltan || []).filter((k) => k !== 'folio').map((k) => (k === 'codigoActividad' ? 'giro' : k === 'repRegion' ? 'repComuna' : k)))];
  const falta = (k) => faltan.includes(k);
  return (
    <div className="flex flex-col gap-3 lg:h-full lg:min-h-0">
      {/* Barra superior */}
      <div className="flex flex-shrink-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-[#efe8dd] bg-white px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <button type="button" onClick={onVolver} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Volver a la lista"><ArrowLeft size={16} /></button>
          <FileSignature size={18} className="shrink-0 text-emerald-600" />
          <div className="min-w-0">
            <p className="truncate text-[14px] font-semibold text-slate-900">
              {motivo === 'renovacion' ? 'Renovación' : 'Contrato nuevo'}{empresa?.razonSocial ? ` · ${empresa.razonSocial}` : ''}
            </p>
            <p className="text-[12px] text-slate-500">
              {guardado ? <>{guardado.codigo} · {corrigiendo ? 'corrigiendo: el cliente todavía tiene la versión anterior' : editable ? (cambios ? 'cambios sin guardar' : 'borrador guardado') : 'enviado al cliente'}</> : 'Sin guardar'}
            </p>
          </div>
          {guardado && !editable && <EstadoOv estado={guardado.estado} />}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {guardado?.documentos?.length > 0 && <button type="button" onClick={bajarPdf} className={BTN.secundario} title="Descarga el PDF con el nombre del cliente"><Download size={13} /> Descargar PDF</button>}
          {corrigiendo ? (
            <>
              <button type="button" onClick={dejarCorreccion} disabled={Boolean(ocupado)} className={BTN.secundario}>Cancelar</button>
              <button type="button" onClick={guardarCorreccion}
                disabled={Boolean(ocupado) || faltan.length > 0 || Boolean(pedirMigrup && !anuladoEnMigrup) || (cambiaFactura && (!esAdmin || !confirmarNC)) || (pedirRevisarSii && !revisadoSii)}
                className={cambiaFactura ? BTN.peligroLleno : BTN.guardar}
                title={faltan.length ? 'Completa los datos que faltan' : cambiaFactura ? `Anula la factura N° ${guardado?.docFolio} con nota de crédito, emite la nueva y reenvía el contrato` : 'Reemplaza el contrato anterior y se lo manda al cliente para firmar'}>
                {['corregir', 'anular'].includes(ocupado) ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}{' '}
                {ocupado === 'anular' ? 'Anulando en el SII y reenviando…' : ocupado === 'corregir' ? 'Revisando MiGrup…' : cambiaFactura ? 'Anular factura y reenviar' : 'Guardar y reenviar'}
              </button>
            </>
          ) : editable ? (
            <>
              {guardado && <button type="button" onClick={descartar} disabled={Boolean(ocupado)} className={BTN.peligro}><Trash2 size={13} /> Descartar</button>}
              <button type="button" onClick={guardar} disabled={Boolean(ocupado) || !empresa || otroVivo} className={BTN.secundario}
                title={otroVivo ? `Ya tiene el ${contexto.contratoVivo.codigo} sin firmar: corrígelo en vez de hacer otro` : undefined}>
                {ocupado === 'guardar' ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Guardar borrador
              </button>
              <button type="button" onClick={() => setConfirmarEnvio(true)} disabled={Boolean(ocupado) || !empresa || faltan.length > 0 || otroVivo} className={BTN.guardar}
                title={faltan.length ? 'Completa los datos que faltan para poder enviar' : 'Le manda al cliente el contrato con el enlace de pago. Cuando pague, sube solo a MiGrup para firmar'}>
                {ocupado === 'enviar' ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Enviar al cliente
              </button>
            </>
          ) : ['aceptada', 'en_firma', 'firmada'].includes(guardado?.estado) && (
            <>
              <button type="button" onClick={reenviar} disabled={Boolean(ocupado)} className={BTN.secundario}>
                {ocupado === 'reenviar' ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Reenviar al cliente
              </button>
              {guardado.corregible && (
                <button type="button" onClick={empezarCorreccion} disabled={Boolean(ocupado)} className={BTN.guardar} title="El cliente todavía no firma: se puede corregir este mismo contrato">
                  <Pencil size={13} /> Corregir contrato
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {confirmarEnvio && (
        <div className="flex flex-shrink-0 flex-col gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-[13px] text-emerald-900">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">El pago de {pesos(plan.total)}:</span>
            {[['por_pagar', 'Por pagar · enlace de Flow'], ['pagado', 'Ya pagó · transferencia']].map(([v, txt]) => (
              <button key={v} type="button" onClick={() => setPagoModo(v)} disabled={v === 'pagado' && !esAdmin}
                title={v === 'pagado' && !esAdmin ? 'Solo un administrador puede marcar un contrato como pagado sin Flow' : undefined}
                className={`rounded-lg border px-3 py-1.5 text-[13px] disabled:cursor-not-allowed disabled:opacity-50 ${pagoModo === v ? 'border-emerald-600 bg-white font-medium text-emerald-800 shadow-sm' : 'border-emerald-200 text-emerald-900 hover:bg-white/60'}`}>{txt}</button>
            ))}
          </div>
          {pagoModo === 'pagado' && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[160px_1fr]">
              <Campo etiqueta="Fecha de la transferencia">
                <input type="date" value={fechaPago} max={hoy} onChange={(e) => setFechaPago(e.target.value)} className={inputCls} />
              </Campo>
              <Campo etiqueta="Nota (opcional)" ayuda="Banco, N° de operación o quién la hizo. Queda en el historial y en el cobro.">
                <input value={notaPago} onChange={(e) => setNotaPago(e.target.value)} maxLength={300} placeholder="Ej.: BCI, operación 123456" className={inputCls} />
              </Campo>
            </div>
          )}
          <p>
            {pagoModo === 'pagado'
              ? <>Queda <strong>pagado por transferencia</strong>: <strong>{datos.repCorreo || 'el cliente'}</strong> recibe el contrato <strong>sin enlace de pago</strong>, sale la factura y el contrato sube a <strong>MiGrup</strong> para firmar (Matías firma con su certificado y al cliente le llega el correo de MiGrup). Al firmar, el alta en el CRM y el correo final salen solos.</>
              : <><strong>{datos.repCorreo || 'El cliente'}</strong> recibe el contrato con el enlace para pagar <strong>{pesos(plan.total)}</strong>. <strong>Primero el pago:</strong> cuando pague, el contrato sube solo a <strong>MiGrup</strong> para firmar. Mientras no pague, corregirlo no deja nada que anular en MiGrup.</>}
            {' '}Mientras el cliente no firme, se puede corregir.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setConfirmarEnvio(false)} className={BTN.secundario}>Volver</button>
            <button type="button" onClick={enviar} disabled={pagoModo === 'pagado' && !fechaPago} className={BTN.guardar}><Send size={13} /> Sí, enviar</button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1.1fr)_minmax(360px,0.9fr)]">
        {/* IZQUIERDA · el contrato en vivo */}
        <VistaContrato vista={vista} faltan={faltan} pdf={pdfVista} onIr={irAlCampo} />

        {/* DERECHA · el formulario */}
        <div className="min-w-0 space-y-3 pb-6 lg:min-h-0 lg:overflow-auto lg:pr-1">
          {corrigiendo && (
            <AvisoCorreccion c={guardado} esAdmin={esAdmin} cambios={cambiosFactura} total={plan.total}
              confirmarNC={confirmarNC} onConfirmarNC={setConfirmarNC} pedirRevisarSii={pedirRevisarSii} revisadoSii={revisadoSii} onRevisadoSii={setRevisadoSii}
              pedirMigrup={pedirMigrup} anulado={anuladoEnMigrup} onAnulado={setAnuladoEnMigrup} />
          )}
          {!guardado && contexto?.contratoVivo && (
            <section className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-[13px] text-rose-900">
              <h3 className="font-semibold">No hagas otro contrato</h3>
              <p>{contexto.contratoVivo.mensaje}</p>
              {contexto.contratoVivo.origen === 'equipo' && (
                <button type="button" onClick={() => onGuardado(contexto.contratoVivo.id)} className={BTN.guardar}>
                  <Pencil size={13} /> Abrir {contexto.contratoVivo.codigo} para corregirlo
                </button>
              )}
            </section>
          )}
          {guardado && !editable && <EstadoEnvio c={guardado} esAdmin={esAdmin} ocupado={ocupado === 'pago'} onRegistrarPago={registrarPago} hoy={hoy} />}

          <Paso n={1} titulo="Empresa" listo={Boolean(empresa)}>
            {editable && !guardado ? <BuscadorEmpresa sid={sid} elegida={empresa} onElegir={elegirEmpresa} cargando={ocupado === 'empresa'} />
              : <p className="flex items-center gap-2 text-[13px] text-slate-800"><Building2 size={14} className="text-slate-400" />{empresa?.razonSocial || datos.razonSocial}</p>}
            {contexto && (
              <div className="mt-2 space-y-1 rounded-lg bg-[#faf7f2] px-3 py-2 text-[12px] text-slate-600">
                <p>Datos tomados de <strong>{contexto.origenDatos}</strong>. Revisa y completa lo que falte.</p>
                {contexto.planActual ? (
                  <p>
                    <strong>Plan que tiene:</strong> {contexto.planActual.plan} · {pesos(contexto.planActual.precio)} + IVA {PERIODO[contexto.planActual.periodicidad] || ''}
                    {contexto.planActual.vence && <> · vence el <strong>{fechaCorta(contexto.planActual.vence)}</strong>{contexto.planActual.fuente?.tipo === 'factura' ? ' (estimada)' : ''}</>}
                    <span className="block text-slate-400">{contexto.planActual.fuente?.texto}</span>
                  </p>
                ) : <p>No tiene un plan de oficina virtual en el CRM: será un contrato nuevo.</p>}
                {contexto.contratoAnterior && <p>Contrato anterior {contexto.contratoAnterior.codigo}: hasta el {fechaCorta(contexto.contratoAnterior.fin)}.</p>}
              </div>
            )}
          </Paso>

          <Paso n={2} titulo="Plazo, precio y fechas" listo={Boolean(fin)}>
            <fieldset disabled={!editable} className="space-y-3">
              <div className="flex gap-2">
                {[['renovacion', 'Renovación'], ['nuevo', 'Contrato nuevo']].map(([v, t]) => (
                  <button key={v} type="button" onClick={() => marcar(setMotivo)(v)}
                    className={`flex-1 rounded-lg border px-3 py-2 text-[13px] ${motivo === v ? 'border-emerald-500 bg-emerald-50 font-medium text-emerald-800' : 'border-[#e5ddd0] text-slate-600 hover:bg-slate-50'}`}>{t}</button>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {PLANES_OV.map((p) => (
                  <button key={p.id} type="button" disabled={bloqueadoPorFactura} onClick={() => { marcar(setMeses)(p.meses); setPrecio(''); }}
                    className={`rounded-lg border px-2 py-2 text-left disabled:cursor-not-allowed disabled:opacity-60 ${meses === p.meses ? 'border-emerald-500 bg-emerald-50' : 'border-[#e5ddd0] hover:bg-slate-50'}`}>
                    <span className="block text-[13px] font-semibold text-slate-800">{p.nombre}</span>
                    <span className="block text-[12px] text-slate-500">{pesos(p.neto)} + IVA</span>
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Campo etiqueta="Precio neto pactado" ayuda={`Vacío = el de lista (${pesos(planLista.neto)})`} error={errores.precioNeto}>
                  <input inputMode="numeric" value={precio} disabled={bloqueadoPorFactura} onChange={marcar(setPrecio)} placeholder={String(planLista.neto)} className={inputCls} />
                </Campo>
                <Campo etiqueta="Inicio de vigencia" error={errores.inicio}
                  ayuda={!errores.inicio && /^\d{4}-\d{2}-\d{2}$/.test(inicio) && inicio < hoy ? 'Parte en el pasado: la vigencia corre desde ese día; el contrato lleva la fecha de hoy.' : undefined}>
                  <input type="date" value={inicio} onChange={marcar(setInicio)} className={inputCls} />
                </Campo>
              </div>
              {contexto?.planActual && contexto.planActual.precio !== planLista.neto && contexto.planActual.meses === meses && precioNum !== contexto.planActual.precio && (
                <p className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
                  <span>Hoy paga <strong>{pesos(contexto.planActual.precio)} + IVA</strong> y el precio de lista es {pesos(planLista.neto)}.</span>
                  <button type="button" onClick={() => marcar(setPrecio)(String(contexto.planActual.precio))} className="rounded-md bg-white px-2 py-1 font-medium text-amber-900 ring-1 ring-amber-300 hover:bg-amber-100">Mantener su precio</button>
                </p>
              )}
              <label className={`flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 ${conPoder ? 'border-emerald-500 bg-emerald-50' : 'border-[#e5ddd0]'}`}>
                <input type="checkbox" checked={conPoder} onChange={(e) => marcar(setConPoder)(e.target.checked)} className="mt-0.5 h-4 w-4 accent-emerald-600" />
                <span className="text-[13px] text-slate-700">
                  <strong className="font-medium text-slate-800">Incluye tramitación de patente</strong> · contrato <strong>con poder</strong>
                  <span className="block text-[12px] text-slate-500">Agrega el mandato especial para tramitar la patente en la Municipalidad de Providencia (Víctor Vollaire y Matías Olivos). La tramitación se cobra aparte.</span>
                </span>
              </label>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#faf7f2] px-3 py-2 text-[12.5px] text-slate-700">
                <span className="inline-flex items-center gap-1.5"><CalendarDays size={13} className="text-slate-400" /> Último día: <strong>{fin ? fechaCorta(fin) : '—'}</strong></span>
                <span>Total con IVA: <strong>{pesos(plan.total)}</strong>{plan.pactado && <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-px text-[11px] text-amber-800">pactado</span>}</span>
              </div>
            </fieldset>
          </Paso>

          <Paso n={3} titulo="Datos del cliente" listo={faltan.length === 0} aviso={faltan.length ? `Faltan ${faltan.length}` : null}>
            <fieldset disabled={!editable} className="space-y-2.5">
              <div className="flex gap-2" data-campo="tipoCliente">
                {[['empresa', 'Empresa'], ['persona', 'Persona natural']].map(([v, t]) => (
                  <button key={v} type="button" disabled={bloqueadoPorFactura} onClick={() => cambiar('tipoCliente')(v)}
                    className={`flex-1 disabled:cursor-not-allowed disabled:opacity-60 rounded-lg border px-3 py-1.5 text-[13px] ${datos.tipoCliente === v ? 'border-emerald-500 bg-emerald-50 font-medium text-emerald-800' : 'border-[#e5ddd0] text-slate-600 hover:bg-slate-50'}`}>{t}</button>
                ))}
              </div>
              {datos.tipoCliente === 'persona' && (
                <Campo etiqueta="Inicio de actividades" error={errores.categoriaSii}>
                  <select value={datos.categoriaSii || ''} disabled={bloqueadoPorFactura} onChange={cambiar('categoriaSii')} className={inputCls}>
                    <option value="">Elegir…</option>
                    <option value="primera">Primera categoría (factura)</option>
                    <option value="segunda">Segunda categoría (boleta)</option>
                    <option value="sin_inicio">Sin inicio de actividades</option>
                  </select>
                </Campo>
              )}
              {datos.tipoCliente !== 'persona' && (
                <div className="grid grid-cols-[1fr_140px] gap-2">
                  <Campo campo="razonSocial" falta={falta('razonSocial')} etiqueta="Razón social" error={errores.razonSocial}><input value={datos.razonSocial} onChange={cambiar('razonSocial')} className={inputCls} /></Campo>
                  <Campo campo="rutEmpresa" falta={falta('rutEmpresa')} etiqueta="RUT empresa" error={errores.rutEmpresa}><input value={datos.rutEmpresa} disabled={bloqueadoPorFactura} onChange={cambiar('rutEmpresa')} placeholder="76.123.456-7" className={inputCls} /></Campo>
                </div>
              )}
              <div className="grid grid-cols-[1fr_140px] gap-2">
                <Campo campo="repNombre" falta={falta('repNombre')} etiqueta={datos.tipoCliente === 'persona' ? 'Nombre completo' : 'Representante legal'} error={errores.repNombre}><input value={datos.repNombre} onChange={cambiar('repNombre')} className={inputCls} /></Campo>
                <Campo campo="repRut" falta={falta('repRut')} etiqueta={datos.tipoCliente === 'persona' ? 'RUT' : 'RUT representante'} error={errores.repRut}><input value={datos.repRut} onChange={cambiar('repRut')} placeholder="12.345.678-9" className={inputCls} /></Campo>
              </div>
              <div className="grid grid-cols-[1fr_170px] gap-2">
                <Campo campo="repDireccion" falta={falta('repDireccion')} etiqueta={datos.tipoCliente === 'persona' ? 'Domicilio donde vive' : 'Domicilio donde vive el representante'} ayuda="Su casa, no la oficina virtual. Queda guardado para la próxima renovación." error={errores.repDireccion}><input value={datos.repDireccion} onChange={cambiar('repDireccion')} placeholder="Calle y número" className={inputCls} /></Campo>
                <Campo campo="repComuna" falta={falta('repComuna')} etiqueta="Comuna" ayuda="Elige de la lista: de ahí sale la región" error={errores.repComuna}>
                  <input list="ov-comunas" value={datos.repComuna} onChange={cambiar('repComuna')} className={inputCls} />
                </Campo>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Campo campo="repCorreo" falta={falta('repCorreo')} etiqueta="Correo" error={errores.repCorreo}><input type="email" value={datos.repCorreo} onChange={cambiar('repCorreo')} className={inputCls} /></Campo>
                <Campo campo="repTelefono" falta={falta('repTelefono')} etiqueta="Teléfono" error={errores.repTelefono}><input value={datos.repTelefono} onChange={cambiar('repTelefono')} placeholder="+56 9 1234 5678" className={inputCls} /></Campo>
              </div>
              <Campo campo="operacion" falta={falta('operacion')} etiqueta="Actividad y lugar real de operación (va en el Anexo A)" error={errores.operacion}>
                <textarea value={datos.operacion || ''} onChange={cambiar('operacion')} rows={2} maxLength={600}
                  placeholder="Ej.: Asesorías contables a pymes; trabaja desde su casa en Ñuñoa."
                  className="w-full resize-y rounded-md border border-[#e5ddd0] bg-white px-2.5 py-1.5 text-[13px] text-slate-800 outline-none placeholder:text-slate-400 focus:border-slate-400 disabled:bg-slate-50" />
              </Campo>
              <div className="rounded-lg border border-[#efe8dd] p-2.5" data-campo="giro">
                <SelectorGiros valor={datos.actividades || []} onChange={cambiar('actividades')} error={errores.actividades} />
              </div>
              <datalist id="ov-comunas">{COMUNAS.map((c) => <option key={`${c.comuna}-${c.region}`} value={c.comuna} />)}</datalist>
            </fieldset>
          </Paso>

          <Paso n={4} titulo="Acuerdos especiales (opcional)" listo={false} opcional>
            <p className="mb-2 text-[12px] text-slate-500">
              Lo que se pactó distinto con este cliente. Entra como la cláusula «Acuerdos especiales» antes de la de firma. Las demás cláusulas no cambian.
              Deja una línea en blanco entre un acuerdo y otro.
            </p>
            <textarea value={acuerdos} onChange={marcar(setAcuerdos)} disabled={!editable} rows={5} maxLength={MAX_ACUERDOS}
              placeholder="Ej.: Se mantiene el valor del período anterior por ser cliente desde 2024."
              className="w-full resize-y rounded-md border border-[#e5ddd0] bg-white px-2.5 py-2 text-[13px] text-slate-800 outline-none placeholder:text-slate-400 focus:border-slate-400 disabled:bg-slate-50" />
            <p className="mt-1 text-right text-[11px] text-slate-400">{acuerdos.length} / {MAX_ACUERDOS}</p>
            {errores.acuerdos && <p className="text-[12px] text-rose-600">{errores.acuerdos}</p>}
          </Paso>
        </div>
      </div>
    </div>
  );
}

function Paso({ n, titulo, listo, aviso, opcional, children }) {
  return (
    <section className="rounded-xl border border-[#efe8dd] bg-white p-3.5">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-[13.5px] font-semibold text-slate-800">
          <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${listo ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-500'}`}>{listo ? <Check size={11} strokeWidth={3} /> : n}</span>
          {titulo}
        </h3>
        {aviso && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700">{aviso}</span>}
        {opcional && !aviso && <span className="text-[11px] text-slate-400">opcional</span>}
      </div>
      {children}
    </section>
  );
}

function Campo({ etiqueta, ayuda, error, campo, falta, children }) {
  return (
    <label className="block min-w-0" data-campo={campo}>
      <span className="mb-1 block text-[12px] text-slate-500">{etiqueta}{falta && <span className="ml-1 font-medium text-rose-600">· falta</span>}</span>
      {children}
      {error ? <span className="mt-0.5 block text-[11.5px] text-rose-600">{error}</span> : ayuda ? <span className="mt-0.5 block text-[11px] text-slate-400">{ayuda}</span> : null}
    </label>
  );
}

function BuscadorEmpresa({ sid, elegida, onElegir, cargando }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState(null);
  const [buscando, setBuscando] = useState(false);
  const turno = useRef(0);
  useEffect(() => {
    const t = setTimeout(async () => {
      const yo = ++turno.current;
      setBuscando(true);
      try { const r = await ovAdmin.buscarEmpresas(sid, q); if (yo === turno.current) setRes(r.empresas); }
      catch { if (yo === turno.current) setRes([]); }
      finally { if (yo === turno.current) setBuscando(false); }
    }, 250);
    return () => clearTimeout(t);
  }, [q, sid]);
  return (
    <div>
      <div className="relative">
        <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre o RUT" className={`${inputCls} pl-8`} autoFocus />
        {(buscando || cargando) && <Loader2 size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 animate-spin text-slate-400" />}
      </div>
      <ul className="mt-2 max-h-56 divide-y divide-[#f3eee6] overflow-auto rounded-lg border border-[#efe8dd]">
        {res === null ? <li className="px-3 py-3 text-[12px] text-slate-400">Buscando…</li>
          : !res.length ? <li className="px-3 py-3 text-[12px] text-slate-400">No hay empresas con ese nombre o RUT.</li>
            : res.map((e) => (
              <li key={e.id}>
                <button type="button" onClick={() => onElegir(e)} disabled={cargando}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[#fbf9f5] ${elegida?.id === e.id ? 'bg-emerald-50' : ''}`}>
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-medium text-slate-800">{e.razonSocial}</span>
                    <span className="block text-[11.5px] text-slate-500">{e.rut || 'sin RUT'}{e.finContrato ? ` · contrato hasta ${fechaCorta(e.finContrato)}` : ''}</span>
                  </span>
                  {e.planOv && <span className="shrink-0 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] text-sky-700">{e.planOv}</span>}
                </button>
              </li>
            ))}
      </ul>
    </div>
  );
}

/** Qué pasa con la factura y con MiGrup al corregir un contrato enviado. */
// 11-12-2026: cambiar el precio, el plazo o el RUT ya no es «anular aparte y
// después guardar»: el mismo «Anular factura y reenviar» emite la nota de
// crédito y la factura nueva, con una casilla de confirmación.
function AvisoCorreccion({ c, esAdmin, cambios = [], total, confirmarNC, onConfirmarNC, pedirRevisarSii, revisadoSii, onRevisadoSii, pedirMigrup, anulado, onAnulado }) {
  const cambiaMonto = Math.round(Number(total)) !== Math.round(Number(c.monto));
  return (
    <section className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-[13px] text-amber-950">
      <div>
        <h3 className="font-semibold">La factura</h3>
        {!c.pagado ? <p>Todavía no está pagado: no hay factura que cuidar.</p>
          : c.facturaAnulada ? <p>La anterior está anulada. La nueva sale sola al guardar y reenviar, ya pagada.</p>
            : c.docFolio && cambios.length ? (
              <div className="mt-1 space-y-2 rounded-lg border border-rose-200 bg-white p-3 text-slate-700">
                <p>
                  Cambiaste <strong>{cambios.join(', ')}</strong>, que está en la factura N° {c.docFolio}. Al guardar se emite una <strong>nota de crédito</strong> que la anula
                  y sale una <strong>factura nueva por {pesos(total)}</strong>, ya pagada. La nota de crédito no se puede deshacer.
                </p>
                {cambiaMonto && c.pagoMedio === 'transferencia' && (
                  <p className="text-amber-800">El cliente transfirió {pesos(c.monto)}: {Number(total) > Number(c.monto) ? 'cóbrale' : 'devuélvele'} la diferencia de {pesos(Math.abs(Number(total) - Number(c.monto)))}.</p>
                )}
                {cambiaMonto && c.pagoMedio === 'flow' && <p className="text-rose-700">Pagó {pesos(c.monto)} por Flow: el total tiene que seguir igual.</p>}
                {!esAdmin ? <p className="text-rose-700">Solo un administrador puede anular una factura.</p> : (
                  <label className="flex items-start gap-2">
                    <input type="checkbox" checked={confirmarNC} onChange={(e) => onConfirmarNC(e.target.checked)} className="mt-0.5 h-4 w-4 accent-rose-600" />
                    Sí: anular la factura N° {c.docFolio} con nota de crédito y emitir la nueva.
                  </label>
                )}
                {pedirRevisarSii && (
                  <label className="flex items-start gap-2 text-rose-800">
                    <input type="checkbox" checked={revisadoSii} onChange={(e) => onRevisadoSii(e.target.checked)} className="mt-0.5 h-4 w-4 accent-rose-600" />
                    El intento anterior quedó a medias. Revisé en el SII: la nota de crédito de la factura N° {c.docFolio} no salió.
                  </label>
                )}
              </div>
            ) : c.docFolio ? (
              <p>
                Si corriges datos, giro, dirección, fechas o acuerdos, la factura N° {c.docFolio} queda igual y no se emite otra.
                Si cambias el <strong>precio, el plazo o el RUT</strong>{esAdmin ? '' : ' (solo un administrador)'}, al guardar se anula con una nota de crédito y sale la factura nueva.
              </p>
            ) : <p>Ya está pagado: el precio, el plazo y el RUT no se pueden cambiar hasta que salga la factura.</p>}
      </div>
      <div>
        <h3 className="font-semibold">MiGrup</h3>
        <p>{pedirMigrup || (c.estado === 'en_firma' || ['enviado', 'error'].includes(c.migrup)
          ? <>Al guardar, el sistema revisa MiGrup y, si el contrato {c.codigo} anterior sigue por firmar, <strong>lo anula solo</strong> y comprueba que quedó «Cancelado». Si no puede, te avisa y no cambia nada.</>
          : <>Todavía no está en MiGrup (sube cuando el cliente pague): no hay nada que anular.</>)}</p>
          {pedirMigrup && (
            <label className="mt-2 flex items-start gap-2">
              <input type="checkbox" checked={anulado} onChange={(e) => onAnulado(e.target.checked)} className="mt-0.5 h-4 w-4 accent-emerald-600" />
              Revisé en MiGrup: no queda ningún contrato {c.codigo} por firmar.
            </label>
          )}
      </div>
    </section>
  );
}

function EstadoEnvio({ c, esAdmin = false, ocupado = false, onRegistrarPago, hoy }) {
  const [abierto, setAbierto] = useState(false);
  const [fecha, setFecha] = useState(hoy);
  const [nota, setNota] = useState('');
  const puedeRegistrar = !c.pagado && esAdmin && ['aceptada', 'en_firma', 'firmada'].includes(c.estado);
  const detallePago = c.pagado
    ? [c.pagoMedio === 'transferencia' ? `Por transferencia${c.pagadoEl ? ` el ${fechaCorta(c.pagadoEl)}` : ''}` : c.pagoMedio === 'prueba' ? 'Modo prueba: pago omitido' : 'Por Flow',
      c.docFolio ? `Factura N° ${c.docFolio}` : c.facturaAnulada ? 'Factura anulada: corrige y reenvía el contrato para emitir la nueva' : 'Factura en proceso'].join(' · ')
    : 'Esperando el pago en Flow';
  const paso = (ok, titulo, detalle) => (
    <li className="flex items-start gap-2">
      {ok ? <CheckCircle2 size={15} className="mt-px shrink-0 text-emerald-600" /> : <CircleDashed size={15} className="mt-px shrink-0 text-slate-300" />}
      <span><span className={`text-[13px] ${ok ? 'text-slate-800' : 'text-slate-500'}`}>{titulo}</span>{detalle && <span className="block text-[11.5px] text-slate-400">{detalle}</span>}</span>
    </li>
  );
  return (
    <section className="rounded-xl border border-violet-200 bg-violet-50/40 p-3.5">
      <h3 className="mb-2 text-[13.5px] font-semibold text-slate-800">Enviado al cliente</h3>
      <ul className="space-y-1.5">
        {paso(true, c.pagoMedio === 'transferencia' ? 'Contrato enviado al cliente' : 'Contrato y enlace de pago enviados al cliente')}
        {paso(c.pagado, `Pago de ${pesos(c.monto)}`, detallePago)}
        {paso(['enviado', 'firmado'].includes(c.migrup), 'En MiGrup para firmar', c.migrupError || (c.migrup === 'pendiente' ? (c.pagado ? 'Subiendo a MiGrup… (si no avanza, revisa la tarea)' : 'Sube solo cuando llegue el pago') : c.migrup === 'enviando' ? 'Subiendo a MiGrup…' : null))}
        {paso(c.firmado, 'Firmado por las dos partes')}
        {paso(c.entregado, 'Correo final con anexos y alta en el CRM', !c.entregado && c.firmado && !c.pagado ? 'Sale cuando llegue el pago' : null)}
      </ul>
      {puedeRegistrar && !abierto && (
        <button type="button" onClick={() => setAbierto(true)} className={`${BTN.secundario} mt-3`}><Check size={13} /> Ya pagó por transferencia</button>
      )}
      {puedeRegistrar && abierto && (
        <div className="mt-3 space-y-2 rounded-lg border border-violet-200 bg-white p-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-[150px_1fr]">
            <Campo etiqueta="Fecha de la transferencia"><input type="date" value={fecha} max={hoy} onChange={(e) => setFecha(e.target.value)} className={inputCls} /></Campo>
            <Campo etiqueta="Nota (opcional)"><input value={nota} onChange={(e) => setNota(e.target.value)} maxLength={300} placeholder="Ej.: BCI, operación 123456" className={inputCls} /></Campo>
          </div>
          <p className="text-[12px] text-slate-500">
            Queda pagado por {pesos(c.monto)} y sigue solo: la factura y, {c.firmado ? 'como ya está firmado, el alta en el CRM y el correo final' : 'la subida a MiGrup para firmar; cuando firme, el alta en el CRM y el correo final'}.
            El enlace de Flow que se le mandó sigue cobrable: anúlalo en el panel de Flow para que no pague dos veces.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAbierto(false)} disabled={ocupado} className={BTN.secundario}>Cancelar</button>
            <button type="button" disabled={ocupado || !fecha} onClick={async () => { if (await onRegistrarPago({ fecha, nota })) setAbierto(false); }} className={BTN.guardar}>
              {ocupado ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Registrar el pago
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// La vista del contrato: EL PDF REAL (17-11-2026)
// ---------------------------------------------------------------------------
// «En la previsualización no sale la marca de agua… el documento completo al
// 100%» (Felipe). Antes era una copia en HTML: sin logo, pie, páginas ni la
// marca «PRUEBA — NO FIRMAR». Ahora el servidor arma el mismo PDF con lo que
// hay en pantalla (POST /ov/contratos/vista.pdf, no guarda nada) y aquí se
// pintan sus páginas con pdfjs. Con pdfjs, y no un iframe, al regenerarse no
// vuelve a la página 1 mientras se escribe. Si pdfjs falla, va el iframe.

/** Pide el PDF de la vista 0,7 s después del último cambio. */
function usePdfVista(sid, entrada) {
  const [estado, setEstado] = useState({ blob: null, cargando: false, error: null });
  const clave = entrada ? JSON.stringify(entrada) : null;
  useEffect(() => {
    if (!clave) return undefined;
    let vivo = true;
    setEstado((e) => ({ ...e, cargando: true }));
    const t = setTimeout(async () => {
      try {
        const blob = await ovAdmin.vistaPdf(sid, JSON.parse(clave));
        if (vivo) setEstado({ blob, cargando: false, error: null });
      } catch (x) { if (vivo) setEstado((e) => ({ ...e, cargando: false, error: x.message || 'No se pudo armar el PDF.' })); }
    }, 700);
    return () => { vivo = false; clearTimeout(t); };
  }, [clave, sid]);
  return estado;
}

// pdfjs pesa: se carga solo cuando se abre un contrato, una vez. Va la versión
// «legacy» (04-12-2026): la normal exige un navegador muy al día, y en un
// computador con Chrome más viejo la vista quedaba en blanco.
let pdfjsListo = null;
const cargarPdfjs = () => {
  pdfjsListo ||= Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')])
    .then(([pdfjs, worker]) => { pdfjs.GlobalWorkerOptions.workerSrc = worker.default; return pdfjs; })
    .catch((e) => { pdfjsListo = null; throw e; });
  return pdfjsListo;
};

// Si en este tiempo no se dibujó ni una hoja, se ofrece abrir el PDF aparte.
const ESPERA_MAX_MS = 15000;

function PaginasPdf({ blob }) {
  const caja = useRef(null);
  const [avance, setAvance] = useState(null); // { hecha, total } mientras se dibuja la primera vez
  const [fallo, setFallo] = useState(false);
  const [url, setUrl] = useState(null);

  useEffect(() => {
    if (!blob) return undefined;
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);

  useEffect(() => {
    if (!blob) return undefined;
    let vivo = true;
    // La primera vez las hojas aparecen una por una; al actualizar se cambian todas
    // juntas al final, para que el scroll no salte mientras se escribe.
    const primeraVez = !caja.current?.childElementCount;
    const reloj = setTimeout(() => { if (vivo && !caja.current?.childElementCount) setFallo(true); }, ESPERA_MAX_MS);
    (async () => {
      let doc = null;
      try {
        const pdfjs = await cargarPdfjs();
        doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
        const ancho = Math.min(Math.max((caja.current?.clientWidth || 720) - 2, 280), 820);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const hojas = [];
        if (primeraVez && vivo) setAvance({ hecha: 0, total: doc.numPages });
        for (let i = 1; i <= doc.numPages; i++) {
          const pag = await doc.getPage(i);
          const escala = ancho / pag.getViewport({ scale: 1 }).width;
          const vp = pag.getViewport({ scale: escala * dpr });
          const cv = document.createElement('canvas');
          cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
          cv.style.width = `${ancho}px`; cv.style.height = `${Math.floor(vp.height / dpr)}px`;
          cv.className = 'mx-auto mb-4 block bg-white shadow-[0_1px_3px_rgba(0,0,0,0.08),0_8px_24px_-12px_rgba(0,0,0,0.15)]';
          cv.setAttribute('aria-label', `Página ${i} de ${doc.numPages}`);
          await pag.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
          if (!vivo) return;
          hojas.push(cv);
          if (primeraVez && caja.current) { caja.current.appendChild(cv); setAvance({ hecha: i, total: doc.numPages }); setFallo(false); }
        }
        if (!primeraVez && caja.current) caja.current.replaceChildren(...hojas);
        if (vivo) { setAvance(null); setFallo(false); }
      } catch (e) {
        console.warn('Vista del contrato con pdfjs:', e?.message);
        if (vivo) { setAvance(null); if (!caja.current?.childElementCount) setFallo(true); }
      } finally {
        clearTimeout(reloj);
        doc?.destroy();
      }
    })();
    return () => { vivo = false; clearTimeout(reloj); };
  }, [blob]);

  return (
    <>
      {fallo && url && (
        <div className="mx-auto mb-4 max-w-[820px] rounded-lg bg-white px-4 py-3 text-[13px] text-slate-600">
          <p>Este navegador no alcanzó a dibujar la vista del contrato.</p>
          <a href={url} target="_blank" rel="noreferrer" className="mt-1 inline-block font-medium text-emerald-700 underline underline-offset-2">Abrir el PDF en otra pestaña</a>
        </div>
      )}
      {avance && avance.hecha < avance.total && !fallo && (
        <p className="flex items-center justify-center gap-2 pb-3 text-[13px] text-slate-500" aria-live="polite">
          <Loader2 size={14} className="animate-spin" /> Dibujando la página {avance.hecha + 1} de {avance.total}…
        </p>
      )}
      <div ref={caja} className="w-full" />
    </>
  );
}

function VistaContrato({ vista, faltan, pdf, onIr }) {
  return (
    <div className="flex h-[65vh] min-w-0 flex-col rounded-xl border border-[#efe8dd] bg-[#f4f1ec] lg:h-auto lg:min-h-0">
      <div className="flex flex-shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#e9e2d6] px-4 py-2">
        <p className="text-[12px] font-medium text-slate-600">Vista del contrato{vista?.version ? ` · versión ${vista.version}` : ''} · el PDF tal como sale</p>
        <p className="flex items-center gap-1.5 text-[11.5px] text-slate-500">
          {pdf.cargando ? <><Loader2 size={12} className="animate-spin" /> Actualizando…</> : pdf.blob ? <><CheckCircle2 size={12} className="text-emerald-600" /> Al día</> : null}
        </p>
      </div>
      {faltan.length > 0 && (
        <p className="mx-4 mt-3 flex items-start gap-1.5 rounded-lg bg-rose-50 px-3 py-2 text-[12px] text-rose-700">
          <AlertTriangle size={13} className="mt-px shrink-0" />
          <span>
            Para enviarlo falta (clic para ir al campo):{' '}
            {faltan.map((k, i) => (
              <React.Fragment key={k}>
                {i > 0 && ', '}
                <button type="button" onClick={() => onIr?.(k)} className="font-medium underline decoration-rose-300 underline-offset-2 hover:text-rose-900">{VistaEtiqueta[k] || k}</button>
              </React.Fragment>
            ))}. En el PDF va entre corchetes.
          </span>
        </p>
      )}
      {pdf.error && (
        <p className="mx-4 mt-3 flex items-start gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
          <AlertTriangle size={13} className="mt-px shrink-0" /> No se pudo actualizar la vista ({pdf.error}). {pdf.blob ? 'Se ve la última versión.' : ''}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {pdf.blob ? <PaginasPdf blob={pdf.blob} />
          : <p className="flex items-center justify-center gap-2 py-16 text-[13px] text-slate-400"><Loader2 size={14} className="animate-spin" /> Armando el PDF…</p>}
      </div>
    </div>
  );
}

const VistaEtiqueta = {
  tipoCliente: 'tipo de cliente', razonSocial: 'razón social', rutEmpresa: 'RUT de la empresa', repNombre: 'representante',
  repRut: 'RUT del representante', repDireccion: 'domicilio del representante', repComuna: 'comuna del representante', repRegion: 'comuna válida', repCorreo: 'correo',
  repTelefono: 'teléfono', giro: 'giro', codigoActividad: 'giro', operacion: 'actividad y lugar real', fechaContrato: 'fecha', inicioVigencia: 'inicio', finVigencia: 'último día',
};
