// ============================================================================
// AVISOS DE F29 Y PREVIRED AL CLIENTE · 20-10-2026
// ----------------------------------------------------------------------------
// Reemplaza a los scripts f29_disponible_masivo.mjs y f29_declarado_masivo.mjs,
// que tenían los clientes y sus montos escritos a mano dentro del código, el
// mes en texto fijo y la fecha límite como «20 de este mes».
//
// Acá los montos salen de la declaración guardada, y el envío pasa por el mismo
// camino que una campaña del módulo de correo:
//   · remitente y firma del usuario que envía (su perfil de correo);
//   · cada correo queda en «Enviados» (correo_campana / correo_envio);
//   · la cuota diaria del proveedor se respeta y se avisa ANTES de empezar;
//   · el modo prueba manda todo a una casilla propia y no cambia ningún estado.
//
// Corre en segundo plano: responde al toque y el avance se consulta aparte,
// como el facturador masivo. Un lote por organización a la vez.
// ============================================================================
import crypto from 'node:crypto';
import { enviarCorreo } from './mailer.js';
import { abrirRegistroTanda, anotarEnvio, cerrarRegistroTanda } from './registroEnvio.js';
import { abrirProceso, latir, cerrarProceso } from './procesoEnCurso.js';
import {
    perfilDe, armarRemitente, armarHtml, cuotaDelDia, guardarFirmaInline, borrarAdjuntos,
} from '../controllers/correos.controllers.js';
import { escaparValor } from './htmlCorreo.js';
import { nombrePeriodo } from '../lib/declaraciones.js';

const clp = (v) => `$${Math.round(Number(v) || 0).toLocaleString('es-CL')}`;
const esc = (v) => escaparValor(v);
const fechaLarga = (iso) => (iso
    ? new Date(`${String(iso).slice(0, 10)}T12:00:00Z`).toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    : '—');

const fila = (etiqueta, valor, fuerte = false) => `
  <tr>
    <td style="padding:6px 10px;border-bottom:1px solid #f1f5f9;color:#475569">${esc(etiqueta)}</td>
    <td style="padding:6px 10px;border-bottom:1px solid #f1f5f9;text-align:right;font-variant-numeric:tabular-nums;${fuerte ? 'font-weight:600;color:#0f172a' : 'color:#1f2937'}">${esc(valor)}</td>
  </tr>`;

const tabla = (filas) => `<table style="border-collapse:collapse;width:100%;max-width:460px;margin:8px 0 16px;font-size:14px">${filas.join('')}</table>`;

// ---------------------------------------------------------------------------
// CONTENIDO
// ---------------------------------------------------------------------------
/** F29 · `tipo` = 'disponible' (hay que pagar) o 'declarado' (no hay que hacer nada). */
export const correoF29 = (d, tipo) => {
    const mes = nombrePeriodo(d.periodo);
    const asunto = tipo === 'disponible'
        ? `F29 de ${mes} disponible para pago – ${d.razon_social}`
        : `F29 de ${mes} declarado – ${d.razon_social}`;

    const filas = [
        fila('Empresa', d.razon_social),
        fila('RUT', d.rut || '—'),
        fila('Período', mes),
        fila('Ventas netas', clp(d.ventas_netas)),
        fila('Ventas exentas', clp(d.ventas_exentas)),
        fila('Compras netas', clp(d.compras_netas)),
        fila('Compras exentas', clp(d.compras_exentas)),
        fila('Documentos electrónicos', `${Number(d.dte_emitidos || 0)} emitidos · ${Number(d.dte_recibidos || 0)} recibidos`),
        fila('IVA a pagar', clp(d.iva_pagar)),
    ];
    if (Number(d.remanente_siguiente) > 0) filas.push(fila('Remanente para el próximo mes', clp(d.remanente_siguiente)));
    filas.push(fila(`PPM (${Number(d.tasa_ppm || 0).toLocaleString('es-CL')} %)`, clp(d.ppm)));
    if (Number(d.retencion_honorarios) > 0) filas.push(fila('Retención de honorarios', clp(d.retencion_honorarios)));
    if (Number(d.impuesto_unico) > 0) filas.push(fila('Impuesto único trabajadores', clp(d.impuesto_unico)));
    filas.push(fila('Total a pagar', clp(d.total_pagar), true));

    const cuerpo = tipo === 'disponible' ? `
<p>Estimados <strong>${esc(d.razon_social)}</strong>:</p>
<p>Junto con saludar, les informamos que el <strong>Formulario 29 de ${esc(mes)}</strong> ya está disponible para su pago.</p>
${tabla(filas)}
<p><strong>Fecha límite de pago:</strong> ${esc(fechaLarga(d.vencimiento))}.</p>
<p>Si desean postergar el pago, respondan este correo y los orientamos.</p>
<p><strong>Pasos para pagar:</strong></p>
<ol style="margin:0 0 14px;padding-left:20px">
  <li>Ingresar a <strong>Servicios online</strong> del SII.</li>
  <li>Elegir <strong>Declaración mensual (F29)</strong> y el mes de <strong>${esc(mes)}</strong>.</li>
  <li><strong>Continuar desde declaración guardada</strong> y luego <strong>Continuar desde datos guardados</strong>.</li>
  <li><strong>Enviar declaración</strong> y elegir el medio de pago.</li>
</ol>
<p>Quedamos atentos a cualquier duda.</p>` : `
<p>Estimados <strong>${esc(d.razon_social)}</strong>:</p>
<p>Les informamos que el <strong>Formulario 29 de ${esc(mes)}</strong> ya fue declarado. No necesitan hacer nada.</p>
${tabla(filas)}
<p>Quedamos atentos a cualquier duda.</p>`;

    return { asunto, cuerpo };
};

/** Previred · aviso con el total a pagar por institución. */
export const correoPrevired = (p) => {
    const mes = nombrePeriodo(p.periodo);
    const t = p.totales || {};
    const filas = [
        fila('Empresa', p.razon_social),
        fila('RUT', p.rut || '—'),
        fila('Remuneraciones de', mes),
        fila('Trabajadores', String(p.trabajadores || 0)),
        fila('AFP (incluye SIS)', clp(t.afp)),
        fila('Salud', clp(t.salud)),
        fila('Seguro de cesantía', clp(t.afc)),
        fila('Mutualidad', clp(t.mutual)),
    ];
    if (Number(t.ccaf) > 0) filas.push(fila('Caja de compensación', clp(t.ccaf)));
    if (Number(t.ips) > 0) filas.push(fila('IPS', clp(t.ips)));
    filas.push(fila('Total a pagar', clp(p.total_pagar), true));

    return {
        asunto: `Cotizaciones Previred de ${mes} – ${p.razon_social}`,
        cuerpo: `
<p>Estimados <strong>${esc(p.razon_social)}</strong>:</p>
<p>Las cotizaciones previsionales de <strong>${esc(mes)}</strong> ya están cargadas en Previred y listas para su pago.</p>
${tabla(filas)}
<p><strong>Fecha límite de pago:</strong> ${esc(fechaLarga(p.vencimiento))}.</p>
<p>Para pagar, ingresen a <strong>previred.com</strong> con su usuario, elijan la empresa y el período, y paguen la planilla.</p>
<p>Quedamos atentos a cualquier duda.</p>`,
    };
};

// ---------------------------------------------------------------------------
// EL LOTE
// ---------------------------------------------------------------------------
// Un lote por organización a la vez. Vive en memoria del proceso, como el del
// facturador; proceso_en_curso deja el rastro para quien llegue después.
const lotes = new Map(); // `${modulo}:${org}` → estado

export const progresoAvisos = (modulo, org) => lotes.get(`${modulo}:${org || 'null'}`) || null;

/**
 * Lanza el envío en segundo plano y devuelve el estado inicial.
 *
 * @param items  [{ id, empresaId, razonSocial, correos: [], asunto, cuerpo }]
 * @param alEnviar async (item) → se llama tras cada envío real exitoso
 *                 (para pasar la declaración a «notificado», etc.)
 */
export const lanzarAvisos = async ({ req, modulo, items, prueba = false, correoPrueba = null, alEnviar }) => {
    const org = req.user?.organizacionId || null;
    const clave = `${modulo}:${org || 'null'}`;
    if (lotes.get(clave)?.activo) {
        const e = new Error('Ya hay un envío de avisos en curso. Espera a que termine.');
        e.status = 409;
        throw e;
    }

    const destinos = items.reduce((s, it) => s + (prueba ? 1 : it.correos.length), 0);
    const cuota = await cuotaDelDia(org);
    if (destinos > cuota.quedan) {
        const e = new Error(`Quedan ${cuota.quedan} correos de la cuota de hoy y este envío necesita ${destinos}. Se reinicia a las ${cuota.reinicia}.`);
        e.status = 409;
        throw e;
    }

    const perfil = await perfilDe(req.user?.usuarioId);
    const remitente = armarRemitente(perfil);
    const estado = {
        activo: true, modulo, total: items.length, actual: 0, enviados: 0, fallidos: 0,
        prueba, errores: [], iniciado: new Date().toISOString(), terminado: null,
        lanzadoPor: req.user?.nombre || null,
    };
    lotes.set(clave, estado);

    const usuario = { usuarioId: req.user?.usuarioId, nombre: req.user?.nombre, organizacionId: org };

    // Sin await: responde ya y el lote sigue en el servidor.
    (async () => {
        const procesoId = await abrirProceso({ tipo: `avisos_${modulo}`, usuario, total: items.length, detalle: { prueba } });
        const campanaId = prueba ? null : await abrirRegistroTanda({
            organizacionId: org, usuarioId: usuario.usuarioId,
            asunto: items[0]?.asunto?.replace(/ – .*$/, '') || `Avisos ${modulo}`,
            remitente, total: destinos,
        });
        const firma = await guardarFirmaInline(perfil?.firma_imagen);
        try {
            for (const it of items) {
                estado.actual++;
                const html = armarHtml(it.cuerpo, perfil?.firma_texto || '', firma ? perfil?.firma_imagen : null, null);
                const para = prueba ? [correoPrueba] : it.correos;
                try {
                    if (!para.length || !para[0]) throw new Error('La empresa no tiene correo para avisos.');
                    const seguimientoId = crypto.randomUUID();
                    const correo = {
                        registro: false, seguimientoId, tipo: 'aviso_declaracion',
                        to: para.join(', '),
                        subject: prueba ? `[PRUEBA] ${it.asunto}` : it.asunto,
                        html, from: remitente,
                        ...(perfil?.correo_respuesta ? { replyTo: perfil.correo_respuesta } : {}),
                        ...(firma ? { attachments: [firma] } : {}),
                    };
                    await enviarCorreo(correo);
                    estado.enviados++;
                    for (const [i, dest] of (prueba ? [] : para).entries()) {
                        await anotarEnvio(campanaId, {
                            id: i === 0 ? seguimientoId : null, proveedorId: correo.proveedorId, tipo: 'aviso_declaracion',
                            organizacionId: org, empresaId: it.empresaId, razonSocial: it.razonSocial,
                            destinatario: dest, asunto: it.asunto, cuerpo: html, estado: 'enviado',
                        });
                    }
                    if (!prueba && alEnviar) await alEnviar(it, usuario);
                } catch (e) {
                    estado.fallidos++;
                    estado.errores.push({ id: it.id, razonSocial: it.razonSocial, motivo: e.message });
                    for (const dest of (prueba ? [] : (it.correos.length ? it.correos : ['(sin correo)']))) {
                        await anotarEnvio(campanaId, {
                            organizacionId: org, empresaId: it.empresaId, razonSocial: it.razonSocial,
                            destinatario: dest, asunto: it.asunto, cuerpo: null, estado: 'fallido', motivo: e.message,
                        });
                    }
                }
                await latir(procesoId, { actual: estado.actual, exitos: estado.enviados, fallidos: estado.fallidos, ultimo: it.razonSocial });
                // Pausa corta entre envíos: el proveedor corta a quien manda en ráfaga.
                await new Promise(r => setTimeout(r, 800));
            }
            await cerrarProceso(procesoId, { exitos: estado.enviados, fallidos: estado.fallidos });
        } catch (e) {
            await cerrarProceso(procesoId, { estado: 'error', error: e.message });
        } finally {
            await cerrarRegistroTanda(campanaId, { enviados: estado.enviados, fallidos: estado.fallidos });
            if (firma) await borrarAdjuntos([firma]);
            estado.activo = false;
            estado.terminado = new Date().toISOString();
        }
    })();

    return estado;
};
