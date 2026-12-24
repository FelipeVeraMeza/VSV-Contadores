// Plantillas por plan y ajustes de los contratos · 24-12-2026
import { useMemo, useRef, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/components/ui/use-toast';
import { Boton, Campo, Modal, PanelLateral, Pildoras, Seccion, inputCls } from '@/components/declaraciones/comunes';
import { leerOFallar } from '@/services/declaracionesService';
import { abrirPdf, contratosApi, pdfVista } from '@/services/contratosService';
import { MODELO_BASE, VARIABLES, problemasDePlantilla } from '@/lib/documentoFirma';
import LienzoFirma from './LienzoFirma';
import { dia } from './piezas';

const mal = (e) => toast({ variant: 'destructive', title: 'No se pudo', description: e.message });

function Plantillas({ datos, sid, esAdmin, onCambio }) {
  const planes = datos.planes.filter((p) => p.incluido);
  const [planId, setPlanId] = useState(planes[0]?.id || null);
  const plan = planes.find((p) => p.id === planId);
  const de = (e) => datos.plantillas.find((t) => t.planId === planId && t.estado === e) || null;
  const borrador = de('borrador'); const aprobada = de('aprobada');
  const partida = () => { const t = borrador || aprobada; return { titulo: t?.titulo || `Contrato de servicios de contabilidad, plan ${plan?.nombre || ''}`, cuerpo: t?.cuerpo || MODELO_BASE, precioBase: t?.precioBase || plan?.precioBase || '' }; };
  const [f, setF] = useState(partida); const [visto, setVisto] = useState(planId);
  const [ocupado, setOcupado] = useState(null); const [prueba, setPrueba] = useState(false); const [empresa, setEmpresa] = useState('');
  const area = useRef(null);
  if (visto !== planId) { setVisto(planId); setF(partida()); }
  const guardado = borrador || aprobada;
  const cambiado = !guardado || f.titulo !== guardado.titulo || f.cuerpo.trim() !== guardado.cuerpo.trim() || Number(f.precioBase) !== Number(guardado.precioBase || 0);
  const tocado = JSON.stringify(f) !== JSON.stringify(partida());
  const problemas = useMemo(() => problemasDePlantilla(f), [f]);
  const poner = (clave) => {
    const a = area.current; const i = a?.selectionStart ?? f.cuerpo.length; const j = a?.selectionEnd ?? i; const t = `{{${clave}}}`;
    setF({ ...f, cuerpo: f.cuerpo.slice(0, i) + t + f.cuerpo.slice(j) });
    setTimeout(() => { a?.focus(); a?.setSelectionRange(i + t.length, i + t.length); }, 0);
  };
  const hacer = async (que, fn, listo) => { setOcupado(que); try { const r = await fn(); if (listo) toast({ title: listo }); await onCambio(); return r; } catch (e) { mal(e); return null; } finally { setOcupado(null); } };
  const guardar = () => leerOFallar(contratosApi.guardarPlantilla(sid, { planId, ...f }));
  const candidatos = datos.items.filter((i) => i.planId === planId);
  if (!planes.length) return <p className="text-[13px] text-slate-600">No hay planes de contabilidad. Elígelos en Ajustes.</p>;
  return (
    <div className="space-y-3">
      <Pildoras valor={planId} onChange={(id) => { if (!tocado || window.confirm('Hay cambios sin guardar. ¿Cambiar de plan igual?')) setPlanId(id); }} opciones={planes.map((p) => ({ id: p.id, label: p.nombre, n: p.clientes }))} />
      <p className="text-[13px] text-slate-600">
        {aprobada ? `En uso la versión ${aprobada.version}, aprobada por ${aprobada.aprobadaPor || 'gerencia'} el ${dia(aprobada.aprobadaAt)}.` : 'Este plan todavía no tiene un texto aprobado.'}
        {borrador ? ` Hay un borrador (versión ${borrador.version}) sin aprobar.` : ''}
      </p>
      <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
        <Campo label="Título"><input value={f.titulo} maxLength={200} readOnly={!esAdmin} onChange={(e) => setF({ ...f, titulo: e.target.value })} className={inputCls} /></Campo>
        <Campo label="Valor base, sin IVA"><input inputMode="numeric" readOnly={!esAdmin} value={f.precioBase ? Number(f.precioBase).toLocaleString('es-CL') : ''} onChange={(e) => setF({ ...f, precioBase: Number(e.target.value.replace(/\D/g, '')) || '' })} className={inputCls} /></Campo>
      </div>
      <Campo label="Texto del contrato" ayuda="«# » al principio de una línea hace un título y «- » un punto de lista. Una línea en blanco separa párrafos.">
        <textarea ref={area} rows={18} maxLength={60000} readOnly={!esAdmin} value={f.cuerpo} onChange={(e) => setF({ ...f, cuerpo: e.target.value })} className={`${inputCls} leading-relaxed`} />
      </Campo>
      {esAdmin && <div className="flex flex-wrap gap-1.5" aria-label="Datos del cliente">{VARIABLES.map((v) => <button key={v.clave} type="button" title={`Ejemplo: ${v.ejemplo}`} onClick={() => poner(v.clave)} className="rounded-md border border-[#e8e2d6] bg-white px-2 py-1 text-xs text-slate-600 hover:border-emerald-300 hover:text-emerald-800">{v.etiqueta}</button>)}</div>}
      {problemas.length > 0 && <ul className="list-disc rounded-lg border border-amber-200 bg-amber-50 py-2 pl-7 pr-3 text-[13px] text-amber-900">{problemas.map((p) => <li key={p}>{p}</li>)}</ul>}
      <div className="flex flex-wrap gap-2">
        <Boton cargando={ocupado === 'ver'} onClick={() => hacer('ver', () => abrirPdf(pdfVista(sid, { ...f, planId })))}>Ver cómo queda</Boton>
        {esAdmin && <>
          <Boton cargando={ocupado === 'guardar'} disabled={!cambiado} onClick={() => hacer('guardar', guardar, 'Borrador guardado')}>Guardar borrador</Boton>
          <Boton disabled={!guardado || cambiado || !candidatos.length} title={cambiado ? 'Guarda primero' : ''} onClick={() => { setEmpresa(candidatos[0]?.empresaId || ''); setPrueba(true); }}>Mandarme una prueba</Boton>
          <Boton primario cargando={ocupado === 'aprobar'} disabled={problemas.length > 0 || (!cambiado && !borrador)}
            onClick={() => { if (window.confirm(`¿Aprobar este texto para los contratos del plan ${plan.nombre}? Los ya generados conservan el texto con que se hicieron.`)) hacer('aprobar', async () => { const g = cambiado || !borrador ? await guardar() : borrador; await leerOFallar(contratosApi.aprobarPlantilla(sid, g.id)); }, 'Texto aprobado'); }}>Aprobar este texto</Boton>
        </>}
      </div>
      {prueba && (
        <Modal titulo="Mandarme una prueba" onCerrar={() => setPrueba(false)} pie={<><Boton onClick={() => setPrueba(false)}>Cancelar</Boton><Boton primario cargando={ocupado === 'prueba'} onClick={async () => { const r = await hacer('prueba', () => leerOFallar(contratosApi.probar(sid, empresa))); if (r) { setPrueba(false); toast({ title: 'Prueba enviada', description: `Llegó a ${r.para}` }); } }}>Mandar la prueba</Boton></>}>
          <p className="text-[13px] text-slate-700">Llega a tu correo, no al del cliente. Va marcada «Prueba, sin validez» y puedes firmarla completa. Para firmar usa el RUT del representante de ese cliente; si no tiene, 11.111.111-1.</p>
          <Campo label="Con los datos de"><select value={empresa} onChange={(e) => setEmpresa(e.target.value)} className={inputCls}>{candidatos.map((c) => <option key={c.empresaId} value={c.empresaId}>{c.empresa}</option>)}</select></Campo>
        </Modal>
      )}
    </div>
  );
}

function Ajustes({ datos, sid, esAdmin, onCambio }) {
  const c = datos.config;
  const [f, setF] = useState({ firmaNombre: c.firmaNombre, firmaRut: c.firmaRut, firmaCargo: c.firmaCargo, vigenciaDias: c.vigenciaDias, recordatorios: c.recordatorios.join(', '), alertaDias: c.alertaDias, recordatoriosActivos: c.recordatoriosActivos, automatico: c.automatico, planes: datos.planes.filter((p) => p.incluido).map((p) => p.id) });
  const [dibujar, setDibujar] = useState(false); const [trazo, setTrazo] = useState(null); const [ocupado, setOcupado] = useState(false);
  const campo = (k) => ({ value: f[k], readOnly: !esAdmin, onChange: (e) => setF({ ...f, [k]: e.target.value }), className: inputCls });
  const marca = (k) => ({ type: 'checkbox', checked: f[k], disabled: !esAdmin, onChange: (e) => setF({ ...f, [k]: e.target.checked }), className: 'mt-0.5' });
  const guardar = async (extra = {}) => {
    setOcupado(true);
    try { await leerOFallar(contratosApi.ajustes(sid, { ...f, vigenciaDias: Number(f.vigenciaDias), alertaDias: Number(f.alertaDias), ...extra })); toast({ title: 'Ajustes guardados' }); setDibujar(false); setTrazo(null); await onCambio(); } catch (e) { mal(e); } finally { setOcupado(false); }
  };
  return (
    <div className="space-y-3">
      <Seccion titulo="Quién firma por nosotros">
        <div className="grid gap-3 sm:grid-cols-3"><Campo label="Nombre"><input {...campo('firmaNombre')} maxLength={150} /></Campo><Campo label="RUT"><input {...campo('firmaRut')} maxLength={15} /></Campo><Campo label="Cargo"><input {...campo('firmaCargo')} maxLength={100} /></Campo></div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-slate-600">
          <span>{c.tieneImagen ? 'La firma está guardada y se pone en cada contrato firmado.' : 'Sin firma dibujada: los contratos salen solo con el nombre.'}</span>
          {esAdmin && !dibujar && <Boton onClick={() => setDibujar(true)}>{c.tieneImagen ? 'Cambiar la firma' : 'Dibujar la firma'}</Boton>}
        </div>
        {dibujar && <div className="mt-3 max-w-md"><LienzoFirma onCambio={setTrazo} /><div className="mt-2 flex gap-2"><Boton primario disabled={!trazo} cargando={ocupado} onClick={() => guardar({ firmaImagen: trazo })}>Guardar la firma</Boton><Boton onClick={() => setDibujar(false)}>Cancelar</Boton></div></div>}
      </Seccion>
      <Seccion titulo="Plazos y recordatorios">
        <div className="grid gap-3 sm:grid-cols-3"><Campo label="Días que sirve el enlace"><input type="number" min={1} max={365} {...campo('vigenciaDias')} /></Campo><Campo label="Recordar a los días"><input {...campo('recordatorios')} placeholder="3, 7, 15" /></Campo><Campo label="Avisar al equipo al día"><input type="number" min={1} max={365} {...campo('alertaDias')} /></Campo></div>
        <label className="mt-3 flex items-start gap-2 text-[13px] text-slate-700"><input {...marca('recordatoriosActivos')} /><span>Mandar recordatorios solos, de lunes a viernes a las 10:00. Se detienen cuando el cliente firma, lo rechaza o pide corregir.</span></label>
      </Seccion>
      <Seccion titulo="Contratos nuevos">
        <label className="flex items-start gap-2 text-[13px] text-slate-700"><input {...marca('automatico')} /><span>Generar el contrato cuando a un cliente se le asigna o cambia el plan. Queda pendiente de revisión: nunca se envía solo. Vale desde que se enciende, no para los clientes de antes.</span></label>
      </Seccion>
      <Seccion titulo="Planes que llevan contrato de contabilidad">
        <div className="flex flex-wrap gap-x-5 gap-y-2">{datos.planes.map((p) => <label key={p.id} className="flex items-center gap-2 text-[13px] text-slate-700"><input type="checkbox" disabled={!esAdmin} checked={f.planes.includes(p.id)} onChange={(e) => setF({ ...f, planes: e.target.checked ? [...f.planes, p.id] : f.planes.filter((x) => x !== p.id) })} />{p.nombre}</label>)}</div>
      </Seccion>
      {esAdmin ? <Boton primario cargando={ocupado} disabled={!f.planes.length} onClick={() => guardar()}>Guardar los ajustes</Boton> : <p className="text-[13px] text-slate-500">Solo un administrador cambia los ajustes.</p>}
    </div>
  );
}

export default function AjustesContratos({ datos, esAdmin, onCerrar, onCambio }) {
  const { user } = useAuth(); const [vista, setVista] = useState('plantillas');
  const comun = { datos, sid: user?.sessionId, esAdmin, onCambio };
  return (
    <PanelLateral abierto onCerrar={onCerrar} titulo="Plantillas y ajustes" subtitulo="Contratos de contabilidad">
      <div className="space-y-4 p-4">
        <Pildoras valor={vista} onChange={setVista} opciones={[{ id: 'plantillas', label: 'Texto por plan' }, { id: 'ajustes', label: 'Ajustes' }]} />
        {vista === 'plantillas' ? <Plantillas {...comun} /> : <Ajustes {...comun} />}
      </div>
    </PanelLateral>
  );
}
