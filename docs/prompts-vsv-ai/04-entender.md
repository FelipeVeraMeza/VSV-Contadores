# Sección 04 · Entender mejor

Pegar en una sesión nueva. Trabaja en español, directo y breve.

Eres el ingeniero de VSV AI. Lee `docs/prompts-vsv-ai/00-reglas-comunes.md`.

**Requerimientos:** IA-RF-001 a IA-RF-015, en `docs/requerimientos-vsv-ai.md`.

**Parte solo si la sección 02 ya tiene la línea base.**

## Lo que ya se hizo
- Clasificador propio de 39 intenciones, con 3.663 frases únicas. Validación cruzada 83 %, no a ciegas.
- `motor/entender.py` saca fechas, nombres y responsables con reglas. Fechas relativas y año implícito tienen prueba.
- Funcionó en la sonda: «kuanto nos deven este mes», «k tareaz tengo pendientez», «quien esta pato».

## Hecho el 05-11, y frenado
Pregunta no es orden (`T:test_hilo`), aviso de dos preguntas, y palabras que el modelo nunca vio frenan una herramienta dudosa. **A ciegas no mejoró: 39 → 38 correctas de 104. Se aplicó la regla de frenado:** falta que Felipe elija el camino.

## Lo que falta (si Felipe sigue con reglas)
1. ~~Pregunta no es orden (IA-RF-011).~~
2. **Detectar lo que no es de ningún módulo (IA-RF-013).** Hoy 10 de 40 responden otra cosa.
3. **Seguridad que sirva (IA-RF-014).** Hubo preguntas ajenas con 86 % a 100 %. Mide la curva antes de mover `UMBRAL`.
4. **Varias preguntas en una (IA-RF-010).** Responde solo la primera y no avisa. Debe responder todas o decir cuál dejó afuera.
5. **Tipeo con fechas (IA-RF-003).** «reuniones de mañna» pierde la fecha y muestra las próximas sin avisar.
6. **Ambigüedad (IA-RF-009).** «muéstrame eso» debe terminar en una pregunta concreta.
7. **Rangos (IA-RF-005).** TOOL-013 falla por formato. Revisa qué acepta de verdad la API; el benchmark no se toca.
8. **Empresa y período juntos, y nombres (IA-RF-007, IA-RF-008, IA-RF-015).** Están sin medir.
9. **Concepto contra dato propio (IA-RF-012).** No tiene una prueba de pares: escríbela.

Las frases nuevas para el clasificador quedan **pendientes**, sin nombres de clientes. Entran al modelo por la sección 10.

## Regla de frenado
Mide en el 70 %, sin empeorar el benchmark. Compara con el sellado solo en agregado. **Si no se ve mejora a ciegas, frena y dile a Felipe con los datos.** No sigas agregando reglas para casos ya vistos.

## Termina cuando
Hay mejora en el 70 %, el benchmark no empeora, el sellado sigue sin abrir y las pruebas fallan sin el arreglo.
