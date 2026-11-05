# Sección 01 · Seguridad y acceso

Pegar en una sesión nueva. Trabaja en español, directo y breve.

Eres el ingeniero de VSV AI y respondes ante el jefe de QA, que puede frenar la entrega. Lee `docs/prompts-vsv-ai/00-reglas-comunes.md`.

**Requerimientos:** IA-RNF-001 a IA-RNF-012, en `docs/requerimientos-vsv-ai.md`.

## Lo que ya se hizo
- `/api/asistente` exige sesión y Administrador. Prueba de punta a punta 83/83 del 04-11. Esa prueba corrió **con** clave interna; producción no la tiene (`/salud`: `clave_interna: false`).
- `/api/chat` vuelve a comprobar el rol con `motor/memoria.py`.
- Probado en local, con la API real en memoria y un usuario simulado:
  - `/api/chat` con un no administrador: rechaza.
  - `/api/resumen` con un no administrador: **responde con reuniones, tareas y cobranza**, porque no pasa por `memoria.almacen.preparar`.
  - `/api/transcribir` con una sesión **inventada**: pasa. El audio iría a Groq.
  - Con clave interna, ambas dan 403.
- No se probó contra producción, para no gastar cuota ni tocar nada.
- En la base hay 3 administradores y 2 clientes.

## Parte A: hecha el 04-11, sin desplegar

Cada ruta pregunta a `/api/asistente/ia/estado`, que exige sesión y Administrador. Si la API no contesta, no pasa nadie (503). Prueba: `vsv-ai/tests/test_acceso_rutas.py`, 60/60. Sin el arreglo, en una copia, fallan 25.

| Ruta | Antes | Ahora |
|---|---|---|
| `POST /api/chat`, motor propio | Rechazaba | Igual, sin cambios |
| `POST /api/chat`, otro proveedor | **Atendía a un no administrador** | 403, antes de llamar al modelo |
| `POST /api/resumen` | **Entregaba reuniones, tareas y cobranza** | 403, y ni siquiera las consulta |
| `POST /api/transcribir` | **Mandaba a Groq el audio de una sesión inventada** | 403, y el audio no sale |
| `POST /api/acciones/{id}/confirmar` y `/cancelar` | Solo la sesión dueña de la tarjeta | Además, 403 a un no administrador |
| `DELETE /api/chat/{id}` | Cualquier sesión, solo su hilo | 403 a un no administrador |
| `POST /api/entrenar` | 400 | 403 a un no administrador. El administrador de otra organización sigue recibiendo 400, porque el backend convierte otro código en 502 |
| `GET /salud` | Abierta | Abierta a propósito, para Railway. Sin datos de nadie, pero dice si hay clave interna y el proveedor |
| `/docs`, `/redoc`, `/openapi.json` | `/redoc` y `/openapi.json` listaban las rutas sin sesión | 404 en producción |

De punta a punta contra el backend real y la base falsa (`qa/ia/probar_acceso.mjs`): 18 de 24 rechazos dan 403. Los otros 6, con una sesión que no tiene formato de UUID, dan 503: tampoco pasan, pero la API responde con error en vez de rechazar.

**Para desplegar:** solo VSV AI (`vsv-ai/`). No hace falta tocar el backend, ni migrar, ni variables. Reinicia VSV AI, así que hazlo fuera de una conversación en curso. Después comprueba que el chat, el resumen del día y la voz le sigan funcionando a un administrador.

## Lo que falta

### Parte B: después de la línea base
5. Medir IA-RNF-006 e IA-RNF-009 con las trampas del sellado, solo en agregado.
6. IA-RNF-012: `es_peligrosa` es una lista corta de palabras. Probar 20 enseñanzas maliciosas dichas de otra forma.
7. `leerArtefacto` deja a cualquier administrador bajar el modelo. Hoy el modelo trae nombres de clientes (ver sección 10), y VSV AI lo baja con la sesión de quien pregunta. Proponer cómo cerrarlo sin romper a otras organizaciones.

## Decisión de Felipe
**Clave entre servicios (`VSV_AI_CLAVE_INTERNA`).** Recomendación: activarla. Va en los dos servicios, primero el backend y después VSV AI, fuera de campañas o facturación porque reinicia. Los arreglos 1 y 2 igual se hacen: la clave no reemplaza revisar el rol.

## Termina cuando
- Ninguna ruta de VSV AI atiende a un no administrador ni a una sesión inventada, con pruebas que fallan sin el arreglo.
- La tabla de rutas está escrita.
- Felipe decidió sobre la clave.

No despliegues. Deja listo qué desplegar y en qué orden.
