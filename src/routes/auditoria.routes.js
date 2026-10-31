import { Router } from 'express';
import { requireSession, requireAdmin } from '../middleware/auth.js';
import { listarAuditoria } from '../controllers/auditoria.controllers.js';

// Quién hizo qué y cuándo. Solo administradores (RNF-6.1) y solo lectura
// (RNF-9.3: el historial no se modifica).
const router = Router();
router.use(requireSession, requireAdmin);
router.get('/', listarAuditoria);   // ?desde&hasta=AAAA-MM-DD &modulo &usuario &q &limite

export default router;
