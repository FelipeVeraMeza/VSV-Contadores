// EL BOTÓN «EXTRAER DEL SII» · 23-12-2026
// Uno solo para todo Contabilidad: Compras, Ventas, Honorarios, el dashboard de
// una empresa y el de todas. Felipe: «debería ser el mismo botón. No debería
// cambiar el botón ni el funcionamiento: extraer la información del SII
// dependiendo de una fecha determinada». Abre siempre la misma ventana, que
// pregunta los meses; con «Todas las empresas» repite lo mismo en cada una.
import React from 'react';
import { DownloadCloud, RefreshCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';

const BotonExtraerSii = ({ enCurso = false, porcentaje = 0, onClick, disabled = false, todas = false, className = '' }) => {
  const Icono = enCurso ? RefreshCcw : DownloadCloud;
  return (
    <Button type="button" onClick={onClick} disabled={disabled}
      title={todas ? 'Compras, ventas y honorarios de todas las empresas, de los meses que elijas' : 'Compras, ventas y honorarios de los meses que elijas'}
      className={`h-10 rounded-lg border border-[#e6dccb] bg-white px-4 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 ${className}`}>
      <Icono className={`mr-2 h-4 w-4 shrink-0 ${enCurso ? 'animate-spin' : ''}`} />
      {enCurso ? `Extrayendo ${porcentaje || 0}%` : todas ? <span>Extraer del SII: todas<span className="hidden sm:inline"> las empresas</span></span> : 'Extraer del SII'}
    </Button>
  );
};

export default BotonExtraerSii;
