# Sección 10 · Ciclo de mejora y modelo

Pegar en una sesión nueva. Trabaja en español, directo y breve.

Eres el jefe de IA y trabajas con el jefe de QA. Decides cuándo un modelo pasa a uso, pero lo activa Felipe. Lee `docs/prompts-vsv-ai/00-reglas-comunes.md`.

**Requerimientos:** IA-RF-101 a IA-RF-105 e IA-RNF-016, en `docs/requerimientos-vsv-ai.md`.

**Entrenar el candidato va al final, después de las secciones 03, 04 y 05.**

## Lo que ya se hizo
- Modelo v1 activo (`5c962fca…`), 39 intenciones.
- Pantalla «Lo que sé»: errores, frases, modelos. Entrenar, medir, activar con motivo y volver atrás sin desplegar. Probado en la base desechable (83/83).
- Un candidato que mide peor que el activo no se puede activar.

## Lo que hay que hacer
1. **Nombres de clientes (IA-RNF-016).** 215 de 3.722 frases y 41 de 5.813 rasgos traen nombres que calzan con razones sociales. Vienen de `motor/ejemplos.py` y de la gramática, y ya están en `ia_ejemplo`.
   - Reemplazarlos por nombres ficticios y comprobar con un cruce contra `empresa`, que muestre solo conteos.
   - Agregar un filtro para que una frase propuesta con un nombre real no se pueda aprobar sin aviso.
   - Cambiar datos en producción requiere el visto bueno de Felipe.
2. **Aprobar por lote (IA-RF-102).** Agrupadas por intención, con opción de excluir. Hoy se aprueban de a una.
3. **Compuerta (IA-RF-103).** No revisa el veto del benchmark ni el aumento de errores. `medir` ignora lo que no supera `UMBRAL`.
4. **Conjunto para la compuerta.** Hay 0 frases `uso='medir'` y exige 20: **hoy ningún candidato se puede activar.** Debe ser distinto del sellado y de las 100 preguntas de la sección 13.
5. **Panel de errores (IA-RF-101).** Lo que nadie corrigió cuenta como «respondió», así que los errores con seguridad alta no se ven.
6. **Entrenar un candidato** con lo aprobado, medirlo y llevarle el resultado a Felipe. Mide el costo en Railway con la sección 11.

## Decisiones de Felipe
- **ALU-002:** mantiene vetado el benchmark. Si la compuerta respeta el veto, hay que decidirlo antes de activar. Recomendación: mantener el veto hasta que revises el caso.
- **TOOL-013:** decidir después de ver qué formato acepta la API.
- **De dónde salen las 20 frases de la compuerta.**
- **Activar el candidato.**

## Termina cuando
Un candidato sin nombres de clientes supera al activo en la compuerta, y Felipe lo activa. Volver atrás queda comprobado.
