import React, { useState, useMemo } from 'react';
import { Building2, ChevronDown, CheckCircle2, Layers, AlertTriangle } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { useBunkerData } from '../crm/crmData';
import { useEmpresasLista } from '@/hooks/useEmpresasLista';
import { toast } from '@/components/ui/use-toast';

const LABEL_CONSOLIDADO = 'Todas las empresas';

const GlobalCompanySelector = () => {
    const { user, selectedCompany, setSelectedCompany } = useAuth();
    // Lista completa y confiable de empresas de la organización (incluye la principal).
    const { empresas, isLoading, error } = useEmpresasLista();
    // Datos ricos del CRM (RUT, credenciales SII…): solo existen para la cartera vigente.
    const { clients } = useBunkerData();
    const [isOpen, setIsOpen] = useState(false);
    // El selector se ilumina un momento al cambiar. El aviso se lee y se va;
    // esto lleva la vista AL SITIO donde vive la respuesta, que es lo que uno
    // va a mirar la próxima vez que dude.
    const [recienCambiada, setRecienCambiada] = useState(false);
    const [search, setSearch] = useState('');

    const porId = useMemo(() => new Map((clients || []).map(c => [c.id, c])), [clients]);

    // Cada opción lleva el objeto más completo disponible: si la empresa está en el
    // CRM se conserva tal cual (los módulos leen de ahí el RUT y la clave del SII);
    // si no está (la principal y las fuera de cartera), se arma uno mínimo válido.
    const opciones = useMemo(() => (empresas || []).map(e => ({
        id: e.id,
        nombre: e.razonSocial,
        // RUT sin puntos ni guion, solo para buscar; no se muestra.
        rut: String(e.rut || porId.get(e.id)?.rut || '').toLowerCase().replace(/[^0-9k]/g, ''),
        esPrincipal: e.esPrincipal,
        empresa: {
            ...(porId.get(e.id) || {}),
            id: e.id,
            razon_social: e.razonSocial,
            razonSocial: e.razonSocial,
            esPrincipal: e.esPrincipal,
        },
    })), [empresas, porId]);

    // Busca por nombre o por RUT (14-12-2026), pero la lista muestra siempre el
    // nombre. El RUT se compara sin puntos ni guion: «76.123.456-7», «761234567»
    // y «76123456» encuentran la misma empresa.
    const q = search.trim().toLowerCase();
    // Solo se busca por RUT si lo escrito parece un RUT: «Inversiones 2020» no
    // debe traer las empresas cuyo RUT contiene 2020.
    const qRut = /^[0-9.\-\sk]+$/.test(q) ? q.replace(/[^0-9k]/g, '') : '';
    const filtered = q
        ? opciones.filter(o => o.nombre.toLowerCase().includes(q)
            || (qRut.length >= 3 && o.rut.includes(qRut)))
        : opciones;

    // CAMBIAR DE EMPRESA AVISA (10-09-2026).
    //
    // Antes no pasaba NADA visible: el botón cambiaba de texto y ya. Víctor lo
    // dijo en la reunión: «no sé si es la empresa nueva o qué».
    //
    // No es un detalle de comodidad. En contabilidad se contabiliza contra la
    // empresa activa, y en facturación se emite contra ella. Mirar una pantalla
    // llena de números sin estar seguro de a quién pertenecen es como se
    // contabiliza en la empresa equivocada.
    //
    // El aviso dice el nombre completo —no «empresa cambiada»— porque el
    // problema es justamente saber CUÁL.
    const elegirEmpresa = (opcion) => {
        const anterior = selectedCompany
            ? (selectedCompany.razon_social || selectedCompany.razonSocial)
            : LABEL_CONSOLIDADO;
        setSelectedCompany(opcion.empresa);
        localStorage.setItem('selectedCompany', JSON.stringify(opcion.empresa));
        // Deja de estar en modo consolidado.
        localStorage.removeItem('companyScope');
        setIsOpen(false);
        setSearch('');
        setRecienCambiada(true);
        if (opcion.nombre !== anterior) {
            toast({
                title: `Ahora estás en ${opcion.nombre}`,
                description: `Antes: ${anterior}. Todo lo que hagas se guarda en esta empresa.`,
            });
        }
    };

    const elegirConsolidado = () => {
        const anterior = selectedCompany
            ? (selectedCompany.razon_social || selectedCompany.razonSocial)
            : null;
        setSelectedCompany(null);
        localStorage.removeItem('selectedCompany');
        // Marca que el consolidado fue una elección deliberada, para que al recargar
        // no se vuelva a seleccionar sola la empresa principal.
        localStorage.setItem('companyScope', 'ALL');
        setIsOpen(false);
        setSearch('');
        setRecienCambiada(true);
        // El consolidado se avisa igual, y con más razón: es el modo donde uno
        // ve datos de TODAS las empresas juntas y puede confundirlos con los de
        // una sola.
        if (anterior) {
            toast({
                title: 'Ahora ves todas las empresas',
                description: `Antes: ${anterior}. Los datos que aparecen son de la cartera completa.`,
            });
        }
    };

    // Se apaga solo. `selectedCompany?.id` en las dependencias: sin eso, elegir
    // otra empresa mientras el destello sigue encendido no lo reiniciaba.
    React.useEffect(() => {
        if (!recienCambiada) return;
        const t = setTimeout(() => setRecienCambiada(false), 2600);
        return () => clearTimeout(t);
    }, [recienCambiada, selectedCompany?.id]);

    const etiquetaBoton = selectedCompany
        ? (selectedCompany.razon_social || selectedCompany.razonSocial)
        : LABEL_CONSOLIDADO;

    // UN CLIENTE CON UNA SOLA EMPRESA (28-10-2026) no tiene nada que elegir: un
    // desplegable con buscador para una opción hace pensar que falta algo. Se
    // muestra el nombre fijo y, si todavía no estaba elegida, se elige sola.
    const unicaDelCliente = user?.rol === 'Cliente' && !isLoading && opciones.length === 1 ? opciones[0] : null;
    React.useEffect(() => {
        if (unicaDelCliente && selectedCompany?.id !== unicaDelCliente.id) {
            setSelectedCompany(unicaDelCliente.empresa);
            localStorage.setItem('selectedCompany', JSON.stringify(unicaDelCliente.empresa));
        }
    }, [unicaDelCliente?.id]); // eslint-disable-line react-hooks/exhaustive-deps

    if (unicaDelCliente) {
        return (
            <div className="flex items-center gap-2 bg-white border border-[#e5ddd0] text-slate-700 text-xs font-bold px-3 sm:px-4 py-2 rounded-xl min-w-0 max-w-[180px] sm:max-w-xs lg:max-w-sm"
                title={unicaDelCliente.nombre}>
                <Building2 size={14} className="text-[#199b4d] flex-shrink-0" aria-hidden="true" />
                <span className="truncate">{unicaDelCliente.nombre}</span>
            </div>
        );
    }

    return (
        <div className="relative">
            <button
                onClick={() => setIsOpen(!isOpen)}
                // El ancho era fijo (w-64 = 256px). En un teléfono de 375px, sumado
                // al botón de menú, la campana y el resto del encabezado, empujaba
                // la barra fuera de la pantalla y dejaba TODA la aplicación con
                // scroll horizontal. Ahora se encoge hasta 140px y crece si hay sitio.
                className={`flex items-center gap-2 bg-white border text-slate-700 text-xs font-black uppercase px-3 sm:px-4 py-2 rounded-xl hover:bg-slate-50 transition-all min-w-0 w-[140px] sm:w-56 lg:w-64 shadow-sm ${
                    !selectedCompany ? 'border-dashed border-[#199b4d]' : 'border-[#e5ddd0]'} ${
                    recienCambiada ? 'ring-2 ring-[#199b4d] ring-offset-1 border-[#199b4d]' : ''}`}
            >
                {selectedCompany
                    ? <Building2 size={14} className="text-[#199b4d]" />
                    : <Layers size={14} className="text-slate-400" />}
                <span className="truncate flex-1 text-left">{etiquetaBoton}</span>
                <ChevronDown size={14} />
            </button>

            {isOpen && (
                <>
                    <div className="fixed inset-0 z-40" onClick={() => setIsOpen(false)} />
                    {/* `w-72` fijo se salía por el borde en pantallas angostas.
                        Con `max-w-[calc(100vw-2rem)]` nunca pasa del ancho visible. */}
                    <div className="absolute top-full right-0 mt-2 w-72 max-w-[calc(100vw-2rem)] bg-white border border-[#e5ddd0] rounded-xl shadow-xl shadow-black/[0.08] p-2 z-50">
                        <div className="p-2">
                            <input
                                autoFocus
                                placeholder="Buscar por nombre o RUT..."
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                                className="w-full bg-white border border-[#e5ddd0] rounded-lg p-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#199b4d]"
                            />
                        </div>

                        <div className="max-h-60 overflow-y-auto custom-scrollbar">
                            {/* Vista consolidada: TODAS las empresas de la organización.
                                Es una vista, no una empresa — por eso va aparte y rotulada como tal. */}
                            {/* Al cliente no: el consolidado mezcla sus empresas y
                                los módulos que usa piden una concreta. */}
                            {user?.rol !== 'Cliente' && <button
                                onClick={elegirConsolidado}
                                className="w-full text-left px-4 py-2 text-xs text-slate-600 hover:bg-slate-100 rounded-lg border-b border-[#efe8dd] font-bold uppercase tracking-widest flex items-center justify-between gap-2"
                            >
                                <span className="flex items-center gap-2"><Layers size={12} />{LABEL_CONSOLIDADO}</span>
                                {!selectedCompany && <CheckCircle2 size={12} className="text-[#199b4d]" />}
                            </button>}

                            {error && (
                                <div className="px-4 py-4 text-[11px] text-amber-700 bg-amber-50 rounded-lg m-1 flex gap-2">
                                    <AlertTriangle size={14} className="flex-shrink-0 mt-0.5" />
                                    <span>No se pudo cargar la lista de empresas. Reinicia el backend e inténtalo de nuevo.</span>
                                </div>
                            )}

                            {isLoading && !error && (
                                <div className="px-4 py-4 text-xs text-slate-400">Cargando empresas…</div>
                            )}

                            {!isLoading && !error && filtered.length === 0 && (
                                <div className="px-4 py-4 text-xs text-slate-400">Sin resultados</div>
                            )}

                            {filtered.map(o => (
                                <button
                                    key={o.id}
                                    onClick={() => elegirEmpresa(o)}
                                    className={`w-full text-left px-4 py-2 text-xs rounded-lg flex items-center justify-between gap-2 hover:bg-slate-100 ${o.esPrincipal ? 'text-[#199b4d] font-bold border-b border-[#efe8dd]' : 'text-slate-700'}`}
                                >
                                    <span className="truncate">{o.nombre}</span>
                                    <span className="flex items-center gap-1.5 flex-shrink-0">
                                        {o.esPrincipal && <span className="text-[9px] uppercase tracking-widest text-[#199b4d]">Principal</span>}
                                        {selectedCompany?.id === o.id && <CheckCircle2 size={12} className="text-[#199b4d]" />}
                                    </span>
                                </button>
                            ))}
                        </div>
                    </div>
                </>
            )}
        </div>
    );
};

export default GlobalCompanySelector;
