// ============================================================================
// BANCO DE PRUEBAS DEL DOM · 24-09-2026
// ----------------------------------------------------------------------------
// POR QUÉ NO SE MONTAN LOS COMPONENTES COMPLETOS
//
// MovimientosContables y CobrosMensuales dependen de useAuth, react-query y de
// llamadas al backend. Montarlos enteros obliga a simular sesión, empresa
// seleccionada, un QueryClient y media docena de endpoints. Ese andamiaje se
// rompe cada vez que alguien toca una llamada, y entonces la prueba falla por
// el andamiaje y no por lo que dice probar — que es la peor clase de prueba.
//
// QUÉ SE HACE EN CAMBIO
//
// Se replican los TROZOS de JSX que se cambiaron el 24-09-2026, con los mismos
// datos y las mismas condiciones, y se miran en el navegador de verdad. Lo que
// se comprueba es lo que las pruebas de código no pueden ver:
//
//   · que el botón «Cerrar» se dibuje y responda al clic
//   · que la tabla no quede corrida cuando aparece la columna de periodo
//   · que la fecha del periodo no se corra un mes por zona horaria
//
// LO QUE ESTO NO REEMPLAZA
// Abrir la app con la sesión real. Acá se ve que el JSX produce el DOM
// esperado; que en la pantalla real ese DOM aparezca donde corresponde se ve
// en la app. Está anotado como pendiente en las tareas.
// ============================================================================
import React, { useState, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import { X, Plus, Save } from 'lucide-react';

// ── CASO 1 · LA CABECERA DEL ASIENTO CON SU BOTÓN DE CERRAR ────────────────
// Réplica de MovimientosContables.jsx, cabecera del panel expandido.
// El bug reportado: «el botón cerrar no funciona». No estaba roto, no existía.
const CabeceraAsiento = ({ folio = '202608', comp = null, cuadrado = true }) => {
  const [abierto, setAbierto] = useState(true);
  const [lineas] = useState([{ cuenta: '1108-02', debe: 100, haber: 0 }]);
  const editLineas = lineas;

  if (!abierto) return <p data-prueba="panel-cerrado" style={{ fontSize: 12, color: '#64748b' }}>panel cerrado</p>;

  return (
    <div data-prueba="cabecera-asiento"
      className="px-5 py-3 border-b flex items-center justify-between gap-2 bg-white">
      <div className="flex items-center gap-3">
        <span style={{ fontSize: 10, fontWeight: 900, textTransform: 'uppercase' }}>
          Asiento — Folio #{folio}
        </span>
        <span data-prueba="chip-guardado">{comp ? 'Guardado' : 'Sin guardar'}</span>
        {cuadrado && <span data-prueba="chip-cuadrado">✓ Cuadrado</span>}
      </div>
      <div className="flex items-center gap-2" data-prueba="botones-cabecera">
        <button data-prueba="btn-linea" onClick={e => { e.stopPropagation(); }}>
          <Plus className="h-3 w-3" /> Línea
        </button>
        <button data-prueba="btn-contabilizar" disabled={!cuadrado}
          onClick={e => { e.stopPropagation(); }}>
          <Save className="h-3 w-3" /> Contabilizar
        </button>
        {/* El botón que faltaba. El stopPropagation importa: la fila que lo
            contiene tiene onClick={toggleRow}, así que sin él el clic cerraría
            y volvería a abrir en el mismo gesto. */}
        <button data-prueba="btn-cerrar" title="Cerrar el asiento"
          onClick={e => {
            e.stopPropagation();
            const sinGuardar = !comp && editLineas.length > 0;
            if (sinGuardar && !window.confirm(`El asiento del folio #${folio} no está contabilizado.`)) return;
            setAbierto(false);
          }}>
          <X className="h-3 w-3" /> Cerrar
        </button>
      </div>
    </div>
  );
};

// ── CASO 2 · LA TABLA DE COBROS CON Y SIN COLUMNA DE PERIODO ───────────────
// Réplica de CobrosMensuales.jsx. La columna aparece solo cuando la lista
// mezcla meses, que en la práctica es la vista de vencidos.
const UN_MES = [
  { id: 'a', razonSocial: 'A&L SOLUCIONES', periodo: '2026-09-01', plan: 'GO', folio: '1501' },
  { id: 'b', razonSocial: 'AMIL SPA',       periodo: '2026-09-01', plan: 'GO', folio: '1502' },
];
// Marzo y enero a propósito: son los meses que en GMT-3 se corren al anterior
// si se lee la fecha con el día 1 en vez del día 2.
const VARIOS_MESES = [
  { id: 'c', razonSocial: 'COMERCIALIZADORA ROVIRA', periodo: '2026-03-01', plan: 'EXECUTIVE', folio: '1484' },
  { id: 'd', razonSocial: 'COMERCIALIZADORA ROVIRA', periodo: '2026-01-01', plan: 'EXECUTIVE', folio: '1208' },
  { id: 'e', razonSocial: 'ESMEC SpA',               periodo: '2026-09-01', plan: 'GO',        folio: '1478' },
];

const TablaCobros = ({ filtrados, marca }) => {
  // Misma lógica que la pantalla: se calcula sobre lo que quedó en la lista,
  // no sobre el nombre del filtro.
  const variosMeses = useMemo(() => {
    const meses = new Set(filtrados.map(c => String(c.periodo || '').slice(0, 7)));
    meses.delete('');
    return meses.size > 1;
  }, [filtrados]);

  return (
    <table data-prueba={marca} data-varios-meses={String(variosMeses)}
      style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
      <thead>
        <tr>
          <th style={{ textAlign: 'left' }}>Empresa</th>
          {variosMeses && <th style={{ textAlign: 'left' }}>Periodo</th>}
          <th style={{ textAlign: 'left' }}>Plan</th>
          <th style={{ textAlign: 'right' }}>Folio</th>
          <th style={{ textAlign: 'left' }}>Estado</th>
        </tr>
      </thead>
      <tbody>
        {filtrados.map(c => (
          <tr key={c.id}>
            <td>{c.razonSocial}</td>
            {variosMeses && (
              <td data-prueba="celda-periodo">
                {c.periodo
                  ? new Date(`${String(c.periodo).slice(0, 7)}-02`)
                      .toLocaleDateString('es-CL', { month: 'short', year: 'numeric' })
                  : '—'}
              </td>
            )}
            <td>{c.plan}</td>
            <td style={{ textAlign: 'right' }}>{c.folio}</td>
            <td>Pend. pago</td>
          </tr>
        ))}
        {/* El colSpan sigue la MISMA regla que la pantalla —una columna más
            cuando aparece el periodo— pero con el número de columnas de este
            banco, que son 5 y no 9. Copiar el 9/8 de la pantalla real dejaba
            el mensaje desalineado acá, y eso se vio en la captura: un banco
            que se ve mal hace dudar del código que está bien. */}
        {filtrados.length === 0 && (
          <tr><td colSpan={variosMeses ? 5 : 4}>No hay cobros que coincidan con el filtro.</td></tr>
        )}
      </tbody>
    </table>
  );
};

const App = () => (
  <>
    <div className="caso"><h2>1 · Cabecera del asiento (sin guardar)</h2>
      <CabeceraAsiento /></div>
    <div className="caso"><h2>2 · Cabecera del asiento (ya contabilizado)</h2>
      <CabeceraAsiento folio="202609" comp={{ numero: 7 }} /></div>
    <div className="caso"><h2>3 · Cobros de UN mes — sin columna de periodo</h2>
      <TablaCobros filtrados={UN_MES} marca="tabla-un-mes" /></div>
    <div className="caso"><h2>4 · Cobros de VARIOS meses — con columna</h2>
      <TablaCobros filtrados={VARIOS_MESES} marca="tabla-varios-meses" /></div>
    <div className="caso"><h2>5 · Lista vacía</h2>
      <TablaCobros filtrados={[]} marca="tabla-vacia" /></div>
  </>
);

createRoot(document.getElementById('raiz')).render(<App />);
