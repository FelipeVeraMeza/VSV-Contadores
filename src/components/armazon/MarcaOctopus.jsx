import React from 'react';
import marca from '@/assets/marca/octopus-marca.webp';
import letras from '@/assets/marca/octopus-letras.webp';
import completo from '@/assets/marca/octopus-logo.webp';

// El logo de Octopus ERP (22-12-2026). `marca` es solo el pulpo; `linea`, el
// pulpo con el nombre al lado (menú); `completo`, con el lema (entrada).
// Ancho y alto van fijos para que la página no salte mientras carga la imagen.
export const PulpoOctopus = ({ alto = 32, className = '' }) => (
  <img src={marca} alt="Octopus" width={Math.round(alto * 1.09)} height={alto} decoding="async" draggable="false"
    style={{ height: alto, width: Math.round(alto * 1.09) }} className={`flex-shrink-0 select-none ${className}`} />
);

export const LogoOctopusLinea = ({ className = '' }) => (
  <span className={`flex min-w-0 items-center gap-2 ${className}`}>
    <PulpoOctopus alto={36} />
    <img src={letras} alt="" width={119} height={30} decoding="async" draggable="false" style={{ width: 119, height: 30 }} className="select-none" />
  </span>
);

export const LogoOctopusCompleto = ({ className = '' }) => (
  <img src={completo} alt="Octopus ERP · Gestiona, automatiza, crece" width={1000} height={288} decoding="async" draggable="false" className={`h-auto w-full select-none ${className}`} />
);
