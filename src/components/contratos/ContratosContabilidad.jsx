// ============================================================================
// CRM → CONTRATOS DE CONTABILIDAD · 24-12-2026
// ----------------------------------------------------------------------------
// Una fila por cliente con plan de contabilidad: en qué está su contrato, qué le
// falta y el siguiente paso. El texto y el valor salen de la plantilla que aprueba
// gerencia; sin ella no se envía nada. Ver docs/contratos-firma.md
// ============================================================================
import { useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, Settings2, X } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useEmpresaDeArriba } from '@/hooks/useEmpresaDeArriba';
import AvisoEmpresaDeArriba from '@/components/ui/AvisoEmpresaDeArriba';
import { toast } from '@/components/ui/use-toast';
import { Boton, Modal } from '@/components/declaraciones/comunes';
import { BotonExcel, exportarExcel } from '@/components/contabilidad/reporteria/comunes';
import { leerOFallar } from '@/services/declaracionesService';
import { contratosApi, traerDelSii } from '@/services/contratosService';
import { ESTADOS, puede } from '@/lib/documentoFirma';
import { Estado, dia, PASO } from './piezas';
import FichaContrato from './FichaContrato';
import AjustesContratos from './AjustesContratos';
import CompletarDatos from './CompletarDatos';

const CAMPO = 'h-9 rounded-lg border border-[#e8e2d6] bg-white px-2.5 text-[13px] text-slate-700 outline-none focus:border-slate-400';
const normal = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const sinPuntos = (s) => normal(s).replace(/[.\s-]/g, '');
const puedeGenerar = (i) => i.conPlantilla && !i.faltan.length && (['sin_contrato', 'anulado', 'rechazado'].includes(i.estado) || i.cambioPlan);
const LOTES = [
  { id: 'sii', texto: 'Traer datos del SII', sirve: (i) => i.estado === 'datos_pendientes' && i.tieneClave, listo: 'completados con el SII' },
  { id: 'generar', texto: 'Generar', sirve: puedeGenerar, listo: 'generados' },
  { id: 'aprobar', texto: 'Dar por revisados', sirve: (i) => puede('aprobar', i.estado), listo: 'revisados' },
  { id: 'enviar', texto: 'Enviar a firmar', sirve: (i) => ['generado', 'error_envio'].includes(i.estado), listo: 'enviados' },
];

const Cifra = ({ titulo, valor, nota, activa, onClick }) => (
  <button type="button" onClick={onClick} className={`min-w-0 border-r border-[#f1ece2] px-4 py-2.5 text-left last:border-0 hover:bg-slate-50 ${activa ? 'bg-slate-50' : ''}`}>
    <p className="text-[13px] text-slate-500">{titulo}</p>
    <p className="text-lg font-semibold tabular-nums text-slate-900">{valor}</p>
    <p className="truncate text-xs text-slate-500">{nota}</p>
  </button>
);

export default function ContratosContabilidad() {
  const { user } = useAuth(); const sid = user?.sessionId;
  const esAdmin = user?.rol === 'Administrador';
  const alcance = useEmpresaDeArriba();
  const cache = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(''); const [estado, setEstado] = useState(''); const [plan, setPlan] = useState('');
  const [elegidos, setElegidos] = useState(() => new Set());
  const [ajustes, setAjustes] = useState(false); const [completar, setCompletar] = useState(null);
  const [confirmar, setConfirmar] = useState(null); const [avance, setAvance] = useState(null); const [fallas, setFallas] = useState([]);
  const [ocupado, setOcupado] = useState(null); const parar = useRef(false);

  const { data, isLoading, error } = useQuery({ queryKey: ['contratos', sid], queryFn: () => leerOFallar(contratosApi.listar(sid)), enabled: Boolean(sid) });
  const refrescar = () => cache.invalidateQueries({ queryKey: ['contratos'] });
  const items = useMemo(() => (data?.items || []).filter((i) => alcance.enAlcance(i.empresaId)), [data, alcance.empresaFiltro]); // eslint-disable-line react-hooks/exhaustive-deps
  const cuenta = useMemo(() => items.reduce((a, i) => ({ ...a, [i.estado]: (a[i.estado] || 0) + 1 }), {}), [items]);
  const porFirmar = (cuenta.enviado || 0) + (cuenta.visto || 0);
  const atender = (cuenta.por_validar || 0) + (cuenta.observado || 0) + (cuenta.error_envio || 0) + (cuenta.rechazado || 0);
  const GRUPO = { por_firmar: ['enviado', 'visto'], atender: ['por_validar', 'observado', 'error_envio', 'rechazado'] };
  const visibles = useMemo(() => {
    const t = normal(q.trim()); const r = sinPuntos(q);
    return items.filter((i) => (!estado || (GRUPO[estado] ? GRUPO[estado].includes(i.estado) : i.estado === estado)) && (!plan || i.planId === plan)
      && (!t || normal(i.empresa).includes(t) || (r.length > 2 && sinPuntos(i.rut).includes(r)) || normal(i.datos.representante).includes(t)));
  }, [items, q, estado, plan]); // eslint-disable-line react-hooks/exhaustive-deps
  const marcados = visibles.filter((i) => elegidos.has(i.empresaId));
  const todos = visibles.length > 0 && marcados.length === visibles.length;
  const abierto = params.get('contrato');
  const abrir = (id) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set('contrato', id); else n.delete('contrato'); return n; }, { replace: true });

  const unPaso = (i, accion) => (accion === 'sii' ? traerDelSii(sid, i.empresaId, leerOFallar) : leerOFallar(accion === 'generar' ? contratosApi.generar(sid, i.empresaId, Boolean(i.cambioPlan)) : contratosApi.mover(sid, i.doc.id, accion)));
  const hacer = async (i, accion) => {
    setOcupado(i.empresaId);
    try { await unPaso(i, accion); toast({ title: PASO[accion] || 'Listo' }); await refrescar(); } catch (e) { toast({ variant: 'destructive', title: 'No se pudo', description: e.message }); } finally { setOcupado(null); }
  };
  // De a uno y en orden: si uno falla sigue el resto, y al final se dice cuáles y por qué.
  const correrLote = async (lote, lista) => {
    setConfirmar(null); setFallas([]); parar.current = false; const mal = []; let hechos = 0;
    for (let k = 0; k < lista.length && !parar.current; k++) {
      setAvance({ texto: lote.texto, van: k, total: lista.length });
      hechos += 1;
      try { await unPaso(lista[k], lote.id); } catch (e) { mal.push({ empresa: lista[k].empresa, motivo: e.message }); }
    }
    setAvance(null); setFallas(mal); setElegidos(new Set()); await refrescar();
    toast({ title: `${hechos - mal.length} ${lote.listo}${mal.length ? `, ${mal.length} con problemas` : ''}${hechos < lista.length ? `, ${lista.length - hechos} sin hacer` : ''}` });
  };
  const bajarExcel = () => exportarExcel('Contratos de contabilidad', [{
    nombre: 'Contratos', filas: visibles.map((i) => ({
      Cliente: i.empresa, RUT: i.rut, Plan: i.plan, Estado: ESTADOS[i.estado], 'Le falta': i.faltan.join(', '), Representante: i.datos.representante, Correo: i.datos.correo,
      Contrato: i.doc?.codigo || '', Enviado: dia(i.doc?.enviado), Visto: dia(i.doc?.visto), Firmado: dia(i.doc?.firmado), Recordatorios: i.doc?.recordatorios || 0, Observación: i.doc?.observacion || '',
    })),
  }]).catch((e) => toast({ variant: 'destructive', title: 'No se pudo armar el Excel', description: e.message }));

  if (isLoading) return <p className="py-16 text-center text-sm text-slate-500">Cargando los contratos…</p>;
  if (error) return <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{error.message}</p>;
  if (data?.sinMigracion) return <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Falta preparar la base de datos para usar los contratos (migración 2026-12-24_contratos_firma.sql).</p>;

  const sinPlantilla = data.planes.filter((p) => p.incluido && p.clientes && !data.plantillas.some((t) => t.estado === 'aprobada' && (t.planId === p.id || !t.planId)));
  const siguiente = (i) => {
    if (i.estado === 'datos_pendientes') return { texto: 'Completar datos', fn: () => setCompletar(i) };
    if (puedeGenerar(i)) return { texto: i.cambioPlan ? 'Generar el nuevo' : 'Generar', fn: () => hacer(i, 'generar') };
    if (!i.doc) return null;
    if (i.estado === 'por_revisar') return { texto: 'Revisar', fn: () => abrir(i.doc.id) };
    if (['generado', 'error_envio'].includes(i.estado) && esAdmin) return { texto: 'Enviar', fn: () => setConfirmar({ lote: LOTES.find((l) => l.id === 'enviar'), lista: [i] }) };
    if (i.estado === 'por_validar') return { texto: 'Validar', fn: () => abrir(i.doc.id) };
    return { texto: 'Ver', fn: () => abrir(i.doc.id) };
  };
  const nota = (i) => {
    if (i.faltan.length && !['firmado', 'enviado', 'visto', 'por_validar'].includes(i.estado)) return `Falta ${i.faltan.map((f) => f.toLowerCase().replace('rut', 'RUT')).join(', ')}`;
    if (i.cambioPlan) return `Cambió de plan: el firmado es ${i.doc?.plan}`;
    if (i.doc?.observacion) return i.doc.observacion;
    if (!i.conPlantilla && !i.doc) return `El plan ${i.plan} no tiene plantilla aprobada`;
    if (i.doc?.vence && ['enviado', 'visto'].includes(i.estado)) return new Date(i.doc.vence) < new Date() ? 'El enlace venció' : `${i.doc.recordatorios ? `${i.doc.recordatorios} recordatorio${i.doc.recordatorios > 1 ? 's' : ''}, v` : 'V'}ence el ${dia(i.doc.vence)}`;
    return '';
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-[20px] font-semibold tracking-[-0.01em] text-slate-900 md:text-[22px]">Contratos de contabilidad</h1>
        <div className="flex items-center gap-2">
          <BotonExcel onClick={bajarExcel} disabled={!visibles.length} />
          <Boton onClick={() => setAjustes(true)}><Settings2 size={14} /> Plantillas y ajustes</Boton>
        </div>
      </div>
      <AvisoEmpresaDeArriba alcance={alcance} />

      {sinPlantilla.length > 0 && (
        <button type="button" onClick={() => setAjustes(true)} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-left text-[13px] text-amber-900 hover:bg-amber-100">
          Falta aprobar el texto del contrato de {sinPlantilla.map((p) => p.nombre).join(', ')}. Mientras tanto se puede completar datos y hacer pruebas, pero no enviar.
        </button>
      )}

      <div className="grid grid-cols-2 overflow-hidden rounded-xl border border-[#efe8dd] bg-white md:grid-cols-4">
        <Cifra titulo="Firmados" valor={`${cuenta.firmado || 0} de ${items.length}`} nota={`${items.length ? Math.round(((cuenta.firmado || 0) / items.length) * 100) : 0} %`} activa={estado === 'firmado'} onClick={() => setEstado(estado === 'firmado' ? '' : 'firmado')} />
        <Cifra titulo="Esperando la firma" valor={porFirmar} nota={`${cuenta.visto || 0} ya lo abrieron`} activa={estado === 'por_firmar'} onClick={() => setEstado(estado === 'por_firmar' ? '' : 'por_firmar')} />
        <Cifra titulo="Por atender" valor={atender} nota="Validar, corregir o reintentar" activa={estado === 'atender'} onClick={() => setEstado(estado === 'atender' ? '' : 'atender')} />
        <Cifra titulo="Con datos por completar" valor={cuenta.datos_pendientes || 0} nota="No se les puede generar" activa={estado === 'datos_pendientes'} onClick={() => setEstado(estado === 'datos_pendientes' ? '' : 'datos_pendientes')} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[200px] flex-1 sm:max-w-xs">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-2.5 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cliente, RUT o representante" aria-label="Buscar" className={`${CAMPO} w-full pl-8`} />
        </label>
        <select value={estado} onChange={(e) => setEstado(e.target.value)} aria-label="Estado" className={CAMPO}>
          <option value="">Todos los estados</option>
          {GRUPO[estado] && <option value={estado}>{estado === 'atender' ? 'Por atender' : 'Esperando la firma'}</option>}
          {Object.entries(ESTADOS).map(([k, t]) => <option key={k} value={k}>{t} ({cuenta[k] || 0})</option>)}
        </select>
        <select value={plan} onChange={(e) => setPlan(e.target.value)} aria-label="Plan" className={CAMPO}>
          <option value="">Todos los planes</option>
          {data.planes.filter((p) => p.incluido).map((p) => <option key={p.id} value={p.id}>{p.nombre} ({p.clientes})</option>)}
        </select>
        {(q || estado || plan) && <button type="button" onClick={() => { setQ(''); setEstado(''); setPlan(''); }} className="inline-flex items-center gap-1 text-[13px] text-slate-500 hover:text-slate-900"><X size={13} /> Limpiar</button>}
        <span className="ml-auto text-xs text-slate-500">{visibles.length === items.length ? `${items.length} clientes` : `${visibles.length} de ${items.length}`}</span>
      </div>

      {(marcados.length > 0 || avance) && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[13px] text-emerald-900" role="status">
          {avance ? <><span>{avance.texto}: {avance.van + 1} de {avance.total}. No cierres esta pantalla.</span><button type="button" onClick={() => { parar.current = true; }} className="ml-auto underline underline-offset-2">Parar</button></> : <>
            <span>{marcados.length} elegido{marcados.length === 1 ? '' : 's'}</span>
            {LOTES.filter((l) => l.id === 'generar' || esAdmin).map((l) => { const lista = marcados.filter(l.sirve); return lista.length > 0 && <Boton key={l.id} primario={l.id === 'enviar'} onClick={() => setConfirmar({ lote: l, lista })}>{l.texto} ({lista.length})</Boton>; })}
            {!LOTES.some((l) => (l.id === 'generar' || esAdmin) && marcados.some(l.sirve)) && <span className="text-emerald-800">No hay un paso común para los elegidos.</span>}
            <button type="button" onClick={() => setElegidos(new Set())} className="ml-auto text-emerald-800 underline underline-offset-2">Quitar la selección</button>
          </>}
        </div>
      )}
      {fallas.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
          <div className="flex justify-between"><span>No se pudo con {fallas.length}:</span><button type="button" aria-label="Cerrar" onClick={() => setFallas([])}><X size={14} /></button></div>
          <ul className="mt-1 max-h-28 overflow-y-auto">{fallas.map((f) => <li key={f.empresa}>{f.empresa}: {f.motivo}</li>)}</ul>
        </div>
      )}

      <div className="min-h-[260px] flex-1 overflow-auto rounded-xl border border-[#efe8dd] bg-white">
        <table className="w-full text-[13px]">
          <thead className="sticky top-0 z-10 bg-[#fbfaf7] text-left text-xs text-slate-500">
            <tr>
              <th className="w-9 px-3 py-2"><input type="checkbox" aria-label="Elegir todos" checked={todos} disabled={Boolean(avance)} onChange={() => setElegidos(todos ? new Set() : new Set(visibles.map((i) => i.empresaId)))} /></th>
              <th className="px-2 py-2 font-medium">Cliente</th><th className="hidden px-2 py-2 font-medium md:table-cell">Plan</th><th className="px-2 py-2 font-medium">Estado</th>
              <th className="hidden px-2 py-2 font-medium lg:table-cell">Detalle</th><th className="hidden px-2 py-2 font-medium md:table-cell">Enviado</th><th className="hidden px-2 py-2 font-medium md:table-cell">Firmado</th><th className="hidden px-3 py-2 md:table-cell" />
            </tr>
          </thead>
          <tbody className="divide-y divide-[#f5f0e8]">
            {visibles.map((i) => {
              const s = siguiente(i);
              const accion = s && <button type="button" disabled={Boolean(avance) || ocupado === i.empresaId} onClick={s.fn} className="py-1 text-[13px] text-emerald-700 hover:text-emerald-900 disabled:opacity-40">{ocupado === i.empresaId ? 'Un momento…' : s.texto}</button>;
              return (
                <tr key={i.empresaId} className="hover:bg-slate-50/70">
                  <td className="px-3 py-2"><input type="checkbox" aria-label={`Elegir ${i.empresa}`} checked={elegidos.has(i.empresaId)} disabled={Boolean(avance)} onChange={() => setElegidos((a) => { const n = new Set(a); if (!n.delete(i.empresaId)) n.add(i.empresaId); return n; })} /></td>
                  <td className="max-w-[170px] px-2 py-2 sm:max-w-[250px]">
                    <button type="button" onClick={() => (i.doc ? abrir(i.doc.id) : setCompletar(i))} className="block max-w-full truncate text-left text-slate-900 hover:underline">{i.empresa}</button>
                    <span className="text-xs text-slate-500">{i.rut || 'Sin RUT'}<span className="md:hidden">, {i.plan}</span></span>
                  </td>
                  <td className="hidden whitespace-nowrap px-2 py-2 text-slate-600 md:table-cell">{i.plan}</td>
                  <td className="whitespace-nowrap px-2 py-2"><Estado estado={i.estado} /><div className="pl-3.5 md:hidden">{accion}</div></td>
                  <td className="hidden w-full max-w-0 truncate px-2 py-2 text-slate-500 lg:table-cell" title={nota(i)}>{nota(i)}</td>
                  <td className="hidden whitespace-nowrap px-2 py-2 tabular-nums text-slate-600 md:table-cell">{dia(i.doc?.enviado)}</td>
                  <td className="hidden whitespace-nowrap px-2 py-2 tabular-nums text-slate-600 md:table-cell">{dia(i.doc?.firmado)}</td>
                  <td className="hidden whitespace-nowrap px-3 py-2 text-right md:table-cell">{accion}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!visibles.length && <p className="py-12 text-center text-sm text-slate-500">{items.length ? 'Ningún cliente calza con el filtro.' : 'No hay clientes con un plan de contabilidad.'}</p>}
      </div>

      {confirmar && (
        <Modal titulo={`${confirmar.lote.texto}: ${confirmar.lista.length} contrato${confirmar.lista.length === 1 ? '' : 's'}`} onCerrar={() => setConfirmar(null)}
          pie={<><Boton onClick={() => setConfirmar(null)}>Cancelar</Boton><Boton primario onClick={() => correrLote(confirmar.lote, confirmar.lista)}>{confirmar.lote.id === 'enviar' ? `Enviar ${confirmar.lista.length} correo${confirmar.lista.length === 1 ? '' : 's'}` : confirmar.lote.texto}</Boton></>}>
          <p className="text-[13px] text-slate-700">{{
            sii: 'Entra al SII con la clave de cada empresa, de a una, y llena solo la dirección, la comuna, el representante y el correo que estén vacíos en la ficha. No pisa nada. Puede demorar cerca de un minuto por cliente; parte con unos pocos.',
            generar: 'Se arma el contrato con los datos de la ficha y el valor base del plan. No se envía nada ni cambia lo que se le factura.',
            aprobar: 'Quedan listos para enviar. Confirma que revisaste los datos y el texto.',
            enviar: 'Cada cliente recibe un correo con su enlace para firmar. Esto no se puede deshacer.',
          }[confirmar.lote.id]}</p>
          <ul className="max-h-52 divide-y divide-[#f5f0e8] overflow-y-auto rounded-lg border border-[#efe8dd] text-[13px]">
            {confirmar.lista.map((i) => <li key={i.empresaId} className="flex justify-between gap-3 px-3 py-1.5"><span className="truncate text-slate-800">{i.empresa}</span><span className="shrink-0 text-slate-500">{confirmar.lote.id === 'enviar' ? i.doc.correo : i.plan}</span></li>)}
          </ul>
        </Modal>
      )}
      {completar && <CompletarDatos cliente={completar} esAdmin={esAdmin} onCerrar={() => setCompletar(null)} onListo={() => { setCompletar(null); refrescar(); }} />}
      {abierto && <FichaContrato id={abierto} cliente={items.find((i) => i.doc?.id === abierto) || null} esAdmin={esAdmin} onCerrar={() => abrir(null)} onAbrir={abrir} onCambio={refrescar} onCompletar={setCompletar} />}
      {ajustes && <AjustesContratos datos={data} esAdmin={esAdmin} onCerrar={() => setAjustes(false)} onCambio={refrescar} />}
    </div>
  );
}
