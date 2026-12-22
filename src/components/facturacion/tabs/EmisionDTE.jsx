import React from 'react';
import { FileText, Receipt, Building2, Plus, ArrowDownUp } from 'lucide-react';

const tiposDocumento = [
    { id: 'factura', codigo: '33', nombre: 'Factura electrónica', icon: FileText },
    { id: 'exenta', codigo: '34', nombre: 'Factura exenta', icon: Receipt },
    { id: 'nota_credito_debito', codigo: '61 / 56', nombre: 'Notas de crédito y débito', icon: ArrowDownUp },
    // Guía de Despacho y Boleta todavía no están operativas: van al final y sin acción.
    { id: 'guia_despacho', codigo: '52', nombre: 'Guía de despacho', icon: Building2, enProceso: true },
    { id: 'boleta', codigo: '39', nombre: 'Boleta electrónica', icon: Receipt, enProceso: true },
];

const EmisionDTE = ({ onEmitir }) => {
    // Fila en el teléfono, tarjeta en el computador (22-12-2026). Toda la tarjeta
    // es el botón: antes había que bajar tres pantallas para llegar a la nota de crédito.
    return (
        <div className="mx-auto grid w-full max-w-5xl grid-cols-1 gap-2.5 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
            {tiposDocumento.map((tipo) => {
                const Icon = tipo.icon;
                const enProceso = tipo.enProceso === true;
                return (
                    <button
                        key={tipo.codigo}
                        type="button"
                        disabled={enProceso}
                        onClick={() => onEmitir(tipo.id)}
                        className={`flex items-center gap-3.5 rounded-xl border border-[#efe8dd] bg-white p-4 text-left transition-colors sm:min-h-[150px] sm:flex-col sm:items-start sm:justify-between ${
                            enProceso ? 'cursor-not-allowed bg-slate-50/60' : 'hover:border-emerald-300 hover:bg-emerald-50/40'}`}
                    >
                        <span className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg ${enProceso ? 'bg-slate-100 text-slate-400' : 'bg-emerald-50 text-emerald-700'}`}>
                            <Icon className="h-6 w-6" />
                        </span>
                        <span className="min-w-0 flex-1 sm:flex-none">
                            <span className={`block text-[15px] font-semibold leading-tight ${enProceso ? 'text-slate-500' : 'text-slate-900'}`}>{tipo.nombre}</span>
                            <span className="mt-0.5 block text-xs text-slate-500">{enProceso ? 'Todavía no disponible' : `Código SII ${tipo.codigo}`}</span>
                        </span>
                        {!enProceso && <span className="flex flex-shrink-0 items-center gap-1 text-[13px] font-medium text-emerald-700"><Plus className="h-4 w-4" /> Crear</span>}
                    </button>
                );
            })}
        </div>
    );
};

export default EmisionDTE;
