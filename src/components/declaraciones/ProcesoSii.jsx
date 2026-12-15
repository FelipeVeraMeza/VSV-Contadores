// ============================================================================
// «FLUJO COMPLETO» DE VARIAS A LA VEZ · 15-12-2026
// ----------------------------------------------------------------------------
// Todo en uno: extraer del SII, generar el F29 y dejarlo guardado en el SII
// (y «Guardado» en la app). La confirmación y el avance por empresa. El
// trabajo lo hace el servidor (POST /api/iva/procesar): 4 empresas a la vez,
// cada una con su clave; nunca se envía una declaración. Si el servidor no
// puede abrir más navegadores, baja solo y lo avisa arriba (15-12-2026).
// ============================================================================
import React from 'react';
import { Play, Loader2, CheckCircle2, AlertCircle, Clock, X } from 'lucide-react';
import { Modal, Boton } from './comunes';
import { nombrePeriodo, resumirFallaNavegador } from '@/lib/declaraciones';

const clp = (n) => '$' + Math.round(Number(n) || 0).toLocaleString('es-CL');

export const INICIABLES = ['pendiente', 'datos_listos', 'guardado'];

export const ModalIniciarSii = ({ elegidas, periodo, onConfirmar, onCerrar, cargando, soloF29 = false }) => {
    const iniciables = elegidas.filter(d => INICIABLES.includes(d.estado));
    const saltadas = elegidas.length - iniciables.length;
    const [pa, pm] = String(periodo).split('-').map(Number);
    const cierre = new Date(pa, pm, 1);
    const yaBajadas = iniciables.filter(d => d.extraidoAt && new Date(d.extraidoAt) >= cierre).length;
    const minutos = Math.max(1, Math.ceil(iniciables.length / 4) * 3);
    return (
        <Modal titulo={`${soloF29 ? 'Solo F29 en el SII' : 'Flujo completo'} · F29 de ${nombrePeriodo(periodo)}`} subtitulo="Cada empresa con su propia clave" onCerrar={onCerrar} ancho="max-w-lg"
            pie={<>
                <Boton onClick={onCerrar}>Cancelar</Boton>
                <Boton primario disabled={!iniciables.length} cargando={cargando} onClick={() => onConfirmar(iniciables)}>
                    <Play size={14} /> {soloF29 ? `Hacer solo el F29 (${iniciables.length})` : `Hacer el flujo completo (${iniciables.length})`}
                </Boton>
            </>}>
            <p className="text-[13px] text-slate-700">Para cada una de las <strong>{iniciables.length}</strong> empresas, en orden:</p>
            <ol className="text-[12px] text-slate-700 list-decimal pl-5 space-y-1">
                {soloF29 ? (
                    <li><strong>Sin extraer</strong>: usa las compras, ventas y honorarios que ya están en la app.
                        {yaBajadas < iniciables.length && <span className="text-amber-800"> {iniciables.length - yaBajadas} no tienen el mes descargado completo: si no coincide con el SII, el robot no guarda.</span>}</li>
                ) : (<>
                    <li><strong>Compras y ventas del mes</strong> del Registro de Compras y Ventas.
                        {yaBajadas > 0 && <> Las {yaBajadas} que ya están descargadas completas no se vuelven a bajar.</>}</li>
                    <li><strong>Boletas de honorarios</strong> recibidas del mes (siempre).</li>
                </>)}
                <li><strong>«Declarar y Pagar F29»</strong>: revisa la ventana del PPM y la acepta solo si coincide, lee la propuesta y,
                    si ventas, compras, honorarios y PPM coinciden, aprieta «Guardar Formulario» → «Guardar y declarar más tarde».</li>
                <li><strong>En la app</strong>: si quedó guardado en el SII, el F29 pasa a «Guardado» (a tu nombre si no tenía responsable).
                    Si algo no coincide, queda como está y el panel dice por qué.</li>
                <li><strong>Sin movimiento</strong>: si el SII dice «no presentas información» y nuestro F29 está <strong>todo en $0</strong>,
                    la presenta con «Declarar sin movimiento» → «Enviar» y queda «Declarado» en la app.</li>
            </ol>
            <p className="text-[12px] text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-2">
                <strong>Nunca envía una declaración con cifras.</strong> Enviar y pagar lo hace una persona en el SII.
                La única excepción es la declaración <strong>sin movimiento</strong> con todo en $0.
            </p>
            {saltadas > 0 && (
                <p className="text-[12px] text-slate-600">Se saltan <strong>{saltadas}</strong> ya avisadas, declaradas o vencidas.</p>
            )}
            <p className="text-[12px] text-slate-500">
                Van 4 empresas a la vez: calcula unos {minutos} minutos. Puedes seguir trabajando; el avance queda arriba de la lista.
            </p>
        </Modal>
    );
};

const ETAPA = {
    en_cola: { t: 'En cola', i: Clock, c: 'text-slate-400' },
    extrayendo: { t: 'Extrayendo', i: Loader2, c: 'text-sky-700', gira: true },
    sii: { t: 'En el SII', i: Loader2, c: 'text-indigo-700', gira: true },
    listo: { t: 'Listo', i: CheckCircle2, c: 'text-emerald-700' },
    error: { t: 'Error', i: AlertCircle, c: 'text-red-700' },
};

const resultado = (f) => {
    // «Servidor» no es el SII: el navegador del robot no pudo abrir (15-12-2026).
    if (f.etapa === 'error') return {
        texto: `${f.tipo === 'servidor' ? 'Servidor' : f.paso === 'sii' ? 'En el SII' : 'Al extraer'}: ${resumirFallaNavegador(f.motivo) || 'falló'}`,
        tono: f.tipo === 'servidor' ? 'text-amber-800' : 'text-red-700',
    };
    if (f.etapa !== 'listo') return { texto: f.detalle || '', tono: 'text-slate-500' };
    if (f.yaDeclarado) return { texto: f.motivo, tono: 'text-slate-600' };
    if (f.declaradoSinMovimiento) return { texto: f.motivo, tono: 'text-emerald-700' };
    if (f.sinInformacion) return { texto: f.motivo, tono: 'text-amber-800' };
    const aviso = f.avisoApp ? ` · ${f.avisoApp}` : '';
    if (f.guardado) return { texto: `Guardado en el SII, sin enviar${f.estadoApp ? ', y «Guardado» en la app' : ''}${f.total != null ? ` · total ${clp(f.total)}` : ''}${aviso}`, tono: f.avisoApp ? 'text-amber-800' : 'text-emerald-700' };
    return { texto: `No se guardó: ${f.motivo || 'revisa el detalle'}${aviso}`, tono: 'text-amber-800' };
};

export const PanelProcesoSii = ({ progreso, onAbrir, onCerrar }) => {
    if (!progreso) return null;
    const { filas = [], total = 0, terminadas = 0, fallidas = 0, guardadas = 0, activo, paralelo, modo, avisoParalelo } = progreso;
    const delServidor = filas.filter(f => f.etapa === 'error' && f.tipo === 'servidor').length;
    const nombreModo = modo === 'solo_f29' ? 'Solo F29 en el SII' : 'Flujo completo';
    const pct = total ? Math.round((terminadas / total) * 100) : 0;
    const orden = { sii: 0, extrayendo: 1, error: 2, listo: 3, en_cola: 4 };
    const vista = [...filas].sort((a, b) => (orden[a.etapa] ?? 9) - (orden[b.etapa] ?? 9));
    return (
        <section className="bg-white border border-[#efe8dd] rounded-xl shadow-sm flex-shrink-0">
            <div className="flex items-center gap-3 px-4 py-2 border-b border-[#f5f0e8]">
                {activo ? <Loader2 size={14} className="animate-spin text-slate-500" /> : <CheckCircle2 size={14} className="text-emerald-600" />}
                <span className="text-[13px] font-medium text-slate-800 flex-1">
                    {activo ? `${nombreModo} · ${terminadas} de ${total}${paralelo ? ` · ${paralelo} a la vez` : ''}`
                        : `${nombreModo} terminado · ${total - fallidas} listas`}
                </span>
                <span className="text-[12px] text-emerald-700 tabular-nums">{guardadas} guardadas</span>
                {fallidas > 0 && (
                    <span className="text-[12px] text-red-700 tabular-nums" title={delServidor ? `${delServidor} porque el servidor no pudo abrir el navegador: no son errores del SII, se pueden volver a lanzar` : undefined}>
                        {fallidas} con error{delServidor ? ` (${delServidor} del servidor)` : ''}
                    </span>
                )}
                {!activo && onCerrar && (
                    <button type="button" onClick={onCerrar} title="Ocultar" className="text-slate-400 hover:text-slate-700"><X size={14} /></button>
                )}
            </div>
            {avisoParalelo && (
                <p className="px-4 py-1 text-[12px] text-amber-800 bg-amber-50 border-b border-amber-100">{avisoParalelo}</p>
            )}
            <div className="h-1 bg-slate-100"><div className="h-1 bg-slate-800 transition-all" style={{ width: `${pct}%` }} /></div>
            <ul className="max-h-64 overflow-y-auto divide-y divide-[#f5f0e8]">
                {vista.map(f => {
                    const e = ETAPA[f.etapa] || ETAPA.en_cola;
                    const r = resultado(f);
                    const Icono = e.i;
                    return (
                        <li key={f.id} className="flex items-center gap-3 px-4 py-1.5 text-[12px]">
                            <span className={`w-24 shrink-0 inline-flex items-center gap-1.5 ${e.c}`}>
                                <Icono size={13} className={e.gira ? 'animate-spin' : ''} /> {e.t}
                            </span>
                            <button type="button" onClick={() => onAbrir?.(f.id)} className="w-64 shrink-0 truncate text-left text-slate-800 hover:underline" title={f.razonSocial}>
                                {f.razonSocial}
                            </button>
                            <span className={`flex-1 truncate ${r.tono}`} title={r.texto}>{r.texto}</span>
                        </li>
                    );
                })}
            </ul>
        </section>
    );
};
