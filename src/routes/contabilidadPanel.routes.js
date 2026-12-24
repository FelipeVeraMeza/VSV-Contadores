// PANEL GENERAL DE CONTABILIDAD · ver src/controllers/contabilidadPanel.controllers.js
// Montado en /api/contabilidad con requireSession + requireModulo('contabilidad').
import { Router } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { panel, registro, extraerTodas, progresoTodas, detenerTodas, agregarATodas } from '../controllers/contabilidadPanel.controllers.js';

const router = Router();
router.get('/panel', panel);
router.get('/registro', registro);
// Entra al SII con la clave de cada cliente: solo administradores, igual que
// «Extraer del SII» de una empresa (/api/sincronizar-sii).
router.post('/extraer-todas', requireAdmin, extraerTodas);
router.get('/extraer-todas', progresoTodas);
router.post('/extraer-todas/detener', requireAdmin, detenerTodas);
router.post('/extraer-todas/agregar', requireAdmin, agregarATodas);

export default router;
