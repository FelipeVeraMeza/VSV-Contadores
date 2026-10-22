// =====================================================================
// DETALLE DE UNA PLANILLA PREVIRED · panel lateral · 20-10-2026
// ---------------------------------------------------------------------
// Los trabajadores salen de las liquidaciones aprobadas; para quien lleva
// los sueldos fuera, se agregan a mano o desde un Excel. Cada línea se
// valida (RUT, AFP, salud, días, topes…) y el archivo solo se genera sin
// errores. Las claves de Previred son de ESTE cliente y verlas queda
// registrado en la bitácora.
// =====================================================================
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { read, utils } from 'xlsx';
import {
    Loader2, Download, Upload, Plus, Trash2, Eye, EyeOff, AlertCircle, ChevronDown, ChevronRight, Copy, Check, Send, ExternalLink,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth.jsx';
import { toast } from '@/components/ui/use-toast';
import { ESTADO_PREVIRED, nombrePeriodo, diasHasta, esRetrocesoPrevired } from '@/lib/declaraciones';
import {
    detallePreviredApi, recargarLiquidacionesApi, agregarLineasApi, editarLineaApi, borrarLineaApi, validarPlanillaApi,
    archivoPreviredApi, estadoPreviredApi, editarPlanillaApi, avisarPreviredApi, leerCredencialesPreviredApi,
    guardarCredencialesPreviredApi, guardarFichaApi, leerFichaApi, leerOFallar, comenzarPreviredApi,
} from '@/services/declaracionesService';
import { descargarCsv } from '@/services/rrhhReportes';
import {
    clp, fechaCorta, PanelLateral, Seccion, Boton, Modal, ModalEstado, ModalAviso, Historial,
    FichaTributaria, Campo, inputCls, EtiquetaEstado, NavegacionMeses,
} from './comunes';

// Las columnas de una línea, en snake_case: así las espera el servidor.
const CAMPOS = [
    ['rut', 'RUT', 'texto'], ['nombres', 'Nombres', 'texto'], ['apellido_paterno', 'Apellido paterno', 'texto'],
    ['apellido_materno', 'Apellido materno', 'texto'], ['sexo', 'Sexo (M/F)', 'texto'], ['nacionalidad', 'Nacionalidad', 'texto'],
    ['tipo_jornada', 'Jornada (completa/parcial)', 'texto'], ['dias_trabajados', 'Días trabajados', 'num'],
    ['renta_imponible', 'Renta imponible', 'num'], ['afp', 'AFP', 'texto'], ['cotizacion_afp', 'Cotización AFP', 'num'],
    ['sis', 'SIS (empleador)', 'num'], ['salud', 'Salud (Fonasa/isapre)', 'texto'], ['cotizacion_salud', 'Cotización salud', 'num'],
    ['renta_imponible_cesantia', 'Renta imponible cesantía', 'num'], ['cesantia_trabajador', 'Cesantía trabajador', 'num'],
    ['cesantia_empleador', 'Cesantía empleador', 'num'], ['mutual', 'Mutual (empleador)', 'num'], ['cargas', 'Cargas familiares', 'num'],
    ['tramo_asignacion', 'Tramo asignación', 'texto'], ['asignacion_familiar', 'Asignación familiar', 'num'],
    ['movimiento', 'Movimiento de personal', 'mov'], ['movimiento_desde', 'Movimiento desde', 'fecha'],
    ['movimiento_hasta', 'Movimiento hasta', 'fecha'], ['impuesto_unico', 'Impuesto único', 'num'],
];
const camel = (k) => k.replace(/(_\w)/g, (m) => m[1].toUpperCase());
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

const FormLinea = ({ inicial = {}, movimientos = {}, onGuardar, onCerrar, titulo }) => {
    const [v, setV] = useState(() => Object.fromEntries(CAMPOS.map(([k]) => [k, inicial[camel(k)] ?? (k === 'dias_trabajados' ? 30 : k === 'movimiento' ? '0' : '')])));
    const [guardando, setGuardando] = useState(false);
    const set = (k) => (e) => setV(p => ({ ...p, [k]: e.target.value }));
    const guardar = async () => {
        setGuardando(true);
        try {
            const datos = { ...v };
            if (inicial.id && !datos.rut) delete datos.rut; // el RUT guardado no viaja de vuelta; vacío = no cambiar
            await onGuardar(datos);
        } finally { setGuardando(false); }
    };
    return (
        <Modal titulo={titulo} subtitulo="Los montos en pesos, sin puntos" onCerrar={onCerrar} ancho="max-w-2xl"
            pie={<><Boton onClick={onCerrar}>Cancelar</Boton><Boton primario onClick={guardar} cargando={guardando}>Guardar</Boton></>}>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {CAMPOS.map(([k, t, tipo]) => (
                    <Campo key={k} label={t} ayuda={k === 'rut' && inicial.id ? `actual ${inicial.rut || '—'}` : undefined}>
                        {tipo === 'mov' ? (
                            <select value={v[k]} onChange={set(k)} className={inputCls}>
                                {Object.entries(movimientos).map(([c, txt]) => <option key={c} value={c}>{c} · {txt}</option>)}
                            </select>
                        ) : (
                            <input type={tipo === 'fecha' ? 'date' : 'text'} value={v[k] ?? ''} onChange={set(k)}
                                inputMode={tipo === 'num' ? 'numeric' : undefined}
                                placeholder={k === 'rut' && inicial.id ? 'dejar vacío para no cambiar' : ''}
                                className={`${inputCls} ${tipo === 'num' ? 'text-right tabular-nums' : ''}`} />
                        )}
                    </Campo>
                ))}
            </div>
        </Modal>
    );
};

const DetallePrevired = ({ id, equipo = [], onCerrar, onCambio, onIr }) => {
    const { user, setSelectedCompany } = useAuth();
    const navigate = useNavigate();
    const sid = user?.sessionId;
    const [p, setP] = useState(null);
    const [modal, setModal] = useState(null);
    const [trabajando, setTrabajando] = useState(null);
    const [cred, setCred] = useState(null);           // { usuario, clave } cuando se pide ver
    const [verFicha, setVerFicha] = useState(false);
    const [ficha, setFicha] = useState(null);
    const [manual, setManual] = useState(false);
    const [copiado, setCopiado] = useState(null);
    const archivoRef = useRef(null);

    const cargar = useCallback(async () => {
        try { setP((await leerOFallar(detallePreviredApi(sid, id))).planilla); }
        catch (e) { toast({ variant: 'destructive', title: 'No se pudo abrir', description: e.message }); onCerrar(); }
    }, [sid, id, onCerrar]);
    useEffect(() => { cargar(); }, [cargar]);

    const accion = async (clave, fn, ok) => {
        setTrabajando(clave);
        try {
            const r = await fn();
            if (r?.planilla) setP(r.planilla);
            if (ok) toast({ title: typeof ok === 'function' ? ok(r) : ok });
            onCambio?.();
            return r;
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo', description: e.message });
            return null;
        } finally { setTrabajando(null); }
    };

    const cargarLiquidaciones = () => accion('liq', () => leerOFallar(recargarLiquidacionesApi(sid, id)),
        (r) => r.cargadas ? `${r.cargadas} trabajador(es) desde las liquidaciones aprobadas` : 'No hay liquidaciones aprobadas de este mes');
    const comenzar = () => accion('comenzar', () => leerOFallar(comenzarPreviredApi(sid, id)),
        (r) => r.cargadas ? `Proceso comenzado: ${r.cargadas} trabajador(es) desde las liquidaciones aprobadas` : 'Proceso comenzado. No hay liquidaciones aprobadas de este mes: agrega los trabajadores a mano o apruébalas en Remuneraciones.');
    const validar = () => accion('validar', () => leerOFallar(validarPlanillaApi(sid, id)),
        (r) => r.planilla.errores ? `Quedan ${r.planilla.errores} error(es)` : 'Sin errores');
    const descargar = async () => {
        const r = await accion('archivo', () => leerOFallar(archivoPreviredApi(sid, id)));
        if (!r) return;
        const blob = new Blob([r.contenido], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url; a.download = r.nombre; a.click();
        URL.revokeObjectURL(url);
        if (!r.layout?.validado) toast({ title: 'Archivo descargado', description: 'El formato aún no se probó en Previred: revisa la primera carga con cuidado.' });
    };

    const cambiarEstado = async (estado, extra = {}) => {
        const r = await accion('estado', () => leerOFallar(estadoPreviredApi(sid, id, { estado, ...extra })), `Ahora: ${ESTADO_PREVIRED[estado].label}`);
        if (r) setModal(null);
    };
    const pedirEstado = (estado, textoBoton) => {
        const retro = esRetrocesoPrevired(p.estado, estado);
        const pago = estado === 'pagada';
        const motivo = retro || estado === 'sin_trabajadores';
        if (!retro && !pago && !motivo) { cambiarEstado(estado); return; }
        setModal({ tipo: 'estado', estado, textoBoton, pideMotivo: motivo, pidePago: pago });
    };

    const guardarLinea = async (datos) => {
        const r = modal.linea
            ? await accion('linea', () => leerOFallar(editarLineaApi(sid, modal.linea.id, datos)), 'Trabajador actualizado')
            : await accion('linea', () => leerOFallar(agregarLineasApi(sid, id, [datos])), 'Trabajador agregado');
        if (r) setModal(null);
    };
    const borrar = (l) => {
        if (!window.confirm(`¿Quitar a ${l.nombres || ''} ${l.apellidoPaterno || ''} de esta planilla?`)) return;
        accion('borrar', () => leerOFallar(borrarLineaApi(sid, l.id)), 'Trabajador quitado');
    };

    const importar = async (file) => {
        if (!file) return;
        try {
            const wb = read(await file.arrayBuffer());
            const filas = utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: false });
            const claves = Object.fromEntries(CAMPOS.map(([k, t]) => [norm(t), k]).concat(CAMPOS.map(([k]) => [k, k])));
            const lineas = filas.map(f => Object.fromEntries(Object.entries(f)
                .map(([col, val]) => [claves[norm(col)], val]).filter(([k]) => k)))
                .filter(l => l.rut || l.nombres);
            if (!lineas.length) { toast({ variant: 'destructive', title: 'No se encontraron trabajadores', description: 'Usa la plantilla: la primera fila son los títulos.' }); return; }
            await accion('excel', () => leerOFallar(agregarLineasApi(sid, id, lineas, 'excel')), `${lineas.length} trabajador(es) importados`);
        } catch (e) {
            toast({ variant: 'destructive', title: 'No se pudo leer el archivo', description: e.message });
        } finally { if (archivoRef.current) archivoRef.current.value = ''; }
    };
    const plantilla = () => descargarCsv('plantilla_previred.csv', CAMPOS.map(([, t]) => t), [CAMPOS.map(([k]) => ({
        rut: '12345678-5', nombres: 'Ana', apellido_paterno: 'Pérez', sexo: 'F', nacionalidad: 'Chilena', tipo_jornada: 'completa',
        dias_trabajados: 30, renta_imponible: 600000, afp: 'Habitat', salud: 'Fonasa', movimiento: '0',
    })[k] ?? '')]);

    const verClave = async () => {
        if (cred) { setCred(null); return; }
        const r = await accion('cred', () => leerOFallar(leerCredencialesPreviredApi(sid, p.empresaId)));
        if (r) setCred(r.credenciales);
    };
    const guardarClave = async ({ usuario, clave }) => {
        const r = await accion('cred', () => leerOFallar(guardarCredencialesPreviredApi(sid, p.empresaId, { usuario, clave })), 'Credenciales de Previred guardadas');
        if (r) { setModal(null); setCred(null); cargar(); }
    };

    const abrirFicha = async () => {
        if (!verFicha && !ficha) {
            try { setFicha((await leerOFallar(leerFichaApi(sid, p.empresaId, 'previred'))).ficha || {}); } catch { setFicha({}); }
        }
        setVerFicha(v => !v);
    };
    const guardarFicha = (f) => accion('ficha', () => leerOFallar(guardarFichaApi(sid, p.empresaId, f, 'previred')), 'Ficha guardada');

    const enviarAviso = async ({ prueba, correoPrueba }) => {
        const r = await accion('aviso', () => leerOFallar(avisarPreviredApi(sid, { ids: [id], prueba, correoPrueba })),
            prueba ? `Prueba enviada a ${correoPrueba}` : 'Aviso en camino');
        if (r) { setModal(null); if (!prueba) setTimeout(cargar, 4000); }
    };

    const copiar = async (clave, valor) => {
        try { await navigator.clipboard.writeText(String(valor ?? '')); setCopiado(clave); setTimeout(() => setCopiado(null), 1000); } catch { /* */ }
    };

    if (!p) {
        return (
            <PanelLateral abierto onCerrar={onCerrar} titulo="Cargando…">
                <div className="flex justify-center py-16"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>
            </PanelLateral>
        );
    }

    const editable = !['cargada', 'notificada', 'pagada', 'dnp', 'vencida'].includes(p.estado);
    const faltan = diasHasta(p.vencimiento);
    const liq = p.liquidaciones || {};
    const t = p.totales || {};
    const pasos = {
        pendiente: [
            { t: 'Comenzar proceso', on: comenzar, k: 'comenzar', primario: true },
            { t: 'Agregar trabajador', i: Plus, on: () => setModal({ tipo: 'linea' }) },
            { t: 'Importar Excel', i: Upload, on: () => archivoRef.current?.click(), k: 'excel' },
            { t: 'Sin trabajadores este mes', on: () => pedirEstado('sin_trabajadores', 'Confirmar') },
        ],
        datos_listos: [
            { t: 'Validar', on: validar, k: 'validar', primario: true },
            { t: 'Recargar liquidaciones', on: cargarLiquidaciones, k: 'liq' },
            { t: 'Agregar trabajador', i: Plus, on: () => setModal({ tipo: 'linea' }) },
            { t: 'Importar Excel', i: Upload, on: () => archivoRef.current?.click(), k: 'excel' },
        ],
        validada: [
            { t: 'Descargar archivo de carga', i: Download, on: descargar, k: 'archivo', primario: true },
            { t: 'Marcar cargada en Previred', on: () => pedirEstado('cargada', 'Marcar cargada') },
            { t: 'Volver a datos listos', on: () => pedirEstado('datos_listos', 'Volver') },
        ],
        cargada: [
            { t: 'Avisar al cliente', i: Send, on: () => setModal({ tipo: 'aviso' }), primario: true },
            { t: 'Pagó: marcar pagada', on: () => pedirEstado('pagada', 'Marcar pagada') },
            { t: 'Declarar sin pago (DNP)', on: () => pedirEstado('dnp', 'Declarar sin pago') },
            { t: 'Volver a validada', on: () => pedirEstado('validada', 'Volver') },
        ],
        notificada: [
            { t: 'Pagó: marcar pagada', on: () => pedirEstado('pagada', 'Marcar pagada'), primario: true },
            { t: 'Declarar sin pago (DNP)', on: () => pedirEstado('dnp', 'Declarar sin pago') },
            { t: 'Reenviar aviso', i: Send, on: () => setModal({ tipo: 'aviso' }) },
        ],
        dnp: [{ t: 'Pagó: marcar pagada', on: () => pedirEstado('pagada', 'Marcar pagada'), primario: true }],
        vencida: [
            { t: 'Pagó: marcar pagada', on: () => pedirEstado('pagada', 'Marcar pagada'), primario: true },
            { t: 'Declarar sin pago (DNP)', on: () => pedirEstado('dnp', 'Declarar sin pago') },
        ],
        pagada: [{ t: 'Volver a notificada', on: () => pedirEstado('notificada', 'Volver') }],
        sin_trabajadores: [{ t: 'Volver a pendiente', on: () => pedirEstado('pendiente', 'Reactivar'), primario: true }],
    }[p.estado] || [];

    const principal = pasos.find(x => x.primario);
    const otros = pasos.filter(x => x !== principal);
    const cerrada = ['pagada', 'sin_trabajadores'].includes(p.estado);
    const queToca = {
        pendiente: 'Comienza el proceso: se cargan los trabajadores desde las liquidaciones aprobadas del mes.',
        datos_listos: p.errores > 0 ? `Corrige los ${p.errores} error(es) de la planilla y valídala.` : 'Revisa los trabajadores y valida la planilla.',
        validada: 'Descarga el archivo y cárgalo en Previred (o usa la vista para carga manual).',
        cargada: `Avísale al cliente que debe pagar ${clp(p.totalPagar)} antes del ${fechaCorta(p.vencimiento)}.`,
        notificada: 'El cliente ya fue avisado. Cuando pague, márcala como pagada.',
        dnp: 'Declarada sin pago: el pago quedó postergado. Cuando pague, márcala como pagada.',
        vencida: 'Venció sin pago registrado. Si ya pagó, márcala; si no, declárala sin pago (DNP).',
        pagada: 'Listo: este mes quedó pagado.',
        sin_trabajadores: 'Este mes el cliente no tuvo trabajadores.',
    }[p.estado];
    const ETAPAS = [
        { t: 'Liquidaciones', hasta: 1 }, { t: 'Validada', hasta: 2 }, { t: 'Cargada en Previred', hasta: 3 },
        { t: 'Aviso al cliente', hasta: 4 }, { t: 'Pagada', hasta: 5 },
    ];
    const NIVEL = { pendiente: 0, datos_listos: 1, validada: 2, cargada: 3, notificada: 4, dnp: 4, vencida: 4, pagada: 5 };
    const nivel = NIVEL[p.estado] ?? 0;

    // Ir a las liquidaciones de ESTE cliente en Remuneraciones.
    const irALiquidaciones = () => {
        const empresa = { id: p.empresaId, razon_social: p.empresa?.razonSocial, razonSocial: p.empresa?.razonSocial };
        setSelectedCompany?.(empresa);
        // Igual que el selector global: elegir una empresa deja de ser «Todas las empresas».
        try { localStorage.setItem('selectedCompany', JSON.stringify(empresa)); localStorage.removeItem('companyScope'); } catch { /* */ }
        navigate('/rrhh?sub=liquidaciones');
    };

    const erroresLineas = (p.lineas || []).flatMap(l => (l.errores || []).map(e => ({ ...e, quien: `${l.nombres || ''} ${l.apellidoPaterno || ''}`.trim() || l.rut })));
    const avisosLineas = (p.lineas || []).flatMap(l => (l.advertencias || []).map(e => ({ ...e, quien: `${l.nombres || ''} ${l.apellidoPaterno || ''}`.trim() || l.rut })));

    return (
        <PanelLateral abierto onCerrar={onCerrar}
            titulo={p.empresa?.razonSocial || 'Previred'}
            subtitulo={<>
                <span className="tabular-nums">{p.empresa?.rut}</span><span className="text-slate-300">·</span>
                <span>Remuneraciones de {nombrePeriodo(p.periodo)}</span><span className="text-slate-300">·</span>
                <EtiquetaEstado info={ESTADO_PREVIRED[p.estado]} />
            </>}>
            <input ref={archivoRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => importar(e.target.files?.[0])} />
            <div className="p-5 space-y-4">
                {onIr && <NavegacionMeses vecinos={p.vecinos} pendientes={p.otrosPendientes} estados={ESTADO_PREVIRED} onIr={onIr} />}

                <section className="bg-white border border-[#efe8dd] rounded-xl p-4 shadow-sm">
                    {p.estado !== 'sin_trabajadores' && (
                        <ol className="flex items-center mb-4">
                            {ETAPAS.map((e, i) => {
                                const hecha = nivel >= e.hasta;
                                const enCurso = !hecha && nivel === e.hasta - 1;
                                return (
                                    <li key={e.t} className={`flex items-center ${i < ETAPAS.length - 1 ? 'flex-1' : ''}`}>
                                        <span className="flex items-center gap-2">
                                            <span className={`h-6 w-6 rounded-full flex items-center justify-center text-[11px] font-semibold shrink-0 ${
                                                hecha ? 'bg-emerald-500 text-white' : enCurso ? (p.estado === 'vencida' ? 'bg-red-500 text-white' : 'bg-slate-900 text-white') : 'bg-slate-100 text-slate-400'}`}>
                                                {hecha ? <Check size={13} /> : i + 1}
                                            </span>
                                            <span className={`text-[12px] whitespace-nowrap ${enCurso ? 'font-semibold text-slate-900' : hecha ? 'text-slate-600' : 'text-slate-400'}`}>{e.t}</span>
                                        </span>
                                        {i < ETAPAS.length - 1 && <span className={`flex-1 h-px mx-2 ${hecha ? 'bg-emerald-300' : 'bg-slate-200'}`} />}
                                    </li>
                                );
                            })}
                        </ol>
                    )}
                    <div className="flex items-start gap-4 flex-wrap">
                        <div className="flex-1 min-w-[220px]">
                            <p className="text-[11px] font-medium text-slate-400 uppercase tracking-wide">Próximo paso</p>
                            <p className="text-[14px] text-slate-800 mt-0.5">{queToca}</p>
                            {!cerrada && (
                                <p className={`text-[12px] mt-1 ${faltan !== null && faltan < 0 ? 'text-red-600' : 'text-slate-500'}`}>
                                    {p.estado === 'dnp' ? 'Pago postergado (DNP)' : `Vence el ${fechaCorta(p.vencimiento)}`}
                                    {p.estado !== 'dnp' && faltan !== null && (faltan < 0 ? ` · venció hace ${-faltan} día${faltan === -1 ? '' : 's'}` : faltan === 0 ? ' · hoy' : ` · en ${faltan} día${faltan === 1 ? '' : 's'}`)}
                                </p>
                            )}
                        </div>
                        {principal && (
                            <Boton primario onClick={principal.on} cargando={principal.k && trabajando === principal.k} className="h-9 px-4 text-[13px]">
                                {principal.i && trabajando !== principal.k && <principal.i size={15} />} {principal.t}
                            </Boton>
                        )}
                    </div>
                    <div className="flex items-center gap-x-4 gap-y-1 flex-wrap mt-3 pt-3 border-t border-[#f5f0e8]">
                        {otros.map(x => (
                            <button key={x.t} onClick={x.on} disabled={x.k && trabajando === x.k}
                                className="text-[12px] text-slate-500 hover:text-slate-900 underline decoration-dotted underline-offset-2 disabled:opacity-50">
                                {x.k && trabajando === x.k ? 'Trabajando…' : x.t}
                            </button>
                        ))}
                        <div className="ml-auto flex items-center gap-2">
                            <span className="text-[12px] text-slate-400">Responsable</span>
                            <select value={p.responsableId || ''}
                                onChange={(e) => accion('resp', () => leerOFallar(editarPlanillaApi(sid, id, { responsableId: e.target.value || null })), 'Responsable cambiado')}
                                className="h-8 bg-white border border-[#efe8dd] rounded-lg text-[12px] text-slate-700 px-2 focus:outline-none">
                                <option value="">Sin asignar</option>
                                {equipo.map(u => <option key={u.id} value={u.id}>{u.nombre}</option>)}
                            </select>
                        </div>
                    </div>
                </section>

                {/* Credenciales de ESTE cliente */}
                <Seccion titulo="Acceso a Previred del cliente"
                    extra={<div className="flex gap-1.5">
                        {p.empresa?.tieneClave && <Boton onClick={verClave} cargando={trabajando === 'cred'}>{cred ? <EyeOff size={13} /> : <Eye size={13} />} {cred ? 'Ocultar' : 'Ver clave'}</Boton>}
                        <Boton onClick={() => setModal({ tipo: 'cred' })}>{p.empresa?.tieneClave ? 'Cambiar' : 'Registrar'}</Boton>
                    </div>}>
                    {p.empresa?.tieneClave ? (
                        <div className="flex flex-wrap gap-x-6 gap-y-1 text-[12px]">
                            <span className="text-slate-500">Usuario <span className="text-slate-800 tabular-nums">{p.empresa?.usuarioPrevired || '—'}</span></span>
                            <span className="text-slate-500">Clave <span className="text-slate-800 font-mono">{cred ? cred.clave : '••••••••'}</span>
                                {cred && <button onClick={() => copiar('clave', cred.clave)} className="ml-1 text-slate-400 hover:text-slate-700">{copiado === 'clave' ? <Check size={12} /> : <Copy size={12} />}</button>}
                            </span>
                            <span className="text-[11px] text-slate-400">Ver la clave queda registrado en la bitácora.</span>
                        </div>
                    ) : (
                        <p className="text-[12px] text-amber-700">Este cliente no tiene usuario y clave de Previred registrados.</p>
                    )}
                </Seccion>

                {/* Totales */}
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                    {[['AFP + SIS', t.afp], ['Salud', t.salud], ['Cesantía', t.afc], ['Mutual', t.mutual], ['Trabajadores', null, p.trabajadores]].map(([n, v, x]) => (
                        <div key={n} className="bg-white border border-[#efe8dd] rounded-lg px-3 py-2">
                            <p className="text-[11px] text-slate-500 truncate">{n}</p>
                            <p className="text-[14px] font-semibold tabular-nums text-slate-900">{x !== undefined ? x : clp(v)}</p>
                        </div>
                    ))}
                    <div className="bg-slate-900 rounded-lg px-3 py-2 text-white">
                        <p className="text-[11px] text-white/60">Total</p>
                        <p className="text-[14px] font-semibold tabular-nums">{clp(p.totalPagar)}</p>
                    </div>
                </div>

                <p className="text-[11px] text-slate-500">
                    En Remuneraciones: {liq.vigentes} trabajador{liq.vigentes === 1 ? '' : 'es'} vigente{liq.vigentes === 1 ? '' : 's'} ·{' '}
                    {liq.aprobadas} de {liq.total} liquidaci{liq.total === 1 ? 'ón' : 'ones'} aprobada{liq.aprobadas === 1 ? '' : 's'}.
                    {liq.vigentes > liq.aprobadas && <span className="text-amber-700"> Faltan liquidaciones por aprobar: esos trabajadores no entran a la planilla.</span>}
                    {' '}<button onClick={irALiquidaciones} className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-900 underline decoration-dotted underline-offset-2">
                        Ir a las liquidaciones de este cliente <ExternalLink size={11} />
                    </button>
                    {p.topes?.afp ? <span className="text-slate-400"> · Tope imponible {clp(p.topes.afp)}</span> : null}
                    {!p.topes?.mutual && <span className="text-amber-700"> · Sin mutualidad configurada en RRHH.</span>}
                </p>

                {(erroresLineas.length > 0 || avisosLineas.length > 0) && (
                    <ul className="space-y-1 max-h-40 overflow-y-auto">
                        {erroresLineas.map((e, i) => (
                            <li key={`e${i}`} className="flex gap-2 text-[12px] text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-1">
                                <AlertCircle size={13} className="shrink-0 mt-0.5" /><span><span className="font-medium">{e.quien}:</span> {e.texto}</span>
                            </li>
                        ))}
                        {avisosLineas.map((e, i) => (
                            <li key={`a${i}`} className="flex gap-2 text-[12px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-1">
                                <AlertCircle size={13} className="shrink-0 mt-0.5" /><span><span className="font-medium">{e.quien}:</span> {e.texto}</span>
                            </li>
                        ))}
                    </ul>
                )}

                <Seccion titulo={`Trabajadores (${(p.lineas || []).length})`}
                    extra={<div className="flex items-center gap-2">
                        <button onClick={() => setManual(m => !m)} className="text-[11px] text-slate-500 hover:text-slate-900 underline decoration-dotted underline-offset-2">
                            {manual ? 'Ver tabla' : 'Vista para carga manual'}
                        </button>
                        {editable && <button onClick={plantilla} className="text-[11px] text-slate-500 hover:text-slate-900 underline decoration-dotted underline-offset-2">Plantilla Excel</button>}
                    </div>}>
                    {!(p.lineas || []).length ? (
                        <p className="text-[12px] text-slate-400">Sin trabajadores. Carga las liquidaciones aprobadas, agrégalos a mano o importa un Excel.</p>
                    ) : manual ? (
                        <div className="space-y-3">
                            {p.lineas.map(l => (
                                <div key={l.id} className="border border-[#efe8dd] rounded-lg">
                                    <p className="px-3 py-1.5 text-[12px] font-medium text-slate-800 bg-slate-50 border-b border-[#efe8dd]">{l.nombres} {l.apellidoPaterno} · {l.rut}</p>
                                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 px-3 py-2">
                                        {[['Total imponible', l.rentaImponible], ['Seguro de cesantía (imponible)', l.rentaImponibleCesantia], ['Días trabajados', l.diasTrabajados],
                                          ['Jornada', l.tipoJornada], ['Previsión', l.afp], ['Cotización AFP', l.cotizacionAfp], ['Salud', l.salud],
                                          ['Cotización salud', l.cotizacionSalud], ['Mutualidad', l.mutual], ['Cesantía trabajador', l.cesantiaTrabajador],
                                          ['Cesantía empleador', l.cesantiaEmpleador], ['Cargas familiares', l.cargas]].map(([n, v]) => (
                                            <button key={n} onClick={() => copiar(`${l.id}${n}`, v)} className="flex items-center justify-between gap-2 py-0.5 text-left hover:bg-slate-50 rounded">
                                                <span className="text-[11px] text-slate-500">{n}</span>
                                                <span className="text-[12px] tabular-nums text-slate-800 flex items-center gap-1">
                                                    {typeof v === 'number' || /^\d+(\.\d+)?$/.test(String(v ?? '')) ? Math.round(Number(v)).toLocaleString('es-CL') : (v || '—')}
                                                    {copiado === `${l.id}${n}` ? <Check size={11} className="text-emerald-600" /> : <Copy size={11} className="text-slate-300" />}
                                                </span>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <div className="overflow-x-auto -mx-4">
                            <table className="w-full min-w-[720px] text-[12px]">
                                <thead>
                                    <tr className="text-[11px] text-slate-400 border-b border-[#f5f0e8]">
                                        <th className="text-left font-normal px-4 py-1">Trabajador</th>
                                        <th className="text-right font-normal px-2">Días</th>
                                        <th className="text-right font-normal px-2">Imponible</th>
                                        <th className="text-left font-normal px-2">AFP</th>
                                        <th className="text-left font-normal px-2">Salud</th>
                                        <th className="text-right font-normal px-2">Cesantía</th>
                                        <th className="text-left font-normal px-2">Mov.</th>
                                        <th className="px-4 w-[1%]"></th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {p.lineas.map(l => (
                                        <tr key={l.id} className="border-b border-[#f5f0e8] last:border-0 hover:bg-slate-50/60">
                                            <td className="px-4 py-1.5">
                                                <button disabled={!editable} onClick={() => setModal({ tipo: 'linea', linea: l })} className="text-left disabled:cursor-default">
                                                    <span className="text-slate-800">{l.nombres} {l.apellidoPaterno}</span>
                                                    {(l.errores || []).length > 0 && <AlertCircle size={12} className="inline ml-1 text-red-500" />}
                                                    <span className="block text-[11px] text-slate-400 tabular-nums">{l.rut || 'sin RUT'} · {l.origen === 'liquidacion' ? 'liquidación' : l.origen}</span>
                                                </button>
                                            </td>
                                            <td className="text-right px-2 tabular-nums">{Number(l.diasTrabajados)}</td>
                                            <td className="text-right px-2 tabular-nums">{clp(l.rentaImponible)}</td>
                                            <td className="px-2">{l.afp || <span className="text-red-500">falta</span>} <span className="text-slate-400 tabular-nums">{clp(l.cotizacionAfp)}</span></td>
                                            <td className="px-2">{l.salud || <span className="text-red-500">falta</span>} <span className="text-slate-400 tabular-nums">{clp(l.cotizacionSalud)}</span></td>
                                            <td className="text-right px-2 tabular-nums">{clp(Number(l.cesantiaTrabajador) + Number(l.cesantiaEmpleador))}</td>
                                            <td className="px-2 text-slate-500" title={p.movimientos?.[l.movimiento]}>{l.movimiento === '0' ? '—' : l.movimiento}</td>
                                            <td className="px-4">
                                                {editable && <button onClick={() => borrar(l)} className="text-slate-300 hover:text-red-500" aria-label="Quitar"><Trash2 size={13} /></button>}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </Seccion>

                <Seccion titulo={<button onClick={abrirFicha} className="flex items-center gap-1">{verFicha ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Ficha del cliente</button>}>
                    {verFicha && ficha ? <FichaTributaria ficha={ficha} onGuardar={guardarFicha} modulo="previred" />
                        : <p className="text-[11px] text-slate-400">Día de pago, caja de compensación y a quién se avisa.</p>}
                </Seccion>

                <Seccion titulo="Historial">
                    <Historial eventos={p.eventos} etiquetaEstado={(e) => ESTADO_PREVIRED[e]?.label || e} />
                </Seccion>
            </div>

            {modal?.tipo === 'linea' && (
                <FormLinea titulo={modal.linea ? 'Editar trabajador' : 'Agregar trabajador'} inicial={modal.linea || {}}
                    movimientos={p.movimientos} onGuardar={guardarLinea} onCerrar={() => setModal(null)} />
            )}
            {modal?.tipo === 'estado' && (
                <ModalEstado titulo={`${modal.textoBoton} · ${ESTADO_PREVIRED[modal.estado].label}`} subtitulo={p.empresa?.razonSocial}
                    pideMotivo={modal.pideMotivo} pidePago={modal.pidePago} textoBoton={modal.textoBoton} minFecha={`${p.periodo}-01`}
                    onConfirmar={(x) => cambiarEstado(modal.estado, x)} onCerrar={() => setModal(null)} />
            )}
            {modal?.tipo === 'aviso' && (
                <ModalAviso titulo="Avisar cotizaciones Previred" cantidad={1} sinCorreo={(p.correos || []).length ? 0 : 1}
                    onEnviar={enviarAviso} onCerrar={() => setModal(null)} />
            )}
            {modal?.tipo === 'cred' && <ModalCredenciales actual={p.empresa?.usuarioPrevired} onGuardar={guardarClave} onCerrar={() => setModal(null)} />}
        </PanelLateral>
    );
};

const ModalCredenciales = ({ actual, onGuardar, onCerrar }) => {
    const [usuario, setUsuario] = useState(actual || '');
    const [clave, setClave] = useState('');
    const [ver, setVer] = useState(false);
    return (
        <Modal titulo="Acceso a Previred del cliente" subtitulo="Se guarda cifrado; solo para este cliente" onCerrar={onCerrar}
            pie={<><Boton onClick={onCerrar}>Cancelar</Boton><Boton primario disabled={!usuario && !clave} onClick={() => onGuardar({ usuario: usuario || undefined, clave: clave || undefined })}>Guardar</Boton></>}>
            <Campo label="Usuario (RUT)"><input value={usuario} onChange={(e) => setUsuario(e.target.value)} placeholder="12.345.678-5" className={inputCls} /></Campo>
            <Campo label="Clave" ayuda="vacío = no cambiar">
                <div className="relative">
                    <input type={ver ? 'text' : 'password'} value={clave} onChange={(e) => setClave(e.target.value)} className={`${inputCls} pr-9`} autoComplete="new-password" />
                    <button type="button" onClick={() => setVer(v => !v)} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400">{ver ? <EyeOff size={14} /> : <Eye size={14} />}</button>
                </div>
            </Campo>
        </Modal>
    );
};

export default DetallePrevired;
