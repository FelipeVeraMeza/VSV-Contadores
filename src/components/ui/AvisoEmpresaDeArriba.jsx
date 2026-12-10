// El aviso de que la pantalla está mostrando solo la empresa elegida arriba,
// con la salida a «ver todas». Sin esto, una lista de una fila parece un error.
// Va con `useEmpresaDeArriba` (src/hooks/useEmpresaDeArriba.js).
import React from 'react';

export default function AvisoEmpresaDeArriba({ alcance, className = '' }) {
    if (!alcance?.puedeFiltrar) return null;
    return (
        <div className={`flex items-center gap-2 text-[12px] text-slate-600 flex-shrink-0 ${className}`}>
            {alcance.empresaFiltro ? (<>
                <span className="bg-sky-50 border border-sky-200 text-sky-800 rounded-md px-2 py-0.5">Solo {alcance.nombre}</span>
                <button type="button" onClick={() => alcance.setVerTodas(true)}
                    className="text-slate-500 hover:text-slate-900 underline underline-offset-2">Ver todas las empresas</button>
            </>) : (
                <button type="button" onClick={() => alcance.setVerTodas(false)}
                    className="text-sky-700 hover:text-sky-900 underline underline-offset-2">Ver solo {alcance.nombre}</button>
            )}
        </div>
    );
}
