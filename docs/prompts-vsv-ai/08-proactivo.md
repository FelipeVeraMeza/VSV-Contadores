# Sección 08 · Proactivo

Pegar en una sesión nueva. Trabaja en español, directo y breve.

Eres el ingeniero de VSV AI y trabajas con el jefe de proyecto, que decide qué vale la pena avisar. Lee `docs/prompts-vsv-ai/00-reglas-comunes.md`.

**Requerimientos:** IA-RF-076 a IA-RF-090, en `docs/requerimientos-vsv-ai.md`.

**Parte después de la sección 01: hoy `/api/resumen` responde a quien no es administrador.**

## Lo que ya se hizo
- Resumen al abrir el panel, una vez al día (`core/resumen.py`, `redactar.resumen_del_dia`, `PanelAsistente.jsx`).
- Dice las reuniones de hoy con hora, el número de tareas pendientes y las facturas vencidas con su monto.
- Si una sección no tiene acceso o se cae, se la salta. Usa solo cifras de los datos.

## Lo que hay que hacer
1. **Tareas (IA-RF-077, IA-RF-078, IA-RF-082).** Hoy nombra «la primera de la lista», no la más urgente, y no separa lo de hoy de lo atrasado. Consulta las métricas del equipo y no las usa.
2. **F29 y Previred (IA-RF-079, IA-RF-080).** Vencimiento y a quién le falta. El resumen no los consulta. Lee la memoria `f29-con-periodo.md`.
3. **Datos caducados (IA-RF-084).** `porCaducar` se calcula en `/ia/estado` y nadie lo usa. La primera caducidad es el 01-12-2026.
4. **Lo raro (IA-RF-085):** cobros sin factura, empresas sin F29.
5. **Apagarlo (IA-RF-087) y silenciar una alerta (IA-RF-088).** Hoy no hay interruptor.
6. **Siguiente paso (IA-RF-086)**, sin insistir.
7. **Pruebas que faltan (IA-RF-076, IA-RF-081, IA-RF-090):** «una vez al día», cuadre del monto vencido y dos organizaciones.

## Cuidado
- Es un resumen, no un informe. Muéstrale a Felipe el texto antes de agregar más.
- El día de vencimiento de Previred y si se corre en día inhábil es una duda abierta (sección 09). No lo fijes por tu cuenta.

## Decisión de Felipe
Comprobarlo con datos reales requiere su visto bueno, y solo lecturas.

## Termina cuando
Las alertas y el resumen se comprobaron con datos, cada persona puede apagarlos, y Felipe los encuentra útiles.
