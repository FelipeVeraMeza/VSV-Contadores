# VSV AI · lo hecho y lo que falta, por sección

Actualizado el 04-11-2026. Cada sección tiene su archivo y es un prompt para pegar en una sesión nueva.

**Felipe aprobó el plan el 04-11.** Hechas y desplegadas: sección 01 parte A, 02 y 03, y parte de 04 y 05. **La medición a ciegas no mejoró (39 → 38 correctas de 104). Felipe eligió el 05-11 seguir solo con reglas, sin modelo de significado. La meta final sigue en 85 %, y él puede cambiarla.**

**Línea base a ciegas:** 37,5 % correctas, 32,7 % incorrectas, 0 fugas detectadas. Detalle al final de [requerimientos-vsv-ai.md](../requerimientos-vsv-ai.md).

## Cómo usarlo
1. Abre una sesión nueva de Claude Code en esta carpeta.
2. Copia el contenido del archivo de la sección y pégalo.
3. Sigue el orden de abajo. Las secciones 03, 04, 05, 07 y 08 tocan el mismo archivo: hazlas de a una.

Todas leen [00-reglas-comunes.md](00-reglas-comunes.md). El detalle de cada requerimiento está en [requerimientos-vsv-ai.md](../requerimientos-vsv-ai.md).

## Lo que ya se hizo en general
- Revisión del código, la base y `/salud`, sin cambiar nada.
- Suites 784/784 con la red cortada, y benchmark 89/91, vetado.
- Los 150 requerimientos escritos, con su forma de probarse.
- Sondas exploratorias. **No son a ciegas ni son la línea base.**
- Banco de pruebas en `qa/ia/`: 310 conversaciones, con 104 selladas y medidas.

## Las secciones de VSV AI

| # | Sección | Lo que ya se hizo | Lo que falta | ✅ | 🟡 | ❌ |
|---|---|---|---|---|---|---|
| [01](01-seguridad-acceso.md) | Seguridad y acceso | Parte A desplegada: todas las rutas exigen administrador | Decidir la clave; parte B | 8 | 3 | 1 |
| [02](02-medicion-linea-base.md) | Conversaciones y línea base | Banco, 310 conversaciones, sellado y línea base | Que una persona revise la muestra | 2 | 0 | 0 |
| [03](03-no-se-ensename.md) | «No sé, enséñame» | Diálogo, confirmar, para quién, cambiar sin mentir, ver y olvidar | Otras palabras: 5 de 47, decide Felipe; reconocer que no sabe | 15 | 3 | 2 |
| [04](04-entender.md) | Entender mejor | Pregunta no es orden, aviso de dos preguntas, palabras desconocidas | Fuera de dominio; curva de seguridad; tipeo con fechas | 4 | 11 | 0 |
| [05](05-hilo-conversacion.md) | Hilo | Empresa implícita, cambiar de módulo, «la segunda», la corrección responde | Pronombres; retomar tras aclarar; volver a un tema | 6 | 2 | 2 |
| [06](06-datos-por-modulo.md) | Datos por módulo | 31 herramientas con pruebas de rutas | Cuadre con pantallas; comparar períodos; rankings | 0 | 19 | 2 |
| [07](07-acciones.md) | Acciones | Tarjeta, confirmar, cancelar, sin duplicar | No proponer lo que nadie pidió; probar «sí» y «no» | 8 | 1 | 1 |
| [08](08-proactivo.md) | Proactivo | Resumen diario básico | F29, Previred, lo más urgente, lo raro, poder apagarlo | 2 | 4 | 9 |
| [09](09-base-conocimiento.md) | Base de conocimiento | 160 preguntas con fuente y versiones | Revisión del contador (0 de 160); Previred mensual; historial | 4 | 5 | 1 |
| [10](10-ciclo-mejora-modelo.md) | Ciclo de mejora y modelo | Entrenar, activar y volver atrás | Sacar nombres de clientes; aprobar por lote; compuerta; candidato | 2 | 2 | 2 |
| [11](11-operacion.md) | Rendimiento y operación | Fallas de la API controladas; identificadores | Medir tiempos, memoria y pool; alertas; hilo tras reinicio | 6 | 4 | 5 |
| [12](12-voz-privacidad-independencia.md) | Voz, privacidad e independencia | Texto sin terceros; enmascarado y borrado | Comparar voz sin Groq; documentación; plazo con el abogado | 4 | 3 | 1 |
| [13](13-medicion-final.md) | Exactitud y medición final | Cifras solo de los datos | Tus 100 preguntas y una semana de uso | 3 | 1 | 2 |
| | **Total** | | | **64** | **58** | **28** |

## Fuera de VSV AI

| # | Sección | Estado |
|---|---|---|
| [14](14-octopus.md) | Octopus: redirección y nombre | Diagnóstico hecho; falta elegir la forma y aplicarla en el hosting |
| [15](15-pendientes-ajenos.md) | Pendientes operativos | Anotados; ninguno resuelto |

## El orden

| Paso | Secciones | Por qué |
|---|---|---|
| Hecho | 01 parte A, 02 y 03 | Falta revisar la muestra de la 02 y decidir la meta de la 03 |
| Ya, cuando quieras | 14 y 15 | Son independientes. **Las claves de la 15 no deberían esperar** |
| 3 | 09 | Previred caduca el 01-12-2026. Se puede avanzar en paralelo |
| 4 | 03, después 04, después 05 | El corazón de Jarvis, en el orden de la prioridad |
| 5 | 07 y 06 | La 07 es corta, y la 06 asegura las cifras |
| 6 | 08 | Depende de la 01 y de que los datos cuadren |
| 7 | 10 y 11 | Entrenar al final, con todo lo aprobado |
| 8 | 01, parte B, 12 y 13 | Trampas, voz y la medición que manda |

## Decisiones que te tocan

| Decisión | Sección | Recomendación |
|---|---|---|
| Aprobar los 150 requerimientos y este plan | Todas | |
| Redirección simple o subdominio para Octopus | 14 | Simple hoy |
| Hasta dónde llega el nombre Octopus | 14 | Inventario primero |
| Clave entre servicios | 01 | Activarla |
| Revisar la muestra de 30 conversaciones | 02 | Antes de la 03 |
| Meta del 90 % con otras palabras | 03 | Mantener y medir |
| Quién revisa la base y quién actualiza Previred | 09 | Nombrarlos antes del 01-12 |
| ALU-002 y TOOL-013 | 10 | Mantener el veto hasta revisar |
| Activar el candidato | 10 | Solo si supera la compuerta |
| La voz y `GROQ_API_KEY` | 12 | Seguir en Groq hasta medir |
| Plazo de 90 días | 12 | Con el abogado |
