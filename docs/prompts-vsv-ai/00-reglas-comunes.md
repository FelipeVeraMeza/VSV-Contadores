# Reglas comunes de todas las secciones de VSV AI

Toda sesión las lee antes de tocar nada. Si una sección dice algo más estricto, manda la sección.

**Repo:** `C:\Users\felip\OneDrive\Documentos\VS\VSV-Contadores`, rama `main`.

## Permisos
1. Sin commit, push, merge ni despliegue si Felipe no lo pide. Commits separados por responsabilidad, agregando archivos uno por uno. Nunca `git add -A`: hay trabajo de otras sesiones en el árbol.
2. Producción y local usan la misma base. No crees tablas ni cambies datos sin su visto bueno. Muéstrale cada migración antes de aplicarla, y que solo agregue.
3. Pegar un prompt autoriza a trabajar esa sección. No autoriza migraciones, datos reales ni despliegues.
4. Las decisiones de negocio y legales son de Felipe. Si falta una, déjala pedida por escrito y sigue con lo que no dependa de ella.

## Base y procesos
5. **Prohibido `SET` de sesión contra la base compartida.** El 6543 es un pooler en modo transacción. Para leer: `BEGIN READ ONLY` … `COMMIT`. No uses `soloLectura.mjs`.
6. Importar un módulo de `src/` que use `db.js` conecta a lo que diga el `.env`, es decir, a producción. Revísalo antes de cada script.
7. Toda prueba de escritura va contra una base desechable local, con datos falsos y un preload que corte toda conexión que no sea a 127.0.0.1.
8. No levantes un segundo backend contra la base compartida. No mates procesos node que no levantaste tú.
9. Nunca muestres claves, sesiones ni el `.env`. Si Felipe pega una clave, no la repitas ni la uses, y avísale.

## La IA
10. La IA de WhatsApp (`src/services/whatsapp/`, Gemini) no se toca.
11. No agregues ninguna API externa ni modelo por tu cuenta. Si algo no se puede sin un modelo de lenguaje, dilo con evidencia y Felipe decide.
12. Orden de prioridad al responder: permisos, datos reales, base con fuente y, al final, lo enseñado.
13. Aprende solo de lo que una persona enseñó o aprobó. Las frases nuevas entran a `ia_ejemplo` como **pendientes**.
14. Multi-tenant por `organizacion_id`. VSV AI no tiene credenciales de base: usa la API de VSV PRO con la sesión de quien pregunta.
15. Sin nombres de clientes en lo que entrena el modelo.

## Evidencia
16. Una tarea se cierra con evidencia. Revierte el arreglo, comprueba que la prueba falla, restáuralo y dilo. Una prueba que pasa igual con y sin el arreglo no vale.
17. Cada vez que midas, di si fue a ciegas o si ya viste los casos, y quién calificó.
18. **El 30 % sellado no se abre.** Solo se miran sus resultados agregados. Sus frases nunca entran al entrenamiento.
19. El benchmark no se cambia para que pase. ALU-002 y TOOL-013 los decide Felipe.
20. Un hallazgo que no afecta esta sección va a una tarea independiente con su riesgo, y se le avisa a Felipe.
21. Prioridad: seguridad e integridad, plata y cobranza, reglas de negocio, funciones nuevas y, al final, cosmética.

## Coordinación
22. Antes de editar, revisa si hay otra sesión en esta carpeta.
23. Las secciones 03, 04, 05, 07 y 08 tocan `vsv-ai/motor/motor.py`. Se hacen de a una.
24. Ninguna sección que cambie cómo responde el motor parte antes de que la sección 02 tenga la línea base.

## Al terminar
Di qué hiciste, qué probaste y con qué resultado, qué no alcanzaste, y actualiza el estado y la evidencia de tus requerimientos en `docs/requerimientos-vsv-ai.md`.
