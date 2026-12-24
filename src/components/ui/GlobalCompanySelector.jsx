import React, { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Building2, ChevronDown, CheckCircle2, Layers, AlertTriangle, Search, X } from 'lucide-react';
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

    // Las pantallas que necesitan una empresa traen su propio botón «Elegir
    // empresa»: abre esta misma lista sin que haya que buscarla arriba.
    // Con `detail.empresaId` o `detail.todas` (23-12-2026, panel general de
    // Contabilidad) se cambia de inmediato, por el mismo camino que un clic acá:
    // con su aviso y guardada. preventDefault le dice a quien llamó que se hizo.
    const alPedir = React.useRef(null);
    alPedir.current = (e) => {
        const { empresaId, todas } = e.detail || {};
        const opcion = empresaId && opciones.find(o => o.id === empresaId);
        if (opcion) { elegirEmpresa(opcion); e.preventDefault(); }
        else if (todas && user?.rol !== 'Cliente') { elegirConsolidado(); e.preventDefault(); }
        else setIsOpen(true);
    };
    React.useEffect(() => {
        const abrir = (e) => alPedir.current(e);
        window.addEventListener('octopus:elegir-empresa', abrir);
        return () => window.removeEventListener('octopus:elegir-empresa', abrir);
    }, []);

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
                <Building2 size={14} className="text-emerald-600 flex-shrink-0" aria-hidden="true" />
                <span className="truncate">{unicaDelCliente.nombre}</span>
            </div>
        );
    }

    // LA LISTA, UNA SOLA PARA LOS DOS TAMAÑOS (22-12-2026). En el computador cae
    // bajo el botón; en el teléfono sube desde abajo, con filas de 48 px y el
    // nombre completo: en 288 px flotando arriba se cortaban casi todos.
    const lista = (movil) => (
        <>
            <div className={movil ? 'px-4 pb-2' : 'p-2'}>
                <div className="relative">
                    <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                    <input
                        autoFocus={!movil}
                        type="search"
                        aria-label="Buscar empresa por nombre o RUT"
                        placeholder="Buscar por nombre o RUT..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Escape') { setIsOpen(false); setSearch(''); }
                            if (e.key === 'Enter' && q && filtered.length) elegirEmpresa(filtered[0]);
                        }}
                        className={`w-full rounded-lg border border-[#e5ddd0] bg-white pl-9 pr-2 text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none ${movil ? 'h-11 text-base' : 'h-9 text-[13px]'}`}
                    />
                </div>
            </div>
            <div className={`overflow-y-auto overscroll-contain custom-scrollbar ${movil ? 'min-h-0 flex-1 px-2 pb-2' : 'max-h-[min(24rem,60vh)]'}`}>
                {/* Vista consolidada: TODAS las empresas de la organización.
                    Es una vista, no una empresa — por eso va aparte y rotulada como tal. */}
                {/* Al cliente no: el consolidado mezcla sus empresas y
                    los módulos que usa piden una concreta. */}
                {user?.rol !== 'Cliente' && !q && <button
                    onClick={elegirConsolidado}
                    className={`mb-1 flex w-full items-center justify-between gap-2 rounded-lg border-b border-[#efe8dd] px-3 text-left font-medium text-slate-700 hover:bg-slate-100 ${movil ? 'h-12 text-[15px]' : 'h-9 text-[13px]'}`}
                >
                    <span className="flex items-center gap-2"><Layers size={15} className="text-slate-400" />{LABEL_CONSOLIDADO}</span>
                    {!selectedCompany && <CheckCircle2 size={15} className="text-emerald-600" />}
                </button>}

                {error && (
                    <div className="m-1 flex gap-2 rounded-lg bg-amber-50 px-3 py-3 text-xs text-amber-800">
                        <AlertTriangle size={14} className="mt-0.5 flex-shrink-0" />
                        <span>No se pudo cargar la lista de empresas. Revisa tu conexión e inténtalo de nuevo.</span>
                    </div>
                )}
                {isLoading && !error && <div className="px-3 py-4 text-[13px] text-slate-400">Cargando empresas…</div>}
                {!isLoading && !error && filtered.length === 0 && <div className="px-3 py-4 text-[13px] text-slate-400">Ninguna empresa calza con «{search.trim()}».</div>}

                {filtered.map(o => (
                    <button
                        key={o.id}
                        onClick={() => elegirEmpresa(o)}
                        aria-current={selectedCompany?.id === o.id ? 'true' : undefined}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 text-left hover:bg-slate-100 ${movil ? 'min-h-[48px] py-1.5 text-[15px]' : 'min-h-[34px] text-[13px]'} ${o.esPrincipal ? 'font-semibold text-emerald-700' : 'text-slate-700'} ${selectedCompany?.id === o.id ? 'bg-emerald-50' : ''}`}
                        style={{ contentVisibility: 'auto', containIntrinsicSize: movil ? 'auto 48px' : 'auto 34px' }}
                    >
                        <span className={movil ? 'line-clamp-2' : 'truncate'} title={o.nombre}>{o.nombre}</span>
                        <span className="flex flex-shrink-0 items-center gap-1.5">
                            {o.esPrincipal && <span className="text-xs font-medium text-emerald-700">Principal</span>}
                            {selectedCompany?.id === o.id && <CheckCircle2 size={15} className="text-emerald-600" />}
                        </span>
                    </button>
                ))}
            </div>
        </>
    );
    const cerrar = () => { setIsOpen(false); setSearch(''); };
    const esTelefono = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 767px)').matches;

    return (
        <div className="relative">
            <button
                type="button"
                aria-haspopup="listbox" aria-expanded={isOpen}
                title={etiquetaBoton}
                onClick={() => setIsOpen(!isOpen)}
                // El ancho era fijo (w-64 = 256px). En un teléfono de 375px, sumado
                // al botón de menú, la campana y el resto del encabezado, empujaba
                // la barra fuera de la pantalla y dejaba TODA la aplicación con
                // scroll horizontal. Ahora se encoge hasta 140px y crece si hay sitio.
                className={`flex items-center gap-2 bg-white border text-slate-800 text-[13.5px] font-medium px-3 h-10 rounded-lg hover:bg-slate-50 transition-colors min-w-0 w-full md:w-64 lg:w-80 ${
                    !selectedCompany ? 'border-[#e5ddd0]' : 'border-emerald-300 bg-emerald-50/50'} ${
                    recienCambiada ? 'ring-2 ring-[#199b4d] ring-offset-1 border-[#199b4d]' : ''}`}
            >
                {selectedCompany
                    ? <Building2 size={14} className="text-emerald-600" />
                    : <Layers size={16} className="flex-shrink-0 text-slate-400" />}
                <span className="truncate flex-1 text-left">{etiquetaBoton}</span>
                <ChevronDown size={16} className={`flex-shrink-0 text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
            </button>

            {isOpen && (esTelefono ? createPortal(
                <div className="fixed inset-0 z-[95] flex items-end bg-black/40" onClick={cerrar}>
                    <div role="dialog" aria-label="Elegir empresa" className="pie-seguro flex h-[85dvh] w-full flex-col rounded-t-2xl bg-white" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-between py-1.5 pl-5 pr-2">
                            <h2 className="text-[17px] font-semibold text-slate-900">Elige una empresa</h2>
                            <button type="button" aria-label="Cerrar" onClick={cerrar} className="flex h-11 w-11 items-center justify-center text-slate-500"><X size={20} /></button>
                        </div>
                        {lista(true)}
                    </div>
                </div>,
                document.body,
            ) : (
                <>
                    <div className="fixed inset-0 z-40" onClick={cerrar} />
                    <div className="absolute left-0 top-full z-50 mt-2 w-[26rem] max-w-[calc(100vw-2rem)] rounded-xl border border-[#e5ddd0] bg-white p-1.5 shadow-xl shadow-black/[0.08]">
                        {lista(false)}
                    </div>
                </>
            ))}
        </div>
    );
};

export default GlobalCompanySelector;
