// =====================================================================
// 📢 MÓDULO DE RECORDATORIO DE PAGO (independiente del facturador masivo)
// ---------------------------------------------------------------------
// Le manda un correo a quien tiene el cobro del mes PENDIENTE_PAGO
// recordándole que debe pagar. NO adjunta la factura (es solo aviso).
// La lista sale de `cobro_mensual`, no de las facturas enviadas: al que ya
// pagó no se le cobra de nuevo. Ver obtenerDestinatariosRecordatorio().
//
// Reutiliza el motor de envío (Gmail API / Resend / SMTP con reintentos)
// de mensajes_facturador_masivo.mjs para no duplicar credenciales/lógica.
//
// Se dispara desde un botón en Facturación (endpoint /dte/enviar-recordatorios).
// =====================================================================
import crypto from 'node:crypto';
import 'dotenv/config';
import { pool } from '../../../../database/db.js';
import { enviarConReintentos, ENLACE_FLOW_GENERICO } from './mensajes_facturador_masivo.mjs';
import { enlaceParaCorreo } from '../../../../services/flow/pagosFlow.js';
import { frenosDeTarjeta, tarjetaParaCorreo } from '../../../../services/flow/tarjetaCorreos.js';
import { TEXTO_AUTORIZACION, textoCargoProgramado } from '../../../../lib/cargoTarjeta.js';
// Para que estos recordatorios aparezcan en Comunicaciones → Enviados. Antes
// solo quedaban en la bitácora, y la pantalla de Enviados lee `correo_envio`:
// se mandaban 40 y en pantalla no se veía ninguno.
import { abrirRegistroTanda, anotarEnvio, cerrarRegistroTanda } from '../../../../utils/registroEnvio.js';
import { registrar } from '../../../../utils/bitacora.js';
import { abrirProceso, latir, cerrarProceso } from '../../../../utils/procesoEnCurso.js';
import { hoyChile } from '../../../../lib/hoyChile.js';

const delay = (ms) => new Promise(res => setTimeout(res, ms));

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
               'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

// Fecha tope de pago que se le escribe al cliente: el 5 del mes SIGUIENTE al
// periodo que se está cobrando (el cobro de julio vence el 5 de agosto).
//
// Antes era la constante '5 de julio' escrita a mano. El 30-jul seguía diciendo
// eso, o sea que el correo le habría pedido a 93 clientes pagar en una fecha ya
// pasada. Calculándola no vuelve a quedar vieja.
//
// Si algún mes la fecha es otra, se manda `fechaLimite` en el cuerpo del POST a
// /dte/enviar-recordatorios y este cálculo no se usa.
export const fechaLimitePorDefecto = (periodo = null) => {
    const base = periodo ? new Date(`${String(periodo).slice(0, 7)}-01T00:00:00`) : new Date();
    const siguiente = new Date(base.getFullYear(), base.getMonth() + 1, 1);
    return `5 de ${MESES[siguiente.getMonth()]}`;
};

// LA FECHA LÍMITE DE CADA FACTURA · 23-11-2026
//
// Antes se calculaba UNA fecha para toda la tanda, con el periodo del primer
// destinatario (orden alfabético). Con vencidas de varios meses salía una fecha
// ya pasada para todos: el 18-11 y el 20-11 salieron 59 recordatorios que
// pedían pagar «a más tardar el 5 de octubre», incluso a facturas de octubre
// emitidas el 28-10.
//
// La regla (decidida el 23-11-2026):
//   · factura que aún no vence → su fecha de vencimiento real;
//   · factura ya vencida       → se dice cuándo venció y se da un plazo nuevo
//                                de DIAS_PLAZO_VENCIDA días desde hoy.
// Si quien envía fija `fechaLimite` a mano, manda esa.
export const DIAS_PLAZO_VENCIDA = 5;

const ES_DIA = /^\d{4}-\d{2}-\d{2}$/;
const sumarDias = (dia, n) => {
    const [a, m, d] = dia.split('-').map(Number);
    return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10);
};
// El vencimiento real de la factura; sin él, el 5 del mes siguiente al periodo.
export const venceDe = (dest) => {
    if (ES_DIA.test(String(dest?.vence || ''))) return dest.vence;
    if (!/^\d{4}-\d{2}/.test(String(dest?.periodo || ''))) return null;
    const [a, m] = dest.periodo.split('-').map(Number);
    return new Date(Date.UTC(a, m, 5)).toISOString().slice(0, 10);
};
// «28 de noviembre»; con el año solo si no es el de hoy («5 de enero de 2027»).
const diaEnPalabras = (dia, hoy) => {
    const [a, m, d] = dia.split('-').map(Number);
    return `${d} de ${MESES[m - 1]}${String(a) !== hoy.slice(0, 4) ? ` de ${a}` : ''}`;
};

/**
 * @param {{vence?: string|null, periodo?: string|null}} dest  vence = 'AAAA-MM-DD'
 * @param {string} hoy  'AAAA-MM-DD' en Chile
 * @returns {{texto: string, vencidaEl: string|null}}
 */
export const fechaLimiteDe = (dest, hoy, { forzada = null } = {}) => {
    if (forzada) return { texto: forzada, vencidaEl: null };
    // Sin vencimiento registrado: el 5 del mes siguiente al periodo.
    const vence = venceDe(dest);
    if (!vence) return { texto: diaEnPalabras(sumarDias(hoy, DIAS_PLAZO_VENCIDA), hoy), vencidaEl: null };
    if (vence >= hoy) return { texto: diaEnPalabras(vence, hoy), vencidaEl: null };
    return { texto: diaEnPalabras(sumarDias(hoy, DIAS_PLAZO_VENCIDA), hoy), vencidaEl: diaEnPalabras(vence, hoy) };
};

// Firma que ya usa el facturador (misma imagen, misma ruta relativa al cwd del server).
const RUTA_FIRMA = './src/components/facturacion/data/firma mati.jpeg';

const ES_CORREO = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// Algunas fichas traen VARIOS correos en un solo campo, separados con punto y
// coma: "uno@gmail.com; otro@gmail.com". Nodemailer entiende la lista separada
// por COMA, no por punto y coma: si se le pasa tal cual, trata todo como una
// sola dirección malformada y ese cliente no recibe nada.
//
// Devuelve la lista lista para el campo `to`, o null si no quedó ninguna válida.
// También se separa por ESPACIO. Hay fichas cargadas así —"karlla@x.cl
// mary@x.cl", sin punto y coma— y con el separador anterior quedaban como una
// sola dirección malformada: ese cliente no recibía nada y nadie se enteraba.
//
// La comparación para no repetir es en minúsculas: "Ventas@x.cl" y
// "ventas@x.cl" son el mismo buzón, y mandar dos veces se ve descuidado.
export const normalizarCorreos = (crudo) => {
    const vistos = new Set();
    const validos = [];
    for (const trozo of String(crudo || '').split(/[;,\s]+/)) {
        const c = trozo.trim();
        if (!ES_CORREO.test(c)) continue;
        const clave = c.toLowerCase();
        if (vistos.has(clave)) continue;
        vistos.add(clave);
        validos.push(c);
    }
    return validos.length ? validos.join(', ') : null;
};

// 📊 Estado en vivo para que la página pueda mostrar el progreso (como estadoRobot).
export const estadoRecordatorio = {
    activo: false,
    total: 0,
    actual: 0,
    enviados: 0,
    fallidos: 0,
    ultimoCorreo: '',
    finalizado: false,
    error: null,
};

function resetEstado(total) {
    estadoRecordatorio.activo = true;
    estadoRecordatorio.total = total;
    estadoRecordatorio.actual = 0;
    estadoRecordatorio.enviados = 0;
    estadoRecordatorio.fallidos = 0;
    estadoRecordatorio.ultimoCorreo = '';
    estadoRecordatorio.finalizado = false;
    estadoRecordatorio.error = null;
}

// =====================================================================
// 👥 DESTINATARIOS: los que DEBEN, no los que recibieron factura
// ---------------------------------------------------------------------
// La fuente es `cobro_mensual`, la cuenta por cobrar del mes, filtrada por
// estado PENDIENTE_PAGO. Antes la lista salía de `correos_facturas` (todas las
// facturas enviadas desde el 27-jun), que es otra cosa: ahí está quien recibió
// la factura, haya pagado o no. Con esa fuente el recordatorio le llegaba
// también a quien ya había pagado.
//
// Cuando un cobro se hace efectivo pasa a PAGADA y sale solo de esta lista, así
// que el recordatorio siempre refleja la deuda real del momento en que se manda.
//
// El correo se toma del que se usó para enviar la factura (cruce por folio, que
// es la llave común entre `cobro_mensual` y `correos_facturas`); si no hay, cae
// al email corporativo de la ficha.
//
// ⚠️ SIEMPRE acotado a `organizacionId`. Sin ese filtro, un administrador de otra
// firma veía —y podía escribirle a— los clientes de esta. Se detectó el 31-jul,
// al separar a Victor en su propia organización.
// =====================================================================
export async function obtenerDestinatariosRecordatorio({ periodo = null, soloActivos = true, folios = null, organizacionId = null, tipo = 'recordatorio', forzar = false } = {}) {
    // `folios`: si viene, se manda SOLO a esos (lo que el usuario marcó en la
    // pantalla). Si no viene, a todos los pendientes del periodo.
    const lista = Array.isArray(folios)
        ? folios.map(f => String(f).trim()).filter(Boolean)
        : null;

    // Con folios marcados la consulta no usa el periodo, así que ese parámetro
    // desaparece y los números se corren. Se calculan en vez de escribirlos: si
    // se dejaran fijos, Postgres rechazaría la consulta por un parámetro
    // declarado y nunca usado.
    const conFolios = Boolean(lista?.length);

    // Con folios marcados NO se filtra por cartera. El 20-11-2026 se marcaron
    // dos facturas vencidas de agosto y la confirmación dijo «1 cliente»:
    // GERARDO LAGOS PUBLICIDAD está de baja (activo = false) pero sigue debiendo
    // agosto y septiembre, y este filtro lo sacaba sin decir nada. Irse de la
    // cartera no borra la deuda: si alguien lo marcó, es a él a quien se cobra.
    // La empresa principal (la firma) nunca se cobra a sí misma.
    const filtroCartera = !soloActivos ? ''
        : conFolios ? 'AND e.es_principal = false'
        : 'AND e.es_principal = false AND e.en_cartera IS NOT FALSE AND e.activo IS NOT FALSE';
    const valores = conFolios ? [organizacionId, lista] : [periodo, organizacionId];
    const pOrg = conFolios ? '$1' : '$2';
    const filtroFolios = conFolios ? 'AND TRIM(c.folio) = ANY($2::text[])' : '';

    // ⚠️ NO SE ADIVINA UN MES. Sin periodo explícito se cobra TODO lo pendiente.
    //
    // Este filtro cambió dos veces y las dos fallaron, porque el problema no era
    // cuál mes elegir sino que se eligiera uno:
    //
    //   · Mes en curso → el 01-08-2026 buscaba cobros de agosto, que aún no
    //     existían, con 81 deudores de julio a la vista en la pantalla.
    //   · MAX(periodo) → el 02-09-2026 eligió septiembre —4 cobros recién
    //     generados— y dejó fuera los 71 de agosto, que son los que de verdad
    //     había que perseguir.
    //   · MIN(periodo) sería el mismo error al revés: elegiría julio (5 cobros)
    //     e ignoraría los otros 76.
    //
    // Con deuda en julio, agosto Y septiembre a la vez, cualquier mes único deja
    // fuera a la mayoría. Para acotar, se pasa `periodo` o se marcan los folios.
    const filtroPeriodo = conFolios
        ? 'TRUE'
        : '($1::date IS NULL OR c.periodo = $1::date)';

    const { rows } = await pool.query(
        `SELECT e.razon_social       AS "razonSocial",
                c.id                 AS "cobroId",
                -- Faltaba (23-11-2026): sin esto los 248 recordatorios del 02 al
                -- 20-11 quedaron en Enviados sin empresa y no salían en su ficha.
                c.empresa_id         AS "empresaId",
                -- El vencimiento real de ESTA factura: de él sale su fecha límite.
                to_char(c.fecha_vencimiento, 'YYYY-MM-DD') AS "vence",
                c.folio,
                -- Pagó por Flow y falta el visto bueno (31-10-2026): para el
                -- cliente ya está pagada; no se le recuerda.
                EXISTS (SELECT 1 FROM pago_flow p WHERE p.cobro_id = c.id AND p.estado = 'pagado'
                          AND p.revision = 'por_revisar') AS "pagadoPorFlow",
                -- Días distintos en que ya se le recordó ESTA factura.
                (SELECT count(DISTINCT (g.created_at AT TIME ZONE 'America/Santiago')::date)::int FROM cobro_gestion g
                  WHERE g.cobro_id = c.id AND g.tipo = 'correo' AND g.texto LIKE 'Recordatorio de pago%') AS "avisosPrevios",
                c.monto_facturado    AS "monto",
                -- El TOTAL con IVA del documento real: es lo que el cliente
                -- tiene que transferir. La columna monto_facturado es neto.
                (SELECT de.monto_total FROM documentos_emitidos de
                  WHERE de.folio::text = TRIM(c.folio) AND de.tipo_dte IN (33, 34)
                    AND de.monto_total > 0
                  ORDER BY de.fecha_emision DESC LIMIT 1) AS "montoBruto",
                to_char(c.periodo, 'YYYY-MM') AS "periodo",
                -- LOS DOS, no uno u otro.
                --
                -- Antes esto era COALESCE(cf.correo, e.email_corporativo): si la
                -- factura se había enviado a una dirección, la de la ficha se
                -- ignoraba por completo. El resultado es que a quien tenía DOS
                -- correos cargados a propósito —el dueño y su contador, por
                -- ejemplo— el recordatorio le llegaba solo a uno.
                --
                -- Al 06-08-2026 eran 4 de los 81 deudores de julio. Se juntan
                -- las dos fuentes y normalizarCorreos saca los repetidos.
                CONCAT_WS('; ', cf.correo, e.email_corporativo) AS correo
           FROM cobro_mensual c
           JOIN empresa e ON e.id = c.empresa_id
           LEFT JOIN LATERAL (
                SELECT f.correo
                  FROM correos_facturas f
                 WHERE TRIM(f.folio) = TRIM(c.folio)
                   AND f.estado = 'enviado'
                   AND f.correo LIKE '%@%'
                   AND f.correo NOT ILIKE '%No_encontrado%'
                   AND f.correo NOT ILIKE '%Error_al_leer%'
                   AND f.correo NOT ILIKE '%falta_correo%'
                 ORDER BY f.fecha DESC
                 LIMIT 1
           ) cf ON true
          WHERE ${filtroPeriodo}
            AND c.estado = 'PENDIENTE_PAGO'
            AND c.organizacion_id IS NOT DISTINCT FROM ${pOrg}::uuid
            ${filtroCartera}
            ${filtroFolios}
          ORDER BY e.razon_social`,
        valores
    );

    // Sin correo no hay a quién escribirle. Se devuelven aparte para que la
    // pantalla los muestre: son cobros que hay que perseguir por otra vía.
    const destinatarios = [];
    const excluidos = [];

    // Ya transfirió y falta el visto bueno (05-12-2026): para el cliente está
    // pagada. Si esto falla, los recordatorios siguen como antes.
    const transferidos = rows.length ? await import('../../../../services/flow/pagosFlow.js')
        .then((m) => m.cobrosConTransferencia(organizacionId)).catch(() => new Set()) : new Set();

    // Alguien ya pidió cobrarla a su tarjeta en unos días (23-12-2026): no se le
    // recuerda ni se le avisa suspensión. Si rechaza dos veces, vuelve a la lista.
    // Con el cobro con tarjeta apagado viene vacío, sin mirar la base.
    const porTarjeta = rows.length ? await frenosDeTarjeta(organizacionId)
        .catch((e) => { console.warn(`⚠️ Sin revisar las tarjetas inscritas: ${e.message}`); return new Map(); }) : new Map();

    // EL FRENO · 21-12-2026 (src/lib/cobranzaPlan.js): en disputa, con acuerdo al
    // día, promesa vigente o comprobante por revisar no se le cobra; y nunca más
    // del tope por semana. El 09-12 hubo clientes con 4 correos en un día.
    // `forzar` lo decide una persona, viendo el motivo. La suspensión no usa el
    // tope: es el último paso y siempre pregunta. Si esto falla, sigue como antes.
    const frena = rows.length && !forzar
        ? await import('../../../../services/cobranza/plan.js')
            .then((m) => m.frenosDeCobranza(organizacionId, { tope: tipo !== 'suspension' }))
            .catch((e) => { console.warn(`⚠️ Sin freno de cobranza: ${e.message}`); return () => null; })
        : () => null;

    // La suspensión es SOLO para lo vencido (09-12-2026): a quien todavía está
    // en plazo no se le suspende nada, aunque se lo haya marcado.
    const hoy = hoyChile();
    for (const fila of rows) {
        const d = { ...fila, montoBruto: brutoDe(fila) };
        const correo = normalizarCorreos(d.correo);
        const vence = venceDe(d);
        if (tipo === 'suspension' && vence && vence >= hoy) {
            excluidos.push({ ...d, motivo: `todavía está en plazo (vence el ${fechaCompleta(vence)})` });
        } else if (d.pagadoPorFlow) {
            excluidos.push({ ...d, motivo: 'ya pagó por Flow; falta aprobarlo en «Pagos por aprobar»' });
        } else if (transferidos.has(d.cobroId)) {
            excluidos.push({ ...d, motivo: 'ya transfirió; falta aprobarlo en «Pagos por aprobar»' });
        } else if (porTarjeta.has(d.cobroId)) {
            excluidos.push({ ...d, motivo: porTarjeta.get(d.cobroId) });
        } else if (!correo) {
            excluidos.push({ ...d, motivo: 'no tiene correo válido registrado' });
        } else if (frena({ id: d.cobroId, empresaId: d.empresaId })) {
            excluidos.push({ ...d, motivo: frena({ id: d.cobroId, empresaId: d.empresaId }), frenado: true });
        } else {
            destinatarios.push({ ...d, correo });
        }
    }

    // Un folio marcado que la consulta no devolvió NO puede desaparecer en
    // silencio: la pantalla diría «a 1» con 2 marcados y nadie sabría por qué.
    // Se busca qué pasa con él y se informa entre los que quedan fuera.
    if (conFolios) {
        const devueltos = new Set(rows.map(r => String(r.folio).trim()));
        const faltan = lista.filter(f => !devueltos.has(f));
        if (faltan.length) {
            const { rows: otros } = await pool.query(
                `SELECT TRIM(c.folio) AS folio, c.estado, e.razon_social AS "razonSocial", e.es_principal
                   FROM cobro_mensual c JOIN empresa e ON e.id = c.empresa_id
                  WHERE TRIM(c.folio) = ANY($1::text[])
                    AND c.organizacion_id IS NOT DISTINCT FROM $2::uuid`,
                [faltan, organizacionId]
            );
            const porFolio = new Map(otros.map(o => [o.folio, o]));
            for (const f of faltan) {
                const o = porFolio.get(f);
                excluidos.push({
                    folio: f,
                    razonSocial: o?.razonSocial || `Folio ${f}`,
                    motivo: !o ? 'no tiene cobro asociado'
                        : o.es_principal ? 'es la empresa principal'
                        : `su cobro está ${String(o.estado).replace(/_/g, ' ').toLowerCase()}, no pendiente de pago`,
                });
            }
        }
    }

    return { destinatarios, excluidos };
}

// Lo que el cliente tiene que transferir: el total del documento emitido y, si
// no está, el neto con IVA. `monto_facturado` es NETO; sumarlo para la «deuda
// cubierta» mostraba $30.000 donde la fila (y el correo) dicen $35.700.
export const brutoDe = (d) => Number(d.montoBruto) > 0
    ? Number(d.montoBruto)
    : Math.round((Number(d.monto) || 0) * 1.19);

// =====================================================================
// ✉️ CONTENIDO DEL CORREO RECORDATORIO
// =====================================================================
// `folio`, `monto` y `periodo` identifican QUÉ factura se está cobrando.
//
// Sin ellos el correo decía «la factura correspondiente al servicio» y el
// cliente no tenía cómo saber cuál era, de qué mes ni por cuánto. Con dueños
// que tienen dos empresas —SOCIEDAD DE INVERSIONES PONCE Y AÑAZCO y AÑAZCO Y
// PONCE llegan al mismo correo— era imposible saber cuál de las dos pagar.
//
// FORMATO APROBADO POR FELIPE EL 08-12-2026. Antes era texto plano con <br>:
// mezclaba «Estimados» con «le / ignore / realizó», pedía el comprobante dos
// veces, decía «Numero», «DEBITO», «CREDITO», los datos del banco iban sin
// etiqueta, el enlace de Flow salía como URL larga y firmaba solo «Simple Pyme».
// Ahora: «Detalle de facturación» y «Medios de pago» con viñetas, siempre en
// «ustedes», enlace «Realizar pago en línea» y firma «Equipo Simple Pyme ·
// Administración y Finanzas». Igual al modelo, sin agregados: la fecha que se
// muestra es el vencimiento real aunque ya haya pasado (decidido el 08-12-2026).

const MESES_MAYUS = MESES.map((m) => m[0].toUpperCase() + m.slice(1));
const escaparHtml = (t) => String(t ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// '2026-12-05' → «5 de diciembre de 2026». Siempre con año, como el modelo.
export const fechaCompleta = (dia) => {
    if (!ES_DIA.test(String(dia || ''))) return null;
    const [a, m, d] = dia.split('-').map(Number);
    return `${d} de ${MESES[m - 1]} de ${a}`;
};

// fechaLimiteDe omite el año cuando es el de hoy («13 de diciembre»); en el
// correo va completo. Un texto que no es «día de mes» (una fecha escrita a
// mano, por ejemplo) se deja tal cual.
const conAnio = (texto, anio) => (anio && /^\d{1,2} de [a-záéíóú]+$/i.test(String(texto || '').trim())
    ? `${String(texto).trim()} de ${anio}` : texto);

export const TEXTO_RECORDATORIO = {
    asunto: 'Recordatorio de pago',
    inicio: 'Junto con saludar, les escribimos para recordarles que se encuentra pendiente de pago la siguiente factura correspondiente a nuestros servicios contables:',
};

// AVISO DE SUSPENSIÓN · 09-12-2026. Mismo formato que el recordatorio aprobado
// el 08-12 (detalle, medios de pago, firma). Va SOLO a facturas ya vencidas.
// Primero se escribió como «el servicio HA SIDO suspendido»; Simple Pyme pidió
// algo más suave el mismo día: un AVISO PREVIO con plazo. Desde el 10-12-2026
// el plazo es SIEMPRE «último plazo hoy» (el día del envío), en el cuerpo y en
// el asunto. La fecha de corte es `fechaSuspension` (por omisión, hoy).
export const TEXTO_SUSPENSION = {
    asunto: 'Aviso de suspensión de servicio',
    inicio: 'Junto con saludar, les recordamos que a la fecha se encuentra vencida y pendiente de pago la siguiente factura correspondiente a nuestros servicios contables:',
    titulo: 'Aviso de suspensión del servicio',
    // PLAZO HOY · 10-12-2026: «me ayuda a que vence hoy». Si el corte es el
    // mismo día del envío, el correo lo dice así y no «a más tardar el…».
    aviso: (fecha, esHoy = false) => `${esHoy ? `Si el pago no se registra hoy, ${fecha}` : `Si el pago no se registra a más tardar el ${fecha}`}, conforme a nuestras condiciones de servicio, el servicio contable quedará suspendido temporalmente. Esto implica que no se declararán formularios, no se enviará documentación y no se realizarán reuniones (si su plan las incluye) hasta regularizar el pago.`,
    evitar: (esHoy = false) => (esHoy
        ? 'Para evitar la suspensión, les pedimos realizar el pago durante el día de hoy.'
        : 'Para evitar la suspensión, les pedimos realizar el pago dentro de ese plazo.'),
};

// La fecha de corte del aviso: SIEMPRE «último plazo hoy», el día del envío
// (Simple Pyme, 10-12-2026: «tiene que ser último plazo hoy»; el «mañana» del
// 09-12 quedó descartado). Se acepta otra fecha solo si quien llama la pasa
// explícita (hasta 30 días, nunca pasada); sin ella, hoy.
export const fechaSuspensionDe = (pedida, hoy) => (
    ES_DIA.test(String(pedida || '')) && pedida >= hoy && pedida <= sumarDias(hoy, 30) ? pedida : hoy);

export const TIPOS_AVISO = ['recordatorio', 'suspension'];

// Datos fijos de la cuenta: un solo lugar para el texto y el HTML.
const CUENTA = [
    ['Razón social', 'VOLLAIRE & OLIVOS SIMPLE PYME LTDA.'],
    ['Banco', 'BCI'],
    ['Tipo de cuenta', 'Cuenta corriente'],
    ['RUT', '78.306.207-0'],
    ['N° de cuenta', '70809538'],
    ['Correo', 'MATIAS.OLIVOS@VSVCONSULTORES.COM'],
];

export function construirCorreoRecordatorio(razonSocial, {
    fechaLimite = fechaLimitePorDefecto(), folio = null, monto = null, periodo = null,
    enlacePago = null,
    // Cuándo venció, si ya venció: solo se usa si no llega `vence`.
    vencidaEl = null,
    // El vencimiento real, 'AAAA-MM-DD' (08-12-2026): sale con el año completo.
    vence = null,
    // Año para completar las fechas que vienen sin año («5 de diciembre»).
    anio = String(new Date().getFullYear()),
    // 'recordatorio' (por omisión) o 'suspension' (09-12-2026).
    tipo = 'recordatorio',
    // Solo para 'suspension': el día de corte, 'AAAA-MM-DD'. Sin él, hoy.
    fechaSuspension = null,
    // Lo de la tarjeta inscrita (tarjetaParaCorreo, 23-12-2026). null = el correo de siempre.
    tarjeta = null,
} = {}) {
    // SIEMPRE EL MISMO CORREO (08-12-2026): el 1.º, 2.º y 3.º aviso de una
    // factura salen idénticos. Antes subía el tono con cada aviso.
    const suspension = tipo === 'suspension';
    const tono = suspension ? TEXTO_SUSPENSION : TEXTO_RECORDATORIO;
    const nombre = razonSocial || 'cliente';
    const fmt = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
    const enlace = enlacePago || ENLACE_FLOW_GENERICO;
    // La tarjeta guardada se AGREGA bajo el botón de pago de siempre: registrarla no
    // paga esta factura (23-12-2026). `lineaTarjeta` y un enlace con su nombre.
    const ofrecer = Boolean(tarjeta && !tarjeta.inscrita && tarjeta.enlace);
    const lineaTarjeta = ofrecer ? TEXTO_AUTORIZACION
        : tarjeta?.inscrita && tarjeta.dia ? textoCargoProgramado(tarjeta) : null;
    const enlaceTarjeta = ofrecer ? { texto: 'Registrar una tarjeta para sus próximos pagos', url: tarjeta.enlace }
        : tarjeta?.inscrita && tarjeta.miTarjeta ? { texto: 'Ver, cambiar o dar de baja la tarjeta', url: tarjeta.miTarjeta } : null;

    // "2026-11" → «noviembre de 2026» (asunto) y «Noviembre 2026» (detalle).
    let mesTexto = '';
    let mesServicio = '';
    if (periodo && /^\d{4}-\d{2}/.test(periodo)) {
        const [a, m] = periodo.split('-');
        mesTexto = `${MESES[Number(m) - 1]} de ${a}`;
        mesServicio = `${MESES_MAYUS[Number(m) - 1]} ${a}`;
    }

    // El asunto lleva el folio: en la bandeja del cliente se distingue de los
    // otros recordatorios sin tener que abrirlo.
    // El aviso de suspensión lleva su último plazo en el asunto (10-12-2026):
    // con el mismo asunto que otro correo, Gmail los junta en una conversación
    // y esconde lo repetido tras «Mostrar texto citado». Así cada aviso tiene
    // título propio y el cliente ve el plazo sin abrirlo.
    const hoyAsunto = hoyChile();
    const corteAsunto = suspension ? fechaSuspensionDe(fechaSuspension, hoyAsunto) : null;
    const plazoAsunto = corteAsunto
        ? ` · último plazo ${corteAsunto === hoyAsunto ? 'hoy, ' : ''}${Number(corteAsunto.slice(8, 10))} de ${MESES[Number(corteAsunto.slice(5, 7)) - 1]}`
        : '';
    const asunto = folio
        ? (suspension
            ? `${tono.asunto} – Factura N° ${folio}${plazoAsunto}`
            : `${tono.asunto} – Factura N° ${folio}${mesTexto ? ` (${mesTexto})` : ''}`)
        : `${tono.asunto} – Factura servicio contable${plazoAsunto}`;

    // Fecha de vencimiento: SIEMPRE la real de la factura, aunque ya haya
    // pasado. Sin plazo extra ni «venció el…» (Felipe, 08-12-2026: «no, malo»).
    // Solo si no hay vencimiento se usa la fecha que diga quien llama.
    const venceTexto = fechaCompleta(vence) || conAnio(vencidaEl || fechaLimite, anio);

    // Cada viñeta aparece solo si hay dato: «Factura: N° null» es peor que nada.
    const detalle = [
        folio       ? ['Factura', `N° ${folio}`] : null,
        mesServicio ? ['Servicio', `Contabilidad – ${mesServicio}`] : null,
        monto       ? ['Monto pendiente', `${fmt(monto)} (IVA incluido)`] : null,
        venceTexto  ? ['Fecha de vencimiento', venceTexto] : null,
    ].filter(Boolean);

    // El cierre es el mismo en los tres avisos: solo cambian asunto y entrada.
    // El aviso de suspensión con su fecha de corte, escrita completa.
    const hoyAviso = hoyChile();
    const corteAviso = suspension ? fechaSuspensionDe(fechaSuspension, hoyAviso) : null;
    const corteEsHoy = corteAviso === hoyAviso;
    const avisoSuspension = suspension ? tono.aviso(fechaCompleta(corteAviso), corteEsHoy) : null;
    const evitarSuspension = suspension ? tono.evitar(corteEsHoy) : null;

    const cierre = [
        'Una vez realizado el pago, agradecemos enviar el comprobante por este mismo medio para actualizar nuestros registros.',
        'Si el pago ya fue efectuado, pueden hacer caso omiso de este aviso y agradecemos compartirnos el comprobante.',
        'Quedamos atentos ante cualquier consulta.',
    ];

    // Versión de texto (clientes de correo sin HTML). El enlace va en su propia
    // línea: es lo único que cambia entre el correo con Flow y sin él.
    const texto = [
        `Estimados, ${nombre}:`,
        '',
        tono.inicio,
        '',
        ...(detalle.length ? ['Detalle de facturación', '', ...detalle.map(([k, v]) => `- ${k}: ${v}`), ''] : []),
        ...(suspension ? [tono.titulo, '', avisoSuspension, '', evitarSuspension, ''] : []),
        'Medios de pago',
        '',
        '1. Transferencia bancaria',
        '',
        ...CUENTA.map(([k, v]) => `- ${k}: ${v}`),
        '',
        '2. Pago con débito o crédito',
        '',
        'Realizar pago en línea:',
        enlace,
        ...(enlaceTarjeta ? ['', `${enlaceTarjeta.texto}:`, enlaceTarjeta.url] : []),
        ...(lineaTarjeta ? [lineaTarjeta] : []),
        '',
        ...cierre.flatMap((p) => [p, '']),
        'Saludos cordiales,',
        '',
        'Equipo Simple Pyme',
        'Administración y Finanzas',
    ].join('\n');

    // DISEÑO (08-12-2026): mismo texto aprobado, mejor presentado. Tablas y
    // estilos en línea porque Gmail y Outlook ignoran CSS externo y flexbox.
    //   · El detalle va en un recuadro con borde verde: es lo que el cliente
    //     busca primero (qué factura, cuánto, hasta cuándo). El monto, más grande.
    //   · Los datos del banco en tabla de dos columnas: se copian sin errores.
    //   · El pago con tarjeta es un botón verde, no un enlace perdido en el texto.
    const e = escaparHtml;
    const VERDE = '#199b4d';
    const P = 'margin:0 0 14px';
    const SECCION = `margin:22px 0 10px;font-size:15px;font-weight:bold;color:#2f3a40`;
    const SUB = 'margin:0 0 8px;font-weight:bold;color:#2f3a40';
    const filaDetalle = ([k, v]) => {
        const esMonto = k === 'Monto pendiente';
        return `<tr><td style="padding:5px 12px 5px 0;color:#5f6b72;white-space:nowrap;vertical-align:top"><strong>${e(k)}:</strong></td>`
            + `<td style="padding:5px 0;color:#2f3a40;${esMonto ? 'font-size:16px;font-weight:bold' : ''}">${e(v)}</td></tr>`;
    };
    const filaCuenta = ([k, v]) => `<tr><td style="padding:3px 12px 3px 0;color:#5f6b72;white-space:nowrap">${e(k)}:</td>`
        + `<td style="padding:3px 0;color:#2f3a40">${e(v)}</td></tr>`;

    const html = `<div style="font-family: Arial, Helvetica, sans-serif; color: #333; line-height: 1.55; font-size: 14px; max-width: 600px;">
<p style="${P}">Estimados, ${e(nombre)}:</p>
<p style="${P}">${e(tono.inicio)}</p>
${detalle.length ? `<p style="${SECCION}"><strong>Detalle de facturación</strong></p>
<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;background:#f4f8f5;border-left:4px solid ${VERDE};border-radius:4px"><tr><td style="padding:12px 16px">
<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px">${detalle.map(filaDetalle).join('')}</table>
</td></tr></table>` : ''}
${suspension ? `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;background:#fff8e6;border-left:4px solid #d4a017;border-radius:4px;margin:16px 0 0"><tr><td style="padding:12px 16px">
<p style="margin:0 0 8px;font-weight:bold;color:#8a6200">${e(tono.titulo)}</p>
<p style="margin:0 0 8px;color:#2f3a40">${e(avisoSuspension)}</p>
<p style="margin:0;color:#2f3a40">${e(evitarSuspension)}</p>
</td></tr></table>` : ''}
<p style="${SECCION}"><strong>Medios de pago</strong></p>
<p style="${SUB}">1. Transferencia bancaria</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px;margin:0 0 18px">${CUENTA.map(filaCuenta).join('')}</table>
<p style="${SUB}">2. Pago con débito o crédito</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 22px"><tr><td style="background:${VERDE};border-radius:6px">
<a href="${e(enlace)}" target="_blank" style="display:inline-block;padding:11px 22px;color:#ffffff;font-weight:bold;text-decoration:none;font-size:14px">Realizar pago en línea</a>
</td></tr></table>
${enlaceTarjeta || lineaTarjeta ? `<p style="margin:-8px 0 22px;color:#5f6b72;font-size:12px">${enlaceTarjeta ? `<a href="${e(enlaceTarjeta.url)}" target="_blank" style="color:${VERDE};font-size:14px;font-weight:bold">${e(enlaceTarjeta.texto)}</a>` : ''}${enlaceTarjeta && lineaTarjeta ? '<br>' : ''}${lineaTarjeta ? e(lineaTarjeta) : ''}</p>\n` : ''}${cierre.map((t) => `<p style="${P}">${e(t)}</p>`).join('\n')}
<p style="${P}">Saludos cordiales,</p>
<p style="margin:0 0 12px"><strong>Equipo Simple Pyme</strong><br><span style="color:#5f6b72">Administración y Finanzas</span></p>
<img src="cid:firma_mati" style="width: 200px; height: auto;">
</div>`;

    return { asunto, texto, html };
}

// La línea del seguimiento de cobranza (cobro_gestion) por cada correo que de
// verdad salió. Nunca corta el envío: si falla, el correo ya se mandó.
// El aviso de suspensión queda como tipo 'suspension' (sale con su ícono en la
// ficha de cobranza) y NO suma a «avisosPrevios», que cuenta solo recordatorios.
async function anotarGestionEnviada(dest, usuario, tipo = 'recordatorio', corte = null) {
    if (!dest?.empresaId) return;
    const suspension = tipo === 'suspension';
    try {
        await pool.query(
            `INSERT INTO cobro_gestion (organizacion_id, empresa_id, cobro_id, tipo, texto, usuario_id, usuario_nombre)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [usuario?.organizacionId || null, dest.empresaId, dest.cobroId || null,
             suspension ? 'suspension' : 'correo',
             suspension ? `Aviso de suspensión por correo (se suspende si no paga el ${fechaCompleta(corte) || 'plazo indicado'}) · factura ${dest.folio}`
                        : `Recordatorio de pago por correo · factura ${dest.folio}`,
             usuario?.usuarioId || null, usuario?.nombre || null]);
    } catch (e) {
        console.log(`   ⚠️ No se anotó el seguimiento de ${dest.razonSocial}: ${e.message}`);
    }
}

// =====================================================================
// 🚀 ENVÍO MASIVO DE RECORDATORIOS
// Corre en segundo plano. Actualiza estadoRecordatorio en cada paso.
// =====================================================================
export async function enviarRecordatoriosPago({ periodo = null, fechaLimite = null, soloActivos = true, folios = null, usuario = null, tipo = 'recordatorio', fechaSuspension = null, forzar = false } = {}) {
    if (!TIPOS_AVISO.includes(tipo)) tipo = 'recordatorio';
    const suspension = tipo === 'suspension';
    const nombreAviso = suspension ? 'Aviso de suspensión de servicio' : 'Recordatorio de pago';
    // Una sola fecha de corte para toda la tanda (por omisión, hoy).
    const corte = suspension ? fechaSuspensionDe(fechaSuspension, hoyChile()) : null;
    const { destinatarios, excluidos } = await obtenerDestinatariosRecordatorio({
        periodo, soloActivos, folios, tipo, forzar,
        organizacionId: usuario?.organizacionId || null,
    });
    resetEstado(destinatarios.length);

    // La fecha límite va POR FACTURA (fechaLimiteDe, 23-11-2026). Antes era una
    // sola para toda la tanda, sacada del primer destinatario, y con vencidas
    // salía una fecha ya pasada. Esto queda solo para el registro de la tanda.
    const hoy = hoyChile();
    const tope = fechaLimite || 'según cada factura';

    const deuda = destinatarios.reduce((a, d) => a + d.montoBruto, 0);

    // Espejo en la base: si el servidor se reinicia a media corrida, la pantalla
    // puede seguir mostrando dónde quedó en vez de verse quieta.
    // La tanda, para que quede en Enviados junto al resto de lo que se manda.
    const tandaId = await abrirRegistroTanda({
        organizacionId: usuario?.organizacionId || null,
        usuarioId: usuario?.usuarioId || null,
        asunto: `${nombreAviso}${periodo ? ` · ${periodo}` : ''}`,
        remitente: process.env.RESEND_FROM || 'Simple Pyme',
        total: destinatarios.length,
    });

    const procesoId = await abrirProceso({
        tipo: 'recordatorio_pago', usuario, total: destinatarios.length,
        detalle: { periodo: destinatarios[0]?.periodo || periodo, deuda, fechaLimite: tope, tipo, fechaSuspension: corte },
    });

    console.log('==================================================');
    console.log(`📢 ${nombreAviso.toUpperCase()}: ${destinatarios.length} cobro(s) PENDIENTE_PAGO`);
    console.log(`   Periodo: ${destinatarios[0]?.periodo || periodo || 'mes en curso'} | Límite de pago: ${tope}`);
    console.log(`   Deuda cubierta: $${deuda.toLocaleString('es-CL')}`);
    if (excluidos.length) {
        console.log(`   Sin correo, no se les puede avisar (${excluidos.length}):`);
        for (const e of excluidos) console.log(`     · ${e.razonSocial} (folio ${e.folio}) — ${e.motivo}`);
    }
    console.log('==================================================');

    for (let i = 0; i < destinatarios.length; i++) {
        const dest = destinatarios[i];
        estadoRecordatorio.actual = i + 1;
        estadoRecordatorio.ultimoCorreo = dest.correo;

        // El cliente paga el BRUTO. `monto_facturado` guarda el neto, así que
        // el correo diría $60.500 donde la factura dice $71.995 y el cliente
        // transferiría de menos. Se usa el total del documento emitido y, si no
        // está, se calcula el IVA.
        const brutoAvisar = dest.montoBruto;
        const limite = fechaLimiteDe(dest, hoy, { forzada: fechaLimite });

        // El cobro de Flow de ESTA factura por su saldo (31-10-2026). Si hay uno
        // abierto y Flow confirma que sigue cobrable, es el mismo enlace; si
        // murió, se crea otro (23-11-2026). Sin Flow, el botón genérico.
        const flowDeEsta = await enlaceParaCorreo({ cobroId: dest.cobroId, correos: dest.correo });

        // Flow acaba de decir que ESTA factura ya se pagó con su enlace: no se
        // le recuerda una deuda que ya saldó (falta solo el visto bueno).
        if (flowDeEsta?.yaPagado) {
            estadoRecordatorio.fallidos++;
            console.log(`   ⏭️  ${dest.razonSocial} (folio ${dest.folio}) ya pagó por Flow: no se le envía.`);
            latir(procesoId, { actual: i + 1, exitos: estadoRecordatorio.enviados, fallidos: estadoRecordatorio.fallidos, ultimo: dest.correo });
            await anotarEnvio(tandaId, {
                organizacionId: usuario?.organizacionId || null, empresaId: dest.empresaId || null,
                razonSocial: dest.razonSocial, destinatario: dest.correo,
                asunto: `${nombreAviso} – Factura N° ${dest.folio}`,
                estado: 'fallido', motivo: 'ya pagó por Flow; falta aprobarlo en «Pagos por aprobar»',
            });
            continue;
        }

        const { asunto, html } = construirCorreoRecordatorio(dest.razonSocial, {
            fechaLimite: limite.texto, vencidaEl: limite.vencidaEl,
            vence: venceDe(dest), anio: hoy.slice(0, 4),
            folio: dest.folio, monto: brutoAvisar, periodo: dest.periodo,
            enlacePago: flowDeEsta?.enlace || null,
            tipo, fechaSuspension: corte,
            tarjeta: await tarjetaParaCorreo({ cobroId: dest.cobroId }),
        });
        const seguimientoId = crypto.randomUUID();
        const mailOptions = {
            registro: false, seguimientoId, tipo: suspension ? 'suspension' : 'recordatorio', etiquetas: { folio: dest.folio },
            from: `"Matías Olivos" <matias.olivos@vsvconsultores.com>`,
            to: dest.correo,
            subject: asunto,
            html,
            attachments: [
                { filename: 'firma mati.jpeg', path: RUTA_FIRMA, cid: 'firma_mati' }
            ]
        };

        try {
            console.log(`📧 [${i + 1}/${destinatarios.length}] ${nombreAviso} → ${dest.razonSocial} (${dest.correo})`);
            // `false` = no había dirección válida y NO salió nada. Antes se
            // contaba igual como enviado.
            if (await enviarConReintentos(mailOptions) === false) throw new Error('sin dirección de correo válida');
            estadoRecordatorio.enviados++;
            // Se confirma explícitamente cada envío: `enviarConReintentos` NO
            // imprime nada cuando sale por SMTP 587 a la primera (el caso
            // normal), así que en pantalla solo se veía el aviso de que Resend
            // había fallado y parecía que no se había mandado nada.
            console.log(`   ✅ [${estadoRecordatorio.enviados}/${destinatarios.length}] Entregado a ${dest.correo}`);
            // Sin await: el latido no debe frenar el envío.
            latir(procesoId, { actual: i + 1, exitos: estadoRecordatorio.enviados, fallidos: estadoRecordatorio.fallidos, ultimo: dest.correo });
            // Uno por uno, no solo el total: esto es lo que permite responder
            // después "¿a quién se le mandó?" sin depender de una terminal.
            await registrar({ user: usuario }, {
                modulo: 'correos', accion: suspension ? 'servicio_suspendido' : 'recordatorio_pago',
                entidad: 'cobro', entidadId: dest.folio,
                descripcion: `${nombreAviso} a ${dest.razonSocial} (${dest.correo})`,
                detalle: { folio: dest.folio, correo: dest.correo, monto: dest.monto, periodo: dest.periodo,
                           fechaLimite: limite.texto, vencidaEl: limite.vencidaEl },
            });
            // EL SEGUIMIENTO SE ANOTA AQUÍ, CUANDO SALIÓ (23-11-2026). Antes lo
            // anotaba la pantalla apenas el servidor respondía «iniciado», antes
            // de enviar nada: un correo que fallaba quedaba como «contactado».
            await anotarGestionEnviada(dest, usuario, tipo, corte);
            await anotarEnvio(tandaId, {
                organizacionId: usuario?.organizacionId || null,
                empresaId: dest.empresaId || null,
                razonSocial: dest.razonSocial,
                destinatario: dest.correo,
                asunto: mailOptions.subject,
                cuerpo: mailOptions.html,
                estado: 'enviado',
                id: seguimientoId, proveedorId: mailOptions.proveedorId,
                tipo: mailOptions.tipo, cobroId: dest.cobroId || null, folio: dest.folio,
            });
        } catch (e) {
            estadoRecordatorio.fallidos++;
            console.log(`   ❌ Falló ${dest.correo}: ${e.message}`);
            latir(procesoId, { actual: i + 1, exitos: estadoRecordatorio.enviados, fallidos: estadoRecordatorio.fallidos, ultimo: dest.correo });
            await registrar({ user: usuario }, {
                modulo: 'correos', accion: suspension ? 'servicio_suspendido' : 'recordatorio_pago',
                entidad: 'cobro', entidadId: dest.folio,
                descripcion: `Falló «${nombreAviso}» a ${dest.razonSocial} (${dest.correo})`,
                resultado: 'error', detalle: { folio: dest.folio, correo: dest.correo, error: e.message },
            });
            // Los que fallan también se anotan: en Enviados se ven en rojo con
            // el motivo, que es lo que permite reintentar solo esos.
            await anotarEnvio(tandaId, {
                organizacionId: usuario?.organizacionId || null,
                empresaId: dest.empresaId || null,
                razonSocial: dest.razonSocial,
                destinatario: dest.correo,
                asunto: mailOptions.subject,
                estado: 'fallido', motivo: e.message,
            });
        }

        // Pausa corta para no saturar el envío (mismo criterio que el facturador).
        if (i < destinatarios.length - 1) await delay(1500);
    }

    estadoRecordatorio.activo = false;
    estadoRecordatorio.finalizado = true;

    await cerrarRegistroTanda(tandaId, {
        enviados: estadoRecordatorio.enviados, fallidos: estadoRecordatorio.fallidos,
    });

    await cerrarProceso(procesoId, {
        estado: estadoRecordatorio.fallidos ? 'finalizado' : 'finalizado',
        exitos: estadoRecordatorio.enviados,
        fallidos: estadoRecordatorio.fallidos,
    });

    await registrar({ user: usuario }, {
        modulo: 'correos', accion: suspension ? 'servicio_suspendido_lote' : 'recordatorio_pago_lote',
        descripcion: `${nombreAviso}: ${estadoRecordatorio.enviados} enviados, ${estadoRecordatorio.fallidos} fallidos`,
        resultado: estadoRecordatorio.fallidos ? 'parcial' : 'ok',
        detalle: {
            total: destinatarios.length,
            enviados: estadoRecordatorio.enviados,
            fallidos: estadoRecordatorio.fallidos,
            periodo: destinatarios[0]?.periodo || periodo,
            fechaLimite: tope,
            deuda,
            sinCorreo: excluidos.map(e => ({ folio: e.folio, razonSocial: e.razonSocial, motivo: e.motivo })),
        },
    });
    console.log(`✅ RECORDATORIOS TERMINADOS. Enviados: ${estadoRecordatorio.enviados} | Fallidos: ${estadoRecordatorio.fallidos}`);
    return { ok: true, enviados: estadoRecordatorio.enviados, fallidos: estadoRecordatorio.fallidos, total: destinatarios.length };
}
