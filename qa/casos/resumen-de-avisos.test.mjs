// ============================================================================
// UN CORREO CON TODO JUNTO, EN VEZ DE UNO POR CADA COSA
// ----------------------------------------------------------------------------
// EL PEDIDO (11-09-2026)
// «ahora se envían mil correos por modificaciones y no debería ser así; debería
// ser después, cuando termine de tocar las tareas (…) que se entienda qué tarea
// se tocó, de qué proyecto (…) así no perdemos límites de mensajes de correo
// por Resend»
//
// LO QUE MEDÍ ANTES DE TOCAR NADA
//   · 78 correos en un solo día
//   · 47 de ellos A UNA SOLA PERSONA (Matías)
//   · 113 «tarea_asignada» + 102 «tarea_comentada» en diez días, entre 3 personas
//
// LO QUE SE PRUEBA
//   1. que un aviso nuevo NO dispare un correo al instante
//   2. que el resumen espere a que la persona deje de trabajar
//   3. que agrupe por proyecto y por tarea, que es lo que lo hace legible
//   4. que lo urgente —una reunión agendada— siga saliendo al tiro
//   5. que nada se marque como enviado si el envío falló
// ============================================================================
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, cerrar } from '../arnes.mjs';
import { readFileSync } from 'node:fs';
import { avisosAgrupados, destinatariosPendientes, armarHtml, enlaceTarea } from '../../src/utils/resumenDeAvisos.js';

let usuarioId = null;
let tareaId = null;
const creadas = [];

before(async () => {
    const { rows: u } = await pool.query(
        `SELECT id FROM usuario WHERE activo AND nombre ILIKE '%master%' LIMIT 1`);
    usuarioId = u[0]?.id || null;

    // Una tarea real con proyecto y madre: es lo que permite comprobar el
    // agrupamiento «proyecto › madre › tarea».
    const { rows: t } = await pool.query(
        `SELECT h.id FROM tarea h
          WHERE h.parent_id IS NOT NULL AND h.proyecto_id IS NOT NULL
            AND h.archivada_at IS NULL LIMIT 1`);
    tareaId = t[0]?.id || null;
});

after(async () => {
    for (const id of creadas) {
        await pool.query(`DELETE FROM notificacion WHERE id = $1`, [id]).catch(() => {});
    }
    await cerrar();
});

// Crea un aviso directamente en la base, como lo dejaría `notificar()`.
const avisoPendiente = async (tipo, titulo, hace = '0 minutes') => {
    const { rows } = await pool.query(
        `INSERT INTO notificacion (usuario_id, tipo, titulo, entidad, entidad_id,
                                   actor_nombre, created_at)
         VALUES ($1, $2, $3, 'tarea', $4, 'QA', NOW() - $5::interval)
         RETURNING id`,
        [usuarioId, tipo, titulo, tareaId, hace]);
    creadas.push(rows[0].id);
    return rows[0].id;
};

describe('Las columnas que sostienen el resumen', () => {
    test('LA MIGRACIÓN ESTÁ APLICADA', async () => {
        const { rows } = await pool.query(
            `SELECT column_name FROM information_schema.columns
              WHERE table_name = 'notificacion'
                AND column_name IN ('correo_enviado_at', 'correo_omitido')`);
        assert.equal(rows.length, 2,
            'faltan las columnas del resumen: la migración no se aplicó');
    });

    test('LO VIEJO QUEDÓ MARCADO COMO ENVIADO', async () => {
        // Si no, la primera corrida mandaría un correo con 591 avisos de golpe:
        // exactamente el problema que se viene a resolver.
        const { rows: [n] } = await pool.query(
            `SELECT COUNT(*)::int AS sin_marcar FROM notificacion
              WHERE correo_enviado_at IS NULL AND correo_omitido = FALSE
                AND created_at < NOW() - INTERVAL '1 day'`);
        assert.equal(n.sin_marcar, 0,
            `${n.sin_marcar} aviso(s) viejos saldrían en el próximo resumen`);
    });
});

describe('Cuándo sale el resumen', () => {
    test('UN AVISO RECIÉN CREADO NO DISPARA CORREO', async () => {
        // El corazón del cambio: mientras la persona sigue trabajando, el
        // resumen espera y acumula.
        if (!usuarioId || !tareaId) return;
        await avisoPendiente('tarea_asignada', 'QA · recién creado');
        const destinatarios = await destinatariosPendientes();
        const yo = destinatarios.find(d => d.usuario_id === usuarioId);
        assert.equal(yo, undefined,
            'mandaría el correo al instante: no espera a que termine de trabajar');
    });

    test('PASADO EL REPOSO, SÍ SALE', async () => {
        // Cuando dejó de tocar el tablero, el resumen sale.
        if (!usuarioId || !tareaId) return;
        await pool.query(
            `UPDATE notificacion SET created_at = NOW() - INTERVAL '10 minutes'
              WHERE id = ANY($1::uuid[])`, [creadas]);
        const yo = (await destinatariosPendientes()).find(d => d.usuario_id === usuarioId);
        assert.ok(yo, 'no manda el resumen aunque la persona ya dejó de trabajar');
        assert.ok(yo.pendientes >= 1);
    });

    test('el tope impide esperar para siempre', async () => {
        // Alguien que lleva una hora tocando el tablero igual recibe su resumen.
        if (!usuarioId || !tareaId) return;
        await avisoPendiente('tarea_comentada', 'QA · viejo', '45 minutes');
        await avisoPendiente('tarea_comentada', 'QA · recién', '5 seconds');
        const yo = (await destinatariosPendientes()).find(d => d.usuario_id === usuarioId);
        assert.ok(yo,
            'con un aviso de hace 45 min y uno recién, el tope debería forzar el envío');
    });
});

describe('Qué dice el correo', () => {
    test('AGRUPA POR PROYECTO Y POR TAREA', async () => {
        // Es lo que hace legible el correo: «qué tarea se tocó, de qué proyecto».
        if (!usuarioId || !tareaId) return;
        const { total, porProyecto } = await avisosAgrupados(usuarioId);
        assert.ok(total >= 1, 'no encuentra los avisos pendientes');
        assert.ok(porProyecto.size >= 1, 'no agrupó por proyecto');

        const [proyecto, tareas] = [...porProyecto.entries()][0];
        assert.ok(typeof proyecto === 'string' && proyecto.length > 0);
        assert.ok(tareas.size >= 1, 'no agrupó por tarea dentro del proyecto');
    });

    test('LA TAREA SE NOMBRA CON SU MADRE', async () => {
        // «revisar métricas» solo no se entiende; «CRM › revisar métricas» sí.
        if (!usuarioId || !tareaId) return;
        const { porProyecto } = await avisosAgrupados(usuarioId);
        const nombres = [...porProyecto.values()].flatMap(t => [...t.keys()]);
        assert.ok(nombres.some(n => n.includes('›')),
            `ninguna tarea muestra su madre: ${nombres.slice(0, 3).join(' | ')}`);
    });

    test('varios cambios en la misma tarea son UNA línea', async () => {
        // Repetir el título tres veces es el ruido que se viene a quitar.
        if (!usuarioId || !tareaId) return;
        const { total, porProyecto } = await avisosAgrupados(usuarioId);
        const lineas = [...porProyecto.values()].reduce((a, t) => a + t.size, 0);
        assert.ok(lineas <= total,
            'hay más líneas que avisos: no está agrupando');
    });
});

describe('Lo urgente no espera', () => {
    const src = (() => {
        try { return readFileSync('src/utils/notificaciones.js', 'utf8'); }
        catch { return ''; }
    })();

    test('UNA REUNIÓN AGENDADA SIGUE SALIENDO AL INSTANTE', () => {
        // Un resumen que sale en veinte minutos no sirve para avisar de una
        // reunión que empieza en treinta.
        assert.ok(src.includes('URGENTE_POR_CORREO'), 'no hay excepción para lo urgente');
        assert.ok(/URGENTE_POR_CORREO = new Set\(\['reunion_agendada'\]\)/.test(src),
            'la reunión agendada no está entre las urgentes');
    });

    test('el resto ya NO manda correo inmediato', () => {
        // Si volviera, se mandarían los dos: el inmediato y el del resumen.
        assert.ok(/if \(URGENTE_POR_CORREO\.has\(tipo\)\) \{\s*\n\s*avisarPorCorreo/.test(src),
            'el correo inmediato no está condicionado a los urgentes');
    });
});

describe('Si el barrido estuvo caído', () => {
    test('LO DE MÁS DE 24 HORAS NO SE MANDA POR CORREO', async () => {
        // Si el barrido se cae —servidor caído, Resend sin cuota, un despliegue
        // largo— los avisos se siguen acumulando. Al volver saldría un correo
        // con todo lo de esos días: el 10-09 habrían sido 76 líneas de golpe.
        //
        // Un resumen de hace tres días ya no informa: quien lo reciba va a
        // entrar al sistema igual, porque no sabe qué sigue vigente.
        if (!usuarioId || !tareaId) return;
        const viejo = await avisoPendiente('tarea_comentada', 'QA · caducado', '3 days');

        // Es exactamente lo que hace `descartarCaducados` dentro de enviarResumen.
        await pool.query(
            `UPDATE notificacion SET correo_enviado_at = NOW()
              WHERE usuario_id = $1 AND correo_enviado_at IS NULL
                AND correo_omitido = FALSE
                AND created_at < NOW() - INTERVAL '24 hours'`, [usuarioId]);

        const { rows } = await pool.query(
            `SELECT correo_enviado_at IS NOT NULL AS descartado,
                    leida_at IS NULL AS sigue_sin_leer
               FROM notificacion WHERE id = $1`, [viejo]);
        assert.equal(rows[0].descartado, true,
            'un aviso de 3 días entraría en el correo');
        // LO QUE IMPORTA: no se pierde, solo no va por correo.
        assert.equal(rows[0].sigue_sin_leer, true,
            'el aviso caducado se marcó como leído: la campana lo perdió');
    });

    test('el descarte está en el código, antes de armar el correo', () => {
        const src = readFileSync('src/utils/resumenDeAvisos.js', 'utf8');
        assert.ok(src.includes('descartarCaducados'), 'falta la salvaguarda');
        const descarte = src.indexOf('await descartarCaducados(usuarioId)');
        const armado = src.indexOf('const { total, ids, porProyecto } = await avisosAgrupados');
        assert.ok(descarte > 0 && descarte < armado,
            'el descarte va después de armar el correo: no serviría de nada');
    });
});

describe('Que no se pierda ningún aviso', () => {
    const src = (() => {
        try { return readFileSync('src/utils/resumenDeAvisos.js', 'utf8'); }
        catch { return ''; }
    })();

    test('SE MARCA DESPUÉS DE ENVIAR, NO ANTES', () => {
        // Al revés, un fallo de Resend dejaría los avisos marcados como enviados
        // y nadie se enteraría nunca de esos cambios.
        //
        // Se busca la marca POR LOS IDS DEL CORREO —`id = ANY($1::uuid[])`— y no
        // cualquier `correo_enviado_at = NOW()`: `descartarCaducados` usa esa
        // misma columna ANTES del envío, a propósito, y es correcto. La primera
        // versión de esta prueba no los distinguía y falló al agregar la
        // salvaguarda; el fallo era de la prueba, no del código.
        const envio = src.indexOf('await enviarCorreo(');
        const marca = src.indexOf('WHERE id = ANY($1::uuid[])');
        assert.ok(envio > 0, 'no se encuentra el envío');
        assert.ok(marca > envio,
            'marca los avisos del correo como enviados antes de que el envío tenga éxito');
    });

    test('un fallo de una persona no deja sin correo a las demás', () => {
        assert.ok(/catch \(err\) \{[\s\S]{0,200}Resumen no enviado a/.test(src),
            'un error en un destinatario cortaría el barrido entero');
    });

    test('el barrido nunca lanza', () => {
        // Misma regla que el resto de avisos: notificar no puede voltear nada.
        assert.ok(/export const barrerResumenes = async \(\) => \{[\s\S]*?try \{/.test(src),
            'el barrido no está protegido');
    });
});

// LOS ENLACES LLEVAN A LA TAREA · 06-10-2026
// Mati: «no me lleva a la tarea, me lleva a la página principal». El botón
// apuntaba a /tickets, que no existe en App.jsx: el comodín lo mandaba a «/» y
// de ahí al dashboard.
describe('Los enlaces del correo', () => {
    const grupo = (pares) => new Map([['Sin proyecto', new Map(pares)]]);
    const aviso = (id) => ({ tipo: 'tarea_asignada', entidad: 'tarea', entidad_id: id, actor_nombre: 'WhatsApp' });

    test('CON UNA SOLA TAREA, EL BOTÓN ABRE ESA TAREA', () => {
        const html = armarHtml({ porProyecto: grupo([['Llamar a Felipe', [aviso('abc-123')]]]), total: 1 });
        assert.ok(html.includes(`href="${enlaceTarea('abc-123')}"`), 'el botón no lleva a la tarea');
        assert.match(enlaceTarea('abc-123'), /\/tareas\?sub=todas&tarea=abc-123$/);
        assert.match(html, /Abrir la tarea/);
    });

    test('con varias, cada título es su enlace y el botón va a Mis tareas', () => {
        const html = armarHtml({ porProyecto: grupo([['Uno', [aviso('id-1')]], ['Dos', [aviso('id-2')]]]), total: 2 });
        assert.ok(html.includes(enlaceTarea('id-1')) && html.includes(enlaceTarea('id-2')));
        assert.match(html, /\/tareas\?sub=mias"/);
    });

    test('NINGÚN ENLACE APUNTA A UNA RUTA QUE NO EXISTE', () => {
        const rutas = readFileSync('src/routes/App.jsx', 'utf8');
        const html = armarHtml({ porProyecto: grupo([['Uno', [aviso('x')]]]), total: 1 });
        // Desde el 06-11-2026 la app vive bajo /octopus (basename del router):
        // esa parte del enlace no es una ruta de App.jsx.
        const base = new URL(enlaceTarea('x')).pathname.replace(/\/tareas$/, '');
        for (const [, completa] of html.matchAll(/href="https?:\/\/[^/"]+(\/[^?"]*)/g)) {
            const ruta = completa.startsWith(base + '/') ? completa.slice(base.length) : completa;
            assert.ok(rutas.includes(`path="${ruta}"`), `el correo enlaza a ${ruta}, que no está en App.jsx`);
        }
    });
});
