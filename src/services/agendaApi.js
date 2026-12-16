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

// SALA DE LA REUNIÓN /reunion/:token (SalaReunion.jsx). El token lo firma el
// servidor: sin él no se ve ni se cambia ninguna reunión.
const sala = (token) => `${PUB}/reunion/${encodeURIComponent(token)}`;
export const salaPublica = {
  ver: (token) => fetch(sala(token)).then(leer),
  horarios: (token) => fetch(`${sala(token)}/horarios`).then(leer),
  cambiar: (token, iniciaAt) => fetch(`${sala(token)}/cambiar`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ iniciaAt }),
  }).then(leer),
  entrar: (token) => fetch(`${sala(token)}/entrar`, { method: 'POST' }).then(leer).catch(() => null),
};

// Enlace para agregarla al calendario de Google (sin pedir permisos a nada).
export const enlaceCalendario = ({ iniciaAt, duracionMin = 15, enlace }) => {
  const f = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const a = new Date(iniciaAt);
  const b = new Date(a.getTime() + duracionMin * 60000);
  const q = new URLSearchParams({
    action: 'TEMPLATE', text: 'Videollamada con Simple Pyme', dates: `${f(a)}/${f(b)}`,
    details: `Entra a la reunión desde este enlace: ${enlace}`, location: enlace,
  });
  return `https://calendar.google.com/calendar/render?${q}`;
};
