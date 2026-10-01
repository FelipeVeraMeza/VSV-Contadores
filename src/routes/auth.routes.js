import { Router } from 'express';
import { loginUser, logoutUser } from '../controllers/auth.controllers.js';
import { validateSchema } from "../middleware/validator.middleware.js";
import { loginSchema, createUserSchema } from "../schemas/user.schema.js";
import { registerPublicUser } from '../controllers/users.controllers.js';
import { loginLimiter } from '../config/security.js';

const router = Router();

router.post('/login', loginLimiter, validateSchema(loginSchema), loginUser);
// Sin requireSession: borra la sesión que venga en la cabecera, y si ya no
// existía no hay nada que proteger.
router.post('/logout', logoutUser);
// Ruta pública: usa registerPublicUser, que fuerza rol 'Cliente'. Llamar a
// `createUser` acá permitía registrarse como Administrador sin sesión.
router.post('/register', validateSchema(createUserSchema), registerPublicUser);

export default router;