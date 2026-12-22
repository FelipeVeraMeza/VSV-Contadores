// =====================================================================
// OPERACIÓN RENTA · 04-12-2026
// ---------------------------------------------------------------------
// Como Declaraciones: las sub-páginas viven en el menú lateral
// (?sub=dashboard | clientes | novedades | formulario) y el año va
// arriba a la derecha (?anio=, el año TRIBUTARIO; en pantalla «Renta 2026»
// para el tributario 2027, ver anioDeLaRenta). Todo sale del formulario
// que llena el cliente y de las novedades del equipo (PanelRenta.jsx).
//
// Las pestañas que había antes (análisis de operaciones, cálculo de
// impuestos, análisis de socios, gestión de declaraciones) y los botones
// «Recomendaciones IA» y «Generar Borrador F22» se sacaron de la
// pantalla: su servidor responde 501 y no mostraban nada. Sus archivos
// siguen en operacion-renta/ por si se construyen.
// =====================================================================
import React, { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { FileBarChart } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useEmpresaDeArriba } from '@/hooks/useEmpresaDeArriba';
import AvisoEmpresaDeArriba from '@/components/ui/AvisoEmpresaDeArriba';
import { Encabezado, Pildoras } from '@/components/declaraciones/comunes';
import {
    ESTADO_RENTA, GRUPO_RENTA, anioDeLaRenta, anioTributarioActual, anioTributarioValido, aniosTributarios,
} from '@/lib/rentaFormulario';
import {
    Cargando, ClientesRenta, DashboardRenta, DetalleRenta, FormularioEnlace, NovedadesRenta, usePanelRenta,
} from '@/components/operacion-renta/PanelRenta';
import { DetalleExterna, ExternasRenta } from '@/components/operacion-renta/ServicioRenta';

const SUBS = { dashboard: 'Dashboard', clientes: 'Clientes', externas: 'Externas', novedades: 'Novedades', formulario: 'Formulario' };

const OperacionRenta = () => {
    const { user } = useAuth();
    const sid = user?.sessionId;
    const [params, setParams] = useSearchParams();
    // 15-12-2026: el año en curso y 5 atrás. Se contrata el F22 de UN año, y a
    // veces es uno atrasado (lib/rentaFormulario.js · aniosTributarios).
    const anios = aniosTributarios();
    const anio = anioTributarioValido(params.get('anio')) || anioTributarioActual();
    const sub = SUBS[params.get('sub')] ? params.get('sub') : 'dashboard';
    const pedido = params.get('estado');
    const estado = ESTADO_RENTA[pedido] || pedido === 'falta_cuenta' ? pedido : null;
    const [abierto, setAbierto] = useState(null);
    const [externa, setExterna] = useState(null);
    const grupo = GRUPO_RENTA[params.get('grupo')] ? params.get('grupo') : null;
    const { data: todo, error } = usePanelRenta(sid, anio);

    // LA EMPRESA DE ARRIBA MANDA (10-12-2026): con un cliente elegido arriba,
    // solo su renta. Ver src/hooks/useEmpresaDeArriba.js.
    const alcanceArriba = useEmpresaDeArriba();
    const { empresaFiltro } = alcanceArriba;

    // Internas / Externas (y la empresa de arriba) recortan TODO lo de abajo:
    // indicadores, listas y novedades.
    const data = useMemo(() => {
        if (!todo || (!grupo && !empresaFiltro)) return todo;
        const clientes = todo.clientes.filter((c) => (!grupo || c.grupo === grupo) && (!empresaFiltro || c.id === empresaFiltro));
        const ids = new Set(clientes.map((c) => c.id));
        return { ...todo, clientes, novedades: todo.novedades.filter((n) => ids.has(n.empresaId)) };
    }, [todo, grupo, empresaFiltro]);
    const cuentaGrupo = (id) => (todo?.clientes || []).filter((c) => !id || c.grupo === id).length;
    const opcionesGrupo = [
        { id: 'todos', label: 'Todos', n: todo ? cuentaGrupo(null) : undefined },
        ...Object.entries(GRUPO_RENTA)
            .filter(([id]) => id !== 'sin_contrato' || cuentaGrupo(id) > 0)
            .map(([id, g]) => ({ id, label: g.label, n: todo ? cuentaGrupo(id) : undefined })),
    ];

    const cambiar = (cambios) => {
        const n = new URLSearchParams(params);
        for (const [k, v] of Object.entries(cambios)) (v == null ? n.delete(k) : n.set(k, v));
        setParams(n, { replace: true });
    };
    const ir = (destino, extra = {}) => cambiar({ sub: destino, estado: null, ...extra });
    const abrir = (c) => c && setAbierto(c);

    const selectorAnio = (
        <select value={anio} onChange={(e) => cambiar({ anio: e.target.value })} aria-label="Año de la renta"
            className="h-9 rounded-lg border border-[#efe8dd] bg-white px-3 text-[13px] text-slate-800">
            {anios.map((a) => <option key={a} value={a}>Renta {anioDeLaRenta(a)} · AT {a}</option>)}
        </select>
    );

    let cuerpo;
    if (sub === 'formulario') cuerpo = <FormularioEnlace anio={anio} />;
    else if (error) cuerpo = <p className="text-[13px] text-red-600">{error.message}</p>;
    else if (!data) cuerpo = <Cargando />;
    else if (sub === 'clientes') cuerpo = <ClientesRenta sid={sid} data={data} anio={anio} estado={estado} onEstado={(e) => cambiar({ estado: e })} onAbrir={abrir} />;
    else if (sub === 'novedades') cuerpo = <NovedadesRenta data={data} anio={anio} onAbrir={abrir} />;
    else if (sub === 'externas') cuerpo = <ExternasRenta sid={sid} data={todo} anio={anio} onAbrirExterna={setExterna} />;
    else cuerpo = <DashboardRenta sid={sid} data={data} anio={anio} onAbrir={abrir} onIr={ir} onAbrirExterna={setExterna} />;

    return (
        <div className="h-full flex flex-col gap-4 min-h-0">
            <Encabezado icono={FileBarChart} titulo={sub === 'dashboard' ? 'Operación Renta' : `Operación Renta · ${SUBS[sub]}`}
                subtitulo="El formulario de cada cliente y las novedades de su renta"
                derecha={
                    <div className="flex flex-wrap items-center gap-2">
                        {!['formulario', 'externas'].includes(sub) && (
                            <Pildoras valor={grupo || 'todos'} onChange={(id) => cambiar({ grupo: id === 'todos' ? null : id })} opciones={opcionesGrupo} />
                        )}
                        {selectorAnio}
                    </div>
                } />
            {sub !== 'formulario' && sub !== 'externas' && <AvisoEmpresaDeArriba alcance={alcanceArriba} className="-mt-2" />}
            <div className="flex-1 min-h-0 overflow-y-auto pb-20">
                <AnimatePresence mode="wait">
                    <motion.div key={sub} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.2 }}>
                        {cuerpo}
                    </motion.div>
                </AnimatePresence>
            </div>
            {abierto && <DetalleRenta key={abierto.id} sid={sid} cliente={todo?.clientes.find((c) => c.id === abierto.id) || abierto} anio={anio} onCerrar={() => setAbierto(null)} />}
            {externa && <DetalleExterna key={externa.id} sid={sid} externa={externa} onCerrar={() => setExterna(null)} />}
        </div>
    );
};

export default OperacionRenta;
