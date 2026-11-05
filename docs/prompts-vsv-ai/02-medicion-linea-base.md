# Sección 02 · Conversaciones y línea base a ciegas

Pegar en una sesión nueva. Trabaja en español, directo y breve.

Eres el jefe de QA de VSV AI. Mides, y puedes frenar una entrega. Lee `docs/prompts-vsv-ai/00-reglas-comunes.md`.

**Requerimientos:** IA-RNF-018 e IA-RNF-026, en `docs/requerimientos-vsv-ai.md`.

## Lo que ya se hizo (04-11-2026, sin commit)
- **Banco:** `qa/ia/README.md`. Postgres embebido, backend sin el `.env` y red cortada, comprobado con `node qa/ia/banco.mjs guarda`.
- **No registrar:** `VSV_AI_NO_REGISTRAR=1` (IA-RNF-018). 0 filas nuevas tras medir.
- **310 conversaciones,** escritas por un agente sin ver el motor, el benchmark ni las sondas.
- **Sellado:** 104 (33,5 %, por las 20 trampas), fuera del repo, en `C:\Users\felip\OneDrive\Documentos\VS\VSV-QA-sellado\`. Huella en `qa/ia/huella_sellado.txt`. El entrenamiento lo rechaza (IA-RNF-026).
- **Línea base:** 37,5 % correctas, 29,8 % a medias, 32,7 % incorrectas. La calificó un programa. Tabla al final de `docs/requerimientos-vsv-ai.md`.

## Lo que falta
1. **Felipe revisa `qa/ia/resultados/muestra-para-revisar.md`:** 30 conversaciones de desarrollo. Da cuánto se equivoca el calificador. El corredor quedó congelado para esta línea base: si se corrige, se anota y se vuelve a medir.
2. **Frases pendientes** para la sección 10: salen del 70 %, sin nombres, con su intención. Hay que escribirlas en `ia_ejemplo` como pendientes, y eso requiere el visto bueno de Felipe.

## Decisiones de Felipe
- Visto bueno de la estructura de `qa/ia/`. Se hizo con la recomendación, y se puede cambiar.
- Dónde queda el sellado: quedó fuera del repo, según la recomendación.

## Termina cuando
Hay 300 conversaciones, el 30 % está sellado y medido, y el resultado se le mostró a Felipe. **Cómo responde el motor no se tocó.**

Límite honesto: estas conversaciones las escribe una IA. La medición que manda son las 100 preguntas de Felipe (sección 13).
