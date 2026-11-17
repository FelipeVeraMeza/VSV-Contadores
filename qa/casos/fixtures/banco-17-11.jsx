// Banco de pruebas del 17-11-2026: ver banco-17-11.html.
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@/index.css';
import { ModalTasasPpm, TasaPpmEnComenzar } from '@/components/declaraciones/TasasPpm';
import { SelectorCuenta, AsientoRevision } from '@/components/contabilidad/MovimientosContables';
import { Toaster } from '@/components/ui/toaster';

const PLAN = [
  { codigo: '4101-03', descripcion: 'COMBUSTIBLES Y LUBRICANTES', tipo_cuenta: 'SUBCUENTA' },
  { codigo: '4201-08', descripcion: 'GASTOS GENERALES', tipo_cuenta: 'SUBCUENTA' },
  { codigo: '4201-25', descripcion: 'LUZ GAS AGUA ASEO', tipo_cuenta: 'SUBCUENTA' },
  { codigo: '4201-30', descripcion: 'ARRIENDOS Y GASTOS COMUNES', tipo_cuenta: 'SUBCUENTA' },
  { codigo: '4201-31', descripcion: 'TELEFONOS TELEX CORREO', tipo_cuenta: 'SUBCUENTA' },
  { codigo: '1108-02', descripcion: 'IVA CREDITO FISCAL', tipo_cuenta: 'SUBCUENTA' },
  { codigo: '2116-01', descripcion: 'FACTURAS POR PAGAR', tipo_cuenta: 'SUBCUENTA' },
];
const nombre = (c) => PLAN.find(x => x.codigo === c)?.descripcion || c;

const CLIENTES = [
  { id: 'd1', empresaId: '11111111-1111-1111-1111-111111111111', razonSocial: 'SUHOUSE SPA', estado: 'pendiente', ingresos: 1200000, tasa: null, fuente: 'sin_dato' },
  { id: 'd2', empresaId: '22222222-2222-2222-2222-222222222222', razonSocial: 'AWKA LTDA', estado: 'datos_listos', ingresos: 0, tasa: null, fuente: 'sin_dato' },
  { id: 'd3', empresaId: '33333333-3333-3333-3333-333333333333', razonSocial: 'BEDOMAX SPA', estado: 'pendiente', ingresos: 500000, tasa: 0.25, fuente: 'ficha' },
];

const linea = (cuenta, debe, haber) => ({ cuenta, nombre: nombre(cuenta), debe, haber });
const asiento = (clave, nivel, cuenta, motivo, editada = false) => ({
  clave, tipoMov: 'compras', esNotaDoc: false, editada,
  doc: { tipo_dte: 33, folio: clave.slice(-3), razon_social_proveedor: 'PROVEEDOR ' + clave, rut_proveedor: '76111111-1', fecha_emision: '2026-10-05' },
  lineas: [linea(cuenta, 10000, 0), linea('1108-02', 1900, 0), linea('2116-01', 0, 11900)],
  propuesta: { codigo: cuenta, nivel, motivo },
});

const Banco = () => {
  const [abierto, setAbierto] = useState(false);
  const [elegida, setElegida] = useState(null);
  const [selector, setSelector] = useState(false);
  return (
    <div style={{ padding: 16, display: 'grid', gap: 16, maxWidth: 820 }}>
      <section data-prueba="comenzar-sin-tasa">
        <TasaPpmEnComenzar sid="x" d={{ periodo: '2026-10', empresaId: CLIENTES[0].empresaId, tasaPpm: 0, origen: { tasaPpm: { fuente: 'sin_dato' } } }}
          onGuardada={() => { window.__tasaGuardada = true; }} />
      </section>
      <section data-prueba="comenzar-con-tasa">
        <TasaPpmEnComenzar sid="x" d={{ periodo: '2026-10', empresaId: CLIENTES[2].empresaId, tasaPpm: 0.25, origen: { tasaPpm: { fuente: 'ficha' } } }} />
      </section>
      <button data-prueba="abrir-modal" onClick={() => setAbierto(true)}>Abrir ventana de tasas</button>
      <button data-prueba="abrir-selector" onClick={() => setSelector(true)}>Abrir selector</button>
      <section data-prueba="selector" style={{ background: '#fff', padding: 8 }}>
        {selector && <SelectorCuenta opciones={PLAN} actual="4201-08" onElegir={(c) => { setElegida(c); setSelector(false); }} onCerrar={() => setSelector(false)} />}
        <p data-prueba="elegida">{elegida || ''}</p>
      </section>
      <section data-prueba="asientos" style={{ display: 'grid', gap: 8 }}>
        {[asiento('verde-001', 'aprendida', '4201-30', 'la usada 3 veces con este proveedor'),
          asiento('ambar-002', 'sugerida', '4101-03', 'por el nombre del proveedor: combustible'),
          asiento('rojo-003', 'sin', '4201-08', 'sin historia ni pista en el nombre'),
          asiento('mano-004', 'sin', '4201-31', 'sin historia', true)].map(r => (
          <div key={r.clave} data-asiento={r.clave}>
            <AsientoRevision r={r} plan={PLAN} getNombre={nombre} onCambiarCuenta={() => {}} onDeshacer={() => {}} marcado onAlternar={() => {}} />
          </div>
        ))}
      </section>
      {abierto && (
        <ModalTasasPpm sid="x" periodo="2026-10" clientes={CLIENTES}
          onGuardado={() => { window.__modalGuardado = true; setAbierto(false); }} onCerrar={() => setAbierto(false)} />
      )}
      <Toaster />
    </div>
  );
};

createRoot(document.getElementById('raiz')).render(<Banco />);
