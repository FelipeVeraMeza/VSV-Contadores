// EXTRAER DEL SII · TODAS LAS EMPRESAS · 23-12-2026
// La misma ventana de una empresa (SyncSIIModal): se eligen los meses y se
// aprieta «Extraer». Cambia lo que muestra después: cómo va cada empresa y, al
// final, cuáles no se pudieron y por qué. La clave se coloca en la misma fila de
// la que falló, también mientras corren las demás (24-12-2026).
import React, { useMemo, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Elegir, tramo, plural } from '@/components/contabilidad/modals/SyncSIIModal';
import CampoClaveSii from '@/components/contabilidad/CampoClaveSii';
import { MESES_MAXIMO_TODAS, SITUACION_SII, enPalabras, entraAlLote, minutosDelLote, yaExtraidaReciente } from '@/lib/panelContable';

const num = (n) => Number(n || 0).toLocaleString('es-CL');
const SECUNDARIO = 'h-11 shrink-0 rounded-lg border-[#e6dccb] bg-white px-5 text-sm text-slate-700';
const PRIMARIO = 'h-11 shrink-0 rounded-lg bg-emerald-600 px-6 text-sm font-medium text-white hover:bg-emerald-700';

const cuerpoDe = (desde, hasta) => ({ anioDesde: desde.slice(0, 4), mesDesde: desde.slice(5), anioHasta: hasta.slice(0, 4), mesHasta: hasta.slice(5) });

/** Qué empresas entran y cuánto va a demorar, dicho antes de empezar. */
const Alcance = ({ cuentas, hoy, saltar, setSaltar, aExtraer, onVerProblemas }) => (
  <div className="space-y-2 rounded-lg bg-slate-50 px-4 py-3 text-[13px] text-slate-600">
    <p>
      Se van a extraer <b className="font-medium text-slate-900">{plural(aExtraer, 'empresa', 'empresas')}</b>, 4 a la vez y cada una con su propia clave: compras, ventas y honorarios.
      {' '}Lo que ya estaba guardado no se repite.
    </p>
    {(cuentas.sinClave > 0 || cuentas.rechazada > 0 || cuentas.sinRut > 0) && (
      <p>
        No entran {[
          cuentas.sinClave > 0 && `${num(cuentas.sinClave)} sin la clave del SII`,
          cuentas.rechazada > 0 && `${num(cuentas.rechazada)} con la clave rechazada`,
          cuentas.sinRut > 0 && `${num(cuentas.sinRut)} sin RUT`,
        ].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' y $1')}.
        {cuentas.rechazada > 0 && ' Una clave rechazada no se prueba de nuevo: con varios intentos el SII bloquea la cuenta.'}
        {' '}<button type="button" onClick={onVerProblemas} className="text-emerald-700 hover:text-emerald-900">Colocar las claves</button>
      </p>
    )}
    {cuentas.propia > 0 && <p>Nuestra empresa tampoco entra: su información ya está en Octopus.</p>}
    {hoy > 0 && (
      <label className="flex cursor-pointer items-center gap-2 text-slate-800">
        <input type="checkbox" checked={saltar} onChange={e => setSaltar(e.target.checked)} className="h-4 w-4 accent-emerald-600" />
        Saltar {hoy === 1 ? 'la que ya se extrajo' : `las ${hoy} que ya se extrajeron`} con estos meses en las últimas 24 horas
      </label>
    )}
    {!cuentas.entran && <p className="text-red-600">Ninguna se puede extraer todavía.</p>}
  </div>
);

// ── Las que no se pudieron, con la clave en la misma fila ──────────────────
const Fila = ({ f, sid, esAdmin, guardada, onGuardada, textoGuardada }) => {
  const [abierto, setAbierto] = useState(false);
  const porClave = ['clave', 'sin_clave'].includes(f.tipo);
  const puede = esAdmin && !guardada && f.tipo !== 'datos';
  return (
    <li className="px-3 py-2">
      <span className="flex items-baseline justify-between gap-3">
        <span className="truncate text-slate-900" title={f.razonSocial}>{f.razonSocial}</span>
        <span className={`shrink-0 text-xs ${guardada ? 'text-emerald-700' : 'text-amber-700'}`}>{guardada ? 'Clave guardada' : SITUACION_SII[f.tipo]?.corto || 'No se pudo'}</span>
      </span>
      {guardada ? <span className="flex items-center gap-1 text-xs text-slate-500"><Check className="h-3 w-3 text-emerald-700" /> {textoGuardada}</span>
        : <span className="block text-xs text-slate-500">{f.motivo}</span>}
      {puede && (porClave || abierto
        ? <CampoClaveSii sid={sid} empresaId={f.empresaId} etiqueta={`Clave del SII de ${f.razonSocial}`} autoFocus={abierto && !porClave} className="mt-1.5"
          placeholder={f.tipo === 'clave' ? 'Clave nueva del SII' : 'Clave del SII'} onGuardada={(saltar) => { onGuardada(f); saltar(); }} />
        : <button type="button" onClick={() => setAbierto(true)} className="text-xs text-emerald-700 hover:text-emerald-900">Cambiar la clave</button>)}
    </li>
  );
};

const Fallas = ({ filas, className = '', ...resto }) => (
  <ul data-claves className={`divide-y divide-[#f5f0e8] overflow-y-auto rounded-lg border border-[#efe8dd] text-[13px] ${className}`}>
    {filas.map(f => <Fila key={f.empresaId} f={f} {...resto} guardada={resto.guardadas.has(f.empresaId)} />)}
  </ul>
);

const Avance = ({ lote, porcentaje, onDetener, onCerrar, esAdmin, sid, guardadas, onGuardada }) => {
  const malas = lote.filas.filter(f => f.etapa === 'error');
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
      {malas.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer text-[13px] text-slate-700">{plural(malas.length, 'no se pudo', 'no se pudieron')}{esAdmin && !lote.detener ? '. Coloca la clave y vuelven a la cola' : ''}</summary>
          <Fallas filas={malas} className="mt-2 max-h-[26dvh]" sid={sid} esAdmin={esAdmin} guardadas={guardadas} onGuardada={onGuardada} textoGuardada="Se prueba en la próxima extracción." />
        </details>
      )}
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

const Resultado = ({ lote, onReintentar, onVerProblemas, onCerrar, sid, esAdmin, guardadas, onGuardada }) => {
  const malas = lote.filas.filter(f => f.etapa === 'error');
  const reintentables = malas.filter(f => guardadas.has(f.empresaId) || !['clave', 'sin_clave', 'datos'].includes(f.tipo));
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
        <Fallas filas={malas} className="max-h-[38dvh]" sid={sid} esAdmin={esAdmin} guardadas={guardadas} onGuardada={onGuardada} textoGuardada="Entra en el próximo intento, con los mismos meses." />
      )}
      <div className="flex flex-wrap justify-end gap-2 pt-1">
        {otraVez.length > 0 && <Button variant="outline" onClick={onCerrar} className={SECUNDARIO}>Cerrar</Button>}
        {malas.length > 0 && !otraVez.length && <Button variant="outline" onClick={onVerProblemas} className={SECUNDARIO}>Ver claves y problemas</Button>}
        {otraVez.length > 0
          ? <Button onClick={() => onReintentar(otraVez)} className={PRIMARIO}>{otraVez.length === 1 ? 'Extraer la que falta' : `Extraer las ${num(otraVez.length)} que faltan`}</Button>
          : <Button onClick={onCerrar} className={PRIMARIO}>Listo</Button>}
      </div>
    </>
  );
};

/** `soloIds`: cuando se piden solo algunas. `inicial`: los meses puestos (retomar una que se cortó). */
const ExtraerTodasModal = ({ isOpen, onCerrar, extraccion, empresas = [], soloIds = null, inicial = null, sid, esAdmin, onVerProblemas, onClaveGuardada }) => {
  const { lote, activo, error, porcentaje, iniciar, detener, agregar, limpiar } = extraccion;
  const [guardadas, setGuardadas] = useState(() => new Set()); // con clave recién puesta, todavía sin probar
  const hoy = useMemo(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }, []);
  const [saltar, setSaltar] = useState(true);
  const cerrar = () => { onCerrar(); limpiar(); };

  const alcance = useMemo(() => (soloIds ? empresas.filter(e => soloIds.includes(e.empresaId)) : empresas), [empresas, soloIds]);
  const conClave = useMemo(() => alcance.filter(entraAlLote), [alcance]);
  const cuentas = useMemo(() => {
    const n = (s) => alcance.filter(e => e.situacion === s).length;
    return { entran: conClave.length, sinClave: n('sin_clave'), rechazada: n('clave'), sinRut: n('datos'), propia: n('propia') };
  }, [alcance, conClave]);
  // Con el lote corriendo, la empresa vuelve a su cola; si ya terminó, espera el próximo intento.
  const claveGuardada = async (f) => {
    const enCola = activo && await agregar(f.empresaId);
    if (!enCola) setGuardadas(g => new Set(g).add(f.empresaId));
    onClaveGuardada?.(f, enCola);
  };
  const verProblemas = () => { cerrar(); onVerProblemas?.(); };
  const clavesDeAqui = { sid, guardadas, onGuardada: claveGuardada };
  const planDe = (desde, hasta) => {
    const yaHoy = conClave.filter(e => yaExtraidaReciente(e, desde, hasta));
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
          {activo ? <Avance lote={lote} porcentaje={porcentaje} onDetener={detener} onCerrar={onCerrar} esAdmin={esAdmin} {...clavesDeAqui} />
            : lote ? <Resultado lote={lote} onCerrar={cerrar} esAdmin={esAdmin} {...clavesDeAqui}
              onReintentar={(ids) => { setGuardadas(new Set()); iniciar({ ...cuerpoDe(lote.desde, lote.hasta), empresaIds: ids }); }}
              onVerProblemas={verProblemas} />
              : (
                <Elegir hoy={hoy} maximo={MESES_MAXIMO_TODAS} onIniciar={lanzar} inicial={inicial}
                  puede={(d, h) => planDe(d, h).lista.length > 0}
                  demora={(d, h, meses) => `Demora cerca de ${enPalabras(minutosDelLote(planDe(d, h).lista.length, meses))}.`}>
                  {(d, h) => {
                    const { yaHoy, lista } = planDe(d, h);
                    return <Alcance cuentas={cuentas} hoy={yaHoy.length} saltar={saltar} setSaltar={setSaltar} aExtraer={lista.length} onVerProblemas={verProblemas} />;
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
