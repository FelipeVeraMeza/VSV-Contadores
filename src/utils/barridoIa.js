// ============================================================================
// BARRIDO DE VSV AI · las preguntas registradas no se quedan para siempre
// ----------------------------------------------------------------------------
// ia_interaccion guarda lo que se le preguntó al asistente para ver qué falla, y una
// pregunta puede nombrar a un cliente. Cada fila trae su `borrar_el` (90 días).
// ============================================================================
import { pool } from '../database/db.js';

const CADA_MS = 6 * 60 * 60 * 1000;

export const barrerInteracciones = async () => {
  try {
    const { rowCount } = await pool.query('DELETE FROM ia_interaccion WHERE borrar_el < NOW()');
    if (rowCount) console.log(`🧹 VSV AI: ${rowCount} preguntas vencidas borradas.`);
    return rowCount;
  } catch (error) {
    // Sin la migración aplicada la tabla no existe: no hay nada que borrar.
    if (error.code !== '42P01') console.error('⚠️ Barrido de VSV AI:', error.message);
    return 0;
  }
};

export const iniciarBarridoIa = () => {
  barrerInteracciones();
  setInterval(barrerInteracciones, CADA_MS).unref();
};
