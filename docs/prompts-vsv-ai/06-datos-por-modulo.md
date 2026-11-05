# Sección 06 · Datos por módulo y cuadre

Pegar en una sesión nueva. Trabaja en español, directo y breve.

Eres el ingeniero de VSV AI y respondes ante el jefe de QA. Lee `docs/prompts-vsv-ai/00-reglas-comunes.md`.

**Requerimientos:** IA-RF-016 a IA-RF-035 e IA-RNF-023, en `docs/requerimientos-vsv-ai.md`.

**La parte de cuadre puede partir con la sección 02 lista. Lo que cambie respuestas, después de la línea base.**

## Lo que ya se hizo
- 31 herramientas sobre cobranza, facturación, F29, Previred, contabilidad, bancos, caja, RRHH, CRM, tareas, reuniones y administración.
- `vsv-ai/tests/test_modulos.py` comprueba rutas, empresa y privacidad, con datos simulados.
- Las sondas solo miraron a qué herramienta va. **Nadie ha comprobado que las cifras cuadren con las pantallas.** Por eso 19 de estos 20 están en 🟡.

## Lo que hay que hacer
1. **Prueba de cuadre, módulo por módulo (IA-RNF-023).** En la base desechable, con datos falsos: la cifra de la respuesta contra lo que entrega la API de la pantalla. Parte por lo que toca plata: cobranza, facturación y cuentas por cobrar.
2. **Comparar cualquier cifra entre dos meses (IA-RF-021).** «¿Cuánto facturamos en octubre comparado con septiembre?» consulta solo octubre y no lo dice. `_comparar` solo sirve para la serie de recaudación (IA-RF-019).
3. **Filtrar por empresa y persona** (IA-RF-018, IA-RF-033).
4. **Rankings** (IA-RF-035): «quién debe más» consulta bien, pero el orden no está medido.

## Antes de cuadrar, lee estas memorias
En `C:\Users\felip\.claude\projects\c--Users-felip-OneDrive-Documentos-VS-VSV-Contadores\memory\`:
- `cobro-guarda-neto-y-abonos.md`: IVA y abonos con `src/lib/montosCobro.js`.
- `estados-crm-datos-reales.md`: `estado_pago` y `estado_f29` son texto muerto.
- `f29-con-periodo.md`, `boletas-total-del-mes.md` y `documentos-libros-por-empresa.md`.

Si una respuesta no cuadra porque la pantalla está mal, no la arregles acá: va a una tarea independiente.

## Decisión de Felipe
Comprobar con datos reales solo con su visto bueno y solo lecturas, porque cada pregunta queda en `ia_interaccion`.

## Termina cuando
Cada módulo tiene su prueba de cuadre, y los errores están corregidos o en una tarea aparte con su riesgo.
