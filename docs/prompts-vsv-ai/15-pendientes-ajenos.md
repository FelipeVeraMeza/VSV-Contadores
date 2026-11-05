# Sección 15 · Pendientes operativos

Pegar en una sesión nueva. Trabaja en español, directo y breve. Es independiente de VSV AI.

**Repo:** `C:\Users\felip\OneDrive\Documentos\VS\VSV-Contadores`, rama `main`. Sin commit ni despliegue si Felipe no lo pide. Nunca muestres claves ni el `.env`. Prohibido `SET` de sesión contra la base: para leer, `BEGIN READ ONLY` … `COMMIT`. Importar `db.js` conecta a producción.

## Lo que ya se hizo
- Se detectaron y anotaron estos pendientes. **Ninguno está resuelto.**
- El pool quedó en 0 de 14 conexiones en solo lectura después del incidente del 04-11 (memoria `no-set-en-pooler.md`). No se sabe si a producción le fallaron escrituras.
- Hay una revisión de 46 pagos de Flow en la memoria `pagos-flow-revision-0411.md`, con casos que deciden Felipe o Mati.

## Lo que hay que hacer

| # | Pendiente | Quién | Qué hace la sesión |
|---|---|---|---|
| 1 | **Cambiar las claves pegadas en un chat el 04-11**, sin tocar `ENCRYPTION_KEY` ni `ENCRYPTION_IV` | Felipe | Listar los nombres de las variables que hay que rotar y el orden, sin mostrar valores. No preguntes los valores |
| 2 | Buscar `read-only transaction` o `25006` en los registros del backend, entre las 13:04 y las 14:25 UTC del 04-11 | Felipe, o la sesión si él pega los registros | Decir si falló alguna escritura y cuál, y qué dato quedó sin guardar |
| 3 | Confirmar los cambios de pagos y Flow que entraron en `ca88ba6` | Felipe | `git show --stat ca88ba6`, resumirlos en lenguaje simple y separarlos de lo que sigue sin commit en `src/services/conciliacion/motor.js` |
| 4 | Borrar las variables que VSV AI no usa | Felipe | Comparar lo que lee el código con la lista de nombres que él entregue. `GROQ_API_KEY` no se borra si la voz sigue en Groq (sección 12) |
| 5 | Borrar el plan de prueba `QA-aisl-mvsb9cwp-CONTEO`, que sale en el catálogo | Con visto bueno | Comprobar que nada lo usa, mostrarle el cambio y hacerlo solo si lo aprueba |

## Cuidado
- No aprobar ni vincular pagos desde scripts: ninguna factura pasa a pagada sin el visto bueno de una persona.
- Si en los registros aparece una escritura perdida de plata o de facturación, avísale antes de seguir.

## Termina cuando
Cada fila quedó hecha o tiene claro qué falta y de quién depende.
