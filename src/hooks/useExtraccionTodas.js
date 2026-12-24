// La extracción de TODAS las empresas: la inicia, consulta cómo va y avisa al
// terminar. Corre en el servidor: cerrar la pantalla no la detiene, y al volver
// se engancha a la que siga corriendo.
import { useCallback, useEffect, useRef, useState } from 'react';
import { agregarATodasApi, detenerTodasApi, extraerTodasApi, progresoTodasApi } from '@/services/contabilidadPanelService';
import { leerOFallar } from '@/services/declaracionesService';

const CADA_MS = 4000;

export const useExtraccionTodas = ({ sessionId, alTerminar }) => {
  const [lote, setLote] = useState(null);
  const [error, setError] = useState(null);
  const [corte, setCorte] = useState(null); // una anterior que el servidor no alcanzó a terminar
  const avisar = useRef(alTerminar);
  avisar.current = alTerminar;
  const activo = Boolean(lote?.activo);

  const consultar = useCallback(async () => leerOFallar(progresoTodasApi(sessionId)), [sessionId]);

  useEffect(() => {
    if (!sessionId) return undefined;
    let vivo = true;
    // Solo interesa la que está corriendo; una terminada de antes ya está en el registro.
    consultar().then(d => {
      if (!vivo) return;
      if (d.lote?.activo) setLote(d.lote);
      setCorte(d.corte || null);
    }).catch(() => {});
    return () => { vivo = false; };
  }, [sessionId, consultar]);

  useEffect(() => {
    if (!activo) return undefined;
    let vivo = true;
    const id = setInterval(async () => {
      try {
        const l = (await consultar()).lote;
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
      setCorte(null);
      setLote((await consultar()).lote);
    } catch (e) { setError(e.message || 'No se pudo iniciar la extracción.'); }
  }, [sessionId, consultar]);

  const detener = useCallback(async () => {
    try { await leerOFallar(detenerTodasApi(sessionId)); setLote(l => (l ? { ...l, detener: true } : l)); } catch (e) { setError(e.message); }
  }, [sessionId]);

  // Se le colocó la clave a una mientras corre: true si quedó en la cola.
  const agregar = useCallback(async (empresaId) => {
    try {
      await leerOFallar(agregarATodasApi(sessionId, empresaId));
      const l = (await consultar()).lote;
      if (l) setLote(l);
      return true;
    } catch { return false; }
  }, [sessionId, consultar]);

  return {
    lote, activo, error, corte, iniciar, detener, agregar,
    porcentaje: lote?.total ? Math.round((lote.terminadas / lote.total) * 100) : 0,
    limpiar: () => { setError(null); setLote(l => (l?.activo ? l : null)); },
  };
};
