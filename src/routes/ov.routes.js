import express, { Router } from 'express';
import * as c from '../controllers/ov.controllers.js';
import { requireAdmin } from '../middleware/auth.js';

// OFICINA VIRTUAL · MÓDULO INTERNO · 20-10-2026
// Montado en server.js con requireSession + requireModulo('crm').
//
// Los PDF (firmado y anexos) suben como cuerpo binario `application/pdf`: el
// parser JSON global tiene tope de 10 MB y un PDF de 10 MB en base64 pesa
// 13,4 MB. Este parser solo mira ese tipo de contenido, en estas dos rutas.
const pdf = express.raw({ type: 'application/pdf', limit: '10mb' });

const router = Router();
router.get('/solicitudes', c.listar);
router.get('/solicitudes/:id', c.detalle);
router.post('/solicitudes/:id/interna', c.marcarInterna);
router.post('/solicitudes/:id/migrup-enviado', c.migrupEnviado);
// Busca el contrato en MiGrup; si está lo liga, si no lo reenvía (11-12-2026).
router.post('/solicitudes/:id/migrup-revisar', c.revisarMigrup);
router.post('/solicitudes/:id/firmado', pdf, c.firmado);
router.post('/solicitudes/:id/reenviar-correo', c.reenviarCorreo);
router.post('/solicitudes/:id/reenviar-enlace', c.reenviarEnlace);
router.post('/solicitudes/:id/invitar', c.invitarATerminar);
router.post('/solicitudes/:id/rechazar', c.rechazar);
router.post('/solicitudes/:id/devolucion-hecha', c.devolucionHecha);
router.post('/solicitudes/:id/dar-de-alta', c.darDeAlta);
router.post('/solicitudes/:id/reintentar-factura', c.reintentarFactura);
router.get('/documentos/:id/pdf', c.documento);
router.get('/contenido', c.leerContenido);
router.put('/contenido', c.guardarContenido);
router.delete('/contenido/:clave', c.restablecerContenido);
router.get('/anexos', c.listarAnexos);
router.post('/anexos', pdf, c.subirAnexo);
router.patch('/anexos/:id', c.editarAnexo);
router.delete('/anexos/:id', c.borrarAnexo);
router.get('/anexos/:id/pdf', c.anexoPdf);
router.get('/chats', c.chats);
router.get('/chats/:id', c.mensajesChat);
router.get('/embudo', c.embudo);
// Contratos del equipo: renovaciones y contratos nuevos (14-11-2026).
router.get('/contratos', c.contratos);
router.get('/contratos/vencimientos', c.contratosVencimientos);
router.get('/contratos/empresas', c.contratosEmpresas);
router.get('/contratos/empresas/:empresaId', c.contratoDesdeEmpresa);
router.post('/contratos/vista.pdf', c.vistaPdfContrato);
router.get('/contratos/:id', c.contrato);
router.post('/contratos', c.guardarContrato);
router.put('/contratos/:id', c.guardarContrato);
router.post('/contratos/:id/enviar', c.enviarContrato);
router.post('/contratos/:id/reenviar', c.reenviarContrato);
router.post('/contratos/:id/corregir', c.corregirContrato);
router.post('/contratos/:id/anular-factura', requireAdmin, c.anularFacturaContrato);
// Pagado por transferencia (17-11-2026): solo administrador (también lo exige el servicio).
router.post('/contratos/:id/pago', requireAdmin, c.registrarPagoContrato);
router.delete('/contratos/:id', c.descartarContrato);
// Modo prueba (23-10-2026): estado y «Borrar datos de prueba» (solo administrador).
router.get('/prueba', c.prueba);
router.post('/prueba/borrar', requireAdmin, c.borrarPrueba);

export default router;
