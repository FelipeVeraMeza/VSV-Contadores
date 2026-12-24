import React, { useMemo, useState } from 'react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { AlertTriangle, ArrowRight, Check, CheckCircle2, Eye, EyeOff, Loader2 } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { tipoFallaExtraccion } from '@/lib/declaraciones';
import { guardarClaveSiiApi, leerOFallar } from '@/services/declaracionesService';

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const indice = (periodo) => { const [a, m] = periodo.split('-').map(Number); return a * 12 + m - 1; };
const periodo = (i) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
const num = (n) => Number(n || 0).toLocaleString('es-CL');
const nombre = (p, conAnio = true) => `${MESES[Number(p.slice(5, 7)) - 1].toLowerCase()}${conAnio ? ` ${p.slice(0, 4)}` : ''}`;
export const tramo = (desde, hasta) => (desde === hasta ? nombre(desde)
  : `${nombre(desde, desde.slice(0, 4) !== hasta.slice(0, 4))} a ${nombre(hasta)}`);
export const plural = (n, uno, varios) => `${num(n)} ${n === 1 ? uno : varios}`;

const Mes = ({ etiqueta, valor, onChange, hoy }) => {
  const anios = Array.from({ length: 4 }, (_, i) => Number(hoy.slice(0, 4)) - i);
  const [a, m] = valor.split('-');
  const clase = 'h-10 rounded-lg border border-[#e6dccb] bg-white px-2.5 text-sm text-slate-900 focus:outline-none focus:border-emerald-600';
  return (
    <fieldset className="min-w-0 flex-1">
      <legend className="mb-1.5 text-[13px] text-slate-500">{etiqueta}</legend>
      <div className="flex gap-1.5">
        <select aria-label={`Mes ${etiqueta.toLowerCase()}`} value={m} onChange={e => onChange(`${a}-${e.target.value}`)} className={`${clase} min-w-0 flex-1`}>
          {MESES.map((t, i) => <option key={t} value={String(i + 1).padStart(2, '0')}>{t}</option>)}
        </select>
        <select aria-label={`Año ${etiqueta.toLowerCase()}`} value={a} onChange={e => onChange(`${e.target.value}-${m}`)} className={clase}>
          {anios.map(x => <option key={x} value={x}>{x}</option>)}
        </select>
      </div>
    </fieldset>
  );
};

/** Los meses pedidos, uno por casilla: guardado, leyendo o en espera. */
const Calendario = ({ desde, hasta, meses, leyendo, terminado }) => {
  const hechos = new Map(meses.map(m => [m.periodo, m]));
  const lista = Array.from({ length: indice(hasta) - indice(desde) + 1 }, (_, i) => periodo(indice(desde) + i));
  const variosAnios = desde.slice(0, 4) !== hasta.slice(0, 4);
  return (
    <ul className="grid max-h-[45dvh] grid-cols-2 gap-1.5 overflow-y-auto sm:grid-cols-4">
      {lista.map(p => {
        const m = hechos.get(p);
        const activo = !m && p === leyendo;
        const docs = m ? m.compras + m.ventas + m.omitidos + m.resumenes : 0;
        return (
          <li key={p} className={`rounded-lg px-3 py-2 ${m ? 'bg-emerald-50' : activo ? 'bg-white ring-2 ring-inset ring-emerald-600' : 'bg-slate-50'}`}>
            <span className={`flex items-center justify-between text-[13px] ${m || activo ? 'font-medium text-slate-900' : 'text-slate-400'}`}>
              {MESES[Number(p.slice(5, 7)) - 1].slice(0, variosAnios ? 3 : 10)}{variosAnios && ` ${p.slice(2, 4)}`}
              {m && <Check className="h-3.5 w-3.5 text-emerald-700" aria-label="Guardado" />}
              {activo && <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-700" aria-label="Leyendo" />}
            </span>
            <span className="block text-xs tabular-nums text-slate-500">
              {m ? (docs ? plural(docs, 'documento', 'documentos') : 'Sin movimiento') : activo ? 'Leyendo' : terminado ? 'Falta' : 'En espera'}
            </span>
          </li>
        );
      })}
    </ul>
  );
};

// Los meses que se van a extraer. Lo usan esta ventana (una empresa) y la de
// todas las empresas (ExtraerTodasModal), que agrega cuáles entran y un tope menor.
export const Elegir = ({ onIniciar, hoy, maximo = 36, puede = () => true, children = null,
  demora = (_d, _h, meses) => `Demora cerca de ${plural(meses, 'minuto', 'minutos')}.` }) => {
  const [desde, setDesde] = useState(hoy);
  const [hasta, setHasta] = useState(hoy);
  const anterior = periodo(indice(hoy) - 1);
  const atajos = [
    ['Este mes', hoy, hoy], ['Mes pasado', anterior, anterior],
    [`Todo ${hoy.slice(0, 4)}`, `${hoy.slice(0, 4)}-01`, hoy],
  ];
  const total = indice(hasta) - indice(desde) + 1;
  const problema = total < 1 ? 'El mes «Hasta» debe ser igual o posterior al mes «Desde».'
    : total > maximo ? `El máximo es de ${maximo} meses por vez.`
      : indice(hasta) > indice(hoy) ? 'Ese período todavía no empieza.' : null;

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {atajos.map(([t, d, h]) => {
          const puesto = d === desde && h === hasta;
          return (
            <button key={t} type="button" aria-pressed={puesto} onClick={() => { setDesde(d); setHasta(h); }}
              className={`h-9 rounded-full px-4 text-[13px] transition-colors ${puesto ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>
              {t}
            </button>
          );
        })}
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <Mes etiqueta="Desde" valor={desde} onChange={setDesde} hoy={hoy} />
        <ArrowRight className="mb-3 hidden h-4 w-4 shrink-0 text-slate-400 sm:block" />
        <Mes etiqueta="Hasta" valor={hasta} onChange={setHasta} hoy={hoy} />
      </div>
      {!problema && children?.(desde, hasta)}
      <div className="flex items-center justify-between gap-4 pt-1">
        <p className={`text-[13px] ${problema ? 'text-red-600' : 'text-slate-500'}`}>
          {problema || `${plural(total, 'mes', 'meses')}. ${demora(desde, hasta, total)}`}
        </p>
        <Button disabled={Boolean(problema) || !puede(desde, hasta)} onClick={() => onIniciar(desde, hasta)}
          className="h-11 shrink-0 rounded-lg bg-emerald-600 px-6 text-sm font-medium text-white hover:bg-emerald-700">
          Extraer
        </Button>
      </div>
    </>
  );
};

const Avance = ({ avance, onCerrar }) => {
  const pct = Math.max(0, Math.min(100, avance?.porcentaje || 0));
  const leyendo = avance?.etapa === 'periodo' ? `${avance.anio}-${String(avance.mes).padStart(2, '0')}` : null;
  return (
    <>
      <div>
        <div className="mb-2 flex items-baseline justify-between gap-4">
          <p className="text-[13px] text-slate-600" aria-live="polite">{avance?.detalle || 'Abriendo el SII…'}</p>
          <p className="text-2xl font-semibold tabular-nums text-slate-900">{pct}%</p>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-emerald-600 transition-all duration-700" style={{ width: `${pct}%` }} />
        </div>
      </div>
      {avance?.desde && <Calendario desde={avance.desde} hasta={avance.hasta} meses={avance.meses || []} leyendo={leyendo} />}
      <div className="flex items-center justify-between gap-4 pt-1">
        <p className="text-[13px] text-slate-500">Cada mes se guarda apenas se lee. Puedes cerrar esta ventana y seguir trabajando.</p>
        <Button variant="outline" onClick={onCerrar} className="h-11 shrink-0 rounded-lg border-[#e6dccb] bg-white px-5 text-sm text-slate-700">Cerrar</Button>
      </div>
    </>
  );
};

// CLAVE RECHAZADA (14-12-2026): «si la clave es errónea, una alerta que diga
// que no es correcta y que se cambie». Se cambia aquí mismo y queda en la ficha
// del CRM («Clave SII · Empresa»), que es con la que entra el robot.
const ClaveNueva = ({ falla, sid, empresaId, esAdmin, alGuardar }) => {
  const [clave, setClave] = useState('');
  const [ver, setVer] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const mala = falla === 'clave';
  const guardar = async () => {
    if (!clave.trim() || guardando) return;
    setGuardando(true);
    try {
      await leerOFallar(guardarClaveSiiApi(sid, empresaId, { clave, origen: 'contabilidad' }));
      toast({ title: 'Clave guardada', description: 'Quedó en la ficha del cliente como «Clave SII · Empresa».' });
      alGuardar();
    } catch (e) {
      toast({ variant: 'destructive', title: 'No se guardó la clave', description: e.message });
    } finally { setGuardando(false); }
  };
  return (
    <div role="alert" className="space-y-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3">
      <p className="text-[13px] font-medium text-red-800">
        {mala ? 'La clave del SII de la empresa no es correcta. Hay que cambiarla.' : 'La empresa no tiene su clave del SII guardada.'}
      </p>
      {esAdmin ? (
        <div className="flex gap-2">
          <div className="relative flex-1">
            <input type={ver ? 'text' : 'password'} value={clave} autoFocus autoComplete="new-password" maxLength={100}
              aria-label="Clave SII de la empresa" placeholder={mala ? 'Clave SII · Empresa nueva' : 'Clave SII · Empresa'}
              onChange={e => setClave(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') guardar(); }}
              className="h-10 w-full rounded-lg border border-[#e6dccb] bg-white px-3 pr-9 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none" />
            <button type="button" tabIndex={-1} onClick={() => setVer(v => !v)} aria-label={ver ? 'Ocultar clave' : 'Ver clave'}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700">
              {ver ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
          <Button onClick={guardar} disabled={!clave.trim() || guardando}
            className="h-10 shrink-0 rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white hover:bg-emerald-700">
            {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Guardar y extraer de nuevo'}
          </Button>
        </div>
      ) : (
        <p className="text-[13px] text-red-800">Pídele a un administrador que la cambie en la ficha del cliente.</p>
      )}
      <p className="text-xs text-slate-500">Se entra al SII con el RUT de la empresa y esta clave. Reemplaza la de la ficha del cliente en el CRM.</p>
    </div>
  );
};

const Resultado = ({ r, onIniciar, onOtro, onCerrar, sid, empresaId, esAdmin }) => {
  const meses = r.meses || [];
  const nuevos = [
    r.compras ? plural(r.compras, 'compra nueva', 'compras nuevas') : null,
    r.ventas ? plural(r.ventas, 'venta nueva', 'ventas nuevas') : null,
    // Boletas de honorarios recibidas (14-12-2026): las lee el mismo botón.
    r.honorarios?.nuevas ? plural(r.honorarios.nuevas, 'boleta de honorarios nueva', 'boletas de honorarios nuevas') : null,
  ].filter(Boolean);
  const listaNuevos = nuevos.length > 1 ? `${nuevos.slice(0, -1).join(', ')} y ${nuevos[nuevos.length - 1]}` : nuevos[0];
  const avisos = [...(r.avisos || []), ...(r.errores ? [`${plural(r.errores, 'documento no se pudo', 'documentos no se pudieron')} guardar.`] : [])];
  // El robot va del mes más nuevo al más antiguo: lo que falta es lo de más atrás.
  const faltaHasta = !r.ok && r.desde ? periodo(indice(r.hasta) - meses.length) : null;
  // Si falla al empezar (sin clave guardada) el servidor no manda `falla`.
  const falla = r.ok ? null : (r.falla || tipoFallaExtraccion(r.error));
  const titulo = r.ok ? (avisos.length ? 'Terminó, con algo que revisar' : 'Todo quedó guardado')
    : meses.length ? `Se guardaron ${meses.length} de ${r.pedidos} meses` : 'No se pudo extraer';
  const Icono = r.ok && !avisos.length ? CheckCircle2 : AlertTriangle;
  return (
    <>
      <div className="flex gap-3">
        <Icono className={`mt-0.5 h-5 w-5 shrink-0 ${r.ok && !avisos.length ? 'text-emerald-700' : 'text-amber-600'}`} />
        <div className="min-w-0 space-y-1 text-[13px] text-slate-600">
          <p className="text-base font-medium text-slate-900">{titulo}</p>
          {meses.length > 0 && (
            <p>{nuevos.length ? `${listaNuevos}.` : 'No había documentos nuevos.'}{r.omitidos ? ` Otros ${num(r.omitidos)} ya estaban.` : ''}</p>
          )}
          {r.error && <p>{r.error}</p>}
        </div>
      </div>
      {['clave', 'sin_clave'].includes(falla) && (
        <ClaveNueva falla={falla} sid={sid} empresaId={empresaId} esAdmin={esAdmin}
          alGuardar={() => (r.desde ? onIniciar(r.desde, r.hasta) : onOtro())} />
      )}
      {meses.length > 0 && r.desde && <Calendario desde={r.desde} hasta={r.hasta} meses={meses} terminado />}
      {avisos.length > 0 && (
        <ul className="max-h-32 list-disc space-y-1 overflow-y-auto rounded-lg bg-amber-50 py-3 pl-8 pr-4 text-[13px] text-amber-900">
          {avisos.map(a => <li key={a}>{a}</li>)}
        </ul>
      )}
      <div className="flex justify-end gap-2 pt-1">
        <Button variant="outline" onClick={onOtro} className="h-11 rounded-lg border-[#e6dccb] bg-white px-5 text-sm text-slate-700">Elegir otros meses</Button>
        <Button onClick={faltaHasta && falla !== 'clave' ? () => onIniciar(r.desde, faltaHasta) : onCerrar}
          className="h-11 rounded-lg bg-emerald-600 px-6 text-sm font-medium text-white hover:bg-emerald-700">
          {faltaHasta && falla !== 'clave' ? 'Seguir con lo que falta' : 'Listo'}
        </Button>
      </div>
    </>
  );
};

const SyncSIIModal = ({ isOpen, setIsOpen, extraccion, empresaNombre, empresaId, sid, esAdmin }) => {
  const { enCurso, avance, resultado, iniciar, limpiar } = extraccion;
  const hoy = useMemo(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }, []);
  const cerrar = () => { setIsOpen(false); limpiar(); };
  const alIniciar = (desde, hasta) => iniciar({
    anioDesde: desde.slice(0, 4), mesDesde: desde.slice(5), anioHasta: hasta.slice(0, 4), mesHasta: hasta.slice(5),
  });
  const rango = enCurso ? avance : resultado;
  return (
    <Dialog open={isOpen} onOpenChange={(abierto) => { if (!abierto) cerrar(); }}>
      <DialogContent className="border-[#efe8dd] bg-white p-6 text-slate-700 shadow-2xl focus:outline-none focus-visible:outline-none focus-visible:ring-0 sm:max-w-[560px]">
        <div className="space-y-5">
          <div className="pr-8">
            <DialogTitle className="text-xl font-semibold tracking-tight text-slate-900">
              {enCurso ? 'Extrayendo del SII' : 'Extraer del SII'}
            </DialogTitle>
            <DialogDescription className="mt-1 text-[13px] text-slate-500">
              {empresaNombre}{rango?.desde ? ` · ${tramo(rango.desde, rango.hasta)}` : ' · compras, ventas y honorarios'}
            </DialogDescription>
          </div>
          {enCurso ? <Avance avance={avance} onCerrar={cerrar} />
            : resultado ? <Resultado r={resultado} onIniciar={alIniciar} onOtro={limpiar} onCerrar={cerrar} sid={sid} empresaId={empresaId} esAdmin={esAdmin} />
              : <Elegir onIniciar={alIniciar} hoy={hoy} />}
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default SyncSIIModal;
