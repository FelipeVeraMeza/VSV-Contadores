// LOS DATOS DEL CLIENTE, DIRECTO DEL SII · 06-10-2026 (punto G del plan)
//
// Pedido de Felipe: que la ficha se complete con lo que dice el SII, entrando con
// la CLAVE DE LA EMPRESA (no la del representante). Automático al registrar un
// cliente nuevo, y a mano con «Completar datos del SII» en la ficha.
//
// Reutiliza el robot que ya existía y nadie llamaba
// (src/sii_core/sii_datos_empresa: login + lectura de «Datos personales y
// tributarios»), con dos cambios:
//   · el navegador se lanza como los demás robots: oculto en el servidor. El
//     original abría Edge con una ruta de Windows y no corría en Railway.
//   · NO se usa su guardado (sii_database.mjs): cifraba con otra llave que el
//     resto del sistema y creaba la empresa de cero. Acá solo se PROPONE qué
//     cambiar y se aplica lo que la persona acepta (o, al crear, solo lo vacío).
import puppeteer from 'puppeteer-extra'
import StealthPlugin from 'puppeteer-extra-plugin-stealth'
import { loginSII, cerrarSesion } from '../../sii_core/sii_datos_empresa/sii_login.mjs'
import { leerSecciones, crudoDesdeSecciones } from './lecturaSii.js'
import { cleanRut } from '../../lib/rut.js'

puppeteer.use(StealthPlugin())

export class ErrorSii extends Error {
  constructor(mensaje, status = 400) { super(mensaje); this.status = status }
}

// «No registra», «No registra información», «Sin giro registrado»: el SII dice
// que no hay dato, no es un dato (visto en la lectura real de RYG SPA, 06-10).
const vacio = (v) => {
  const t = String(v ?? '').replace(/\s+/g, ' ').trim()
  return !t || /^no registra/i.test(t) || /^sin giro/i.test(t) ? null : t
}
// «ALMTE LYNCH 77 COMUNA FREIRE REGION DE LA ARAUCANIA» → «ALMTE LYNCH 77»: la
// comuna va en su campo y la región no se guarda.
const soloCalle = (d) => vacio(String(d || '').trim().split(/(?:^|\s+)(?:COMUNA|CIUDAD|REGI[OÓ]N)\b/i)[0])

/** Lo que devuelve el robot → datos limpios. Pura: se prueba sin SII. */
export function normalizarDatosSii(crudo = {}) {
  const actividades = (crudo.actividades || []).map((fila) => {
    const [descripcion, codigo] = String(fila).split(' | ')
    return { descripcion: vacio(descripcion), codigo: vacio(codigo) }
  }).filter((a) => a.descripcion)
  const personas = (filas) => (filas || []).map((fila) => {
    const [nombre, rut] = String(fila).split(' | ')
    return { nombre: vacio(nombre), rut: vacio(rut) }
  }).filter((p) => p.nombre && !/no registra/i.test(p.nombre))
  const direccion = soloCalle(crudo.direcciones?.[0]?.split(' | ')[2]) || soloCalle(crudo.direccion)
  const correo = vacio(crudo.correo)
  const inicio = String(crudo.inicioActividades || '').match(/(\d{2}-\d{2}-\d{4})/)?.[1] || null
  const fecha = (v) => String(v || '').match(/(\d{2}-\d{2}-\d{4})/)?.[1] || null
  return {
    razonSocial: vacio(crudo.razonSocial),
    rut: vacio(crudo.rut),
    giro: actividades[0]?.descripcion || null,
    actividades,
    direccion,
    comuna: vacio(crudo.comuna),
    correo: correo && /@/.test(correo) ? correo.toLowerCase() : null,
    telefono: vacio(crudo.telefono),
    inicioActividades: inicio,
    representantes: personas(crudo.apoderados),
    socios: personas(crudo.sociedades),
    // Lo que antes no se leía (06-10-2026): se muestra en la ficha del SII y
    // queda en la bitácora; no tiene columna propia en la empresa.
    region: vacio(crudo.region),
    fechaConstitucion: fecha(crudo.fechaConstitucion),
    actuacionRepresentantes: vacio(crudo.actuacionRepresentantes),
    caracteristicas: (crudo.caracteristicas || []).map(vacio).filter(Boolean),
    documentos: (crudo.documentos || []).map(vacio).filter(Boolean),
  }
}

// Los campos de la ficha que se pueden completar desde el SII.
export const CAMPOS_SII = [
  { campo: 'razon_social', etiqueta: 'Razón social', de: (d) => d.razonSocial },
  { campo: 'giro', etiqueta: 'Giro', de: (d) => d.giro },
  { campo: 'email_corporativo', etiqueta: 'Correo', de: (d) => d.correo },
  { campo: 'telefono_corporativo', etiqueta: 'Teléfono', de: (d) => d.telefono },
  { campo: 'nombre_rep', etiqueta: 'Representante legal', de: (d) => d.representantes[0]?.nombre || null },
  // El RUT se guarda cifrado (rut_rep_encrypted + rut_rep_hash): ver siiDatos.controllers.js.
  { campo: 'rut_rep', etiqueta: 'RUT del representante', de: (d) => d.representantes[0]?.rut || null },
  { campo: 'direccion', etiqueta: 'Dirección (casa matriz)', de: (d) => d.direccion },
  { campo: 'comuna', etiqueta: 'Comuna', de: (d) => d.comuna },
]

const comparable = (v) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9@]/gi, '').toLowerCase()

/**
 * Qué cambiaría en la ficha. `actual` = { razon_social, giro, …, direccion, comuna }.
 * Con `soloVacios` (al crear el cliente) nunca propone pisar algo escrito.
 */
export function cambiosPropuestos(actual = {}, datos = {}, { soloVacios = false } = {}) {
  return CAMPOS_SII.map(({ campo, etiqueta, de }) => ({ campo, etiqueta, actual: actual[campo] ?? null, sii: de(datos) }))
    .filter((c) => c.sii && comparable(c.sii) !== comparable(c.actual))
    .filter((c) => !soloVacios || !vacio(c.actual))
}

// Un robot del SII a la vez: el SII limita las sesiones abiertas por RUT y dos
// navegadores juntos en el servidor se comen la memoria.
let ocupado = false

export async function leerDatosDelSii({ rutEmpresa, clave }) {
  if (!rutEmpresa || !clave) throw new ErrorSii('Falta el RUT de la empresa o su clave del SII («Clave SII · Empresa» en la ficha).')
  if (ocupado) throw new ErrorSii('Ya hay una consulta al SII en curso. Intenta en un minuto.', 409)
  ocupado = true
  const sinPantalla = process.platform === 'linux' && !process.env.DISPLAY
  const oculto = process.env.NODE_ENV === 'production' || sinPantalla || process.env.SII_HEADLESS === '1'
  let browser
  let page
  try {
    browser = await puppeteer.launch({
      headless: oculto,
      defaultViewport: { width: 1600, height: 1000 },
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    })
    page = await browser.newPage()
    page.setDefaultNavigationTimeout(60000)
    const rut = cleanRut(rutEmpresa)
    await loginSII(page, rut, clave)
    const entro = await page.waitForSelector('#menu_datos_contribuyente', { timeout: 20000 }).then(() => true).catch(() => false)
    if (!entro) throw new ErrorSii('El SII no aceptó el RUT y la clave de la empresa. Revisa la «Clave SII · Empresa».', 422)
    const datos = normalizarDatosSii(crudoDesdeSecciones(await leerSecciones(page)))
    // Que el SII haya mostrado ESTA empresa y no otra (una clave de representante
    // con varias empresas a cargo entra a su propio RUT).
    if (datos.rut && cleanRut(datos.rut).replace(/\./g, '') !== rut.replace(/\./g, '')) {
      throw new ErrorSii(`El SII mostró otro RUT (${datos.rut}): esa clave no es la de esta empresa.`, 422)
    }
    return datos
  } finally {
    if (page) await cerrarSesion(page).catch(() => {})
    if (browser) await browser.close().catch(() => {})
    ocupado = false
  }
}
