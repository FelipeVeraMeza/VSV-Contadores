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
import {
    ChevronRight, Copy, CreditCard, Download, ExternalLink, Link2, Loader2, Mail, MessageCircle, Search,
} from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { Boton, EtiquetaEstado, PanelLateral, Pildoras, Seccion, clp, fechaCorta, fechaHora, inputCls } from '@/components/declaraciones/comunes';
import { ESTADO_RENTA, GRUPO_RENTA, TIPO_EVENTO_RENTA, anioDeLaRenta, filaExcelRenta, mensajeCuentaRenta, mensajeRenta } from '@/lib/rentaFormulario';
import { formatRut } from '@/lib/rut';
import { numeroParaWhatsapp } from '@/lib/whatsapp';
import { FRONTEND_URL } from '../../../config.js';
import {
    agregarNovedadRentaApi, clavesAFichaRentaApi, clavesRentaApi, clienteRentaApi, panelRentaApi, respuestasRentaApi, revisadoRentaApi,
} from '@/services/rentaService';
import { CuentaRenta } from './CuentaRenta';
import { AgregarEmpresa, BotonRecordatorios, EtiquetaServicio, ModalLinksBloque, SeccionServicio, useCuentaServicio } from './ServicioRenta';

// Siempre el link de producción: es el que se le manda al cliente, también
// cuando se trabaja en localhost.
export const enlaceFormulario = (rut) => `${FRONTEND_URL}/formulario-renta${rut ? `?rut=${rut.replace(/\./g, '')}` : ''}`;

const copiarTexto = async (texto, titulo) => {
    try {
        if (!navigator.clipboard?.writeText) throw new Error('sin portapapeles');
        await navigator.clipboard.writeText(texto);
        toast({ title: titulo, duration: 1800 });
    } catch { toast({ variant: 'destructive', title: 'No se pudo copiar', description: texto }); }
};
export const copiarEnlace = (rut) => copiarTexto(enlaceFormulario(rut), 'Link copiado');
// 16-12-2026: sin clave el cliente no entra. Con su renta pagada, el link ya la lleva.
const enlaceDe = (cliente) => cliente?.linkCliente || enlaceFormulario(cliente?.rut);
const copiarSuEnlace = (cliente) => copiarTexto(enlaceDe(cliente), cliente?.linkCliente ? 'Link con su clave copiado' : 'Link copiado (sin clave: ábrelo en su detalle)');

/** WhatsApp con el mensaje escrito: al número del cliente si lo tenemos, o para elegir a quién. */
const linkWhatsapp = (mensaje, telefono) => `https://wa.me/${numeroParaWhatsapp(telefono || '') || ''}?text=${encodeURIComponent(mensaje)}`;
const primerCorreo = (c) => String(c || '').split(/[;,\s]+/).find((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)) || '';
const linkCorreo = (mensaje, correo, anio) => `mailto:${primerCorreo(correo)}?subject=${encodeURIComponent(`Operación Renta ${anioDeLaRenta(anio)} · formulario`)}&body=${encodeURIComponent(mensaje)}`;
// Ya respondió y solo falta la cuenta: se le pide eso, no el formulario entero.
const mensajeDe = (anio, cliente) => (cliente?.faltaCuenta ? mensajeCuentaRenta : mensajeRenta)({ anio, enlace: enlaceDe(cliente), razonSocial: cliente?.razonSocial });

export const usePanelRenta = (sid, anio) => useQuery({
    queryKey: ['renta-panel', anio], queryFn: () => panelRentaApi(sid, anio), enabled: !!sid,
});

const diasDesde = (v) => {
    const dia = (d) => Date.parse(`${new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Santiago' })}T12:00:00Z`);
    return Math.round((dia(Date.now()) - dia(v)) / 86400000);
};
/** «hoy», «ayer», «hace 5 días» */
const haceCuanto = (v) => { const n = diasDesde(v); return n <= 0 ? 'hoy' : n === 1 ? 'ayer' : `hace ${n} días`; };

const textoEvento = (tipo, texto) => texto || TIPO_EVENTO_RENTA[tipo];
const nombreClave = (k) => (k === 'empresa' ? 'empresa' : k === 'representante' ? 'representante legal' : `socio ${k.slice(5)}`);
const porcentaje = (n, total) => (total ? Math.round((n * 100) / total) : 0);

export const Cargando = () => (
    <div className="flex items-center gap-2 py-10 text-[13px] text-slate-500"><Loader2 size={16} className="animate-spin" /> Cargando…</div>
);

/** «Externa» o «Sin contrato de renta» junto al nombre; las internas no llevan nada. */
const MarcaGrupo = ({ grupo }) => (grupo && grupo !== 'interna' ? (
    <span className={`ml-2 inline-block rounded px-1.5 py-px text-[11px] font-medium align-middle ${
        grupo === 'externa' ? 'bg-slate-100 text-slate-600' : 'bg-amber-50 text-amber-800'}`}>{GRUPO_RENTA[grupo].corto}</span>
) : null);

const Vacio = ({ children }) => <p className="px-4 py-8 text-center text-[13px] text-slate-500">{children}</p>;

const Dato = ({ label, children }) => (
    <div className="flex justify-between gap-4 border-b border-slate-100 py-1.5 text-[13px] last:border-0">
        <span className="text-slate-500">{label}</span>
        <span className="text-right text-slate-900 break-words min-w-0">{children ?? '—'}</span>
    </div>
);

const BotonIcono = ({ titulo, onClick, href, children }) => {
    const cls = 'inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900';
    const parar = (e) => e.stopPropagation();
    return href
        ? <a href={href} target="_blank" rel="noreferrer" title={titulo} aria-label={titulo} onClick={parar} className={cls}>{children}</a>
        : <button type="button" title={titulo} aria-label={titulo} onClick={(e) => { parar(e); onClick(); }} className={cls}>{children}</button>;
};

// ---------------------------------------------------------------------------
// EL LINK DEL FORMULARIO · arriba del Dashboard y en «Formulario»
// ---------------------------------------------------------------------------
export const TarjetaEnlace = ({ anio, compacta = false }) => {
    const mensaje = mensajeRenta({ anio, enlace: enlaceFormulario() });
    return (
        <section className="rounded-xl border border-[#efe8dd] bg-white px-4 py-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="min-w-0 flex-1">
                    <p className="text-[12px] font-medium text-slate-500">Formulario para clientes · Renta {anioDeLaRenta(anio)}</p>
                    <a href={enlaceFormulario()} target="_blank" rel="noreferrer"
                        className="block truncate text-[14px] font-medium text-[#158240] hover:underline">{enlaceFormulario()}</a>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Boton primario onClick={() => copiarEnlace()}><Link2 size={13} /> Copiar link</Boton>
                    <a href={linkWhatsapp(mensaje)} target="_blank" rel="noreferrer"
                        className="flex items-center gap-1.5 rounded-lg border border-[#efe8dd] bg-white px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50">
                        <MessageCircle size={13} /> Compartir por WhatsApp
                    </a>
                    {!compacta && (
                        <a href={enlaceFormulario()} target="_blank" rel="noreferrer"
                            className="flex items-center gap-1.5 rounded-lg border border-[#efe8dd] bg-white px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50">
                            <ExternalLink size={13} /> Abrir
                        </a>
                    )}
                </div>
            </div>
        </section>
    );
};

// ---------------------------------------------------------------------------
// DASHBOARD
// ---------------------------------------------------------------------------
// La barra va del estado menos avanzado al más avanzado: un solo verde que se
// oscurece, y «sin abrir» en gris. Cada parte lleva su % adentro si cabe.
const BARRA = {
    sin_abrir: { fondo: '#e2e8f0', texto: '#334155' },
    abierto:   { fondo: '#a7f3d0', texto: '#064e3b' },
    recibido:  { fondo: '#34d399', texto: '#064e3b' },
    revisado:  { fondo: '#047857', texto: '#ffffff' },
};

const BarraAvance = ({ cuenta, total, onIr }) => {
    const partes = Object.keys(ESTADO_RENTA).map((id) => ({ id, n: cuenta[id] || 0 })).filter((p) => p.n > 0);
    const resumen = partes.map((p) => `${ESTADO_RENTA[p.id].label}: ${p.n} (${porcentaje(p.n, total)}%)`).join(', ');
    return (
        <div>
            <div role="img" aria-label={`Avance de la cartera. ${resumen}`} className="flex h-7 gap-[2px] overflow-hidden rounded-md bg-white">
                {partes.map((p) => {
                    const pct = porcentaje(p.n, total);
                    return (
                        <button key={p.id} type="button" onClick={() => onIr('clientes', { estado: p.id })}
                            title={`${ESTADO_RENTA[p.id].label}: ${p.n} de ${total} (${pct}%)`}
                            style={{ width: `${(p.n * 100) / total}%`, background: BARRA[p.id].fondo, color: BARRA[p.id].texto }}
                            className="flex min-w-[6px] items-center rounded-[4px] px-2 text-[12px] font-medium hover:opacity-90">
                            {pct >= 8 && `${pct}%`}
                        </button>
                    );
                })}
            </div>
            <ul className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-slate-600">
                {Object.entries(ESTADO_RENTA).map(([id, info]) => (
                    <li key={id} className="flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-sm" style={{ background: BARRA[id].fondo }} />
                        {info.label} <span className="text-slate-900">{cuenta[id] || 0}</span>
                    </li>
                ))}
            </ul>
        </div>
    );
};

const Indicador = ({ label, valor, detalle, onClick }) => (
    <button type="button" onClick={onClick}
        className="rounded-xl border border-[#efe8dd] bg-white px-4 py-3 text-left transition-colors hover:border-slate-300">
        <p className="text-[12px] text-slate-500">{label}</p>
        <p className="mt-0.5 text-2xl font-semibold leading-tight text-slate-900">{valor}</p>
        {detalle && <p className="mt-0.5 text-[12px] text-slate-500">{detalle}</p>}
    </button>
);

const ListaTrabajo = ({ titulo, total, vacio, filas, onVerTodas }) => (
    <Seccion titulo={`${titulo} · ${total}`} className="overflow-hidden"
        extra={total > filas.length && <button type="button" onClick={onVerTodas} className="flex items-center gap-0.5 text-[12px] text-slate-600 hover:text-slate-900">Ver todos <ChevronRight size={13} /></button>}>
        {filas.length ? <ol className="-mx-4 -my-3 divide-y divide-slate-100">{filas}</ol> : <p className="text-[13px] text-slate-500">{vacio}</p>}
    </Seccion>
);

const FilaTrabajo = ({ titulo, detalle, derecha, onClick, acciones }) => (
    <li>
        <div role="button" tabIndex={0} onClick={onClick} onKeyDown={(e) => e.key === 'Enter' && onClick()}
            className="flex cursor-pointer items-center gap-3 px-4 py-2 text-[13px] hover:bg-slate-50">
            <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-slate-900">{titulo}</span>
                {detalle && <span className="block truncate text-slate-500">{detalle}</span>}
            </span>
            {acciones}
            {derecha && <span className="shrink-0 text-[12px] text-slate-500">{derecha}</span>}
        </div>
    </li>
);

export const DashboardRenta = ({ sid, data, anio, onAbrir, onIr, onAbrirExterna }) => {
    // El avance del formulario se mide sobre quienes tienen la renta contratada.
    const contratados = useMemo(() => data.clientes.filter((c) => c.grupo !== 'sin_contrato'), [data]);
    const cuenta = useMemo(() => {
        const n = {};
        for (const c of contratados) n[c.estado] = (n[c.estado] || 0) + 1;
        return n;
    }, [contratados]);
    const servicio = useCuentaServicio(data.clientes);
    const externas = data.externas || [];
    const total = contratados.length;
    const respondieron = (cuenta.recibido || 0) + (cuenta.revisado || 0);
    const porRevisar = data.clientes.filter((c) => c.estado === 'recibido')
        .sort((a, b) => String(a.enviadoAt).localeCompare(String(b.enviadoAt)));
    const seguimiento = data.clientes.filter((c) => c.estado === 'abierto')
        .sort((a, b) => String(a.abiertoAt).localeCompare(String(b.abiertoAt)));
    const sinCuenta = data.clientes.filter((c) => c.faltaCuenta)
        .sort((a, b) => String(a.enviadoAt).localeCompare(String(b.enviadoAt)));
    const repetidos = data.clientes.filter((c) => c.version > 1).length;
    const N = 6;

    return (
        <div className="space-y-4">
            <TarjetaEnlace anio={anio} />

            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <Indicador label="Renta contratada" valor={servicio.contratadas} detalle="pagaron el link o marcadas a mano" onClick={() => onIr('clientes')} />
                <Indicador label="Link de pago enviado" valor={servicio.link} detalle={servicio.link ? `${clp(servicio.porCobrar)} por cobrar` : 'nadie esperando pagar'} onClick={() => onIr('clientes')} />
                <Indicador label="Por contratar" valor={servicio.porContratar} detalle="sin link todavía" onClick={() => onIr('clientes')} />
                <Indicador label="Externas por dar de alta" valor={externas.length} detalle="llenaron el formulario largo" onClick={() => onIr('externas')} />
            </div>
            <div className="flex justify-end"><BotonRecordatorios sid={sid} anio={anio} /></div>

            <section className="rounded-xl border border-[#efe8dd] bg-white px-5 py-4">
                <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                        <p className="text-[12px] font-medium text-slate-500">Respondieron el formulario</p>
                        <p className="text-5xl font-semibold leading-none text-slate-900">{porcentaje(respondieron, total)}%</p>
                        <p className="mt-1.5 text-[13px] text-slate-600">{respondieron} de {total} clientes con la renta contratada</p>
                    </div>
                    {repetidos > 0 && (
                        <button type="button" onClick={() => onIr('clientes')} className="text-[12px] text-amber-800 hover:underline">
                            {repetidos} lo envi{repetidos === 1 ? 'ó' : 'aron'} más de una vez
                        </button>
                    )}
                </div>
                <div className="mt-4"><BarraAvance cuenta={cuenta} total={total} onIr={onIr} /></div>
            </section>

            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                {Object.entries(ESTADO_RENTA).map(([id, info]) => (
                    <Indicador key={id} label={info.label} valor={cuenta[id] || 0}
                        detalle={`${porcentaje(cuenta[id] || 0, total)}% del total`} onClick={() => onIr('clientes', { estado: id })} />
                ))}
            </div>

            <div className="grid items-start gap-4 lg:grid-cols-2">
                <ListaTrabajo titulo="Por revisar" total={porRevisar.length} vacio="No hay formularios esperando revisión."
                    onVerTodas={() => onIr('clientes', { estado: 'recibido' })}
                    filas={porRevisar.slice(0, N).map((c) => (
                        <FilaTrabajo key={c.id} titulo={c.razonSocial} onClick={() => onAbrir(c)}
                            detalle={`Enviado el ${fechaCorta(c.enviadoAt)}${c.version > 1 ? ` · ${c.version} envíos` : ''}`}
                            derecha={diasDesde(c.enviadoAt) > 0 ? `esperando ${haceCuanto(c.enviadoAt).replace('hace ', '')}` : 'hoy'} />
                    ))} />
                <ListaTrabajo titulo="Lo empezaron y no lo enviaron" total={seguimiento.length}
                    vacio="Nadie quedó a medias." onVerTodas={() => onIr('clientes', { estado: 'abierto' })}
                    filas={seguimiento.slice(0, N).map((c) => (
                        <FilaTrabajo key={c.id} titulo={c.razonSocial} onClick={() => onAbrir(c)}
                            detalle={`Lo empezó ${haceCuanto(c.abiertoAt)}`}
                            acciones={<BotonIcono titulo="Recordarle por WhatsApp" href={linkWhatsapp(mensajeDe(anio, c), c.telefono)}><MessageCircle size={15} /></BotonIcono>} />
                    ))} />
            </div>

            {sinCuenta.length > 0 && (
                <ListaTrabajo titulo="Respondieron, pero falta la cuenta bancaria" total={sinCuenta.length} vacio=""
                    onVerTodas={() => onIr('clientes', { estado: 'falta_cuenta' })}
                    filas={sinCuenta.slice(0, N).map((c) => (
                        <FilaTrabajo key={c.id} titulo={c.razonSocial} onClick={() => onAbrir(c)}
                            detalle={`Enviado el ${fechaCorta(c.enviadoAt)}`}
                            acciones={<BotonIcono titulo="Pedirle la cuenta por WhatsApp" href={linkWhatsapp(mensajeDe(anio, c), c.telefono)}><MessageCircle size={15} /></BotonIcono>} />
                    ))} />
            )}

            {externas.length > 0 && (
                <ListaTrabajo titulo="Externas por dar de alta" total={externas.length} vacio="" onVerTodas={() => onIr('externas')}
                    filas={externas.slice(0, N).map((x) => (
                        <FilaTrabajo key={x.id} titulo={x.razonSocial} onClick={() => onAbrirExterna(x)}
                            detalle={`AT ${x.anioTributario} · ${x.rut} · ${x.correo || 'sin correo'}`} derecha={haceCuanto(x.createdAt)} />
                    ))} />
            )}

            <ListaTrabajo titulo="Últimas novedades" total={data.novedades.length} vacio={`Todavía no hay movimientos de la renta ${anioDeLaRenta(anio)}.`}
                onVerTodas={() => onIr('novedades')}
                filas={data.novedades.slice(0, N).map((n) => (
                    <FilaTrabajo key={n.id} titulo={n.razonSocial} detalle={`${textoEvento(n.tipo, n.texto)}${n.usuarioNombre ? ` · ${n.usuarioNombre}` : ''}`}
                        derecha={haceCuanto(n.createdAt)} onClick={() => onAbrir(data.clientes.find((c) => c.id === n.empresaId))} />
                ))} />
        </div>
    );
};

// ---------------------------------------------------------------------------
// CLIENTES
// ---------------------------------------------------------------------------
const calza = (q, nombre, rut) => !q || `${nombre} ${rut || ''} ${(rut || '').replace(/\./g, '')}`.toLowerCase().includes(q);

const Buscador = ({ valor, onChange }) => (
    <div className="relative min-w-[220px] flex-1">
        <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
        <input value={valor} onChange={(e) => onChange(e.target.value)} aria-label="Buscar cliente" placeholder="Buscar por nombre o RUT" className={`${inputCls} pl-8`} />
    </div>
);

const ORDEN = {
    nombre: { label: 'Nombre', fn: (a, b) => a.razonSocial.localeCompare(b.razonSocial, 'es') },
    movimiento: { label: 'Último movimiento', fn: (a, b) => String(b.ultimoAt || '').localeCompare(String(a.ultimoAt || '')) },
    estado: { label: 'Estado', fn: (a, b) => Object.keys(ESTADO_RENTA).indexOf(b.estado) - Object.keys(ESTADO_RENTA).indexOf(a.estado) },
};

const descargarExcel = async (sid, anio) => {
    const { respuestas } = await respuestasRentaApi(sid, anio);
    if (!respuestas.length) { toast({ title: 'Todavía no hay respuestas', description: `Nadie ha enviado el formulario de la renta ${anioDeLaRenta(anio)}.` }); return; }
    const { utils, writeFile } = await import('xlsx');
    const socios = Math.max(4, ...respuestas.map((r) => r.datos?.cantidadSocios || 0));
    const hoja = utils.json_to_sheet(respuestas.map((r) => filaExcelRenta({ ...r, anio }, socios)));
    hoja['!cols'] = Object.keys(hoja).filter((k) => /^[A-Z]+1$/.test(k)).map(() => ({ wch: 22 }));
    const libro = utils.book_new();
    utils.book_append_sheet(libro, hoja, `Renta ${anioDeLaRenta(anio)}`);
    writeFile(libro, `Operacion Renta ${anioDeLaRenta(anio)}.xlsx`);
};

export const ClientesRenta = ({ sid, data, anio, estado, onEstado, onAbrir }) => {
    const [buscar, setBuscar] = useState('');
    const [orden, setOrden] = useState('nombre');
    const [bajando, setBajando] = useState(false);
    // Selección para mandar el link de pago en bloque (10-12-2026).
    const [sel, setSel] = useState(() => new Set());
    const [modalLinks, setModalLinks] = useState(false);
    const q = buscar.trim().toLowerCase();
    const cuenta = (id) => data.clientes.filter((c) => c.estado === id).length;
    const clientes = data.clientes.filter((c) => (!estado || (estado === 'falta_cuenta' ? c.faltaCuenta : c.estado === estado)) && calza(q, c.razonSocial, c.rut))
        .sort(ORDEN[orden].fn);
    const sinCuenta = data.clientes.filter((c) => c.faltaCuenta).length;
    const todosMarcados = clientes.length > 0 && clientes.every((c) => sel.has(c.id));
    const marcarTodos = () => setSel((s) => {
        const n = new Set(s);
        if (todosMarcados) clientes.forEach((c) => n.delete(c.id)); else clientes.forEach((c) => n.add(c.id));
        return n;
    });
    const marcar = (id) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
    const bajar = async () => {
        setBajando(true);
        try { await descargarExcel(sid, anio); } catch (e) { toast({ variant: 'destructive', title: 'No se pudo descargar', description: e.message }); } finally { setBajando(false); }
    };
    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
                <Pildoras valor={estado || 'todos'} onChange={(id) => onEstado(id === 'todos' ? null : id)} opciones={[
                    { id: 'todos', label: 'Todos', n: data.clientes.length },
                    ...Object.entries(ESTADO_RENTA).map(([id, info]) => ({ id, label: info.label, n: cuenta(id) })),
                    ...(sinCuenta || estado === 'falta_cuenta' ? [{ id: 'falta_cuenta', label: 'Falta la cuenta', n: sinCuenta }] : []),
                ]} />
                <Buscador valor={buscar} onChange={setBuscar} />
                <select value={orden} onChange={(e) => setOrden(e.target.value)} aria-label="Ordenar por" className={`${inputCls} !w-auto`}>
                    {Object.entries(ORDEN).map(([id, o]) => <option key={id} value={id}>Ordenar: {o.label}</option>)}
                </select>
                <Boton onClick={bajar} cargando={bajando}><Download size={13} /> Descargar Excel</Boton>
                <AgregarEmpresa sid={sid} anio={anio} onAbrir={onAbrir} />
            </div>
            {sel.size > 0 && (
                <div className="flex flex-wrap items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[13px] text-emerald-900">
                    <span><strong>{sel.size}</strong> seleccionada{sel.size === 1 ? '' : 's'}</span>
                    <Boton primario onClick={() => setModalLinks(true)}><CreditCard size={13} /> Enviar link de pago</Boton>
                    <button type="button" onClick={() => setSel(new Set())} className="text-[12px] text-emerald-800 hover:underline">Quitar selección</button>
                </div>
            )}
            {modalLinks && (
                <ModalLinksBloque sid={sid} anio={anio} empresaIds={[...sel]} onCerrar={() => setModalLinks(false)} onTerminado={() => setSel(new Set())} />
            )}
            <div className="overflow-x-auto rounded-xl border border-[#efe8dd] bg-white">
                <table className="w-full min-w-[980px] text-left text-[13px]">
                    <thead className="bg-slate-50 text-[12px] text-slate-500">
                        <tr>
                            <th className="w-8 py-2 pl-4 pr-0">
                                <input type="checkbox" aria-label="Seleccionar todos los de la lista" checked={todosMarcados} onChange={marcarTodos} className="cursor-pointer align-middle" />
                            </th>
                            {['Cliente', 'Servicio', 'Formulario', 'Enviado', 'Último movimiento', 'Responsable', ''].map((t, i) => (
                                <th key={i} className="px-4 py-2 font-medium">{t}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {clientes.map((c) => (
                            <tr key={c.id} onClick={() => onAbrir(c)} className={`cursor-pointer border-t border-slate-100 hover:bg-slate-50 ${sel.has(c.id) ? 'bg-emerald-50/40' : ''}`}>
                                <td className="w-8 py-2 pl-4 pr-0" onClick={(e) => e.stopPropagation()}>
                                    <input type="checkbox" aria-label={`Seleccionar ${c.razonSocial}`} checked={sel.has(c.id)} onChange={() => marcar(c.id)} className="cursor-pointer align-middle" />
                                </td>
                                <td className="px-4 py-2">
                                    <button type="button" className="text-left font-medium text-slate-900 hover:underline">{c.razonSocial}</button>
                                    <MarcaGrupo grupo={c.grupo} />
                                    <span className="block text-[12px] text-slate-500">{c.rut}</span>
                                </td>
                                <td className="whitespace-nowrap px-4 py-2">
                                    <EtiquetaServicio estado={c.servicio} />
                                    {c.precioNeto && <span className="block text-[12px] text-slate-500">{clp(c.precioNeto)} + IVA</span>}
                                    {['error', 'tarea_manual'].includes(c.docEstado) && <span className="block text-[12px] font-medium text-red-600">Factura por revisar</span>}
                                </td>
                                <td className="whitespace-nowrap px-4 py-2">
                                    <EtiquetaEstado info={ESTADO_RENTA[c.estado]} />
                                    {c.version > 1 && <span className="ml-2 text-[12px] font-medium text-amber-700">{c.version} envíos</span>}
                                    {c.faltaCuenta && <span className="mt-0.5 block text-[12px] font-medium text-amber-700">Falta la cuenta bancaria</span>}
                                </td>
                                <td className="whitespace-nowrap px-4 py-2 text-slate-700">
                                    {c.enviadoAt ? fechaCorta(c.enviadoAt) : <span className="text-slate-400">—</span>}
                                    {c.revisadoPor && <span className="block text-[12px] text-slate-500">Revisó {c.revisadoPor}</span>}
                                </td>
                                <td className="max-w-[260px] px-4 py-2 text-slate-700">
                                    {c.ultimoAt ? <>
                                        <span className="line-clamp-1">{textoEvento(c.ultimoTipo, c.ultimoTexto)}</span>
                                        <span className="text-[12px] text-slate-500" title={fechaHora(c.ultimoAt)}>{haceCuanto(c.ultimoAt)}</span>
                                    </> : <span className="text-slate-400">—</span>}
                                </td>
                                <td className="px-4 py-2 text-slate-600">{c.responsable || <span className="text-slate-400">—</span>}</td>
                                <td className="whitespace-nowrap px-2 py-2 text-right">
                                    <BotonIcono titulo="Copiar su link" onClick={() => copiarSuEnlace(c)}><Copy size={15} /></BotonIcono>
                                    <BotonIcono titulo="Enviar por WhatsApp" href={linkWhatsapp(mensajeDe(anio, c), c.telefono)}><MessageCircle size={15} /></BotonIcono>
                                    {primerCorreo(c.correo) && <BotonIcono titulo="Enviar por correo" href={linkCorreo(mensajeDe(anio, c), c.correo, anio)}><Mail size={15} /></BotonIcono>}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                {!clientes.length && <Vacio>Ningún cliente calza con la búsqueda.</Vacio>}
            </div>
            <p className="text-[12px] text-slate-500">
                El Excel trae el último envío de cada cliente con las columnas de la planilla de siempre. Las claves no van: solo dice si las envió.
            </p>
        </div>
    );
};

// ---------------------------------------------------------------------------
// NOVEDADES · agrupadas por día
// ---------------------------------------------------------------------------
const FILTROS_NOVEDAD = {
    todas: { label: 'Todas', tipos: null },
    envio: { label: 'Envíos', tipos: ['envio', 'reenvio'] },
    apertura: { label: 'Aperturas', tipos: ['apertura'] },
    novedad: { label: 'Del equipo', tipos: ['novedad', 'revisado'] },
};

const nombreDia = (v) => {
    const n = diasDesde(v);
    if (n <= 0) return 'Hoy';
    if (n === 1) return 'Ayer';
    const t = new Date(v).toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Santiago' });
    return t.charAt(0).toUpperCase() + t.slice(1);
};

export const NovedadesRenta = ({ data, anio, onAbrir }) => {
    const [buscar, setBuscar] = useState('');
    const [filtro, setFiltro] = useState('todas');
    const q = buscar.trim().toLowerCase();
    const { tipos } = FILTROS_NOVEDAD[filtro];
    const novedades = data.novedades.filter((n) => calza(q, n.razonSocial) && (!tipos || tipos.includes(n.tipo)));
    const dias = [];
    for (const n of novedades) {
        const d = nombreDia(n.createdAt);
        if (dias.at(-1)?.dia !== d) dias.push({ dia: d, items: [] });
        dias.at(-1).items.push(n);
    }
    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
                <Pildoras valor={filtro} onChange={setFiltro} opciones={Object.entries(FILTROS_NOVEDAD).map(([id, f]) => ({
                    id, label: f.label, n: f.tipos ? data.novedades.filter((x) => f.tipos.includes(x.tipo)).length : data.novedades.length,
                }))} />
                <Buscador valor={buscar} onChange={setBuscar} />
            </div>
            {!dias.length && <div className="rounded-xl border border-[#efe8dd] bg-white"><Vacio>Sin novedades de la renta {anioDeLaRenta(anio)} con este filtro.</Vacio></div>}
            {dias.map(({ dia, items }) => (
                <section key={dia}>
                    <h3 className="mb-1.5 text-[12px] font-medium text-slate-500">{dia}</h3>
                    <ol className="divide-y divide-slate-100 rounded-xl border border-[#efe8dd] bg-white">
                        {items.map((n) => (
                            <FilaTrabajo key={n.id} titulo={n.razonSocial}
                                detalle={`${textoEvento(n.tipo, n.texto)}${n.usuarioNombre ? ` · ${n.usuarioNombre}` : ''}`}
                                derecha={new Date(n.createdAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Santiago' })}
                                onClick={() => onAbrir(data.clientes.find((c) => c.id === n.empresaId))} />
                        ))}
                    </ol>
                </section>
            ))}
        </div>
    );
};

// ---------------------------------------------------------------------------
// FORMULARIO · el link, el mensaje para mandarlo y lo que se pregunta
// ---------------------------------------------------------------------------
const PREGUNTAS = [
    ['Datos de la empresa', 'Correo y RUT del representante legal: lo que ya está en la ficha aparece confirmado, tapado, y solo se cambia si el cliente lo pide. Claves del SII de la empresa y del representante, solo si cambiaron o nunca las dio (la página no dice si la ficha ya las tiene).'],
    ['Socios', 'Cantidad de socios; si el representante legal es socio (si no, el socio 1 da su RUT y clave); RUT, clave del SII y total de retiros de cada uno; participación en otras empresas; otros ingresos con su detalle y monto anual.'],
    ['Gastos del año', 'Trabajadores y total de remuneraciones; arriendo con ROL y RUT del propietario; gastos sin factura.'],
];

export const FormularioEnlace = ({ anio }) => {
    const mensaje = mensajeRenta({ anio, enlace: enlaceFormulario() });
    return (
        <div className="max-w-3xl space-y-4">
            <TarjetaEnlace anio={anio} />
            <Seccion titulo="Mensaje sugerido" extra={
                <div className="flex gap-2">
                    <Boton onClick={() => copiarTexto(mensaje, 'Mensaje copiado')}><Copy size={13} /> Copiar mensaje</Boton>
                    <a href={linkWhatsapp(mensaje)} target="_blank" rel="noreferrer"
                        className="flex items-center gap-1.5 rounded-lg border border-[#efe8dd] bg-white px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50">
                        <MessageCircle size={13} /> WhatsApp
                    </a>
                </div>
            }>
                <p className="whitespace-pre-line rounded-lg bg-slate-50 px-3 py-2.5 text-[13px] leading-relaxed text-slate-700">{mensaje}</p>
                <p className="mt-2 text-[12px] text-slate-500">
                    Desde «Clientes» cada cliente tiene su propio link y mensaje, con su RUT ya puesto y su nombre en el texto.
                </p>
            </Seccion>
            <Seccion titulo="Qué se le pregunta">
                {PREGUNTAS.map(([t, d]) => (
                    <div key={t} className="border-b border-slate-100 py-2 last:border-0">
                        <p className="text-[13px] font-medium text-slate-900">{t}</p>
                        <p className="text-[13px] text-slate-600">{d}</p>
                    </div>
                ))}
            </Seccion>
            <Seccion titulo="Cómo funciona">
                <ul className="list-disc space-y-1 pl-5 text-[13px] text-slate-600">
                    <li>El cliente entra con el RUT de su empresa; no necesita cuenta.</li>
                    <li>Es un solo link para todos. Si el RUT no está entre nuestros clientes, le aparece el formulario para empresas nuevas y queda en «Externas» para que el equipo la dé de alta.</li>
                    <li>Se responde una vez por año tributario. Para corregirlo, el cliente recibe un código en el correo que tenemos en la ficha: con solo el RUT nadie puede cambiar lo enviado. Si la ficha no tiene correo, la corrección se hace con el equipo.</li>
                    <li>Cada corrección queda como otro envío y el anterior se conserva.</li>
                    <li>Lo que va escribiendo se guarda en su navegador (sin claves) por si cierra la página.</li>
                    <li>«Lo empezó» se marca cuando el cliente escribe el primer dato, no al buscar el RUT.</li>
                    <li>Las respuestas no cambian la ficha del cliente: quedan aquí para que el equipo las revise.</li>
                    <li>Las claves se guardan cifradas y cada vez que alguien las mira queda registrado. Con «Pasar a la ficha» quedan en la ficha del cliente y salen del formulario.</li>
                </ul>
            </Seccion>
        </div>
    );
};

// ---------------------------------------------------------------------------
// DETALLE DE UN CLIENTE (panel lateral)
// ---------------------------------------------------------------------------
const Respuestas = ({ datos: d, empresa }) => {
    const clave = (k, enFicha) => (d.clavesEnFicha?.includes(k) ? <span className="text-emerald-700">La envió · pasada a la ficha</span>
        : d.clavesEnviadas.includes(k) ? 'La envió' : enFicha ? 'En la ficha' : <span className="text-red-600">Falta</span>);
    const cambio = (c) => (d.cambios.includes(c) ? <span className="text-amber-700"> · distinto a la ficha</span> : null);
    return (
        <>
            <p className="pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Empresa</p>
            <Dato label="Correo">{d.correo}{cambio('correo')}</Dato>
            <Dato label="Clave SII empresa">{clave('empresa', empresa.tieneClaveEmpresa)}</Dato>
            <Dato label="RUT representante legal">{formatRut(d.rutRepresentante)}{cambio('rutRepresentante')}</Dato>
            <Dato label="Clave SII representante">{clave('representante', empresa.tieneClaveRep)}</Dato>
            <p className="pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Socios</p>
            <Dato label="Cantidad de socios">{d.cantidadSocios}</Dato>
            <Dato label="Representante legal es socio">{d.repEsSocio === false ? <span className="text-amber-700">No: el socio 1 es otra persona</span> : 'Sí (socio 1)'}</Dato>
            {d.socios.map((s, i) => (
                <React.Fragment key={i}>
                    {(i > 0 || s.rut) && <Dato label={`RUT socio ${i + 1}`}>{formatRut(s.rut)}</Dato>}
                    {(i > 0 || s.rut) && <Dato label={`Clave SII socio ${i + 1}`}>{clave(`socio${i + 1}`, false)}</Dato>}
                    <Dato label={`Retiros socio ${i + 1}`}>{clp(s.retiros)}</Dato>
                </React.Fragment>
            ))}
            <Dato label="Participación en otras empresas">{d.participaOtras ? 'Sí' : 'No'}</Dato>
            <Dato label="Otros ingresos de los socios">{d.otrosIngresos ? d.detalleOtrosIngresos : 'No'}</Dato>
            <p className="pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Gastos del año</p>
            <Dato label="Trabajadores">{d.trabajadores}</Dato>
            <Dato label="Remuneraciones">{clp(d.remuneraciones)}</Dato>
            {d.pagaHonorarios != null && <Dato label="Pagó boletas de honorarios">{d.pagaHonorarios ? 'Sí' : 'No'}</Dato>}
            <Dato label="Arriendo">{clp(d.arriendo)}{d.arriendos?.length > 1 ? ` (${d.arriendos.length} propiedades)` : ''}</Dato>
            {d.pagaArriendo && d.arriendos?.length ? d.arriendos.map((a, k) => (
                <Dato key={k} label={d.arriendos.length > 1 ? `Propiedad ${k + 1}` : 'Propiedad'}>{`${clp(a.monto)} · ROL ${a.rol} · ${a.rutPropietario ? formatRut(a.rutPropietario) : '—'}`}</Dato>
            )) : (<>
                {d.pagaArriendo && <Dato label="ROL de la propiedad">{d.rolPropiedad}</Dato>}
                {d.pagaArriendo && <Dato label="RUT del propietario">{formatRut(d.rutPropietario)}</Dato>}
            </>)}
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
    // «Pasar a la ficha»: las claves de la empresa o del representante que sigan
    // en el formulario, o el RUT del representante si el cliente lo cambió.
    const porPasar = f ? ['empresa', 'representante'].filter((k) => f.datos.clavesEnviadas.includes(k) && !f.datos.clavesEnFicha?.includes(k)) : [];
    const pasarAFicha = () => {
        const que = [...porPasar.map((k) => `la clave ${k === 'empresa' ? 'de la empresa' : 'del representante legal'}`),
            ...(f.datos.cambios?.includes('rutRepresentante') ? ['el RUT del representante legal'] : [])].join(' y ');
        if (!window.confirm(`Se reemplaza en la ficha de ${cliente.razonSocial}: ${que}.\n\nPruébalas antes en el SII: si están mal, el F29 y los robots dejan de entrar.\n\nDespués de pasarlas, las claves ya no quedan en el formulario.`)) return;
        hacer('a-ficha', async () => {
            await clavesAFichaRentaApi(sid, f.id);
            setClaves(null);
            toast({ title: 'Listo: quedó en la ficha', description: que });
        });
    };
    // El detalle le crea la clave si le faltaba: su link sirve aunque la lista aún no se refresque.
    const conLink = { ...cliente, faltaCuenta: data ? Boolean(data.formularios[0]) && !data.formularios[0].datos.datosBancarios : cliente.faltaCuenta, linkCliente: cliente.linkCliente || data?.contrato?.linkCliente || null };
    const mensaje = mensajeDe(anio, conLink);

    return (
        <PanelLateral abierto onCerrar={onCerrar} titulo={cliente.razonSocial}
            subtitulo={<><span>{cliente.rut || 'Sin RUT'} · Renta {anioDeLaRenta(anio)}</span>{ESTADO_RENTA[cliente.estado] && <EtiquetaEstado info={ESTADO_RENTA[cliente.estado]} />}<MarcaGrupo grupo={cliente.grupo} /></>}
            acciones={
                <div className="flex gap-1">
                    {cliente.rut && <BotonIcono titulo="Copiar su link" onClick={() => copiarSuEnlace(conLink)}><Copy size={15} /></BotonIcono>}
                    <BotonIcono titulo="Enviar por WhatsApp" href={linkWhatsapp(mensaje, cliente.telefono)}><MessageCircle size={15} /></BotonIcono>
                    {primerCorreo(cliente.correo) && <BotonIcono titulo="Enviar por correo" href={linkCorreo(mensaje, cliente.correo, anio)}><Mail size={15} /></BotonIcono>}
                </div>
            }>
            <div className="space-y-4 p-5">
                {error && <p className="text-[13px] text-red-600">{error.message}</p>}
                {!data && !error && <Cargando />}
                {data && <SeccionServicio sid={sid} cliente={cliente} contrato={data.contrato} anio={anio} />}
                {data && !f && (
                    <div className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-5 text-center text-[13px] text-slate-600">
                        Todavía no envía el formulario. Mándale su link con el RUT ya puesto con los botones de arriba.
                    </div>
                )}
                {f && (
                    <Seccion titulo={`Respuestas · ${fechaHora(f.createdAt)}`} extra={
                        <div className="flex gap-2">
                            {f.datos.clavesEnviadas.some((k) => !f.datos.clavesEnFicha?.includes(k)) && (
                                <Boton cargando={ocupado === 'claves'} onClick={() => (claves ? setClaves(null)
                                    : hacer('claves', async () => setClaves((await clavesRentaApi(sid, f.id)).claves)))}>
                                    {claves ? 'Ocultar claves' : 'Ver claves'}
                                </Boton>
                            )}
                            {porPasar.length > 0 && (
                                <Boton cargando={ocupado === 'a-ficha'} onClick={pasarAFicha}>Pasar a la ficha</Boton>
                            )}
                            {esUltimo && (
                                <Boton primario={!f.revisadoAt} cargando={ocupado === 'revisado'}
                                    onClick={() => hacer('revisado', () => revisadoRentaApi(sid, f.id, !f.revisadoAt))}>
                                    {f.revisadoAt ? 'Volver a «por revisar»' : 'Marcar revisado'}
                                </Boton>
                            )}
                        </div>
                    }>
                        {f.revisadoAt && <p className="mb-2 text-[12px] text-emerald-700">Revisado por {f.revisadoPor || 'el equipo'} el {fechaHora(f.revisadoAt)}.</p>}
                        {data.formularios.length > 1 && (
                            <div className="mb-3">
                                <p className="mb-1.5 text-[13px] text-amber-800">Lo envió {data.formularios.length} veces. Se muestra el último; puedes ver los anteriores.</p>
                                <Pildoras valor={f.id} onChange={(id) => { setElegido(id); setClaves(null); }}
                                    opciones={data.formularios.map((x) => ({ id: x.id, label: `Envío ${x.version}` }))} />
                            </div>
                        )}
                        {claves && (
                            <div className="mb-3 rounded-lg bg-slate-50 px-3 py-1">
                                {Object.entries(claves).map(([k, v]) => <Dato key={k} label={`Clave SII ${nombreClave(k)}`}><code>{v}</code></Dato>)}
                                <p className="py-1.5 text-[11px] text-slate-500">Quedó registrado que las viste.</p>
                            </div>
                        )}
                        <Respuestas datos={f.datos} empresa={data.empresa} />
                        <CuentaRenta key={f.id} sid={sid} formularioId={f.id} cuenta={f.datos.datosBancarios} editable={esUltimo}
                            onGuardado={() => Promise.all([
                                qc.invalidateQueries({ queryKey: ['renta-cliente', cliente.id] }), qc.invalidateQueries({ queryKey: ['renta-panel'] }),
                            ])} />
                    </Seccion>
                )}
                {data && (
                    <Seccion titulo="Historial de la renta">
                        <form className="mb-3 flex gap-2" onSubmit={(e) => {
                            e.preventDefault();
                            hacer('novedad', async () => { await agregarNovedadRentaApi(sid, cliente.id, { anio, texto: novedad }); setNovedad(''); });
                        }}>
                            <input value={novedad} onChange={(e) => setNovedad(e.target.value)} maxLength={1000}
                                aria-label="Novedad" placeholder="Agregar una novedad (ej.: falta el certificado del banco)" className={inputCls} />
                            <button type="submit" disabled={!novedad.trim() || ocupado === 'novedad'}
                                className="shrink-0 rounded-lg bg-slate-900 px-3 text-xs font-medium text-white disabled:opacity-50">Agregar</button>
                        </form>
                        {!data.eventos.length && <p className="text-[13px] text-slate-500">Todavía no empieza el formulario.</p>}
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
            </div>
        </PanelLateral>
    );
};
