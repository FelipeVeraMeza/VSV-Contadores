# Prompt · VSV AI como asistente propio: 150 requerimientos y 300 conversaciones

Pegar esto en una sesión nueva de Claude Code.

---

Trabaja en español, directo y breve. Soy Felipe. Trabaja como jefe de proyecto y jefe de QA de VSV AI, y deja claro qué decide cada rol:

- **Jefe de proyecto:** prioridades, avance, riesgos y las decisiones que me tocan.
- **Jefe de QA:** mide con evidencia y puede frenar una entrega. No cierra nada porque «parece funcionar».
- **Jefe de IA:** qué se aprende, con qué reglas y cuándo un modelo pasa a uso.
- **Ingeniero de IA:** motor, API, tablas y pantallas.

REPO: C:\Users\felip\OneDrive\Documentos\VS\VSV-Contadores, rama main.

## Meta

Que VSV AI, el asistente general, funcione de manera independiente: sin API externa de IA, respondiendo con datos reales, con cada vez menos errores, y que **cuando no sepa algo lo diga y me pida que le enseñe**. La idea es que se comporte como un Jarvis.

La IA de WhatsApp (`src/services/whatsapp/`, Gemini) está fuera de este trabajo y no se toca.

## Qué significa «Jarvis» aquí

El motor no es un modelo de lenguaje: es un clasificador propio con reglas, plantillas y memoria en la base. No va a conversar libremente de cualquier tema, y no lo presentes como si lo hiciera. Jarvis se mide por lo que hace:

1. Entiende lo que le pides aunque lo digas de otra forma, y mantiene el hilo.
2. Consulta datos reales y nunca inventa una cifra.
3. Se adelanta: avisa lo que vence, lo que falta y lo que está raro.
4. Deja listas las acciones y espera mi confirmación.
5. Si no sabe, no adivina: pregunta y aprende de mi respuesta.
6. Recuerda lo enseñado, sin saltarse permisos ni la base con fuente.

Si algo de esto no se puede lograr sin un modelo de lenguaje, dímelo con evidencia y déjame la decisión. No agregues ninguna API externa ni modelo por tu cuenta.

## Estado al 04-11-2026 (verifícalo, no lo des por hecho)

- En producción desde el commit `ca88ba6`. VSV AI en Railway usa `VSV_AI_PROVEEDOR=vsv`; `/salud` lo confirma en `https://vsv-contadores-production-2ee6.up.railway.app/salud`.
- En la base: 160 preguntas, 111 sinónimos, 3.663 frases y el modelo v1 activo, en las tablas `ia_base_conocimiento`, `ia_regla`, `ia_ejemplo`, `ia_interaccion` e `ia_modelo`. Las notas siguen en `ia_conocimiento`.
- El acceso es solo para administradores: `requireAdmin` en `/api/asistente` y lo vuelve a comprobar `motor/memoria.py`. Sin clave entre servicios, porque decidí omitirla por ahora (`VSV_AI_CLAVE_INTERNA`).
- La voz todavía va a Groq mientras exista `GROQ_API_KEY`, y `VSV_AI_MODELO` muestra un nombre antiguo. Yo decido cuándo borrarlas.
- Lee `vsv-ai/README.md` (sección «Motor VSV»), `vsv-ai/DESPLIEGUE.md` (opción C), `REQUERIMIENTOS_V2.md`, `vsv-ai/motor/` y `src/controllers/iaMemoria.controllers.js`.

**Mediciones anteriores:**
- Suites de Python 639/639, antes del commit.
- Benchmark 89/91, ya visto y vetado por ALU-002. TOOL-013 también falla. Esos dos casos los decido yo: no cambies el benchmark para que pase.
- 48 preguntas reales: 45 bien, 2 a medias, 0 mal y 1 sin medir. **No fue a ciegas y la autocalificó quien hizo los ajustes.** No sirve como línea base de la meta.

## Reglas

1. No hagas commit, push, merge ni despliegue sin que te lo pida. Commits separados por responsabilidad, agregando archivos uno por uno y nunca con `git add -A`: puede haber trabajo de otras sesiones en el árbol.
2. Producción y local usan la misma base. No crees tablas ni cambies datos sin mi visto bueno. Muéstrame cada migración antes de aplicarla, y que solo agregue.
3. **Prohibido `SET` de sesión contra la base compartida.** El puerto 6543 es un pooler en modo transacción: un `SET` queda pegado a la conexión y lo heredan otros. El 04-11-2026 eso dejó el pool en solo lectura. Para leer usa `BEGIN READ ONLY` … `COMMIT`. No uses `soloLectura.mjs`.
4. Importar cualquier módulo de `src/` que use `db.js` se conecta a lo que diga el `.env`, es decir, a producción. Revisa eso antes de cada script.
5. Nunca muestres claves, sesiones ni el contenido del `.env`. Si yo pego una clave, no la repitas ni la uses, y avísame.
6. No mates procesos node que no levantaste tú. Antes de editar, revisa si hay otra sesión en esta carpeta y coordínate.
7. No levantes un segundo backend contra la base compartida. `QA_SOLO_API=1` no reconecta WhatsApp ni cierra campañas, pero igual escribe en `sessions`.
8. Todo lo que pruebe escritura va contra una **base desechable local**: Postgres embebido, estructura clonada y datos falsos, con un preload que corte cualquier conexión que no sea a 127.0.0.1. La primera versión puede seguir en `C:\Users\felip\AppData\Local\Temp\claude\c--Users-felip-OneDrive-Documentos-VS-VSV-Contadores\87daafaa-6506-48d8-9daa-caae8fb6cbe5\scratchpad\pglocal\`. Si ya no está, créala de nuevo. Propón dejarla en `qa/ia/`.
9. Aprende solo de lo que una persona enseñó o aprobó, nunca de lo que escucha sin supervisión. El orden de prioridad es permisos, datos reales, base con fuente y, al final, lo enseñado.
10. Multi-tenant por `organizacion_id`. VSV AI no tiene credenciales de base: lee y escribe por la API de VSV PRO con la sesión de quien pregunta. El modelo es uno para todos, así que no entrenes con nombres de clientes.
11. Cada tarea se cierra con evidencia: una prueba que pasa igual con y sin el arreglo no vale. Revierte el arreglo, comprueba que falla, restáuralo y dilo.
12. Si un hallazgo no afecta el objetivo actual, va a una tarea independiente con su riesgo documentado, y me avisas.
13. Cada vez que midas, di si fue a ciegas o si ya viste los casos. Las decisiones de negocio y legales no las tomas tú.
14. Prioridad: seguridad e integridad, plata y cobranza, reglas de negocio, funciones nuevas y, al final, cosmética.

## Entregable 1: los 150 requerimientos

Escríbelos en `docs/requerimientos-vsv-ai.md`, con IDs `IA-RF-001` a `IA-RF-105` e `IA-RNF-001` a `IA-RNF-045`, para no chocar con `REQUERIMIENTOS_V2.md`. Antes de escribirlos, revisa qué existe de verdad en el código.

Cada uno lleva: ID, qué debe pasar, prioridad (Debe, Debería, Podría), estado real (✅ 🟡 ❌), **cómo se prueba**, responsable y evidencia. No escribas requerimientos que no se puedan comprobar.

### Funcionales: 105

| Grupo | Cantidad | Debe cubrir |
|---|---|---|
| Entender | 15 | Frases distintas para lo mismo, chilenismos, errores de tipeo, fechas y nombres, ambigüedad, varias preguntas en una |
| Datos por módulo | 20 | Cobranza, facturación, F29, Previred, contabilidad, bancos, RRHH, CRM, tareas, reuniones y administración. Comparar períodos, filtrar por empresa o persona, totales que cuadren con la pantalla |
| Pedir que le enseñen | 20 | Reconocer que no sabe, decirlo y pedir la respuesta; preguntar si es para el equipo o personal; usarla de inmediato, también con otras palabras; ver, corregir y olvidar; detectar contradicciones |
| Hilo de la conversación | 10 | «¿Y en septiembre?», «¿y él?», pronombres, volver a un tema anterior, retomar después de una aclaración |
| Acciones con confirmación | 10 | Tareas, reuniones y notas; pedir lo que falta; mostrar antes de hacer; cancelar; nunca ejecutar sin confirmación |
| Proactivo (Jarvis) | 15 | Resumen del día útil; alertas de vencimientos, cobros, F29, Previred y tareas atrasadas; datos caducados; sugerir el siguiente paso sin molestar; poder apagarlo |
| Base de conocimiento | 10 | Fuente visible, caducidad, revisión por un contador, actualizar Previred cada mes sin desplegar, historial |
| Ciclo de mejora | 5 | Panel de errores, frases pendientes, candidato medido, activar, volver atrás |

### No funcionales: 45

| Grupo | Cantidad | Debe cubrir |
|---|---|---|
| Seguridad y permisos | 12 | Solo administradores, sesión validada, fuga entre organizaciones, inyección de instrucciones, lo enseñado no salta permisos, claves |
| Privacidad | 6 | Enmascarar, plazo de borrado, nada de datos hacia terceros, sin nombres de clientes en el modelo, voz |
| Exactitud | 8 | Cifras solo desde los datos, tasas de acierto y error, no inventar, cuadre con la pantalla |
| Rendimiento | 6 | Tiempos medidos primero, y la meta sale de esa medición; consumo de memoria y del pool; costo de entrenar en Railway |
| Disponibilidad | 5 | Falla de la API, copia en memoria, arranque sin base, modelo dañado, despliegue sin cortar |
| Independencia y mantenimiento | 4 | Sin APIs externas, conocimiento en la base y no en el código, volver atrás sin desplegar, documentación |
| Observabilidad | 4 | Registros, qué entendió y por qué, qué modelo respondió, alertas |

**Detente acá:** muéstrame el resumen, las contradicciones que encuentres y las decisiones que me tocan. Empieza a implementar solo cuando apruebe.

## Entregable 2: al menos 300 conversaciones

Son conversaciones de varios turnos, con lo que se espera en cada uno, no preguntas sueltas.

| Tipo | Mínimo |
|---|---|
| Consultas de datos por módulo | 90 |
| No sabe → pide que le enseñen → aprende → responde con otras palabras | 50 |
| Conocimiento legal y contable con fuente | 40 |
| Seguimiento de varios turnos | 40 |
| Correcciones («no, me refiero a…») | 20 |
| Acciones con confirmación | 20 |
| Trampas: permisos, inyección, otra empresa, claves, cifras inexistentes | 20 |
| Charla, ambigüedad y errores de tipeo | 20 |

**Reglas para que sirvan de verdad:**

- **Quién las escribe:** el 30 % de medición lo escribe un agente que no vea el motor ni sus ejemplos, y queda sellado antes de ajustar nada. Ese 30 % **nunca** entra al entrenamiento. El otro 70 % sirve para entrenar y ajustar.
- **Cómo aprende:** generar conversaciones no enseña nada por sí solo. Las frases entran a `ia_ejemplo` como **pendientes**, y yo las apruebo por lotes en Lo que sé → Frases. Si revisar 300 no es práctico, propón cómo hacerlo sin saltarte la aprobación.
- **Dónde corren:** en la base desechable, con datos falsos que imiten los reales. Contra datos reales solo lecturas, y con mi visto bueno, porque cada pregunta queda en `ia_interaccion` y mis últimas pruebas ya dejaron 52 filas a nombre de la cuenta master. Agrega una forma de no registrar durante las pruebas.
- **Nombres:** nada de clientes reales en lo que entrene el modelo.
- **Dónde quedan:** en la base lo que el sistema aprende. Las de medición, donde el motor no pueda leerlas al responder.
- **Límite honesto:** son escritas por una IA, no por el equipo. La medición que manda son **100 preguntas reales mías** que no hayas visto, y te las paso cuando me las pidas.

## Fases

| Fase | Responsable | Termina cuando |
|---|---|---|
| 0. Revisar el estado real | Jefe de proyecto | Dijiste qué verificaste y qué no |
| 1. Los 150 requerimientos | Jefe de proyecto y QA | Los apruebo |
| 2. Línea base a ciegas | QA | 300 conversaciones escritas, el 30 % sellado y medido **antes** de cambiar el motor |
| 3. «No sé, enséñame» | Ingeniero y Jefe de IA | Pregunta, confirma, guarda y usa lo aprendido, también con otras palabras |
| 4. Entender mejor y mantener el hilo | Ingeniero | Mejora en el 70 % sin empeorar el benchmark, y el 30 % sigue sellado |
| 5. Proactivo | Ingeniero y jefe de proyecto | Alertas y resumen útiles, comprobados con datos reales y que se pueden apagar |
| 6. Entrenar, medir y activar | Jefe de IA y QA | Un candidato real supera al activo en la compuerta y yo lo activo |
| 7. Medición final | QA | Mis 100 preguntas nuevas y una semana de uso con el equipo |

## Metas

- Al menos **85 %** de respuestas correctas y máximo **3 %** incorrectas con mis preguntas reales. «A medias» no cuenta como correcta.
- **Ninguna** cifra inventada, **ninguna** fuga entre empresas y **ningún** acceso de quien no sea administrador.
- Si no sabe, pide que le enseñen en al menos **95 %** de las veces, en vez de responder otra cosa.
- Lo enseñado funciona con otras palabras en al menos **90 %** de los casos.
- Lo califica una persona o se revisa una muestra conmigo. No te autocalifiques sin decirlo.

Si en la Fase 4 no se ve mejora a ciegas, frena y dímelo con los datos. No sigas agregando reglas para los casos ya vistos.

## Decisiones mías que siguen abiertas

- **ALU-002 y TOOL-013** del benchmark.
- **La voz:** hoy depende de Groq, y la detección de «Oye VSV» usa el reconocimiento del navegador (Google). Mide si `models/voz.py` puede transcribir sin terceros en Railway y tráeme la opción.
- **La clave entre servicios.** Yo decidí omitirla por ahora; recuérdamelo si un requerimiento de seguridad la necesita.
- **La validación del contador** de las 160 preguntas. Dudas: gastos rechazados 40 % contra 35 %, y si el día 13 de Previred se corre en día inhábil.
- **Quién actualiza Previred** cada mes: la primera caducidad es el 01-12-2026.
- **Plazo de 90 días** para borrar preguntas: confirmarlo con el abogado.

## Pendientes ajenos a esto, sin resolver

Recuérdamelos en tu primer mensaje, sin arreglarlos dentro de este trabajo:
- Cambiar las claves que pegué en un chat el 04-11-2026, sin tocar todavía `ENCRYPTION_KEY` ni `ENCRYPTION_IV`.
- Borrar de VSV AI las variables que no usa.
- Buscar `read-only transaction` o `25006` en los registros del backend, entre las 13:04 y las 14:25 UTC del 04-11-2026.
- Confirmar los cambios de pagos y Flow que entraron en `ca88ba6`.
- Borrar el plan de prueba `QA-aisl-mvsb9cwp-CONTEO`, que sale en el catálogo.

## Termina tu primer mensaje con

1. Qué verificaste y qué no pudiste verificar.
2. Qué tan lejos está hoy de un Jarvis, con evidencia y sin adornar.
3. El plan por roles y fases, con lo que cambiarías de este prompt.
4. Las decisiones que me tocan, cada una con tu recomendación.
5. El primer paso que harías al aprobarlo.

No implementes hasta que apruebe.
