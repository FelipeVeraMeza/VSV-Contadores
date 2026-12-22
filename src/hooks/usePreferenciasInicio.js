// Lo que el inicio recuerda de cada persona. Se pinta al tiro con lo guardado en
// este navegador y se corrige con lo de la base, que es lo que la sigue a otro
// computador. «Ocultar montos» queda solo aquí. 22-12-2026
import { useCallback, useEffect, useRef, useState } from 'react';
import { CLAVES_QUE_VIAJAN, conReciente, limpiarPreferencias } from '@/lib/inicioPersona';
import { getPreferenciasApi, guardarPreferenciasApi } from '@/services/dashboardService';

const leerLocal = (id) => { try { return JSON.parse(localStorage.getItem(`inicio.${id}`)) || {}; } catch { return {}; } };
const escribirLocal = (id, p) => { try { localStorage.setItem(`inicio.${id}`, JSON.stringify(p)); } catch { /* sin espacio: vale por esta visita */ } };
const loQueViaja = (p) => limpiarPreferencias(Object.fromEntries(CLAVES_QUE_VIAJAN.filter((k) => Object.hasOwn(p, k)).map((k) => [k, p[k]])));

export const usePreferenciasInicio = (user) => {
  const id = user?.id; const sid = user?.sessionId;
  const [p, setP] = useState(() => leerLocal(id));
  const [uso, setUso] = useState([]);
  const tocadas = useRef(new Set()); // lo que se cambió antes de que llegara la base: manda lo de acá

  const guardar = useCallback((cambio) => {
    Object.keys(cambio).forEach((k) => tocadas.current.add(k));
    setP((antes) => { const n = { ...antes, ...cambio }; escribirLocal(id, n); return n; });
    const viaja = loQueViaja(cambio);
    if (sid && Object.keys(viaja).length) guardarPreferenciasApi(sid, viaja).catch(() => {});
  }, [id, sid]);

  useEffect(() => {
    if (!sid) return undefined;
    let vivo = true;
    getPreferenciasApi(sid).then(async (r) => (r.ok ? r.json() : null)).then((d) => {
      if (!vivo || !d?.disponible) return;
      setUso(d.uso || []);
      const base = Object.fromEntries(Object.entries(d.preferencias || {}).filter(([k]) => !tocadas.current.has(k)));
      const local = leerLocal(id);
      const n = { ...local, ...base };
      escribirLocal(id, n); setP(n);
      // Lo elegido antes de que existiera la base sube una vez.
      const faltan = Object.fromEntries(Object.entries(loQueViaja(local)).filter(([k]) => !Object.hasOwn(d.preferencias || {}, k)));
      if (Object.keys(faltan).length) guardarPreferenciasApi(sid, faltan).catch(() => {});
    }).catch(() => { /* sin la base sigue lo de este navegador */ });
    return () => { vivo = false; };
  }, [id, sid]);

  return { pref: p, guardar, uso };
};

/** Se abrió la ficha de un cliente (desde donde sea): queda primero en «Últimos clientes». */
export const anotarClienteReciente = (user, empresaId) => {
  if (!user?.id || user.rol === 'Cliente') return;
  const p = leerLocal(user.id); const recientes = conReciente(p.recientes, empresaId);
  if (String(recientes) === String(p.recientes)) return;
  escribirLocal(user.id, { ...p, recientes });
  if (user.sessionId) guardarPreferenciasApi(user.sessionId, { recientes }).catch(() => {});
};
