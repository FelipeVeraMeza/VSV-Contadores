// =====================================================================
// 📧 CORREO MASIVO
// ---------------------------------------------------------------------
// Antes esto vivía como una pestaña dentro del modal "Facturador
// Electrónico", así que para ver a quién se le había mandado la factura
// había que abrir el modal de emitir. Es una vista de consulta y de envío,
// no de emisión: va como sub-página propia de Facturación.
//
// Dos cosas distintas conviven acá a propósito, porque las dos son "mandar
// correo a los clientes":
//   · el registro de las facturas enviadas, con reenvío individual o en lote
//   · el recordatorio de pago, que va a los que tienen el cobro PENDIENTE
// =====================================================================
import React, { Fragment, useState, useEffect, useRef, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Mail, Loader2, CheckCircle2, AlertCircle, RefreshCw, Send,
  Search, X, Upload, FileSpreadsheet, AlertTriangle, SlidersHorizontal, Ban,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/use-toast';
import { ToastAction } from '@/components/ui/toast';
import { useAuth } from '@/hooks/useAuth.jsx';
import * as apiDTE from '@/services/apiDTE.js';
import { conciliarCobranzaApi } from '@/services/cobrosService';
import { saldoDeCobro, clp } from '@/lib/montosCobro';
import { NOMBRE_MEDIO } from '@/lib/pagoDeCobro';
import RegistrarPagoCobro from '@/components/facturacion/modals/RegistrarPagoCobro';

// ESTADO DEL PAGO DE CADA FACTURA · 30-09-2026
// Antes había uno solo, «Debe», para todo lo impago: la factura emitida anoche,
// que vence el día 5, se veía igual que la de hace dos meses. Con 103 «deben»
// en pantalla el día después de facturar, el botón ofrecía «Cobrar a los 103»
// —recordatorio a clientes que todavía tenían plazo— y la «deuda a la vista»
// sumaba como deuda el mes entero recién emitido, en neto.
//
// Ahora: EN PLAZO no es deuda (se está cobrando); VENCIDA sí. Los montos van con
// IVA, que es lo que transfiere el cliente (la base guarda neto).
const ESTILO_PAGO = {
  por_cobrar: { label: 'Por cobrar',   c: 'text-sky-700 bg-sky-500/10 border-sky-500/30' },
  vencida:    { label: 'Vencida',      c: 'text-red-600 bg-red-500/10 border-red-500/30' },
  pagada:     { label: 'Pagada',       c: 'text-emerald-700 bg-emerald-500/10 border-emerald-500/30' },
  recibo:     { label: 'Pend. recibo', c: 'text-sky-700 bg-sky-500/10 border-sky-500/30' },
  por_emitir: { label: 'Por emitir',   c: 'text-blue-700 bg-blue-500/10 border-blue-500/30' },
  anulada:    { label: 'Anulada',      c: 'text-slate-500 bg-slate-500/10 border-slate-400/30' },
};

// Hoy en Chile como 'YYYY-MM-DD', para comparar con el vencimiento sin que la
// zona horaria mueva el día.
const hoyISO = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });

// Situación de pago de una fila: tipo + lo que falta con IVA.
const pagoDe = (c) => {
  if (!c.estadoPago) return { tipo: null, falta: 0, bruto: 0 };
  const s = saldoDeCobro({
    montoEsperado: Number(c.montoEsperado) || 0,
    montoFacturado: c.montoCobro === null || c.montoCobro === undefined ? null : Number(c.montoCobro),
    montoAnulado: Number(c.montoAnulado) || 0,
    tipoDte: c.tipoDte, estado: c.estadoPago,
    montoPagado: Number(c.montoPagado) || 0,
  });
  const tipo = c.estadoPago === 'PAGADA' ? 'pagada'
    : c.estadoPago === 'ANULADA' ? 'anulada'
    : c.estadoPago === 'PENDIENTE_RECIBO' ? 'recibo'
    : c.estadoPago === 'POR_EMITIR' ? 'por_emitir'
    : (c.fechaVencimiento && c.fechaVencimiento < hoyISO() ? 'vencida' : 'por_cobrar');
  return { tipo, falta: s.falta, bruto: s.bruto };
};

// Mes del servicio en corto: '2026-08' → 'ago 2026'. Al mediodía del día 2
// para que la zona horaria no lo corra al mes anterior.
const mesServicio = (p) => p
  ? new Date(`${String(p).slice(0, 7)}-02T12:00:00`).toLocaleDateString('es-CL', { month: 'short', year: 'numeric' })
  : null;

// Primero lo que pide acción: el correo que no llegó. Después la cobranza,
// separando lo que está en plazo de lo vencido. «Anuladas» existe porque, sin
// ella, una factura dada de baja con nota de crédito no caía en ningún filtro.
// ORDEN DE LAS PESTAÑAS · 30-11-2026. Felipe: «primero las que faltan, después
// las pagadas, después todas y todos los demás filtros». «Por pagar» = todo lo
// impago del mes (en plazo + vencidas), que es lo que se mira primero.
const FILTROS = [
  { id: 'deben',      label: 'Por pagar' },
  { id: 'pagaron',    label: 'Pagadas' },
  { id: 'todos',      label: 'Todas' },
  { id: 'correo',     label: 'Correo con problema' },
  { id: 'por_cobrar', label: 'Por cobrar · en plazo' },
  // Del MES DE SERVICIO elegido arriba: las vencidas de meses anteriores se ven
  // eligiendo ese mes (o en el CRM / Cobro del Mes, que suman todos los meses).
  { id: 'vencidas',   label: 'Vencidas de este mes' },
  { id: 'anuladas',   label: 'Anuladas' },
  { id: 'sin_cobro',  label: 'Sin cobro asociado' },
];

// Al cambiar de sub-página, Facturacion.jsx desmonta este componente y se
// pierde todo lo que estuvieras haciendo. Por eso el filtro vive en la URL
// (igual que `?sub=`, la convención del resto de la app) y la selección en
// sessionStorage: marcar 20 folios y perderlos por ir a mirar otra pantalla
// es trabajo tirado a la basura.
const LLAVE_SELECCION = 'correoMasivo.selectedFolios';

const leerSeleccionGuardada = () => {
  try {
    const crudo = sessionStorage.getItem(LLAVE_SELECCION);
    const lista = crudo ? JSON.parse(crudo) : [];
    return Array.isArray(lista) ? lista.map(String) : [];
  } catch {
    return [];
  }
};

const CorreoMasivo = () => {
  const { user } = useAuth();

  // Se abre en "Deben": es la lista que interesa: los cobros del mes todavía
  // impagos, que son exactamente los destinatarios del recordatorio. Ver
  // "Todos" incluye el histórico completo (169 filas) y esconde lo importante.
  const [searchParams, setSearchParams] = useSearchParams();
  // Se abre en «Todas»: esta es la pantalla de ENVÍO de las facturas del mes.
  // Un enlace viejo con ?pago=deben sigue funcionando (ver coincideFiltro).
  // 30-11-2026: se abre en «Por pagar», la primera pestaña.
  const filtroPago = searchParams.get('pago') || 'deben';
  const setFiltroPago = (id) => {
    const params = new URLSearchParams(searchParams);
    params.set('pago', id);
    setSearchParams(params, { replace: true });
  };
  // MÁS FILTROS · 23-10-2026 («en envíos de facturas faltan filtros que me
  // ayuden a entender mejor el panel», Felipe). Viven en la URL, como `pago`:
  // se mantienen al cambiar de pantalla y se pueden compartir.
  const filtroEnvio = searchParams.get('envio') || '';
  const filtroMedio = searchParams.get('medio') || '';
  const filtroPlan = searchParams.get('plan') || '';
  const filtroResp = searchParams.get('resp') || '';
  const filtroCorreo = searchParams.get('correo') || '';
  const setFiltro = (clave, valor) => {
    const params = new URLSearchParams(searchParams);
    if (valor) params.set(clave, valor); else params.delete(clave);
    setSearchParams(params, { replace: true });
  };
  const limpiarFiltros = () => {
    const params = new URLSearchParams(searchParams);
    ['envio', 'medio', 'plan', 'resp', 'correo'].forEach((k) => params.delete(k));
    params.set('pago', 'deben');
    setSearchParams(params, { replace: true });
    setBusqueda('');
  };

  const [correosLog, setCorreosLog] = useState([]);
  const [isLoadingCorreos, setIsLoadingCorreos] = useState(false);
  // Mes que se está mirando (YYYY-MM). Vacío = el que se está cobrando.
  // Sin esto la pantalla mostraba siempre el mes en curso y no había forma de
  // revisar los envíos de meses anteriores.
  const [periodo, setPeriodo] = useState('');

  // ── Facturas emitidas que la cobranza no persigue ────────────────────────
  // Vive APARTE del listado de correos porque no depende del mes elegido: son
  // facturas que existen en el SII y no en `cobro_mensual`, así que no vencen
  // el día 5 ni salen en el recordatorio. Se veían repartidas entre meses —10
  // en agosto, 1 en septiembre— y nadie veía el total. Auditoría del 03-09-2026.
  const [sinCobroGlobal, setSinCobroGlobal] = useState(null);

  // Los últimos 12 meses para el desplegable. Se arman en el cliente en vez de
  // pedirlos: la lista de meses con envíos cambia poco y no vale una consulta.
  const mesesDisponibles = useMemo(() => {
    const out = [];
    const hoy = new Date();
    for (let i = 0; i < 12; i++) {
      const d = new Date(Date.UTC(hoy.getFullYear(), hoy.getMonth() - i, 1));
      const valor = d.toISOString().slice(0, 7);
      const mes = d.toLocaleDateString('es-CL', { month: 'long', timeZone: 'UTC' });
      out.push({
        valor,
        label: d.toLocaleDateString('es-CL', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
        // Con mayúscula: en el desplegable va solo, bajo el año.
        mes: mes.charAt(0).toUpperCase() + mes.slice(1),
      });
    }
    return out;
  }, []);

  // CUÁL es «el mes en cobro». Sin periodo, el servidor elige el último mes
  // con cobros pendientes, pero no dice cuál: se deduce del mes de servicio
  // que más se repite en lo que devolvió. Así el desplegable lo nombra.
  const [mesEnCobro, setMesEnCobro] = useState(null);
  const [reenviandoFolio, setReenviandoFolio] = useState(null);
  // «Marcar pagada» (21-12-2026): el mismo diálogo del Cobro del Mes.
  const [pagarDe, setPagarDe] = useState(null);
  const [manualFolio, setManualFolio] = useState('');
  const [selectedFolios, setSelectedFolios] = useState(leerSeleccionGuardada);
  const [isReenviandoMasivo, setIsReenviandoMasivo] = useState(false);
  // Buscar dentro de la lista. Antes solo se podía marcar de a uno a ojo.
  const [busqueda, setBusqueda] = useState('');
  // Resultado de cruzar la planilla de cobranza contra la pantalla.
  const [conciliacion, setConciliacion] = useState(null);
  const [conciliando, setConciliando] = useState(false);
  const archivoRef = useRef(null);

  const [isEnviandoRecordatorios, setIsEnviandoRecordatorios] = useState(false);
  // Envío con selección: sin pregunta, con 5 s para deshacer. La ref guarda la
  // función que cancela; el estado, los segundos que muestra el botón.
  const esperaRecordatorio = useRef(null);
  const preparandoRecordatorio = useRef(false);
  const [cuentaRecordatorio, setCuentaRecordatorio] = useState(null);
  const [progresoRecordatorio, setProgresoRecordatorio] = useState(null);
  // Qué tanda corre: el recordatorio y el aviso de servicio suspendido usan el
  // mismo motor y el mismo progreso; esto solo cambia los textos.
  const tipoEnvio = useRef('recordatorio');

  const timers = useRef([]);
  const programar = (fn, ms) => { timers.current.push(setTimeout(fn, ms)); };
  // Sondeo del reenvío masivo en curso (ver `seguirReenvio`).
  const pollReenvio = useRef(null);
  useEffect(() => () => {
    timers.current.forEach(clearTimeout);
    if (pollReenvio.current) clearInterval(pollReenvio.current);
  }, []);

  // ====================================================
  // 📒 REGISTRO DE CORREOS
  // ====================================================
  // `/dte/correos-log` exige sesión (requireSession). La versión anterior
  // llamaba con `fetch` pelado, sin la cabecera, así que el servidor
  // respondía 401 y la tabla salía siempre vacía: "aún no hay correos
  // registrados" aunque la base tuviera cientos.
  const cargarCorreosLog = async (per = periodo) => {
    setIsLoadingCorreos(true);
    try {
      const res = await apiDTE.getCorreosLog(per);
      if (res.status === 401) {
        return toast({ variant: 'destructive', title: 'Sesión expirada', description: 'Vuelve a iniciar sesión para ver el registro.' });
      }
      const data = await res.json();
      if (data?.correos) {
        setCorreosLog(data.correos);
        if (!per) {
          const veces = {};
          for (const c of data.correos) if (c.periodoCobro) veces[c.periodoCobro] = (veces[c.periodoCobro] || 0) + 1;
          const moda = Object.entries(veces).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
          setMesEnCobro(moda ? String(moda).slice(0, 7) : null);
        }
      }
    } catch (e) {
      toast({ variant: 'destructive', title: 'No se pudo cargar el registro', description: e.message });
    } finally {
      setIsLoadingCorreos(false);
    }
  };

  // Recarga al cambiar de mes. `periodo` vacío = el mes que se está cobrando,
  // que es el criterio por omisión del backend.
  useEffect(() => { if (user?.sessionId) cargarCorreosLog(periodo); }, [user?.sessionId, periodo]);

  // Se consulta una vez al entrar, no en cada cambio de mes: el dato es global.
  useEffect(() => {
    if (!user?.sessionId) return;
    apiDTE.getFacturasSinCobro(6)
      .then(r => r.json())
      .then(d => { if (d?.ok) setSinCobroGlobal(d); })
      .catch(() => { /* el aviso simplemente no aparece */ });
  }, [user?.sessionId]);

  // Si al entrar hay un reenvío corriendo en el servidor, se retoma su
  // seguimiento: el proceso vive en el backend y sigue aunque uno cambie de
  // pantalla, pero sin esto nadie avisaría cuando termina.
  useEffect(() => {
    if (!user?.sessionId) return;
    let cancelado = false;
    (async () => {
      try {
        const r = await apiDTE.getProgresoReenvio();
        const p = await r.json();
        if (!cancelado && p?.activo) {
          setIsReenviandoMasivo(true);
          seguirReenvio(p.total || 0);
        }
      } catch { /* si falla, la pantalla queda como siempre */ }
    })();
    return () => { cancelado = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.sessionId]);

  // La selección sobrevive a cambiar de sub-página y volver.
  useEffect(() => {
    try { sessionStorage.setItem(LLAVE_SELECCION, JSON.stringify(selectedFolios)); } catch { /* modo privado */ }
  }, [selectedFolios]);

  // Si al entrar hay un envío corriendo en el servidor, se retoma la barra de
  // avance. El envío vive en el backend y sigue aunque el navegador se cierre;
  // sin esto la pantalla se veía quieta y parecía que no estaba pasando nada.
  useEffect(() => {
    let cancelado = false;
    (async () => {
      try {
        const res = await apiDTE.getProgresoRecordatorios();
        if (!res.ok) return;
        const data = await res.json();
        if (cancelado) return;
        // Solo si está corriendo. Guardar una tanda TERMINADA (la del 18-11,
        // 29/29) hacía que el próximo envío mostrara «29/29» en el botón
        // hasta el primer sondeo, 3 s después (20-11-2026).
        if (data.activo) {
          setProgresoRecordatorio(data);
          setIsEnviandoRecordatorios(true);
        }
      } catch { /* si no responde, se muestra la pantalla normal */ }
    })();
    return () => { cancelado = true; };
  }, [user?.sessionId]);

  // ====================================================
  // 📧 REENVÍO
  // ====================================================
  const reenviarCorreo = async (folio, datos) => {
    const folioLimpio = String(folio || '').replace(/[^0-9]/g, '');
    if (!folioLimpio) {
      return toast({ variant: 'destructive', title: 'Falta el folio', description: 'Ingresa el N° de folio de la factura.' });
    }

    setReenviandoFolio(folioLimpio);
    try {
      const res = await apiDTE.reenviarCorreo(folioLimpio, datos);
      const data = await res.json();
      if (data.ok) {
        toast({ title: '📧 Reenvío iniciado', description: data.mensaje || `Folio ${folioLimpio}: enviando en segundo plano. Se refresca solo en ~1 min.`, duration: 9000 });
        programar(cargarCorreosLog, 65000);
      } else {
        toast({ variant: 'destructive', title: 'No se pudo iniciar', description: data.error || 'Revisa el registro.' });
      }
    } catch (e) {
      toast({ variant: 'destructive', title: 'Error de conexión', description: e.message });
    } finally {
      setReenviandoFolio(null);
    }
  };

  // ==========================================================================
  // CARGAR LA PLANILLA DE COBRANZA DEL MES
  // --------------------------------------------------------------------------
  // La planilla lista a los que DEBEN. Todo el resto del mes, por definición,
  // ya pagó. Antes eso se traducía a mano: buscar 39 empresas de a una en una
  // lista de 169 y marcarlas.
  //
  // Acá NO se cambia nada todavía. Se cruza, se muestra qué pasaría, y recién
  // después se confirma. Marcar un cobro como pagado toca plata: si se hace
  // sobre quien no corresponde, el cliente deja de aparecer como deudor y nadie
  // vuelve a cobrarle.
  //
  // El cruce es por RUT, no por nombre: "ANITA MARIA VEAS VILLAGRA ASESORIAS
  // E.I.R.L" en la planilla y en la base no se escriben igual, y un nombre mal
  // pareado marcaría pagado al cliente equivocado.
  // ==========================================================================
  const soloRut = (v) => String(v || '').replace(/[.\-\s]/g, '').toUpperCase();

  const cargarPlanillaCobranza = async (file) => {
    if (!file) return;
    setConciliando(true);
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await file.arrayBuffer());
      const filasExcel = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: null });
      if (!filasExcel.length) throw new Error('La planilla está vacía.');

      // La columna del RUT se busca por nombre, sin exigir que se llame exacto.
      const columnas = Object.keys(filasExcel[0]);
      const colRut = columnas.find(c => /rut/i.test(c));
      if (!colRut) {
        throw new Error(`La planilla no tiene una columna de RUT. Trae: ${columnas.join(', ')}`);
      }
      const colNombre = columnas.find(c => /raz[oó]n|nombre|empresa/i.test(c));

      const deben = new Map();
      for (const f of filasExcel) {
        const r = soloRut(f[colRut]);
        if (r) deben.set(r, colNombre ? String(f[colNombre] || '').trim() : '');
      }

      // Cruce contra lo que hay en pantalla, sobre el mes en curso.
      const delMes = correosLog;
      const enPlanilla = [], fueraDePlanilla = [];
      const vistos = new Set();
      for (const c of delMes) {
        const r = soloRut(c.rut);
        if (r && deben.has(r)) { enPlanilla.push(c); vistos.add(r); }
        else fueraDePlanilla.push(c);
      }

      // Los de la planilla que no aparecen en la pantalla: o no tienen cobro
      // emitido este mes, o el RUT está mal en alguna de las dos partes.
      const sinCobro = [...deben.entries()]
        .filter(([r]) => !vistos.has(r))
        .map(([rut, nombre]) => ({ rut, nombre }));

      // Solo tiene sentido marcar pagado lo que hoy está pendiente.
      const aMarcarPagado = fueraDePlanilla.filter(
        c => c.estadoPago === 'PENDIENTE_PAGO' || c.estadoPago === 'PENDIENTE_RECIBO'
      );

      setConciliacion({
        archivo: file.name,
        totalPlanilla: deben.size,
        deben: enPlanilla,
        sinCobro,
        aMarcarPagado,
        yaPagados: fueraDePlanilla.filter(c => c.estadoPago === 'PAGADA').length,
        sinCobroAsociado: fueraDePlanilla.filter(c => !c.estadoPago).length,
      });

      // Se dejan seleccionados los que deben: es lo que se va a mandar.
      setSelectedFolios(enPlanilla.map(c => String(c.folio)));
      setFiltroPago('todos');

      toast({
        title: `${enPlanilla.length} deudores seleccionados`,
        description: sinCobro.length
          ? `${sinCobro.length} de la planilla no tienen cobro este mes. Revísalos abajo.`
          : 'Todos los de la planilla calzaron.',
      });
    } catch (e) {
      toast({ variant: 'destructive', title: 'No se pudo leer la planilla', description: e.message });
    } finally {
      setConciliando(false);
      if (archivoRef.current) archivoRef.current.value = '';
    }
  };

  // Marcar como pagados a los que NO están en la planilla.
  // Primero simula en el servidor y muestra el número exacto; recién con el
  // "sí" explícito escribe. Marcar pagado a quien no pagó lo saca de la
  // cobranza y nadie vuelve a cobrarle.
  const conciliarMes = async () => {
    if (!conciliacion) return;
    const ruts = conciliacion.deben.map(c => c.rut).filter(Boolean);
    if (!ruts.length) {
      toast({ variant: 'destructive', title: 'Sin RUT para cruzar',
              description: 'Ninguna fila seleccionada trae RUT. No se marca nada.' });
      return;
    }
    setConciliando(true);
    try {
      const sim = await conciliarCobranzaApi(user.sessionId, ruts, { simular: true });
      const d = await sim.json();
      if (!d.success) throw new Error(d.message);

      const confirmado = window.confirm(
        `Se van a marcar ${d.seMarcarianPagados} cobros como PAGADOS `
        + `por $${Number(d.montoQueSeDaPorPagado).toLocaleString('es-CL')}.\n\n`
        + `Después de esto seguirán debiendo ${d.seguirianDebiendo} clientes `
        + `($${Number(d.deudaQueQueda).toLocaleString('es-CL')}).\n\n`
        + `Un cobro marcado como pagado deja de aparecer en la cobranza.\n\n`
        + `¿Continuar?`
      );
      if (!confirmado) { setConciliando(false); return; }

      const r = await conciliarCobranzaApi(user.sessionId, ruts, { simular: false });
      const res = await r.json();
      if (!res.success) throw new Error(res.message);
      toast({ title: `${res.marcados} cobros marcados como pagados`, description: res.message });
      setConciliacion(null);
      cargarCorreosLog();
    } catch (e) {
      toast({ variant: 'destructive', title: 'No se pudo conciliar', description: e.message });
    } finally { setConciliando(false); }
  };

  const toggleFolio = (folio) => {
    const f = String(folio);
    setSelectedFolios((prev) => prev.includes(f) ? prev.filter(x => x !== f) : [...prev, f]);
  };
  // Solo sobre lo que se está viendo: si hay un filtro puesto, no se seleccionan
  // filas escondidas.
  const seleccionarPendientes = () =>
    setSelectedFolios(filas
      .filter(c => ['fallido', 'omitido', 'pendiente'].includes(c.estado))
      .map(c => String(c.folio)));
  const limpiarSeleccion = () => setSelectedFolios([]);

  const reenviarSeleccionados = async () => {
    if (selectedFolios.length === 0) return;
    const items = correosLog
      .filter(c => selectedFolios.includes(String(c.folio)))
      // EL CORREO DE LA FILA MANDA SOBRE EL DE `datos`.
      //
      // `c.datos` es la foto de la emisión original. Si se usaba tal cual —como
      // pasaba con `c.datos || {...}`— el reenvío repetía el correo viejo y
      // volvía a fallar, aunque alguien ya hubiera corregido la dirección.
      //
      // Pasó con la 1476 el 01-09-2026: la factura se emitió sin correo, quedó
      // guardado el marcador `No_encontrado@falta_correo.cl`, se cargó el correo
      // bueno en la ficha… y el reenvío siguió mandando al marcador, que Gmail
      // rechaza por no ser una dirección válida.
      .map(c => ({
        folio: String(c.folio),
        datos: {
          ...(c.datos || {}),
          razonSocial: c.razonSocial || c.datos?.razonSocial,
          rut: c.rut || c.datos?.rut,
          correo: c.correo || c.datos?.correo,
        },
      }));

    setIsReenviandoMasivo(true);
    toast({ title: '📧 Reenvío masivo iniciado', description: `Procesando ${items.length} correo(s) en segundo plano. Puede tardar varios minutos.`, duration: 10000 });
    try {
      const res = await apiDTE.reenviarCorreosMasivo(items);
      const data = await res.json();
      if (!data.ok) {
        toast({ variant: 'destructive', title: 'No se pudo iniciar', description: data.error || 'Error' });
        setIsReenviandoMasivo(false);
        return;
      }
      setSelectedFolios([]);
      // Se sigue el proceso hasta que termina, en vez de refrescar a ciegas a
      // los 30 y 90 segundos: el reenvío abre el SII y baja un PDF por folio,
      // así que puede tardar más y el usuario se quedaba sin saber cómo salió.
      seguirReenvio(items.length);
    } catch (e) {
      toast({ variant: 'destructive', title: 'Error de conexión', description: e.message });
      setIsReenviandoMasivo(false);
    }
  };

  // Sondea el reenvío hasta que el servidor dice que terminó, y recién ahí
  // refresca la tabla y avisa con el resultado.
  const seguirReenvio = (enviados) => {
    if (pollReenvio.current) clearInterval(pollReenvio.current);
    let vistoActivo = false;
    let ticks = 0;

    pollReenvio.current = setInterval(async () => {
      ticks++;
      try {
        const r = await apiDTE.getProgresoReenvio();
        const p = await r.json();
        if (p?.activo) vistoActivo = true;

        // Termina cuando el servidor lo dice, o tras 10 minutos de gracia si
        // nunca se vio activo (el proceso pudo acabar entre dos sondeos).
        const termino = (vistoActivo && p && p.activo === false) || (!vistoActivo && ticks >= 200);
        if (!termino) return;

        clearInterval(pollReenvio.current);
        pollReenvio.current = null;
        setIsReenviandoMasivo(false);
        await cargarCorreosLog(periodo);

        const ok = p?.enviados ?? 0;
        const mal = p?.fallidos ?? 0;
        toast({
          variant: mal > 0 ? 'destructive' : undefined,
          title: mal > 0 ? `Reenvío terminado con ${mal} fallo(s)` : '✅ Reenvío terminado',
          description: `${ok} de ${enviados} correo(s) enviados correctamente.`,
          duration: 12000,
        });
      } catch { /* reintenta en el próximo ciclo */ }
    }, 3000);
  };

  // ====================================================
  // 📢 RECORDATORIO DE PAGO
  // La lista sale de los cobros PENDIENTE_PAGO del mes, no de las facturas
  // enviadas: al que ya pagó no se le cobra de nuevo.
  // ====================================================
  // A QUIÉN VA EL RECORDATORIO DE PAGO si no hay nada marcado: a las VENCIDAS
  // del mes que se está mirando. Solo si uno está parado en «Por cobrar · en
  // plazo» va a esas —un aviso antes del vencimiento, que a veces se quiere—,
  // y el botón lo dice con todas sus letras.
  const destinoRecordatorio = (() => {
    // `titulo` y `boton` son para la caja de acciones: la caja ya dice QUÉ
    // correo es, el botón solo dice A QUIÉNES.
    if (selectedFolios.length) {
      // 30-11-2026: el botón decía «A 4 seleccionada(s)» en naranjo aunque
      // ninguna de las 4 pudiera recibirlo (sin cobro asociado). Ahora cuenta
      // solo las que tienen cobro impago; con cero se apaga y dice por qué.
      const sel = new Set(selectedFolios);
      const aptas = correosLog.filter(c => sel.has(String(c.folio)) && ['por_cobrar', 'vencida'].includes(pagoDe(c).tipo)).length;
      const sinCobro = correosLog.filter(c => sel.has(String(c.folio)) && !c.estadoPago).length;
      return {
        folios: selectedFolios, aptas, sinCobro, titulo: 'Recordar pago',
        boton: aptas === 0 ? (sinCobro ? 'Sin cobro: usa Reenviar' : 'Ninguna impaga')
          : aptas === selectedFolios.length ? `A ${aptas} seleccionada(s)` : `A ${aptas} de ${selectedFolios.length}`,
      };
    }
    if (filtroPago === 'por_cobrar') {
      const f = correosLog.filter(c => pagoDe(c).tipo === 'por_cobrar').map(c => String(c.folio));
      return { folios: f, titulo: 'Avisar pago (en plazo)', boton: `A ${f.length} en plazo` };
    }
    const f = correosLog.filter(c => pagoDe(c).tipo === 'vencida').map(c => String(c.folio));
    return { folios: f, titulo: 'Recordar pago', boton: f.length ? `A ${f.length} vencida(s)` : 'Nada vencido' };
  })();

  const enviarRecordatoriosPago = async () => {
    // Durante la cuenta atrás el mismo botón DESHACE.
    if (esperaRecordatorio.current) return esperaRecordatorio.current();
    // Dos clics seguidos mientras se calcula la lista armarían dos cuentas
    // atrás y saldrían dos tandas.
    if (preparandoRecordatorio.current) return;
    preparandoRecordatorio.current = true;
    try {
      // Si hay filas marcadas, el recordatorio va SOLO a esas. Antes este botón
      // ignoraba la selección y mandaba a los 93 siempre: quedaba pegado al lado
      // de "Enviar seleccionados" y era muy fácil confundirlos.
      // Siempre con una lista explícita: sin folios, el servidor manda a TODOS
      // los pendientes del periodo, estén en plazo o no.
      const folios = destinoRecordatorio.folios;
      if (!folios.length) return;

      const prev = await apiDTE.previewRecordatorios(folios);
      const prevData = await prev.json();
      if (!prevData.ok) {
        return toast({ variant: 'destructive', title: 'No se pudo calcular', description: prevData.error || 'Error al obtener destinatarios.' });
      }
      if (!prevData.total) {
        // 20-11-2026: con 1723 (pagada) y 1722 (sin correo) marcadas decía
        // «No hay cobros pendientes con correo en el periodo», que parecía un
        // error. Ahora dice cuáles quedaron fuera y por qué. Las marcadas que
        // ni siquiera están pendientes se nombran desde la pantalla, porque un
        // servidor sin el arreglo del 20-11 no las devuelve como excluidas.
        // El servidor, sin cobro, no sabe la razón social y mandaba «Folio 1370»:
        // salía «Folio 1370 (1370)». Se toma de la lista (30-11-2026).
        const nombreDe = (folio, nombre) => {
          const n = String(nombre || '');
          if (n && !/^Folio\s/i.test(n)) return n;
          return correosLog.find(c => String(c.folio) === String(folio))?.razonSocial || `Folio ${folio}`;
        };
        const fuera = [...(prevData.excluidos || []).map(e => `${nombreDe(e.folio, e.razonSocial)} (folio ${e.folio}): ${e.motivo}`)];
        const yaListados = new Set((prevData.excluidos || []).map(e => String(e.folio)));
        for (const c of correosLog) {
          const f = String(c.folio);
          if (!folios.includes(f) || yaListados.has(f)) continue;
          const tipo = pagoDe(c).tipo;
          if (tipo === 'por_cobrar' || tipo === 'vencida') continue;
          fuera.push(`${c.razonSocial} (folio ${f}): ${tipo === 'pagada' ? 'ya está pagada'
            : tipo === 'anulada' ? 'está anulada'
            : !c.estadoPago ? 'no tiene cobro asociado'
            : 'no está pendiente de pago'}`);
        }
        const haySinCobro = fuera.some(x => /no tiene cobro asociado/.test(x));
        return toast({
          title: 'Nadie a quien recordarle',
          description: (fuera.length
            ? `Ninguna de las marcadas puede recibir el recordatorio:\n${fuera.map(x => `· ${x}`).join('\n')}`
            : 'No hay cobros pendientes con correo en lo marcado.')
            // Qué hacer en vez de esto (30-11-2026).
            + (haySinCobro ? '\n\nEl recordatorio es para los cobros del mes. A una factura sin cobro se le manda la factura con su PDF: usa «Reenviar factura».' : ''),
          duration: 12000,
          className: 'whitespace-pre-line',
        });
      }

      const detalleExcluidos = (prevData.excluidos || [])
        .map(e => `  · ${e.razonSocial} (folio ${e.folio}) — ${e.motivo}`)
        .join('\n');
      const deuda = Number(prevData.deuda || 0).toLocaleString('es-CL');

      // Con pocos destinatarios se listan por nombre: es la única forma de estar
      // seguro de a quién le llega antes de apretar.
      const aQuienes = prevData.total <= 10
        ? '\n' + prevData.destinatarios.map(d => `  · ${d.razonSocial} (${d.correo})`).join('\n') + '\n'
        : '';

      // SIN PREGUNTA CUANDO HAY SELECCIÓN · 20-11-2026
      // Con filas marcadas a mano, el clic YA es la decisión: uno eligió a
      // quiénes. En vez del cuadro de «¿Continuar?» sale un aviso con 5
      // segundos para deshacer (en el aviso o en el mismo botón).
      // Sin selección el botón va a TODAS las vencidas del mes —pueden ser
      // decenas—, y ahí se sigue preguntando: ese fue el error de los 93.
      if (selectedFolios.length) {
        const SEGUNDOS = 5;
        const nombres = prevData.destinatarios.slice(0, 3).map(d => d.razonSocial).join(', ')
          + (prevData.total > 3 ? ` y ${prevData.total - 3} más` : '');
        const sale = await new Promise((resolve) => {
          let quedan = SEGUNDOS;
          setCuentaRecordatorio(quedan);
          const terminar = (enviar) => {
            clearInterval(intervalo);
            esperaRecordatorio.current = null;
            setCuentaRecordatorio(null);
            resolve(enviar);
          };
          const intervalo = setInterval(() => {
            quedan -= 1;
            if (quedan <= 0) terminar(true);
            else setCuentaRecordatorio(quedan);
          }, 1000);
          esperaRecordatorio.current = () => terminar(false);
          toast({
            title: `Recordatorio de pago a ${prevData.total} cliente(s) · $${deuda}`,
            description: `${nombres}.`
              + (prevData.totalExcluidos ? `\nQuedan fuera:\n${detalleExcluidos}` : '')
              + `\nSale en ${SEGUNDOS} segundos.`,
            duration: (SEGUNDOS + 1) * 1000,
            className: 'whitespace-pre-line',
            action: (
              <ToastAction altText="Deshacer el envío" onClick={() => esperaRecordatorio.current?.()}>
                Deshacer
              </ToastAction>
            ),
          });
        });
        if (!sale) {
          return toast({ title: 'Recordatorio cancelado', description: 'No se envió nada.' });
        }
      } else {
        const ok = window.confirm(
          `Se enviará el RECORDATORIO DE PAGO a ${prevData.total} cliente(s)`
            + (filtroPago === 'por_cobrar' ? ' que TODAVÍA ESTÁN EN PLAZO' : ' con la factura VENCIDA')
            + `:\n${aQuienes}` +
          `\nDeuda cubierta: $${deuda}\n` +
          `Los que ya pagaron NO reciben nada.\n\n` +
          (prevData.totalExcluidos
            ? `Quedan fuera ${prevData.totalExcluidos}:\n${detalleExcluidos}\n\n`
            : '') +
          `Este correo SÍ se manda de verdad a los clientes. ¿Continuar?`
        );
        if (!ok) return;
      }

      // El contador parte de cero con el total de ESTA tanda, no con lo que
      // haya quedado de la anterior.
      tipoEnvio.current = 'recordatorio';
      setProgresoRecordatorio({ activo: true, total: prevData.total, actual: 0, enviados: 0, fallidos: 0 });
      setIsEnviandoRecordatorios(true);
      const res = await apiDTE.enviarRecordatorios(folios);
      const data = await res.json();
      if (data.ok) {
        toast({ title: '📢 Recordatorios en camino', description: data.mensaje || `Enviando a ${prevData.total} cliente(s) en segundo plano.`, duration: 9000 });
      } else {
        setIsEnviandoRecordatorios(false);
        toast({ variant: 'destructive', title: 'No se pudo iniciar', description: data.error || 'Error.' });
      }
    } catch (e) {
      setIsEnviandoRecordatorios(false);
      toast({ variant: 'destructive', title: 'Error de conexión', description: e.message });
    } finally {
      preparandoRecordatorio.current = false;
    }
  };

  // ====================================================
  // ⚠️ AVISO DE SUSPENSIÓN · 09-12-2026
  // Mismo motor que el recordatorio, otro correo: avisa que si no paga HOY
  // (último plazo, 10-12-2026) el servicio quedará suspendido (Simple Pyme pidió
  // un aviso previo, más suave que «el servicio fue suspendido»). SOLO a vencidas (el
  // servidor vuelve a filtrar y deja fuera a quien ya pagó, pagó por Flow o
  // transfirió). Siempre pregunta antes: es un correo que no se puede retirar.
  // ====================================================
  const destinoSuspension = (() => {
    const sel = new Set(selectedFolios);
    const base = selectedFolios.length ? correosLog.filter(c => sel.has(String(c.folio))) : correosLog;
    const folios = base.filter(c => pagoDe(c).tipo === 'vencida').map(c => String(c.folio));
    return {
      folios,
      boton: folios.length
        ? (selectedFolios.length ? `A ${folios.length} de ${selectedFolios.length} marcada(s)` : `A ${folios.length} vencida(s)`)
        : (selectedFolios.length ? 'Ninguna marcada vencida' : 'Nada vencido'),
    };
  })();

  const enviarServicioSuspendido = async () => {
    if (preparandoRecordatorio.current) return;
    const folios = destinoSuspension.folios;
    if (!folios.length) return;
    preparandoRecordatorio.current = true;
    try {
      // Último plazo: SIEMPRE hoy, en hora de Chile (10-12-2026).
      const hoyCl = hoyISO();
      const fechaCorte = hoyCl;
      const prev = await apiDTE.previewRecordatorios(folios, 'suspension', fechaCorte);
      const prevData = await prev.json();
      if (!prevData.ok) {
        return toast({ variant: 'destructive', title: 'No se pudo calcular', description: prevData.error || 'Error al obtener destinatarios.' });
      }
      const detalleExcluidos = (prevData.excluidos || [])
        .map(e => `  · ${e.razonSocial} (folio ${e.folio}) — ${e.motivo}`)
        .join('\n');
      if (!prevData.total) {
        return toast({
          title: 'Nadie a quien avisar',
          description: detalleExcluidos ? `Ninguna puede recibir el aviso:\n${detalleExcluidos}` : 'No hay facturas vencidas impagas con correo.',
          duration: 12000, className: 'whitespace-pre-line',
        });
      }
      const deuda = Number(prevData.deuda || 0).toLocaleString('es-CL');
      const aQuienes = prevData.total <= 15
        ? '\n' + prevData.destinatarios.map(d => `  · ${d.razonSocial} — folio ${d.folio} (${d.correo})`).join('\n') + '\n'
        : '';
      const corteDia = prevData.fechaSuspension || fechaCorte;
      const corte = new Date(`${corteDia}T12:00:00`).toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' });
      const ok = window.confirm(
        `AVISO DE SUSPENSIÓN a ${prevData.total} cliente(s) con la factura VENCIDA:\n${aQuienes}`
        + `\nDeuda cubierta: $${deuda}\n`
        + (corteDia === hoyCl
          ? `ÚLTIMO PLAZO HOY: el correo les dice que si no pagan hoy, ${corte}, el servicio contable quedará suspendido.\n\n`
          : `El correo les dice que si no pagan a más tardar el ${corte}, el servicio contable quedará suspendido.\n\n`)
        + (prevData.totalExcluidos ? `Quedan fuera ${prevData.totalExcluidos}:\n${detalleExcluidos}\n\n` : '')
        + `Este correo SÍ se manda de verdad a los clientes. ¿Continuar?`
      );
      if (!ok) return;

      tipoEnvio.current = 'suspension';
      setProgresoRecordatorio({ activo: true, total: prevData.total, actual: 0, enviados: 0, fallidos: 0 });
      setIsEnviandoRecordatorios(true);
      const res = await apiDTE.enviarRecordatorios(folios, 'suspension', corteDia);
      const data = await res.json();
      if (data.ok) {
        toast({ title: 'Avisos de suspensión en camino', description: data.mensaje || `Enviando a ${prevData.total} cliente(s) en segundo plano.`, duration: 9000 });
      } else {
        setIsEnviandoRecordatorios(false);
        toast({ variant: 'destructive', title: 'No se pudo iniciar', description: data.error || 'Error.' });
      }
    } catch (e) {
      setIsEnviandoRecordatorios(false);
      toast({ variant: 'destructive', title: 'Error de conexión', description: e.message });
    } finally {
      preparandoRecordatorio.current = false;
    }
  };

  // Progreso en vivo mientras se envían los recordatorios.
  useEffect(() => {
    if (!isEnviandoRecordatorios) return;
    const interval = setInterval(async () => {
      try {
        const res = await apiDTE.getProgresoRecordatorios();
        if (!res.ok) return;
        const data = await res.json();
        setProgresoRecordatorio(data);
        if (data.finalizado || (!data.activo && data.total > 0 && data.actual >= data.total)) {
          setIsEnviandoRecordatorios(false);
          toast({ title: tipoEnvio.current === 'suspension' ? '✅ Avisos de suspensión enviados' : '✅ Recordatorios enviados', description: `Enviados: ${data.enviados} · Fallidos: ${data.fallidos}`, duration: 10000 });
          tipoEnvio.current = 'recordatorio';
        }
      } catch { /* silencioso: es solo el indicador de avance */ }
    }, 3000);
    return () => clearInterval(interval);
  }, [isEnviandoRecordatorios, user?.sessionId]);

  // Filtro por estado del COBRO. "Deben" son los que todavía no pagan, que es
  // exactamente a quienes va el recordatorio.
  const coincideFiltro = (c, id) => {
    if (id === 'todos') return true;
    if (id === 'correo') return ['fallido', 'omitido', 'pendiente'].includes(c.estado);
    if (id === 'sin_cobro') return !c.estadoPago;
    if (id === 'pagaron') return c.estadoPago === 'PAGADA';
    if (id === 'anuladas') return c.estadoPago === 'ANULADA';
    if (id === 'por_cobrar') return pagoDe(c).tipo === 'por_cobrar';
    if (id === 'vencidas') return pagoDe(c).tipo === 'vencida';
    if (id === 'deben') return c.estadoPago === 'PENDIENTE_PAGO' || c.estadoPago === 'PENDIENTE_RECIBO';
    return true;
  };

  // BUSCAR. Hasta ahora solo se podía marcar de a uno recorriendo la lista con
  // el ojo: con 169 filas, encontrar una empresa era desplazarse y leer.
  // Busca en razón social, RUT, folio y correo a la vez, porque uno tiene a
  // mano cualquiera de los cuatro según de dónde venga el dato.
  const coincideBusqueda = (c, texto) => {
    if (!texto) return true;
    const t = texto.toLowerCase().trim();
    // El RUT se compara sin puntos ni guion: en la planilla viene de una forma
    // y en la base de otra, y nadie debería tener que adivinar el formato.
    const soloNum = t.replace(/[.\-\s]/g, '');
    return (
      String(c.razonSocial || '').toLowerCase().includes(t) ||
      String(c.correo || '').toLowerCase().includes(t) ||
      String(c.folio || '').includes(soloNum) ||
      String(c.rut || '').replace(/[.\-\s]/g, '').toLowerCase().includes(soloNum)
    );
  };

  const CORREO_OK = /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/;
  const coincideExtra = (c) =>
    (!filtroEnvio || c.estado === filtroEnvio)
    && (!filtroMedio || (filtroMedio === 'sin' ? (c.estadoPago === 'PAGADA' && !c.medioPago) : c.medioPago === filtroMedio))
    && (!filtroPlan || (c.plan || 'Sin plan') === filtroPlan)
    && (!filtroResp || (c.responsable || 'Sin responsable') === filtroResp)
    && (!filtroCorreo || (filtroCorreo === 'sin'
      ? !String(c.correo || '').split(/[;,\s]+/).some((x) => CORREO_OK.test(x))
      : String(c.correo || '').split(/[;,\s]+/).some((x) => CORREO_OK.test(x))));

  // PRIMERO LO QUE FALTA · 30-11-2026. Felipe: «deberían aparecer las que
  // faltan, después las pagadas y todo lo demás». La lista iba solo por fecha y
  // las dos fallidas quedaban al fondo, debajo de 110 enviadas. Ahora se agrupa
  // por lo que pide cada fila, en el orden de la tarea; dentro de cada grupo, lo
  // más nuevo arriba.
  const GRUPO_FILA = [
    { id: 'correo',    titulo: 'Correo por enviar o con problema' },
    { id: 'vencida',   titulo: 'Vencidas' },
    { id: 'cobrar',    titulo: 'Por cobrar · en plazo' },
    { id: 'sin_cobro', titulo: 'Sin cobro asociado' },
    { id: 'pagada',    titulo: 'Pagadas' },
    { id: 'anulada',   titulo: 'Anuladas' },
  ];
  const grupoFila = (c) => {
    if (['fallido', 'omitido', 'pendiente'].includes(c.estado)) return 'correo';
    const t = pagoDe(c).tipo;
    if (t === 'vencida') return 'vencida';
    if (t === 'pagada') return 'pagada';
    if (t === 'anulada') return 'anulada';
    if (!t) return 'sin_cobro';
    return 'cobrar';                                  // por_cobrar, recibo, por_emitir
  };
  const ordenGrupo = Object.fromEntries(GRUPO_FILA.map((g, i) => [g.id, i]));

  const filas = useMemo(
    () => correosLog
      .filter(c => coincideFiltro(c, filtroPago) && coincideBusqueda(c, busqueda) && coincideExtra(c))
      .map((c) => ({ c, g: grupoFila(c) }))
      .sort((a, b) => (ordenGrupo[a.g] - ordenGrupo[b.g]) || (new Date(b.c.fecha || 0) - new Date(a.c.fecha || 0)))
      .map(({ c, g }) => ({ ...c, _grupo: g })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [correosLog, filtroPago, busqueda, filtroEnvio, filtroMedio, filtroPlan, filtroResp, filtroCorreo]
  );
  const tituloGrupo = Object.fromEntries(GRUPO_FILA.map((g) => [g.id, g.titulo]));
  const cuentaGrupo = useMemo(() => filas.reduce((m, c) => ({ ...m, [c._grupo]: (m[c._grupo] || 0) + 1 }), {}), [filas]);
  // Las opciones salen de lo que hay en el mes: un filtro sin resultados no se ofrece.
  const opcionesDe = (fn) => [...new Set(correosLog.map(fn))].sort((a, b) => String(a).localeCompare(String(b), 'es'));
  const planesVistos = useMemo(() => opcionesDe((c) => c.plan || 'Sin plan'), [correosLog]);
  const responsablesVistos = useMemo(() => opcionesDe((c) => c.responsable || 'Sin responsable'), [correosLog]);
  const mediosVistos = useMemo(() => opcionesDe((c) => c.medioPago).filter(Boolean), [correosLog]);
  const hayFiltrosExtra = !!(filtroEnvio || filtroMedio || filtroPlan || filtroResp || filtroCorreo || busqueda || filtroPago !== 'deben');

  const cuentaFiltro = (id) => correosLog.filter(c => coincideFiltro(c, id)).length;

  // Los contadores de arriba hablan del ENVÍO del correo y siguen al filtro:
  // con "Total: 169" fijo mientras la tabla muestra 93 no se entiende nada.
  const cuenta = (estado) => filas.filter(c => c.estado === estado).length;

  // Lo que falta cobrar de lo que se ve, con IVA, separado en plazo / vencido.
  // «Deuda a la vista» sumaba en neto las 103 recién emitidas como si fueran
  // deuda.
  const totales = filas.reduce((a, c) => {
    const p = pagoDe(c);
    if (p.tipo === 'por_cobrar') a.enPlazo += p.falta;
    if (p.tipo === 'vencida') a.vencido += p.falta;
    return a;
  }, { enPlazo: 0, vencido: 0 });

  // Al cambiar de filtro se limpia lo seleccionado: si no, quedarían marcados
  // folios que ya no se ven y el "enviar seleccionados" mandaría de más.
  //
  // Salvo en el primer render: ahí el filtro no cambió, solo se leyó de la URL,
  // y borrar acá tiraría al tacho la selección recién restaurada.
  const primerRender = useRef(true);
  useEffect(() => {
    if (primerRender.current) { primerRender.current = false; return; }
    setSelectedFolios([]);
  }, [filtroPago]);

  // ── REDISEÑO 20-11-2026 ─────────────────────────────────────────────────
  // «Está muy desordenado»: siete bloques del mismo peso, todo en mayúsculas
  // de 10 px, y nada decía por dónde empezar. El orden ahora es el de la tarea:
  //   ① entender (resumen + aviso)  ② filtrar (pestañas + filtros)
  //   ③ actuar (acciones masivas)   ④ la tabla.
  // Tres separaciones que NO se tocan, y que el diseño hace visibles:
  //   · envío ≠ pago (columnas y tarjetas distintas)
  //   · recordar pago ≠ reenviar factura (cajas distintas, cada una dice qué manda)
  //   · fuera del ciclo ≠ vencido (aviso ámbar aparte; el vencido va junto a las pestañas)
  const TONO = {
    emerald: { num: 'text-emerald-700', punto: 'bg-emerald-500', on: 'border-emerald-500 ring-2 ring-emerald-500/15' },
    red:     { num: 'text-red-600',     punto: 'bg-red-500',     on: 'border-red-500 ring-2 ring-red-500/15' },
    slate:   { num: 'text-slate-600',   punto: 'bg-slate-400',   on: 'border-slate-500 ring-2 ring-slate-500/15' },
    amber:   { num: 'text-amber-700',   punto: 'bg-amber-500',   on: 'border-amber-500 ring-2 ring-amber-500/15' },
  };
  const tarjetasEnvio = [
    { id: 'enviado', label: 'Enviados', tono: 'emerald' },
    { id: 'fallido', label: 'Fallidos', tono: 'red' },
    { id: 'omitido', label: 'Omitidos', tono: 'slate' },
    // Facturas emitidas a las que nunca se les mandó el correo: no son un
    // fallo, pero si no se cuentan pasan inadvertidas.
    ...(cuenta('pendiente') > 0 ? [{ id: 'pendiente', label: 'Sin enviar', tono: 'amber' }] : []),
  ];
  // En un notebook (≈ 650 px útiles) las 5 franjas de arriba se comían la
  // mitad de la pantalla y la tabla mostraba 4 filas. Los filtros finos van
  // plegados detrás de un botón «Filtros (n)» y se abren solos si hay alguno
  // puesto, para que un filtro activo nunca quede escondido.
  const [verFiltros, setVerFiltros] = useState(false);
  const nFiltrosFinos = [filtroEnvio, filtroMedio, filtroPlan, filtroResp, filtroCorreo].filter(Boolean).length;
  const filtrosAbiertos = verFiltros || nFiltrosFinos > 0;
  const nSel = selectedFolios.length;
  const ocupado = isEnviandoRecordatorios || isReenviandoMasivo || reenviandoFolio !== null;
  const SELECT = 'h-8 px-2.5 bg-white border border-[#efe8dd] rounded-lg text-[12px] text-slate-700 focus:outline-none focus:border-slate-400 cursor-pointer';

  return (
    <div className="h-full flex flex-col gap-2 animate-in fade-in duration-300">

      {/* ═══ ① RESUMEN + CONTROL DE ENVÍO ═══════════════════════════════════
          Una sola franja de 36 px: número grande y etiqueta al lado, no debajo. */}
      <div className="flex items-center justify-between gap-2 flex-wrap flex-shrink-0">
        {/* Las tarjetas de envío son clicables: filtran la tabla por ese estado. */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="h-9 rounded-lg border border-[#efe8dd] bg-white px-3 flex items-center gap-1.5">
            <span className="text-[17px] font-bold text-slate-800 tabular-nums">{filas.length}</span>
            <span className="text-[11.5px] text-slate-500">mostrando <span className="text-slate-400">de {correosLog.length}</span></span>
          </div>
          {tarjetasEnvio.map((x) => {
            const n = cuenta(x.id);
            const t = TONO[x.tono];
            const activo = filtroEnvio === x.id;
            return (
              <button key={x.id} type="button" onClick={() => setFiltro('envio', activo ? '' : x.id)}
                title={activo ? 'Quitar este filtro' : `Ver solo los ${x.label.toLowerCase()}`}
                className={`h-9 rounded-lg border bg-white px-3 flex items-center gap-1.5 transition-all hover:border-slate-300 ${activo ? t.on : 'border-[#efe8dd]'}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${t.punto}`} />
                <span className={`text-[17px] font-bold tabular-nums ${n > 0 ? t.num : 'text-slate-300'}`}>{n}</span>
                <span className="text-[11.5px] text-slate-500">{x.label.toLowerCase()}</span>
              </button>
            );
          })}
        </div>

        {/* Control de envío: un folio suelto, el mes de servicio y refrescar. */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1 bg-white border border-[#efe8dd] rounded-lg pl-3 pr-1 h-9">
            <span className="text-[11px] text-slate-500 whitespace-nowrap">Folio N.º</span>
            <Input
              value={manualFolio}
              onChange={(e) => setManualFolio(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder="1145"
              className="h-7 w-20 bg-transparent border-0 text-xs font-mono font-semibold text-slate-800 focus:ring-0 shadow-none"
            />
            <Button
              onClick={() => reenviarCorreo(manualFolio, null)}
              disabled={!manualFolio || reenviandoFolio !== null}
              title="Envía el correo de la factura de ese folio"
              className="h-7 px-3 bg-[#199b4d] hover:bg-[#158a43] text-white text-[11px] font-semibold rounded-md"
            >
              {reenviandoFolio === manualFolio ? <Loader2 size={13} className="animate-spin" /> : 'Enviar'}
            </Button>
          </div>
          {/* Es el MES DEL SERVICIO, no el del envío: las facturas de septiembre
              que se emiten en octubre salen en «septiembre». Desplegable y no
              <input type="month">: vacío, el input pinta una máscara que parece
              un campo roto. */}
          {/* 20-11-2026: decía «Servicio · mes en cobro» sin decir CUÁL, y ese
              mes volvía a salir más abajo («Servicio de noviembre»), con
              «Servicio de» repetido 13 veces. Ahora «Servicio» es la etiqueta
              de la caja, los meses van agrupados por año y el que se está
              cobrando lleva la marca «· en cobro». */}
          <label className="flex items-center gap-1 bg-white border border-[#efe8dd] rounded-lg pl-3 pr-1 h-9 focus-within:border-slate-400"
            title="Mes del servicio facturado (no la fecha de emisión ni de envío).">
            <span className="text-[11px] text-slate-500">Servicio</span>
            <select
              value={periodo || mesEnCobro || ''}
              onChange={(e) => setPeriodo(e.target.value)}
              className="h-7 pl-1 pr-1 bg-transparent text-[12px] font-semibold text-slate-800 focus:outline-none cursor-pointer"
            >
              {/* Solo mientras no se sabe cuál es el mes en cobro (cargando o sin datos). */}
              {!periodo && !mesEnCobro && <option value="">Mes en cobro</option>}
              {/* Map y no objeto: un objeto ordena solas las llaves que
                  parecen número («2025» antes que «2026») y el año viejo
                  quedaba arriba. El Map respeta el orden: más nuevo primero. */}
              {[...mesesDisponibles.reduce((acc, m) => {
                const anio = m.valor.slice(0, 4);
                if (!acc.has(anio)) acc.set(anio, []);
                acc.get(anio).push(m);
                return acc;
              }, new Map())].map(([anio, meses]) => (
                <optgroup key={anio} label={anio}>
                  {meses.map(m => (
                    <option key={m.valor} value={m.valor}>
                      {m.mes}{m.valor === mesEnCobro ? ' · en cobro' : ''}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <Button
            onClick={() => cargarCorreosLog(periodo)}
            disabled={isLoadingCorreos}
            title="Volver a leer el registro de correos"
            className="h-9 px-3 bg-white hover:bg-slate-50 border border-[#efe8dd] text-slate-600 text-[12px] font-medium rounded-lg inline-flex items-center gap-1.5"
          >
            {isLoadingCorreos ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Refrescar
          </Button>
        </div>
      </div>

      {/* ═══ AVISO · facturas fuera del ciclo de cobro ══════════════════════
          No es «vencido»: es plata facturada SIN cobro que la siga (casi
          siempre una segunda factura al mismo cliente en el mismo mes). Es una
          revisión contable pendiente, por eso va en ámbar y plegada, con el
          detalle a mano. Aparece solo cuando hay algo que avisar. */}
      {sinCobroGlobal?.total > 0 && (
        <details className="group flex-shrink-0 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-1.5">
          {/* Una línea. La explicación, que es para quien no conoce el aviso,
              va dentro del desplegable y en el tooltip. */}
          <summary className="cursor-pointer list-none flex items-center gap-2 min-w-0"
            title="Emitidas en los últimos 6 meses sin cobro que las siga. Revisar si se cobran aparte o se anulan con nota de crédito.">
            <AlertTriangle size={14} className="text-amber-600 flex-shrink-0" />
            <p className="text-[12px] text-amber-900 truncate min-w-0">
              <span className="font-bold">{sinCobroGlobal.total} factura{sinCobroGlobal.total === 1 ? '' : 's'} fuera del ciclo de cobro</span>
              <span className="mx-1.5 text-amber-300">·</span>
              <span className="font-bold tabular-nums">{clp(sinCobroGlobal.monto)}</span>
              <span className="hidden 2xl:inline text-amber-800/70"> — sin cobro que las siga; se cobran aparte o se anulan con nota de crédito</span>
            </p>
            <span className="ml-auto text-[11px] font-semibold text-amber-700 whitespace-nowrap">
              <span className="group-open:hidden">Ver detalle ▾</span>
              <span className="hidden group-open:inline">Ocultar ▴</span>
            </span>
          </summary>
          <p className="text-[11px] text-amber-800/80 mt-1.5">
            Emitidas en los últimos 6 meses sin cobro que las siga. Revisar si se cobran aparte o se anulan con nota de crédito.
          </p>
          <div className="mt-1.5 max-h-40 overflow-y-auto custom-scrollbar">
            <table className="w-full text-[11px] text-slate-600">
              <thead className="text-slate-400 uppercase tracking-wider text-[9.5px]">
                <tr><th className="text-left py-1">Folio</th><th className="text-left">Emitida</th><th className="text-left">Empresa</th>
                    <th className="text-right">Total c/IVA</th><th className="text-left pl-3">Qué es</th></tr>
              </thead>
              <tbody>
                {(sinCobroGlobal.facturas || []).map(x => (
                  <tr key={`${x.tipoDte}-${x.folio}`} className="border-t border-amber-100">
                    <td className="py-1 font-mono">{x.folio}</td>
                    <td>{x.fechaEmision ? new Date(`${String(x.fechaEmision).slice(0, 10)}T12:00:00`).toLocaleDateString('es-CL') : '—'}</td>
                    <td className="truncate max-w-[260px]">{x.razonSocial}</td>
                    <td className="text-right tabular-nums">{clp(x.montoTotal)}</td>
                    <td className="pl-3 text-slate-500">{x.esExtra ? 'Otra factura del mismo mes' : 'Sin cobro ese mes'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      {/* ═══ ② CLASIFICACIÓN + FILTROS ══════════════════════════════════════
          Pestañas por estado del PAGO arriba; búsqueda y filtros finos abajo,
          en la misma tarjeta, porque las dos cosas acotan la misma tabla. */}
      <div className="flex-shrink-0 rounded-xl border border-[#efe8dd] bg-white">
        {/* overflow-y-hidden: con solo overflow-x-auto el -mb-px del
            subrayado sacaba una barra de desplazamiento vertical fantasma. */}
        <div className="flex items-center gap-0.5 overflow-x-auto overflow-y-hidden border-b border-[#efe8dd] px-1.5">
          {FILTROS.map(f => {
            const on = filtroPago === f.id;
            const n = cuentaFiltro(f.id);
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setFiltroPago(f.id)}
                className={`px-2.5 py-2 -mb-px border-b-2 text-[12px] whitespace-nowrap transition-colors inline-flex items-center gap-1.5 ${
                  on ? 'border-[#199b4d] text-slate-900 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                {f.label}
                <span className={`px-1.5 min-w-[20px] text-center rounded-full text-[10px] tabular-nums ${
                  on ? 'bg-[#199b4d] text-white' : n ? 'bg-slate-100 text-slate-600' : 'bg-slate-50 text-slate-300'
                }`}>{n}</span>
              </button>
            );
          })}
        </div>

        <div className="px-3 py-2 flex flex-col gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            {/* Lo que falta cobrar de lo que se ve, con IVA, en plazo / vencido. */}
            {(totales.enPlazo > 0 || totales.vencido > 0) && (
              <div className="flex items-center gap-3 text-[12px] text-slate-500 mr-1" title="Lo que falta cobrar de las filas que se ven, con IVA">
                {totales.vencido > 0 && <span>Vencido <b className="text-red-600 tabular-nums">{clp(totales.vencido)}</b></span>}
                {totales.enPlazo > 0 && <span>Por cobrar <b className="text-sky-700 tabular-nums">{clp(totales.enPlazo)}</b></span>}
                <span className="text-[10.5px] text-slate-400">c/IVA</span>
              </div>
            )}
            {/* BUSCADOR: nombre, RUT, folio y correo a la vez. */}
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
              <input
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder="Buscar por empresa, RUT, folio o correo…"
                className="w-full h-8 bg-slate-50 border border-[#efe8dd] rounded-lg pl-8 pr-7 text-[12px] text-slate-900 outline-none focus:border-[#199b4d] focus:bg-white placeholder:text-slate-400"
              />
              {busqueda && (
                <button onClick={() => setBusqueda('')} title="Limpiar"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-red-500">
                  <X size={13} />
                </button>
              )}
            </div>
            {/* FILTROS FINOS, plegados. El número dice cuántos hay puestos. */}
            <button
              type="button"
              onClick={() => setVerFiltros(v => !v)}
              title={nFiltrosFinos > 0 ? 'Hay filtros puestos: «Limpiar filtros» para cerrarlos' : 'Filtrar por envío, medio de pago, plan, responsable o correo'}
              className={`h-8 px-3 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors ${
                filtrosAbiertos ? 'bg-slate-100 border-slate-300 text-slate-800' : 'bg-white border-[#efe8dd] text-slate-600 hover:bg-slate-50'
              }`}
            >
              <SlidersHorizontal size={13} /> Filtros
              {nFiltrosFinos > 0 && <span className="px-1.5 rounded-full bg-[#199b4d] text-white text-[10px] tabular-nums">{nFiltrosFinos}</span>}
            </button>
            {hayFiltrosExtra && (
              <button type="button" onClick={limpiarFiltros}
                className="text-[12px] text-slate-500 hover:text-slate-900 inline-flex items-center gap-1">
                <X size={12} /> Limpiar
              </button>
            )}
            {/* CARGAR LA PLANILLA DEL MES */}
            <input ref={archivoRef} type="file" accept=".xlsx,.xls,.csv" className="hidden"
              onChange={(e) => cargarPlanillaCobranza(e.target.files?.[0])} />
            <Button
              onClick={() => archivoRef.current?.click()}
              disabled={conciliando}
              title="Cargar la planilla de cobranza del mes: los que vienen en ella deben, el resto ya pagó"
              className="ml-auto h-8 px-3 bg-white hover:bg-slate-50 border border-[#efe8dd] text-slate-600 text-[12px] font-medium rounded-lg inline-flex items-center gap-1.5"
            >
              {conciliando ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />} Cargar planilla
            </Button>
          </div>

          {/* FILTROS FINOS: las opciones salen de lo que hay en el mes. */}
          {filtrosAbiertos && <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] text-slate-400 mr-0.5">Filtrar por</span>
            <select value={filtroEnvio} onChange={(e) => setFiltro('envio', e.target.value)} className={SELECT}>
              <option value="">Envío: todos</option>
              <option value="enviado">Enviados</option>
              <option value="fallido">Fallidos</option>
              <option value="omitido">Omitidos</option>
              <option value="pendiente">Sin enviar</option>
            </select>
            <select value={filtroMedio} onChange={(e) => setFiltro('medio', e.target.value)} className={SELECT}>
              <option value="">Medio de pago: todos</option>
              {mediosVistos.map((m) => <option key={m} value={m}>{NOMBRE_MEDIO[m] || m}</option>)}
              <option value="sin">Pagadas sin medio registrado</option>
            </select>
            <select value={filtroPlan} onChange={(e) => setFiltro('plan', e.target.value)} className={`${SELECT} max-w-[200px]`}>
              <option value="">Plan: todos</option>
              {planesVistos.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            <select value={filtroResp} onChange={(e) => setFiltro('resp', e.target.value)} className={`${SELECT} max-w-[200px]`}>
              <option value="">Responsable: todos</option>
              {responsablesVistos.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
            <select value={filtroCorreo} onChange={(e) => setFiltro('correo', e.target.value)} className={SELECT}>
              <option value="">Correo: todos</option>
              <option value="con">Con correo válido</option>
              <option value="sin">Sin correo válido</option>
            </select>
          </div>}
        </div>
      </div>

      {/* Resultado de cruzar la planilla. No cambia nada por sí solo. */}
      {conciliacion && (
        <div className="flex-shrink-0 bg-white border border-blue-500/30 rounded-xl px-4 py-2.5">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="min-w-0">
              <p className="text-[11px] font-bold text-blue-700 flex items-center gap-1.5">
                <FileSpreadsheet size={13} /> {conciliacion.archivo}
              </p>
              <p className="text-[12px] text-slate-600 mt-1">
                <b>{conciliacion.deben.length}</b> de la planilla quedaron seleccionados y siguen debiendo.
                {conciliacion.aMarcarPagado.length > 0 && <>
                  {' '}Los otros <b className="text-emerald-700">{conciliacion.aMarcarPagado.length}</b> pendientes
                  {' '}se darían por pagados.
                </>}
              </p>
              {conciliacion.sinCobro.length > 0 && (
                <details className="mt-1.5">
                  <summary className="text-[11px] font-bold text-amber-700 cursor-pointer">
                    {conciliacion.sinCobro.length} de la planilla NO tienen cobro este mes — revísalos
                  </summary>
                  <ul className="mt-1 text-[11px] text-slate-500 space-y-0.5 max-h-28 overflow-y-auto">
                    {conciliacion.sinCobro.map(x => (
                      <li key={x.rut}>· {x.rut} {x.nombre && `— ${x.nombre}`}</li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {conciliacion.aMarcarPagado.length > 0 && (
                <Button
                  onClick={conciliarMes}
                  disabled={conciliando}
                  className="h-8 px-4 bg-emerald-600 hover:bg-emerald-500 text-white text-[12px] font-semibold rounded-lg inline-flex items-center gap-1.5"
                >
                  {conciliando ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle2 size={12} />}
                  Marcar {conciliacion.aMarcarPagado.length} como pagados
                </Button>
              )}
              <button onClick={() => setConciliacion(null)} className="text-slate-400 hover:text-red-500"><X size={16} /></button>
            </div>
          </div>
        </div>
      )}

      {/* ═══ ③ ACCIONES MASIVAS ═════════════════════════════════════════════
          LOS DOS BOTONES MANDAN CORREOS DISTINTOS. Cada uno vive en su caja y
          la caja dice QUÉ manda; el botón dice A QUIÉNES. Con selección, la
          franja se tiñe para que se note que hay algo listo para mandar. */}
      <div className={`flex-shrink-0 rounded-xl border px-3 py-1.5 flex items-center gap-2 flex-wrap transition-colors ${
        nSel ? 'bg-emerald-50/60 border-emerald-200' : 'bg-white border-[#efe8dd]'
      }`}>
        {/* Una línea: cuántas hay marcadas y los dos atajos de selección. */}
        <p className="text-[12.5px] flex items-center gap-2 flex-wrap">
          <span className="font-semibold text-slate-800">
            {nSel
              ? <><span className="text-[#199b4d] tabular-nums">{nSel}</span> seleccionada{nSel === 1 ? '' : 's'}</>
              : 'Ninguna seleccionada'}
          </span>
          <span className="text-slate-300">·</span>
          <button onClick={seleccionarPendientes} className="text-orange-600 hover:underline underline-offset-2">Seleccionar las que faltan</button>
          {nSel > 0 && <>
            <span className="text-slate-300">·</span>
            <button onClick={limpiarSeleccion} className="text-slate-500 hover:text-slate-800 hover:underline underline-offset-2">Limpiar</button>
          </>}
        </p>

        <div className="ml-auto flex items-center gap-2 flex-wrap">
          {/* RECORDAR PAGO: aviso de cobro, sin factura. Sin selección va a las
              vencidas del mes (o a las en plazo si esa es la pestaña abierta).
              Título y explicación en una línea; la explicación cae en
              pantallas angostas y queda en el tooltip del botón. */}
          <div className="flex items-center gap-2.5 rounded-lg border border-amber-200 bg-white pl-3 pr-1 py-1">
            <p className="text-[12px] leading-tight whitespace-nowrap">
              <span className="font-semibold text-amber-800 inline-flex items-center gap-1.5"><Mail size={13} /> {destinoRecordatorio.titulo}</span>
              <span className="hidden xl:inline text-slate-500"> · aviso sin factura</span>
            </p>
            <Button
              onClick={enviarRecordatoriosPago}
              disabled={cuentaRecordatorio === null && (ocupado || destinoRecordatorio.folios.length === 0 || destinoRecordatorio.aptas === 0)}
              title={cuentaRecordatorio !== null ? 'Cancelar el envío: todavía no sale nada' : nSel
                ? (destinoRecordatorio.aptas === 0
                  ? (destinoRecordatorio.sinCobro
                    ? 'Las marcadas no tienen cobro del mes, así que no hay recordatorio. Para mandarles la factura con su PDF usa «Reenviar factura».'
                    : 'Ninguna de las marcadas está impaga.')
                  : `Manda un correo de COBRO ("recuerda pagar") a ${destinoRecordatorio.aptas} de las ${nSel} seleccionada(s) (las impagas con cobro). No adjunta la factura.`)
                : filtroPago === 'por_cobrar'
                  ? 'Aviso de pago a las facturas que TODAVÍA ESTÁN EN PLAZO. No adjunta la factura.'
                  : 'Recordatorio de pago a las facturas VENCIDAS de este mes de servicio. No adjunta la factura.'}
              className="h-7 px-3 bg-amber-500 hover:bg-amber-600 text-white text-[12px] font-semibold rounded-md inline-flex items-center gap-1.5"
            >
              {cuentaRecordatorio !== null
                ? <><X size={13} /> Deshacer ({cuentaRecordatorio})</>
                : isEnviandoRecordatorios && tipoEnvio.current !== 'suspension'
                ? <><Loader2 size={13} className="animate-spin" />{progresoRecordatorio?.total ? ` ${progresoRecordatorio.actual}/${progresoRecordatorio.total}` : ' Enviando…'}</>
                : destinoRecordatorio.boton}
            </Button>
          </div>

          {/* AVISO DE SUSPENSIÓN (09-12-2026): «último plazo hoy, si no se suspende»,
              solo a las VENCIDAS (de lo marcado o, sin selección, del mes que
              se mira). Siempre pregunta antes de enviar. */}
          <div className="flex items-center gap-2.5 rounded-lg border border-red-200 bg-white pl-3 pr-1 py-1">
            <p className="text-[12px] leading-tight whitespace-nowrap">
              <span className="font-semibold text-red-700 inline-flex items-center gap-1.5"><Ban size={13} /> Aviso de suspensión</span>
            </p>
            <span className="hidden xl:inline text-[12px] text-slate-500 whitespace-nowrap">· último plazo hoy</span>
            <Button
              onClick={enviarServicioSuspendido}
              disabled={ocupado || cuentaRecordatorio !== null || destinoSuspension.folios.length === 0}
              title={destinoSuspension.folios.length
                ? `Avisa a ${destinoSuspension.folios.length} cliente(s) con la factura VENCIDA que, si no pagan hoy (último plazo), su servicio contable quedará suspendido. Pregunta antes de enviar. No adjunta la factura.`
                : 'No hay facturas vencidas impagas en lo que estás mirando o marcaste.'}
              className="h-7 px-3 bg-red-600 hover:bg-red-700 text-white text-[12px] font-semibold rounded-md inline-flex items-center gap-1.5"
            >
              {isEnviandoRecordatorios && tipoEnvio.current === 'suspension'
                ? <><Loader2 size={13} className="animate-spin" />{progresoRecordatorio?.total ? ` ${progresoRecordatorio.actual}/${progresoRecordatorio.total}` : ' Enviando…'}</>
                : destinoSuspension.boton}
            </Button>
          </div>

          {/* REENVIAR FACTURA: la MISMA factura otra vez, con su PDF. Solo a
              lo seleccionado. */}
          <div className="flex items-center gap-2.5 rounded-lg border border-emerald-200 bg-white pl-3 pr-1 py-1">
            <p className="text-[12px] leading-tight whitespace-nowrap">
              <span className="font-semibold text-emerald-800 inline-flex items-center gap-1.5"><Send size={13} /> Reenviar factura</span>
              <span className="hidden xl:inline text-slate-500"> · con su PDF</span>
            </p>
            <Button
              onClick={reenviarSeleccionados}
              disabled={nSel === 0 || isReenviandoMasivo || reenviandoFolio !== null}
              title="Vuelve a mandar la MISMA factura (con su PDF adjunto) a los seleccionados. Útil si el correo falló o el cliente dice que no le llegó."
              className="h-7 px-3 bg-[#199b4d] hover:bg-[#158a43] text-white text-[12px] font-semibold rounded-md inline-flex items-center gap-1.5"
            >
              {isReenviandoMasivo ? <Loader2 size={13} className="animate-spin" /> : null}
              {nSel ? `A ${nSel} seleccionada(s)` : 'Selecciona facturas'}
            </Button>
          </div>
        </div>
      </div>

      {/* ═══ ④ TABLA ════════════════════════════════════════════════════════ */}
      <div className="flex-1 min-h-[200px] overflow-auto custom-scrollbar rounded-xl border border-[#efe8dd] bg-white">
        {isLoadingCorreos && correosLog.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-slate-400 gap-2 py-16">
            <Loader2 size={28} className="animate-spin opacity-60" />
            <p className="text-[12px]">Cargando registro…</p>
          </div>
        ) : filas.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-slate-400 gap-2 py-16">
            <Mail size={32} className="opacity-40" />
            <p className="text-[12px]">
              {correosLog.length === 0 ? 'Aún no hay correos registrados' : 'Ninguna factura con ese filtro'}
            </p>
            {hayFiltrosExtra && correosLog.length > 0 && (
              <button type="button" onClick={limpiarFiltros} className="text-[12px] text-[#199b4d] hover:underline">Limpiar filtros</button>
            )}
          </div>
        ) : (
          <table className="w-full text-left whitespace-nowrap border-collapse">
            <thead className="bg-[#faf7f2] sticky top-0 z-10">
              <tr className="text-slate-500 font-semibold uppercase tracking-wider text-[10px] border-b border-[#efe8dd]">
                <th className="pl-4 pr-2 py-2.5 w-8">
                  <input
                    type="checkbox"
                    className="accent-[#199b4d] cursor-pointer align-middle"
                    checked={filas.length > 0 && nSel === filas.length}
                    onChange={(e) => setSelectedFolios(e.target.checked ? filas.map(c => String(c.folio)) : [])}
                    title="Seleccionar todos los visibles"
                  />
                </th>
                <th className="px-3 py-2.5" title="Cuándo se mandó (o se intentó mandar) el correo, hora de Chile">Enviado</th>
                <th className="px-3 py-2.5">Folio</th>
                <th className="px-3 py-2.5" title="Mes del servicio que cobra la factura">Servicio</th>
                <th className="px-3 py-2.5 min-w-[160px]">Razón social</th>
                <th className="px-3 py-2.5 min-w-[150px]">Correo</th>
                <th className="px-3 py-2.5 text-center">Envío</th>
                <th className="px-3 py-2.5 text-center" title="Con IVA: lo que transfiere el cliente">Pago <span className="normal-case font-normal text-slate-400">c/IVA</span></th>
                <th className="px-3 py-2.5 min-w-[150px]">Detalle</th>
                <th className="px-3 py-2.5 pr-4 text-right sticky right-0 z-20 bg-[#faf7f2] shadow-[-8px_0_8px_-8px_rgba(0,0,0,0.12)]">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f3ede4]">
              {filas.map((c, i) => {
                const marcada = selectedFolios.includes(String(c.folio));
                const f = c.fecha ? new Date(c.fecha) : null;
                // Separador al empezar cada grupo (30-11-2026).
                const nuevoGrupo = i === 0 || filas[i - 1]._grupo !== c._grupo;
                return (
                  <Fragment key={`${c.folio}-${i}`}>
                  {nuevoGrupo && (
                    <tr className="bg-[#faf7f2]">
                      <td colSpan={10} className="px-4 py-1.5 text-[11px] font-semibold text-slate-600">
                        {tituloGrupo[c._grupo]} <span className="font-normal text-slate-400 tabular-nums">· {cuentaGrupo[c._grupo] || 0}</span>
                      </td>
                    </tr>
                  )}
                  <tr className={`text-[12px] transition-colors ${marcada ? 'bg-emerald-50/70 hover:bg-emerald-50' : 'hover:bg-slate-50/80'}`}>
                    <td className="pl-4 pr-2 py-2">
                      <input
                        type="checkbox"
                        className="accent-[#199b4d] cursor-pointer align-middle"
                        checked={marcada}
                        onChange={() => toggleFolio(c.folio)}
                      />
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {f ? <>
                        <span className="text-slate-700">{f.toLocaleDateString('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric' })}</span>
                        <span className="text-slate-400 ml-1.5 text-[11px]">{f.toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit' })}</span>
                      </> : <span className="text-slate-300">—</span>}
                    </td>
                    <td className="px-3 py-2 font-mono font-semibold text-blue-700">{c.folio || '—'}</td>
                    <td className="px-3 py-2 text-slate-600">{mesServicio(c.periodoCobro) || <span className="text-slate-300">—</span>}</td>
                    <td className="px-3 py-2 font-semibold text-slate-800 truncate max-w-[210px]" title={c.razonSocial || ''}>{c.razonSocial || '—'}</td>
                    {/* En minúsculas: los correos vienen en mayúsculas de la
                        ficha y así se leen mejor (el buzón no distingue). */}
                    <td className="px-3 py-2 text-slate-600 lowercase truncate max-w-[190px]" title={c.correo || ''}>{c.correo || '—'}</td>
                    <td className="px-3 py-2 text-center">
                      {c.estado === 'enviado' && <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 font-semibold text-[10.5px] border border-emerald-500/20 inline-flex items-center gap-1"><CheckCircle2 size={11} /> Enviado</span>}
                      {c.estado === 'fallido' && <span className="px-2 py-0.5 rounded-full bg-red-500/10 text-red-600 font-semibold text-[10.5px] border border-red-500/20 inline-flex items-center gap-1"><AlertCircle size={11} /> Fallido</span>}
                      {c.estado === 'omitido' && <span className="px-2 py-0.5 rounded-full bg-slate-500/10 text-slate-500 font-semibold text-[10.5px] border border-slate-400/20">Omitido</span>}
                      {/* Factura emitida a la que nunca se le mandó el correo: no
                          es un envío fallido —no hubo intento— pero el cliente
                          igual se quedó sin su factura. */}
                      {c.estado === 'pendiente' && <span className="px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-700 font-semibold text-[10.5px] border border-amber-500/20 inline-flex items-center gap-1"><AlertCircle size={11} /> Sin enviar</span>}
                      {!['enviado', 'fallido', 'omitido', 'pendiente'].includes(c.estado) && <span className="text-slate-400 text-[11px]">{c.estado}</span>}
                    </td>
                    <td className="px-3 py-2 text-center">
                      {c.estadoPago ? (() => {
                        const p = pagoDe(c);
                        const est = ESTILO_PAGO[p.tipo] || ESTILO_PAGO.por_cobrar;
                        // En plazo o vencida se dice cuánto FALTA; pagada o
                        // anulada, el total de la factura.
                        const monto = (p.tipo === 'por_cobrar' || p.tipo === 'vencida') ? p.falta : p.bruto;
                        return (
                          <span className={`px-2 py-0.5 rounded-full font-semibold text-[10.5px] border inline-flex items-center gap-1 ${est.c}`}
                                title={c.fechaVencimiento ? `Vence el ${new Date(`${c.fechaVencimiento}T12:00:00`).toLocaleDateString('es-CL')}` : undefined}>
                            {est.label}
                            {monto > 0 && p.tipo !== 'anulada' && <span className="tabular-nums font-bold">{clp(monto)}</span>}
                          </span>
                        );
                      })() : Number(c.montoFactura) > 0 ? (
                        // Sin cobro: el total de la FACTURA, sacado del documento emitido (30-11-2026).
                        <span className="px-2 py-0.5 rounded-full font-semibold text-[10.5px] border inline-flex items-center gap-1 text-slate-600 bg-slate-500/5 border-slate-300"
                              title="Esta factura no tiene cobro del mes: nadie la persigue. Monto total de la factura (con IVA), según el documento emitido.">
                          Sin cobro <span className="tabular-nums font-bold">{clp(c.montoFactura)}</span>
                        </span>
                      ) : (
                        <span className="text-slate-400 text-[11px]">Sin cobro</span>
                      )}
                    </td>
                    {/* Dos líneas como máximo: un error largo estiraba la fila
                        al triple. El texto completo queda en el tooltip. */}
                    <td className="px-3 py-2 text-[11.5px] text-slate-500 whitespace-normal max-w-[240px]" title={c.motivo || ''}>
                      {c.motivo
                        ? <span className="line-clamp-2">{c.motivo}</span>
                        : (c.estado === 'enviado' ? <span className="text-emerald-700/80">✓ Entregado al cliente</span> : '—')}
                    </td>
                    <td className={`px-3 py-2 pr-4 text-right sticky right-0 shadow-[-8px_0_8px_-8px_rgba(0,0,0,0.12)] ${marcada ? "bg-[#effaf3]" : "bg-white"}`}>
                      <div className="inline-flex items-center justify-end gap-1.5">
                      {/* Misma condición que en Cobro del Mes: solo lo emitido
                          que todavía se debe. Sin cobro no hay qué pagar. */}
                      {c.cobroId && ['PENDIENTE_PAGO', 'PENDIENTE_RECIBO'].includes(c.estadoPago) && (
                        <Button
                          onClick={() => setPagarDe({ id: c.cobroId, folio: c.folio, razonSocial: c.razonSocial, falta: pagoDe(c).falta })}
                          title="Registrar el pago de esta factura, igual que en Cobro del Mes"
                          className="h-7 px-2.5 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 text-[11px] font-semibold rounded-md inline-flex items-center gap-1"
                        >
                          <CheckCircle2 size={12} /> Marcar pagada
                        </Button>
                      )}
                      <Button
                        onClick={() => reenviarCorreo(c.folio, {
                          ...(c.datos || {}),
                          razonSocial: c.razonSocial || c.datos?.razonSocial,
                          rut: c.rut || c.datos?.rut,
                          correo: c.correo || c.datos?.correo,
                        })}
                        disabled={!c.folio || reenviandoFolio !== null}
                        title="Reenviar la factura de esta fila, con su PDF"
                        className="h-7 px-2.5 bg-white hover:bg-blue-50 border border-blue-200 text-blue-700 text-[11px] font-semibold rounded-md inline-flex items-center gap-1"
                      >
                        {reenviandoFolio === String(c.folio) ? <Loader2 size={12} className="animate-spin" /> : <><Mail size={12} /> {c.estado === 'enviado' ? 'Reenviar' : 'Enviar'}</>}
                      </Button>
                      </div>
                    </td>
                  </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {pagarDe && (
        <RegistrarPagoCobro
          key={pagarDe.id}
          cobro={pagarDe}
          sessionId={user.sessionId}
          onListo={() => {
            // La fila sale de «Por pagar»: si quedara marcada, el próximo envío
            // masivo la incluiría sin que se vea.
            setSelectedFolios((prev) => prev.filter((f) => f !== String(pagarDe.folio)));
            cargarCorreosLog(periodo);
          }}
          onCerrar={() => setPagarDe(null)} />
      )}
    </div>
  );
};

export default CorreoMasivo;
