// =====================================================================
// DECLARACIONES MENSUALES · IVA (F29) Y PREVIRED · 20-10-2026
// ---------------------------------------------------------------------
// Un módulo con dos sub-páginas, como Facturación: la navegación entre
// ellas vive en el menú lateral (?sub=iva | ?sub=previred). Cada una se
// recorta con el permiso de su módulo de origen: el F29 con el de
// Contabilidad y Previred con el de Remuneraciones (el servidor exige lo
// mismo en /api/iva y /api/previred).
// =====================================================================
import React from 'react';
import { useSearchParams, Navigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { useAuth } from '@/hooks/useAuth.jsx';
import IvaMensual from '@/components/declaraciones/IvaMensual';
import PreviredMensual from '@/components/declaraciones/PreviredMensual';

const Declaraciones = () => {
    const { user } = useAuth();
    const [params] = useSearchParams();
    const puedeIva = user?.modulos?.puedeVerContabilidad !== false;
    const puedePrevired = user?.modulos?.puedeVerRrhh !== false;
    let sub = params.get('sub') || (puedeIva ? 'iva' : 'previred');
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
                        {sub === 'previred' ? <PreviredMensual /> : <IvaMensual />}
                    </motion.div>
                </AnimatePresence>
            </div>
        </div>
    );
};

export default Declaraciones;
