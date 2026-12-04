// DOMICILIO DEL REPRESENTANTE LEGAL EN LA FICHA DEL CRM · 04-12-2026
// Vive en empresa.direccion_rep / comuna_rep. Es donde VIVE el representante, no
// la casa matriz de la empresa: lo pide el contrato de oficina virtual.
// La región no se guarda: sale de la comuna (src/lib/comunasChile.js).
import { pool } from '../database/db.js';
import { buscarComuna } from '../lib/comunasChile.js';

// Las columnas llegan con 2026-12-04_domicilio_representante.sql. Sin ellas
// nada se cae: solo este dato no se guarda.
let hayColumnas = false;
export async function tieneDomicilioRep(c = pool) {
    if (hayColumnas) return true;
    const { rows } = await c.query(
        `SELECT count(*)::int AS n FROM pg_attribute
          WHERE attrelid = to_regclass('empresa') AND attname IN ('direccion_rep', 'comuna_rep') AND NOT attisdropped`);
    hayColumnas = rows[0].n === 2;
    return hayColumnas;
}

/** Lo que llega de la pantalla → { error } o { direccion, comuna } (undefined = no vino; null = vaciar). */
export function leerDomicilioRep({ repDireccion, repComuna } = {}) {
    const texto = (v) => (v === undefined ? undefined : String(v ?? '').trim() || null);
    const direccion = texto(repDireccion);
    let comuna = texto(repComuna);
    if (direccion && direccion.length > 255) return { error: 'El domicilio del representante admite hasta 255 caracteres.' };
    if (comuna) {
        const c = buscarComuna(comuna);
        if (!c) return { error: `La comuna del representante «${comuna.slice(0, 60)}» no existe: elígela de la lista.` };
        comuna = c.comuna;
    }
    return { direccion, comuna };
}

/**
 * El domicilio que trae un contrato, a la ficha. Devuelve { antes, ahora } si
 * cambió. `rutHash`: solo si la ficha está vacía y es del mismo representante
 * (un borrador no pisa lo que alguien cargó a mano).
 */
export async function domicilioRepDesdeContrato(c, empresaId, { repDireccion, repComuna }, { rutHash = null } = {}) {
    if (!repDireccion || !(await tieneDomicilioRep(c))) return null;
    const { rows: [e] } = await c.query('SELECT direccion_rep, comuna_rep, rut_rep_hash FROM empresa WHERE id = $1', [empresaId]);
    if (!e) return null;
    if (rutHash && (e.direccion_rep || (e.rut_rep_hash && e.rut_rep_hash !== rutHash))) return null;
    const junto = (d, k) => [d, k].filter(Boolean).join(', ');
    const antes = junto(e.direccion_rep, e.comuna_rep); const ahora = junto(repDireccion, repComuna);
    if (antes.toLowerCase() === ahora.toLowerCase()) return null;
    await c.query('UPDATE empresa SET direccion_rep = $2, comuna_rep = $3, updated_at = now() WHERE id = $1',
        [empresaId, repDireccion, repComuna || null]);
    return { antes, ahora };
}
