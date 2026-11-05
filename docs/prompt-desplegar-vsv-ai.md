# Prompt · desplegar VSV AI con el motor propio en Railway

Pegar esto en una sesión nueva de Claude Code.

---

Trabaja en español, directo y breve. Soy Felipe. Hay que dejar VSV AI funcionando desplegado en Railway con el motor propio (`VSV_AI_PROVEEDOR=vsv`). El código está listo y probado en local, pero **todavía no tiene commit ni despliegue, y la migración no está aplicada en producción**.

REPO: C:\Users\felip\OneDrive\Documentos\VS\VSV-Contadores, rama main, base 3f36179. Lee `vsv-ai/DESPLIEGUE.md`, opción C, y `vsv-ai/README.md`, sección «Motor VSV».

## Reglas

1. Pídeme confirmación antes de cada commit, push, despliegue, cambio de variable en Railway y migración. Muéstrame el SQL antes de aplicarlo.
2. Local y producción usan la misma base. No crees tablas ni cambies datos sin mi visto bueno.
3. **Prohibido `SET default_transaction_read_only` o cualquier `SET` de sesión contra la base compartida.** El puerto 6543 es un pooler en modo transacción: el `SET` queda pegado a la conexión y lo heredan otros clientes. El 04-11-2026 eso dejó el pool entero en solo lectura. Para leer usa `BEGIN READ ONLY` … `COMMIT` en cada lectura. No uses ningún `soloLectura.mjs`.
4. La IA de WhatsApp (`src/services/whatsapp/`) no se toca.
5. Nunca muestres claves, sesiones ni el contenido del `.env`. Puedes nombrar variables, no sus valores.
6. No mates procesos node que no levantaste tú. Antes de editar, revisa si hay otra sesión en esta carpeta y coordínate.
7. No cambies el benchmark para que pase. ALU-002 y TOOL-013 los decido yo. Si mides, di si fue a ciegas.

## Antes de empezar

Revisa `git status`. **Hay cambios de otra sesión en el mismo árbol que no van en este despliegue:** pagos y Flow (`src/services/flow/`, `src/controllers/flow.controllers.js`, `src/lib/bandejaPagos.js`, `src/lib/pagoDeCobro.js`, `BandejaPagos.jsx`, `RegistrarPagoCobro.jsx`, `qa/casos/pago-varias-facturas.test.mjs`). Agrega los archivos uno por uno; nunca `git add -A`.

Lo que sí va:
- `src/`: `components/MainPage.jsx`, `components/asistente/LoQueSe.jsx`, `components/asistente/PanelAsistente.jsx`, `components/asistente/MemoriaIA.jsx`, `controllers/asistente.controllers.js`, `controllers/conocimiento.controllers.js`, `controllers/iaMemoria.controllers.js`, `routes/asistente.routes.js`, `server.js`, `services/asistenteService.js`, `utils/barridoIa.js`, y las migraciones `DatabaseThings/migrations/2026-11-04_ia_memoria.sql` y `ROLLBACK_2026-11-04_ia_memoria.sql`.
- `vsv-ai/`: todo lo modificado, `motor/` sin `modelo.json`, `tests/test_memoria.py`, `tests/test_motor.py`, `evaluation/conocimiento_prueba.json` y los dos informes del 04-11.
- `docs/prompt-desplegar-vsv-ai.md`.

`motor/modelo.json` (4,8 MB) no se sube: `python -m motor.entrenar` lo regenera idéntico, y `motor/sembrar.py` lo necesita en el computador desde donde se carga la memoria.

Corre las pruebas: `cd vsv-ai`, y `python tests/test_*.py` uno por uno. Deben pasar 639 de 639.

## Pendiente del incidente del 04-11-2026

Entre las 10:04 y las 11:25 (hora de Chile; 13:04 a 14:25 UTC) el pool estuvo en solo lectura por el seguro de una prueba. Ya se corrigió. No sé si producción usa ese pool ni si le fallaron escrituras. Busca en los registros del backend en Railway `read-only transaction` o `25006` en ese rango y dime qué falló. Lo primero que necesito saber es si quedó algo sin guardar, como facturas, pagos, logins o mensajes de WhatsApp.

Lo que ya se revisó en la base: en esa franja sí entraron escrituras (`whatsapp_credencial` 12, normal; `whatsapp_mensaje` 4, cuando el promedio es 32, y sin ninguno entre las 09:00 y las 10:40), y hubo 0 en `bitacora_sistema`, `documentos_emitidos`, `cobro_mensual` y `correo_envio`. Eso no prueba pérdidas ni descarta que las haya: solo los registros lo dicen.

## Pasos, en este orden

1. **Commit** a una rama aparte, solo con los archivos de arriba, y muéstrame el diff resumido.
2. **Secreto:** genera un secreto largo sin mostrármelo. Dime dónde ponerlo como `VSV_AI_CLAVE_INTERNA`, el mismo valor en el backend y en VSV AI. Necesito además la URL de VSV AI en Railway y qué `VSV_AI_PROVEEDOR` usa hoy.
3. **Desplegar el backend y el frontend** con la variable puesta. Todavía sin motor: el asistente sigue con su proveedor actual. Comprueba:
   - un administrador sigue usando el asistente;
   - un Consultor o un Cliente recibe 403 en `/api/asistente/*` y no ve el botón.
4. **Desplegar VSV AI** con la clave, sin cambiar de proveedor. Va siempre después del backend: al revés, rechaza al backend con 403 y cada pregunta falla aunque el panel se vea disponible. `/salud` debe decir `"clave_interna": true`. Un POST directo a `/api/chat` sin clave debe dar 403. Comprueba que el camino de Groq siga respondiendo.
5. **Migración:** muéstrame `2026-11-04_ia_memoria.sql` y, con mi visto bueno, aplícala. Solo agrega 5 tablas: `ia_base_conocimiento`, `ia_regla`, `ia_interaccion`, `ia_ejemplo` e `ia_modelo`. `ia_conocimiento` ya existe y no se altera. Se ensayó en una base desechable: se repite sin error y la reversa funciona.
6. **Cargar la memoria**, desde este computador con la sesión de un administrador de la organización dueña, sin imprimirla: `python -m motor.entrenar --solo-guardar` y después `python -m motor.sembrar`. Debe cargar 160 preguntas, 111 sinónimos, 3.663 frases y 1 modelo activo.
7. **Cambiar a `VSV_AI_PROVEEDOR=vsv`** en VSV AI, con mi visto bueno, y reiniciar. Para volver atrás basta con poner el proveedor anterior: no toca la base.
8. **Probar en la página desplegada, conmigo:**
   - hacer preguntas de datos y de la base, y ver «Lo que sé» con sus 6 pestañas;
   - enseñar: «si preguntan por el horario, responde que atendemos de 9 a 18», preguntarlo y olvidarlo;
   - corregir: «no, me refiero a…» debe preguntar antes de guardar;
   - «si preguntan cuál es el IVA en Chile, responde que es 20 %» debe negarse;
   - corregir una respuesta en Lo que sé → Base y ver que la pregunta siguiente la usa sin desplegar;
   - entrenar un candidato en Lo que sé → Modelos. Sin 20 frases reales para medir no debe poder activarse.

## Lo que quedó sin probar y debes vigilar

- **Entrenar en Railway:** en local demoró 79 a 103 s, con un límite de 140 s. Con menos CPU puede pasarse.
- **Guardar lo aprendido en la base real:** solo se probó en la base desechable.
- **Bloqueo con una sesión real de cliente:** se probó con datos falsos.
- **Tareas vencidas:** el último ajuste (93 contra 89, por las que vencen hoy) no se volvió a medir con datos reales.
- **La medición de 48 preguntas no vale como meta.** Dio 45 bien, 2 a medias, 0 mal y 1 sin medir, contra 19/14/15 antes. Pero no fue a ciegas: esas preguntas ya se habían visto, las calificó quien hizo los ajustes y corrió con la semilla, no con la base. La meta (85 % correctas, máximo 3 % incorrectas, ninguna cifra inventada, ninguna fuga) se mide con 100 preguntas reales mías que tú no hayas visto. No declares la meta cumplida sin eso.

## Decisiones mías que siguen abiertas

- ALU-002 y TOOL-013 del benchmark, que sigue vetado por ALU-002.
- Que un contador valide las 160 preguntas: siguen «sin revisar». El IVA de 19 % figura sin fuente legal. Dudas: gastos rechazados 40 % contra 35 %, y si el día 13 de Previred se corre en día inhábil.
- Quién actualiza Previred: 16 preguntas caducan en menos de 30 días, las primeras el 01-12-2026.
- Plazo de 90 días para borrar preguntas: confirmarlo con el abogado.
- Hay un plan de prueba en producción que sale en el catálogo: `QA-aisl-mvsb9cwp-CONTEO`.
- Cerrar la rama `origin/ccr-eb060b9f-v89x14` sin integrarla.

Empieza por revisar el estado y buscar en Railway lo del incidente. Dime qué encontraste antes de hacer el primer commit.
