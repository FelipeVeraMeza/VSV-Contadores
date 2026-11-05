// Se carga con `node --import` antes del backend del banco de pruebas de VSV AI.
//
// Dos cortes, porque este backend no debe salir jamás de la máquina:
//   · pg: solo la base desechable. A ella se le quita el SSL que pide db.js.
//   · red: cualquier socket que no sea a 127.0.0.1 se destruye antes de conectar.
//     Eso cubre fetch, correo, WhatsApp, el SII y lo que se agregue después.
//
// Corta aunque alguien configure una variable real por error.
import net from 'node:net';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../../package.json', import.meta.url));
const pg = require('pg');

const PUERTO_BASE = '55432';
const LOCALES = new Set(['127.0.0.1', '::1', 'localhost']);

const conectarPg = pg.Client.prototype.connect;
pg.Client.prototype.connect = function (cb) {
  if (this.host !== '127.0.0.1' || String(this.port) !== PUERTO_BASE) {
    const err = new Error(`BLOQUEADO: conexión a ${this.host} fuera de la base desechable`);
    console.error(err.message);
    if (cb) return cb(err);
    return Promise.reject(err);
  }
  this.ssl = false;
  this.connection.ssl = false;
  return conectarPg.call(this, cb);
};

const destino = (args) => {
  const a = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (a && typeof a === 'object') return a.path ? null : (a.host || 'localhost');
  if (typeof a === 'number' || /^\d+$/.test(String(a))) return typeof args[1] === 'string' ? args[1] : 'localhost';
  return null;   // una tubería con nombre: no sale de la máquina
};

const conectarNet = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const host = destino(args);
  if (host !== null && !LOCALES.has(host)) {
    console.error(`BLOQUEADO: salida a ${host}`);
    process.nextTick(() => this.destroy(new Error(`BLOQUEADO: salida a ${host}`)));
    return this;
  }
  return conectarNet.apply(this, args);
};
