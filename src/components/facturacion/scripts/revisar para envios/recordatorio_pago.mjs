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
import { etapaRecordatorio, TEXTO_ETAPA } from '../../../../lib/correoReglas.js';
import 'dotenv/config';
import { pool } from '../../../../database/db.js';
import { enviarConReintentos, ENLACE_FLOW_GENERICO } from './mensajes_facturador_masivo.mjs';
import { enlaceParaCorreo } from '../../../../services/flow/pagosFlow.js';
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
    let vence = ES_DIA.test(String(dest?.vence || '')) ? dest.vence : null;
    if (!vence && /^\d{4}-\d{2}/.test(String(dest?.periodo || ''))) {
        // Sin vencimiento registrado: el 5 del mes siguiente al periodo.
        const [a, m] = dest.periodo.split('-').map(Number);
        vence = new Date(Date.UTC(a, m, 5)).toISOString().slice(0, 10);
    }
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
export async function obtenerDestinatariosRecordatorio({ periodo = null, soloActivos = true, folios = null, organizacionId = null } = {}) {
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

    for (const fila of rows) {
        const d = { ...fila, montoBruto: brutoDe(fila) };
        const correo = normalizarCorreos(d.correo);
        if (d.pagadoPorFlow) {
            excluidos.push({ ...d, motivo: 'ya pagó por Flow; falta aprobarlo en «Pagos por aprobar»' });
        } else if (transferidos.has(d.cobroId)) {
            excluidos.push({ ...d, motivo: 'ya transfirió; falta aprobarlo en «Pagos por aprobar»' });
        } else if (!correo) {
            excluidos.push({ ...d, motivo: 'no tiene correo válido registrado' });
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
export function construirCorreoRecordatorio(razonSocial, {
    fechaLimite = fechaLimitePorDefecto(), folio = null, monto = null, periodo = null,
    enlacePago = null,
    // Cuándo venció, si ya venció (23-11-2026): el correo lo dice en vez de
    // pedir pagar «a más tardar» en una fecha que ya pasó.
    vencidaEl = null,
    // 1, 2 o 3: el tono sube con cada aviso de la MISMA factura (05-12-2026).
    etapa = 1,
} = {}) {
    const tono = TEXTO_ETAPA[etapa] || TEXTO_ETAPA[1];
    const nombre = razonSocial || 'Estimado cliente';
    const fmt = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;

    // El mes en palabras: "2026-07" → "julio de 2026".
    const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
                   'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    let mesTexto = '';
    if (periodo && /^\d{4}-\d{2}/.test(periodo)) {
        const [a, m] = periodo.split('-');
        mesTexto = `${MESES[Number(m) - 1]} de ${a}`;
    }

    // El asunto lleva el folio: en la bandeja del cliente se distingue de los
    // otros recordatorios sin tener que abrirlo.
    const asunto = folio
        ? `${tono.asunto} – Factura N°${folio}${mesTexto ? ` (${mesTexto})` : ''}`
        : 'Recordatorio de pago – Factura servicio contable';

    // El detalle solo aparece si hay datos: un correo con "factura N°null" es
    // peor que uno genérico.
    const detalle = [
        folio    ? `Factura N°: ${folio}` : null,
        mesTexto ? `Periodo: servicio de contabilidad de ${mesTexto}` : null,
        monto    ? `Monto pendiente: ${fmt(monto)} (IVA incluido)` : null,
    ].filter(Boolean).join('\n');

    const texto = `Estimados ${nombre}:

${tono.inicio}
${detalle ? `\n${detalle}\n` : ''}
${vencidaEl ? `Esta factura venció el ${vencidaEl}. ` : ''}Le solicitamos regularizar el pago a más tardar el ${fechaLimite}. Si ya realizó el pago, por favor ignore este mensaje y le agradecemos enviarnos el comprobante por este medio.

Medios de pago:

TRANSFERENCIA BANCARIA
VOLLAIRE & OLIVOS SIMPLE PYME LTDA
Banco BCI
Cuenta corriente
Rut 78.306.207-0
Numero de cuenta: 70809538
MATIAS.OLIVOS@VSVCONSULTORES.COM

LINK DE PAGO DEBITO O CREDITO

${enlacePago || ENLACE_FLOW_GENERICO}

Una vez realizado el pago, agradecemos enviar el comprobante por este medio.

Ante cualquier duda sobre este cobro, responda este correo y lo revisamos.

Saludos cordiales,
Simple Pyme`;

    const html = `<div style="font-family: Arial, sans-serif; color: #333; line-height: 1.5;">
                    ${texto.replace(/\n/g, '<br>')}
                    <br><br>
                    <img src="cid:firma_mati" style="width: 200px; height: auto;">
                   </div>`;

    return { asunto, texto, html };
}

// La línea del seguimiento de cobranza (cobro_gestion) por cada correo que de
// verdad salió. Nunca corta el envío: si falla, el correo ya se mandó.
async function anotarGestionEnviada(dest, usuario) {
    if (!dest?.empresaId) return;
    try {
        await pool.query(
            `INSERT INTO cobro_gestion (organizacion_id, empresa_id, cobro_id, tipo, texto, usuario_id, usuario_nombre)
             VALUES ($1, $2, $3, 'correo', $4, $5, $6)`,
            [usuario?.organizacionId || null, dest.empresaId, dest.cobroId || null,
             `Recordatorio de pago por correo · factura ${dest.folio}`,
             usuario?.usuarioId || null, usuario?.nombre || null]);
    } catch (e) {
        console.log(`   ⚠️ No se anotó el seguimiento de ${dest.razonSocial}: ${e.message}`);
    }
}

// =====================================================================
// 🚀 ENVÍO MASIVO DE RECORDATORIOS
// Corre en segundo plano. Actualiza estadoRecordatorio en cada paso.
// =====================================================================
export async function enviarRecordatoriosPago({ periodo = null, fechaLimite = null, soloActivos = true, folios = null, usuario = null } = {}) {
    const { destinatarios, excluidos } = await obtenerDestinatariosRecordatorio({
        periodo, soloActivos, folios,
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
        asunto: `Recordatorio de pago${periodo ? ` · ${periodo}` : ''}`,
        remitente: process.env.RESEND_FROM || 'Simple Pyme',
        total: destinatarios.length,
    });

    const procesoId = await abrirProceso({
        tipo: 'recordatorio_pago', usuario, total: destinatarios.length,
        detalle: { periodo: destinatarios[0]?.periodo || periodo, deuda, fechaLimite: tope },
    });

    console.log('==================================================');
    console.log(`📢 RECORDATORIO DE PAGO: ${destinatarios.length} cobro(s) PENDIENTE_PAGO`);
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
                asunto: `Recordatorio de pago – Factura N°${dest.folio}`,
                estado: 'fallido', motivo: 'ya pagó por Flow; falta aprobarlo en «Pagos por aprobar»',
            });
            continue;
        }

        const { asunto, html } = construirCorreoRecordatorio(dest.razonSocial, {
            fechaLimite: limite.texto, vencidaEl: limite.vencidaEl,
            folio: dest.folio, monto: brutoAvisar, periodo: dest.periodo,
            enlacePago: flowDeEsta?.enlace || null,
            etapa: etapaRecordatorio(dest.avisosPrevios, Boolean(limite.vencidaEl)),
        });
        const seguimientoId = crypto.randomUUID();
        const mailOptions = {
            registro: false, seguimientoId, tipo: 'recordatorio', etiquetas: { folio: dest.folio },
            from: `"Matias Olivos" <matias.olivos@vsvconsultores.com>`,
            to: dest.correo,
            subject: asunto,
            html,
            attachments: [
                { filename: 'firma mati.jpeg', path: RUTA_FIRMA, cid: 'firma_mati' }
            ]
        };

        try {
            console.log(`📧 [${i + 1}/${destinatarios.length}] Recordatorio → ${dest.razonSocial} (${dest.correo})`);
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
                modulo: 'correos', accion: 'recordatorio_pago',
                entidad: 'cobro', entidadId: dest.folio,
                descripcion: `Recordatorio de pago a ${dest.razonSocial} (${dest.correo})`,
                detalle: { folio: dest.folio, correo: dest.correo, monto: dest.monto, periodo: dest.periodo,
                           fechaLimite: limite.texto, vencidaEl: limite.vencidaEl },
            });
            // EL SEGUIMIENTO SE ANOTA AQUÍ, CUANDO SALIÓ (23-11-2026). Antes lo
            // anotaba la pantalla apenas el servidor respondía «iniciado», antes
            // de enviar nada: un correo que fallaba quedaba como «contactado».
            await anotarGestionEnviada(dest, usuario);
            await anotarEnvio(tandaId, {
                organizacionId: usuario?.organizacionId || null,
                empresaId: dest.empresaId || null,
                razonSocial: dest.razonSocial,
                destinatario: dest.correo,
                asunto: mailOptions.subject,
                cuerpo: mailOptions.html,
                estado: 'enviado',
                id: seguimientoId, proveedorId: mailOptions.proveedorId,
                tipo: 'recordatorio', cobroId: dest.cobroId || null, folio: dest.folio,
            });
        } catch (e) {
            estadoRecordatorio.fallidos++;
            console.log(`   ❌ Falló ${dest.correo}: ${e.message}`);
            latir(procesoId, { actual: i + 1, exitos: estadoRecordatorio.enviados, fallidos: estadoRecordatorio.fallidos, ultimo: dest.correo });
            await registrar({ user: usuario }, {
                modulo: 'correos', accion: 'recordatorio_pago',
                entidad: 'cobro', entidadId: dest.folio,
                descripcion: `Falló el recordatorio a ${dest.razonSocial} (${dest.correo})`,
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
        modulo: 'correos', accion: 'recordatorio_pago_lote',
        descripcion: `Recordatorio de pago: ${estadoRecordatorio.enviados} enviados, ${estadoRecordatorio.fallidos} fallidos`,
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
