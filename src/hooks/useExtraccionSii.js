// El botón «Extraer del SII»: inicia el trabajo en el servidor y consulta cómo va.
// Si la persona cambia de pantalla y vuelve, se engancha a lo que siga corriendo.
import { useCallback, useEffect, useRef, useState } from 'react';
import { API_BASE_URL } from '../../config.js';

const CADA_MS = 3000;

export const useExtraccionSii = ({ empresaId, sessionId, alTerminar }) => {
  const [enCurso, setEnCurso] = useState(false);
  const [avance, setAvance] = useState(null);
  const [resultado, setResultado] = useState(null);
  const avisar = useRef(alTerminar);
  avisar.current = alTerminar;
  const empresaActual = useRef(empresaId);
  empresaActual.current = empresaId;
  const listo = empresaId && empresaId !== 'ALL' && sessionId;

  const terminar = useCallback((r) => {
    setEnCurso(false);
    setResultado(r);
    avisar.current?.(r);
  }, []);

  const consultar = useCallback(async () => {
    const r = await fetch(`${API_BASE_URL}/sincronizar-sii/progreso-manual?empresaId=${encodeURIComponent(empresaId)}`,
      { headers: { 'x-session-id': sessionId } });
    if (!r.ok) throw new Error('sin respuesta');
    return r.json();
  }, [empresaId, sessionId]);

  // Al abrir la pantalla o cambiar de empresa: ¿hay una extracción corriendo?
  useEffect(() => {
    setEnCurso(false); setAvance(null); setResultado(null);
    if (!listo) return undefined;
    let vivo = true;
    consultar().then(d => { if (vivo && d.activo) { setAvance(d); setEnCurso(true); } }).catch(() => {});
    return () => { vivo = false; };
  }, [listo, consultar]);

  useEffect(() => {
    if (!enCurso) return undefined;
    let vivo = true;
    const id = setInterval(async () => {
      try {
        const d = await consultar();
        if (!vivo) return;
        if (d.activo) setAvance(d);
        else if (d.resultado) terminar(d.resultado);
        else if (!d.etapa) {
          terminar({ ok: false, meses: [], avisos: [], error: 'El servidor se reinició durante la extracción. Los meses que alcanzó a leer quedaron guardados.' });
        }
      } catch { /* un corte de internet no detiene el trabajo: se vuelve a preguntar */ }
    }, CADA_MS);
    return () => { vivo = false; clearInterval(id); };
  }, [enCurso, consultar, terminar]);

  const iniciar = useCallback(async (rango) => {
    setResultado(null); setAvance(null);
    const fallo = (error) => setResultado({ ok: false, meses: [], avisos: [], error });
    try {
      const r = await fetch(`${API_BASE_URL}/sincronizar-sii`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-session-id': sessionId },
        body: JSON.stringify({ ...rango, empresaId }),
      });
      const d = await r.json();
      if (empresaActual.current !== empresaId) return;
      if (d.success && d.iniciado) setEnCurso(true);
      else fallo(d.message || 'No se pudo iniciar la extracción.');
    } catch {
      fallo('No hay conexión con el servidor. Revisa tu internet y vuelve a intentar.');
    }
  }, [empresaId, sessionId]);

  return { enCurso, avance, resultado, iniciar, limpiar: () => setResultado(null) };
};
