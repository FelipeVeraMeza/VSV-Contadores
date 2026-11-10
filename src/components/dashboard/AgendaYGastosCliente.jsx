// ============================================================================
// INICIO DEL CLIENTE · REUNIONES Y GASTOS MENORES · 10-11-2026
// ----------------------------------------------------------------------------
// Ticket OBSERVACIONES 09-11, punto 4. Dos bloques dentro de su Inicio (no una
// pantalla aparte, regla del 28-10-2026):
//
//   · Reuniones — agendar con su responsable en Simple Pyme y entrar desde acá.
//     La llamada es la misma del equipo (LlamadaContext): cuando está adentro,
//     este bloque deja el hueco donde se acopla el video.
//   · Gastos menores — descargar el formato, llenarlo y subirlo. El servidor lo
//     revisa al tiro y, si una fila tiene un problema, se le muestra cuál.
//
// Servidor: src/controllers/portalAgenda.controllers.js.
// ============================================================================
import React, { useCallback, useEffect, useState } from 'react';
import { writeFile } from 'xlsx';
import { CalendarClock, Video, Loader2, Plus, X, FileSpreadsheet, Download, Upload, CheckCircle2, AlertTriangle, Camera } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { useLlamada } from '@/contexts/LlamadaContext';
import { getReunionesPortalApi, agendarReunionPortalApi, enviarGastosPortalApi, cancelarReunionPortalApi, reagendarReunionPortalApi } from '@/services/portalService';
import { libroFormato } from '@/lib/gastosMenores';
import { clp } from '@/lib/montosCobro';

const CAJA = 'rounded-2xl border border-[#efe8dd] bg-white shadow-sm';
const HOY = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });

const cuando = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Santiago' })}, ${d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Santiago' })} h`;
};

// Se puede entrar desde 15 minutos antes hasta que termina (más un margen).
const puedeEntrar = (r) => {
  if (r.estado === 'en_curso') return true;
  if (!r.iniciaAt) return false;
  const ini = new Date(r.iniciaAt).getTime();
  return Date.now() >= ini - 15 * 60e3 && Date.now() <= ini + ((r.duracionMin || 30) + 60) * 60e3;
};

// Horas de inicio cada 30 minutos dentro del horario (minutos desde medianoche):
// con 9:30-17:00 y reuniones de 30 minutos, de 09:30 a 16:30.
const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const horasDelDia = (h = {}) => {
  const desde = h.desdeMin ?? 570, hasta = h.hastaMin ?? 1020, dur = h.duracionMin ?? 30;
  const lista = [];
  for (let m = desde; m + dur <= hasta; m += 30) lista.push(hhmm(m));
  return lista;
};

// `cambiando`: la reunión a la que se le cambia la hora (sin tema: ya lo tiene).
function AgendarReunion({ empresa, sessionId, horario, onListo, onCerrar, cambiando = null }) {
  const [fecha, setFecha] = useState('');
  const [hora, setHora] = useState(() => horasDelDia(horario)[1] || '10:00');
  const [tema, setTema] = useState('');
  const [enviando, setEnviando] = useState(false);

  const agendar = async (e) => {
    e.preventDefault();
    if (!fecha) { toast({ variant: 'destructive', title: 'Elige el día' }); return; }
    setEnviando(true);
    try {
      const res = cambiando
        ? await reagendarReunionPortalApi(sessionId, cambiando.id, `${fecha}T${hora}`)
        : await agendarReunionPortalApi(sessionId, empresa.id, { iniciaAt: `${fecha}T${hora}`, tema });
      const d = await res.json();
      if (d?.success) {
        const correo = d.aviso?.enviado ? `Te enviamos la confirmación a ${d.aviso.para}.` : 'No pudimos enviarte el correo de confirmación, pero quedó registrado.';
        toast({
          title: cambiando ? 'Hora cambiada' : 'Reunión agendada',
          description: `${cuando(d.reunion.iniciaAt)}${d.reunion.conQuien ? ` con ${d.reunion.conQuien}` : ''}. ${correo}`,
        });
        onListo();
      } else {
        toast({ variant: 'destructive', title: 'No se pudo agendar', description: d?.message || 'Revisa los datos.' });
      }
    } catch {
      toast({ variant: 'destructive', title: 'Error', description: 'No se pudo conectar con el servidor.' });
    }
    setEnviando(false);
  };

  return (
    <form onSubmit={agendar} className="mt-3 space-y-3 rounded-xl border border-[#efe8dd] bg-[#fbf8f3] p-4">
      <div className="flex items-center justify-between">
        <p className="text-sm font-bold text-slate-800">{cambiando ? `Cambiar la hora (era ${cuando(cambiando.iniciaAt)})` : 'Agendar una reunión'}</p>
        <button type="button" onClick={onCerrar} className="text-slate-400 hover:text-slate-700" aria-label="Cerrar"><X className="h-4 w-4" /></button>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-xs font-medium text-slate-600">Día
          <input type="date" value={fecha} min={HOY()} onChange={(e) => setFecha(e.target.value)} required
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#199b4d] focus:outline-none" />
        </label>
        <label className="block text-xs font-medium text-slate-600">Hora
          <select value={hora} onChange={(e) => setHora(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#199b4d] focus:outline-none">
            {horasDelDia(horario || {}).map((h) => <option key={h} value={h}>{h}</option>)}
          </select>
        </label>
      </div>
      {!cambiando && (
        <label className="block text-xs font-medium text-slate-600">¿De qué quieres hablar?
          <textarea value={tema} onChange={(e) => setTema(e.target.value)} rows={2} maxLength={500} required
            placeholder="Ej.: revisar el F29 de octubre"
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-[#199b4d] focus:outline-none" />
        </label>
      )}
      <p className="text-[11px] text-slate-500">
        Lunes a viernes, de {hhmm(horario?.desdeMin ?? 570)} a {hhmm(horario?.hastaMin ?? 1020)}, con al menos {horario?.avisoMinHoras ?? 2} horas de anticipación. Dura {horario?.duracionMin ?? 30} minutos.
      </p>
      <div className="flex justify-end">
        <button type="submit" disabled={enviando}
          className="inline-flex items-center gap-2 rounded-xl bg-[#199b4d] px-4 py-2 text-sm font-bold text-white hover:bg-[#147a3d] disabled:opacity-50">
          {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarClock className="h-4 w-4" />}{cambiando ? 'Cambiar hora' : 'Agendar'}
        </button>
      </div>
    </form>
  );
}

function BloqueReuniones({ empresa, sessionId }) {
  const { llamada, modo, entrar, registrarHueco, cambios } = useLlamada();
  const [datos, setDatos] = useState(null);
  const [agendando, setAgendando] = useState(false);
  const [cambiando, setCambiando] = useState(null);   // la reunión a la que se le cambia la hora

  const cancelar = async (r) => {
    if (!window.confirm(`¿Cancelar la reunión del ${cuando(r.iniciaAt)}?`)) return;
    try {
      const res = await cancelarReunionPortalApi(sessionId, r.id);
      const d = await res.json();
      if (d?.success) { toast({ title: 'Reunión cancelada', description: 'Le avisamos a Simple Pyme.' }); cargar(); }
      else toast({ variant: 'destructive', title: 'No se pudo cancelar', description: d?.message || '' });
    } catch { toast({ variant: 'destructive', title: 'Error', description: 'No se pudo conectar con el servidor.' }); }
  };

  const cargar = useCallback(async () => {
    try {
      const res = await getReunionesPortalApi(sessionId);
      const d = await res.json();
      setDatos(d?.success ? d : { proximas: [], pasadas: [], error: d?.message });
    } catch { setDatos({ proximas: [], pasadas: [], error: 'No se pudieron cargar tus reuniones.' }); }
  }, [sessionId]);
  useEffect(() => { cargar(); }, [cargar, cambios]);

  // Adentro de la llamada: el bloque deja el hueco donde se acopla el video.
  if (llamada && modo === 'dock') {
    return <div ref={registrarHueco} data-hueco-llamada className="h-[480px] rounded-2xl bg-slate-950 lg:col-span-2" />;
  }

  return (
    <section className={`${CAJA} p-5`} aria-labelledby="titulo-reuniones">
      <div className="flex items-center justify-between gap-2">
        <h2 id="titulo-reuniones" className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Video className="h-4 w-4 text-[#199b4d]" aria-hidden="true" />Reuniones
        </h2>
        {!agendando && (
          <button onClick={() => setAgendando(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#199b4d] px-3 py-1.5 text-xs font-bold text-[#199b4d] hover:bg-emerald-50">
            <Plus className="h-3.5 w-3.5" />Agendar
          </button>
        )}
      </div>

      {(agendando || cambiando) && (
        <AgendarReunion empresa={empresa} sessionId={sessionId} horario={datos?.horario} cambiando={cambiando}
          onListo={() => { setAgendando(false); setCambiando(null); cargar(); }} onCerrar={() => { setAgendando(false); setCambiando(null); }} />
      )}

      {!datos ? (
        <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-[#199b4d]" aria-label="Cargando" /></div>
      ) : datos.proximas.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500">
          {datos.error || 'No tienes reuniones agendadas. Si quieres conversar algo con Simple Pyme, agenda una videollamada.'}
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100">
          {datos.proximas.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold capitalize text-slate-900">{cuando(r.iniciaAt)}</p>
                <p className="truncate text-xs text-slate-500">{r.conQuien ? `Con ${r.conQuien}` : ''}{r.tema ? ` · ${r.tema}` : ''}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {puedeEntrar(r) ? (
                  <button onClick={() => entrar(r)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#199b4d] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#147a3d]">
                    <Video className="h-3.5 w-3.5" />Entrar
                  </button>
                ) : (
                  <span className="text-[11px] text-slate-400">Podrás entrar 15 min antes</span>
                )}
                {r.estado === 'agendada' && new Date(r.iniciaAt) > new Date() && (
                  <>
                    <button onClick={() => { setAgendando(false); setCambiando(r); }} className="text-[11px] font-bold text-slate-600 hover:text-slate-900 hover:underline">Cambiar hora</button>
                    <button onClick={() => cancelar(r)} className="text-[11px] font-bold text-red-600 hover:underline">Cancelar</button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {datos?.pasadas?.length > 0 && (
        <p className="mt-2 text-[11px] text-slate-400">Última: {cuando(datos.pasadas[0].iniciaAt)}{datos.pasadas[0].conQuien ? ` con ${datos.pasadas[0].conQuien}` : ''}</p>
      )}
    </section>
  );
}

// Una foto del celular pesa 3-5 MB; se achica acá a 1600 px en JPEG antes de
// subirla, para que varias quepan en el envío (tope de 7 MB entre todo).
const LADO_MAX = 1600;
const fotoAchicada = (archivo) => new Promise((ok, mal) => {
  const url = URL.createObjectURL(archivo);
  const img = new Image();
  img.onload = () => {
    const k = Math.min(1, LADO_MAX / Math.max(img.width, img.height));
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.round(img.width * k); lienzo.height = Math.round(img.height * k);
    lienzo.getContext('2d').drawImage(img, 0, 0, lienzo.width, lienzo.height);
    URL.revokeObjectURL(url);
    ok({ nombre: archivo.name.replace(/\.[^.]+$/, '') + '.jpg', dataBase64: lienzo.toDataURL('image/jpeg', 0.82) });
  };
  img.onerror = () => { URL.revokeObjectURL(url); mal(new Error(`No se pudo leer la foto ${archivo.name}.`)); };
  img.src = url;
});

const comoBase64 = (archivo) => new Promise((ok, mal) => {
  const lector = new FileReader();
  lector.onload = () => ok(String(lector.result));
  lector.onerror = () => mal(new Error('No se pudo leer el archivo.'));
  lector.readAsDataURL(archivo);
});

function BloqueGastos({ empresa, sessionId }) {
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState(null);   // { ok, ... } | { errores, message }
  const [fotos, setFotos] = useState([]);              // [{ nombre, dataBase64 }] ya listas para enviar
  const [preparando, setPreparando] = useState(false);

  const elegirFotos = async (e) => {
    const archivos = [...(e.target.files || [])];
    e.target.value = '';
    if (!archivos.length) return;
    setPreparando(true);
    try {
      const listas = [];
      for (const a of archivos.slice(0, 15 - fotos.length)) {
        listas.push(a.type === 'application/pdf' ? { nombre: a.name, dataBase64: await comoBase64(a) } : await fotoAchicada(a));
      }
      setFotos((f) => [...f, ...listas]);
    } catch (err) {
      setResultado({ message: err.message });
    }
    setPreparando(false);
  };

  const descargar = () => writeFile(libroFormato(), 'gastos_menores_formato.xlsx');

  const subir = async (e) => {
    const archivo = e.target.files?.[0];
    e.target.value = '';
    if (!archivo) return;
    if (archivo.size > 7 * 1024 * 1024) { setResultado({ message: 'El archivo pesa más de 7 MB.' }); return; }
    setEnviando(true); setResultado(null);
    try {
      const res = await enviarGastosPortalApi(sessionId, empresa.id, { nombre: archivo.name, dataBase64: await comoBase64(archivo), respaldos: fotos });
      const d = await res.json();
      setResultado(d?.success ? { ok: true, ...d } : { errores: d?.errores || [], message: d?.message || 'No se pudo enviar.' });
      if (d?.success) setFotos([]);
    } catch {
      setResultado({ message: 'No se pudo conectar con el servidor.' });
    }
    setEnviando(false);
  };

  return (
    <section className={`${CAJA} p-5`} aria-labelledby="titulo-gastos">
      <h2 id="titulo-gastos" className="flex items-center gap-2 text-sm font-bold text-slate-900">
        <FileSpreadsheet className="h-4 w-4 text-[#199b4d]" aria-hidden="true" />Gastos menores
      </h2>
      <p className="mt-1 text-sm text-slate-500">
        Los gastos sin factura (boletas, carga Bip, estacionamiento, peajes…). Descarga el formato, anota proveedor, RUT, concepto y monto, y envíanoslo: tu contador lo revisa y lo registra en tu contabilidad.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button onClick={descargar}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">
          <Download className="h-3.5 w-3.5" />Descargar formato
        </button>
        <label className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 ${preparando || enviando ? 'pointer-events-none opacity-50' : ''}`}>
          {preparando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}Fotos de boletas{fotos.length ? ` (${fotos.length})` : ''}
          <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple onChange={elegirFotos} className="sr-only" />
        </label>
        <label className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#199b4d] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#147a3d] ${enviando || preparando ? 'pointer-events-none opacity-50' : ''}`}>
          {enviando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}Enviar planilla
          <input type="file" accept=".xlsx" onChange={subir} className="sr-only" />
        </label>
      </div>
      <p className="mt-2 text-[11px] text-slate-400">
        Opcional: primero elige las fotos de las boletas (hasta 15) y después envía la planilla; se van juntas.
        {fotos.length > 0 && <> · <button onClick={() => setFotos([])} className="underline">quitar fotos</button></>}
      </p>

      {resultado?.ok && (
        <div role="status" className="mt-3 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Recibimos {resultado.gastos} gasto{resultado.gastos === 1 ? '' : 's'} por {clp(resultado.total)}{resultado.respaldos ? ` y ${resultado.respaldos} foto${resultado.respaldos === 1 ? '' : 's'}` : ''}. Simple Pyme los revisa y los registra en tu contabilidad.
            {resultado.sinRespaldo > 0 && ` Ojo: ${resultado.sinRespaldo} no tiene${resultado.sinRespaldo === 1 ? '' : 'n'} respaldo; guarda la boleta si la encuentras.`}</span>
        </div>
      )}
      {resultado && !resultado.ok && (
        <div role="alert" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <p className="flex items-center gap-1.5 font-bold"><AlertTriangle className="h-3.5 w-3.5" />{resultado.message}</p>
          {resultado.errores?.length > 0 && (
            <ul className="mt-1 list-disc pl-5">
              {resultado.errores.map((x) => <li key={`${x.fila}-${x.motivo}`}>Fila {x.fila}: {x.motivo}</li>)}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

export default function AgendaYGastosCliente({ empresa, sessionId }) {
  if (!empresa?.id || !sessionId) return null;
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <BloqueReuniones empresa={empresa} sessionId={sessionId} />
      <BloqueGastos empresa={empresa} sessionId={sessionId} />
    </div>
  );
}
