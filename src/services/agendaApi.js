// LANDING /agendar · LLAMADAS A LA API · 16-12-2026
// Públicas, sin sesión: quien agenda todavía no tiene cuenta.
import { API_BASE_URL } from '../../config.js';

const PUB = `${API_BASE_URL}/agenda/publico`;

async function leer(res) {
  let d = null;
  try { d = await res.json(); } catch { /* sin cuerpo JSON */ }
  if (!res.ok || d?.success === false) {
    const e = new Error(d?.message || `Error ${res.status}`);
    e.status = res.status;
    throw e;
  }
  return d;
}

export const agendaPublica = {
  horarios: () => fetch(`${PUB}/horarios`).then(leer),
  reservar: (datos) => fetch(`${PUB}/reservar`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos),
  }).then(leer),
};
