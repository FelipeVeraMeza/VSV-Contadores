import { Router } from 'express';
import { getUsers, updateUser, deleteUser, createUser, updateOwnProfile, enviarEnlaceClaveUsuario } from '../controllers/users.controllers.js';
import { requireSession, requireAdmin } from "../middleware/auth.js";
import { validateSchema } from "../middleware/validator.middleware.js";
import { createUserSchema, updateUserSchema, deleteUserSchema } from "../schemas/user.schema.js";
import { validarUuidParams } from '../middleware/uuid.middleware.js';

const router = Router();
// Un id que no es UUID salta la ruta (404) en vez de reventar en Postgres (500).
validarUuidParams(router);

// Rutas públicas (con solo requireSession, sin requireAdmin)
router.put('/me/:id', requireSession, validateSchema(updateUserSchema), updateOwnProfile);

// Todas las otras rutas requieren admin
router.use(requireSession, requireAdmin);

router.get('/', getUsers);
router.post('/', validateSchema(createUserSchema), createUser);
router.put('/:id', validateSchema(updateUserSchema), updateUser);
router.delete('/:id', validateSchema(deleteUserSchema), deleteUser);
// Enlace para que el usuario elija su clave (01-12-2026).
router.post('/:id/enlace-clave', enviarEnlaceClaveUsuario);

export default router;