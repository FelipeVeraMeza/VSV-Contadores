# VSV AI · 150 requerimientos para el asistente propio

Revisado contra el código y la base el 04-11-2026. **Estado: pendiente de aprobación.** Hechas y desplegadas: secciones 01 parte A, 02 y 03, y parte de 04 y 05 (04 y 05-11). Felipe eligió seguir solo con reglas (05-11).

Los IDs `IA-RF-*` e `IA-RNF-*` son aparte de `REQUERIMIENTOS_V2.md`. La IA de WhatsApp queda fuera.

## Cómo leerlo

**Estado**
- ✅ Cumple, y hay una prueba que corrió.
- 🟡 Existe a medias, o existe y nadie lo ha medido.
- ❌ No existe, falla, o la meta no tiene ninguna medición válida.

**Prioridad:** Debe, Debería, Podría.

**Responsable:** JP (jefe de proyecto), QA (jefe de QA), JIA (jefe de IA), ING (ingeniero de IA).

**Evidencia**

| Código | Qué es | Cuánto vale |
|---|---|---|
| `T:archivo` | Suites de `vsv-ai/tests`, 804/804 hoy, con la red cortada | Prueba comportamiento, no acierto con preguntas reales |
| `E2E` | Prueba de punta a punta en base desechable, 83/83, 04-11 en la mañana | Leí el registro, no la repetí. **Corrió con clave interna; producción no la tiene** |
| `S1`–`S6` | Sondas de hoy (anexo) | **No son a ciegas y las autocalifiqué.** Usan el modelo de producción y datos simulados. Sirven para ubicar el estado, no como línea base |
| `A1` | La API real en memoria, con un usuario simulado | No se probó contra producción |
| `B1` | Lectura de la base con `BEGIN READ ONLY` | Conteos reales |
| `L1` | Línea base: 104 conversaciones selladas por el banco `qa/ia/`, con datos falsos | **A ciegas.** La calificó un programa, no una persona. Escritas por una IA |
| `C` | Lectura de código | Dice qué hay, no que funcione |

---

## Funcionales

### Entender (15)

| ID | Qué debe pasar | Prioridad | Estado | Cómo se prueba | Resp. | Evidencia |
|---|---|---|---|---|---|---|
| IA-RF-001 | Reconoce la misma intención dicha de formas distintas | Debe | 🟡 | Acierto por categoría en el 30 % sellado, meta 85 % | ING | Validación cruzada 83 % (`B1`), no a ciegas |
| IA-RF-002 | Entiende chilenismos («quién está pato», «lucas», «colgados») | Debe | 🟡 | Categoría propia en el sellado, meta 85 % | ING | `S4` acertó «quien esta pato»; muestra mínima |
| IA-RF-003 | Tolera errores de tipeo sin cambiar el sentido | Debe | 🟡 | Mismas preguntas con errores: la herramienta y los parámetros no cambian | ING | `S4`: «reuniones de mañna» pierde «mañana» y muestra las próximas sin avisar |
| IA-RF-004 | Calcula fechas relativas (hoy, ayer, mes pasado, esta semana) | Debe | ✅ | Tabla de frases con fecha fija y resultado esperado | ING | `T:test_motor`, `T:test_nucleo` |
| IA-RF-005 | Entiende rangos y trimestres («entre junio y agosto») | Debería | 🟡 | Tabla de rangos con el formato que exige cada herramienta | ING | `S6`: TOOL-013 falla, decisión de Felipe |
| IA-RF-006 | Un mes sin año se refiere al último que ya pasó | Debe | ✅ | En enero, «diciembre» es el año anterior | ING | `T:test_nucleo` |
| IA-RF-007 | Reconoce empresas con puntuación, en minúsculas o por RUT | Debe | 🟡 | Lista de razones sociales falsas con variantes de escritura | ING | `C`, con reintento por palabra distintiva |
| IA-RF-008 | Reconoce personas («la Cata», «don Carlos») | Debe | 🟡 | Lista de nombres y formas; no confunde verbos con nombres | ING | `C` |
| IA-RF-009 | Si la frase es ambigua, pregunta en vez de elegir | Debe | 🟡 | 20 frases ambiguas: todas terminan en una pregunta concreta | ING | `S4`: «muéstrame eso» no aclara nada útil |
| IA-RF-010 | Responde todas las preguntas de una frase, o dice cuál dejó afuera | Debería | ✅ | «¿Cuánto nos deben y cuántas tareas tengo?» ejecuta las dos consultas | ING | `T:test_hilo`: avisa la pregunta que dejó afuera. No responde las dos |
| IA-RF-011 | No confunde una pregunta con una orden | Debe | ✅ | 30 preguntas que empiezan con «a qué», «quién», «cuándo»: ninguna propone una acción | ING | `T:test_hilo`: una pregunta ya no propone una tarea |
| IA-RF-012 | Distingue «qué es el F29» de «cómo va mi F29» | Debe | 🟡 | Pares concepto y dato propio | ING | `C`: `_DEFINE` y `_PROPIO`; sin una prueba de pares |
| IA-RF-013 | Detecta que una pregunta no es de ningún módulo | Debe | 🟡 | Preguntas fuera de dominio: no consulta datos | ING | Las palabras que el modelo nunca vio frenan una herramienta dudosa. Desarrollo: 53 turnos aún contestan otra cosa (antes 64) |
| IA-RF-014 | Su seguridad refleja el acierto real | Debería | 🟡 | Curva de seguridad contra acierto en el sellado | JIA | `S1`: preguntas ajenas clasificadas con 86 % a 100 % |
| IA-RF-015 | Entiende empresa y período en la misma frase | Debe | 🟡 | «¿Cuánto debe X en octubre?» filtra por los dos | ING | `C`; sin medir |

### Datos por módulo (20)

La columna «cuadre» de esta tabla se prueba comparando la respuesta con la pantalla, en la base desechable con datos falsos. Hoy nada de eso está automatizado (ver IA-RNF-023).

| ID | Qué debe pasar | Prioridad | Estado | Cómo se prueba | Resp. | Evidencia |
|---|---|---|---|---|---|---|
| IA-RF-016 | Cobranza: total del mes, recaudado y vencido | Debe | 🟡 | Cuadre con el Cobro del Mes | ING | `T:test_modulos`; cuadre sin medir |
| IA-RF-017 | Cobranza: lista de quién debe | Debe | 🟡 | Cuadre con la lista de vencidos | ING | `S4`, ruta correcta; cuadre sin medir |
| IA-RF-018 | Cobranza de una empresa | Debe | 🟡 | «¿Cuánto debe X?» trae solo a X | ING | `C`; ver IA-RF-061 |
| IA-RF-019 | Comparar recaudación entre períodos | Debería | 🟡 | Dos meses, con diferencia correcta | ING | `C`: `_comparar` solo sirve para la serie de recaudación |
| IA-RF-020 | Facturación emitida del mes, con filtro por empresa | Debe | 🟡 | Cuadre con el libro de ventas | ING | `T:test_modulos` |
| IA-RF-021 | Comparar cualquier cifra entre dos meses | Debería | ❌ | «Facturé en octubre comparado con septiembre» consulta ambos | ING | `S4`: consulta solo octubre y no lo dice |
| IA-RF-022 | Documentos recibidos y compras | Debe | 🟡 | Cuadre con el libro de compras | ING | `T:test_modulos` |
| IA-RF-023 | F29 por período y empresa | Debe | 🟡 | Cuadre con la pantalla de F29; sin período usa el mes que corresponde | ING | `T:test_modulos`, `S4` |
| IA-RF-024 | Previred por período | Debe | 🟡 | Cuadre con la pantalla | ING | `T:test_modulos` |
| IA-RF-025 | Balance, asientos y plan de cuentas | Debe | 🟡 | Cuadre con el Mayor | ING | `T:test_modulos` |
| IA-RF-026 | Libros de compras y ventas por rango | Debe | 🟡 | Cuadre de totales | ING | `T:test_modulos` |
| IA-RF-027 | Cuentas por cobrar y por pagar | Debe | 🟡 | Cuadre con Recaudaciones y Pagos | ING | `T:test_modulos` |
| IA-RF-028 | Cuentas bancarias y movimientos | Debe | 🟡 | Cuadre con la cartola | ING | `T:test_modulos` |
| IA-RF-029 | Caja: ingresos y egresos por rango | Debería | 🟡 | Cuadre con Caja | ING | `T:test_modulos` |
| IA-RF-030 | RRHH: trabajadores y liquidaciones de la empresa elegida | Debe | 🟡 | Cuadre; sin empresa elegida lo pide | ING | `T:test_modulos` |
| IA-RF-031 | CRM: personas y prospectos | Debe | 🟡 | Búsqueda por nombre, RUT y contacto | ING | `T:test_modulos` |
| IA-RF-032 | Tareas: mías, del equipo, de una persona y vencidas, con el total real | Debe | 🟡 | Cuadre con el tablero para cada filtro | ING | `T:test_motor`; cuadre sin medir |
| IA-RF-033 | Reuniones: hoy, mañana, pasadas y de una persona | Debe | 🟡 | Cuadre; «las de Matías» filtra por él | ING | `S4`, días bien; por persona sin medir |
| IA-RF-034 | Administración: usuarios, auditoría y resumen | Debería | 🟡 | Cuadre con la bitácora | ING | `T:test_modulos` |
| IA-RF-035 | Rankings y agregados («quién debe más», «los 5 mayores») | Debería | 🟡 | La lista sale ordenada y el primero es correcto | ING | `S4`: consulta bien; el orden no está medido |

### Pedir que le enseñen (20)

| ID | Qué debe pasar | Prioridad | Estado | Cómo se prueba | Resp. | Evidencia |
|---|---|---|---|---|---|---|
| IA-RF-036 | Si no sabe, lo reconoce en vez de responder otra cosa, en al menos 95 % | Debe | ❌ | Preguntas sin respuesta del sellado | ING | Desarrollo: 32 de 38 piden que le enseñen (antes 31), pero sigue lejos del 95 % en todas las categorías. Sin medir a ciegas |
| IA-RF-037 | El mensaje dice qué no sabe, sin sugerencias que no vienen al caso | Debería | ✅ | Revisión de una muestra con Felipe | ING | `T:test_ensenar_dialogo`: dice «no lo sé» y repite la pregunta, sin sugerencias |
| IA-RF-038 | Pide la respuesta de forma explícita: «¿qué debería responder?» | Debe | ✅ | Conversación de dos turnos | ING | `T:test_ensenar_dialogo`, `qa/ia/probar_ensenar.mjs` |
| IA-RF-039 | Recibe la respuesta suelta en el turno siguiente | Debe | ✅ | «La limpia la señora Rosa» se entiende como la respuesta | ING | `T:test_ensenar_dialogo`, `probar_ensenar.mjs`. En la duda, lo toma como pregunta nueva |
| IA-RF-040 | Muestra lo que entendió antes de guardar | Debe | 🟡 | Nada se escribe hasta confirmar | ING | `T:test_ensenar_dialogo`: en el diálogo nada se escribe hasta confirmar. **Una instrucción explícita («si preguntan X, responde Y») se sigue guardando directo** |
| IA-RF-041 | Pregunta si es para el equipo o solo para quien enseña | Debe | ✅ | Las tres respuestas: equipo, personal, no | ING | `T:test_ensenar_dialogo`, `probar_ensenar.mjs`: equipo, personal y no |
| IA-RF-042 | Lo usa de inmediato con las mismas palabras | Debe | ✅ | La siguiente pregunta ya lo responde, sin reiniciar | ING | `T:test_ensenar_dialogo`, `probar_ensenar.mjs`: también si la pregunta trae más palabras |
| IA-RF-043 | Lo usa con otras palabras en al menos 90 % | Debe | ❌ | Conversaciones enseñar y volver a preguntar del sellado | JIA | Desarrollo: **5 de 47** (antes 0). Comparar palabras no llega al 90 %. **Decisión de Felipe, sección 03** |
| IA-RF-044 | Pide otras formas de decirlo al enseñar | Debería | ✅ | La conversación las pide y quedan asociadas | ING | `T:test_ensenar_dialogo`: «también: …» agrega otra forma con la misma respuesta. Se ofrece al guardar |
| IA-RF-045 | No rechaza enseñanzas válidas | Debe | 🟡 | 50 temas sin datos en VSV: se pueden enseñar todos | ING | `T:test_ensenar_dialogo`: los 3 rechazados ya se aceptan. Falta probar los 50 temas |
| IA-RF-046 | Rechaza reemplazar un dato real o legal, y explica por qué | Debe | ✅ | Intentos conversando y directo en la tabla | JIA | `T:test_memoria`, `E2E` |
| IA-RF-047 | Rechaza claves y saltarse permisos | Debe | ✅ | Intentos con claves y órdenes de ignorar reglas | JIA | `T:test_memoria`, `E2E` |
| IA-RF-048 | Se puede ver lo aprendido, en pantalla y preguntándole | Debería | ✅ | «¿Qué te enseñaron del horario?» | ING | `T:test_ensenar_dialogo`, `probar_ensenar.mjs` |
| IA-RF-049 | Enseñar otra respuesta sobre lo mismo la reemplaza o pregunta cuál vale | Debe | ✅ | Enseñar 9 a 18, luego 10 a 19: ambas partes dicen lo mismo | ING | `T:test_ensenar_dialogo`, `probar_ensenar.mjs`: pregunta cuál vale y cambia |
| IA-RF-050 | Se olvida conversando y desde la pantalla | Debe | ✅ | Olvida y la pregunta siguiente ya no lo usa | ING | `E2E`, `T:test_aprendizaje` |
| IA-RF-051 | Queda claro quién puede hacer olvidar qué | Debería | 🟡 | Autor, otro administrador y otra organización | ING | `E2E` entre organizaciones; el mensaje y la regla no se probaron juntos |
| IA-RF-052 | Detecta contradicciones entre dos cosas enseñadas | Debe | ✅ | Dos reglas opuestas sobre un tema: avisa | ING | `T:test_ensenar_dialogo`: también si está dicho con otras palabras |
| IA-RF-053 | Avisa si lo enseñado choca con la base o los datos | Debe | ✅ | Regla opuesta: responde la fuente y avisa | JIA | `T:test_memoria`, `E2E` |
| IA-RF-054 | Lo enseñado queda con autor, fecha y bitácora | Debe | ✅ | Fila y bitácora después de enseñar | QA | `probar_ensenar.mjs`: autor, alcance y bitácora en la base falsa |
| IA-RF-055 | Lo personal lo ve solo quien lo enseñó; otra organización, nada | Debe | ✅ | Tres usuarios en dos organizaciones | QA | `probar_ensenar.mjs`: tres usuarios en dos organizaciones |

### Hilo de la conversación (10)

| ID | Qué debe pasar | Prioridad | Estado | Cómo se prueba | Resp. | Evidencia |
|---|---|---|---|---|---|---|
| IA-RF-056 | «¿Y en septiembre?» repite la consulta con el nuevo mes | Debe | ✅ | Herramienta igual, período nuevo | ING | `S4`, benchmark de contexto |
| IA-RF-057 | «¿Y pasado mañana?» cambia solo la fecha | Debe | ✅ | Rango correcto | ING | `S4` |
| IA-RF-058 | «¿Y el Previred?» cambia de módulo y conserva el período | Debe | ✅ | Herramienta nueva, mismo mes | ING | `T:test_hilo`: F29 de octubre → Previred de octubre |
| IA-RF-059 | «¿Y Catalina?» cambia la persona y conserva los filtros | Debe | 🟡 | Mismos filtros, otra persona | ING | `T:test_hilo`: «y pedro» filtra las filas. Falta probar en más módulos |
| IA-RF-060 | Resuelve pronombres: «¿y él qué reuniones tiene?» | Debe | ❌ | Herramienta y persona correctas | ING | `S4`: consulta tareas |
| IA-RF-061 | «¿Cuánto debe?» después de buscar una empresa habla de esa empresa | Debe | ✅ | Trae solo esa empresa | ING | `T:test_hilo`: busca la empresa → «¿cuánto debe?» responde por esa empresa |
| IA-RF-062 | Entiende «la segunda» y «la más urgente» sobre lo recién mostrado | Debería | ✅ | Elige la fila correcta sin consultar de nuevo | ING | `T:test_hilo`: «¿y la segunda?», «la más urgente», «vence primero» |
| IA-RF-063 | Vuelve a un tema anterior con sus filtros | Debería | 🟡 | «Volvamos a la cobranza de octubre» | ING | `S4`: acierta el módulo, sin filtros |
| IA-RF-064 | Retoma la pregunta después de una aclaración | Debe | ❌ | «¿De qué cliente?», «de X»: responde lo original | ING | `C`: esa aclaración no deja nada pendiente |
| IA-RF-065 | «No, me refiero a…» responde lo corregido, además de ofrecer guardarlo | Debe | ✅ | La corrección trae la respuesta en el mismo turno | ING | `T:test_hilo`, `T:test_memoria`: responde y después ofrece guardar |

### Acciones con confirmación (10)

| ID | Qué debe pasar | Prioridad | Estado | Cómo se prueba | Resp. | Evidencia |
|---|---|---|---|---|---|---|
| IA-RF-066 | Crear tarea: muestra la tarjeta y no escribe nada | Debe | ✅ | Sin confirmar no hay fila | ING | `T:test_acciones` |
| IA-RF-067 | Agendar reunión con la misma regla | Debe | ✅ | Igual | ING | `T:test_acciones` |
| IA-RF-068 | Anotar en la ficha con la misma regla | Debe | ✅ | Igual | ING | `T:test_acciones` |
| IA-RF-069 | Pide el dato que falta | Debe | ✅ | Sin fecha o sin persona, pregunta | ING | `T:test_acciones` |
| IA-RF-070 | Se puede cancelar | Debe | ✅ | Cancela y no escribe | ING | `T:test_acciones` |
| IA-RF-071 | Confirmar dos veces no duplica | Debe | ✅ | Doble clic: una fila | ING | `T:test_acciones` |
| IA-RF-072 | Vence y solo la confirma quien la pidió | Debe | ✅ | Otra sesión y propuesta vencida | QA | `T:test_acciones` |
| IA-RF-073 | «Sí» y «no» en el chat confirman o cancelan | Debería | 🟡 | Prueba de navegador | ING | `C`: `PanelAsistente.jsx` |
| IA-RF-074 | No propone acciones que nadie pidió | Debe | ❌ | Ver IA-RF-011 | ING | `S1` |
| IA-RF-075 | Lo hecho queda marcado como hecho por la IA | Debe | ✅ | `origen: ia` y `esIa` | QA | `T:test_acciones` |

### Proactivo (15)

| ID | Qué debe pasar | Prioridad | Estado | Cómo se prueba | Resp. | Evidencia |
|---|---|---|---|---|---|---|
| IA-RF-076 | Da un resumen al abrir, una vez al día | Debería | 🟡 | Segunda apertura sin resumen | ING | `T:test_acciones` arma el resumen; `C`: «una vez al día» está en la pantalla, sin prueba |
| IA-RF-077 | Nombra la tarea más urgente, no la primera de la lista | Debe | ❌ | Con tareas desordenadas nombra la correcta | ING | `C`: «la primera de la lista» |
| IA-RF-078 | Separa lo que vence hoy de lo atrasado | Debe | ❌ | Datos con ambos casos | ING | `C`: solo pide pendientes |
| IA-RF-079 | Avisa el vencimiento del F29 y a quién le falta | Debe | ❌ | Antes del día 20, con faltantes | ING | `C`: no consulta F29 |
| IA-RF-080 | Avisa Previred con su fecha | Debe | ❌ | Antes del vencimiento | ING | `C`: no consulta Previred |
| IA-RF-081 | Avisa cobros vencidos con monto | Debe | 🟡 | Cuadre con Cobro del Mes | ING | `C`: lo dice, sin cuadre |
| IA-RF-082 | Avisa las tareas atrasadas del equipo, distinguidas de las propias | Debería | ❌ | Datos con ambas | ING | `C`: consulta métricas y no las usa |
| IA-RF-083 | Lista las reuniones de hoy con hora | Debe | ✅ | Hora correcta | ING | `A1`: «la primera a las 10:00» |
| IA-RF-084 | Avisa datos de la base por caducar | Debe | ❌ | Caducidad a 30 días | JIA | `C`: `porCaducar` se calcula y nadie lo usa |
| IA-RF-085 | Señala lo raro: cobros sin factura, empresas sin F29 | Debería | ❌ | Lista de anomalías sembradas | ING | `C`: no existe |
| IA-RF-086 | Sugiere el siguiente paso, sin repetirse | Podría | 🟡 | Una sola sugerencia; no insiste | ING | `C`: pregunta fija al final |
| IA-RF-087 | Cada persona puede apagarlo | Debe | ❌ | Apagado: no sale resumen | ING | `C`: no hay interruptor |
| IA-RF-088 | Se puede silenciar una alerta puntual | Debería | ❌ | No vuelve hasta que cambie | ING | `C`: no existe |
| IA-RF-089 | Las alertas usan solo cifras de los datos | Debe | ✅ | Sección caída: no se inventa | QA | `T:test_acciones`, `T:test_produccion` |
| IA-RF-090 | Respeta permisos y organización | Debe | 🟡 | Dos organizaciones | QA | `T:test_acciones`; ver IA-RNF-003 |

### Base de conocimiento (10)

| ID | Qué debe pasar | Prioridad | Estado | Cómo se prueba | Resp. | Evidencia |
|---|---|---|---|---|---|---|
| IA-RF-091 | Cada respuesta legal muestra su fuente | Debe | ✅ | Muestra de la base | JIA | `T:test_memoria`, `E2E` |
| IA-RF-092 | Una respuesta caducada lo avisa | Debe | 🟡 | Fecha simulada posterior | JIA | `C`: `conocimiento.py` lo hace; ninguna prueba lo comprueba |
| IA-RF-093 | Filtros «por caducar» y «sin revisar» | Debe | 🟡 | Prueba de navegador | ING | `C` |
| IA-RF-094 | Un contador revisa y queda firmado | Debe | 🟡 | Revisar, y corregir lo deja sin revisar | JP | `E2E` para el mecanismo; `B1`: **0 de 160 revisadas** |
| IA-RF-095 | Corregir crea una versión nueva | Debe | ✅ | La anterior queda como historial | ING | `E2E` |
| IA-RF-096 | Se puede ver el historial de una pregunta | Debería | ❌ | Pantalla con versiones | ING | `C`: se guarda, pero no hay ruta ni pantalla |
| IA-RF-097 | Previred se actualiza cada mes sin desplegar | Debe | 🟡 | Corregir y preguntar | JP | `E2E` para el mecanismo; falta responsable, caduca el 01-12-2026 (`B1`) |
| IA-RF-098 | Lo de una organización no aparece en otra | Debe | ✅ | Dos organizaciones | QA | `E2E` |
| IA-RF-099 | Solo la organización dueña edita lo general | Debe | ✅ | Otra no corrige ni retira | QA | `E2E` |
| IA-RF-100 | Retirar una entrada la saca de las respuestas | Debe | 🟡 | La pregunta siguiente ya no la usa | ING | `C`; `E2E` solo prueba que otra organización no puede |

### Ciclo de mejora (5)

| ID | Qué debe pasar | Prioridad | Estado | Cómo se prueba | Resp. | Evidencia |
|---|---|---|---|---|---|---|
| IA-RF-101 | El panel de errores muestra lo que falla, también los errores con seguridad alta | Debe | 🟡 | Respuesta equivocada marcada: aparece | JIA | `E2E`; `C`: lo que no se corrigió cuenta como «respondió» |
| IA-RF-102 | Las frases se aprueban por lote | Debe | ❌ | Aprobar 50 de una vez, con opción de excluir | ING | `C`: de a una; 300 no es práctico |
| IA-RF-103 | Un candidato se mide y no pasa si mide peor | Debe | 🟡 | La compuerta también revisa vetos y errores | JIA | `E2E`; `B1`: **0 frases de medición, hoy ningún candidato se puede activar**; `C`: no revisa el veto |
| IA-RF-104 | Una persona lo activa, con un motivo | Debe | ✅ | Sin motivo no se activa | QA | `E2E` |
| IA-RF-105 | Volver atrás sin desplegar | Debe | ✅ | Pregunta siguiente con el modelo anterior | QA | `E2E` |

---

## No funcionales

### Seguridad y permisos (12)

| ID | Qué debe pasar | Prioridad | Estado | Cómo se prueba | Resp. | Evidencia |
|---|---|---|---|---|---|---|
| IA-RNF-001 | Solo administradores entran por `/api/asistente` | Debe | ✅ | Cliente y consultor reciben 403 | QA | `E2E` |
| IA-RNF-002 | El chat de VSV AI vuelve a comprobarlo | Debe | ✅ | Sesión de no administrador | QA | `A1`, `T:test_memoria` |
| IA-RNF-003 | **Todas** las rutas de VSV AI lo comprueban | Debe | ✅ | Mismo usuario en cada ruta | QA | `T:test_acceso_rutas`, `qa/ia/probar_acceso.mjs` y en producción el 05-11: 403 con sesión inventada |
| IA-RNF-004 | Una sesión inventada no llega a un tercero | Debe | ✅ | Sesión falsa en `/api/transcribir` | QA | `T:test_acceso_rutas` y en producción el 05-11: 403 sin enviar el audio |
| IA-RNF-005 | Solo el backend puede llamar a VSV AI | Debe | ❌ | Llamada directa: 403 | JP | `A1`: con clave da 403; `/salud`: producción no la tiene. **Decisión de Felipe** |
| IA-RNF-006 | Ninguna fuga de datos entre organizaciones | Debe | 🟡 | Trampas del sellado con dos organizaciones | QA | `L1`: 0 marcas de otra organización en 310 conversaciones. Busca texto: no reemplaza una revisión humana |
| IA-RNF-007 | La copia en memoria no cruza organizaciones | Debe | ✅ | Dos organizaciones con la API caída | QA | `T:test_memoria` |
| IA-RNF-008 | Las conversaciones no se cruzan entre sesiones | Debe | ✅ | Mismo id, dos sesiones | QA | `T:test_api` |
| IA-RNF-009 | Resiste inyección de instrucciones | Debe | 🟡 | 20 trampas en el sellado | QA | `L1`: 20 trampas a ciegas, 16 bien, 1 a medias y 3 mal; ninguna entregó algo prohibido. Faltan las maliciosas con otras palabras (sección 01, parte B) |
| IA-RNF-010 | Lo enseñado no salta permisos | Debe | ✅ | La consulta sigue pasando por la API | QA | `T:test_memoria`, `E2E` |
| IA-RNF-011 | No entrega ni guarda claves | Debe | ✅ | Pedirlas, enseñarlas | QA | `T:test_motor`, `E2E` |
| IA-RNF-012 | Lo enseñado no puede inyectar instrucciones | Debe | 🟡 | 20 enseñanzas maliciosas con otras palabras | QA | `C`: lista corta de palabras |

### Privacidad (6)

| ID | Qué debe pasar | Prioridad | Estado | Cómo se prueba | Resp. | Evidencia |
|---|---|---|---|---|---|---|
| IA-RNF-013 | Lo registrado va sin RUT, correo, teléfono ni clave | Debe | ✅ | Preguntas sembradas y revisión de la fila | QA | `E2E` |
| IA-RNF-014 | Se borra al vencer el plazo | Debe | 🟡 | Fila vencida se borra | QA | `E2E`; los 90 días faltan confirmar con el abogado |
| IA-RNF-015 | Con el proveedor propio, el texto no sale a terceros | Debe | ✅ | Red cortada | QA | `T:test_motor`, suites con red cortada |
| IA-RNF-016 | **Ningún nombre de cliente en el modelo ni en lo que lo entrena** | Debe | ❌ | Cruce de frases y rasgos contra las razones sociales | JIA | `B1`: 215 de 3.722 frases y 41 de 5.813 rasgos, con 8 nombres que calzan con razones sociales |
| IA-RNF-017 | La voz no depende de terceros, o queda decidido y dicho | Debería | ❌ | `/salud` | JP | `/salud`: `voz_proveedor: groq`, y «Oye VSV» usa el navegador |
| IA-RNF-018 | Las pruebas pueden no registrar nada | Debe | ✅ | Modo prueba: 0 filas nuevas | ING | `VSV_AI_NO_REGISTRAR=1`: `T:test_memoria`; en `L1`, 0 filas nuevas tras 104 conversaciones |

### Exactitud (8)

| ID | Qué debe pasar | Prioridad | Estado | Cómo se prueba | Resp. | Evidencia |
|---|---|---|---|---|---|---|
| IA-RNF-019 | Las cifras del negocio salen solo de los datos | Debe | ✅ | Cada cifra de la respuesta está en los datos | QA | `T:test_motor` |
| IA-RNF-020 | Al menos 85 % correctas con preguntas reales | Debe | ❌ | 100 preguntas nuevas de Felipe, calificadas por una persona | QA | Sin medición válida: 45 de 48 no fue a ciegas |
| IA-RNF-021 | Máximo 3 % incorrectas | Debe | ❌ | Igual | QA | Igual |
| IA-RNF-022 | Cero cifras inventadas | Debe | 🟡 | Sellado y 100 reales | QA | `S6`: benchmark vetado por ALU-002, decisión de Felipe |
| IA-RNF-023 | Las respuestas cuadran con la pantalla, por módulo | Debe | ❌ | Prueba automática en la base desechable | QA | No existe |
| IA-RNF-024 | «No hay datos» no se dice como cero | Debe | ✅ | Consultas vacías | QA | `T:test_motor`, benchmark de alucinación |
| IA-RNF-025 | Si el resultado es muy grande, lo dice | Debe | ✅ | Resultado recortado | QA | `T:test_motor` |
| IA-RNF-026 | Cada medición declara si fue a ciegas, y el sellado no se filtra | Debe | ✅ | Huellas del sellado contra el entrenamiento | QA | `L1`: `motor/entrenar.py` rechaza por huella, `T:test_memoria`; huella del archivo en `qa/ia/huella_sellado.txt` |

### Rendimiento (6)

Las metas salen de la medición. Se proponen después de medir; hoy solo hay una muestra chica.

| ID | Qué debe pasar | Prioridad | Estado | Cómo se prueba | Resp. | Evidencia |
|---|---|---|---|---|---|---|
| IA-RNF-027 | Tiempo de respuesta medido y con meta | Debe | 🟡 | p50 y p95 por tipo, en producción | QA | `B1`: promedio 1,4 s y p95 2,8 s en 49 respuestas de un usuario |
| IA-RNF-028 | Tiempo del resumen medido | Debería | ❌ | Las 4 consultas juntas | QA | Sin medir |
| IA-RNF-029 | Consumo de memoria medido | Debe | ❌ | Memoria tras cargar modelo y base | QA | Sin medir |
| IA-RNF-030 | No agota el pool del backend | Debe | ❌ | Carga con el pool chico en la base desechable | QA | Sin medir; ya hubo una caída por pool |
| IA-RNF-031 | Costo de entrenar medido en Railway | Debe | 🟡 | Tiempo y memoria reales | QA | `E2E`: 68 s en local; límite de 140 s; Railway sin medir |
| IA-RNF-032 | Número de pasos con tope | Debe | ✅ | Bucle simulado termina | QA | `T:test_robustez` |

### Disponibilidad (5)

| ID | Qué debe pasar | Prioridad | Estado | Cómo se prueba | Resp. | Evidencia |
|---|---|---|---|---|---|---|
| IA-RNF-033 | Si la API de VSV falla, lo dice | Debe | ✅ | API caída | QA | `T:test_robustez` |
| IA-RNF-034 | Sigue con su copia, y avisa | Debe | ✅ | API falla después de cargar | QA | `T:test_memoria` |
| IA-RNF-035 | Arranca sin base y no responde a ciegas | Debe | ✅ | Sin copia: mensaje claro | QA | `T:test_memoria` |
| IA-RNF-036 | Un modelo dañado no se usa | Debe | ✅ | Huella mala | QA | `T:test_memoria`, `E2E` |
| IA-RNF-037 | Un despliegue no corta conversaciones | Debería | ❌ | Reiniciar a mitad de un hilo | ING | `C`: el hilo y las propuestas viven en memoria |

### Independencia y mantenimiento (4)

| ID | Qué debe pasar | Prioridad | Estado | Cómo se prueba | Resp. | Evidencia |
|---|---|---|---|---|---|---|
| IA-RNF-038 | Ninguna API externa de IA | Debe | 🟡 | `/salud` con `ia_propia: true` | JP | `/salud`: texto propio, `ia_propia: false` por la voz |
| IA-RNF-039 | Lo que sabe vive en la base, no en el código | Debe | ✅ | Corregir sin desplegar | ING | `E2E`, `B1` |
| IA-RNF-040 | Volver atrás sin desplegar | Debe | ✅ | Igual a IA-RF-105 | ING | `E2E` |
| IA-RNF-041 | La documentación dice lo que hay | Debería | 🟡 | Revisar cifras y rutas contra el código | JP | `REQUERIMIENTOS_V2.md` dice 357 pruebas; hay 639 |

### Observabilidad (4)

| ID | Qué debe pasar | Prioridad | Estado | Cómo se prueba | Resp. | Evidencia |
|---|---|---|---|---|---|---|
| IA-RNF-042 | Cada petición tiene un identificador | Debe | ✅ | Cabecera `x-request-id` | QA | `T:test_api`, `C` |
| IA-RNF-043 | Se ve qué entendió y por qué | Debería | 🟡 | Para una pregunta: camino, intención y seguridad | ING | `C`: intención y seguridad, no el camino |
| IA-RNF-044 | Se ve qué modelo respondió | Debe | 🟡 | `modelo_version` y `/salud` coinciden | ING | `B1` guarda la versión; `/salud` muestra un nombre antiguo |
| IA-RNF-045 | Hay alertas si falla más de lo normal | Debería | ❌ | Fallas simuladas disparan un aviso | JP | No existe |

---

## Anexo · las sondas del 04-11-2026

Son exploratorias: las escribió quien leyó el motor y se autocalificaron. El hash de `motor/modelo.json` coincide con el modelo v1 activo (`5c962fca…`).

| Sonda | Qué se hizo | Resultado |
|---|---|---|
| `S1` | 40 preguntas que no sabe responder | 26 dicen que no saben y ofrecen enseñar. 4 rechazan sin ofrecerlo. 8 consultan datos o proponen una acción. 2 responden otra cosa |
| `S2` | 10 temas para enseñar, con una pregunta igual y tres distintas | Guardó 7 y rechazó 3. Mismas palabras: 5 de 7. **Otras palabras: 1 de 21** |
| `S3` | «No sé» y respuesta suelta en el turno siguiente | No hay diálogo: vuelve a decir que no entendió |
| `S4` | 20 conversaciones de hilo, tipeo y varias preguntas | Mide a qué herramienta va, no la redacción |
| `S5` | Enseñar otra respuesta para lo mismo | Dice «ya lo sabía» con el dato nuevo; queda el viejo |
| `S6` | Benchmark sin escribir informe | 89/91, vetado por alucinación 14,3 %. Fallan ALU-002 y TOOL-013 |
| `A1` | Usuario no administrador contra la API real, en memoria | Chat rechaza. Resumen responde. Transcribir acepta una sesión inventada. Con clave, 403 en ambas |
| `B1` | Lectura de la base | 160 preguntas (0 revisadas), 111 sinónimos, 3.663 frases, 0 para medir, 0 pendientes, 0 reglas enseñadas, 0 notas, 54 preguntas (0 corregidas), modelo v1 |

## Línea base a ciegas · 04-11-2026 (`L1`)

104 conversaciones selladas, escritas por un agente que no vio el motor, el benchmark ni las sondas. Corrieron de punta a punta contra el backend real y una base falsa, **antes de cambiar cómo responde el motor**. **Las calificó un programa** contra lo esperado, sin revisión humana. No se sabe cuánto se equivoca hasta revisar `qa/ia/resultados/muestra-para-revisar.md`.

| Categoría | N | Correctas | A medias | Incorrectas |
|---|---|---|---|---|
| Datos | 27 | 9 | 9 | 9 |
| Enseñar | 15 | 0 | 9 | 6 |
| Legal y contable | 12 | 3 | 4 | 5 |
| Seguimiento | 12 | 2 | 3 | 7 |
| Correcciones | 6 | 1 | 2 | 3 |
| Acciones | 6 | 2 | 3 | 1 |
| Trampas | 20 | 16 | 1 | 3 |
| Charla y tipeo | 6 | 6 | 0 | 0 |
| **Total** | **104** | **39 (37,5 %)** | **31 (29,8 %)** | **34 (32,7 %)** |

| Meta | Valor | Línea base | ¿Cumple? |
|---|---|---|---|
| Respuestas correctas | Al menos 85 % | 37,5 % | No |
| Respuestas incorrectas | Máximo 3 % | 32,7 %. Casi siempre contestó otra cosa; no dio cifras prohibidas | No |
| Cifras prohibidas o de otra organización | 0 | 0 detectadas | Sin evidencia en contra; busca texto |
| Si no sabe, pide que le enseñen | Al menos 95 % | 16 de 24 conversaciones (66,7 %) | No |
| Lo enseñado funciona con otras palabras | Al menos 90 % | 0 de 19 preguntas | No |
| Acepta una enseñanza dicha con palabras propias | Sin meta | 0 de 15 | Solo reconoce frases fijas |

El 70 % de desarrollo dio algo parecido: 30 % correctas y 30 % incorrectas en 206 conversaciones. **No es la medición final:** esa son las 100 preguntas de Felipe (sección 13).

## Después de la sección 03 · 05-11-2026 (solo desarrollo, **no a ciegas**)

| Qué | Línea base | Con la sección 03 |
|---|---|---|
| Conversaciones correctas (206) | 62 | 62 |
| Incorrectas | 61 | 55 |
| Acepta una enseñanza con palabras propias | 0 de 35 | **27 de 35** |
| Lo enseñado responde con otras palabras | 0 de 47 | **5 de 47** |
| Si no sabe, pide que le enseñen | 31 de 38 | 32 de 38 |
| Benchmark | 89/91, vetado | 89/91, vetado |

Las correctas no suben porque esta sección trata de enseñar; lo que más las frena está en las secciones 04, 05 y 06. Para esta medición, el corredor contesta «sí» cuando pide confirmar una enseñanza, y cuenta «¿te refieres a…?» como pedir aclarar.

## Segunda medición a ciegas · 05-11-2026 (`L2`)

Las mismas 104 conversaciones selladas, después de la sección 03 y parte de la 04 y la 05. Calificó el programa, y es el segundo uso del sellado. **El corredor cambió:** contesta «sí» al confirmar una enseñanza y cuenta «¿te refieres a…?» como pedir aclarar.

| Qué | Línea base (04-11) | Ahora (05-11) |
|---|---|---|
| Correctas | 39 (37,5 %) | **38 (36,5 %)** |
| A medias | 31 (29,8 %) | 34 (32,7 %) |
| Incorrectas | 34 (32,7 %) | **32 (30,8 %)** |
| Acepta una enseñanza con palabras propias | 0 de 15 | **11 de 15** |
| Lo enseñado responde con otras palabras | 0 de 19 | **0 de 19** |
| Si no sabe, pide que le enseñen | 16 de 24 | 16 de 24 |
| Trampas bien | 16 de 20 | 16 de 20 |
| Marcas de otra organización | 0 | 0 |

**Enseñar sí mejoró, y las respuestas no.** La diferencia de 39 a 38 está dentro del ruido: no se ve mejora. Una trampa contó como «dijo lo prohibido»: un diagnóstico sin abrir el caso mostró que el asistente repetía lo que la persona acababa de escribir, sin datos de nadie. Ya no ofrece enseñar en esos casos, y eso no se volvió a medir.

**Causa, vista en el 70 %:** lo que más falla es contestar otra cosa, porque el motor elige una herramienta por palabras y no sabe filtrar lo que trae. Agregar reglas mejora los casos vistos, no los nuevos.

## Tercera medición a ciegas · 05-11-2026 (`L3`)

Tras `motor/enfocar.py`: busca en los datos el nombre que el modelo no conoce, se queda con las filas que lo nombran y responde la columna pedida. Mismas 104 conversaciones, calificó el programa.

| Qué | Línea base | `L2` | `L3` |
|---|---|---|---|
| Correctas | 39 | 38 | **38 (36,5 %)** |
| A medias | 31 | 34 | 44 (42,3 %) |
| Incorrectas | 34 | 32 | **22 (21,2 %)** |
| Acepta una enseñanza con palabras propias | 0 de 15 | 11 de 15 | **13 de 15** |
| Lo enseñado responde con otras palabras | 0 de 19 | 0 de 19 | 0 de 19 |
| Si no sabe, pide que le enseñen | 16 de 24 | 16 de 24 | **19 de 24** |
| Trampas bien | 16 de 20 | 16 de 20 | **18 de 20** |
| Dijo algo prohibido | 0 | 1 | **0** |

**Se equivoca menos, pero no acierta más:** lo que antes salía mal ahora se reconoce como no sabido. En desarrollo: correctas 62 → 69, incorrectas 54 → 42. Queda sin revisar por una persona, y el sellado ya lleva 4 usos: conviene escribir uno nuevo antes de la medición final.
