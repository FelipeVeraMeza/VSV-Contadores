// =====================================================================
// DECLARACIONES MENSUALES · IVA (F29) Y PREVIRED · 20-10-2026
// ---------------------------------------------------------------------
// Un módulo con sus sub-páginas, como Facturación: la navegación entre
// ellas vive en el menú lateral (?sub=dashboard | iva | previred). El
// Dashboard (04-12-2026) muestra el resumen del mes de los dos. Cada una se
// recorta con el permiso de su módulo de origen: el F29 con el de
// Contabilidad y Previred con el de Remuneraciones (el servidor exige lo
// mismo en /api/iva y /api/previred).
// =====================================================================
import React from 'react';
import { useSearchParams, Navigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { LayoutDashboard } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import IvaMensual from '@/components/declaraciones/IvaMensual';
import PreviredMensual from '@/components/declaraciones/PreviredMensual';
import { Encabezado, MenuMes } from '@/components/declaraciones/comunes';
import { periodoQueToca, periodoValido } from '@/lib/declaraciones';

const Tablero = ({ puedeIva, puedePrevired }) => {
    const [params, setParams] = useSearchParams();
    const periodo = periodoValido(params.get('periodo')) || periodoQueToca();
    const setPeriodo = (p) => { const n = new URLSearchParams(params); n.set('periodo', p); setParams(n, { replace: true }); };
    return (
        <div className="h-full flex flex-col gap-4 min-h-0">
            <Encabezado icono={LayoutDashboard} titulo="Declaraciones" derecha={<MenuMes periodo={periodo} onChange={setPeriodo} />} />
            <div className="flex-1 min-h-0 overflow-y-auto pb-20">
                <div className={`grid grid-cols-1 gap-6 items-start ${puedeIva && puedePrevired ? 'lg:grid-cols-2' : 'max-w-3xl'}`}>
                    {puedeIva && <IvaMensual resumen />}
                    {puedePrevired && <PreviredMensual resumen />}
                </div>
            </div>
        </div>
    );
};

const Declaraciones = () => {
    const { user } = useAuth();
    const [params] = useSearchParams();
    const puedeIva = user?.modulos?.puedeVerContabilidad !== false;
    const puedePrevired = user?.modulos?.puedeVerRrhh !== false;
    let sub = ['iva', 'previred'].includes(params.get('sub')) ? params.get('sub') : 'dashboard';
    if (sub === 'iva' && !puedeIva) sub = 'previred';
    if (sub === 'previred' && !puedePrevired) sub = 'iva';
    if (!puedeIva && !puedePrevired) return <Navigate to="/dashboard" replace />;

    return (
        <div className="h-full flex flex-col gap-3 relative">
            {/* IVA y Previred traen su propio encabezado (con el mes a la derecha). */}
            <div className="flex-1 min-h-0">
                <AnimatePresence mode="wait">
                    <motion.div key={sub} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}
                        transition={{ duration: 0.2 }} className="h-full min-h-0">
                        {sub === 'dashboard' ? <Tablero puedeIva={puedeIva} puedePrevired={puedePrevired} />
                            : sub === 'previred' ? <PreviredMensual /> : <IvaMensual />}
                    </motion.div>
                </AnimatePresence>
            </div>
        </div>
    );
};

export default Declaraciones;
