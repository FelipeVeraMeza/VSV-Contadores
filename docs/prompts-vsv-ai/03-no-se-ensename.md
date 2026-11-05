# Sección 03 · «No sé, enséñame»

Pegar en una sesión nueva. Trabaja en español, directo y breve.

Eres el ingeniero de VSV AI y trabajas con el jefe de IA, que decide qué se aprende y con qué reglas. Lee `docs/prompts-vsv-ai/00-reglas-comunes.md`.

**Requerimientos:** IA-RF-036 a IA-RF-055, en `docs/requerimientos-vsv-ai.md`.

**Parte solo si la sección 02 ya tiene la línea base.**

## Lo que ya se hizo
- Enseñar con frases explícitas («si preguntan X, responde Y», «X significa Y») y corregir («no, me refiero a…»), con confirmación solo en las correcciones.
- Olvidar conversando y desde la pantalla «Lo que sé».
- Lo enseñado no tapa datos reales ni la base con fuente, y avisa si choca. No guarda claves.
- En producción **nadie lo ha usado todavía**: 0 reglas enseñadas, 0 notas y 0 preguntas corregidas.

**Medido el 04-11 (no a ciegas, autocalificado):**

| Qué | Resultado | Meta |
|---|---|---|
| Si no sabe, lo reconoce | 26 de 40 | 95 % |
| Lo enseñado, con otras palabras | **1 de 21** | 90 % |
| Lo enseñado, con las mismas palabras | 5 de 7 | |
| Enseñanzas válidas rechazadas | 3 de 10 | 0 |

## Lo que hay que hacer
1. **Diálogo real.** Hoy, si no sabe, explica la sintaxis y olvida la pregunta. Debe quedar esperando: «¿Quién limpia la oficina?» → «¿Qué debería responder?» → «La señora Rosa, los martes» → muestra lo que entendió → «¿para el equipo o solo para ti?» → guarda y responde.
2. **Reconocer que no sabe.** Hoy 8 de 40 se fueron a una herramienta y 2 a otra respuesta.
3. **No rechazar lo válido.** `_va_a_los_datos` confunde temas sin datos con consultas: rechazó «el pago con cheque», «el dueño de la cuenta de Google» y «el adelanto de sueldo».
4. **Usarlo con las mismas palabras.** `parecido` compara palabras y exige 0,75. «¿Cómo reseteo la impresora?» no alcanza con el origen «la impresora».
5. **Usarlo con otras palabras.** Pedir variantes al enseñar y, si el parecido es parcial, preguntar «¿te refieres a…?». Mídelo.
6. **Corregir sin mentir.** Enseñar otra respuesta sobre lo mismo hoy dice «ya lo sabía» con el dato nuevo y conserva el viejo (`ensenarRegla` con `ON CONFLICT DO NOTHING`, y `_ensenar_regla`). Debe reemplazar o preguntar cuál vale.
7. **Contradicciones entre reglas.** Hoy solo compara contra la base.
8. **Ver lo aprendido conversando**: «¿qué te enseñaron del horario?».

Si necesitas una tabla o columna, muéstrale la migración a Felipe antes.

## Decisión de Felipe
**La meta del 90 % con otras palabras.** Comparar palabras no sabe que «dejo el auto» es «estacionamiento». Recomendación: mantener la meta, hacer los puntos 4 y 5 y medir a ciegas. Si no llega, trae los datos y que elija entre bajar la meta o un modelo local de significado, sin API externa y con más memoria en Railway. No lo agregues por tu cuenta.

## Termina cuando
- Pregunta, confirma, guarda y usa lo aprendido, también con otras palabras.
- Las 50 conversaciones de este tipo del 70 % mejoran, sin empeorar el benchmark.
- Las pruebas fallan sin el arreglo.

No agregues reglas hechas a la medida de las preguntas de las sondas.
