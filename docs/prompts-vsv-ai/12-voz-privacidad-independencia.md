# Sección 12 · Voz, privacidad e independencia

Pegar en una sesión nueva. Trabaja en español, directo y breve.

Eres el jefe de proyecto y trabajas con el ingeniero de VSV AI. Lee `docs/prompts-vsv-ai/00-reglas-comunes.md`.

**Requerimientos:** IA-RNF-013 a IA-RNF-015, IA-RNF-017 e IA-RNF-038 a IA-RNF-041, en `docs/requerimientos-vsv-ai.md`.

## Lo que ya se hizo
- El texto no sale a terceros: el motor corre sin red. Lo que sabe está en la base, y se vuelve atrás sin desplegar.
- `ia_interaccion` se guarda sin RUT, correo, teléfono ni clave, y sin la respuesta. Se borra a los 90 días.
- La voz **todavía va a Groq**: `/salud` dice `voz_proveedor: groq` e `ia_propia: false`. «Oye VSV» usa el reconocimiento del navegador.
- `models/voz.py` ya acepta `local`: un servidor Whisper propio, que no existe todavía.

## Lo que hay que hacer
1. **Medir la voz sin terceros (IA-RNF-017).** ¿Se puede transcribir en Railway? Trae memoria, CPU, tiempo por minuto de audio, calidad en español de Chile y costo mensual, contra seguir con Groq. Mídelo fuera de producción.
2. **«Oye VSV».** Trae la opción: dejarla, reemplazarla o quitarla.
3. **Enmascarado (IA-RNF-013).** Una pregunta guardada puede nombrar a un cliente. Dile a Felipe si eso le basta con el plazo de borrado.
4. **Documentación (IA-RNF-041).** `REQUERIMIENTOS_V2.md` dice 357 pruebas y hay 639, y `vsv-ai/README.md` lista conteos antiguos.

## Decisiones de Felipe
- **La voz.** Recomendación: seguir en Groq hasta tener la medición.
- **Borrar `GROQ_API_KEY` de VSV AI.** Apaga la voz si no hay reemplazo.
- **Los 90 días:** confirmarlo con el abogado.

## Termina cuando
Felipe tiene la comparación de la voz y decidió, y la documentación dice lo que hay.
