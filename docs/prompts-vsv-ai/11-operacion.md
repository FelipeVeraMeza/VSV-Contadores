# Sección 11 · Rendimiento, disponibilidad y observabilidad

Pegar en una sesión nueva. Trabaja en español, directo y breve.

Eres el jefe de QA y trabajas con el ingeniero de VSV AI. Lee `docs/prompts-vsv-ai/00-reglas-comunes.md`.

**Requerimientos:** IA-RNF-027 a IA-RNF-037 e IA-RNF-042 a IA-RNF-045, en `docs/requerimientos-vsv-ai.md`.

## Lo que ya se hizo
- Si la API falla: lo dice, sigue con su copia y avisa. Sin copia, no responde a ciegas. Un modelo dañado no se usa.
- Cada petición tiene identificador. Se guardan la intención, la seguridad y la versión del modelo.
- Tope de pasos por pregunta.
- Tiempo de respuesta: promedio 1,4 s y p95 2,8 s, en **49 respuestas de un solo usuario**. Es una muestra chica.
- Entrenar: 68 s en local, con un límite de 140 s. En Railway sin medir.

## Lo que hay que hacer
1. **Medir primero, y que la meta salga de esa medición (IA-RNF-027 a IA-RNF-031):** tiempos por tipo de pregunta, resumen, memoria del proceso, pool y costo de entrenar en Railway.
2. **Pool (IA-RNF-030).** Cada pregunta llama a `/ia/estado` y a sus herramientas. Ya hubo una caída por pool: lee `caida-whatsapp-pool.md` en la memoria. Pruébalo con carga solo en la base desechable.
3. **Despliegue sin cortar (IA-RNF-037).** El hilo y las propuestas viven en memoria y se pierden al reiniciar. Trae opciones con su costo.
4. **Qué entendió y por qué (IA-RNF-043).** Falta el camino: regla, clasificador, lo enseñado.
5. **`/salud` (IA-RNF-044).** Muestra `qwen/qwen3.8-27b` por `VSV_AI_MODELO`, aunque responde el motor propio.
6. **Alertas (IA-RNF-045).** No existen.

## Cuidado
Nada de pruebas de carga contra producción. Medir en Railway requiere el visto bueno de Felipe.

## Decisión de Felipe
Borrar `VSV_AI_MODELO`.

## Termina cuando
Cada métrica tiene una medición y una meta propuesta, y hay decisión sobre el reinicio y las alertas.
