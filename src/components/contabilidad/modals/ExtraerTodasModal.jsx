// EXTRAER DEL SII · TODAS LAS EMPRESAS · 23-12-2026
// La misma ventana de una empresa (SyncSIIModal): se eligen los meses y se
// aprieta «Extraer». Cambia lo que muestra después: cómo va cada empresa y, al
// final, cuáles no se pudieron y por qué.
import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Elegir, tramo, plural } from '@/components/contabilidad/modals/SyncSIIModal';
import { MESES_MAXIMO_TODAS, SITUACION_SII, enPalabras, minutosDelLote, yaExtraidaHoy } from '@/lib/panelContable';

const num = (n) => Number(n || 0).toLocaleString('es-CL');
const SECUNDARIO = 'h-11 shrink-0 rounded-lg border-[#e6dccb] bg-white px-5 text-sm text-slate-700';
const PRIMARIO = 'h-11 shrink-0 rounded-lg bg-emerald-600 px-6 text-sm font-medium text-white hover:bg-emerald-700';

const cuerpoDe = (desde, hasta) => ({ anioDesde: desde.slice(0, 4), mesDesde: desde.slice(5), anioHasta: hasta.slice(0, 4), mesHasta: hasta.slice(5) });

/** Qué empresas entran y cuánto va a demorar, dicho antes de empezar. */
const Alcance = ({ conClave, sinClave, hoy, saltar, setSaltar, aExtraer }) => (
  <div className="space-y-2 rounded-lg bg-slate-50 px-4 py-3 text-[13px] text-slate-600">
    <p>
      Se van a extraer <b className="font-medium text-slate-900">{plural(aExtraer, 'empresa', 'empresas')}</b>, 4 a la vez y cada una con su propia clave: compras, ventas y honorarios.
      {' '}Lo que ya estaba guardado no se repite.
    </p>
    {sinClave > 0 && (
      <p>{plural(sinClave, 'empresa no tiene', 'empresas no tienen')} la clave del SII. No se intentan: están en «Claves y problemas» para colocarla.</p>
    )}
    {hoy > 0 && (
      <label className="flex cursor-pointer items-center gap-2 text-slate-800">
        <input type="checkbox" checked={saltar} onChange={e => setSaltar(e.target.checked)} className="h-4 w-4 accent-emerald-600" />
        Saltar {hoy === 1 ? 'la que ya se extrajo' : `las ${hoy} que ya se extrajeron`} hoy con estos meses
      </label>
    )}
    {!conClave && <p className="text-red-600">Ninguna tiene la clave del SII guardada.</p>}
  </div>
);

const Avance = ({ lote, porcentaje, onDetener, onCerrar, esAdmin }) => {
  const enCurso = lote.filas.filter(f => f.etapa === 'extrayendo');
  return (
    <>
      <div>
        <div className="mb-2 flex items-baseline justify-between gap-4">
          <p className="text-[13px] text-slate-600" aria-live="polite">
            {num(lote.terminadas)} de {plural(lote.total, 'empresa', 'empresas')}
            {lote.conProblema > 0 && <span className="text-amber-700"> · {plural(lote.conProblema, 'con problema', 'con problemas')}</span>}
          </p>
          <p className="text-2xl font-semibold tabular-nums text-slate-900">{porcentaje}%</p>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={porcentaje} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-emerald-600 transition-all duration-700" style={{ width: `${porcentaje}%` }} />
        </div>
      </div>
      <ul className="divide-y divide-[#f5f0e8] rounded-lg border border-[#efe8dd]">
        {enCurso.map(f => (
          <li key={f.empresaId} className="flex items-center gap-3 px-3 py-2 text-[13px]">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-emerald-700" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-slate-900">{f.razonSocial}</span>
              <span className="block truncate text-xs text-slate-500">{f.detalle || 'Abriendo el SII…'}</span>
            </span>
            <span className="shrink-0 tabular-nums text-slate-500">{f.porcentaje || 0}%</span>
          </li>
        ))}
        {!enCurso.length && <li className="px-3 py-2 text-[13px] text-slate-500">{lote.detener ? 'Deteniendo…' : 'Preparando las siguientes…'}</li>}
      </ul>
      <p className="text-[13px] text-slate-500">
        {lote.detener ? 'Se detiene cuando terminen las que van. Lo que ya se leyó quedó guardado.'
          : 'Cada mes se guarda apenas se lee. Puedes cerrar esta ventana y seguir trabajando: al terminar te llega un aviso.'}
      </p>
      <div className="flex justify-end gap-2 pt-1">
        {esAdmin && <Button variant="outline" disabled={lote.detener} onClick={onDetener} className={SECUNDARIO}>{lote.detener ? 'Deteniendo…' : 'Detener'}</Button>}
        <Button onClick={onCerrar} className={PRIMARIO}>Cerrar y seguir trabajando</Button>
      </div>
    </>
  );
};

const Resultado = ({ lote, onReintentar, onVerProblemas, onCerrar }) => {
  const malas = lote.filas.filter(f => f.etapa === 'error');
  const reintentables = malas.filter(f => !['clave', 'sin_clave', 'datos'].includes(f.tipo));
  const pendientes = lote.filas.filter(f => ['omitida', 'en_cola', 'extrayendo'].includes(f.etapa));
  const bien = !malas.length && !pendientes.length;
  const Icono = bien ? CheckCircle2 : AlertTriangle;
  const nuevos = [[lote.compras, 'compra nueva', 'compras nuevas'], [lote.ventas, 'venta nueva', 'ventas nuevas'], [lote.honorarios, 'boleta de honorarios nueva', 'boletas de honorarios nuevas']]
    .filter(([n]) => n > 0).map(([n, a, b]) => plural(n, a, b));
  const otraVez = [...reintentables, ...pendientes].map(f => f.empresaId);
  return (
    <>
      <div className="flex gap-3">
        <Icono className={`mt-0.5 h-5 w-5 shrink-0 ${bien ? 'text-emerald-700' : 'text-amber-600'}`} />
        <div className="min-w-0 space-y-1 text-[13px] text-slate-600">
          <p className="text-base font-medium text-slate-900">{lote.cortada ? 'La extracción se cortó' : `${num(lote.listas)} de ${plural(lote.total, 'empresa lista', 'empresas listas')}`}</p>
          {lote.cortada && <p>El servidor se reinició. Lo que alcanzó a leer quedó guardado; puedes seguir con las que faltan.</p>}
          <p>{nuevos.length ? `Entraron ${nuevos.length > 1 ? `${nuevos.slice(0, -1).join(', ')} y ${nuevos[nuevos.length - 1]}` : nuevos[0]}.` : 'No había documentos nuevos.'}</p>
          {pendientes.length > 0 && !lote.cortada && <p>{plural(pendientes.length, 'empresa quedó', 'empresas quedaron')} sin extraer.</p>}
        </div>
      </div>
      {malas.length > 0 && (
        <ul className="max-h-[38dvh] divide-y divide-[#f5f0e8] overflow-y-auto rounded-lg border border-[#efe8dd] text-[13px]">
          {malas.map(f => (
            <li key={f.empresaId} className="px-3 py-2">
              <span className="flex items-baseline justify-between gap-3">
                <span className="truncate text-slate-900">{f.razonSocial}</span>
                <span className="shrink-0 text-xs text-amber-700">{SITUACION_SII[f.tipo]?.corto || 'No se pudo'}</span>
              </span>
              <span className="block text-xs text-slate-500">{f.motivo}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap justify-end gap-2 pt-1">
        {malas.length > 0 && <Button variant="outline" onClick={onVerProblemas} className={SECUNDARIO}>Ver claves y problemas</Button>}
        {otraVez.length > 0
          ? <Button onClick={() => onReintentar(otraVez)} className={PRIMARIO}>{otraVez.length === 1 ? 'Extraer la que falta' : `Extraer las ${num(otraVez.length)} que faltan`}</Button>
          : <Button onClick={onCerrar} className={PRIMARIO}>Listo</Button>}
      </div>
    </>
  );
};

/** `soloIds`: cuando se piden solo algunas (reintentar las que fallaron). */
const ExtraerTodasModal = ({ isOpen, onCerrar, extraccion, empresas = [], soloIds = null, esAdmin, onVerProblemas }) => {
  const { lote, activo, error, porcentaje, iniciar, detener, limpiar } = extraccion;
  const hoy = useMemo(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }, []);
  const [saltar, setSaltar] = useState(true);
  const cerrar = () => { onCerrar(); limpiar(); };

  const alcance = useMemo(() => (soloIds ? empresas.filter(e => soloIds.includes(e.empresaId)) : empresas), [empresas, soloIds]);
  const conClave = useMemo(() => alcance.filter(e => !['sin_clave', 'datos'].includes(e.situacion)), [alcance]);
  const planDe = (desde, hasta) => {
    const yaHoy = conClave.filter(e => yaExtraidaHoy(e, desde, hasta));
    const lista = saltar ? conClave.filter(e => !yaHoy.includes(e)) : conClave;
    return { yaHoy, lista };
  };
  const lanzar = (desde, hasta) => iniciar({ ...cuerpoDe(desde, hasta), empresaIds: planDe(desde, hasta).lista.map(e => e.empresaId) });

  return (
    <Dialog open={isOpen} onOpenChange={(abierto) => { if (!abierto) cerrar(); }}>
      <DialogContent className="border-[#efe8dd] bg-white p-6 text-slate-700 shadow-2xl focus:outline-none focus-visible:outline-none focus-visible:ring-0 sm:max-w-[560px]">
        <div className="min-w-0 space-y-5">
          <div className="pr-8">
            <DialogTitle className="text-xl font-semibold tracking-tight text-slate-900">{activo ? 'Extrayendo del SII' : 'Extraer del SII'}</DialogTitle>
            <DialogDescription className="mt-1 text-[13px] text-slate-500">
              {soloIds ? plural(alcance.length, 'empresa elegida', 'empresas elegidas') : 'Todas las empresas'}{lote ? ` · ${tramo(lote.desde, lote.hasta)}` : ' · compras, ventas y honorarios'}
            </DialogDescription>
          </div>
          {activo ? <Avance lote={lote} porcentaje={porcentaje} onDetener={detener} onCerrar={onCerrar} esAdmin={esAdmin} />
            : lote ? <Resultado lote={lote} onCerrar={cerrar}
              onReintentar={(ids) => iniciar({ ...cuerpoDe(lote.desde, lote.hasta), empresaIds: ids })}
              onVerProblemas={() => { cerrar(); onVerProblemas?.(); }} />
              : (
                <Elegir hoy={hoy} maximo={MESES_MAXIMO_TODAS} onIniciar={lanzar}
                  puede={(d, h) => planDe(d, h).lista.length > 0}
                  demora={(d, h, meses) => `Demora cerca de ${enPalabras(minutosDelLote(planDe(d, h).lista.length, meses))}.`}>
                  {(d, h) => {
                    const { yaHoy, lista } = planDe(d, h);
                    return <Alcance conClave={conClave.length} sinClave={alcance.length - conClave.length} hoy={yaHoy.length} saltar={saltar} setSaltar={setSaltar} aExtraer={lista.length} />;
                  }}
                </Elegir>
              )}
          {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-800">{error}</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default ExtraerTodasModal;
