// =====================================================================
// OPERACIÓN RENTA · 04-12-2026
// ---------------------------------------------------------------------
// Como Declaraciones: las sub-páginas viven en el menú lateral
// (?sub=dashboard | clientes | novedades | formulario) y el año
// tributario va arriba a la derecha (?anio=). Todo sale del formulario
// que llena el cliente y de las novedades del equipo (PanelRenta.jsx).
//
// Las pestañas que había antes (análisis de operaciones, cálculo de
// impuestos, análisis de socios, gestión de declaraciones) y los botones
// «Recomendaciones IA» y «Generar Borrador F22» se sacaron de la
// pantalla: su servidor responde 501 y no mostraban nada. Sus archivos
// siguen en operacion-renta/ por si se construyen.
// =====================================================================
import React, { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { FileBarChart } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { Encabezado } from '@/components/declaraciones/comunes';
import { ESTADO_RENTA, anioTributarioActual } from '@/lib/rentaFormulario';
import {
    Cargando, ClientesRenta, DashboardRenta, DetalleRenta, FormularioEnlace, NovedadesRenta, usePanelRenta,
} from '@/components/operacion-renta/PanelRenta';

const SUBS = { dashboard: 'Dashboard', clientes: 'Clientes', novedades: 'Novedades', formulario: 'Formulario' };

const OperacionRenta = () => {
    const { user } = useAuth();
    const sid = user?.sessionId;
    const [params, setParams] = useSearchParams();
    const actual = anioTributarioActual();
    const anio = [actual, actual - 1].includes(Number(params.get('anio'))) ? Number(params.get('anio')) : actual;
    const sub = SUBS[params.get('sub')] ? params.get('sub') : 'dashboard';
    const estado = ESTADO_RENTA[params.get('estado')] ? params.get('estado') : null;
    const [abierto, setAbierto] = useState(null);
    const { data, error } = usePanelRenta(sid, anio);

    const cambiar = (cambios) => {
        const n = new URLSearchParams(params);
        for (const [k, v] of Object.entries(cambios)) (v == null ? n.delete(k) : n.set(k, v));
        setParams(n, { replace: true });
    };
    const ir = (destino, extra = {}) => cambiar({ sub: destino, estado: null, ...extra });
    const abrir = (c) => c && setAbierto(c);

    const selectorAnio = (
        <select value={anio} onChange={(e) => cambiar({ anio: e.target.value })} aria-label="Año tributario"
            className="h-9 rounded-lg border border-[#efe8dd] bg-white px-3 text-[13px] text-slate-800">
            {[actual, actual - 1].map((a) => <option key={a} value={a}>Renta {a}</option>)}
        </select>
    );

    let cuerpo;
    if (sub === 'formulario') cuerpo = <FormularioEnlace />;
    else if (error) cuerpo = <p className="text-[13px] text-red-600">{error.message}</p>;
    else if (!data) cuerpo = <Cargando />;
    else if (sub === 'clientes') cuerpo = <ClientesRenta data={data} estado={estado} onEstado={(e) => cambiar({ estado: e })} onAbrir={abrir} />;
    else if (sub === 'novedades') cuerpo = <NovedadesRenta data={data} anio={anio} onAbrir={abrir} />;
    else cuerpo = <DashboardRenta data={data} anio={anio} onAbrir={abrir} onIr={ir} />;

    return (
        <div className="h-full flex flex-col gap-4 min-h-0">
            <Encabezado icono={FileBarChart} titulo={sub === 'dashboard' ? 'Operación Renta' : `Operación Renta · ${SUBS[sub]}`}
                subtitulo="El formulario de cada cliente y las novedades de su renta"
                derecha={sub !== 'formulario' && selectorAnio} />
            <div className="flex-1 min-h-0 overflow-y-auto pb-20">
                <AnimatePresence mode="wait">
                    <motion.div key={sub} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.2 }}>
                        {cuerpo}
                    </motion.div>
                </AnimatePresence>
            </div>
            {abierto && <DetalleRenta key={abierto.id} sid={sid} cliente={abierto} anio={anio} onCerrar={() => setAbierto(null)} />}
        </div>
    );
};

export default OperacionRenta;
