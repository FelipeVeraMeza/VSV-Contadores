// ============================================================================
// AGENDA DE VENTAS · LO QUE TOCA LA BASE · 16-12-2026
// ----------------------------------------------------------------------------
// Las reglas puras están en src/lib/agendaVentas.js. Acá:
//   · horasLibresDe(usuario): su agenda de reuniones en Octopus, menos lo tomado;
//   · reservar(...): crea la reunión (videollamada) en una transacción con un
//     candado por anfitrión, para que dos personas no tomen la misma hora a la
//     vez (la IA del WhatsApp y la landing pueden reservar al mismo tiempo);
//   · prospectoParaReunion(...): encuentra o crea el prospecto (por teléfono o
//     correo, nunca duplica) para que la reunión quede en su ficha.
// ============================================================================
import crypto from 'node:crypto';
import { pool } from '../../database/db.js';
import { notificarA } from '../../utils/notificaciones.js';
import { dominioVideo } from '../../utils/videoReunion.js';
import { responsableDeEmpresa } from '../../utils/responsablePorDefecto.js';
import {
  REGLAS_AGENDA, horasPosibles, horasLibres, problemaDeHora, etiquetaHorario, diaHoraChile,
} from '../../lib/agendaVentas.js';
import { instanteChile } from '../../lib/hoyChile.js';

/**
 * Las reuniones que ya tiene `usuarioId` (agendadas o en curso) desde ahora.
 * `excluir`: una reunión que no cuenta (la que se está cambiando de hora).
 */
async function ocupadosDe(usuarioId, cliente = pool, excluir = null) {
  const { rows } = await cliente.query(
    `SELECT r.inicia_at AS inicio, r.inicia_at + make_interval(mins => COALESCE(r.duracion_min, 30)) AS fin
       FROM reunion r JOIN reunion_participante rp ON rp.reunion_id = r.id AND rp.usuario_id = $1
      WHERE r.estado IN ('agendada', 'en_curso') AND r.inicia_at IS NOT NULL
        AND r.id IS DISTINCT FROM $2::uuid
        AND r.inicia_at > now() - interval '1 day' AND r.inicia_at < now() + interval '30 days'`, [usuarioId, excluir]);
  return rows;
}

/**
 * Horas libres de quien atiende, en los próximos días hábiles. Para cambiar
 * una reunión: su duración y `excluir` = su id (su propia hora no la tapa).
 */
export async function horasLibresDe(usuarioId, { ahora = new Date(), duracionMin = REGLAS_AGENDA.duracionMin, excluir = null } = {}, cliente = pool) {
  if (!usuarioId) return [];
  const reglas = { ...REGLAS_AGENDA, duracionMin };
  return horasLibres(horasPosibles(ahora, reglas), await ocupadosDe(usuarioId, cliente, excluir), duracionMin);
}

/** Quién atiende las reuniones de venta de la organización (Matías, por defecto). */
export async function anfitrionDeVentas(organizacionId) {
  return responsableDeEmpresa(null, organizacionId);
}

export class ErrorAgenda extends Error {
  constructor(mensaje, codigo = 'invalida') { super(mensaje); this.codigo = codigo; }
}

/**
 * Crea la reunión de venta. Lanza ErrorAgenda('…', 'tomada'|'invalida') si no
 * se puede: quien llama le ofrece otras horas al cliente.
 * @returns {{ reunion: { id, iniciaAt, duracionMin, titulo }, enlace: string, cuando: string }}
 */
export async function reservar({
  organizacionId, anfitrionId, personaId = null, dia, hora, titulo, descripcion, ahora = new Date(),
}) {
  const problema = problemaDeHora({ dia, hora }, ahora);
  if (problema) throw new ErrorAgenda(problema, 'invalida');
  if (!anfitrionId) throw new ErrorAgenda('No hay quién atienda la reunión.', 'invalida');
  const [hh, mm] = hora.split(':').map(Number);
  const inicio = instanteChile(dia, hh, mm);
  const dur = REGLAS_AGENDA.duracionMin;

  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    // Candado por anfitrión hasta el COMMIT: la segunda reserva simultánea
    // espera y después ve la primera como ocupada.
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('agenda:' || $1::text))`, [anfitrionId]);
    const { rows: [choque] } = await c.query(
      `SELECT 1 FROM reunion r JOIN reunion_participante rp ON rp.reunion_id = r.id AND rp.usuario_id = $1
        WHERE r.estado IN ('agendada', 'en_curso') AND r.inicia_at IS NOT NULL
          AND r.inicia_at < $2::timestamptz + make_interval(mins => $3)
          AND r.inicia_at + make_interval(mins => COALESCE(r.duracion_min, 30)) > $2::timestamptz
        LIMIT 1`, [anfitrionId, inicio.toISOString(), dur]);
    if (choque) throw new ErrorAgenda('Esa hora se acaba de ocupar.', 'tomada');

    const sala = `vsv-${crypto.randomBytes(12).toString('hex')}`;
    const { rows: [r] } = await c.query(
      `INSERT INTO reunion (organizacion_id, titulo, descripcion, sala, inicia_at, duracion_min, estado, persona_id, creado_por)
       VALUES ($1, $2, $3, $4, $5, $6, 'agendada', $7, $8)
       RETURNING id, inicia_at, duracion_min, titulo, sala`,
      [organizacionId || null, String(titulo || 'Reunión de venta').slice(0, 200), String(descripcion || '').slice(0, 2000),
       sala, inicio.toISOString(), dur, personaId, anfitrionId]);
    await c.query(
      `INSERT INTO reunion_participante (reunion_id, usuario_id, rol) VALUES ($1, $2, 'anfitrion') ON CONFLICT DO NOTHING`,
      [r.id, anfitrionId]);
    if (personaId) {
      // El prospecto queda con la reunión como próximo paso.
      await c.query(
        `UPDATE persona SET proximo_contacto = $2, estado_comercial = COALESCE(NULLIF(estado_comercial, 'Nuevo'), 'Contactado'),
                fecha_ultimo_contacto = now(), updated_at = now()
          WHERE id = $1 AND estado = 'prospecto'`, [personaId, inicio.toISOString()]);
    }
    await c.query('COMMIT');

    const cuando = etiquetaHorario({ dia, hora });
    await notificarA([anfitrionId], {
      actor: { nombre: 'Agenda de ventas', organizacionId },
      tipo: 'reunion_agendada', titulo: `Reunión de venta: ${cuando}`,
      descripcion: `${r.titulo}\n${String(descripcion || '').slice(0, 300)}`,
      prioridad: 'alta', entidad: 'reunion', entidadId: r.id, organizacionId,
    }).catch(() => {});
    return {
      reunion: { id: r.id, iniciaAt: r.inicia_at, duracionMin: r.duracion_min, titulo: r.titulo, personaId, creadoPor: anfitrionId, organizacionId },
      enlace: `https://${dominioVideo()}/${r.sala}`,
      cuando,
    };
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/**
 * El prospecto de quien agenda desde la landing: si su teléfono o correo ya
 * está en el CRM se usa esa persona (y se le suma lo que falte); si no, se crea
 * con origen «web». Devuelve { personaId, creado, esCliente }.
 */
export async function prospectoParaReunion({ organizacionId, nombre, telefono, correo = null, necesidad, ejecutivoId = null, origen = 'web' }) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const { rows: [ya] } = await c.query(
      `SELECT p.id, p.estado FROM persona p
        WHERE p.activo AND p.organizacion_id IS NOT DISTINCT FROM $1::uuid AND (
              EXISTS (SELECT 1 FROM persona_telefono t WHERE t.persona_id = p.id
                       AND RIGHT(REGEXP_REPLACE(t.telefono_norm, '\\D', '', 'g'), 8) = RIGHT($2::text, 8))
           OR ($3::text <> '' AND EXISTS (SELECT 1 FROM persona_correo e WHERE e.persona_id = p.id AND e.correo_norm = LOWER($3::text))))
        ORDER BY (p.estado = 'prospecto') DESC, p.created_at DESC LIMIT 1`,
      [organizacionId || null, telefono, correo || '']);
    let personaId = ya?.id || null;
    if (!personaId) {
      const { rows: [p] } = await c.query(
        `INSERT INTO persona (nombre, estado, origen, organizacion_id, ejecutivo_id, creado_por, necesidad, estado_comercial, observaciones, fecha_ultimo_contacto)
         VALUES ($1, 'prospecto', $2, $3, $4, $4, $5, 'Contactado', $6, now()) RETURNING id`,
        [nombre.slice(0, 120), origen, organizacionId || null, ejecutivoId, String(necesidad || '').slice(0, 500) || null,
         origen === 'web' ? 'Agendó una reunión desde la página /agendar.' : 'Agendó una reunión por WhatsApp.']);
      personaId = p.id;
      await c.query(
        `INSERT INTO persona_telefono (persona_id, telefono, telefono_norm, principal, tipo) VALUES ($1, $2::text, $2::text, true, 'movil')`,
        [personaId, telefono]);
      await c.query(
        `INSERT INTO persona_estado_historial (persona_id, estado_anterior, estado_nuevo, motivo, usuario_nombre)
         VALUES ($1, NULL, 'prospecto', $2, $3)`,
        [personaId, origen === 'web' ? 'Agendó una reunión desde la página' : 'Agendó una reunión por WhatsApp', origen === 'web' ? 'Página /agendar' : 'WhatsApp']);
    } else if (ya.estado === 'prospecto' && necesidad) {
      await c.query(
        `UPDATE persona SET necesidad = COALESCE(NULLIF(necesidad, ''), $2), updated_at = now() WHERE id = $1`,
        [personaId, String(necesidad).slice(0, 500)]);
    }
    if (correo) {
      await c.query(
        `INSERT INTO persona_correo (persona_id, correo, correo_norm, principal)
         SELECT $1, $2::text, LOWER($2::text), NOT EXISTS (SELECT 1 FROM persona_correo WHERE persona_id = $1)
          WHERE NOT EXISTS (SELECT 1 FROM persona_correo WHERE persona_id = $1 AND correo_norm = LOWER($2::text))`,
        [personaId, correo]);
    }
    await c.query('COMMIT');
    return { personaId, creado: !ya, esCliente: ya ? ya.estado !== 'prospecto' : false };
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/**
 * La próxima reunión agendada del prospecto de este teléfono, o null. La IA
 * la ve en su contexto: así no agenda una segunda ni ofrece horas de nuevo.
 * @returns {{ iniciaAt: string } | null}
 */
export async function proximaReunionPorTelefono(organizacionId, telefono, cliente = pool) {
  const d = String(telefono || '').replace(/\D/g, '');
  if (d.length < 8) return null;
  const { rows: [r] } = await cliente.query(
    `SELECT r.inicia_at FROM reunion r
       JOIN persona p ON p.id = r.persona_id
      WHERE p.organizacion_id IS NOT DISTINCT FROM $1::uuid AND r.estado = 'agendada' AND r.inicia_at > now()
        AND EXISTS (SELECT 1 FROM persona_telefono t WHERE t.persona_id = p.id
                     AND RIGHT(REGEXP_REPLACE(t.telefono_norm, '\\D', '', 'g'), 8) = RIGHT($2::text, 8))
      ORDER BY r.inicia_at LIMIT 1`, [organizacionId || null, d]);
  return r ? { iniciaAt: r.inicia_at } : null;
}

// ---------------------------------------------------------------------------
// LA SALA DE LA REUNIÓN (/reunion/:token) · 16-12-2026
// ---------------------------------------------------------------------------
/** Lo que la sala pública necesita de una reunión, o null. */
export async function reunionParaSala(id, cliente = pool) {
  const { rows: [r] } = await cliente.query(
    `SELECT r.id, r.titulo, r.sala, r.inicia_at, r.duracion_min, r.estado, r.persona_id, r.empresa_id,
            r.creado_por, r.organizacion_id, u.nombre AS anfitrion_nombre,
            COALESCE(NULLIF(trim(p.nombre), ''), e.razon_social) AS cliente_nombre
       FROM reunion r
       LEFT JOIN usuario u ON u.id = r.creado_por
       LEFT JOIN persona p ON p.id = r.persona_id
       LEFT JOIN empresa e ON e.id = r.empresa_id
      WHERE r.id = $1`, [id]);
  if (!r) return null;
  return {
    id: r.id, titulo: r.titulo, sala: r.sala, iniciaAt: r.inicia_at, duracionMin: r.duracion_min,
    estado: r.estado, personaId: r.persona_id, empresaId: r.empresa_id, creadoPor: r.creado_por,
    organizacionId: r.organizacion_id, anfitrionNombre: r.anfitrion_nombre || null, clienteNombre: r.cliente_nombre || null,
  };
}

/**
 * El cliente mueve su reunión desde la sala. Mismas reglas y mismo candado
 * que reservar(): la hora nueva tiene que estar libre para quien atiende.
 * Lanza ErrorAgenda si no se puede. Devuelve la reunión con la hora nueva.
 */
export async function cambiarHora({ reunionId, dia, hora, ahora = new Date() }) {
  const actual = await reunionParaSala(reunionId);
  if (!actual) throw new ErrorAgenda('La reunión no existe.', 'invalida');
  const dur = actual.duracionMin || REGLAS_AGENDA.duracionMin;
  const problema = problemaDeHora({ dia, hora }, ahora, { ...REGLAS_AGENDA, duracionMin: dur });
  if (problema) throw new ErrorAgenda(problema, 'invalida');
  const [hh, mm] = hora.split(':').map(Number);
  const inicio = instanteChile(dia, hh, mm);

  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    if (actual.creadoPor) {
      await c.query(`SELECT pg_advisory_xact_lock(hashtext('agenda:' || $1::text))`, [actual.creadoPor]);
    }
    const { rows: [r] } = await c.query(
      `SELECT id, inicia_at, estado FROM reunion WHERE id = $1 FOR UPDATE`, [reunionId]);
    if (!r || r.estado !== 'agendada' || !r.inicia_at || new Date(r.inicia_at) <= ahora) {
      throw new ErrorAgenda('Esta reunión ya no se puede cambiar.', 'invalida');
    }
    if (new Date(r.inicia_at).getTime() === inicio.getTime()) {
      throw new ErrorAgenda('Esa ya es la hora de tu reunión.', 'invalida');
    }
    if (actual.creadoPor) {
      const { rows: [choque] } = await c.query(
        `SELECT 1 FROM reunion x JOIN reunion_participante rp ON rp.reunion_id = x.id AND rp.usuario_id = $1
          WHERE x.id <> $4 AND x.estado IN ('agendada', 'en_curso') AND x.inicia_at IS NOT NULL
            AND x.inicia_at < $2::timestamptz + make_interval(mins => $3)
            AND x.inicia_at + make_interval(mins => COALESCE(x.duracion_min, 30)) > $2::timestamptz
          LIMIT 1`, [actual.creadoPor, inicio.toISOString(), dur, reunionId]);
      if (choque) throw new ErrorAgenda('Esa hora se acaba de ocupar.', 'tomada');
    }
    // recordatorio_at = NULL: el aviso de 15 minutos antes vuelve a salir para
    // la hora nueva (ver utils/recordatorioReunion.js).
    await c.query(
      `UPDATE reunion SET inicia_at = $2, recordatorio_at = NULL, updated_at = now() WHERE id = $1`,
      [reunionId, inicio.toISOString()]);
    if (actual.personaId) {
      await c.query(
        `UPDATE persona SET proximo_contacto = $2, updated_at = now() WHERE id = $1 AND estado = 'prospecto'`,
        [actual.personaId, inicio.toISOString()]);
    }
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }

  const antes = diaHoraChile(actual.iniciaAt);
  const cuando = etiquetaHorario({ dia, hora });
  if (actual.creadoPor) {
    await notificarA([actual.creadoPor], {
      actor: { nombre: actual.clienteNombre || 'El cliente', organizacionId: actual.organizacionId },
      tipo: 'reunion_agendada', titulo: `${actual.clienteNombre || 'El cliente'} cambió la hora: ${cuando}`,
      descripcion: `${actual.titulo}\nAntes: ${antes ? etiquetaHorario(antes) : '—'}\nAhora: ${cuando}`,
      prioridad: 'alta', entidad: 'reunion', entidadId: reunionId, organizacionId: actual.organizacionId,
    }).catch(() => {});
  }
  return { reunion: { ...actual, iniciaAt: inicio.toISOString() }, cuando };
}
