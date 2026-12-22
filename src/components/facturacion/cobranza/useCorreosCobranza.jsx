import React, { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from '@/components/ui/use-toast';
import { ToastAction } from '@/components/ui/toast';
import * as apiDTE from '@/services/apiDTE.js';
import { hoyChile } from '@/lib/hoyChile';
import { itemDeReenvio } from '@/lib/envioFactura';

// ============================================================================
// LOS CORREOS DE COBRANZA · 21-12-2026
// ----------------------------------------------------------------------------
// Son TRES correos distintos y no se mezclan:
//   · factura      → la factura otra vez, con su PDF (la baja del SII)
//   · recordatorio → «recuerde pagar», sin factura
//   · suspension   → «último plazo hoy», solo a vencidas
// Viene de la antigua pantalla «Envío de facturas». Todos salen de una lista
// EXPLÍCITA de folios: con la lista vacía el servidor le escribe a todos.
// ============================================================================

const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const SEGUNDOS = 5;
// Hasta cuántos sale sin ventana, con 5 s para deshacer (Felipe, 20-11-2026:
// marcar a mano YA es la decisión). Con más, o si hay algo que advertir, se
// muestra la lista antes.
export const MAX_SIN_PREGUNTA = 10;

export function useCorreosCobranza({ sessionId, recargar }) {
  const [reenviando, setReenviando] = useState(null);        // folio suelto en curso
  const [reenvioMasivo, setReenvioMasivo] = useState(false);
  const [tanda, setTanda] = useState(null);                  // { tipo, total, actual } del recordatorio o la suspensión
  const [cuenta, setCuenta] = useState(null);                // segundos para deshacer
  const [confirmacion, setConfirmacion] = useState(null);    // lo que muestra ConfirmarEnvio
  const deshacer = useRef(null);
  const preparando = useRef(false);
  const pollReenvio = useRef(null);
  const timers = useRef([]);
  // `recargar` cambia con cada filtro; los sondeos largos usan siempre la última.
  const recargarRef = useRef(recargar);
  recargarRef.current = recargar;

  useEffect(() => () => {
    timers.current.forEach(clearTimeout);
    if (pollReenvio.current) clearInterval(pollReenvio.current);
    // Salir de la pantalla en plena cuenta atrás cancela: nadie vio salir nada.
    deshacer.current?.(true);
  }, []);

  // ── FACTURA CON SU PDF ────────────────────────────────────────────────────
  const reenviarFolio = useCallback(async (folio, datos = null) => {
    const limpio = String(folio || '').replace(/[^0-9]/g, '');
    if (!limpio) return toast({ variant: 'destructive', title: 'Falta el folio', description: 'Escribe el N° de la factura.' });
    setReenviando(limpio);
    try {
      const d = await (await apiDTE.reenviarCorreo(limpio, datos)).json();
      if (!d.ok) return toast({ variant: 'destructive', title: 'No se pudo iniciar', description: d.error || 'Intenta de nuevo.' });
      toast({ title: `Enviando la factura ${limpio}`, description: 'Tarda cerca de un minuto (se baja el PDF del SII). La lista se actualiza sola.', duration: 9000 });
      timers.current.push(setTimeout(() => recargarRef.current?.(), 65000));
    } catch (e) {
      toast({ variant: 'destructive', title: 'Error de conexión', description: e.message });
    } finally { setReenviando(null); }
  }, []);

  // Sondea hasta que el servidor dice que terminó: baja un PDF por folio y puede
  // tardar varios minutos.
  const seguirReenvio = useCallback((total) => {
    if (pollReenvio.current) clearInterval(pollReenvio.current);
    let vistoActivo = false; let ticks = 0;
    pollReenvio.current = setInterval(async () => {
      ticks++;
      try {
        const p = await (await apiDTE.getProgresoReenvio()).json();
        if (p?.activo) vistoActivo = true;
        const termino = (vistoActivo && p && p.activo === false) || (!vistoActivo && ticks >= 200);
        if (!termino) return;
        clearInterval(pollReenvio.current); pollReenvio.current = null;
        setReenvioMasivo(false);
        recargarRef.current?.();
        const mal = p?.fallidos ?? 0;
        toast({
          variant: mal > 0 ? 'destructive' : undefined, duration: 12000,
          title: mal > 0 ? `Envío terminado con ${mal} fallo(s)` : 'Facturas enviadas',
          description: `${p?.enviados ?? 0} de ${total} correo(s) enviados.`,
        });
      } catch { /* reintenta en el próximo ciclo */ }
    }, 3000);
  }, []);

  const enviarFacturas = useCallback(async (filas) => {
    const items = filas.map(itemDeReenvio);
    if (!items.length) return;
    setReenvioMasivo(true);
    try {
      const d = await (await apiDTE.reenviarCorreosMasivo(items)).json();
      if (!d.ok) {
        setReenvioMasivo(false);
        return toast({ variant: 'destructive', title: 'No se pudo iniciar', description: d.error || 'Intenta de nuevo.' });
      }
      toast({ title: `Enviando ${items.length} factura(s) con su PDF`, description: 'Corre en el servidor: puedes seguir trabajando.', duration: 9000 });
      seguirReenvio(items.length);
    } catch (e) {
      setReenvioMasivo(false);
      toast({ variant: 'destructive', title: 'Error de conexión', description: e.message });
    }
  }, [seguirReenvio]);

  // Las marcadas: se muestra antes a quiénes y a qué dirección.
  const reenviarFacturas = useCallback((filas) => {
    if (!filas.length) return;
    setConfirmacion({
      tipo: 'factura', total: filas.length,
      destinatarios: filas.map((c) => ({ razonSocial: c.razonSocial, folio: c.folio, correo: itemDeReenvio(c).datos.correo || 'sin correo cargado' })),
      excluidos: [], avisos: [], alConfirmar: () => enviarFacturas(filas),
    });
  }, [enviarFacturas]);

  // ── RECORDATORIO Y AVISO DE SUSPENSIÓN ────────────────────────────────────
  const lanzarTanda = useCallback(async ({ tipo, folios, total, fecha, forzar = false }) => {
    if (!folios.length) return;
    setTanda({ tipo, total, actual: 0 });
    try {
      const d = await (await apiDTE.enviarRecordatorios(folios, tipo, fecha, forzar)).json();
      if (!d.ok) {
        setTanda(null);
        return toast({ variant: 'destructive', title: 'No se pudo iniciar', description: d.error || 'Intenta de nuevo.' });
      }
      toast({
        title: tipo === 'suspension' ? 'Avisos de suspensión en camino' : 'Recordatorios en camino',
        description: `A ${total} cliente(s). Cada correo queda en su seguimiento cuando sale.`, duration: 9000,
      });
    } catch (e) {
      setTanda(null);
      toast({ variant: 'destructive', title: 'Error de conexión', description: e.message });
    }
  }, []);

  const cuentaAtras = useCallback(({ total, deuda, nombres, fuera }) => new Promise((resolve) => {
    let quedan = SEGUNDOS;
    let intervalo = null;
    setCuenta(quedan);
    const terminar = (enviar, desmontado = false) => {
      clearInterval(intervalo);
      deshacer.current = null;
      if (!desmontado) setCuenta(null);
      resolve(enviar);
    };
    intervalo = setInterval(() => {
      quedan -= 1;
      if (quedan <= 0) terminar(true); else setCuenta(quedan);
    }, 1000);
    deshacer.current = (desmontado = false) => terminar(false, desmontado === true);
    toast({
      title: `Recordatorio de pago a ${total} cliente(s) · ${clp(deuda)}`,
      description: `${nombres}.${fuera ? `\nQuedan fuera:\n${fuera}` : ''}\nSale en ${SEGUNDOS} segundos.`,
      duration: (SEGUNDOS + 1) * 1000, className: 'whitespace-pre-line',
      action: <ToastAction altText="Deshacer el envío" onClick={() => deshacer.current?.()}>Deshacer</ToastAction>,
    });
  }), []);

  /**
   * `avisos`: lo que hay que saber antes (¿ya pagó?, se le escribió hace poco).
   * El servidor vuelve a filtrar: deja fuera a quien pagó, pagó por Flow,
   * transfirió, no tiene correo o, en la suspensión, sigue en plazo.
   */
  const enviarAviso = useCallback(async (tipo, filas, avisos = [], forzar = false) => {
    if (deshacer.current) return deshacer.current();     // el mismo botón deshace
    if (preparando.current) return undefined;            // dos clics = dos tandas
    const folios = filas.map((c) => String(c.folio || '').trim()).filter(Boolean);
    if (!folios.length) return undefined;
    preparando.current = true;
    try {
      const fecha = tipo === 'suspension' ? hoyChile() : null;
      const prev = await (await apiDTE.previewRecordatorios(folios, tipo, fecha, forzar)).json();
      if (!prev.ok) return toast({ variant: 'destructive', title: 'No se pudo calcular', description: prev.error || 'Intenta de nuevo.' });
      const nombre = (e) => (e.razonSocial && !/^Folio\s/i.test(e.razonSocial) ? e.razonSocial
        : filas.find((c) => String(c.folio) === String(e.folio))?.razonSocial || `Folio ${e.folio}`);
      const excluidos = (prev.excluidos || []).map((e) => ({ razonSocial: nombre(e), folio: e.folio, motivo: e.motivo }));
      // Frenados por el tope, una promesa, una disputa…: se pueden incluir, pero
      // viéndolo y con la lista delante, nunca de pasada.
      const frenados = !forzar && (prev.excluidos || []).some((e) => e.frenado);
      const alForzar = frenados ? () => enviarRef.current?.(tipo, filas, [...avisos, 'Incluye clientes frenados por el tope de avisos o por un caso abierto.'], true) : null;
      const fuera = excluidos.map((e) => `· ${e.razonSocial} (${e.folio}): ${e.motivo}`).join('\n');
      if (!prev.total && frenados) {
        setConfirmacion({ tipo, total: 0, destinatarios: [], excluidos, avisos, fecha, alForzar, alConfirmar: () => {} });
        return undefined;
      }
      if (!prev.total) {
        return toast({
          title: tipo === 'suspension' ? 'Nadie a quien avisar' : 'Nadie a quien recordarle',
          description: fuera || 'Ninguna está pendiente de pago con un correo válido.', duration: 12000, className: 'whitespace-pre-line',
        });
      }
      const envio = { tipo, folios, total: prev.total, fecha: tipo === 'suspension' ? (prev.fechaSuspension || fecha) : null, forzar };
      if (tipo === 'recordatorio' && prev.total <= MAX_SIN_PREGUNTA && !avisos.length) {
        const nombres = prev.destinatarios.slice(0, 3).map((d) => d.razonSocial).join(', ') + (prev.total > 3 ? ` y ${prev.total - 3} más` : '');
        if (!await cuentaAtras({ total: prev.total, deuda: prev.deuda, nombres, fuera })) {
          return toast({ title: 'Recordatorio cancelado', description: 'No se envió nada.' });
        }
        return await lanzarTanda(envio);
      }
      setConfirmacion({
        tipo, total: prev.total, deuda: prev.deuda, destinatarios: prev.destinatarios, excluidos, avisos,
        fecha: envio.fecha, alForzar, alConfirmar: () => lanzarTanda(envio),
      });
    } catch (e) {
      toast({ variant: 'destructive', title: 'Error de conexión', description: e.message });
    } finally { preparando.current = false; }
    return undefined;
  }, [cuentaAtras, lanzarTanda]);

  const enviarRef = useRef(null);
  enviarRef.current = enviarAviso;

  // El avance de la tanda. Al terminar se recarga: el último contacto cambió.
  const activa = Boolean(tanda);
  const tipoTanda = tanda?.tipo;
  useEffect(() => {
    if (!activa) return undefined;
    const t = setInterval(async () => {
      try {
        const r = await apiDTE.getProgresoRecordatorios();
        if (!r.ok) return;
        const d = await r.json();
        if (d.finalizado || (!d.activo && d.total > 0 && d.actual >= d.total)) {
          clearInterval(t);
          setTanda(null);
          // Una tanda que se cortó no es «enviados: 0»: se dice que falló.
          if (d.error) toast({ variant: 'destructive', title: 'El envío se cortó', description: `Salieron ${d.enviados || 0}. ${d.error}`, duration: 12000 });
          else toast({
            title: tipoTanda === 'suspension' ? 'Avisos de suspensión enviados' : 'Recordatorios enviados',
            description: `Enviados: ${d.enviados} · Fallidos: ${d.fallidos}`, duration: 10000,
            variant: d.fallidos > 0 ? 'destructive' : undefined,
          });
          recargarRef.current?.();
        } else setTanda((a) => (a ? { ...a, total: d.total || a.total, actual: d.actual || 0 } : a));
      } catch { /* es solo el indicador */ }
    }, 3000);
    return () => clearInterval(t);
  }, [activa, tipoTanda]);

  // Lo que ya estaba corriendo en el servidor al entrar: se retoma el avance.
  useEffect(() => {
    if (!sessionId) return undefined;
    let cancelado = false;
    (async () => {
      try {
        const p = await (await apiDTE.getProgresoReenvio()).json();
        if (!cancelado && p?.activo) { setReenvioMasivo(true); seguirReenvio(p.total || 0); }
      } catch { /* la pantalla queda como siempre */ }
      try {
        const r = await apiDTE.getProgresoRecordatorios();
        const d = r.ok ? await r.json() : null;
        if (!cancelado && d?.activo) setTanda({ tipo: d.tipo || 'recordatorio', total: d.total, actual: d.actual });
      } catch { /* ídem */ }
    })();
    return () => { cancelado = true; };
  }, [sessionId, seguirReenvio]);

  return {
    reenviando, reenvioMasivo, tanda, cuenta, confirmacion,
    deshacer: useCallback(() => deshacer.current?.(), []),
    cerrarConfirmacion: useCallback(() => setConfirmacion(null), []),
    ocupado: activa || reenvioMasivo || reenviando !== null,
    reenviarFolio,
    reenviarFila: useCallback((c) => { const i = itemDeReenvio(c); return reenviarFolio(i.folio, i.datos); }, [reenviarFolio]),
    reenviarFacturas, enviarAviso,
  };
}
