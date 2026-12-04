// ============================================================================
// OPERACIÓN RENTA · LAS PÁGINAS DEL EQUIPO · 04-12-2026
// ----------------------------------------------------------------------------
// Quién abrió el formulario, quién lo envió (y si fue más de una vez) y las
// novedades de la renta de cada cliente, sin entrar ficha por ficha. Cada
// sub-página del menú lateral (?sub=) es una de estas; el detalle de un cliente
// es un panel lateral que se abre desde cualquiera de ellas.
// Es de toda la cartera: no depende de la empresa elegida arriba.
// ============================================================================
import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, ExternalLink, Link2, Loader2, Search } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { Boton, EtiquetaEstado, Kpi, PanelLateral, Pildoras, Seccion, clp, fechaHora, inputCls } from '@/components/declaraciones/comunes';
import { ESTADO_RENTA, TIPO_EVENTO_RENTA } from '@/lib/rentaFormulario';
import { formatRut } from '@/lib/rut';
import { rutaApp } from '@/lib/rutaApp';
import {
    agregarNovedadRentaApi, clavesRentaApi, clienteRentaApi, panelRentaApi, revisadoRentaApi,
} from '@/services/rentaService';

export const enlaceFormulario = (rut) => `${window.location.origin}${rutaApp('/formulario-renta')}${rut ? `?rut=${rut.replace(/\./g, '')}` : ''}`;

export const copiarEnlace = async (rut) => {
    try {
        await navigator.clipboard.writeText(enlaceFormulario(rut));
        toast({ title: 'Link copiado' });
    } catch { toast({ variant: 'destructive', title: 'No se pudo copiar', description: enlaceFormulario(rut) }); }
};

export const usePanelRenta = (sid, anio) => useQuery({
    queryKey: ['renta-panel', anio], queryFn: () => panelRentaApi(sid, anio), enabled: !!sid,
});

/** «hoy», «ayer», «hace 5 días» */
const haceCuanto = (v) => {
    const dia = (d) => Date.parse(`${new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' })}T12:00:00Z`);
    const n = Math.round((dia(Date.now()) - dia(v)) / 86400000);
    return n <= 0 ? 'hoy' : n === 1 ? 'ayer' : `hace ${n} días`;
};

const textoEvento = (tipo, texto) => texto || TIPO_EVENTO_RENTA[tipo];
const nombreClave = (k) => (k === 'empresa' ? 'empresa' : k === 'representante' ? 'representante legal' : `socio ${k.slice(5)}`);

const Cargando = () => <Loader2 className="animate-spin text-slate-400" />;

const Dato = ({ label, children }) => (
    <div className="flex justify-between gap-4 border-b border-slate-100 py-1.5 text-[13px] last:border-0">
        <span className="text-slate-500">{label}</span>
        <span className="text-right text-slate-900 break-words min-w-0">{children ?? '—'}</span>
    </div>
);

/** Una fila de la lista de novedades o de «por revisar». */
const FilaNovedad = ({ titulo, texto, fecha, onClick }) => (
    <li className="border-t border-slate-100 first:border-0">
        <button type="button" onClick={onClick} className="flex w-full justify-between gap-4 px-4 py-2 text-left text-[13px] hover:bg-slate-50">
            <span className="min-w-0">
                <span className="font-medium text-slate-900">{titulo}</span>
                {texto && <span className="block break-words text-slate-600">{texto}</span>}
            </span>
            {fecha && <span className="shrink-0 text-[12px] text-slate-500" title={fechaHora(fecha)}>{haceCuanto(fecha)}</span>}
        </button>
    </li>
);

const quienYQue = (n) => `${textoEvento(n.tipo, n.texto)}${n.usuarioNombre ? ` · ${n.usuarioNombre}` : ''}`;

// ---------------------------------------------------------------------------
// DASHBOARD
// ---------------------------------------------------------------------------
export const DashboardRenta = ({ data, anio, onAbrir, onIr }) => {
    const cuenta = useMemo(() => {
        const n = {};
        for (const c of data.clientes) n[c.estado] = (n[c.estado] || 0) + 1;
        return n;
    }, [data]);
    const total = data.clientes.length;
    const respondieron = (cuenta.recibido || 0) + (cuenta.revisado || 0);
    const pct = total ? Math.round((respondieron / total) * 100) : 0;
    const porRevisar = data.clientes.filter((c) => c.estado === 'recibido')
        .sort((a, b) => String(a.enviadoAt).localeCompare(String(b.enviadoAt)));
    const repetidos = data.clientes.filter((c) => c.version > 1).length;

    return (
        <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                {Object.entries(ESTADO_RENTA).map(([id, info]) => (
                    <Kpi key={id} label={info.label} value={cuenta[id] || 0} onClick={() => onIr('clientes', { estado: id })} />
                ))}
            </div>
            <Seccion titulo={`Avance de la renta ${anio}`}>
                <div className="flex items-baseline justify-between gap-3 text-[13px]">
                    <span className="text-slate-700">{respondieron} de {total} clientes enviaron el formulario</span>
                    <span className="font-semibold tabular-nums text-slate-900">{pct}%</span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
                </div>
                {repetidos > 0 && (
                    <p className="mt-2 text-[12px] text-amber-800">{repetidos} cliente{repetidos === 1 ? '' : 's'} lo envió más de una vez.</p>
                )}
            </Seccion>
            <div className="grid items-start gap-4 lg:grid-cols-2">
                <Seccion titulo={`Por revisar · ${porRevisar.length}`} className="overflow-hidden">
                    {porRevisar.length ? (
                        <ol className="-mx-4 -my-3">
                            {porRevisar.slice(0, 8).map((c) => (
                                <FilaNovedad key={c.id} titulo={c.razonSocial} fecha={c.enviadoAt}
                                    texto={c.version > 1 ? `${c.version} envíos` : null} onClick={() => onAbrir(c)} />
                            ))}
                        </ol>
                    ) : <p className="text-[13px] text-slate-500">No hay formularios esperando revisión.</p>}
                    {porRevisar.length > 8 && (
                        <button type="button" onClick={() => onIr('clientes', { estado: 'recibido' })}
                            className="mt-3 flex items-center gap-1 text-[12px] text-slate-600 hover:text-slate-900">Ver los {porRevisar.length} <ChevronRight size={13} /></button>
                    )}
                </Seccion>
                <Seccion titulo="Últimas novedades" className="overflow-hidden">
                    {data.novedades.length ? (
                        <ol className="-mx-4 -my-3">
                            {data.novedades.slice(0, 8).map((n) => (
                                <FilaNovedad key={n.id} titulo={n.razonSocial} texto={quienYQue(n)} fecha={n.createdAt}
                                    onClick={() => onAbrir(data.clientes.find((c) => c.id === n.empresaId))} />
                            ))}
                        </ol>
                    ) : <p className="text-[13px] text-slate-500">Todavía no hay movimientos de la renta {anio}.</p>}
                    {data.novedades.length > 8 && (
                        <button type="button" onClick={() => onIr('novedades')}
                            className="mt-3 flex items-center gap-1 text-[12px] text-slate-600 hover:text-slate-900">Ver todas <ChevronRight size={13} /></button>
                    )}
                </Seccion>
            </div>
        </div>
    );
};

// ---------------------------------------------------------------------------
// CLIENTES
// ---------------------------------------------------------------------------
const calza = (q, nombre, rut) => !q || `${nombre} ${rut || ''} ${(rut || '').replace(/\./g, '')}`.toLowerCase().includes(q);

const Buscador = ({ valor, onChange }) => (
    <div className="relative min-w-[200px] flex-1">
        <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
        <input value={valor} onChange={(e) => onChange(e.target.value)} aria-label="Buscar cliente" placeholder="Buscar cliente" className={`${inputCls} pl-8`} />
    </div>
);

export const ClientesRenta = ({ data, estado, onEstado, onAbrir }) => {
    const [buscar, setBuscar] = useState('');
    const q = buscar.trim().toLowerCase();
    const cuenta = (id) => data.clientes.filter((c) => c.estado === id).length;
    const clientes = data.clientes.filter((c) => (!estado || c.estado === estado) && calza(q, c.razonSocial, c.rut));
    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
                <Pildoras valor={estado || 'todos'} onChange={(id) => onEstado(id === 'todos' ? null : id)} opciones={[
                    { id: 'todos', label: 'Todos', n: data.clientes.length },
                    ...Object.entries(ESTADO_RENTA).map(([id, info]) => ({ id, label: info.label, n: cuenta(id) })),
                ]} />
                <Buscador valor={buscar} onChange={setBuscar} />
            </div>
            <div className="overflow-x-auto rounded-xl border border-[#efe8dd] bg-white">
                <table className="w-full min-w-[680px] text-left text-[13px]">
                    <thead className="bg-slate-50 text-[12px] text-slate-500">
                        <tr>{['Cliente', 'Formulario', 'Último movimiento', 'Responsable'].map((t) => <th key={t} className="px-4 py-2 font-medium">{t}</th>)}</tr>
                    </thead>
                    <tbody>
                        {clientes.map((c) => (
                            <tr key={c.id} onClick={() => onAbrir(c)} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50">
                                <td className="px-4 py-2">
                                    <button type="button" className="text-left font-medium text-slate-900 hover:underline">{c.razonSocial}</button>
                                    <span className="block text-[12px] text-slate-500">{c.rut}</span>
                                </td>
                                <td className="whitespace-nowrap px-4 py-2">
                                    <EtiquetaEstado info={ESTADO_RENTA[c.estado]} />
                                    {c.version > 1 && <span className="ml-2 text-[12px] font-medium text-amber-700">{c.version} envíos</span>}
                                </td>
                                <td className="px-4 py-2 text-slate-700">
                                    {c.ultimoAt && <>
                                        <span className="line-clamp-1">{textoEvento(c.ultimoTipo, c.ultimoTexto)}</span>
                                        <span className="text-[12px] text-slate-500" title={fechaHora(c.ultimoAt)}>{haceCuanto(c.ultimoAt)}</span>
                                    </>}
                                </td>
                                <td className="px-4 py-2 text-slate-600">{c.responsable}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                {!clientes.length && <p className="px-4 py-6 text-center text-[13px] text-slate-500">Ningún cliente calza con la búsqueda.</p>}
            </div>
        </div>
    );
};

// ---------------------------------------------------------------------------
// NOVEDADES
// ---------------------------------------------------------------------------
export const NovedadesRenta = ({ data, anio, onAbrir }) => {
    const [buscar, setBuscar] = useState('');
    const q = buscar.trim().toLowerCase();
    const novedades = data.novedades.filter((n) => calza(q, n.razonSocial));
    return (
        <div className="space-y-3">
            <Buscador valor={buscar} onChange={setBuscar} />
            <ol className="rounded-xl border border-[#efe8dd] bg-white">
                {novedades.map((n) => (
                    <FilaNovedad key={n.id} titulo={n.razonSocial} texto={quienYQue(n)} fecha={n.createdAt}
                        onClick={() => onAbrir(data.clientes.find((c) => c.id === n.empresaId))} />
                ))}
                {!novedades.length && <li className="px-4 py-6 text-center text-[13px] text-slate-500">Sin novedades de la renta {anio}.</li>}
            </ol>
        </div>
    );
};

// ---------------------------------------------------------------------------
// FORMULARIO · el link y lo que se le pregunta al cliente
// ---------------------------------------------------------------------------
const PREGUNTAS = [
    ['Datos de la empresa', 'Correo, RUT del representante legal y las claves del SII de la empresa y del representante. Lo que ya está en la ficha se muestra tapado y lo puede dejar igual.'],
    ['Socios', 'Cantidad de socios; RUT, clave del SII y total de retiros de cada uno; si participan en otras empresas; otros ingresos con su detalle y monto anual.'],
    ['Gastos del año', 'Trabajadores y total de remuneraciones; arriendo con ROL y RUT del propietario; gastos sin factura.'],
];

export const FormularioEnlace = () => (
    <div className="max-w-3xl space-y-4">
        <Seccion titulo="Link para los clientes">
            <p className="mb-3 text-[13px] text-slate-600">
                El cliente entra con el RUT de su empresa, sin cuenta. Desde el detalle de cada cliente
                puedes copiar su link con el RUT ya puesto.
            </p>
            <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[12px] text-slate-700">{enlaceFormulario()}</code>
                <Boton primario onClick={() => copiarEnlace()}><Link2 size={13} /> Copiar</Boton>
                <a href={enlaceFormulario()} target="_blank" rel="noreferrer"
                    className="flex items-center gap-1.5 rounded-lg border border-[#efe8dd] bg-white px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50">
                    <ExternalLink size={13} /> Abrir
                </a>
            </div>
        </Seccion>
        <Seccion titulo="Qué se le pregunta">
            {PREGUNTAS.map(([t, d]) => (
                <div key={t} className="border-b border-slate-100 py-2 last:border-0">
                    <p className="text-[13px] font-medium text-slate-900">{t}</p>
                    <p className="text-[13px] text-slate-600">{d}</p>
                </div>
            ))}
            <p className="mt-2 text-[12px] text-slate-500">
                Se responde una vez por año tributario. Si el cliente lo envía de nuevo, queda como otro envío y el anterior se conserva.
                Las respuestas no cambian la ficha del cliente: quedan para que el equipo las revise.
            </p>
        </Seccion>
    </div>
);

// ---------------------------------------------------------------------------
// DETALLE DE UN CLIENTE (panel lateral)
// ---------------------------------------------------------------------------
const Respuestas = ({ datos: d, empresa }) => {
    const clave = (k, enFicha) => (d.clavesEnviadas.includes(k) ? 'La envió' : enFicha ? 'La de la ficha' : <span className="text-red-600">Falta</span>);
    const cambio = (c) => (d.cambios.includes(c) ? <span className="text-amber-700"> · lo escribió el cliente</span> : null);
    return (
        <>
            <Dato label="Correo">{d.correo}{cambio('correo')}</Dato>
            <Dato label="Clave SII empresa">{clave('empresa', empresa.tieneClaveEmpresa)}</Dato>
            <Dato label="RUT representante legal">{formatRut(d.rutRepresentante)}{cambio('rutRepresentante')}</Dato>
            <Dato label="Clave SII representante">{clave('representante', empresa.tieneClaveRep)}</Dato>
            <Dato label="Cantidad de socios">{d.cantidadSocios}</Dato>
            {d.socios.map((s, i) => (
                <React.Fragment key={i}>
                    {i > 0 && <Dato label={`RUT socio ${i + 1}`}>{formatRut(s.rut)}</Dato>}
                    {i > 0 && <Dato label={`Clave SII socio ${i + 1}`}>{clave(`socio${i + 1}`, false)}</Dato>}
                    <Dato label={`Retiros socio ${i + 1}`}>{clp(s.retiros)}</Dato>
                </React.Fragment>
            ))}
            <Dato label="Participación en otras empresas">{d.participaOtras ? 'Sí' : 'No'}</Dato>
            <Dato label="Otros ingresos de los socios">{d.otrosIngresos ? d.detalleOtrosIngresos : 'No'}</Dato>
            <Dato label="Trabajadores">{d.trabajadores}</Dato>
            <Dato label="Remuneraciones">{clp(d.remuneraciones)}</Dato>
            <Dato label="Arriendo">{clp(d.arriendo)}</Dato>
            {d.pagaArriendo && <Dato label="ROL de la propiedad">{d.rolPropiedad}</Dato>}
            {d.pagaArriendo && <Dato label="RUT del propietario">{formatRut(d.rutPropietario)}</Dato>}
            <Dato label="Gastos no facturados">{clp(d.gastosNoFacturados)}</Dato>
        </>
    );
};

export const DetalleRenta = ({ sid, cliente, anio, onCerrar }) => {
    const qc = useQueryClient();
    const [novedad, setNovedad] = useState('');
    const [elegido, setElegido] = useState(null);
    const [claves, setClaves] = useState(null);
    const [ocupado, setOcupado] = useState(null);
    const { data, error } = useQuery({
        queryKey: ['renta-cliente', cliente.id, anio], queryFn: () => clienteRentaApi(sid, cliente.id, anio),
    });
    const hacer = async (que, fn) => {
        setOcupado(que);
        try {
            await fn();
            await Promise.all([
                qc.invalidateQueries({ queryKey: ['renta-cliente', cliente.id] }),
                qc.invalidateQueries({ queryKey: ['renta-panel'] }),
            ]);
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo completar', description: e.message });
        } finally { setOcupado(null); }
    };
    const f = data && (data.formularios.find((x) => x.id === elegido) || data.formularios[0]);
    const esUltimo = f && f.id === data.formularios[0].id;

    return (
        <PanelLateral abierto onCerrar={onCerrar} titulo={cliente.razonSocial} subtitulo={`${cliente.rut || 'Sin RUT'} · Renta ${anio}`}
            acciones={cliente.rut && <Boton onClick={() => copiarEnlace(cliente.rut)}><Link2 size={13} /> Copiar link</Boton>}>
            <div className="space-y-4 p-5">
                {error && <p className="text-[13px] text-red-600">{error.message}</p>}
                {!data && !error && <Cargando />}
                {data && (
                    <Seccion titulo="Historial de la renta">
                        <form className="mb-3 flex gap-2" onSubmit={(e) => {
                            e.preventDefault();
                            hacer('novedad', async () => { await agregarNovedadRentaApi(sid, cliente.id, { anio, texto: novedad }); setNovedad(''); });
                        }}>
                            <input value={novedad} onChange={(e) => setNovedad(e.target.value)} maxLength={1000}
                                aria-label="Novedad" placeholder="Agregar una novedad" className={inputCls} />
                            <button type="submit" disabled={!novedad.trim() || ocupado === 'novedad'}
                                className="shrink-0 rounded-lg bg-slate-900 px-3 text-xs font-medium text-white disabled:opacity-50">Agregar</button>
                        </form>
                        {!data.eventos.length && <p className="text-[13px] text-slate-500">Todavía no abre el formulario.</p>}
                        <ol>
                            {data.eventos.map((ev) => (
                                <li key={ev.id} className="flex justify-between gap-3 border-b border-slate-100 py-1.5 text-[13px] last:border-0">
                                    <span className="min-w-0 break-words text-slate-800">
                                        {textoEvento(ev.tipo, ev.texto)}{ev.usuarioNombre && <span className="text-slate-500"> · {ev.usuarioNombre}</span>}
                                    </span>
                                    <span className="shrink-0 text-slate-500">{fechaHora(ev.createdAt)}</span>
                                </li>
                            ))}
                        </ol>
                    </Seccion>
                )}
                {f && (
                    <Seccion titulo={`Respuestas del ${fechaHora(f.createdAt)}`} extra={
                        <div className="flex gap-2">
                            {f.datos.clavesEnviadas.length > 0 && (
                                <Boton cargando={ocupado === 'claves'} onClick={() => (claves ? setClaves(null)
                                    : hacer('claves', async () => setClaves((await clavesRentaApi(sid, f.id)).claves)))}>
                                    {claves ? 'Ocultar claves' : 'Ver claves'}
                                </Boton>
                            )}
                            {esUltimo && (
                                <Boton primario={!f.revisadoAt} cargando={ocupado === 'revisado'}
                                    onClick={() => hacer('revisado', () => revisadoRentaApi(sid, f.id, !f.revisadoAt))}>
                                    {f.revisadoAt ? 'Volver a «por revisar»' : 'Marcar revisado'}
                                </Boton>
                            )}
                        </div>
                    }>
                        {data.formularios.length > 1 && (
                            <div className="mb-3">
                                <p className="mb-1.5 text-[13px] text-amber-800">Lo envió {data.formularios.length} veces.</p>
                                <Pildoras valor={f.id} onChange={(id) => { setElegido(id); setClaves(null); }}
                                    opciones={data.formularios.map((x) => ({ id: x.id, label: `Envío ${x.version}` }))} />
                            </div>
                        )}
                        {claves && (
                            <div className="mb-3 rounded-lg bg-slate-50 px-3 py-1">
                                {Object.entries(claves).map(([k, v]) => <Dato key={k} label={`Clave SII ${nombreClave(k)}`}><code>{v}</code></Dato>)}
                            </div>
                        )}
                        <Respuestas datos={f.datos} empresa={data.empresa} />
                    </Seccion>
                )}
            </div>
        </PanelLateral>
    );
};

export { Cargando };
