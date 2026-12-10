// ---------------------------------------------------------------------------
// LA EMPRESA DE ARRIBA MANDA · 10-12-2026
// ---------------------------------------------------------------------------
// Pedido en la reunión: «la empresa que selecciono arriba, en todos lados».
// Regla para las pantallas de CARTERA (Declaraciones, Tickets, CRM, Oficina
// Virtual, Comunicaciones, Operación Renta):
//
//   · un CLIENTE elegido arriba  → solo lo de ese cliente
//   · la PRINCIPAL (la firma)    → toda la cartera: los clientes son su trabajo
//   · «Todas las empresas»       → toda la cartera
//
// Las pantallas de LIBROS de una empresa (Contabilidad, RRHH, Bancos,
// Facturación) no usan esto: trabajan siempre sobre la empresa elegida, y con
// la principal muestran los libros propios de la firma.
//
// «Ver todas» suelta el filtro solo en esa pantalla, sin cambiar el selector
// (Contabilidad necesita una empresa elegida). Al cambiar de empresa arriba,
// vuelve a filtrar.
// ---------------------------------------------------------------------------
import { useEffect, useState } from 'react';
import { useAuth } from '@/hooks/useAuth.jsx';

export function useEmpresaDeArriba() {
    const { selectedCompany } = useAuth();
    const id = selectedCompany?.id || null;
    const esPrincipal = selectedCompany?.esPrincipal === true;
    const nombre = selectedCompany?.razonSocial || selectedCompany?.razon_social || '';
    const [verTodas, setVerTodas] = useState(false);
    useEffect(() => { setVerTodas(false); }, [id]);
    // Solo un cliente filtra; la principal y «Todas» ven la cartera.
    const puedeFiltrar = !!id && !esPrincipal;
    const empresaFiltro = puedeFiltrar && !verTodas ? id : null;
    return {
        empresaFiltro,
        nombre: nombre || 'la empresa elegida',
        puedeFiltrar,
        verTodas, setVerTodas,
        // Para filtrar listas en el navegador.
        enAlcance: (empresaId) => !empresaFiltro || empresaId === empresaFiltro,
    };
}
