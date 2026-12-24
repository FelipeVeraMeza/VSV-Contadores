import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { useSearchParams , Navigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { LayoutList, BarChart3, Building2, ChevronDown, Search, CheckCircle2, UserPlus, Download, Upload } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';

import { useBunkerData } from './crm/crmData';
import { updateClienteApi, eliminarEmpresaApi, registrarPagoClienteApi } from '@/services/crmService';
import { getCatalogosApi } from '@/services/personaService';
import CrmImportModal from './crm/modals/CrmImportModal';
import ImportarProspectosModal from './crm/modals/ImportarProspectosModal';
import CrmErrorBoundary from './crm/CrmErrorBoundary';
import CrmTableList from './crm/views/CrmTableList';
import CrmAnalytics from './crm/modals/CrmAnalytics';
import ClientDetailDrawer from './crm/modals/ClientDetailDrawer';
import FichaClienteLectura from './crm/modals/FichaClienteLectura';
import InteraccionesPanel from './crm/views/InteraccionesPanel';
import CrearClienteModal from './crm/modals/CrearClienteModal';
import CrearEmpresaModal from './crm/modals/CrearEmpresaModal';
import ProspectosPanel from './crm/prospectos/ProspectosPanel';
import CatalogoPanel from './crm/views/CatalogoPanel';
import CrmDashboard from './crm/views/CrmDashboard';
import ContratosContabilidad from './contratos/ContratosContabilidad';

import { useAuth } from '@/hooks/useAuth';
import { anotarClienteReciente } from '@/hooks/usePreferenciasInicio';
import { useEmpresaDeArriba } from '@/hooks/useEmpresaDeArriba';
import AvisoEmpresaDeArriba from '@/components/ui/AvisoEmpresaDeArriba';
import { estadoF29 } from '@/lib/f29Periodo';

const cleanStr = (str) => {
  if (!str) return '';
  return String(str).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
};

const TITULOS = {
  dashboard: 'Dashboard CRM',
  list: 'Clientes',
  prospectos: 'Prospectos',
  interacciones: 'Interacciones',
  analytics: 'Métricas',
};

const isEmptyField = (val) => {
    if (!val) return true;
    const strVal = String(val).trim().toUpperCase();
    return strVal === '' || strVal === 'SIN_DATO' || strVal === 'SIN REGISTRO';
};

// Una empresa fue "creada por un usuario" cuando su creador es un Cliente
// (no el administrador de la organización). Se basa en el ROL del creador.
const esCreadaPorUsuario = (c) => c.usuarioCreadorRol === 'Cliente';

// --- Reglas de negocio definidas con jefatura ---
// Requisito mínimo para ser ACTIVO: tener al menos un servicio contratado activo.
const tieneServicioActivo = (c) =>
    Array.isArray(c.servicios) && c.servicios.some(s => String(s.estado).toLowerCase() === 'activo');
const tuvoServicios = (c) => Array.isArray(c.servicios) && c.servicios.length > 0;

// Clasificación de negocio. La tabla solo tiene DOS pestañas ("Activos" y
// "De baja"), así que este resultado solo puede ser uno de esos dos valores:
// cualquier otro deja al cliente sin pestaña donde aparecer y lo vuelve
// invisible en el CRM. Así se perdieron de vista los clientes con una factura
// impaga — caían en un "Suspendidos" que no existe como pestaña.
//
// La vigencia del servicio y la deuda son cosas distintas: un cliente que debe
// una factura sigue estando en servicio y sigue en Activos. La cobranza se
// gestiona en Recaudaciones, no ocultando al cliente.
//   De baja → dado de baja en su ficha, o tuvo servicios y ninguno sigue activo
//   Activos → el resto de la cartera vigente
const clasificarCliente = (c) => {
    if (c.activo === false) return 'baja';
    if (tuvoServicios(c) && !tieneServicioActivo(c)) return 'baja';
    return 'activos';
};

// Moroso = tiene al menos una factura emitida, vencida y sin pagar. Sale de
// cobro_mensual (dato vivo), no de empresa.estado_pago (texto congelado).
export const esMoroso = (c) => Boolean(c?.cobroVencido) || Number(c?.deudaVencida) > 0;

// Medidor de completitud de la ficha (0-100). Placeholders del alta no cuentan.
//
// Cada campo lleva su nombre para poder decir QUÉ falta. Un "70%" sin más no
// sirve de nada: el usuario ve un número y no sabe si le falta el correo o la
// comuna. Con los nombres, la barra pasa de ser un adorno a una lista de tareas.
const CAMPOS_COMPLETITUD = [
    ['Razón social',            (c) => c.razon_social || c.razonSocial],
    ['Giro',                    (c) => c.giro],
    ['Régimen tributario',      (c) => c.regimen || c.regimen_tributario],
    ['Teléfono',                (c) => c.telefono || c.telefono_corporativo || c.whatsapp],
    ['Correo',                  (c) => c.email_corporativo || c.correo],
    ['Representante legal',     (c) => c.nombre_rep || c.repNombre],
    ['RUT del representante',   (c) => c.rut_rep_encrypted || c.repRut],
    ['Dirección',               (c) => c.direccion],
    ['Comuna',                  (c) => c.comuna],
    ['Ciudad',                  (c) => c.ciudad],
];
const PLACEHOLDERS_FICHA = ['SIN ESPECIFICAR', 'SIN DIRECCIÓN', 'SIN DIRECCION', 'SIN NOMBRE'];
const tieneValorReal = (v) => !isEmptyField(v) && !PLACEHOLDERS_FICHA.includes(String(v).trim().toUpperCase());

const camposFaltantes = (c) => CAMPOS_COMPLETITUD.filter(([, leer]) => !tieneValorReal(leer(c))).map(([n]) => n);

const completitudFicha = (c) => {
    const llenos = CAMPOS_COMPLETITUD.length - camposFaltantes(c).length;
    return Math.round((llenos / CAMPOS_COMPLETITUD.length) * 100);
};

// Vistas válidas y migración de valores antiguos guardados en localStorage
const VISTAS_VALIDAS = ['activos', 'baja', 'usuarios'];
const normalizarVista = (v) => {
    if (v === 'suspendidos') return 'baja'; // suspendido ahora es de baja
    if (['activas', 'inactivas', 'completar', 'todas', 'nuevos'].includes(v)) return 'activos';
    return VISTAS_VALIDAS.includes(v) ? v : 'activos';
};

// Persistencia de filtros del CRM (se recuerdan entre sesiones)
const CRM_FILTERS_KEY = 'crm_filters_v1';
const loadFilters = () => {
    try { return JSON.parse(localStorage.getItem(CRM_FILTERS_KEY) || '{}'); }
    catch { return {}; }
};

const CRM = () => {
  // La navegación de sub-páginas vive en el menú lateral (?sub=...)
  const [searchParams, setSearchParams] = useSearchParams();
  // El administrador de la organización ve quién creó cada empresa
  const { user, selectedCompany, setSelectedCompany } = useAuth();
  const esAdminMaster = user?.rol === 'Administrador';
  // Una cuenta de CLIENTE (28-10-2026) ve solo «Clientes» con SUS empresas, sin
  // crear, importar ni editar: el servidor le niega toda escritura del CRM.
  const esCliente = user?.rol === 'Cliente';

  const activeTab = esCliente ? 'list' : (searchParams.get('sub') || 'dashboard');
  const setActiveTab = (id) => setSearchParams({ sub: id });
  // Qué universo de empresas se está mirando. '' es la cartera vigente; 'fuera'
  // son las que salieron de la planilla y hasta ahora no aparecían en ninguna
  // pestaña —eran 81— así que un ex cliente que volvía resultaba inencontrable.
  const [carteraModo, setCarteraModo] = useState('');
  const { clients: dbClients, planes, serviciosDisponibles, preciosPlanTramo, loading, refresh } = useBunkerData(carteraModo);
  const _saved = useMemo(loadFilters, []);
  const [clients, setClients] = useState([]);
  const [searchTerm, setSearchTerm] = useState(_saved.searchTerm || '');
  const [statusFilter, setStatusFilter] = useState(_saved.statusFilter || 'Todos');
  const [typeFilter, setTypeFilter] = useState(_saved.typeFilter || 'Todos');
  const [planFilter, setPlanFilter] = useState(_saved.planFilter || 'Todos');
  const [selectedClient, setSelectedClient] = useState(null);
  // UN CLIENTE CON UNA SOLA EMPRESA (28-10-2026) entra directo a su ficha: una
  // tabla de una fila es un clic de más. Una sola vez por visita; si la cierra,
  // se queda en la tabla.
  const fichaAbiertaSola = useRef(false);
  useEffect(() => {
    if (!esCliente || fichaAbiertaSola.current || clients.length !== 1) return;
    fichaAbiertaSola.current = true;
    setSelectedClient(clients[0]);
  }, [esCliente, clients]);
  // Abrir la ficha desde un enlace: /CRM?sub=list&empresa=ID (19-10-2026, lo
  // usa «Ver ficha» en Interacciones). Se busca en la cartera ya cargada y el
  // parámetro se quita para que recargar no la vuelva a abrir.
  // Los últimos clientes abiertos salen en el buscador del inicio (22-12-2026).
  useEffect(() => { if (selectedClient?.id) anotarClienteReciente(user, selectedClient.id); }, [selectedClient?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const empresaEnlace = searchParams.get('empresa');
  useEffect(() => {
    if (!empresaEnlace || !clients.length) return;
    // En la cartera completa y no en `clients`: esa ya viene recortada a la
    // empresa de arriba, y el enlace puede ser de otra.
    const c = (dbClients || clients).find((x) => String(x.id) === empresaEnlace);
    if (c) setSelectedClient(c);
    else toast({ title: 'La empresa no está en esta vista', description: 'Puede estar de baja o fuera de la cartera vigente.' });
    setSearchParams({ sub: activeTab }, { replace: true });
  }, [empresaEnlace, clients]); // eslint-disable-line react-hooks/exhaustive-deps
  // Vista de la lista: 'activos' | 'suspendidos' | 'completar' | 'baja' | 'usuarios'
  const [vista, setVista] = useState(normalizarVista(_saved.vista));
  // Filtro por creador (solo Administrador master)
  const [creadorFilter, setCreadorFilter] = useState(_saved.creadorFilter || 'Todos');

  // Recuerda los filtros entre sesiones
  useEffect(() => {
    localStorage.setItem(CRM_FILTERS_KEY, JSON.stringify({ searchTerm, statusFilter, typeFilter, planFilter, vista, creadorFilter }));
  }, [searchTerm, statusFilter, typeFilter, planFilter, vista, creadorFilter]);
  const [showCrearCliente, setShowCrearCliente] = useState(false);
  const [showCrearEmpresa, setShowCrearEmpresa] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showImportProspectos, setShowImportProspectos] = useState(false);
  const [personasReload, setPersonasReload] = useState(0);

  // LA EMPRESA DE ARRIBA MANDA (10-12-2026): con un cliente elegido arriba, la
  // cartera del CRM —dashboard, lista, métricas— es solo ese cliente. Con la
  // principal o «Todas», la cartera completa. Ver src/hooks/useEmpresaDeArriba.js.
  // Una cuenta de cliente ya recibe solo sus empresas del servidor.
  const alcanceArriba = useEmpresaDeArriba();
  useEffect(() => {
    if (!dbClients) return;
    setClients(esCliente ? dbClients : dbClients.filter(c => alcanceArriba.enAlcance(c.id)));
  }, [dbClients, alcanceArriba.empresaFiltro, esCliente]); // eslint-disable-line react-hooks/exhaustive-deps

  // NOTA: El selector de empresa vive en el header global (GlobalCompanySelector).

  const stats = useMemo(() => {
      if (!clients) return { total: 0, criticos: 0, f29Pendientes: 0, alDia: 0 };
      const clientesEnVista = clients.filter(c => {
          if (vista === 'usuarios') return esCreadaPorUsuario(c);
          // Las creadas por clientes NO se mezclan en las pestañas de estado
          if (esCreadaPorUsuario(c)) return false;
          if (vista === 'todas') return true; // todas las empresas de la organización
          return clasificarCliente(c) === vista;
      });
      // Los KPI salen de los COBROS reales (cobro_mensual), no de empresa.estado_pago:
      // ese campo es un texto de la importación del Excel que nadie actualiza nunca —
      // no existe un solo UPDATE en el backend que lo toque—, así que mostraba
      // "AL DIA" a clientes con deuda y "NO PAGADO" a clientes que ya habían pagado.
      return {
          total: clientesEnVista.length,
          criticos: clientesEnVista.filter(esMoroso).length,
          // Con período: un «declarado» de un mes viejo cuenta como pendiente.
          f29Pendientes: clientesEnVista.filter(c => estadoF29(c).estado === 'PENDIENTE').length,
          alDia: clientesEnVista.filter(c => !esMoroso(c)).length,
          // Con IVA (lo que se cobra), igual que la etiqueta de cada fila.
          deudaTotal: clientesEnVista.reduce((s, c) => s + (Number(c.faltaVencida ?? c.deudaVencida) || 0), 0),
      };
  }, [clients, vista]);

  const filteredClients = useMemo(() => {
      return clients.filter(c => {
          const razonSocial = String(c.razon_social || c.razonSocial || '').toLowerCase();
          const rut = String(c.rut_encrypted || c.rut || '').toLowerCase();
          const tipo = String(c.tipo_cliente || c.type || '');
          const pago = String(c.estado_pago || c.pagoServicio || '').trim().toUpperCase();
          const f29 = estadoF29(c).estado;
          const dts = parseInt(c.dts_mensuales || c.dtAtrasados || 0);
          const rep = c.nombre_rep || c.repNombre;
          const rutRep = c.rut_rep_encrypted || c.repRut;
          const correo = c.email_corporativo || c.correo;
          const tel = c.whatsapp || c.telefono_corporativo || c.telefono;
          const giro = c.giro || '';
          const direccion = c.direccion || '';
          const comuna = c.comuna || '';
          const planNombre = c.plan || c.plan_nombre || '';
          // Vista por estado real del cliente. Las creadas por clientes solo
          // salen en su propia pestaña "usuarios".
          const matchActividad =
              vista === 'usuarios' ? esCreadaPorUsuario(c)
            : esCreadaPorUsuario(c) ? false
            : vista === 'todas' ? true
            : clasificarCliente(c) === vista;
          // Filtro por quién lleva el cliente. Antes solo actuaba dentro de la
          // pestaña "Creadas por usuarios", así que en la lista normal el selector
          // no hacía nada aunque estuviera puesto.
          const matchCreador = creadorFilter === 'Todos' || c.usuarioCreador === creadorFilter;

          const term = searchTerm.trim().toLowerCase();
          const termClean = cleanStr(term);
          // Solo dígitos del término, para comparar teléfonos sin importar formato (+56, espacios, guiones)
          const termDigits = term.replace(/\D/g, '');
          const telDigits = String(tel || '').replace(/\D/g, '');

          // Los RUT se comparan SIN puntos ni guion, y también sin el dígito
          // verificador: uno los escribe de las dos formas —«77835246-K» y
          // «77835246»— y ninguna debería fallar. `rutRep` ya se leía acá arriba
          // pero no entraba en la búsqueda: buscar por el RUT del representante
          // no encontraba nada, aunque el dato estuviera cargado.
          const soloRut = (v) => String(v || '').replace(/[.\s-]/g, '').toUpperCase();
          const termRut = soloRut(term);
          const rutEmpresaLimpio = soloRut(rut);
          const rutRepLimpio = soloRut(rutRep);

          // Quien pagó, y las personas de contacto de la empresa. Es lo que
          // permite «busco por quien me pagó»: los nombres vienen concatenados
          // desde el servidor para no traer otra tabla entera a la pantalla.
          const pagadores = c.pagadores || '';
          const contactos = c.contactosNombres || '';

          const matchSearch =
              term === '' ||
              cleanStr(razonSocial).includes(termClean) ||
              cleanStr(pagadores).includes(termClean) ||
              cleanStr(contactos).includes(termClean) ||
              rut.includes(term) ||
              (termRut !== '' && rutEmpresaLimpio.includes(termRut)) ||
              (termRut !== '' && rutRepLimpio.includes(termRut)) ||
              cleanStr(correo).includes(termClean) ||
              cleanStr(rep).includes(termClean) ||
              cleanStr(giro).includes(termClean) ||
              cleanStr(direccion).includes(termClean) ||
              cleanStr(comuna).includes(termClean) ||
              (termDigits !== '' && telDigits.includes(termDigits));
          const matchType = typeFilter === 'Todos' || tipo === typeFilter;
          const matchPlan = planFilter === 'Todos' || planNombre === planFilter;
          let matchStatus = true;
          // Mismo criterio que los KPI: la cobranza manda, no el campo estático.
          if (statusFilter === 'Críticos') {
              matchStatus = esMoroso(c);
          } else if (statusFilter === 'F29 Pendientes') {
              matchStatus = f29 === 'PENDIENTE';
          } else if (statusFilter === 'Precio descalzado') {
              // Los que cobran distinto a lo que dice su tramo de facturación.
              // Se ignoran diferencias menores a $1.000: hay precios históricos
              // con centavos y marcarlos enseñaría a ignorar el aviso.
              const sug = c.precioSugerido ?? null;
              const cobra = Number(c.precioMensual) || 0;
              matchStatus = sug !== null && cobra > 0 && Math.abs(sug - cobra) >= 1000;
          } else if (statusFilter === 'Al Día') {
              matchStatus = !esMoroso(c);
          }
          return matchSearch && matchType && matchPlan && matchStatus && matchActividad && matchCreador;
      });
  }, [clients, searchTerm, statusFilter, typeFilter, planFilter, vista, creadorFilter]);

  // Métricas: la cartera de la pestaña «Activos» (sin las creadas por clientes).
  const carteraActiva = useMemo(
      () => clients.filter(c => !esCreadaPorUsuario(c) && clasificarCliente(c) === 'activos'),
      [clients]);
  // Desde Métricas, cada cifra abre Clientes con ese mismo filtro.
  const verEnLista = useCallback(({ estado = 'Todos', plan = 'Todos', buscar = '' } = {}) => {
      setVista('activos');
      setCreadorFilter('Todos');
      setTypeFilter('Todos');
      setStatusFilter(estado);
      setPlanFilter(plan);
      setSearchTerm(buscar);
      setActiveTab('list');
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Lista de creadores (para el filtro del Administrador master)
  const creadores = useMemo(() => {
      const set = new Set();
      clients.forEach(c => { if (c.usuarioCreador) set.add(c.usuarioCreador); });
      return Array.from(set).sort();
  }, [clients]);

  // KPI: cuántos clientes hay en cada pestaña (las creadas por usuarios se cuentan aparte)
  const conteos = useMemo(() => {
      const acc = { activos: 0, suspendidos: 0, completar: 0, baja: 0, usuarios: 0 };
      clients.forEach(c => {
          if (esCreadaPorUsuario(c)) { acc.usuarios++; return; }
          acc[clasificarCliente(c)]++;
      });
      return acc;
  }, [clients]);

  // Si se elimina la empresa que está seleccionada en el encabezado, hay que
  // soltarla en el momento. Si no, el selector sigue mostrando una empresa que
  // ya no existe y todos los módulos filtran por un id fantasma: salen vacíos
  // y no hay manera de recuperarse desde la pantalla.
  const soltarSiEsLaSeleccionada = (ids) => {
    const borradas = new Set(Array.isArray(ids) ? ids : [ids]);
    if (selectedCompany?.id && borradas.has(selectedCompany.id)) {
      setSelectedCompany(null);
      localStorage.removeItem('selectedCompany');
    }
  };

  const handleDeleteClient = async (clientToDelete) => {
    try {
      const user = JSON.parse(localStorage.getItem('user') || '{}');
      if (!user.sessionId) throw new Error("Sesión inválida");
      const res = await eliminarEmpresaApi(user.sessionId, clientToDelete.id);
      const payload = await res.json();
      if (!payload.success) throw new Error(payload.message || 'No se pudo eliminar.');
      setClients(prev => prev.filter(c => c.id !== clientToDelete.id));
      soltarSiEsLaSeleccionada(clientToDelete.id);
      setSelectedClient(null);
      toast({ title: "Cliente eliminado", description: payload.message });
      refresh();
    } catch (error) {
      toast({ variant: "destructive", title: "No se pudo eliminar", description: error.message });
    }
  };

  const handleBulkDelete = async (clientsArr) => {
    const user = JSON.parse(localStorage.getItem('user') || '{}');
    if (!user.sessionId) return;
    // Solo se sacan de la lista las que DE VERDAD se borraron, y los fallos se
    // explican con el motivo del servidor. Antes desaparecían todas —también
    // las que fallaron— y el aviso decía siempre «tienen registros asociados»,
    // aunque el motivo fuera otro (por ejemplo, no ser administrador).
    let ok = 0;
    const borradas = new Set();
    const motivos = new Map();
    for (const c of clientsArr) {
      try {
        const res = await eliminarEmpresaApi(user.sessionId, c.id);
        const payload = await res.json();
        if (payload.success) { ok++; borradas.add(c.id); }
        else motivos.set(payload.message || 'No se pudo eliminar.', (motivos.get(payload.message || 'No se pudo eliminar.') || 0) + 1);
      } catch { motivos.set('Error de conexión.', (motivos.get('Error de conexión.') || 0) + 1); }
    }
    setClients(prev => prev.filter(c => !borradas.has(c.id)));
    soltarSiEsLaSeleccionada([...borradas]);
    setSelectedClient(null);
    const fallas = [...motivos.entries()].map(([m, n]) => `${n}: ${m}`).join(' · ');
    toast({
      variant: motivos.size ? 'destructive' : undefined,
      title: "Eliminación masiva",
      description: `${ok} eliminado(s)${fallas ? `. No se eliminaron — ${fallas}` : '.'}`,
      ...(motivos.size ? { duration: 12000 } : {}),
    });
    refresh();
  };

  // REGISTRAR PAGOS EN LOTE
  //
  // Antes esto escribía `estado_pago` en la ficha, un texto que la lista ni
  // siquiera miraba: se marcaba "pagado" y el cliente seguía apareciendo moroso.
  // Ahora marca los cobros pendientes, que es lo que de verdad significa cobrar.
  //
  // Se confirma con el monto exacto porque es plata: dar por pagado lo que no se
  // pagó hace que se deje de perseguir a quien debe.
  // Los usuarios del equipo que pueden hacerse cargo de un cliente. Se piden
  // al catálogo del CRM, que ya los devuelve filtrados por organización.
  const [ejecutivos, setEjecutivos] = useState([]);
  useEffect(() => {
    (async () => {
      try {
        const user = JSON.parse(localStorage.getItem('user') || '{}');
        if (!user.sessionId || user.rol === 'Cliente') return;   // el equipo no es cosa del cliente
        const r = await getCatalogosApi(user.sessionId);
        const d = await r.json();
        if (d.success) setEjecutivos(d.ejecutivos || []);
      } catch { /* si falla, el selector queda vacío y no se puede asignar */ }
    })();
  }, []);

  // ASIGNAR RESPONSABLE A VARIOS CLIENTES DE UNA VEZ.
  //
  // Al 10-09-2026 había 101 de 103 empresas activas sin responsable. No era
  // desidia: el responsable solo se podía elegir AL CREAR la empresa —
  // `updateClienteCRM` ni siquiera tocaba la columna—, así que las que ya
  // existían no tenían por dónde asignarse. Ir una por una son 101 fichas.
  const handleBulkAsignarResponsable = async (clientsArr, usuarioId) => {
    const user = JSON.parse(localStorage.getItem('user') || '{}');
    if (!user.sessionId || !clientsArr.length) return;

    const quien = usuarioId
      ? (ejecutivos.find(u => u.id === usuarioId)?.nombre || 'ese usuario')
      : 'nadie (queda sin responsable)';
    if (!window.confirm(
      `Se asignará ${clientsArr.length} cliente(s) a ${quien}.\n\n¿Continuar?`
    )) return;

    let ok = 0, fallos = 0;
    for (const c of clientsArr) {
      try {
        const r = await updateClienteApi(user.sessionId, c.id, { responsableId: usuarioId });
        const d = await r.json();
        d.success ? ok++ : fallos++;
      } catch { fallos++; }
    }
    toast({
      title: `${ok} cliente(s) asignados`,
      description: fallos ? `${fallos} no se pudieron actualizar.` : undefined,
      variant: fallos ? 'destructive' : undefined,
    });
    refresh();
  };

  const handleBulkRegistrarPago = async (clientsArr) => {
    const user = JSON.parse(localStorage.getItem('user') || '{}');
    if (!user.sessionId) return;

    // Con IVA: es lo que el cliente transfirió, y lo que dice cada fila.
    const debeDe = (c) => (c.faltaVencida !== undefined || c.faltaEnPlazo !== undefined)
      ? (Number(c.faltaVencida) || 0) + (Number(c.faltaEnPlazo) || 0)
      : (Number(c.deudaTotal) || Number(c.deudaVencida) || 0);
    const deuda = clientsArr.reduce((s, c) => s + debeDe(c), 0);
    const conDeuda = clientsArr.filter(c => debeDe(c) > 0);

    if (conDeuda.length === 0) {
      toast({ title: 'Nada que registrar', description: 'Ninguno de los seleccionados tiene cobros pendientes.' });
      return;
    }
    if (!window.confirm(
      `Se registrará el pago de ${conDeuda.length} cliente(s) por un total de $${deuda.toLocaleString('es-CL')}.\n\n` +
      `Sus cobros pendientes quedarán como PAGADOS y dejarán de aparecer en la cobranza.\n\n¿Continuar?`
    )) return;

    // CÓMO PAGARON · 23-10-2026: el pago queda registrado con su medio. Flow no
    // va acá: un pago de Flow se liga factura por factura desde «Marcar pagada»
    // en el Cobro del Mes, para que salga de la bandeja de Bancos.
    const MEDIOS_BLOQUE = ['transferencia', 'efectivo', 'cheque', 'tarjeta', 'otro'];
    const eleccion = window.prompt(
      '¿Cómo pagaron?\n\n1 · Transferencia\n2 · Efectivo\n3 · Cheque\n4 · Tarjeta\n5 · Otro\n\n' +
      'Escribe el número. Si fue por Flow, márcalas desde Cobranza → «Marcar pagada».', '1');
    if (eleccion === null) return;
    const medioPago = MEDIOS_BLOQUE[Number(String(eleccion).trim()) - 1];
    if (!medioPago) {
      toast({ variant: 'destructive', title: 'No se registró', description: 'Elige un número del 1 al 5.' });
      return;
    }
    let nota = '';
    if (medioPago === 'otro') {
      nota = (window.prompt('¿Cuál fue el medio de pago?') || '').trim();
      if (!nota) {
        toast({ variant: 'destructive', title: 'No se registró', description: 'Con «Otro» hay que escribir cuál fue el medio.' });
        return;
      }
    }

    // Los que fallan se juntan y se nombran: antes se tragaban en silencio y el
    // aviso decía «Pagos registrados» aunque a alguno no se le hubiera marcado.
    // El total del aviso final se suma con la MISMA cuenta que se confirmó
    // (con IVA, `debeDe`). El servidor devuelve el neto de los cobros marcados:
    // mostrar ese número decía «$100.000» después de pedir confirmar «$119.000»,
    // y parecía que se había pagado menos de lo aceptado.
    let ok = 0, marcados = 0, total = 0;
    const fallidos = [];
    for (const c of conDeuda) {
      try {
        const r = await registrarPagoClienteApi(user.sessionId, c.id, false, { medioPago, nota });
        const d = await r.json();
        if (d.success) { ok++; marcados += d.marcados || 0; total += debeDe(c); }
        else fallidos.push(c.razon_social || c.razonSocial || c.id);
      } catch { fallidos.push(c.razon_social || c.razonSocial || c.id); }
    }
    toast({
      variant: fallidos.length ? 'destructive' : undefined,
      title: fallidos.length ? `${fallidos.length} pago(s) no se registraron` : 'Pagos registrados',
      description: `${ok} cliente(s) · ${marcados} cobro(s) por $${total.toLocaleString('es-CL')}.`
        + (fallidos.length ? ` Sin registrar: ${fallidos.join(', ')}.` : ''),
      ...(fallidos.length ? { duration: 15000 } : {}),
    });
    refresh();
  };

  // `cambios`: solo los campos que se tocaron (ver handleSave en la ficha).
  const handleUpdateClient = async (updatedClient, cambios) => {
    try {
      const user = JSON.parse(localStorage.getItem('user') || '{}');
      if (!user.sessionId) throw new Error("Sesión inválida");
      const res = await updateClienteApi(user.sessionId, updatedClient.id, cambios || updatedClient);
      // Se lee la respuesta. Antes era `if (res.success || res)`: `res` es el
      // Response de fetch y siempre es verdadero, así que un 400 del servidor
      // igual mostraba «Cliente actualizado» y el cambio no quedaba en ninguna
      // parte (INTER PACKING, 30-09-2026: el correo nunca se guardó).
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.message || `El servidor respondió ${res.status}.`);
      // Forma funcional: con la lista que haya AHORA, no la de cuando se abrió
      // la ficha (un refresco en el medio quedaba pisado por la copia vieja).
      setClients(prev => prev.map(c => c.id === updatedClient.id ? { ...c, ...updatedClient } : c));
      if(selectedClient?.id === updatedClient.id) setSelectedClient(updatedClient);
      toast({ title: "Cliente actualizado", description: "Los cambios se guardaron correctamente." });
      refresh(); // trae lo que recalculó el servidor (score, estados, servicios)
      return true;
    } catch (error) {
      toast({ variant: "destructive", title: "No se guardaron los cambios", description: error.message || "No se pudo actualizar el cliente." });
      return false;
    }
  };

  if (loading) return <div className="h-full flex items-center justify-center text-slate-500"><div className="animate-spin w-8 h-8 border-4 border-[#199b4d] border-t-transparent rounded-full"></div></div>;

  return (
    <CrmErrorBoundary>
    <div className="h-full flex flex-col gap-3 lg:gap-5 relative">
      {/* El catálogo trae su propio encabezado (19-10-2026): acá mostraba «CRM»
          y «Crear cliente», que no tienen nada que ver con planes y servicios. */}
      {activeTab !== 'dashboard' && activeTab !== 'catalogo' && activeTab !== 'interacciones' && activeTab !== 'contratos' && (
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 flex-shrink-0">
          {/* Todos los títulos con la misma letra (16-12-2026): Prospectos ya
              estaba en letra normal (08-12-2026, #21) y Clientes seguía en
              MAYÚSCULAS negras apretadas. Mismo tamaño que «Panel comercial». */}
          <div>
              <h1 className="text-[20px] md:text-[22px] font-semibold tracking-[-0.01em] text-slate-900">
                {esCliente ? (clients.length === 1 ? 'Mi empresa' : 'Mis empresas') : (TITULOS[activeTab] || 'CRM')}
              </h1>
          </div>

          {/* Sin `z-50`. Lo tenía y no servía para nada —no hay nada debajo que
              tapar— pero empataba con el z-index del menú lateral, y al empatar
              gana el que va después en el DOM: el contenido. Resultado, en
              teléfono los botones «Importar» y «Crear cliente» se dibujaban
              ENCIMA del menú abierto. */}
          {/* En Métricas no va «Crear cliente»: ahí se mira, no se da de alta. */}
          {!esCliente && activeTab !== 'analytics' && <div className="flex flex-wrap items-center gap-2">
              {(activeTab === 'list' || activeTab === 'prospectos') && (
                <button
                    onClick={() => activeTab === 'prospectos' ? setShowImportProspectos(true) : setShowImport(true)}
                    className="flex items-center gap-2 bg-white hover:bg-slate-50 border border-[#e8e2d6] text-slate-700 px-3 h-9 rounded-lg text-[13px] font-medium transition-colors"
                >
                    <Upload size={14} /> Importar
                </button>
              )}
              <button
                  onClick={() => activeTab === 'prospectos' ? setShowCrearCliente(true) : setShowCrearEmpresa(true)}
                  className="flex items-center gap-2 bg-emerald-600 hover:bg-[#126535] text-white px-4 h-9 rounded-lg text-[13px] font-medium shadow-sm transition-colors"
              >
                  <UserPlus size={14} /> {activeTab === 'prospectos' ? 'Crear prospecto' : 'Crear cliente'}
              </button>
          </div>}
        </div>
      )}

      {!esCliente && ['dashboard', 'list', 'analytics'].includes(activeTab) && (
        <AvisoEmpresaDeArriba alcance={alcanceArriba} className="mb-2" />
      )}

      {activeTab === 'dashboard' && (
        <div className="flex-1 min-h-0">
          <CrmDashboard clients={clients} onCrear={() => setShowCrearCliente(true)} />
        </div>
      )}

      {activeTab === 'list' && (
        <div className="flex gap-4 lg:gap-6 relative items-stretch flex-1 min-h-[600px]">
            <CrmTableList
                filteredClients={filteredClients}
                stats={stats}
                onClientSelect={setSelectedClient}
                selectedClientId={selectedClient?.id}
                searchTerm={searchTerm}
                setSearchTerm={setSearchTerm}
                statusFilter={statusFilter}
                setStatusFilter={setStatusFilter}
                typeFilter={typeFilter}
                setTypeFilter={setTypeFilter}
                planFilter={planFilter}
                setPlanFilter={setPlanFilter}
                planes={planes}
                vista={vista}
                setVista={setVista}
                conteos={conteos}
                carteraModo={carteraModo}
                setCarteraModo={setCarteraModo}
                creadorFilter={creadorFilter}
                setCreadorFilter={setCreadorFilter}
                creadores={creadores}
                onBulkDelete={handleBulkDelete}
                onBulkRegistrarPago={handleBulkRegistrarPago}
                onBulkAsignarResponsable={handleBulkAsignarResponsable}
                ejecutivos={ejecutivos}
                onCrear={esCliente ? undefined : () => setShowCrearEmpresa(true)}
                soloLectura={esCliente}
                esAdminMaster={esAdminMaster}
                getCompletitud={completitudFicha}
                getFaltantes={camposFaltantes}
            />

            <AnimatePresence>
                {selectedClient && esCliente && (
                    <FichaClienteLectura empresaId={selectedClient.id} onClose={() => setSelectedClient(null)} />
                )}
                {selectedClient && !esCliente && (
                    <ClientDetailDrawer
                        client={selectedClient}
                        // Los planes vigentes salen de la cartera RECARGADA (28-10-2026):
                        // al agregar o dar de baja un plan se recarga la lista, y la
                        // ficha abierta no se reinicia (perdería lo que se esté editando).
                        planesVigentes={clients.find((x) => x.id === selectedClient.id)?.planes}
                        onClose={() => setSelectedClient(null)}
                        onUpdateClient={handleUpdateClient}
                        onDelete={handleDeleteClient}
                        planes={planes}
                        serviciosDisponibles={serviciosDisponibles}
                        preciosPlanTramo={preciosPlanTramo}
                        onRefresh={refresh}
                    />
                )}
            </AnimatePresence>
        </div>
      )}

      {activeTab === 'prospectos' && (
        <div className="flex-1 min-h-0">
          {/* El tablero de venta (08-12-2026, docs/prospectos-requerimientos.md). */}
          <ProspectosPanel reloadKey={personasReload} />
        </div>
      )}

      {/* Las tareas se mudaron a su propio módulo, al mismo nivel que CRM y
          Contabilidad: /tareas. Quien llegue con el enlace viejo (?sub=tareas)
          se redirige, para no dejarlo mirando una pantalla en blanco. */}
      {activeTab === 'tareas' && <Navigate to="/tareas" replace />}

      {/* Correo y WhatsApp se mudaron a Comunicaciones por la misma razón:
          hablarle al cliente es su propio trabajo, y allá está junto al correo
          masivo que antes vivía en el facturador. Los enlaces viejos siguen
          funcionando —los hay en marcadores y en pantallas que navegan acá—. */}
      {activeTab === 'whatsapp' && <Navigate to="/comunicaciones?sub=whatsapp" replace />}
      {activeTab === 'correo'   && <Navigate to="/comunicaciones?sub=correo" replace />}

      {activeTab === 'catalogo' && (
        <div className="flex-1 min-h-0">
          <CatalogoPanel />
        </div>
      )}

      {/* Contratos de contabilidad con firma propia (24-12-2026): trae su encabezado. */}
      {activeTab === 'contratos' && !esCliente && (
        <div className="flex-1 min-h-0">
          <ContratosContabilidad />
        </div>
      )}

      {activeTab === 'interacciones' && (
        <div className="flex-1 min-h-0">
          <InteraccionesPanel />
        </div>
      )}

      {/* Métricas (16-12-2026): la cartera de la pestaña «Activos» y la misma
          regla de deuda que la lista, para que los números cuadren con ella.
          Ya no recibe `cashFlow`: el servidor nunca lo manda y el gráfico
          mostraba siempre los datos de ejemplo de crmData.js. */}
      {activeTab === 'analytics' && (
        <div className="flex-1 min-h-0 flex flex-col">
          <CrmAnalytics clients={carteraActiva} esMoroso={esMoroso} onVerLista={verEnLista} />
        </div>
      )}

      <AnimatePresence>
        {showCrearCliente && (
          <CrearClienteModal
            onClose={() => setShowCrearCliente(false)}
            onCreated={() => { setPersonasReload(n => n + 1); setActiveTab('prospectos'); }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showCrearEmpresa && (
          <CrearEmpresaModal
            planes={planes}
            onClose={() => setShowCrearEmpresa(false)}
            onCreated={() => { refresh(); setActiveTab('list'); }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showImport && (
          <CrmImportModal
            onClose={() => setShowImport(false)}
            onImported={() => refresh()}
          />
        )}
      </AnimatePresence>

      {/* Un solo importador de prospectos. Había dos —este botón abría uno que
          creaba fila por fila adivinando las columnas por el encabezado, y el de
          la lista abría el que pide decir qué columna es cada cosa y muestra un
          resumen antes de guardar—. Queda el segundo. (05-10-2026) */}
      {showImportProspectos && (
        <ImportarProspectosModal
          onClose={() => setShowImportProspectos(false)}
          onImportado={() => setPersonasReload(n => n + 1)}
        />
      )}
    </div>
    </CrmErrorBoundary>
  );
};

export default CRM;