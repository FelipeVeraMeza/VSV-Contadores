// ===============================================================
// Auth state de Baileys respaldado en Postgres.
// Reemplaza a useMultiFileAuthState (que guarda en la carpeta whatsapp_auth/).
//
// ¿Por qué? El filesystem de Railway es efímero: en cada redeploy se borraría
// la carpeta y habría que re-escanear el QR. En la BD, la sesión sobrevive.
// Además permite varias sesiones en paralelo (multi-WhatsApp).
// ===============================================================
import { initAuthCreds, BufferJSON, proto } from '@whiskeysockets/baileys'
import { pool } from '../../database/db.js'

// Baileys guarda Buffers dentro de las credenciales. BufferJSON los convierte
// a/desde JSON plano para poder meterlos en una columna jsonb.
//
// Guardamos SIEMPRE el texto JSON (con ::jsonb en el INSERT), no el objeto ya
// parseado: si el valor es un string simple (algunas app-state keys lo son),
// pasarlo parseado hace que node-pg lo mande sin comillas y Postgres lance
// "invalid input syntax for type json". JSON.stringify garantiza JSON válido
// para cualquier tipo (objeto, string, número).
const aTexto = (valor) => JSON.stringify(valor, BufferJSON.replacer)
const desdeJson = (valor) => JSON.parse(JSON.stringify(valor), BufferJSON.reviver)

// ---------------------------------------------------------------------------
// LA CAÍDA DEL 05-10-2026 · por qué las escrituras van en lote y en fila
// ---------------------------------------------------------------------------
// Mati vinculó su WhatsApp personal. Al reconectar, Baileys sincronizó su
// historial y pidió guardar MILES de llaves (las credenciales pasaron de 1.171
// a 4.374 filas en una hora). `set` hacía una consulta por llave, TODAS A LA
// VEZ: se comían las 10 conexiones del pool, una escritura esperaba más de 10 s
// y fallaba con «timeout exceeded when trying to connect». Nadie atrapaba ese
// error → «UNHANDLED REJECTION! Apagado de seguridad» → el servidor se apagaba,
// Railway lo levantaba, reconectaba el WhatsApp y volvía a caer. Producción
// quedó en 502 y ninguna pantalla cargaba.
//
// Ahora:
//   · todas las llaves de un `set` van en UNA consulta (por bloques de 500);
//   · las escrituras de una sesión van EN FILA: el WhatsApp usa una conexión a
//     la vez y la API nunca se queda sin pool;
//   · si la base demora, se reintenta; si igual falla, se registra y NO se
//     propaga: perder una llave es recuperable, tumbar el servidor no.
// Prueba: qa/casos/whatsapp-credenciales-lote.test.mjs
export const TAM_LOTE = 500
const REINTENTOS = 2

const esperar = (ms) => new Promise((r) => setTimeout(r, ms))

async function conReintentos(etiqueta, fn) {
  for (let intento = 0; ; intento++) {
    try {
      return await fn()
    } catch (e) {
      if (intento >= REINTENTOS) {
        console.error(`[WA] No se pudo ${etiqueta} tras ${REINTENTOS + 1} intentos:`, e.message)
        return null
      }
      await esperar(500 * 2 ** intento)
    }
  }
}

export async function usePostgresAuthState(sesionId) {
  // Una sola fila de escrituras por sesión: cada tarea espera a la anterior.
  let cola = Promise.resolve()
  const enFila = (fn) => {
    const tarea = cola.then(fn, fn)
    cola = tarea.catch(() => {})
    return tarea
  }

  const leer = async (clave) => {
    const { rows } = await pool.query(
      'SELECT valor FROM whatsapp_credencial WHERE sesion_id = $1 AND clave = $2',
      [sesionId, clave]
    )
    return rows.length ? desdeJson(rows[0].valor) : null
  }

  // Muchas llaves, una consulta por bloque. Si la misma llave viene dos veces
  // en el lote gana la última: Postgres no deja que un mismo INSERT … ON
  // CONFLICT toque dos veces la misma fila.
  const escribirLote = async (pares) => {
    for (let i = 0; i < pares.length; i += TAM_LOTE) {
      const bloque = pares.slice(i, i + TAM_LOTE)
      await pool.query(
        `INSERT INTO whatsapp_credencial (sesion_id, clave, valor, updated_at)
         SELECT $1, t.clave, t.valor::jsonb, now()
           FROM unnest($2::text[], $3::text[]) AS t(clave, valor)
         ON CONFLICT (sesion_id, clave)
         DO UPDATE SET valor = EXCLUDED.valor, updated_at = now()`,
        [sesionId, bloque.map(([c]) => c), bloque.map(([, v]) => aTexto(v))]
      )
    }
  }

  const borrarLote = async (claves) => {
    for (let i = 0; i < claves.length; i += TAM_LOTE) {
      await pool.query(
        'DELETE FROM whatsapp_credencial WHERE sesion_id = $1 AND clave = ANY($2::text[])',
        [sesionId, claves.slice(i, i + TAM_LOTE)]
      )
    }
  }

  // Si no hay credenciales guardadas, arrancamos unas nuevas → pedirá QR.
  const creds = (await leer('creds')) || initAuthCreds()

  return {
    state: {
      creds,
      keys: {
        // UNA CONSULTA PARA TODAS LAS CLAVES · 02-10-2026
        // Baileys pide decenas de claves de una vez (pre-keys, sesiones de
        // cada contacto). Eran una consulta por clave: con 40 claves, 40 viajes
        // a la base en cada mensaje cifrado, y una conexión del pool por cada
        // una mientras duraban.
        get: async (type, ids) => {
          const data = {}
          if (!ids?.length) return data
          const { rows } = await pool.query(
            'SELECT clave, valor FROM whatsapp_credencial WHERE sesion_id = $1 AND clave = ANY($2::text[])',
            [sesionId, ids.map((id) => `${type}-${id}`)]
          )
          const prefijo = `${type}-`
          for (const fila of rows) {
            let valor = desdeJson(fila.valor)
            if (type === 'app-state-sync-key' && valor) {
              valor = proto.Message.AppStateSyncKeyData.fromObject(valor)
            }
            if (valor) data[fila.clave.slice(prefijo.length)] = valor
          }
          return data
        },
        set: async (data) => {
          const aEscribir = new Map()
          const aBorrar = new Set()
          for (const type in data) {
            for (const id in data[type]) {
              const valor = data[type][id]
              const clave = `${type}-${id}`
              if (valor) { aEscribir.set(clave, valor); aBorrar.delete(clave) }
              else { aBorrar.add(clave); aEscribir.delete(clave) }
            }
          }
          await enFila(() => conReintentos('guardar llaves de WhatsApp', async () => {
            if (aEscribir.size) await escribirLote([...aEscribir])
            if (aBorrar.size) await borrarLote([...aBorrar])
          }))
        },
      },
    },
    saveCreds: () => enFila(() => conReintentos('guardar las credenciales de WhatsApp',
      () => escribirLote([['creds', creds]]))),
  }
}

// Borra toda la sesión guardada (tras un logout desde el teléfono): la próxima
// conexión pedirá un QR nuevo en vez de reintentar con credenciales muertas.
export async function limpiarCredenciales(sesionId) {
  await pool.query('DELETE FROM whatsapp_credencial WHERE sesion_id = $1', [sesionId])
}
