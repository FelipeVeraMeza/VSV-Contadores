// =====================================================================
// CATÁLOGO · planes, sus tramos de precio, y servicios
// ---------------------------------------------------------------------
// POR QUÉ EXISTE
// «Los planes de contabilidad cambian según el nivel de facturación de la
// empresa, eso es una variante. Otra puede ser la cantidad de trabajadores
// para RRHH. Hay que poder configurarlo en algún lugar para que ciertos
// usuarios lo puedan hacer y no solo a nivel de código.»
//
// REDISEÑO 19-10-2026 · Felipe: «se ve súper feo y desordenado, que se vea
// más profesional». Antes: filas sueltas con el nombre en negrita y el
// precio en gris diminuto, un contador sin explicación (que además contaba
// el historial: EMPRENDEDOR decía 37 con 23 clientes activos), inputs
// siempre a la vista y servicios en tarjetas con «ACTIVO» en mayúsculas.
// Ahora:
//   · Planes en tabla: cobro, precio neto y con IVA, tramos y clientes
//     activos. Al abrir un plan se lee su escalera como una lista de precios;
//     «Editar tramos» la vuelve editable, con montos con puntos de miles y
//     los avisos de hueco/solape ANTES de guardar (src/lib/catalogo.js).
//   · Servicios agrupados por categoría, con buscador, filtro por categoría,
//     interruptor de activo y edición en la misma fila.
//   · Crear algo nuevo abre un formulario en su lugar, no inputs sueltos
//     siempre visibles.
//
// LOS TRAMOS SE GUARDAN JUNTOS
// Un tramo aislado no significa nada; lo que importa es que la escalera no
// tenga huecos ni solapes. El servidor lo valida igual (catalogo.controllers).
// =====================================================================
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Loader2, Plus, Trash2, ChevronRight, Pencil, AlertTriangle, Search, X, Check, Package, Wrench, Info,
} from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import {
  catalogoApi, crearPlanApi, actualizarPlanApi, eliminarPlanApi,
  guardarTramosApi, crearServicioApi, actualizarServicioApi,
} from '@/services/crmService';
import { PERIODICIDADES, etiquetaPeriodicidad } from '@/lib/periodicidades';
import {
  pesos, conIva, leerMonto, montoEnCampo, montoCorto, rangoPlan, textoRango, revisarEscalera,
  escaleraGuardable, tramosParaGuardar, tramoSiguiente, agruparServicios, conteoPorCategoria,
} from '@/lib/catalogo';
import { inputCls, Interruptor, Chip } from '@/components/admin/AdminUI';
import { FilterChip } from '../ui/CrmUI';

const getUser = () => { try { return JSON.parse(localStorage.getItem('user') || '{}'); } catch { return {}; } };
const getSessionId = () => getUser().sessionId;
const LS_VISTA = 'crm.catalogo.vista';
const leerLS = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const guardarLS = (k, v) => { try { localStorage.setItem(k, v); } catch { /* sin almacenamiento */ } };

async function leer(res) {
  const d = await res.json().catch(() => ({}));
  if (!res.ok || d?.success === false) throw new Error(d?.message || `Error ${res.status}`);
  return d;
}

const COL_PLAN = 'md:grid-cols-[minmax(0,1.4fr)_6.5rem_minmax(0,1.1fr)_minmax(0,1.1fr)_5.5rem_5.5rem_4rem]';
// En el celular sin «Con IVA»: con cinco columnas los precios se partían en dos líneas.
const COL_TRAMO = 'grid-cols-[1.25rem_minmax(0,1fr)_auto_3.5rem] sm:grid-cols-[1.5rem_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_4.5rem]';
const COL_TRAMO_EDIT = 'grid-cols-[1.5rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_4.5rem_1.75rem]';
const COL_SERV = 'md:grid-cols-[minmax(0,1fr)_5.5rem_8.5rem_2rem]';
// Botones y encabezados del CRM (16-12-2026): los mismos que Clientes y el
// Panel comercial. Antes el catálogo usaba los de Administración (negro para
// crear, verde esmeralda para guardar) y se veía como otra aplicación.
const BTN = {
  primario: 'inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-lg text-[13px] font-medium bg-[#199b4d] text-white shadow-sm hover:bg-[#147f3f] transition-colors whitespace-nowrap',
  guardar: 'inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg text-[12.5px] font-medium bg-[#199b4d] text-white hover:bg-[#147f3f] transition-colors disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap',
  secundario: 'inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg text-[12.5px] font-medium border border-[#e8e2d6] bg-white text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap',
};
const TH = 'text-[11px] font-medium uppercase tracking-[0.06em] text-slate-500';
const BORDE = 'border-[#e8e0d2]';
const icono = 'inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30 disabled:pointer-events-none';

const Cobro = ({ periodicidad }) => {
  const p = periodicidad || 'mensual';
  // Texto simple: un recuadro en cada fila para decir «Mensual» era ruido.
  return <span className="text-[12.5px] text-slate-600">{etiquetaPeriodicidad(p)}</span>;
};

// ── Formulario de plan (nuevo o editar), en la misma fila ─────────────────
function FormPlan({ plan, onCancelar, onGuardado }) {
  const [nombre, setNombre] = useState(plan?.nombre || '');
  const [precio, setPrecio] = useState(montoEnCampo(plan?.precioBase ?? ''));
  const [periodicidad, setPeriodicidad] = useState(plan?.periodicidad || 'mensual');
  const [guardando, setGuardando] = useState(false);
  const guardar = async () => {
    if (!nombre.trim()) return toast({ variant: 'destructive', title: 'El plan necesita un nombre' });
    setGuardando(true);
    try {
      const cuerpo = { nombre: nombre.trim(), precioBase: leerMonto(precio) ?? 0 };
      if (!plan || periodicidad !== (plan.periodicidad || 'mensual')) cuerpo.periodicidad = periodicidad;
      if (plan) await leer(await actualizarPlanApi(getSessionId(), plan.id, cuerpo));
      else {
        const { periodicidad: per, ...alta } = cuerpo;
        const d = await leer(await crearPlanApi(getSessionId(), alta));
        // El alta no recibe la periodicidad: se fija después si no es mensual.
        if (per && per !== 'mensual') await leer(await actualizarPlanApi(getSessionId(), d.plan.id, { periodicidad: per }));
      }
      toast({ title: plan ? 'Plan actualizado' : 'Plan creado', description: plan ? cuerpo.nombre : 'Ábrelo para agregarle sus tramos de precio.' });
      onGuardado();
    } catch (e) {
      toast({ variant: 'destructive', title: 'No se pudo guardar', description: e.message });
    } finally { setGuardando(false); }
  };
  const teclas = (e) => { if (e.key === 'Enter') guardar(); if (e.key === 'Escape') onCancelar(); };
  return (
    <div className="grid gap-2 border-b border-slate-100 bg-[#faf8f5] px-4 py-3 sm:grid-cols-[minmax(0,1.4fr)_9rem_9rem_auto] sm:items-end">
      <label className="block"><span className="mb-1 block text-[11px] text-slate-500">Nombre del plan</span>
        <input autoFocus value={nombre} onChange={(e) => setNombre(e.target.value.slice(0, 50))} onKeyDown={teclas} className={inputCls} placeholder="Ej: EMPRENDEDOR" /></label>
      <label className="block"><span className="mb-1 block text-[11px] text-slate-500">Se cobra</span>
        <select value={periodicidad} onChange={(e) => setPeriodicidad(e.target.value)} className={inputCls}>
          {PERIODICIDADES.map((p) => <option key={p.valor} value={p.valor}>{p.label}</option>)}
        </select></label>
      <label className="block"><span className="mb-1 block text-[11px] text-slate-500" title="Se cobra cuando el plan no tiene tramos">Precio base neto</span>
        <input inputMode="numeric" value={precio} onChange={(e) => setPrecio(montoEnCampo(e.target.value))} onKeyDown={teclas} className={`${inputCls} text-right tabular-nums`} placeholder="0" /></label>
      <span className="flex gap-1.5">
        <button onClick={onCancelar} className={BTN.secundario}>Cancelar</button>
        <button disabled={guardando} onClick={guardar} className={BTN.guardar}>{guardando ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} {plan ? 'Guardar' : 'Crear plan'}</button>
      </span>
    </div>
  );
}

// ── La escalera de un plan: se lee como lista de precios; se edita aparte ─
function Escalera({ plan, puedeEditar, onGuardado }) {
  const [editando, setEditando] = useState(false);
  const [filas, setFilas] = useState([]);
  const [guardando, setGuardando] = useState(false);
  const tramos = plan.tramos || [];
  const avisos = useMemo(() => (editando ? revisarEscalera(filas) : revisarEscalera(tramos)), [editando, filas, tramos]);
  const conAviso = new Set(avisos.filter((a) => !a.grave).map((a) => a.indice));
  const conError = new Set(avisos.filter((a) => a.grave).map((a) => a.indice));
  const fondo = (i) => (conError.has(i) ? 'bg-rose-50/70' : conAviso.has(i) ? 'bg-amber-50/60' : '');
  const empezar = () => {
    setFilas(tramos.map((t) => ({ ...t, min: montoEnCampo(t.min), max: montoEnCampo(t.max), precioNeto: montoEnCampo(t.precioNeto), rrhhGratis: String(t.rrhhGratis ?? 0) })));
    setEditando(true);
  };
  const set = (i, k, v) => setFilas((p) => p.map((f, j) => (j === i ? { ...f, [k]: v } : f)));
  const agregar = () => setFilas((p) => {
    const t = tramoSiguiente(p);
    return [...p, { ...t, min: montoEnCampo(t.min), max: montoEnCampo(t.max), precioNeto: montoEnCampo(t.precioNeto), rrhhGratis: String(t.rrhhGratis) }];
  });
  const guardar = async () => {
    setGuardando(true);
    try {
      const d = await leer(await guardarTramosApi(getSessionId(), plan.id, tramosParaGuardar(filas)));
      toast({ title: 'Tramos guardados', description: `${plan.nombre}: ${d.tramos} tramo${d.tramos === 1 ? '' : 's'}.` });
      setEditando(false);
      onGuardado();
    } catch (e) {
      toast({ variant: 'destructive', title: 'No se pudieron guardar los tramos', description: e.message });
    } finally { setGuardando(false); }
  };
  const ultimoTope = tramos.length ? Math.max(...tramos.map((t) => Number(t.max) || 0)) : null;

  return (
    <div className="border-b border-slate-100 bg-[#faf8f5] px-4 py-3 last:border-0">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12px] text-slate-600">
          {tramos.length || editando
            ? <>El precio depende de cuánto <b className="font-medium text-slate-800">factura la empresa</b>. Montos netos; la factura suma IVA.</>
            : <>Sin tramos: este plan cobra siempre <b className="font-medium text-slate-800">{pesos(plan.precioBase)}</b> neto ({pesos(conIva(plan.precioBase))} con IVA).</>}
        </p>
        {puedeEditar && !editando && (
          <button onClick={empezar} className={BTN.secundario}><Pencil size={12} /> {tramos.length ? 'Editar tramos' : 'Agregar tramos'}</button>
        )}
      </div>

      {!editando && tramos.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-[#efe8dd] bg-white">
          <div className={`grid ${COL_TRAMO} gap-x-3 border-b border-slate-100 px-3 py-2 ${TH}`}>
            <span>#</span><span>Facturación<span className="hidden sm:inline"> de la empresa</span></span><span className="text-right">Precio neto</span><span className="hidden sm:block text-right">Con IVA</span><span className="text-right" title="Trabajadores de RRHH incluidos sin costo">RRHH</span>
          </div>
          {tramos.map((t, i) => (
            <div key={t.id || i} className={`grid ${COL_TRAMO} items-center gap-x-3 border-b border-slate-50 px-3 py-1.5 text-[13px] last:border-0 ${fondo(i)}`}>
              <span className="tabular-nums text-[11px] text-slate-400">{i + 1}</span>
              <span className="truncate tabular-nums text-slate-700" title={`${pesos(t.min)} a ${pesos(t.max)}`}>
                {Number(t.min) === 0 ? `Hasta ${montoCorto(t.max)}` : `${montoCorto(t.min)} a ${montoCorto(t.max)}`}
              </span>
              <span className="whitespace-nowrap text-right font-medium tabular-nums text-slate-900">{pesos(t.precioNeto)}</span>
              <span className="hidden sm:block whitespace-nowrap text-right tabular-nums text-slate-500">{pesos(conIva(t.precioNeto))}</span>
              <span className="text-right tabular-nums text-slate-600">{t.rrhhGratis || '—'}</span>
            </div>
          ))}
        </div>
      )}

      {editando && (
        <div className="overflow-x-auto rounded-lg border border-[#efe8dd] bg-white">
          <div className="min-w-[34rem]">
            <div className={`grid ${COL_TRAMO_EDIT} gap-x-2 border-b border-slate-100 px-3 py-2 ${TH}`}>
              <span>#</span><span>Factura desde</span><span>Hasta</span><span>Precio neto</span><span title="Trabajadores de RRHH incluidos">RRHH incl.</span><span />
            </div>
            {filas.map((f, i) => (
              <div key={i} className={`grid ${COL_TRAMO_EDIT} items-center gap-x-2 border-b border-slate-50 px-3 py-1.5 last:border-0 ${fondo(i)}`}>
                <span className="tabular-nums text-[11px] text-slate-400">{i + 1}</span>
                <input inputMode="numeric" value={f.min} onChange={(e) => set(i, 'min', montoEnCampo(e.target.value))} className={`${inputCls} text-right tabular-nums`} aria-label={`Desde, tramo ${i + 1}`} />
                <input inputMode="numeric" value={f.max} onChange={(e) => set(i, 'max', montoEnCampo(e.target.value))} className={`${inputCls} text-right tabular-nums`} aria-label={`Hasta, tramo ${i + 1}`} />
                <span>
                  <input inputMode="numeric" value={f.precioNeto} onChange={(e) => set(i, 'precioNeto', montoEnCampo(e.target.value))} className={`${inputCls} text-right tabular-nums`} aria-label={`Precio, tramo ${i + 1}`} />
                  <span className="block text-right text-[11px] text-slate-400">{pesos(conIva(leerMonto(f.precioNeto)))} c/IVA</span>
                </span>
                <input inputMode="numeric" value={f.rrhhGratis} onChange={(e) => set(i, 'rrhhGratis', e.target.value.replace(/\D/g, '').slice(0, 3))} className={`${inputCls} text-right tabular-nums`} aria-label={`RRHH incluidos, tramo ${i + 1}`} />
                <button onClick={() => setFilas((p) => p.filter((_, j) => j !== i))} className={`${icono} hover:text-rose-600`} title="Quitar este tramo" aria-label="Quitar tramo"><Trash2 size={13} /></button>
              </div>
            ))}
            {filas.length === 0 && <p className="px-3 py-3 text-[12px] text-slate-400">Sin tramos: el plan cobrará siempre su precio base.</p>}
          </div>
        </div>
      )}

      {avisos.length > 0 && (
        <ul className="mt-2 space-y-1">
          {avisos.map((a, k) => (
            <li key={k} className={`flex items-start gap-1.5 text-[12px] ${a.grave ? 'text-rose-700' : 'text-amber-800'}`}>
              <AlertTriangle size={12} className="mt-px shrink-0" /> {a.texto}
            </li>
          ))}
        </ul>
      )}
      {!editando && ultimoTope !== null && (
        <p className="mt-2 flex items-start gap-1.5 text-[12px] text-slate-500">
          <Info size={12} className="mt-px shrink-0" /> Una empresa que facture más de {pesos(ultimoTope)} no cae en ningún tramo.
        </p>
      )}

      {editando && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button onClick={agregar} className={BTN.secundario}><Plus size={13} /> Agregar tramo</button>
          <span className="flex-1" />
          <button onClick={() => setEditando(false)} className={BTN.secundario}>Cancelar</button>
          <button disabled={guardando || !escaleraGuardable(filas)} onClick={guardar} className={BTN.guardar}
            title={escaleraGuardable(filas) ? '' : 'Corrige lo marcado en rojo'}>
            {guardando ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Guardar tramos
          </button>
        </div>
      )}
    </div>
  );
}

// ── Planes ──────────────────────────────────────────────────────────────
function Planes({ planes, puedeEditar, creando, setCreando, recargar }) {
  const [abierto, setAbierto] = useState(null);
  const [editando, setEditando] = useState(null);
  const eliminar = async (p) => {
    if (!window.confirm(`¿Eliminar el plan «${p.nombre}»? No se puede deshacer.`)) return;
    try {
      await leer(await eliminarPlanApi(getSessionId(), p.id));
      toast({ title: 'Plan eliminado', description: p.nombre });
      recargar();
    } catch (e) { toast({ variant: 'destructive', title: 'No se pudo eliminar', description: e.message }); }
  };

  return (
    <section className="rounded-xl border border-[#e8e0d2] bg-white">
      <div className={`hidden md:grid ${COL_PLAN} gap-x-4 border-b border-slate-100 px-4 py-2.5 ${TH}`}>
        <span className="pl-6">Plan</span><span>Se cobra</span><span className="text-right">Precio neto</span><span className="text-right">Con IVA</span>
        <span className="text-right">Tramos</span><span className="text-right" title="Empresas activas con este plan en su ficha">Clientes</span><span />
      </div>
      {creando && <FormPlan onCancelar={() => setCreando(false)} onGuardado={() => { setCreando(false); recargar(); }} />}
      {planes.length === 0 && !creando && <p className="px-4 py-10 text-center text-[13px] text-slate-500">Todavía no hay planes.</p>}
      {planes.map((p) => {
        if (editando === p.id) {
          return <FormPlan key={p.id} plan={p} onCancelar={() => setEditando(null)} onGuardado={() => { setEditando(null); recargar(); }} />;
        }
        const r = rangoPlan(p);
        const abiertoEste = abierto === p.id;
        const enUso = p.clientesActivos > 0 || p.empresas > 0;
        return (
          <div key={p.id}>
            <div role="button" tabIndex={0} onClick={() => setAbierto(abiertoEste ? null : p.id)} onKeyDown={(e) => { if (e.key === 'Enter') setAbierto(abiertoEste ? null : p.id); }}
              className={`grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] ${COL_PLAN} items-center gap-x-4 gap-y-1 border-b border-slate-100 px-4 py-2.5 hover:bg-slate-50/70 ${abiertoEste ? 'bg-slate-50/70' : ''}`}>
              <span className="flex min-w-0 items-center gap-2">
                <ChevronRight size={14} className={`shrink-0 text-slate-300 transition-transform ${abiertoEste ? 'rotate-90' : ''}`} />
                <span className="truncate text-[13px] font-medium text-slate-900">{p.nombre}</span>
              </span>
              <span className="md:hidden text-right text-[13px] font-medium tabular-nums text-slate-900">{textoRango(r)}</span>
              <span className="col-span-2 ml-6 flex flex-wrap items-center gap-1.5 md:col-span-1 md:ml-0">
                <Cobro periodicidad={p.periodicidad} />
                <span className="text-[12px] text-slate-500 md:hidden">· {r.porTramos ? `${p.tramos.length} tramo${p.tramos.length === 1 ? '' : 's'}` : 'precio único'} · {p.clientesActivos} cliente{p.clientesActivos === 1 ? '' : 's'}</span>
              </span>
              <span className="hidden md:block text-right text-[13px] font-medium tabular-nums text-slate-900">{textoRango(r)}</span>
              <span className="hidden md:block text-right text-[12px] tabular-nums text-slate-500">{textoRango({ min: conIva(r.min), max: conIva(r.max) })}</span>
              <span className="hidden md:block text-right text-[12px] text-slate-600">{r.porTramos ? p.tramos.length : <span className="text-slate-400">único</span>}</span>
              <span className="hidden md:block text-right text-[12px] tabular-nums text-slate-700" title={`${p.clientesActivos} activos · ${p.empresas} en el historial`}>{p.clientesActivos}</span>
              <span className="hidden md:flex justify-end gap-0.5" onClick={(e) => e.stopPropagation()}>
                {puedeEditar && (
                  <>
                    <button onClick={() => setEditando(p.id)} className={icono} title="Editar nombre, cobro y precio base" aria-label="Editar plan"><Pencil size={13} /></button>
                    <button onClick={() => eliminar(p)} disabled={enUso} className={`${icono} hover:text-rose-600`} aria-label="Eliminar plan"
                      title={enUso ? `No se puede eliminar: ${p.clientesActivos} cliente(s) activo(s) y ${p.empresas} en el historial` : 'Eliminar plan'}><Trash2 size={13} /></button>
                  </>
                )}
              </span>
            </div>
            {abiertoEste && (
              <>
                {puedeEditar && (
                  <div className="flex gap-2 border-b border-slate-100 bg-[#faf8f5] px-4 pt-2 md:hidden">
                    <button onClick={() => setEditando(p.id)} className={BTN.secundario}><Pencil size={12} /> Editar plan</button>
                  </div>
                )}
                <Escalera plan={p} puedeEditar={puedeEditar} onGuardado={recargar} />
              </>
            )}
          </div>
        );
      })}
    </section>
  );
}

// ── Servicios ───────────────────────────────────────────────────────────
function FormServicio({ servicio, categorias, onCancelar, onGuardado }) {
  const [f, setF] = useState({
    nombre: servicio?.nombre || '', categoria: servicio?.categoria || categorias[0] || 'Soporte',
    descripcion: servicio?.descripcion || '', esCritico: servicio?.esCritico === true,
  });
  const [guardando, setGuardando] = useState(false);
  const guardar = async () => {
    if (!f.nombre.trim()) return toast({ variant: 'destructive', title: 'El servicio necesita un nombre' });
    setGuardando(true);
    try {
      const cuerpo = { nombre: f.nombre.trim(), categoria: f.categoria, descripcion: f.descripcion.trim(), esCritico: f.esCritico };
      if (servicio) await leer(await actualizarServicioApi(getSessionId(), servicio.id, cuerpo));
      else await leer(await crearServicioApi(getSessionId(), cuerpo));
      toast({ title: servicio ? 'Servicio actualizado' : 'Servicio creado', description: cuerpo.nombre });
      onGuardado();
    } catch (e) {
      toast({ variant: 'destructive', title: 'No se pudo guardar', description: e.message });
    } finally { setGuardando(false); }
  };
  const teclas = (e) => { if (e.key === 'Escape') onCancelar(); };
  return (
    <div className="grid gap-2 border-b border-slate-100 bg-[#faf8f5] px-4 py-3 sm:grid-cols-[minmax(0,1fr)_10rem]" onKeyDown={teclas}>
      <label className="block"><span className="mb-1 block text-[11px] text-slate-500">Nombre</span>
        <input autoFocus value={f.nombre} onChange={(e) => setF((p) => ({ ...p, nombre: e.target.value.slice(0, 150) }))} onKeyDown={(e) => { if (e.key === 'Enter') guardar(); }} className={inputCls} /></label>
      <label className="block"><span className="mb-1 block text-[11px] text-slate-500">Categoría</span>
        <select value={f.categoria} onChange={(e) => setF((p) => ({ ...p, categoria: e.target.value }))} className={inputCls}>
          {categorias.map((c) => <option key={c}>{c}</option>)}
        </select></label>
      <label className="block sm:col-span-2"><span className="mb-1 block text-[11px] text-slate-500">Descripción (qué incluye)</span>
        <input value={f.descripcion} onChange={(e) => setF((p) => ({ ...p, descripcion: e.target.value.slice(0, 300) }))} className={inputCls} placeholder="Ej: Declaración mensual del F29 y pago del IVA" /></label>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
        <label className="flex items-center gap-2 text-[13px] text-slate-700">
          <input type="checkbox" checked={f.esCritico} onChange={(e) => setF((p) => ({ ...p, esCritico: e.target.checked }))} className="accent-[#199b4d]" />
          Marcar como crítico
        </label>
        <span className="flex-1" />
        <button onClick={onCancelar} className={BTN.secundario}>Cancelar</button>
        <button disabled={guardando} onClick={guardar} className={BTN.guardar}>{guardando ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} {servicio ? 'Guardar' : 'Crear servicio'}</button>
      </div>
    </div>
  );
}

function Servicios({ servicios, categorias, puedeEditar, creando, setCreando, recargar }) {
  const [q, setQ] = useState('');
  const [categoria, setCategoria] = useState('');
  const [inactivos, setInactivos] = useState(false);
  const [editando, setEditando] = useState(null);
  const [ocupado, setOcupado] = useState(null);
  const grupos = agruparServicios(servicios, categorias, { q, categoria, inactivos });
  const conteo = conteoPorCategoria(servicios, inactivos);
  const nInactivos = servicios.filter((s) => !s.activo).length;
  const total = Object.values(conteo).reduce((a, b) => a + b, 0);

  const alternar = async (s) => {
    setOcupado(s.id);
    try {
      await leer(await actualizarServicioApi(getSessionId(), s.id, { activo: !s.activo }));
      toast({ title: s.activo ? 'Servicio desactivado' : 'Servicio activado', description: s.nombre });
      recargar();
    } catch (e) { toast({ variant: 'destructive', title: 'No se pudo cambiar', description: e.message }); }
    finally { setOcupado(null); }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
        <div className="relative min-w-0 lg:w-72 shrink-0">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar servicio" className={`${inputCls} h-9 rounded-lg pl-8`} />
          {q && <button onClick={() => setQ('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700" aria-label="Limpiar"><X size={13} /></button>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {[['', 'Todas', total], ...categorias.map((c) => [c, c, conteo[c] || 0])].map(([v, t, n]) => (
            <FilterChip key={t} label={t} value={n} active={categoria === v} onClick={() => setCategoria(v)} />
          ))}
        </div>
        <span className="flex-1" />
        {nInactivos > 0 && (
          <label className="flex items-center gap-1.5 text-[12px] text-slate-600">
            <input type="checkbox" checked={inactivos} onChange={(e) => setInactivos(e.target.checked)} className="accent-[#199b4d]" /> Ver inactivos ({nInactivos})
          </label>
        )}
      </div>

      <section className="rounded-xl border border-[#e8e0d2] bg-white">
        <div className={`hidden md:grid ${COL_SERV} gap-x-4 border-b border-slate-100 px-4 py-2.5 ${TH}`}>
          <span>Servicio</span><span className="text-right" title="Empresas que lo tienen contratado">Clientes</span><span>Estado</span><span />
        </div>
        {creando && <FormServicio categorias={categorias} onCancelar={() => setCreando(false)} onGuardado={() => { setCreando(false); recargar(); }} />}
        {grupos.length === 0 && <p className="px-4 py-10 text-center text-[13px] text-slate-500">Ningún servicio coincide.</p>}
        {grupos.map((g) => (
          <div key={g.categoria}>
            <div className="flex items-center gap-2 border-b border-slate-100 bg-[#faf8f5] px-4 py-2 text-[12px] font-medium text-slate-600">
              {g.categoria} <span className="tabular-nums text-slate-400">{g.servicios.length}</span>
            </div>
            {g.servicios.map((s) => (editando === s.id
              ? <FormServicio key={s.id} servicio={s} categorias={categorias} onCancelar={() => setEditando(null)} onGuardado={() => { setEditando(null); recargar(); }} />
              : (
                <div key={s.id} className={`grid grid-cols-[minmax(0,1fr)_auto] ${COL_SERV} items-center gap-x-4 gap-y-1 border-b border-slate-100 px-4 py-2 last:border-0 hover:bg-slate-50/60 ${s.activo ? '' : 'opacity-60'}`}>
                  <span className="min-w-0">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-[13px] text-slate-900">{s.nombre}</span>
                      {s.esCritico && <Chip tono="slate">Crítico</Chip>}
                    </span>
                    <span className="block truncate text-[12px] text-slate-500">{s.descripcion || 'Sin descripción'}</span>
                  </span>
                  <span className="text-right text-[12px] tabular-nums text-slate-600 md:block">{s.empresas || <span className="text-slate-300">0</span>}<span className="text-slate-400 md:hidden"> clientes</span></span>
                  <span className="col-span-2 flex items-center justify-between md:col-span-1">
                    {puedeEditar
                      ? <Interruptor checked={s.activo} disabled={ocupado === s.id} onChange={() => alternar(s)} etiqueta={s.activo ? 'Se ofrece' : 'No se ofrece'} />
                      : <span className="text-[12px] text-slate-500">{s.activo ? 'Se ofrece' : 'No se ofrece'}</span>}
                    {puedeEditar && <button onClick={() => setEditando(s.id)} className={`${icono} md:hidden`} aria-label="Editar servicio"><Pencil size={13} /></button>}
                  </span>
                  <span className="hidden md:flex justify-end">
                    {puedeEditar && <button onClick={() => setEditando(s.id)} className={icono} title="Editar" aria-label="Editar servicio"><Pencil size={13} /></button>}
                  </span>
                </div>
              )))}
          </div>
        ))}
      </section>
      <p className="text-[12px] text-slate-500">Un servicio no se borra: se deja de ofrecer. Así no desaparece del historial de quien ya lo contrató.</p>
    </div>
  );
}

// ── El panel ────────────────────────────────────────────────────────────
export default function CatalogoPanel() {
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [vista, setVistaEstado] = useState(() => leerLS(LS_VISTA, 'planes'));
  const [creando, setCreando] = useState(false);
  const puedeEditar = getUser().rol === 'Administrador';
  const setVista = (v) => { setVistaEstado(v); guardarLS(LS_VISTA, v); setCreando(false); };

  const cargar = useCallback(async () => {
    setError(null);
    try { setDatos(await leer(await catalogoApi(getSessionId()))); }
    catch (e) { setError(e.message || 'No se pudo cargar el catálogo.'); }
    finally { setCargando(false); }
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  if (cargando) return <div className="flex items-center justify-center py-20 text-slate-400"><Loader2 className="animate-spin" /></div>;
  if (error) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-20 text-center">
        <AlertTriangle className="text-amber-500" size={24} />
        <p className="text-[12px] text-slate-500">{error}</p>
        <button onClick={cargar} className={BTN.secundario}>Reintentar</button>
      </div>
    );
  }
  const planes = datos.planes || [];
  const servicios = datos.servicios || [];
  const categorias = datos.categorias || ['Tributaria', 'Contabilidad', 'RRHH', 'Soporte', 'Legal'];
  const activos = servicios.filter((s) => s.activo).length;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto p-px">
      {/* Mismo encabezado que Clientes y Métricas (16-12-2026): el título va
          sobre el fondo, no dentro de una tarjeta, y las pestañas son el mismo
          selector que Activos / De baja. */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <h1 className="text-[22px] font-semibold tracking-[-0.01em] text-slate-900">Catálogo</h1>
          <p className="mt-0.5 text-[13px] text-slate-500">Planes y servicios que ofrece la oficina. Los precios son netos: la factura les suma IVA.</p>
        </div>
        {puedeEditar && !creando && (
          <button onClick={() => setCreando(true)} className={`${BTN.primario} self-start md:self-auto`}><Plus size={14} /> {vista === 'planes' ? 'Nuevo plan' : 'Nuevo servicio'}</button>
        )}
      </div>
      <div className="inline-flex w-fit rounded-lg bg-[#efebe3] p-0.5" role="tablist" aria-label="Catálogo">
        {[['planes', Package, 'Planes', planes.length], ['servicios', Wrench, 'Servicios', activos]].map(([id, Ic, t, n]) => (
          <button key={id} role="tab" aria-selected={vista === id} onClick={() => setVista(id)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium transition-colors ${vista === id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}>
            <Ic size={14} className={vista === id ? 'text-slate-500' : 'text-slate-400'} /> {t} <span className="tabular-nums text-slate-400">{n}</span>
          </button>
        ))}
      </div>

      {!puedeEditar && (
        <p className="flex items-center gap-2 rounded-lg border border-[#e8e0d2] bg-white px-3 py-2 text-[12.5px] text-slate-600"><Info size={14} className="shrink-0 text-slate-400" /> Puedes mirar el catálogo, pero solo un administrador lo modifica.</p>
      )}

      {vista === 'planes'
        ? <Planes planes={planes} puedeEditar={puedeEditar} creando={creando} setCreando={setCreando} recargar={cargar} />
        : <Servicios servicios={servicios} categorias={categorias} puedeEditar={puedeEditar} creando={creando} setCreando={setCreando} recargar={cargar} />}
    </div>
  );
}
