// ¿YA ESTÁ APLICADA LA MIGRACIÓN 2026-12-08_prospectos.sql? · 08-12-2026
// Las columnas nuevas de `persona` (valor estimado, referido, campaña,
// calificación) son opcionales: sin la migración todo lo demás funciona y esos
// campos simplemente no se guardan. Se pregunta una vez y se recuerda.
import { pool } from '../../database/db.js';

export const COLUMNAS_NUEVAS = ['valor_estimado', 'referido_por', 'campana', 'calificacion'];

let cache = null;
let cuando = 0;

export async function columnasPersona(cliente = pool) {
  // Se vuelve a mirar cada 10 minutos: si la migración se aplica con el
  // servidor andando, los campos se activan solos sin reiniciar.
  if (cache && Date.now() - cuando < 10 * 60_000) return cache;
  try {
    const { rows } = await cliente.query(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'persona' AND column_name = ANY($1::text[])`,
      [COLUMNAS_NUEVAS]);
    cache = new Set(rows.map((r) => r.column_name));
  } catch {
    cache = new Set();
  }
  cuando = Date.now();
  return cache;
}

/** Solo para pruebas. */
export const olvidarColumnas = () => { cache = null; cuando = 0; };
