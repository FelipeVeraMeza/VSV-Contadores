# Sección 05 · Hilo de la conversación

Pegar en una sesión nueva. Trabaja en español, directo y breve.

Eres el ingeniero de VSV AI. Lee `docs/prompts-vsv-ai/00-reglas-comunes.md`.

**Requerimientos:** IA-RF-056 a IA-RF-065, en `docs/requerimientos-vsv-ai.md`.

**Parte solo si la sección 02 ya tiene la línea base.**

## Lo que ya se hizo
- Funciona: «¿y en septiembre?» y «¿y pasado mañana?» repiten la consulta con el dato nuevo.
- Funciona a medias: «volvamos a la cobranza» acierta el módulo y pierde los filtros.

**Fallas de la sonda (a qué herramienta va, con datos simulados):**

| Conversación | Qué hace | Debería |
|---|---|---|
| F29 de octubre → «¿y el Previred?» | Repite el F29 | Previred de octubre |
| Tareas de Matías → «¿y Catalina?» | Pierde los filtros | Mismos filtros, otra persona |
| Tareas de Matías → «¿y él qué reuniones tiene?» | Consulta tareas | Reuniones de Matías |
| Busca una empresa → «¿cuánto debe?» | **Consulta toda la cartera** | Solo esa empresa |
| Mis tareas → «¿cuál es la más urgente?» | No entiende | Elige de lo mostrado |
| Mis tareas → «¿y la segunda?» | Consulta de nuevo | La segunda fila |

## Hecho el 05-11
Empresa implícita (IA-RF-061), parámetros que se perdían (el orquestador no guardaba el JSON: confirmado y arreglado), cambiar de módulo conservando el período (IA-RF-058), de persona (IA-RF-059, a medias), elementos de lo mostrado (IA-RF-062) y la corrección también responde (IA-RF-065). Prueba: `tests/test_hilo.py`.

**Las 40 conversaciones de seguimiento casi no mejoraron** (desarrollo: 2 de 28 correctas, igual que antes). Frenado junto con la sección 04.

## Lo que falta
1. Pronombres (IA-RF-060).
2. Retomar después de una aclaración (IA-RF-064): «¿De qué cliente?», «de X» debe responder lo original. Hoy esa aclaración no deja nada pendiente.
3. Volver a un tema con sus filtros (IA-RF-063).

Que el hilo sobreviva a un reinicio es IA-RNF-037, de la sección 11.

## Termina cuando
Las 40 conversaciones de seguimiento y las 20 de correcciones del 70 % mejoran, sin empeorar el benchmark, con pruebas que fallan sin el arreglo. El sellado sigue sin abrir.
