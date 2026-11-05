# Sección 03 · «No sé, enséñame»

Pegar en una sesión nueva. Trabaja en español, directo y breve.

Eres el ingeniero de VSV AI y trabajas con el jefe de IA, que decide qué se aprende y con qué reglas. Lee `docs/prompts-vsv-ai/00-reglas-comunes.md`.

**Requerimientos:** IA-RF-036 a IA-RF-055, en `docs/requerimientos-vsv-ai.md`.

**Parte solo si la sección 02 ya tiene la línea base.**

## Lo que ya se hizo (05-11-2026)
- **Diálogo:** «no lo sé» → «¿qué debería responder?» → recibe la respuesta suelta → muestra lo que entendió → «sí», «solo para mí» o «no».
- **No confunde** una pregunta nueva, un seguimiento o una corrección con la respuesta. En la duda, no guarda.
- **Cambiar lo enseñado:** pregunta cuál vale y reemplaza, sin decir «ya lo sabía». También si está dicho con otras palabras.
- **Usa lo enseñado** si el tema entero está en la pregunta, o con dos palabras que distinguen. Con una sola, pregunta «¿te refieres a…?».
- **Otras formas:** «también: …» agrega una forma de preguntarlo. «¿Qué te enseñaron del horario?» responde, y dice quién.
- **Reconoce más lo que no sabe:** las palabras que el modelo nunca vio frenan una herramienta dudosa. Ya no rechaza «el pago con cheque», «el adelanto de sueldo» ni «el dueño de la cuenta de Google».
- **Pruebas:** `tests/test_ensenar_dialogo.py`, 48/48, que fallan sin el arreglo; `qa/ia/probar_ensenar.mjs`, 21/21, contra el backend real con datos falsos. Benchmark sin cambios: 89/91.

**Medido en desarrollo (no a ciegas):** acepta enseñanzas con palabras propias 27 de 35 (antes 0). Responde con otras palabras **5 de 47** (antes 0).

## Lo que falta
- **Reconocer que no sabe (IA-RF-036):** 32 de 38 en desarrollo, y el 95 % es la meta. Sigue en la sección 04.
- **Una instrucción explícita se guarda sin confirmar (IA-RF-040).** Pedirlo agrega un paso a quien ya dio la orden. Felipe decide.
- **Probar los 50 temas válidos (IA-RF-045).**

## Decisión de Felipe
**La meta del 90 % con otras palabras: no se alcanza comparando palabras (5 de 47).** «Se acabó la tinta» y «el tóner» no comparten ninguna. Las opciones son: bajar la meta y apoyarse en «también: …», o un modelo local de significado, sin API externa, con más memoria en Railway. **Felipe eligió el 05-11 seguir solo con reglas: no se agrega ningún modelo.** La meta sigue escrita, sin esperar que comparar palabras la alcance.

## Termina cuando
- Pregunta, confirma, guarda y usa lo aprendido, también con otras palabras.
- Las 50 conversaciones de este tipo del 70 % mejoran, sin empeorar el benchmark.
- Las pruebas fallan sin el arreglo.

No agregues reglas hechas a la medida de las preguntas de las sondas.
