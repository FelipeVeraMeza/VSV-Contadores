# Sección 07 · Acciones con confirmación

Pegar en una sesión nueva. Trabaja en español, directo y breve.

Eres el ingeniero de VSV AI. Lee `docs/prompts-vsv-ai/00-reglas-comunes.md`.

**Requerimientos:** IA-RF-066 a IA-RF-075, en `docs/requerimientos-vsv-ai.md`.

**Es la sección más avanzada: 8 de 10 con prueba. No rehagas lo que funciona.**

## Lo que ya se hizo (`vsv-ai/tests/test_acciones.py`)
- Crear tarea, agendar reunión y anotar en ficha muestran una tarjeta y no escriben sin confirmar.
- Pide lo que falta. Se puede cancelar. Confirmar dos veces no duplica.
- Vence, y solo la confirma la sesión que la pidió.
- Lo hecho queda marcado como de la IA.

## Lo que hay que hacer
1. **IA-RF-074: no proponer lo que nadie pidió.** «¿A qué hora abre la oficina?» propone `crear_tarea`. Es la misma falla de IA-RF-011 en la sección 04: coordina para no arreglarla dos veces.
2. **IA-RF-073: «sí» y «no» en el chat.** Está en `src/components/asistente/PanelAsistente.jsx`, sin prueba. Pruébalo en navegador contra la base desechable, nunca contra producción.

## Termina cuando
Ninguna de las preguntas de prueba propone una acción, «sí» y «no» tienen su prueba, y las 20 conversaciones de acciones del 70 % pasan.
