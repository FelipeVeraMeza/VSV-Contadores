// LECTURA DE «DATOS PERSONALES Y TRIBUTARIOS» DEL SII · 06-10-2026
//
// Reemplaza a sii_core/sii_datos_empresa/sii_extraccion.mjs, que leía secciones
// EQUIVOCADAS (comprobado con la lectura de diagnóstico de RYG SPA, 06-10):
//   · el representante lo sacaba de «Apoderados de Grupos Empresariales» y de
//     «Sociedades a las que pertenece»; está en «Representantes legales».
//   · el inicio de actividades lo buscaba en #ctracc_3, que no existe (#ctracc3).
//   · mezclaba las actividades vigentes con las terminadas («No registra
//     información» salía como una actividad).
// Acá cada sección se encuentra por su TÍTULO y cada tabla por los nombres de
// sus COLUMNAS, no por ids internos: si el SII cambia el orden, sigue leyendo.

/** Abre todas las secciones y devuelve título + tablas (cabecera y filas). */
export async function leerSecciones(page) {
  await page.waitForSelector('#menu_datos_contribuyente', { timeout: 20000 })
  await page.evaluate(() => document.querySelector('#menu_datos_contribuyente').click())
  await page.waitForSelector('#accordionCntrb', { timeout: 20000 })
  const ids = await page.evaluate(() => [...document.querySelectorAll('#accordionCntrb .panel')].map((p) => p.id).filter(Boolean))
  // De a una y con pausa: el SII anula las cargas si se piden todas juntas.
  for (const id of ids) {
    await page.evaluate((i) => {
      const a = document.querySelector(`#${i} .panel-heading a`) || document.querySelector(`#${i} .panel-heading`)
      a?.click()
    }, id)
    await new Promise((r) => setTimeout(r, 500))
  }
  // Espera a que no quede ninguna tabla «cargando» (máximo 15 s).
  for (let i = 0; i < 30; i++) {
    const cargando = await page.evaluate(() => /cargando/i.test(document.querySelector('#accordionCntrb')?.innerText || ''))
    if (!cargando) break
    await new Promise((r) => setTimeout(r, 500))
  }
  await new Promise((r) => setTimeout(r, 1500))
  return page.evaluate(() => {
    const limpio = (t) => String(t || '').replace(/\s+/g, ' ').trim()
    const secciones = [...document.querySelectorAll('#accordionCntrb .panel')].map((p) => ({
      titulo: limpio(p.querySelector('.panel-heading')?.innerText),
      tablas: [...p.querySelectorAll('table')].map((t) => ({
        cabecera: [...t.querySelectorAll('thead th')].map((th) => limpio(th.innerText)),
        filas: [...t.querySelectorAll('tbody tr')]
          .map((tr) => [...tr.querySelectorAll('td')].map((td) => limpio(td.innerText)))
          .filter((f) => f.length && f.some(Boolean)),
      })),
    }))
    return {
      cabecera: {
        razonSocial: limpio(document.querySelector('#nameCntr')?.innerText),
        rut: limpio(document.querySelector('#rutCntr')?.innerText),
        domicilio: limpio(document.querySelector('#domiCntr')?.innerText),
        correo: limpio(document.querySelector('#mailCntr')?.innerText),
      },
      secciones,
    }
  })
}

const sinDato = (v) => !v || /^no registra|^ningún dato|^sin informaci/i.test(String(v).trim())
const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** La sección cuyo título contiene `texto`. */
const seccion = (lectura, texto) => lectura.secciones.find((s) => norm(s.titulo).includes(norm(texto)))
/** La primera tabla de la sección que tiene TODAS esas columnas. */
const tabla = (sec, ...columnas) => sec?.tablas.find((t) => columnas.every((c) => t.cabecera.some((h) => norm(h).includes(norm(c)))))
/** Las filas como objetos { columna: valor } y sin las de «No registra». */
const filas = (t) => (t?.filas || [])
  .filter((f) => !sinDato(f[0]))
  .map((f) => Object.fromEntries(t.cabecera.map((h, i) => [h, f[i] ?? ''])))
// Primero la columna que se llama EXACTAMENTE así, después la que empieza así y
// recién al final la que lo contiene: «Tipo Dirección» también contiene
// «Dirección», y tomarla dejaba la dirección como «DOMICILIO» (visto el 06-10).
const col = (fila, nombre) => {
  const ks = Object.keys(fila || {})
  const n = norm(nombre)
  const k = ks.find((h) => norm(h) === n) || ks.find((h) => norm(h).startsWith(n)) || ks.find((h) => norm(h).includes(n))
  return k ? fila[k] : ''
}

/**
 * Lo leído → el «crudo» que entiende normalizarDatosSii (datosEmpresaSii.js),
 * más lo que antes no se leía. Pura: se prueba con la lectura guardada.
 */
export function crudoDesdeSecciones(lectura = { cabecera: {}, secciones: [] }) {
  const cab = lectura.cabecera || {}
  const dir = filas(tabla(seccion(lectura, 'Direcciones'), 'Direcci'))
  const contacto = seccion(lectura, 'Tel')?.tablas.flatMap((t) => t.filas) || []
  const valorDe = (etiqueta) => contacto.find((f) => norm(f[0]).includes(norm(etiqueta)))?.[1]
  const movil = valorDe('móvil'); const fijo = valorDe('fijo')
  const inicio = filas(tabla(seccion(lectura, 'Inicio de actividades'), 'Inicio'))[0]
  const reps = filas(tabla(seccion(lectura, 'Representantes legales'), 'Nombre', 'Rut', 'A partir'))
  const actuacion = seccion(lectura, 'Representantes legales')?.tablas.find((t) => !t.cabecera.length)?.filas?.[0]?.[0] || null
  const socios = filas(tabla(seccion(lectura, 'Socios y Capital'), 'Nombre', 'Capital', 'Fecha de incorporaci'))
    .filter((f) => !Object.keys(f).some((h) => norm(h).includes('termino')))
  const actividades = filas(tabla(seccion(lectura, 'Actividades econ'), 'Actividad', 'Código', 'A partir'))
  const caracteristicas = filas(tabla(seccion(lectura, 'Caracter'), 'Descripci')).map((f) => col(f, 'Descripci')).filter(Boolean)
  const documentos = filas(tabla(seccion(lectura, 'Documentos tributarios'), 'Tipo')).map((f) => col(f, 'Tipo')).filter(Boolean)
  return {
    razonSocial: cab.razonSocial,
    rut: cab.rut,
    correo: valorDe('correo') && !sinDato(valorDe('correo')) ? valorDe('correo') : cab.correo,
    telefono: [movil, fijo].find((t) => t && !sinDato(t)) || null,
    direcciones: dir.map((f) => ['', col(f, 'Tipo'), col(f, 'Direcci'), col(f, 'A partir')].join(' | ')),
    direccion: cab.domicilio,
    comuna: (String(col(dir[0], 'Direcci') || cab.domicilio || '').match(/COMUNA\s+(.+?)(?:\s+REGI[OÓ]N|\s+CIUDAD|$)/i) || [])[1] || null,
    region: (String(col(dir[0], 'Direcci') || '').match(/REGI[OÓ]N\s+(?:DE\s+(?:LA\s+|LOS\s+)?)?(.+)$/i) || [])[1] || null,
    actividades: actividades.map((f) => [col(f, 'Actividad'), col(f, 'Código'), col(f, 'Categor'), col(f, 'Afecta'), col(f, 'A partir')].join(' | ')),
    apoderados: reps.map((f) => [col(f, 'Nombre'), col(f, 'Rut'), col(f, 'A partir')].join(' | ')),
    sociedades: socios.map((f) => [col(f, 'Nombre'), col(f, 'Rut'), col(f, '% Capital')].join(' | ')),
    inicioActividades: inicio ? `Fecha de inicio de actividades: ${col(inicio, 'Inicio')}` : null,
    fechaConstitucion: inicio ? col(inicio, 'constituci') : null,
    actuacionRepresentantes: actuacion,
    caracteristicas,
    documentos,
  }
}
