// La extracción de TODAS las empresas: la inicia, consulta cómo va y avisa al
// terminar. Corre en el servidor: cerrar la pantalla no la detiene, y al volver
// se engancha a la que siga corriendo.
import { useCallback, useEffect, useRef, useState } from 'react';
import { detenerTodasApi, extraerTodasApi, progresoTodasApi } from '@/services/contabilidadPanelService';
import { leerOFallar } from '@/services/declaracionesService';

const CADA_MS = 4000;

export const useExtraccionTodas = ({ sessionId, alTerminar }) => {
  const [lote, setLote] = useState(null);
  const [error, setError] = useState(null);
  const avisar = useRef(alTerminar);
  avisar.current = alTerminar;
  const activo = Boolean(lote?.activo);

  const consultar = useCallback(async () => (await leerOFallar(progresoTodasApi(sessionId))).lote, [sessionId]);

  useEffect(() => {
    if (!sessionId) return undefined;
    let vivo = true;
    // Solo interesa la que está corriendo; una terminada de antes ya está en el registro.
    consultar().then(l => { if (vivo && l?.activo) setLote(l); }).catch(() => {});
    return () => { vivo = false; };
  }, [sessionId, consultar]);

  useEffect(() => {
    if (!activo) return undefined;
    let vivo = true;
    const id = setInterval(async () => {
      try {
        const l = await consultar();
        if (!vivo) return;
        if (l) setLote(l);
        // El servidor ya no la recuerda: se reinició (un despliegue, por ejemplo).
        else setLote(a => ({ ...a, activo: false, cortada: true }));
        if (!l?.activo) avisar.current?.(l);
      } catch { /* un corte de internet no detiene el trabajo: se vuelve a preguntar */ }
    }, CADA_MS);
    return () => { vivo = false; clearInterval(id); };
  }, [activo, consultar]);

  const iniciar = useCallback(async (datos) => {
    setError(null);
    try {
      await leerOFallar(extraerTodasApi(sessionId, datos));
      setLote(await consultar());
    } catch (e) { setError(e.message || 'No se pudo iniciar la extracción.'); }
  }, [sessionId, consultar]);

  const detener = useCallback(async () => {
    try { await leerOFallar(detenerTodasApi(sessionId)); setLote(l => (l ? { ...l, detener: true } : l)); } catch (e) { setError(e.message); }
  }, [sessionId]);

  return {
    lote, activo, error, iniciar, detener,
    porcentaje: lote?.total ? Math.round((lote.terminadas / lote.total) * 100) : 0,
    limpiar: () => { setError(null); setLote(l => (l?.activo ? l : null)); },
  };
};
