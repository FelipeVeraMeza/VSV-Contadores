import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { MessageCircle, X, Loader2 } from 'lucide-react';
import { obtenerDestinosWhatsapp } from '@/services/dteConsultasService';
import {
  numeroParaWhatsapp, numeroLegible, enlaceWhatsapp, mensajeFactura,
} from '@/lib/whatsapp';

// ============================================================================
// MANDAR LA FACTURA POR WHATSAPP  ·  18-09-2026
// ----------------------------------------------------------------------------
// Pedido de Mati (FACTURADOR): «descargo el PDF desde la página y lo mando al
// WhatsApp del contacto correspondiente». Hoy son cuatro pasos a mano: bajar el
// PDF, abrir WhatsApp Web, buscar el número, escribir el mensaje.
//
// Lo que él eligió (P5, opción a): el botón abre el chat con el número y el
// mensaje ya escritos, y ÉL adjunta el PDF y le da enviar. Es gratis y no
// necesita la API de WhatsApp Business, que se paga por mensaje.
//
// P6: antes de abrir, se elige a qué número — el de la empresa, el del
// representante legal u otro contacto cargado. Y si el que se necesita no está,
// se puede escribir a mano: 12 de los 103 clientes del mes no tienen ninguno.
// ============================================================================
const BotonWhatsappFactura = ({ dte, sessionId }) => {
  const [abierto, setAbierto] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [datos, setDatos] = useState(null);     // { empresa, destinos } | { error }
  const [otro, setOtro] = useState('');

  const abrir = async () => {
    setAbierto(true);
    setCargando(true);
    try {
      const r = await obtenerDestinosWhatsapp(dte.rut_cliente, sessionId);
      setDatos(r?.success ? r : { error: r?.message || 'No se pudo buscar el cliente.' });
    } catch {
      setDatos({ error: 'No se pudo buscar el cliente.' });
    }
    setCargando(false);
  };

  const mandarA = (numero, nombre) => {
    const texto = mensajeFactura({
      nombre, folio: dte.folio, tipoDte: dte.tipo_dte,
      total: Number(dte.monto_total) || 0, fecha: dte.fecha_emision,
    });
    // Pestaña nueva: la pantalla del historial tiene que quedar donde estaba,
    // porque lo siguiente es bajar el PDF para adjuntarlo.
    window.open(enlaceWhatsapp(numero, texto), '_blank', 'noopener');
    setAbierto(false);
  };

  const numeroOtro = numeroParaWhatsapp(otro);

  return (
    <>
      <button
        onClick={abrir}
        title={`Mandar el folio ${dte.folio} por WhatsApp`}
        className="inline-flex items-center justify-center h-9 w-9 rounded-xl bg-slate-50 text-[#199b4d] border border-[#efe8dd] hover:bg-white hover:text-[#147a3d] transition-all shadow-lg active:scale-90"
      >
        <MessageCircle size={16} />
      </button>

      {abierto && createPortal(
        <div className="fixed inset-0 z-[140] bg-black/40 flex items-center justify-center p-4" onClick={() => setAbierto(false)}>
          <div className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-2xl text-left"
               onClick={(e) => e.stopPropagation()}>
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div className="min-w-0">
                <h3 className="text-[13px] font-semibold text-slate-900 truncate">Mandar por WhatsApp</h3>
                <p className="text-[11px] text-slate-500 truncate">
                  {datos?.empresa?.razonSocial || dte.razon_social || dte.rut_cliente} · folio {dte.folio}
                </p>
              </div>
              <button onClick={() => setAbierto(false)} className="text-slate-400 hover:text-slate-700 shrink-0"><X size={16} /></button>
            </div>

            <div className="px-5 py-4 space-y-2">
              {cargando ? (
                <p className="text-[12px] text-slate-400 flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Buscando los números del cliente…</p>
              ) : datos?.error ? (
                <p className="text-[12px] text-red-600">{datos.error}</p>
              ) : (
                <>
                  <p className="text-[11px] text-slate-500">¿A qué número?</p>
                  {(datos?.destinos || []).length === 0 && (
                    <p className="text-[12px] text-amber-700">
                      Este cliente no tiene ningún teléfono cargado. Escríbelo abajo, y conviene
                      agregarlo en su ficha del CRM para la próxima.
                    </p>
                  )}
                  {(datos?.destinos || []).map(d => (
                    <button key={d.numero} onClick={() => mandarA(d.numero, d.nombre)}
                      className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg border border-slate-200 hover:border-[#199b4d] hover:bg-emerald-50/40 transition-colors">
                      <span className="min-w-0 text-left">
                        <span className="block text-[12px] text-slate-800 truncate">{d.nombre || d.tipo}</span>
                        {d.nombre && <span className="block text-[10px] text-slate-400 truncate">{d.tipo}</span>}
                      </span>
                      <span className="text-[12px] text-slate-600 tabular-nums shrink-0">{numeroLegible(d.numero)}</span>
                    </button>
                  ))}
                  <div className="flex gap-2 pt-1">
                    <input value={otro} onChange={(e) => setOtro(e.target.value)} inputMode="tel"
                      placeholder="Otro número · 9 1234 5678"
                      className="flex-1 border border-slate-300 rounded-md px-2.5 py-1.5 text-[12px] text-slate-900 focus:outline-none focus:border-slate-500" />
                    <button onClick={() => numeroOtro && mandarA(numeroOtro, '')} disabled={!numeroOtro}
                      className="text-[12px] font-medium bg-slate-900 text-white px-3 py-1.5 rounded-md hover:bg-slate-800 disabled:opacity-40">
                      Abrir
                    </button>
                  </div>
                  {otro && !numeroOtro && (
                    <p className="text-[10px] text-amber-700">No parece un número chileno: tiene que tener 9 dígitos, o 11 con el 56.</p>
                  )}
                </>
              )}
            </div>

            {/* El paso que sigue siendo manual, dicho antes de que se note. */}
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50/60 rounded-b-xl">
              <p className="text-[10px] text-slate-500 leading-relaxed">
                Se abre WhatsApp con el mensaje escrito. <b>Adjunta el PDF</b> antes de enviar:
                bájalo con el botón de descarga de la misma fila (tarda entre 30 y 90 segundos,
                porque se trae desde el SII).
              </p>
            </div>
          </div>
        </div>,
        document.body)}
    </>
  );
};

export default BotonWhatsappFactura;
