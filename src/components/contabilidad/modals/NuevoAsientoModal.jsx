import React, { useState, useMemo, useEffect } from 'react';
import { Plus, Trash2, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/use-toast';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { useAuth } from '@/hooks/useAuth';
import { useQuery } from '@tanstack/react-query';
import { fetchWithAuth } from '@/services/apiClient';
import { getChartOfAccountsApi } from '@/services/accountingService';
import { soloImputables } from '@/lib/documento';
import { BuscadorCuenta } from '@/components/ui/BuscadorCuenta';
import { hoyChile } from '@/lib/hoyChile';

// COMPROBANTE MANUAL: ingreso, egreso o traspaso · rehecho el 10-12-2026.
//
// Este modal existía pero no lo abría ninguna pantalla. Además pedía el plan de
// cuentas sin empresa (salían las cuentas de cualquiera) y el servidor rechaza
// cuentas que no son del plan de la empresa del asiento. Ahora el plan es el de
// la empresa elegida arriba, con la misma clave de caché que Compras/Ventas.
//
// El tipo viaja en minúscula a propósito: el servidor lo pasa a INGRESO /
// EGRESO / TRASPASO (ver tipoLibro en utils/comprobantes.js), y `clase:
// 'manual'` lo marca como hecho a mano —sin folio, nunca se deduplica—.

export const TIPOS_COMPROBANTE = [
  { value: 'ingreso',  label: 'Ingreso',  activo: 'bg-emerald-50 text-emerald-700 border-emerald-300',
    ayuda: 'Entra dinero: cobros, aportes, préstamos recibidos.' },
  { value: 'egreso',   label: 'Egreso',   activo: 'bg-red-50 text-red-700 border-red-300',
    ayuda: 'Sale dinero: pagos, retiros, gastos pagados.' },
  { value: 'traspaso', label: 'Traspaso', activo: 'bg-blue-50 text-blue-700 border-blue-300',
    ayuda: 'Sin movimiento de caja: ajustes, provisiones, reclasificaciones, depreciación.' },
];

const lineaVacia = (id) => ({ id, cuenta: '', debe: '', haber: '' });
const lineasIniciales = () => [lineaVacia(1), lineaVacia(2)];
const clp = (n) => `$${Math.round(n || 0).toLocaleString('es-CL')}`;
const num = (v) => (v === '' || v == null ? 0 : Number(v));

/**
 * @param base  comprobante a copiar (Duplicar): se toman tipo, glosa y líneas;
 *              la fecha queda en hoy, porque duplicar es para el mes siguiente.
 */
const NuevoAsientoModal = ({ isOpen, setIsOpen, empresaId, empresaNombre, tipoInicial = 'ingreso', base = null, onGuardadoExitoso }) => {
  const { user } = useAuth();
  const [tipo, setTipo]   = useState(tipoInicial);
  const [fecha, setFecha] = useState(hoyChile());
  const [glosa, setGlosa] = useState('');
  const [lineas, setLineas] = useState(lineasIniciales);
  const [isSaving, setIsSaving] = useState(false);

  // Cada vez que se abre parte limpio (o con la copia), no con lo que quedó de
  // la vez anterior.
  useEffect(() => {
    if (!isOpen) return;
    setFecha(hoyChile());
    if (base) {
      setTipo(String(base.tipo || 'traspaso').toLowerCase());
      setGlosa(base.glosa || '');
      const ls = (base.lineas || []).map((l, i) => ({
        id: i + 1,
        cuenta: l.cuenta_codigo || l.cuentaCodigo || '',
        debe: Number(l.debe) > 0 ? String(Math.round(Number(l.debe))) : '',
        haber: Number(l.haber) > 0 ? String(Math.round(Number(l.haber))) : '',
      }));
      setLineas(ls.length >= 2 ? ls : [...ls, ...lineasIniciales()].slice(0, 2));
    } else {
      setTipo(tipoInicial);
      setGlosa('');
      setLineas(lineasIniciales());
    }
  }, [isOpen, base, tipoInicial]);

  /* ── plan de cuentas DE ESTA EMPRESA ── */
  const { data: planData } = useQuery({
    queryKey: ['chart-of-accounts', empresaId],
    queryFn: async () => {
      const res = await getChartOfAccountsApi(user.sessionId, empresaId);
      if (!res.ok) return [];
      return (await res.json()).plan || [];
    },
    enabled: isOpen && !!user?.sessionId && !!empresaId,
  });
  const imputables = useMemo(() => soloImputables(planData || []), [planData]);
  const nombreDe = (codigo) => imputables.find(c => c.codigo === codigo)?.descripcion || '';

  /* ── totales y validación ── */
  const usadas = lineas.filter(l => l.cuenta || num(l.debe) > 0 || num(l.haber) > 0);
  const totales = useMemo(() => {
    const debe  = lineas.reduce((s, l) => s + num(l.debe), 0);
    const haber = lineas.reduce((s, l) => s + num(l.haber), 0);
    return { debe, haber, diff: debe - haber };
  }, [lineas]);

  // El primer problema que impide guardar, dicho en palabras. Si es null, se puede.
  const problema = (() => {
    if (!glosa.trim()) return 'Falta la glosa.';
    if (usadas.length < 2) return 'Un asiento necesita al menos dos líneas.';
    for (const [i, l] of usadas.entries()) {
      if (!l.cuenta) return `La línea ${i + 1} no tiene cuenta.`;
      if (num(l.debe) < 0 || num(l.haber) < 0) return `La línea ${i + 1} tiene un monto negativo.`;
      if (num(l.debe) > 0 && num(l.haber) > 0) return `La línea ${i + 1} tiene debe y haber a la vez.`;
      if (num(l.debe) === 0 && num(l.haber) === 0) return `La línea ${i + 1} no tiene monto.`;
    }
    if (totales.debe <= 0) return 'El asiento no tiene montos.';
    if (Math.abs(totales.diff) >= 1) return `Descuadrado por ${clp(Math.abs(totales.diff))}.`;
    return null;
  })();

  /* ── handlers ── */
  const agregarLinea  = () => setLineas(p => [...p, lineaVacia(Date.now())]);
  const eliminarLinea = (id) => setLineas(p => (p.length > 2 ? p.filter(l => l.id !== id) : p));
  const setCampo = (id, campo, val) => setLineas(p => p.map(l => {
    if (l.id !== id) return l;
    const n = { ...l, [campo]: val };
    // Escribir en el debe limpia el haber de esa línea, y al revés: una línea
    // lleva uno de los dos, nunca ambos.
    if (campo === 'debe' && num(val) > 0) n.haber = '';
    if (campo === 'haber' && num(val) > 0) n.debe = '';
    return n;
  }));

  // Pone la diferencia en la línea indicada, del lado que falta.
  const cuadrarCon = (id) => setLineas(p => p.map(l => {
    if (l.id !== id) return l;
    const sinEsta = p.filter(x => x.id !== id);
    const d = sinEsta.reduce((s, x) => s + num(x.debe), 0) - sinEsta.reduce((s, x) => s + num(x.haber), 0);
    if (d === 0) return l;
    return d > 0 ? { ...l, debe: '', haber: String(d) } : { ...l, debe: String(-d), haber: '' };
  }));

  const guardar = async () => {
    if (problema || isSaving) return;
    setIsSaving(true);
    try {
      const res = await fetchWithAuth('/accounting/comprobantes', user.sessionId, {
        method: 'POST',
        body: {
          empresaId,
          tipo,
          clase: 'manual',
          fecha,
          glosa: glosa.trim(),
          lineas: usadas.map(l => ({ cuenta: l.cuenta, debe: num(l.debe), haber: num(l.haber) })),
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || 'No se pudo guardar el comprobante.');
      const etiqueta = TIPOS_COMPROBANTE.find(t => t.value === tipo)?.label || 'Comprobante';
      toast({ title: `${etiqueta} N° ${data.numero} guardado`, description: 'Ya está en el Libro Diario.' });
      setIsOpen(false);
      onGuardadoExitoso?.(data);
    } catch (err) {
      toast({ variant: 'destructive', title: 'No se guardó', description: err.message });
    } finally {
      setIsSaving(false);
    }
  };

  const tipoActivo = TIPOS_COMPROBANTE.find(t => t.value === tipo);
  const etiquetaCampo = 'block text-xs text-slate-500 mb-1';
  const input = 'w-full h-9 bg-white border border-slate-200 rounded-md px-2.5 text-sm text-slate-900 focus:outline-none focus:border-slate-400';

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogContent className="sm:max-w-[760px] bg-white border-slate-200 text-slate-700">
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold text-slate-900">
            {base ? 'Duplicar comprobante' : 'Nuevo comprobante'}
          </DialogTitle>
          <DialogDescription className="text-slate-500 text-sm">
            {empresaNombre ? <>Para <span className="text-slate-800 font-medium">{empresaNombre}</span>. </> : null}
            Se guarda en el Libro Diario con el siguiente número correlativo.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 mt-1">
          {/* Tipo */}
          <div>
            <span className={etiquetaCampo}>Tipo</span>
            <div className="flex items-center gap-1.5">
              {TIPOS_COMPROBANTE.map(t => (
                <button key={t.value} type="button" onClick={() => setTipo(t.value)}
                  className={`h-8 px-3 rounded-md text-sm border transition-colors ${
                    tipo === t.value ? t.activo : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}>
                  {t.label}
                </button>
              ))}
              <span className="text-xs text-slate-400 ml-2 truncate">{tipoActivo?.ayuda}</span>
            </div>
          </div>

          {/* Fecha + glosa */}
          <div className="grid grid-cols-1 sm:grid-cols-[160px_1fr] gap-3">
            <label>
              <span className={etiquetaCampo}>Fecha</span>
              <input type="date" value={fecha} onChange={e => setFecha(e.target.value)} className={input} />
            </label>
            <label>
              <span className={etiquetaCampo}>Glosa</span>
              <input type="text" value={glosa} onChange={e => setGlosa(e.target.value)} className={input}
                placeholder="Ej.: Aporte de capital del socio, provisión de vacaciones de noviembre…" />
            </label>
          </div>

          {/* Líneas */}
          <div className="border border-slate-200 rounded-md">
            <div className="grid grid-cols-[1fr_1fr_64px] [&>:first-child]:col-span-3 sm:[&>:first-child]:col-span-1 sm:grid-cols-[1fr_130px_130px_64px] gap-2 px-3 py-2 bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
              <span>Cuenta</span><span className="text-right">Debe</span><span className="text-right">Haber</span><span />
            </div>
            <div className="divide-y divide-slate-100">
              {lineas.map(l => (
                <div key={l.id} className="grid grid-cols-[1fr_1fr_64px] [&>:first-child]:col-span-3 sm:[&>:first-child]:col-span-1 sm:grid-cols-[1fr_130px_130px_64px] gap-2 px-3 py-1.5 items-center">
                  <div className="min-w-0">
                    <BuscadorCuenta cuentas={imputables} value={l.cuenta} onChange={val => setCampo(l.id, 'cuenta', val)} />
                    {l.cuenta && !nombreDe(l.cuenta) && imputables.length > 0 && (
                      <p className="text-xs text-red-600 mt-0.5">Esa cuenta no está en el plan de esta empresa.</p>
                    )}
                  </div>
                  <input type="number" min="0" step="1" inputMode="numeric" placeholder="0" value={l.debe}
                    onChange={e => setCampo(l.id, 'debe', e.target.value)}
                    className={`${input} text-right font-mono tabular-nums`} />
                  <input type="number" min="0" step="1" inputMode="numeric" placeholder="0" value={l.haber}
                    onChange={e => setCampo(l.id, 'haber', e.target.value)}
                    className={`${input} text-right font-mono tabular-nums`} />
                  <div className="flex items-center justify-end gap-0.5">
                    <button type="button" onClick={() => cuadrarCon(l.id)}
                      title="Poner aquí la diferencia para que cuadre"
                      className="h-7 px-1.5 rounded text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-900">
                      =
                    </button>
                    <button type="button" onClick={() => eliminarLinea(l.id)} disabled={lineas.length <= 2}
                      title="Quitar línea"
                      className="h-7 w-7 flex items-center justify-center rounded text-slate-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-30 disabled:hover:bg-transparent">
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-[1fr_1fr_64px] [&>:first-child]:col-span-3 sm:[&>:first-child]:col-span-1 sm:grid-cols-[1fr_130px_130px_64px] gap-2 px-3 py-2 border-t border-slate-200 bg-slate-50 items-center">
              <button type="button" onClick={agregarLinea}
                className="w-fit flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900">
                <Plus size={14} /> Agregar línea
              </button>
              <span className="text-right font-mono tabular-nums text-sm text-slate-900">{clp(totales.debe)}</span>
              <span className="text-right font-mono tabular-nums text-sm text-slate-900">{clp(totales.haber)}</span>
              <span />
            </div>
          </div>
        </div>

        {/* Pie */}
        <div className="flex items-center justify-between gap-3 pt-2">
          <p className={`text-sm ${problema ? 'text-amber-700' : 'text-emerald-700'}`}>
            {problema || 'Cuadrado. Listo para guardar.'}
          </p>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setIsOpen(false)} className="h-9 text-slate-600">Cancelar</Button>
            <Button onClick={guardar} disabled={!!problema || isSaving}
              className="h-9 bg-emerald-600 hover:bg-emerald-700 text-white disabled:bg-slate-200 disabled:text-slate-500">
              {isSaving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Guardar {tipoActivo?.label.toLowerCase()}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default NuevoAsientoModal;
