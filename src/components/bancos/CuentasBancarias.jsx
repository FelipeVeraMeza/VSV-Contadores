import { memo } from 'react';
import { Plus, RefreshCw, Upload, Pencil, ShieldCheck, FileSpreadsheet, Loader2, Layers, AlertTriangle } from 'lucide-react';
import { nombreBanco } from '@/lib/cartola';

// LAS CUENTAS DE LA EMPRESA · 07-10-2026
// Reemplaza el antiguo «Sincronización automática» (ConexionBanco.jsx), que
// mostraba seis logos traídos de sitios externos, pedía RUT y clave CADA VEZ y
// además no mandaba la sesión, así que el servidor lo rechazaba siempre.
//
// Ahora cada cuenta es una tarjeta: banco, número, saldo según la última
// cartola, de cuándo es y cómo se actualiza —con la conexión guardada (BCI) o
// subiendo el Excel (los demás)—. La que se elige queda recordada.
const COLORES = {
    BCI: 'bg-[#fde8e8] text-[#b4121b]',
    SANTANDER: 'bg-[#fdeaea] text-[#cc0000]',
    CHILE: 'bg-[#e6eefb] text-[#0b3b8c]',
    ESTADO: 'bg-[#fff1e3] text-[#c4581a]',
    SCOTIABANK: 'bg-[#fdeaea] text-[#b7141f]',
    ITAU: 'bg-[#fff2e0] text-[#d35400]',
};
const sigla = (banco) => (nombreBanco(banco).replace(/^Banco\s+(de\s+)?/i, '').slice(0, 3) || '?').toUpperCase();
const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
// El banco fecha lo de la tarde del viernes al lunes: «al 07-12» siendo 4 se
// leería como un error. Nunca se muestra una fecha futura.
const hastaHoy = (f) => {
    const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
    return f && f > hoy ? hoy : f;
};
const dia = (f) => (f ? String(f).slice(0, 10).split('-').reverse().join('-') : '');
const hace = (f) => {
    if (!f) return '';
    const min = Math.round((Date.now() - new Date(f).getTime()) / 60000);
    if (min < 1) return 'recién';
    if (min < 60) return `hace ${min} min`;
    const h = Math.round(min / 60);
    if (h < 24) return `hace ${h} h`;
    const d = Math.round(h / 24);
    return d === 1 ? 'ayer' : `hace ${d} días`;
};
const tipoTexto = { corriente: 'Cta. corriente', vista: 'Cta. vista', ahorro: 'Cta. ahorro', otra: 'Cuenta' };

// Días desde la última cartola: más de 10 es una cartola atrasada para
// conciliar el mes.
const diasDesde = (f) => (f ? Math.floor((Date.now() - new Date(`${f}T12:00:00`).getTime()) / 86400000) : null);

const Tarjeta = ({ activa, onClick, children, className = '' }) => (
    <div role="button" tabIndex={0} onClick={onClick} onKeyDown={(e) => (e.key === 'Enter' ? onClick() : null)}
        className={`relative shrink-0 w-[250px] rounded-lg border bg-white px-3 py-2.5 text-left cursor-pointer transition-colors ${activa ? 'border-blue-500 ring-1 ring-blue-500/30' : 'border-[#efe8dd] hover:border-slate-300'} ${className}`}>
        {children}
    </div>
);

const CuentasBancarias = ({
    cuentas = [], saldos = new Map(), seleccion, onSeleccionar, onAgregar, onEditar, onSincronizar, onSubir,
    sincronizando = null, vistaGlobal = false, puedeAgregar = true, totalMovimientos = 0,
}) => (
    <div className="shrink-0 flex gap-2 overflow-x-auto pb-1">
        {cuentas.length > 1 && (
            <Tarjeta activa={seleccion === 'todas'} onClick={() => onSeleccionar('todas')}>
                <div className="flex items-center gap-2">
                    <span className="h-8 w-8 rounded-md bg-slate-100 text-slate-600 flex items-center justify-center"><Layers size={15} /></span>
                    <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900">Todas las cuentas</div>
                        <div className="text-[11px] text-slate-500">{cuentas.length} cuentas · {totalMovimientos} movimientos</div>
                    </div>
                </div>
                <p className="mt-2 text-[11px] text-slate-400">Abonos y cargos juntos. Para saldos y cuadratura, elige una cuenta.</p>
            </Tarjeta>
        )}

        {cuentas.map((c) => {
            const s = saldos.get(c.id);
            const enCurso = sincronizando === c.id;
            const atraso = diasDesde(c.hasta);
            return (
                <Tarjeta key={c.id} activa={seleccion === c.id} onClick={() => onSeleccionar(c.id)}>
                    <div className="flex items-start gap-2">
                        <span className={`h-8 w-8 shrink-0 rounded-md text-[10px] font-bold flex items-center justify-center ${COLORES[c.banco] || 'bg-slate-100 text-slate-600'}`}>{sigla(c.banco)}</span>
                        <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium text-slate-900 truncate" title={c.alias || c.bancoNombre}>{c.alias || c.bancoNombre}</div>
                            <div className="text-[11px] text-slate-500 truncate">
                                {c.alias ? `${c.bancoNombre} · ` : ''}{tipoTexto[c.tipo] || 'Cuenta'}{c.numeroCuenta ? ` ${c.numeroCuenta}` : ' · sin número'}
                            </div>
                            {vistaGlobal && <div className="text-[11px] text-slate-400 truncate">{c.razonSocial}</div>}
                        </div>
                        <button type="button" title="Editar cuenta" onClick={(e) => { e.stopPropagation(); onEditar(c); }}
                            className="p-1 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100"><Pencil size={13} /></button>
                    </div>

                    <div className="mt-2 flex items-baseline justify-between gap-2">
                        <span className="text-base font-semibold tabular-nums text-slate-900">{s ? clp(s.saldo) : '—'}</span>
                        <span className={`text-[11px] tabular-nums ${atraso > 10 ? 'text-amber-700' : 'text-slate-500'}`}
                            title={atraso > 10 ? `La última cartola es de hace ${atraso} días: falta cargar lo más reciente para conciliar.` : undefined}>
                            {c.hasta ? <>{atraso > 10 && <AlertTriangle size={11} className="inline mr-0.5 -mt-px" />}al {dia(hastaHoy(c.hasta))}</> : 'sin movimientos'}
                        </span>
                    </div>

                    <div className="mt-1.5 text-[11px] truncate">
                        {c.tieneRobot ? (
                            c.conexionGuardada
                                ? <span className="text-emerald-700 inline-flex items-center gap-1"
                                    title={c.automatica ? 'Se descarga sola cada 3 horas, de 08:00 a 23:00. «Actualizar» trae ahora mismo los movimientos hasta hoy.' : undefined}>
                                    <ShieldCheck size={12} /> {c.conexionSistema ? 'Clave del sistema' : 'Conexión guardada'} · {c.usuarioMascara}{c.automatica ? ' · auto cada 3 h' : ''}
                                  </span>
                                : <span className="text-slate-500">Sin conexión guardada</span>
                        ) : (
                            <span className="text-slate-500 inline-flex items-center gap-1"><FileSpreadsheet size={12} /> Se actualiza con el Excel del banco</span>
                        )}
                    </div>
                    {c.ultimoResultado && (
                        <div className={`text-[11px] truncate ${/^Error/.test(c.ultimoResultado) ? 'text-rose-600' : 'text-slate-400'}`} title={c.ultimoResultado}>
                            {hace(c.ultimaSincronizacion)} · {c.ultimoResultado}
                        </div>
                    )}

                    <div className="mt-2 flex gap-1.5" onClick={(e) => e.stopPropagation()}>
                        {c.tieneRobot && (
                            <button type="button" disabled={Boolean(sincronizando)} onClick={() => onSincronizar(c)}
                                className="h-7 flex-1 rounded-md border border-[#efe8dd] bg-white text-xs text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center gap-1 disabled:opacity-50">
                                {enCurso ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                                {enCurso ? 'Descargando…' : c.conexionGuardada ? 'Actualizar' : 'Conectar'}
                            </button>
                        )}
                        <button type="button" disabled={enCurso} onClick={() => onSubir(c)}
                            className="h-7 flex-1 rounded-md border border-[#efe8dd] bg-white text-xs text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center gap-1 disabled:opacity-50">
                            <Upload size={12} /> Subir cartola
                        </button>
                    </div>
                    {enCurso && <p className="mt-1 text-[11px] text-slate-500">Entrando al banco; puede tardar 1 a 3 minutos.</p>}
                </Tarjeta>
            );
        })}

        <button type="button" onClick={onAgregar} disabled={!puedeAgregar}
            title={puedeAgregar ? undefined : 'Elige una empresa arriba para agregarle una cuenta'}
            className="shrink-0 w-[170px] rounded-lg border border-dashed border-[#e2d8c8] bg-slate-50/50 px-3 py-2.5 text-xs text-slate-600 hover:bg-white hover:border-slate-300 flex flex-col items-center justify-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed">
            <Plus size={16} />
            Agregar cuenta
            <span className="text-[11px] text-slate-400 text-center">BCI, Santander, Chile, Estado u otro banco</span>
        </button>
    </div>
);

export default memo(CuentasBancarias);
