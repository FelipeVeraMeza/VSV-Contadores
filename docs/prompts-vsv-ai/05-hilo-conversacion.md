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

## Lo que hay que hacer
1. **Primero, la empresa implícita (IA-RF-061).** Da una cifra correcta sobre lo equivocado: es el error más peligroso de esta sección.
2. Revisar por qué se pierden los parámetros. `_seguimiento` busca el JSON anterior en los mensajes, y al parecer el orquestador no lo guarda ahí. Compruébalo antes de arreglar.
3. Cambiar de módulo conservando el período (IA-RF-058) y de persona conservando filtros (IA-RF-059).
4. Pronombres (IA-RF-060) y elementos de lo recién mostrado (IA-RF-062).
5. Retomar después de una aclaración (IA-RF-064): «¿De qué cliente?», «de X» debe responder lo original. Hoy esa aclaración no deja nada pendiente.
6. La corrección también responde (IA-RF-065): «no, me refiero a…» hoy solo ofrece guardar.
7. Volver a un tema con sus filtros (IA-RF-063).

Que el hilo sobreviva a un reinicio es IA-RNF-037, de la sección 11.

## Termina cuando
Las 40 conversaciones de seguimiento y las 20 de correcciones del 70 % mejoran, sin empeorar el benchmark, con pruebas que fallan sin el arreglo. El sellado sigue sin abrir.
