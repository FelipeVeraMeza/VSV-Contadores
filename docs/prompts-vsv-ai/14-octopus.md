# Sección 14 · Octopus: redirección y nombre

> **HECHO el 06-11-2026, por otro camino.** No se usó ninguna de las dos opciones de abajo: el dominio simple-pyme.cl completo pasó a Vercel. El sitio de marketing está en `sitio-simple-pyme/` y la app en `/octopus` (`scripts/armar-sitio.mjs`, `vercel.json`). El DNS se maneja en cPanel → Zone Editor; el correo y el FTP siguen en el hosting a través de `mail.simple-pyme.cl`. Lo que sigue queda solo como historia. Falta la Decisión 2 (el nombre).

Pegar en una sesión nueva. Trabaja en español, directo y breve. Es independiente de VSV AI.

**Repo:** `C:\Users\felip\OneDrive\Documentos\VS\VSV-Contadores`, rama `main`. Sin commit, push ni despliegue si Felipe no lo pide. Antes de editar, revisa si hay otra sesión en esta carpeta.

## Lo que ya se hizo (revisado el 04-11-2026, sin cambiar nada)
- `simple-pyme.cl` y `www` apuntan a 192.141.51.210, un Apache de otro hosting. DNS en `dns1.dnscl.net` y `dns2.dnscl.net`. **No está en Vercel**, así que `vercel.json` no sirve para esto.
- La portada responde 200. **Cualquier ruta inexistente responde 500**, también `/octopus`. Existe un `.htaccess` (403 al pedirlo), y nadie ha visto su contenido.
- La app vive en `vsv-contadores.vercel.app`, con el título «VSV Empresas». 22 archivos mencionan VSV.
- `octopus.vercel.app` responde 200: parece ser de otra cuenta.
- Hay antecedente: el 22-10, `OV_URL_PUBLICA` apuntó a este dominio y los correos llevaron a clientes a un 500.

## Lo que hay que hacer

### Decisión 1: cómo llega la gente
| Opción | URL que queda | Qué requiere |
|---|---|---|
| **A. Redirección** (recomendada para hoy) | `vsv-contadores.vercel.app` | Solo el `.htaccess` |
| **B. Subdominio** | `octopus.simple-pyme.cl` | CNAME, dominio en Vercel y cambio de CORS |

**Opción A.** Felipe, con acceso al hosting, respalda el `.htaccess` y agrega esto al principio:

```apache
RewriteEngine On
RewriteRule ^octopus(/(.*))?$ https://vsv-contadores.vercel.app/$2 [R=302,L,NC]
```

Probar `/octopus`, `/octopus/` y `/octopus/oficina-virtual?utm_source=x`. Si funciona, cambiar a `R=301`, que los navegadores guardan. Si sigue en 500, revisar el `.htaccess`: la regla no se ha probado.

**Opción B.**
1. Agregar el dominio en Vercel y crear el CNAME que indique.
2. Agregar el origen en `src/config/security.js`, que solo acepta `FRONTEND_URL` y `vsv-contadores*.vercel.app`, sin abrir más.
3. No cambiar `FRONTEND_URL` sin revisar antes Flow, los correos y el retorno de pagos.
4. Redirigir `/octopus` al subdominio.

### Decisión 2: hasta dónde llega el nombre
Haz primero un inventario, sin cambiar nada: título, logo, pantallas, correos, PDF y contratos. Felipe elige qué cambia. **No cambies sin preguntar:** razón social y textos legales, el bot de WhatsApp, «VSV AI» y «Oye VSV», `vsv-contadores.vercel.app` y los enlaces que ya se enviaron.

## Termina cuando
`simple-pyme.cl/octopus` lleva a la app con subrutas y parámetros, comprobado con `curl`, la portada de marketing sigue igual, y el cambio de nombre está decidido y hecho o en una tarea aparte.
