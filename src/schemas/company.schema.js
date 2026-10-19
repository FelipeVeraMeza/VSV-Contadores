import { z } from 'zod';
import { rutSchema, emailSchema, uuidParamsSchema } from './baseSchemas.js';
import { cleanRut } from '../lib/rut.js';

// OBLIGATORIOS: SOLO RAZÓN SOCIAL Y RUT · 19-10-2026 (decisión de Felipe)
// Se exigían giro, régimen, dirección, comuna, ciudad y el RUT y correo del SII.
// Con 140 de 237 empresas sin giro y 220 sin dirección, no se podía ni cambiarle
// el estado a una sin inventar datos. Ahora lo demás es opcional ('' = vacío) y
// la pantalla marca la empresa como «datos incompletos».
const opcional = (s) => s.optional().nullable().or(z.literal(''));

// Uno o varios correos separados por «;», «,» o espacios, como los guarda el
// CRM: con `emailSchema` (uno solo) las empresas con dos correos —A&L
// SOLUCIONES, por ejemplo— no se podían guardar desde Administración.
const UN_CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const correos = z.string().trim().toLowerCase().max(500).refine(
  (v) => v.split(/[;,\s]+/).filter(Boolean).every((c) => UN_CORREO.test(c)),
  { message: 'Correo no válido (si son varios, sepáralos con «;»)' });

const companyBase = z.object({
  // Identidad Corporativa
  razonSocial: z.string().trim().min(3, "Mínimo 3 caracteres").max(200),
  rut: rutSchema,
  giro: opcional(z.string().trim().max(255)),
  regimenTributario: opcional(z.string().trim().max(100)),

  // Ubicación y contacto
  direccion: opcional(z.string().trim().max(255)),
  comuna: opcional(z.string().trim().max(100)),
  ciudad: opcional(z.string().trim().max(100)),
  
  telefonoCorporativo: z.string()
    .trim()
    .regex(/^\+?[0-9\s]{7,20}$/, "Formato de teléfono inválido (debe incluir prefijo)")
    .optional()
    .or(z.literal('')),
    
  emailCorporativo: opcional(correos),

  // Credenciales SII (opcionales; una clave vacía = no se cambia)
  siiRut: opcional(rutSchema.refine(val => {
    const clean = cleanRut(val);
    return clean.length >= 9 && clean.length <= 10;
  }, {
    message: "RUT SII debe tener entre 9 y 10 caracteres"
  })),
  siiEmail: opcional(correos),
  siiPassword: z.string()
    .trim()
    .optional()
    .or(z.literal(''))
    .refine(val => !val || val.length >= 4, {
      message: "Si vas a cambiar la clave, debe tener al menos 4 caracteres"
    }),
  // «Clave SII · Empresa» (web_password_encrypted): la que usa el robot para
  // compras y ventas. Antes solo se cargaba desde la ficha del CRM.
  webPassword: z.string()
    .trim()
    .optional()
    .or(z.literal(''))
    .refine(val => !val || val.length >= 4, {
      message: "Si vas a cambiar la clave de la empresa, debe tener al menos 4 caracteres"
    }),

  // Representación Legal
  nombreRep: z.string().trim().max(100).optional().or(z.literal('')),
  
  rutRep: z.string()
    .trim()
    .optional()
    .nullable()
    .or(z.literal(''))
    .refine(val => {
      if (!val || val === "") return true;
      const clean = val.replace(/\./g, '');
      return /^[0-9]+-[0-9kK]{1}$/.test(clean);
    }, {
      message: "Formato de RUT Representante debe ser XXXXXXXX-X"
    }),
  
  activo: z.boolean().default(true),
  usuarioId: z.string().uuid("ID de usuario no válido").optional()
});

export const createCompanySchema = z.object({ 
  body: companyBase 
});

export const updateCompanySchema = z.object({
  body: companyBase.partial()
});

export const deleteCompanySchema = uuidParamsSchema;