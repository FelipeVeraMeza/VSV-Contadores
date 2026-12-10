// =====================================================================
// AVISO FLOTANTE · «HAY QUE CONTABILIZAR» · 10-12-2026
// ---------------------------------------------------------------------
// Después de extraer del SII, a quien lanzó la extracción le aparece esto
// abajo a la derecha, en cualquier pantalla: qué empresa, qué período y
// cuántos documentos. «Revisar y contabilizar» abre el panel de Compras y
// Ventas directo en la revisión —cada asiento con su número de cuenta— y
// ahí se contabiliza. No contabiliza nada solo.
//
// Lo trae del servidor al entrar y cada 2 minutos, y en vivo cuando la
// campana recibe el aviso (evento de ventana). «Después» lo esconde en esta
// sesión del navegador; sigue en la campana sin leer.
// =====================================================================
import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { FileCheck, X } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { toast } from '@/components/ui/use-toast';
import { avisosContabilizarApi, marcarNotificacionesApi } from '@/services/crmService';
import { abrirAvisoContabilizar, periodoDelAviso, EVENTO_AVISO_CONTABILIZAR } from '@/lib/avisoContabilizar';

const CLAVE_DESPUES = 'avisoContabilizarDespues';
const leerDespues = () => { try { return new Set(JSON.parse(sessionStorage.getItem(CLAVE_DESPUES) || '[]')); } catch { return new Set(); } };
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const mesAnio = (iso) => `${MESES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const periodoTexto = (p) => {
    if (!p) return '';
    const a = mesAnio(p.desde), b = mesAnio(p.hasta);
    return a === b ? a : `${a} a ${b}`;
};
// «… se extrajeron del SII 3 compras y 1 venta. …» → «3 compras y 1 venta»
const cuantos = (d) => /SII (.+?)\./.exec(d || '')?.[1] || '';

export default function AvisoContabilizar() {
    const { user, selectedCompany, setSelectedCompany } = useAuth();
    const navigate = useNavigate();
    const sid = user?.sessionId;
    const [avisos, setAvisos] = useState([]);
    const [despues, setDespues] = useState(leerDespues);

    const cargar = useCallback(async () => {
        if (!sid) return;
        try {
            const r = await avisosContabilizarApi(sid);
            const d = await r.json();
            if (d.success) setAvisos(d.avisos || []);
        } catch { /* sin red se queda como estaba */ }
    }, [sid]);

    useEffect(() => {
        cargar();
        const id = setInterval(cargar, 120000);
        // La campana avisa cuando llega uno en vivo: se vuelve a pedir la lista
        // (trae el nombre de la empresa y si es la principal).
        const alLlegar = () => cargar();
        window.addEventListener(EVENTO_AVISO_CONTABILIZAR, alLlegar);
        return () => { clearInterval(id); window.removeEventListener(EVENTO_AVISO_CONTABILIZAR, alLlegar); };
    }, [cargar]);

    const visibles = avisos.filter(a => !despues.has(a.id));
    if (!visibles.length) return null;

    const abrir = (a) => {
        marcarNotificacionesApi(sid, a.id).catch(() => {});
        setAvisos(prev => prev.filter(x => x.id !== a.id));
        abrirAvisoContabilizar({ aviso: a, navigate, selectedCompany, setSelectedCompany, toast });
    };
    const masTarde = (ids) => {
        const s = new Set([...despues, ...ids]);
        setDespues(s);
        try { sessionStorage.setItem(CLAVE_DESPUES, JSON.stringify([...s])); } catch { /* */ }
    };

    // En un portal: vive en el encabezado, y un `fixed` dentro de un contenedor
    // con transform o filtro queda atrapado en él.
    return createPortal(
        <div className="fixed bottom-4 right-4 z-[90] w-[23rem] max-w-[calc(100vw-2rem)] rounded-xl border border-amber-200 bg-white shadow-2xl"
            role="alertdialog" aria-label="Hay que contabilizar">
            <div className="flex items-start gap-2.5 border-b border-amber-100 bg-amber-50/70 px-4 py-3 rounded-t-xl">
                <FileCheck className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-semibold text-slate-900">Hay que contabilizar</p>
                    <p className="text-[12px] text-slate-600">
                        {visibles.length === 1 ? 'La extracción del SII trajo documentos nuevos.' : `La extracción del SII trajo documentos de ${visibles.length} empresas.`}
                    </p>
                </div>
                <button type="button" onClick={() => masTarde(visibles.map(a => a.id))} title="Después (sigue en la campana)"
                    className="text-slate-400 hover:text-slate-700"><X size={16} /></button>
            </div>
            <ul className="max-h-72 overflow-y-auto divide-y divide-[#f3eee6]">
                {visibles.map(a => (
                    <li key={a.id} className="px-4 py-2.5 flex items-center gap-3">
                        <div className="min-w-0 flex-1">
                            <p className="text-[13px] font-medium text-slate-800 truncate" title={a.razonSocial}>{a.razonSocial || 'Empresa'}</p>
                            <p className="text-[12px] text-slate-500">{periodoTexto(periodoDelAviso(a.descripcion))} · {cuantos(a.descripcion)}</p>
                        </div>
                        <button type="button" onClick={() => abrir(a)}
                            className="shrink-0 h-8 rounded-lg bg-emerald-700 px-3 text-[12px] font-medium text-white hover:bg-emerald-800">
                            Revisar y contabilizar
                        </button>
                    </li>
                ))}
            </ul>
        </div>,
        document.body,
    );
}
