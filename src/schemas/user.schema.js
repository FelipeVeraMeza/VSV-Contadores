import { z } from 'zod';
import { rutSchema, emailSchema, uuidParamsSchema } from './baseSchemas.js';

const userBase = z.object({
  nombre: z.string().min(3, "Nombre muy corto").trim(),
  rut: rutSchema,
  email: emailSchema,
  // La regla (largo, letras y números, ni RUT ni claves conocidas) la aplica el
  // controlador con src/lib/politicaClave.js y devuelve el motivo exacto.
  clave: z.string().max(128).optional().or(z.literal('')),
  rol: z.enum(['Administrador', 'Consultor', 'Cliente']),
  activo: z.boolean().optional(),
  // 01-12-2026: crear sin clave y mandarle un correo para que elija la suya.
  invitar: z.boolean().optional(),
  assignedCompanies: z.array(z.string().uuid("ID de compañía no válido")).optional(),
  // 19-10-2026: se editan desde Administración (antes solo por consola). Sin
  // declararlos acá, zod los quitaba del cuerpo y nunca llegaban al controlador.
  veSoloEmpresasAsignadas: z.boolean().optional(),
  modulos: z.object({
    contabilidad: z.boolean(),
    facturacion: z.boolean(),
    rrhh: z.boolean(),
    operacionRenta: z.boolean(),
    crm: z.boolean(),
    admin: z.boolean(),
  }).partial().optional(),
});

// Al login se entra con el RUT sin dígito verificador. La cuenta master sigue
// entrando con su correo, así que acá NO se puede validar formato de email:
// el controlador decide qué es según el texto traiga o no una arroba.
//
// Se aceptan las dos llaves (`identificador` y `email`) a propósito: si el
// frontend se despliega antes que el backend —o al revés— el login sigue
// funcionando en vez de caerse con un 400.
export const loginSchema = z.object({
  body: z.object({
    identificador: z.string().min(1).max(120).trim().optional(),
    email: z.string().min(1).max(120).trim().optional(),
    clave: z.string().min(1, "La clave es requerida")
  }).refine((b) => b.identificador || b.email, {
    message: "Ingresa tu RUT",
    path: ["identificador"]
  })
});

export const createUserSchema = z.object({ body: userBase });

export const updateUserSchema = z.object({
  body: userBase.partial().extend({
    // La regla de la clave la aplica el controlador (src/lib/politicaClave.js):
    // si se validara aquí, una clave corta llegaría como un 400 sin explicación.
    clave: z.string().max(128).optional().or(z.literal('')),
    // Mi perfil: la clave actual, para cambiar la clave, el correo o el RUT.
    claveActual: z.string().max(128).optional(),
  })
});

export const deleteUserSchema = uuidParamsSchema;