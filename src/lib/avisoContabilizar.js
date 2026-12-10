// «Hay que contabilizar» tras extraer del SII · 10-12-2026 (lado pantalla).
// El servidor deja el aviso (src/utils/avisoContabilizar.js); esto lo abre.
// Lo usan el flotante (components/ui/AvisoContabilizar.jsx) y la campana.

export const TIPO_AVISO_CONTABILIZAR = 'contabilizar_sii';
// Evento de ventana con el que la campana, que es la que recibe el canal en
// vivo, le pasa el aviso nuevo al flotante sin abrir un segundo canal.
export const EVENTO_AVISO_CONTABILIZAR = 'aviso-contabilizar';

// La descripción empieza con «Del dd-mm-aaaa al dd-mm-aaaa»: es el período.
const PERIODO = /Del (\d{2})-(\d{2})-(\d{4}) al (\d{2})-(\d{2})-(\d{4})/;
export const periodoDelAviso = (descripcion) => {
    const m = PERIODO.exec(descripcion || '');
    return m ? { desde: `${m[3]}-${m[2]}-${m[1]}`, hasta: `${m[6]}-${m[5]}-${m[4]}` } : null;
};

/**
 * Lleva al panel de contabilización de ESA empresa, directo a la revisión (la
 * lista de asientos con su número de cuenta), con el período del aviso.
 *
 * Si arriba hay otra empresa, se cambia y se avisa: contabilizar con la empresa
 * equivocada elegida es justo lo que no puede pasar.
 */
export const abrirAvisoContabilizar = ({ aviso, navigate, selectedCompany, setSelectedCompany, toast }) => {
    const p = periodoDelAviso(aviso.descripcion);
    const empresaId = aviso.empresaId || aviso.entidadId;
    if (!p || !empresaId) { navigate('/contabilidad?sub=dashboard'); return; }
    if (selectedCompany?.id !== empresaId) {
        const nombre = aviso.razonSocial || String(aviso.titulo || '').replace(/^Hay que contabilizar /, '');
        const empresa = { id: empresaId, razon_social: nombre, razonSocial: nombre, esPrincipal: aviso.esPrincipal === true };
        setSelectedCompany(empresa);
        try {
            localStorage.setItem('selectedCompany', JSON.stringify(empresa));
            localStorage.removeItem('companyScope');
        } catch { /* sin almacenamiento, igual queda elegida en pantalla */ }
        toast?.({ title: `Ahora estás en ${nombre}`, description: 'Para contabilizar lo que se extrajo del SII.' });
    }
    const q = new URLSearchParams({
        sub: 'compras', contabilizar: '1', revision: '1', desde: p.desde, hasta: p.hasta, empresa: empresaId,
    });
    navigate(`/contabilidad?${q}`);
};
