import React from 'react';
import { Search, ChevronDown, ChevronUp, Users, AlertTriangle, CheckCircle2, MessageSquare, Trash2, X, CheckSquare, Mail, Copy, UserPlus } from 'lucide-react';
import { FilterChip } from '../ui/CrmUI';
import { Estado } from '@/components/sistema/Estado';
import { toast } from '@/components/ui/use-toast';
import { estadoF29, nombreMesF29 } from '@/lib/f29Periodo';
import { numeroParaWhatsapp } from '@/lib/whatsapp';
import { sumaAlMes, precioConPeriodicidad } from '@/lib/periodicidades';

// wa.me exige el número con código de país. Antes se armaba con
// `numero.replace(/\D/g, '')`: «9 1234 5678» abría wa.me/912345678, un chat con
// un número que no existe. Se normaliza con la misma función que el facturador.
const enlaceWa = (tel) => {
    const n = numeroParaWhatsapp(tel);
    return n ? `https://wa.me/${n}` : null;
};

// ¿Ya pasó el día de vencimiento? Una fecha de vencimiento es un DÍA: vence al
// terminar ese día, no a su medianoche. Con `vence < ahora` la factura salía
// «vencida» todo el día en que vencía, mientras el servidor (que compara
// `fecha_vencimiento < hoy`) la daba por en plazo hasta el día siguiente.
const yaVencio = (fecha) => {
    if (!fecha) return false;
    const fin = new Date(fecha);
    fin.setHours(23, 59, 59, 999);
    return fin < new Date();
};

// Copiar sin salir de la lista. Es de lo que más se usa —el correo y el RUT— y
// hasta ahora obligaba a abrir la ficha y seleccionar el texto a mano.
const copiar = async (texto, titulo) => {
    try {
        await navigator.clipboard.writeText(texto);
        toast({ title: titulo, description: texto });
    } catch {
        toast({ variant: 'destructive', title: 'No se pudo copiar' });
    }
};

const CrmTableList = ({
    filteredClients, stats, onClientSelect, selectedClientId,
    searchTerm, setSearchTerm, statusFilter, setStatusFilter, typeFilter, setTypeFilter,
    planFilter, setPlanFilter, planes = [],
    vista, setVista, // 'activos' | 'suspendidos' | 'completar' | 'baja' | 'usuarios'
    carteraModo = '', setCarteraModo = () => {}, // '' = cartera vigente · 'fuera' = fuera de la planilla
    conteos = {}, // KPI: cantidad de clientes por pestaña
    creadorFilter, setCreadorFilter, creadores = [], // Filtro por creador (master)
    onBulkDelete, onBulkRegistrarPago, onCrear,
    // Asignar responsable en bloque. `ejecutivos` son los usuarios del equipo
    // que pueden hacerse cargo de un cliente.
    onBulkAsignarResponsable, ejecutivos = [],
    esAdminMaster = false, // Solo el Administrador master ve la columna "Creado por"
    soloLectura = false,   // Cuenta de cliente: mira sus empresas, sin acciones masivas
    getCompletitud = () => 0, // Medidor de completitud de ficha (0-100)
    getFaltantes = () => []   // Qué campos faltan, para poder decirlo
}) => {
    // Si la pestaña "Creadas por usuarios" desaparece (llegó a 0) mientras estaba
    // seleccionada, la vista quedaría filtrando por algo sin botón visible: se
    // vuelve a Activos.
    React.useEffect(() => {
        if (vista === 'usuarios' && (conteos.usuarios ?? 0) === 0) setVista('activos');
    }, [vista, conteos.usuarios, setVista]);

    // Pestañas por estado real del cliente. Las dos se marcan igual al estar
    // elegidas (16-12-2026): «De baja» iba en rojo lleno, y una pestaña no es
    // una alarma, es solo qué parte de la cartera se está mirando.
    const ESTADOS_TABS = [
        { id: 'activos', label: 'Activos' },
        { id: 'baja',    label: 'De baja' },
    ];
    const [sortBy, setSortBy] = React.useState(null);
    const [sortDir, setSortDir] = React.useState('asc');
    const [selectedIds, setSelectedIds] = React.useState(new Set());
    // Modo selección: los checkboxes solo aparecen al activarlo (look más limpio)
    const [selectMode, setSelectMode] = React.useState(false);
    const exitSelectMode = () => { setSelectMode(false); setSelectedIds(new Set()); };

    const toggleSort = (col) => {
        if (sortBy === col) {
            setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
        } else {
            setSortBy(col);
            setSortDir('asc');
        }
    };

    const sortValue = (c, col) => {
        switch (col) {
            case 'cliente': return String(c.razon_social || c.razonSocial || '').toLowerCase();
            case 'plan': return String(c.plan || c.plan_nombre || '').toLowerCase();
            case 'neto': return Number(c.honorarioNeto ?? c.honorario_neto ?? c.precioMensual ?? 0);
            default: return '';
        }
    };

    const sortedClients = React.useMemo(() => {
        if (!sortBy) return filteredClients;
        const arr = [...filteredClients];
        arr.sort((a, b) => {
            const va = sortValue(a, sortBy);
            const vb = sortValue(b, sortBy);
            if (va < vb) return sortDir === 'asc' ? -1 : 1;
            if (va > vb) return sortDir === 'asc' ? 1 : -1;
            return 0;
        });
        return arr;
    }, [filteredClients, sortBy, sortDir]);

    const SortIcon = ({ col }) => {
        if (sortBy !== col) return <ChevronDown size={11} className="opacity-30" />;
        return sortDir === 'asc' ? <ChevronUp size={11} className="text-emerald-600" /> : <ChevronDown size={11} className="text-emerald-600" />;
    };

    // --- Selección múltiple ---
    const toggleRow = (id, e) => {
        e.stopPropagation();
        setSelectedIds(prev => {
            const n = new Set(prev);
            n.has(id) ? n.delete(id) : n.add(id);
            return n;
        });
    };
    // Cuántos cobran distinto a su tramo, dentro de lo que se está mirando.
    // Se cuenta sobre la lista ya filtrada, igual que los demás contadores de
    // esta barra: el chip dice cuántos hay en la vista actual, no en toda la
    // cartera. Al activar el filtro el número queda igual, porque los que
    // quedan son justamente esos.
    const descalzados = React.useMemo(() => (filteredClients || []).filter(c => {
        const sug = c.precioSugerido ?? null;
        const cobra = Number(c.precioMensual) || 0;
        return sug !== null && cobra > 0 && Math.abs(sug - cobra) >= 1000;
    }).length, [filteredClients]);

    const allVisibleSelected = sortedClients.length > 0 && sortedClients.every(c => selectedIds.has(c.id));
    const toggleAll = () => setSelectedIds(allVisibleSelected ? new Set() : new Set(sortedClients.map(c => c.id)));
    const clearSel = () => setSelectedIds(new Set());
    const selectedClients = sortedClients.filter(c => selectedIds.has(c.id));

    const bulkDelete = () => {
        if (!window.confirm(`¿Eliminar ${selectedClients.length} cliente(s)? Esta acción es permanente.`)) return;
        onBulkDelete?.(selectedClients);
        clearSel();
    };
    const bulkPagar = () => { onBulkRegistrarPago?.(selectedClients); clearSel(); };

    // ASIGNAR RESPONSABLE A VARIOS DE UNA VEZ.
    //
    // Al 10-09-2026 había 101 de 103 empresas activas sin responsable. No era
    // desidia: el responsable solo se podía elegir AL CREAR la empresa, y las
    // que ya existían no tenían por dónde asignarse. Ir una por una son 101
    // fichas.
    const [asignando, setAsignando] = React.useState(false);
    const bulkResponsable = (usuarioId) => {
        onBulkAsignarResponsable?.(selectedClients, usuarioId || null);
        setAsignando(false);
        clearSel();
    };


    // Color del plan (16-12-2026): todos los planes en el mismo gris.
    //
    // Antes cada plan tenía su color —morado, azul, fucsia, ámbar, verde
    // agua— y la columna parecía una paleta. El nombre del plan ya dice cuál
    // es; el color no agregaba nada y competía con los estados, que sí son
    // alertas. Quedan con color solo los dos casos que piden mirar:
    //   · SIN PLAN (ámbar): falta un dato, nadie le asignó plan.
    //   · FREE (borde verde): no paga, y eso se quiere ver al recorrer.
    const getPlanColor = (plan) => {
        const p = String(plan).toUpperCase();
        if (p.includes('TERMINO') || p.includes('BAJA')) return 'bg-transparent text-slate-400 border-slate-200';
        if (p.includes('SIN PLAN')) return 'bg-amber-50 text-amber-800 border-amber-200';
        if (p.includes('FREE')) return 'bg-white text-emerald-700 border-emerald-300';
        return 'bg-slate-100 text-slate-700 border-transparent';
    };

    // Estilo (color + punto) para estado de pago
    // Estado de cobranza REAL, calculado desde cobro_mensual. Reemplaza al badge que
    // leía empresa.estado_pago: ese campo viene de la importación del Excel y nadie
    // lo actualiza, así que mostraba "AL DIA" a clientes con deuda vencida y
    // "NO PAGADO" a clientes que ya habían pagado.
    // Tres estados, no dos. "Al día" a secas se leía como "no debe nada", y era falso:
    // un cliente recién facturado debe su factura del mes, solo que aún en plazo.
    const cobranzaStyle = (client) => {
        if (client.activo === false) {
            return { label: 'De baja', tono: 'neutro',
                     title: 'Cliente dado de baja' };
        }
        // CON IVA Y SEPARANDO LO VENCIDO DE LO QUE ESTÁ EN PLAZO · 30-09-2026
        // Decía «No pagó $10.000» a quien debía $11.900 vencidos MÁS $11.900 de
        // la factura de septiembre recién emitida: el monto era neto y la de
        // septiembre no aparecía en ninguna parte. Y «Pend. pago» en ámbar hacía
        // parecer deuda una factura de ayer con plazo hasta el día 5.
        // faltaVencida / faltaEnPlazo vienen del servidor con IVA y sin lo ya
        // abonado; los netos quedan de respaldo por si el servidor es viejo.
        const vencida = client.faltaVencida ?? (Number(client.deudaVencida) || 0);
        const enPlazo = client.faltaEnPlazo ?? Math.max(0, (Number(client.deudaTotal) || 0) - (Number(client.deudaVencida) || 0));
        const meses = Number(client.mesesVencidos) || 0;
        const fmt = (n) => `$${Math.round(n).toLocaleString('es-CL')}`;
        const vence = client.proximoVencimiento
            ? new Date(client.proximoVencimiento).toLocaleDateString('es-CL')
            : null;

        if (vencida > 0 || client.cobroVencido) {
            const desde = client.venceMasAntiguo
                ? ` desde el ${new Date(client.venceMasAntiguo).toLocaleDateString('es-CL')}`
                : '';
            return {
                label: `Vencida ${fmt(vencida)}${enPlazo > 0 ? ` + ${fmt(enPlazo)} en plazo` : ''}`,
                tono: 'error',
                title: `Con IVA. ${meses} factura(s) vencida(s)${desde}: ${fmt(vencida)}.`
                     + (enPlazo > 0 ? ` Además ${fmt(enPlazo)} de la factura del mes, que todavía está en plazo${vence ? ` (vence el ${vence})` : ''}.` : '')
                     + ` Total a cobrar: ${fmt(vencida + enPlazo)}.`,
            };
        }
        if (enPlazo > 0) {
            return {
                label: `Por cobrar ${fmt(enPlazo)}`,
                tono: 'info',
                title: vence
                    ? `Con IVA. Factura emitida y en plazo: vence el ${vence}. No es deuda todavía.`
                    : 'Con IVA. Factura emitida y en plazo.',
            };
        }
        return { label: 'Sin deuda', tono: 'ok',
                 title: 'No tiene facturas impagas' };
    };

    // Estilo (color + punto) para estado F29
    const f29Style = (f29) => {
        if (f29 === 'DECLARADO' || f29 === 'NO DECLARAR') return { tono: 'ok' };
        if (f29 === 'PENDIENTE') return { tono: 'aviso' };
        return { tono: 'aviso' }; // notificado, revisar, etc.
    };

    // Estado del COBRO del mes pasado. El badge lleva el nombre del mes: sin eso
    // parecía contradecir a la factura recién emitida del mes en curso.
    const MES_PASADO = (() => {
        // `setDate(1)` ANTES de restar el mes: el 31 de octubre menos un mes es
        // el «31 de septiembre», que JavaScript corre al 1 de octubre, y la
        // columna decía «Octubre: pagada» refiriéndose a septiembre.
        const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1);
        const m = d.toLocaleDateString('es-CL', { month: 'long' });
        return m.charAt(0).toUpperCase() + m.slice(1);
    })();

    const cobroStyle = (client) => {
        const estado = client.cobroMesPasado;
        const vence = client.vencimientoMesPasado ? new Date(client.vencimientoMesPasado) : null;
        const vencido = vence && yaVencio(client.vencimientoMesPasado);

        if (!estado || estado === 'POR_EMITIR') {
            // Un cliente dado de alta DESPUÉS de ese mes no "dejó de facturarse":
            // todavía no existía. El rojo mandaba a revisar una deuda inexistente.
            if (client.clienteNuevo) {
                return { label: 'Cliente nuevo', tono: 'info',
                         title: `Se dio de alta después de ${MES_PASADO.toLowerCase()}: su primer cobro es el de este mes` };
            }
            // Si ESTE mes ya se le facturó, el mes sin factura es historia (estuvo
            // de baja y se reactivó, o se le cobró junto con otro mes): no es una
            // alarma. El rojo queda para quien de verdad dejó de facturarse.
            if (client.cobroActual && !['POR_EMITIR', 'ANULADA'].includes(client.cobroActual)) {
                return { label: `${MES_PASADO}: sin factura`, tono: 'neutro',
                         title: `En ${MES_PASADO.toLowerCase()} no se le emitió factura, pero este mes sí: no es un cliente suspendido` };
            }
            return { label: `${MES_PASADO}: sin facturar`, tono: 'error',
                     title: `En ${MES_PASADO.toLowerCase()} no se le emitió factura` };
        }
        if (estado === 'PAGADA') {
            return { label: `${MES_PASADO}: pagada`, tono: 'ok',
                     title: `Factura de ${MES_PASADO.toLowerCase()} pagada` };
        }
        // Una ANULADA (con nota de crédito) no se debe: antes caía al final y se
        // mostraba como «vencida» (07-10-2026).
        if (estado === 'ANULADA') {
            return { label: `${MES_PASADO}: anulada`, tono: 'neutro',
                     title: `La factura de ${MES_PASADO.toLowerCase()} se anuló con nota de crédito` };
        }
        if (estado === 'PENDIENTE_RECIBO') {
            return { label: `${MES_PASADO}: pend. recibo`, tono: 'info',
                     title: 'Pagada, falta emitir el recibo' };
        }
        // PENDIENTE_PAGO
        return vencido
            ? { label: `${MES_PASADO}: vencida`, tono: 'error',
                title: `Venció el ${vence.toLocaleDateString('es-CL')}` }
            : { label: `${MES_PASADO}: por pagar`, tono: 'aviso',
                title: vence ? `Vence el ${vence.toLocaleDateString('es-CL')}` : 'Factura emitida, pendiente de pago' };
    };

    // ========================================================================
    // Los datos que se muestran de un cliente, en un solo lugar.
    //
    // Existen DOS vistas de la misma lista: la tabla (escritorio) y las
    // tarjetas (teléfono). Antes esto vivía dentro del `.map()` de la tabla;
    // al agregar las tarjetas habría quedado escrito dos veces, y dos copias
    // de la misma regla se separan a la primera corrección que se haga en una
    // sola de ellas. Se calcula una vez y lo usan las dos.
    // ========================================================================
    const derivar = (client) => {
        const razonSocial = client.razon_social || client.razonSocial || 'Sin Nombre';
        const rut = client.rut_encrypted || client.rut || '';
        const completitud = getCompletitud(client);
        const faltantes = getFaltantes(client);
        const tipoCliente = client.tipo_cliente || client.type || 'Empresa';
        // Sin plan NO es lo mismo que FREE. Antes se caía a 'FREE' por omisión y
        // eso etiquetaba como gratis a 74 empresas a las que simplemente nadie
        // les asignó plan — afirmar «no paga» sobre un dato que no existe.
        // Ahora se dice lo que hay: falta el dato.
        const plan = client.plan || client.plan_nombre || 'SIN PLAN';
        const ultimoFolio = client.ultimoFolio || null;
        const ultimaEmision = client.ultimaEmision || null;
        const facturasDelMes = client.facturasDelMes ?? 0;
        const responsableNombre = client.responsableNombre || null;
        const importante = client.nota_urgente || client.importante || '';

        // Prioriza WhatsApp igual que la ficha (consistencia entre tabla y drawer)
        const wsRaw = client.whatsapp || '';
        const telRaw = client.telefono_corporativo || client.telefono || '';
        const whatsapp = wsRaw.length > 5 ? wsRaw : (telRaw.length > 5 ? telRaw : '');
        const correo = client.email_corporativo || client.correo || '';

        // F29 CON PERÍODO (30-09-2026): el estado se lee junto con su mes, y si
        // es de un mes viejo cuenta como pendiente del que toca. Ver f29Periodo.js.
        const f29 = estadoF29(client);
        const estadoFormulario = f29.estado;
        // Lo que se cobra de verdad (07-10-2026): sin honorario cargado, el Cobro
        // del Mes cobra el precio pactado o el del plan (precioMensual, del
        // servidor). Mostraba $0 a clientes que pagan el plan completo.
        const honorarioPropio = client.honorarioNeto ?? client.honorario_neto;
        const netoDelPlan = honorarioPropio === null || honorarioPropio === undefined || honorarioPropio === '';
        const neto = netoDelPlan ? Number(client.precioMensual ?? 0) : Number(honorarioPropio);

        // DESCALCE ENTRE LO QUE SE COBRA Y LO QUE DICE SU TRAMO.
        //
        // El plan no cobra lo mismo a todos: cobra según cuánto factura la
        // empresa. Medido el 04-09-2026: 29 empresas cobran distinto al tramo
        // que les corresponde, 16 de menos y 13 de más.
        //
        // Va DESPUÉS de `neto` a propósito: lo necesita para comparar. Cuando se
        // insertó antes, `sugerido` quedaba sin declarar y el CRM entero se caía
        // con «sugerido is not defined».
        //
        // Se ignoran diferencias menores a $1.000: hay precios históricos con
        // centavos —BARBERIA cobra 60.504 contra un tramo de 60.500— y marcar
        // eso enseñaría a ignorar el aviso.
        const sugerido = client.precioSugerido ?? null;
        const difPrecio = (sugerido !== null && neto > 0) ? sugerido - neto : 0;
        const descalzado = Math.abs(difPrecio) >= 1000;

        const isAlDiaF29 = estadoFormulario === 'DECLARADO' || estadoFormulario === 'NO DECLARAR';
        const tieneImportante = importante && importante !== 'SIN_DATO';
        const moroso = Number(client.deudaVencida) > 0 || Boolean(client.cobroVencido);

        return {
            razonSocial, rut, completitud, faltantes, tipoCliente, plan, importante,
            ultimoFolio, ultimaEmision, facturasDelMes, responsableNombre,
            sugerido, difPrecio, descalzado,
            whatsapp, correo, estadoFormulario, neto, netoDelPlan, isAlDiaF29, tieneImportante, moroso,
            pSt: cobranzaStyle(client),   // deuda real, no el campo estático
            fSt: { ...f29Style(estadoFormulario), label: `F29 ${nombreMesF29(f29.periodo)}: ${estadoFormulario.toLowerCase()}`,
                   title: f29.viejo
                     ? `El último estado cargado es de un mes anterior: el F29 de ${nombreMesF29(f29.periodo)} está pendiente.`
                     : `Formulario 29 de ${nombreMesF29(f29.periodo)}. No tiene relación con el pago de honorarios.` },
            cSt: cobroStyle(client),
            tituloFicha: getFaltantes(client).length
                ? `Ficha ${completitud}% completa.\nFalta por registrar:\n· ${getFaltantes(client).join('\n· ')}`
                : 'Ficha completa: no falta ningún dato',
        };
    };

    // ¿Hay algún filtro puesto? Para el mensaje de la lista vacía.
    const hayFiltros = searchTerm || statusFilter !== 'Todos' || typeFilter !== 'Todos' || planFilter !== 'Todos';
    const mensajeVacio = hayFiltros
        ? 'Ningún cliente coincide con los filtros.'
        : vista === 'usuarios' ? 'Aún no hay empresas creadas por tus clientes.'
        : vista === 'baja' ? 'No tienes clientes dados de baja.'
        : 'Aún no tienes clientes activos.';

    // Clases que se repiten (16-12-2026). Una sola definición para que la
    // tabla y las tarjetas del teléfono no se separen con el tiempo.
    const SELECT = 'h-9 bg-white border border-[#e8e2d6] rounded-lg pl-3 pr-8 text-[13px] text-slate-700 outline-none focus:border-[#199b4d] focus:ring-2 focus:ring-[#199b4d]/15 appearance-none cursor-pointer max-w-full';
    const TH = 'px-2.5 min-[1500px]:px-4 py-2.5 text-xs font-medium text-slate-500 whitespace-nowrap';
    const BOTON_TH = 'flex items-center gap-1 hover:text-slate-900 transition-colors';
    const contactoValido = (w) => w && w !== 'SIN_DATO' && w !== 'Sin Registro';

    // La completitud de la ficha en gris: es una tarea pendiente, no una
    // alarma. Antes era una barra verde, ámbar o roja en CADA fila, y sumaba
    // un cuarto color a una columna que ya tenía tres.
    const FichaMini = ({ completitud, titulo, ancho = 'w-10' }) => (
        completitud >= 100 ? null : (
            <span className="flex items-center gap-1.5" title={titulo}>
                <span className={`h-1 ${ancho} bg-slate-200 rounded-full overflow-hidden`}>
                    <span className="block h-full bg-slate-400 rounded-full" style={{ width: `${completitud}%` }} />
                </span>
                <span className="tabular-nums">Ficha {completitud}%</span>
            </span>
        )
    );

    return (
        <div className="flex flex-col gap-3 h-full min-h-0 w-full">

            {/* ================================================================
                BARRA DE VISTA Y FILTROS (16-12-2026)
                ----------------------------------------------------------------
                Antes eran tres filas que se leían como una sola: un botón
                «Filtros» que escondía los filtros rápidos, cinco pastillas con
                íconos de cinco colores, y abajo las pestañas Activos / De baja
                con la de baja en rojo lleno. Ahora:
                  1. Qué parte de la cartera (Activos / De baja) a la izquierda
                     y, al lado, los filtros rápidos, siempre a la vista.
                  2. Buscar y los desplegables en la fila de abajo.
                Al cliente (28-10-2026) no se le muestran los filtros rápidos:
                miden la cartera de la oficina, no sus empresas.
                ================================================================ */}
            {!soloLectura && (
              <div className="flex flex-col xl:flex-row xl:items-center gap-2 xl:gap-4 flex-shrink-0">
                <div className="flex bg-[#efebe3] p-0.5 rounded-lg w-fit flex-shrink-0" role="tablist" aria-label="Parte de la cartera">
                    {ESTADOS_TABS.map(t => (
                        <button
                            key={t.id}
                            role="tab"
                            aria-selected={vista === t.id}
                            onClick={() => setVista(t.id)}
                            className={`flex items-center gap-2 px-3.5 h-8 rounded-md text-[13px] font-medium transition-colors ${
                                vista === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900'
                            }`}
                        >
                            {t.label}
                            <span className="tabular-nums text-slate-400">{conteos[t.id] ?? 0}</span>
                        </button>
                    ))}
                    {/* "Creadas por usuarios" solo tiene sentido si existe alguna:
                        son las empresas registradas por un usuario con rol Cliente.
                        En una organización sin clientes con cuenta propia la pestaña
                        quedaba siempre en 0, ocupando espacio y confundiendo. */}
                    {esAdminMaster && (conteos.usuarios ?? 0) > 0 && (
                        <button
                            role="tab"
                            aria-selected={vista === 'usuarios'}
                            onClick={() => setVista('usuarios')}
                            className={`flex items-center gap-2 px-3.5 h-8 rounded-md text-[13px] font-medium transition-colors ${
                                vista === 'usuarios' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900'
                            }`}
                        >
                            Creadas por usuarios
                            <span className="tabular-nums text-slate-400">{conteos.usuarios ?? 0}</span>
                        </button>
                    )}

                    {/* «FUERA DE CARTERA» SE SACÓ DE LA PANTALLA (04-09-2026).
                        Pedido de Felipe: «fuera de cartera no va, eso es activo;
                        de baja listo, solo 2». El mecanismo `carteraModo` NO se
                        borró: sigue en el servidor y en `useBunkerData` como
                        salida de emergencia para fichas inalcanzables. */}
                </div>

                {/* Los rótulos dicen exactamente qué miden: "Al Día" a secas se leía
                    como "no debe nada" cuando en realidad significaba "nada vencido". */}
                <div className="fila-desliza flex items-center gap-1.5 md:flex-wrap">
                  <FilterChip label="Todos" value={stats?.total || 0} onClick={() => setStatusFilter('Todos')} active={statusFilter === 'Todos'} />
                  <FilterChip label="Con deuda vencida" punto="error" value={stats?.criticos || 0} onClick={() => setStatusFilter('Críticos')} active={statusFilter === 'Críticos'} />
                  <FilterChip label="F29 pendientes" punto="aviso" value={stats?.f29Pendientes || 0} onClick={() => setStatusFilter('F29 Pendientes')} active={statusFilter === 'F29 Pendientes'} />
                  <FilterChip label="Sin vencidos" value={stats?.alDia || 0} onClick={() => setStatusFilter('Al Día')} active={statusFilter === 'Al Día'} />
                  {/* PRECIO DESCALZADO · cobran distinto a lo que dice su tramo.
                      Solo se dibuja si hay alguno: un cero permanente es ruido.
                      Medido el 04-09-2026: 32 empresas, 16 de menos y 16 de más. */}
                  {descalzados > 0 && (
                    <FilterChip label="Precio descalzado" punto="aviso" value={descalzados}
                      onClick={() => setStatusFilter('Precio descalzado')}
                      active={statusFilter === 'Precio descalzado'} />
                  )}
                </div>
              </div>
            )}

            {/* BÚSQUEDA + DESPLEGABLES. `flex-wrap`: no caben en una fila de
                390 px; sin envolver, el último quedaba cortado contra el borde. */}
            <div className="barra-filtros flex flex-wrap gap-2 flex-shrink-0">
                <div className="relative flex-1 min-w-[200px]">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                    <input
                        type="text"
                        aria-label="Buscar clientes por nombre, RUT, correo, teléfono, representante, giro o comuna"
                        placeholder="Buscar por nombre, RUT, quien pagó, correo o teléfono"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="w-full h-9 bg-white border border-[#e8e2d6] rounded-lg pl-9 pr-8 text-[13px] text-slate-900 outline-none focus:border-[#199b4d] focus:ring-2 focus:ring-[#199b4d]/15 transition-colors placeholder:text-slate-400"
                    />
                    {searchTerm && (
                        <button onClick={() => setSearchTerm('')} aria-label="Borrar la búsqueda"
                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-700">
                            <X size={14} />
                        </button>
                    )}
                </div>
                <div className="relative shrink-0 max-w-full">
                    <select
                        value={typeFilter}
                        onChange={(e) => setTypeFilter(e.target.value)}
                        aria-label="Filtrar por tipo de cliente"
                        className={SELECT}
                    >
                        <option value="Todos">Todos los tipos</option>
                        <option value="Empresa">Empresas</option>
                        <option value="Persona">Personas</option>
                    </select>
                    <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={14} />
                </div>
                <div className="relative shrink-0 max-w-full">
                    <select
                        value={planFilter}
                        onChange={(e) => setPlanFilter(e.target.value)}
                        aria-label="Filtrar por plan"
                        className={SELECT}
                    >
                        <option value="Todos">Todos los planes</option>
                        {planes.map(p => <option key={p.id} value={p.nombre}>{p.nombre}</option>)}
                    </select>
                    <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={14} />
                </div>
                {/* Filtrar por quién lleva cada cliente. Antes solo aparecía dentro
                    de "Creadas por usuarios", que es una pestaña que casi nunca se
                    usa: en la práctica no había forma de mirar la lista y ver de
                    quién es cada cliente. */}
                {esAdminMaster && creadores.length > 1 && (
                  <div className="entera relative shrink-0 max-w-full">
                      <select
                          value={creadorFilter}
                          onChange={(e) => setCreadorFilter(e.target.value)}
                          aria-label="Filtrar por quién lleva el cliente"
                          title="Filtrar por quién lleva el cliente"
                          className={SELECT}
                      >
                          <option value="Todos">Todos los responsables</option>
                          {creadores.map(nombre => <option key={nombre} value={nombre}>{nombre}</option>)}
                      </select>
                      <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={14} />
                  </div>
                )}
            </div>

            {/* Contador de resultados y modo selección */}
            <div className="flex items-center justify-between flex-shrink-0 min-h-[20px]">
                <div className="flex items-center gap-4 text-[12.5px]">
                    <span className="text-slate-500">
                        <span className="font-semibold text-slate-900 tabular-nums">{sortedClients.length}</span> {soloLectura
                            ? (sortedClients.length === 1 ? 'empresa' : 'empresas')
                            : (sortedClients.length === 1 ? 'cliente' : 'clientes')}
                    </span>
                    {soloLectura ? null : !selectMode ? (
                        <button onClick={() => setSelectMode(true)} className="flex items-center gap-1.5 text-slate-500 hover:text-slate-900 transition-colors">
                            <CheckSquare size={13} /> Seleccionar
                        </button>
                    ) : (
                        <>
                            <button onClick={toggleAll} className="flex items-center gap-1.5 font-medium text-emerald-600 hover:text-[#147f3f] transition-colors">
                                <CheckSquare size={13} /> {allVisibleSelected ? 'Quitar todos' : 'Seleccionar todos'}
                            </button>
                            <button onClick={exitSelectMode} className="flex items-center gap-1 text-slate-500 hover:text-slate-900 transition-colors">
                                <X size={13} /> Cancelar
                            </button>
                        </>
                    )}
                </div>
                {sortBy && (
                    <button onClick={() => { setSortBy(null); setSortDir('asc'); }} className="text-[12.5px] text-slate-500 hover:text-slate-900 transition-colors">
                        Quitar orden
                    </button>
                )}
            </div>

            {/* BARRA DE ACCIONES MASIVAS */}
            {selectedIds.size > 0 && (
                <div className="flex items-center flex-wrap gap-2 flex-shrink-0 bg-white border border-[#e8e2d6] rounded-lg px-3 py-2 shadow-sm">
                    <span className="text-[13px] font-medium text-slate-900 tabular-nums">{selectedIds.size} seleccionado(s)</span>
                    <div className="h-4 w-px bg-[#e8e2d6] mx-1" />
                    {/* Registrar el pago marca los cobros pendientes del cliente.
                        "No pagado" ya no existe: un cliente debe o no debe según sus
                        cobros, no según lo que alguien apunte a mano. */}
                    <button onClick={bulkPagar} className="flex items-center gap-1.5 h-8 px-3 rounded-lg text-[12.5px] font-medium text-white bg-emerald-600 hover:bg-[#126535] transition-colors">
                        <CheckCircle2 size={14} /> Registrar pago
                    </button>
                    {/* ASIGNAR RESPONSABLE · 101 de 103 empresas no tenían uno
                        porque solo se podía elegir al crear la empresa. */}
                    {asignando ? (
                        <select autoFocus defaultValue=""
                            onChange={(e) => bulkResponsable(e.target.value)}
                            onBlur={() => setAsignando(false)}
                            className="h-8 text-[12.5px] bg-white border border-[#199b4d]/50 rounded-lg px-2 outline-none">
                            <option value="" disabled>Elige a quién…</option>
                            {(ejecutivos || []).map(u => (
                                <option key={u.id} value={u.id}>{u.nombre}</option>
                            ))}
                            <option value="">— Sin responsable —</option>
                        </select>
                    ) : (
                        <button onClick={() => setAsignando(true)}
                            className="flex items-center gap-1.5 h-8 px-3 rounded-lg text-[12.5px] font-medium text-slate-700 bg-white border border-[#e8e2d6] hover:bg-slate-50 transition-colors">
                            <UserPlus size={14} /> Asignar responsable
                        </button>
                    )}
                    {/* Borrar un cliente es solo del administrador (el servidor
                        lo exige desde el 02-10-2026): a los demás no se les
                        ofrece un botón que siempre fallaría. */}
                    {esAdminMaster && (
                    <button onClick={bulkDelete} className="flex items-center gap-1.5 h-8 px-3 rounded-lg text-[12.5px] font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 transition-colors">
                        <Trash2 size={14} /> Eliminar
                    </button>
                    )}
                    <button onClick={clearSel} className="ml-auto flex items-center gap-1 text-[12.5px] text-slate-500 hover:text-slate-900 transition-colors">
                        <X size={13} /> Limpiar
                    </button>
                </div>
            )}

            {/* ================================================================
                LISTA DE CLIENTES · dos vistas de los MISMOS datos
                ----------------------------------------------------------------
                Desde `lg` va la tabla; más abajo, una tarjeta por cliente. Las
                dos leen de `derivar()`, así que no pueden decir cosas distintas.
                ================================================================ */}

            {/* TABLA — desde 1024px */}
            <div className="hidden lg:flex flex-1 overflow-hidden rounded-xl border border-[#e8e2d6] bg-white flex-col">
              <div className="overflow-auto flex-1">
                <table className="w-full min-w-[760px] text-left border-collapse">
                  <thead className="bg-[#faf8f4] sticky top-0 z-10">
                    <tr className="border-b border-[#e8e2d6]">
                      {selectMode && <th className="pl-4 pr-1 py-2.5 w-8" />}
                      <th className={TH}>
                        <button onClick={() => toggleSort('cliente')} className={BOTON_TH}>
                          Cliente <SortIcon col="cliente" />
                        </button>
                      </th>
                      {/* Score y Responsable salieron de la tabla: ocupaban dos
                          columnas para un dato que casi nunca se mira acá. Los
                          dos siguen estando en la ficha del cliente. */}
                      <th className={TH}>
                        <button onClick={() => toggleSort('plan')} className={BOTON_TH}>Plan <SortIcon col="plan" /></button>
                      </th>
                      <th className={TH}>Contacto</th>
                      <th className={TH}>Estado</th>
                      {/* ÚLTIMA FACTURA · pedido el 04-09-2026: saber cuándo se
                          le facturó por última vez y con qué folio sin tener que
                          abrir la ficha de cada cliente. */}
                      <th className={TH}>Última factura</th>
                      <th className={`${TH} text-right`}>
                        <button onClick={() => toggleSort('neto')} className={`${BOTON_TH} ml-auto`}>
                          Neto mensual <SortIcon col="neto" />
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedClients.map((client) => {
                      const {
                        razonSocial, rut, completitud, plan, importante,
                        ultimoFolio, ultimaEmision, facturasDelMes, responsableNombre,
                        sugerido, difPrecio, descalzado,
                        whatsapp, correo, neto, netoDelPlan,
                        tieneImportante, pSt, fSt, cSt, tituloFicha,
                      } = derivar(client);
                      const elegido = selectedClientId === client.id;

                      return (
                        <tr
                          key={client.id}
                          onClick={() => onClientSelect(client)}
                          className={`border-b border-[#f1ece3] last:border-b-0 align-top transition-colors cursor-pointer ${
                            elegido ? 'bg-emerald-50/70' : selectedIds.has(client.id) ? 'bg-emerald-50/40' : 'hover:bg-[#faf8f4]'}`}
                        >
                          {selectMode && (
                            <td className="pl-4 pr-1 py-3" onClick={(e) => toggleRow(client.id, e)}>
                              <input type="checkbox" checked={selectedIds.has(client.id)} onChange={(e) => toggleRow(client.id, e)} onClick={(e) => e.stopPropagation()} className="w-3.5 h-3.5 mt-0.5 accent-[#199b4d] cursor-pointer" />
                            </td>
                          )}
                          <td className="px-2.5 min-[1500px]:px-4 py-3">
                            <div className="flex flex-col min-w-0 gap-0.5">
                               <span className="font-medium text-slate-900 text-[13px] leading-snug truncate max-w-[210px] min-[1400px]:max-w-[280px]" title={razonSocial}>{razonSocial}</span>
                               <span className="text-[12px] text-slate-500 tabular-nums">{rut}</span>
                               {/* RESPONSABLE y FICHA en una línea discreta: los dos son
                                   datos de la oficina, no del cliente. Lo que no hay no
                                   ocupa lugar (97 de 99 empresas no tenían responsable). */}
                               {(responsableNombre || (!soloLectura && completitud < 100)) && (
                                 <span className="flex items-center gap-2 text-xs text-slate-400 mt-0.5">
                                   {responsableNombre && (
                                     <span className="truncate max-w-[140px]" title={`Responsable del servicio: ${responsableNombre}`}>{responsableNombre}</span>
                                   )}
                                   {responsableNombre && !soloLectura && completitud < 100 && <span className="text-slate-300">·</span>}
                                   {!soloLectura && <FichaMini completitud={completitud} titulo={tituloFicha} />}
                                 </span>
                               )}
                            </div>
                          </td>

                          <td className="px-2.5 min-[1500px]:px-4 py-3">
                             <span className={`inline-block px-2 py-0.5 rounded-md text-xs font-medium border max-w-[118px] min-[1500px]:max-w-[140px] truncate ${getPlanColor(plan)}`} title={plan}>{plan}</span>
                          </td>

                          <td className="px-2.5 min-[1500px]:px-4 py-3">
                             <div className="flex flex-col items-start gap-1">
                                {tieneImportante && (
                                    <span className="flex items-center gap-1 text-[12px] font-medium text-red-700 max-w-[200px]" title={importante}>
                                        <AlertTriangle size={12} className="shrink-0" /> <span className="truncate">{importante}</span>
                                    </span>
                                )}
                                {/* Teléfono Y correo, no uno u otro: el correo es el dato
                                    con el que salen los recordatorios de pago. */}
                                {contactoValido(whatsapp) && (
                                    <a href={enlaceWa(whatsapp) || undefined} target="_blank" rel="noreferrer" title="Abrir WhatsApp" className="flex items-center gap-1.5 whitespace-nowrap text-[12.5px] text-slate-700 hover:text-[#15803f] transition-colors tabular-nums" onClick={(e) => e.stopPropagation()}>
                                        <MessageSquare size={13} className="shrink-0 text-emerald-600" /> {whatsapp}
                                    </a>
                                )}
                                {correo && correo !== 'SIN_DATO' ? (
                                    <span className="flex items-center gap-1.5 group/mail max-w-[176px] min-[1500px]:max-w-[210px]">
                                        <Mail size={13} className="shrink-0 text-slate-400" />
                                        <span className="text-[12px] text-slate-500 truncate" title={correo}>{correo}</span>
                                        <button
                                            onClick={(e) => { e.stopPropagation(); copiar(correo, 'Correo copiado'); }}
                                            title="Copiar el correo"
                                            aria-label={`Copiar el correo de ${razonSocial}`}
                                            className="shrink-0 text-slate-300 hover:text-[#15803f] opacity-0 group-hover/mail:opacity-100 focus:opacity-100 transition-opacity">
                                            <Copy size={12} />
                                        </button>
                                    </span>
                                ) : !contactoValido(whatsapp) && (
                                    <span className="text-[12px] text-slate-400">Sin contacto</span>
                                )}
                             </div>
                          </td>

                          {/* ESTADO · uno por línea: lo que debe hoy (con IVA), la
                              factura del mes pasado y el F29. Lo que está bien va
                              sin fondo (ver sistema/Estado.jsx): solo resalta lo
                              que pide hacer algo. */}
                          <td className="px-2.5 min-[1500px]:px-4 py-3">
                             <div className="flex flex-col items-start gap-0.5">
                                <Estado tono={pSt.tono} title={pSt.title}>{pSt.label}</Estado>
                                <Estado tono={cSt.tono}
                                      title={`${cSt.title || ''}\n\nEsta es la factura de ${MES_PASADO.toLowerCase()}. La etiqueta de arriba es lo que debe hoy, con IVA: son cosas distintas.`}>
                                    {cSt.label}
                                </Estado>
                                <Estado tono={fSt.tono} title={fSt.title}>{fSt.label}</Estado>
                             </div>
                          </td>

                          {/* ÚLTIMA FACTURA · folio y cuándo se emitió. Si lleva más
                              de una este mes se dice al lado: desde que se permiten
                              varias por mes, el folio solo no lo dice. */}
                          <td className="px-2.5 min-[1500px]:px-4 py-3">
                             {ultimoFolio ? (
                                <div className="flex flex-col gap-0.5">
                                    <span className="text-[12.5px] font-medium text-slate-700 tabular-nums">
                                        N° {ultimoFolio}
                                        {facturasDelMes > 1 && (
                                            <span className="ml-1.5 text-xs font-medium text-slate-500 bg-slate-100 rounded px-1 py-px"
                                                  title={`${facturasDelMes} facturas emitidas este mes`}>
                                                +{facturasDelMes - 1}
                                            </span>
                                        )}
                                    </span>
                                    <span className="text-xs text-slate-400 tabular-nums">
                                        {ultimaEmision ? new Date(ultimaEmision).toLocaleDateString('es-CL') : ''}
                                    </span>
                                </div>
                             ) : (
                                <span className="text-[12px] text-slate-400">Sin facturas</span>
                             )}
                          </td>

                          <td className="px-2.5 min-[1500px]:px-4 py-3 text-right">
                             <div className="flex flex-col items-end gap-0.5">
                                 <span className={`text-[13px] font-semibold tabular-nums ${neto > 0 ? 'text-slate-900' : 'text-slate-400'}`}>${(isNaN(neto) ? 0 : neto).toLocaleString('es-CL')}</span>
                                 {netoDelPlan && neto > 0 && (
                                    <span className="text-xs text-slate-400" title="No tiene honorario pactado: Cobranza le cobra el precio de su plan">precio del plan</span>
                                 )}
                                 {/* Plan que no es mensual (Oficina Virtual): no paga cada
                                     mes, paga su plan cuando le toca. Se dice cuánto y cada
                                     cuánto, para que el $0 no parezca un cliente gratis. */}
                                 {netoDelPlan && !sumaAlMes(client.planPeriodicidad) && (
                                    <span className="text-xs text-slate-500" title="Su plan no es mensual: Cobranza se lo factura una vez por período, contado desde la última factura">
                                       plan {precioConPeriodicidad(client.planPrecioBase, client.planPeriodicidad)}
                                    </span>
                                 )}
                                 {/* SI NO CALZA CON SU TRAMO, SE DICE. No se cambia el
                                     precio solo: subirle el precio a un cliente es una
                                     conversación comercial, no un cálculo. */}
                                 {descalzado && (
                                    <Estado tono={difPrecio > 0 ? 'aviso' : 'info'}
                                       title={`Factura lo suficiente para el tramo de $${sugerido.toLocaleString('es-CL')}, y se le cobra $${neto.toLocaleString('es-CL')}.

${difPrecio > 0 ? 'Se le está cobrando de MENOS.' : 'Se le está cobrando de MÁS.'}

Abre la ficha para revisarlo: el precio no se cambia solo.`}>
                                       tramo ${sugerido.toLocaleString('es-CL')}
                                    </Estado>
                                 )}
                             </div>
                          </td>
                        </tr>
                      );
                    })}

                    {sortedClients.length === 0 && (
                      <tr>
                        <td colSpan={6 + (selectMode ? 1 : 0)} className="p-12 text-center">
                          <div className="flex flex-col items-center gap-3">
                            <Users size={22} className="text-slate-300" />
                            <p className="text-slate-500 text-[13px]">{mensajeVacio}</p>
                            {onCrear && vista === 'activos' && !searchTerm && (
                              <button onClick={onCrear} className="h-9 px-4 rounded-lg bg-emerald-600 hover:bg-[#126535] text-white text-[13px] font-medium transition-colors">
                                Crear el primer cliente
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* TARJETAS — hasta 1024px (teléfono y tablet) */}
            <div className="lg:hidden flex-1 min-h-0 overflow-y-auto flex flex-col gap-2 pb-2">
              {sortedClients.map((client) => {
                const {
                  razonSocial, rut, completitud, plan, importante,
                  whatsapp, correo, neto,
                  tieneImportante, pSt, fSt, cSt, tituloFicha,
                } = derivar(client);
                const elegido = selectedClientId === client.id || selectedIds.has(client.id);

                return (
                  <div
                    key={client.id}
                    onClick={() => onClientSelect(client)}
                    className={`flex gap-3 rounded-xl border bg-white p-3.5 transition-colors ${
                      elegido ? 'border-emerald-300 bg-emerald-50/60' : 'border-[#e8e2d6]'}`}
                  >
                    {selectMode && (
                      <input type="checkbox" checked={selectedIds.has(client.id)}
                        onChange={(e) => toggleRow(client.id, e)}
                        onClick={(e) => e.stopPropagation()}
                        className="w-4 h-4 mt-1 accent-[#199b4d] shrink-0" />
                    )}

                    <div className="flex-1 min-w-0 flex flex-col gap-2">
                      {/* Nombre, RUT y monto */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-medium text-slate-900 text-[13.5px] leading-snug truncate" title={razonSocial}>{razonSocial}</p>
                          <p className="text-[12px] text-slate-500 tabular-nums truncate">{rut}</p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className={`text-[13.5px] font-semibold tabular-nums ${neto > 0 ? 'text-slate-900' : 'text-slate-400'}`}>
                            ${(isNaN(neto) ? 0 : neto).toLocaleString('es-CL')}
                          </p>
                          <p className="text-xs text-slate-400">neto mensual</p>
                        </div>
                      </div>

                      {tieneImportante && (
                        <span className="flex items-center gap-1 text-[12px] font-medium text-red-700">
                          <AlertTriangle size={12} className="shrink-0" />
                          <span className="truncate">{importante}</span>
                        </span>
                      )}

                      {/* Plan y estados: en una tarjeta no hay columnas */}
                      <div className="flex items-center gap-1 flex-wrap">
                        <span className={`inline-block px-2 py-0.5 rounded-md text-xs font-medium border ${getPlanColor(plan)}`}>{plan}</span>
                        <Estado tono={pSt.tono} title={pSt.title}>{pSt.label}</Estado>
                        <Estado tono={cSt.tono} title={cSt.title}>{cSt.label}</Estado>
                        <Estado tono={fSt.tono} title={fSt.title}>{fSt.label}</Estado>
                      </div>

                      {/* Contacto: en teléfono estos dos son para TOCAR, no para leer */}
                      {contactoValido(whatsapp) || (correo && correo !== 'SIN_DATO') ? (
                        <div className="flex items-center gap-4 flex-wrap">
                          {contactoValido(whatsapp) && (
                            <a href={enlaceWa(whatsapp) || undefined} target="_blank" rel="noreferrer"
                               onClick={(e) => e.stopPropagation()}
                               className="flex items-center gap-1.5 text-[12.5px] text-slate-700 tabular-nums">
                              <MessageSquare size={13} className="shrink-0 text-emerald-600" /> {whatsapp}
                            </a>
                          )}
                          {correo && correo !== 'SIN_DATO' && (
                            <a href={`mailto:${correo}`} onClick={(e) => e.stopPropagation()}
                               className="flex items-center gap-1.5 min-w-0 text-[12px] text-slate-500">
                              <Mail size={13} className="shrink-0 text-slate-400" />
                              <span className="truncate">{correo}</span>
                            </a>
                          )}
                        </div>
                      ) : null}

                      {/* Completitud de la ficha (solo para la oficina) */}
                      {!soloLectura && completitud < 100 && (
                        <span className="text-xs text-slate-400">
                          <FichaMini completitud={completitud} titulo={tituloFicha} ancho="w-16" />
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}

              {sortedClients.length === 0 && (
                <div className="flex flex-col items-center gap-3 p-10 text-center rounded-xl border border-[#e8e2d6] bg-white">
                  <Users size={22} className="text-slate-300" />
                  <p className="text-slate-500 text-[13px]">{mensajeVacio}</p>
                  {onCrear && vista === 'activos' && !searchTerm && (
                    <button onClick={onCrear} className="h-9 px-4 rounded-lg bg-emerald-600 hover:bg-[#126535] text-white text-[13px] font-medium">
                      Crear el primer cliente
                    </button>
                  )}
                </div>
              )}
            </div>
        </div>
    );
};

export default CrmTableList;
