import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { FRONTEND_URL } from '../../config.js';

// Configuración de CORS
// src/config/security.js

// src/config/security.js

// LA LANDING DE LA OFICINA VIRTUAL · 20-10-2026
// Vive dentro de VSV Contadores (mismo dominio que el CRM, ya permitido). Solo
// si se define OV_URL_PUBLICA con OTRO dominio se agrega ese, con y sin «www»:
// sin esto el navegador bloquearía todas las llamadas de la landing a la API.
export const origenesOficinaVirtual = (url = process.env.OV_URL_PUBLICA || '') => {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return [];
    const host = u.hostname.replace(/^www\./, '');
    return [`https://${host}`, `https://www.${host}`];
  } catch { return []; }
};

// Un origen es solo esquema + dominio: FRONTEND_URL lleva la ruta /octopus y,
// tal cual, nunca calzaría con lo que manda el navegador.
const origenDe = (url) => { try { return new URL(url).origin; } catch { return null; } };

const allowedOrigins = [
  origenDe(FRONTEND_URL),
  origenDe(process.env.FRONTEND_URL),
  ...origenesOficinaVirtual(),
  // La app en simple-pyme.cl/octopus/ (06-11-2026), con y sin
  // www. Los despliegues de Vercel se aceptan más abajo, por nombre.
  'https://simple-pyme.cl',
  'https://www.simple-pyme.cl',
  'http://localhost:5173',
  'http://localhost:3000',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:3000'
];

// ¿El origen está permitido?
const isAllowedOrigin = (origin) => {
  // Peticiones sin Origin (curl, server-to-server, health checks): permitidas.
  if (!origin) return true;
  if (allowedOrigins.includes(origin)) return true;
  try {
    const host = new URL(origin).hostname;
    // Cualquier despliegue de Vercel de ESTE proyecto (producción y previews):
    // vsv-contadores.vercel.app, vsv-contadores-git-xxx.vercel.app, etc.
    if (host.endsWith('.vercel.app') && host.startsWith('vsv-contadores')) return true;
  } catch (e) { /* origen mal formado */ }
  return false;
};

export const corsOptions = {
  origin: (origin, callback) => {
    if (isAllowedOrigin(origin)) {
      callback(null, true);
    } else {
      console.log('🛑 Origen bloqueado por CORS:', origin);
      // null + false: deniega sin lanzar error (evita 500 en el preflight).
      callback(null, false);
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-session-id', 'x-company-id', 'x-company-rut'],
  exposedHeaders: ['x-session-id'],
  optionsSuccessStatus: 204
};

// Es POR IP, y en la oficina todos salen por la misma: el cupo es de toda la
// oficina junta. Con 1000, una persona con WhatsApp abierto (tres sondeos,
// ~55 peticiones por minuto) se comía 825 en 15 minutos y el resto empezaba a
// recibir «Demasiadas peticiones». 5000 deja holgura para el equipo y sigue
// cortando una inundación. El login tiene su propio límite (loginLimiter).
export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiadas peticiones. Intente más tarde.' }
});

// ============================================================================
// LÍMITE DEL LOGIN · 30-09-2026
// ----------------------------------------------------------------------------
// El login solo tenía el límite global: 1000 intentos cada 15 minutos por IP,
// unas 96.000 contraseñas al día para quien quisiera adivinar una.
//
// Cuenta solo los intentos FALLIDOS (`skipSuccessfulRequests`) y por IP +
// usuario: en la oficina todos salen por la misma IP, y que alguien se
// equivoque cinco veces con su clave no puede dejar afuera a los demás.
// ============================================================================
export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const quien = String(req.body?.identificador ?? req.body?.email ?? '').trim().toLowerCase();
    return `${ipKeyGenerator(req.ip)}|${quien}`;
  },
  message: { message: 'Demasiados intentos fallidos. Espera 15 minutos antes de volver a intentar.' }
});

// TOPE POR IP, SIN IMPORTAR EL USUARIO · 03-10-2026
// El de arriba es por IP + usuario: desde una IP se podían probar 10 claves
// contra CADA RUT, y RUTs hay de sobra (rociar «Vsv2026!» sobre mil cuentas).
// Este cuenta los fallidos de la IP entera. 60 deja trabajar a una oficina que
// sale por una sola IP aunque varios se equivoquen.
export const loginIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  message: { message: 'Demasiados intentos fallidos desde esta conexión. Espera 15 minutos.' }
});

// «¿Olvidaste tu clave?» es público y manda un correo: sin tope, un script
// gasta el cupo diario de Resend (100) en minutos y nadie más recibe nada.
// Cubre los dos pasos —pedir el enlace y usarlo—, así que también frena a
// quien intente adivinar enlaces.
export const recuperarClaveLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  message: { success: false, message: 'Demasiados intentos. Espera 15 minutos antes de volver a intentar.' }
});

// El registro es público y crea una cuenta activa: sin tope, un script crea
// miles. Cinco por hora por IP alcanza para quien se registra de verdad.
export const registroLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  message: { message: 'Demasiados registros desde esta conexión. Intenta más tarde.' }
});

// ============================================================================
// LÍMITE PROPIO PARA LAS ACCIONES QUE SALEN AL MUNDO
// ----------------------------------------------------------------------------
// El limitador de arriba es global: 1000 peticiones cada 15 minutos compartidas
// por toda la API. Para consultar está bien, pero dispara igual de fácil un
// envío de 93 correos a clientes reales o un lote de facturas al SII.
//
// Estas acciones no se repiten: se hacen una vez al mes. Un puñado de intentos
// por ventana es de sobra, y corta el caso de apretar el botón dos veces por
// nervios o por un doble clic.
//
// Va POR USUARIO y no por IP: en una oficina todos salen por la misma IP, y no
// tiene sentido que el envío de uno le consuma el cupo al otro.
// ============================================================================
export const envioMasivoLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  // Por usuario cuando hay sesión; si no, por IP.
  //
  // La IP NO se puede usar cruda: en IPv6 cada equipo tiene un rango enorme de
  // direcciones, así que quien quisiera saltarse el límite solo tendría que
  // cambiar de dirección dentro de su propio rango. `ipKeyGenerator` normaliza
  // el rango a una sola clave. express-rate-limit avisaba de esto en cada
  // arranque del servidor (ERR_ERL_KEY_GEN_IPV6).
  keyGenerator: (req) => req.user?.usuarioId || ipKeyGenerator(req.ip),
  message: {
    ok: false,
    error: 'Demasiados envíos masivos seguidos. Espera unos minutos: si el anterior salió bien, no hace falta repetirlo.'
  }
});

// «Pedir un cambio» desde la ficha de un cliente (28-10-2026). Cada pedido
// crea un ticket y un aviso para la oficina: cinco por hora alcanzan de sobra
// para quien de verdad necesita algo, y cortan el botón apretado veinte veces.
// RESERVAR REUNIONES Y ENVIAR GASTOS · 10-11-2026
// Compartían el freno de «Pedir un cambio» (5 por hora) y contaban también los
// intentos con error: un cliente que corregía su planilla tres veces quedaba
// bloqueado una hora. Acá solo cuenta lo que salió bien, y el tope es más alto.
export const portalClienteLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 15,
  skipFailedRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.usuarioId || ipKeyGenerator(req.ip),
  message: {
    success: false,
    message: 'Hiciste varias solicitudes en la última hora. Espera un poco o escríbenos por WhatsApp si es urgente.'
  }
});

export const pedidoClienteLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.usuarioId || ipKeyGenerator(req.ip),
  message: {
    success: false,
    message: 'Ya nos mandaste varios pedidos en la última hora. Los estamos revisando; si es urgente, escríbenos por WhatsApp.'
  }
});
