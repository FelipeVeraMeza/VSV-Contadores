# Prospectos · diagnóstico y 82 requerimientos (08-12-2026)

Pedido de Felipe: «necesito revivir prospectos; saca lo bueno y lo malo, qué hace y qué no
hace, mejora el diseño, al menos 70 requerimientos, por fuera y al apretar un prospecto».

Un **prospecto** es una persona que quiere contratar un servicio y todavía no es cliente.
La sección tiene que servir para una cosa: **que ninguno se enfríe sin que alguien lo haya
intentado**, y que el que quiere comprar llegue a pagar.

---

## 1. La foto de hoy (base real, solo lectura, 08-12-2026)

| Medida | Valor | Qué significa |
|---|---|---|
| Prospectos abiertos | **81** | Todos vienen de WhatsApp («mati personal»), creados entre el 05-10 y el 23-10 |
| Atrasados | **81 de 81** | El más nuevo venció hace 46 días. «Atrasados» ya no distingue nada |
| Con una nota escrita por una persona | **0 de 81** | Nadie registró haberles hablado |
| Con acción agendada / cotización / servicio marcado | **0 / 0 / 0** | La agenda, las cotizaciones y los servicios están, pero nadie los usa |
| Con correo / RUT | **0 / 0** | Solo hay teléfono |
| «Qué necesita» real | **1 de 81** | Los 80 restantes muestran el texto automático «Escribió por primera vez al WhatsApp…» |
| Nombre que es apodo de WhatsApp | **29** | «MAS», «La Pam! 💜💚», «(sin nombre)» |
| Ejecutivo | 81 de Matías | La columna repite su nombre completo en mayúsculas en cada fila |
| Perdidos | **133** | 130 de agosto, todos marcados de una vez con «dejaron de contestar» |
| Pasaron de prospecto a cliente (registrado) | **2**, ambos en septiembre | Desde octubre no se ha convertido ninguno desde esta pantalla |
| Prospectos nuevos en los últimos 30 días | **0** | Llegaron 68 conversaciones nuevas de WhatsApp, se calificó 1 y 3 esperan «¿Es prospecto?» desde el 30-11 |

**En una frase:** la entrada se cortó el 23-10 y lo que entró antes nunca se trabajó.
Revivir es posible: los 81 escribieron ellos primero, así que alguna intención tenían.

---

## 2. Lo bueno (se mantiene)

- Editar «Qué necesita» y la fecha de contacto en la misma fila, sin abrir nada.
- WhatsApp, correo y llamada desde la fila, con plantillas.
- Filtro «Atrasados» y orden «A quién contactar».
- Panel rápido con la última nota, una caja para anotar y las acciones tipificadas.
- La IA califica los números nuevos de WhatsApp y pide aprobación; nada entra solo.
- Cada WhatsApp es de su dueño: nadie ve los chats personales de otro.
- La búsqueda por teléfono funciona sin importar el formato.
- Historial de estado con motivo, cotizaciones, reuniones y tickets dentro de la ficha.
- Fusionar duplicados, selección múltiple y la marca de «No contactar».

## 3. Lo malo (lo que hay que arreglar)

1. **No hay entrada.** De 68 conversaciones nuevas en 30 días se calificó 1. Las 3 sugerencias pendientes solo las ve Matías y llevan 8 días esperando.
2. **Nadie trabaja la lista.** No hay rutina diaria ni un modo para ir de un prospecto al siguiente: hay que abrir cada fila, volver y buscar el siguiente.
3. **La pantalla no dice qué quiere cada uno.** El texto automático ocupa la columna más ancha y no dice nada.
4. **Todo está en rojo.** 81 de 81 «vencidos» equivale a ninguno: la alarma perdió el sentido.
5. **Estados técnicos en vez de un embudo.** Las pestañas Activo e Inactivo son de clientes. No existe «propuesta enviada» ni «negociando» en la lista; el campo existe en la ficha y se usó una vez.
6. **Dos botones «Convertir» que hacen cosas distintas.** En la lista abre el formulario que crea la empresa; en la ficha solo cambia el estado a «activo», sin empresa. El lote «Activar» hace lo segundo.
7. **El motivo de pérdida es un cuadro del navegador con texto libre.** Resultado: 132 «Cambio manual» y 128 «dejaron de contestar». No se aprende nada.
8. **Diseño:** mayúsculas negras de 9-10 px en pestañas, títulos y estados; el mismo ícono de persona para todos; el teléfono sin formato (56998916410); el buscador cortado («teléfon»); la columna Estado dice «PROSPECTO» en todas las filas; filas de unos 70 px (caben 8 por pantalla); dos formas de abrir un prospecto (flecha y clic) que muestran cosas distintas.
9. **La ficha es angosta (40 % de la pantalla) y larga.** Lo que se usa al llamar (la conversación de WhatsApp, qué pidió, qué se le prometió) no está; hay que irse a Comunicaciones.
10. **No hay medición.** No se sabe cuántos entran por mes, por qué canal, cuántos se cierran ni en cuánto tiempo.

## 4. Qué hace y qué no hace hoy

| Hace | No hace |
|---|---|
| Lista prospectos, filtra por estado, cartera y atrasados | Embudo por etapas, tarjetas resumen, kanban |
| Crea prospectos desde WhatsApp con aprobación | Avisar con insistencia que hay sugerencias esperando; resumir qué pidió |
| Notas, acciones, cotizaciones y reuniones en la ficha | Mostrar la conversación de WhatsApp en la ficha; una línea de tiempo única |
| Convertir a cliente (dos caminos distintos) | Un solo camino; convertir solo al pagar |
| Marcar perdido con texto libre | Motivos de catálogo; reintentar a los perdidos |
| Orden por fecha de contacto | Modo «uno tras otro»; resumen diario al vendedor |
| — | Medir el embudo, los canales, los motivos de pérdida y el tiempo de cierre |

---

## 5. Los 82 requerimientos

Prioridad: **P1** revivir ya (esta semana) · **P2** la ficha y el embudo · **P3** automatizar y medir.

### A. Revivir la cartera (12)

| # | Requerimiento | P | Hecho cuando |
|---|---|---|---|
| 1 | Bandeja **«Revivir»**: los 81 sin tocar y los 130 perdidos por «dejaron de contestar», ordenados por quién mostró más interés en su chat | P1 | Se abre con un clic y muestra los 211 con su prioridad |
| 2 | La IA lee la conversación de cada uno y escribe **qué pidió de verdad** en «Qué necesita» (propone; una persona acepta) | P1 | 0 filas muestran «Escribió por primera vez…» |
| 3 | La IA los clasifica en interesado / solo consultaba / ya es cliente / personal o spam (amplía «Revisar los creados por WhatsApp») | P1 | Cada uno tiene una propuesta que se confirma en lote |
| 4 | **Modo «uno tras otro»**: abre el siguiente con la plantilla lista; botones de resultado (respondió, no contesta, no le interesa, agendar) y salta solo al siguiente | P1 | Se trabajan 20 prospectos sin volver a la lista |
| 5 | Plantillas de reactivación por servicio (contabilidad, inicio de actividades, formalización, renta) con nombre y necesidad | P1 | Cada plantilla sale con los datos del prospecto |
| 6 | Tope diario de mensajes de reactivación por WhatsApp (propuesta: 25), para no arriesgar el bloqueo del número | P1 | Al llegar al tope el botón se apaga y dice cuándo sigue |
| 7 | Cada intento queda anotado solo: nota, último contacto y próximo contacto a 3 días | P1 | No hace falta escribir nada para que quede el registro |
| 8 | Regla de 3 intentos: tras 3 sin respuesta en 14 días se **propone** «perdido · no responde» | P1 | La propuesta aparece y se confirma con un clic |
| 9 | «Volver a intentar» en los perdidos: vuelve a prospecto con contacto hoy y queda el motivo | P1 | Un perdido revive en un clic y queda en su historial |
| 10 | Si un perdido o un prospecto dormido escribe, sube al primer lugar como «respondió» y avisa al ejecutivo | P1 | La notificación llega en menos de 1 minuto |
| 11 | Repartir los 81 vencidos en los próximos 10 días hábiles (unos 8 por día) | P1 | «Atrasados» vuelve a contar solo los de verdad |
| 12 | Detectar los que ya son clientes (mismo teléfono que un cliente) y vincularlos | P1 | Ningún cliente aparece como prospecto |

### B. Que entren los nuevos (8)

| # | Requerimiento | P | Hecho cuando |
|---|---|---|---|
| 13 | Investigar por qué de 68 conversaciones nuevas en 30 días se calificó 1 | P1 | Hay una causa escrita y arreglada, con una prueba |
| 14 | «¿Es prospecto?» con contador en el menú y aviso diario al dueño del WhatsApp; recordatorio si pasa de 48 h | P1 | Ninguna sugerencia espera más de 2 días |
| 15 | El administrador ve cuántas sugerencias esperan, sin ver los chats ajenos | P2 | El número aparece en el tablero del administrador |
| 16 | Oficina virtual y formularios web crean el prospecto (origen web) si no existe | P2 | Una solicitud sin pagar aparece en Prospectos |
| 17 | «Crear prospecto» rápido: nombre, teléfono y servicio; el resto es opcional | P1 | Se crea en menos de 15 segundos |
| 18 | Origen con lista fija (WhatsApp, referido, web, Meta, llamada, oficina virtual) y campaña | P2 | Todo prospecto nuevo tiene origen |
| 19 | «Referido por»: qué cliente lo recomendó | P2 | Se puede filtrar por referidos |
| 20 | Nombre de WhatsApp separado del nombre real, con la marca «falta el nombre real» | P1 | Los 29 apodos quedan marcados |

### C. La lista, por fuera (24)

| # | Requerimiento | P | Hecho cuando |
|---|---|---|---|
| 21 | Tipografía normal (sin mayúsculas negras de 9-10 px) en título, pestañas y estados, igual que el resto de la app | P1 | Ningún texto bajo 11 px ni en mayúsculas forzadas |
| 22 | Pestañas de **embudo**: Nuevos · Contactados · Propuesta enviada · Negociando · Ganados · Perdidos. Activo e Inactivo salen (son clientes) | P2 | Cada pestaña muestra su cantidad y su monto |
| 23 | Tarjetas arriba: abiertos, a contactar hoy, respondieron, propuestas enviadas ($), ganados del mes, conversión | P2 | Las 6 cifras se calculan con datos reales |
| 24 | Avatar con iniciales y color, no el mismo ícono para todos | P1 | Cada fila se reconoce de un vistazo |
| 25 | Teléfono con formato: +56 9 9891 6410 | P1 | Ningún número sale pegado |
| 26 | WhatsApp y llamar en la misma línea del número, con tamaño cómodo para tocar | P1 | La fila baja de unos 70 px a unos 52 px |
| 27 | «Qué necesita» con el servicio como etiqueta y el caso debajo; si falta, «Falta qué necesita» en ámbar | P1 | El texto automático no aparece nunca |
| 28 | Columna «Última interacción»: qué pasó y hace cuánto (último mensaje del cliente o última nota) | P1 | Se ve quién respondió hace poco |
| 29 | Temperatura (caliente, tibio, frío) según cuándo respondió y en qué etapa va | P2 | Se puede ordenar y filtrar por temperatura |
| 30 | El ejecutivo se muestra con su avatar y solo cuando hay más de uno | P1 | Desaparece el nombre repetido en cada fila |
| 31 | La columna Estado pasa a ser **Etapa** | P2 | Dentro de una pestaña no se repite la misma palabra |
| 32 | «Contactar» agrupado por Hoy / Atrasados / Esta semana / Sin fecha, con encabezados | P1 | El rojo solo aparece donde de verdad hay atraso |
| 33 | Filas compactas: caben 12 o más por pantalla | P1 | Medido a 1080 px de alto |
| 34 | Un solo camino para abrir: clic en la fila. La flecha se elimina o pasa a ser vista rápida del mismo contenido | P1 | Abrir un prospecto se hace de una sola forma |
| 35 | Buscador con un texto que quepa («Buscar nombre, RUT, teléfono…») | P1 | El texto no se corta |
| 36 | El aviso de la IA pasa a ser un botón chico con contador, no una franja completa | P1 | Se ganan unos 60 px |
| 37 | Filtros por servicio, origen, ejecutivo, etapa y temperatura, con etiquetas y «limpiar» | P2 | Los filtros se combinan y se quitan de a uno |
| 38 | Orden por próximo contacto, última respuesta, creación o valor | P2 | El orden elegido se recuerda |
| 39 | Vista **Kanban** por etapa, arrastrando entre columnas | P2 | Al mover una tarjeta queda en el historial |
| 40 | «Mostrando X de Y» y carga por partes cuando sean muchos | P3 | Con 1.000 prospectos carga en menos de 1 s |
| 41 | Lista vacía que dice por qué está vacía y qué hacer, según el filtro | P2 | Cada filtro vacío tiene su mensaje |
| 42 | Acciones en lote: reasignar, cambiar etapa, reprogramar, perder con motivo, enviar plantilla. Sale «Activar» (convertía sin crear la empresa) | P1 | El lote no puede dejar un cliente sin empresa |
| 43 | En el celular, tarjetas en vez de tabla (Matías vende desde el teléfono) | P2 | Se usa entero desde un celular de 390 px |
| 44 | Contraste y tamaño mínimo del texto (gris claro sobre blanco hoy no se lee) | P1 | Todo el texto cumple contraste AA |

### D. Al apretar un prospecto: la ficha (25)

| # | Requerimiento | P | Hecho cuando |
|---|---|---|---|
| 45 | Ficha más ancha (o pantalla completa): cabecera fija, línea de tiempo al centro, datos al costado | P2 | En 1.366 px no hay que hacer scroll para ver lo principal |
| 46 | Cabecera con nombre, rubro, etapa (en pasos), temperatura, ejecutivo y valor, y botones grandes: WhatsApp, Llamar, Correo, Agendar, Cotizar, Convertir | P2 | Toda acción está a un clic |
| 47 | **Línea de tiempo única**: mensajes, notas, llamadas, cotizaciones, reuniones y cambios de etapa en orden | P2 | Hoy son 6 cajas separadas |
| 48 | La conversación de WhatsApp dentro de la ficha (solo para el dueño del número) | P2 | No hay que ir a Comunicaciones para leerla |
| 49 | Resumen de la IA: qué quiere, qué dudas tiene, qué se le prometió | P2 | Se actualiza con cada mensaje nuevo |
| 50 | **Siguiente paso obligatorio**: al registrar un contacto se pide el próximo paso y su fecha | P1 | Ningún prospecto abierto queda sin próximo paso |
| 51 | Registrar una llamada con su resultado (contestó, no contestó, buzón) en un clic | P1 | Queda en la línea de tiempo y mueve el próximo contacto |
| 52 | **Un solo «Convertir a cliente»**: siempre el formulario que crea la empresa (hoy la ficha solo cambia el estado) | P1 | Ningún convertido queda sin empresa |
| 53 | Perder con motivo de lista (precio, eligió a otro, no responde, no califica, solo consultaba, ya tiene contador) y un texto opcional. Sale el cuadro del navegador | P1 | Ningún perdido nuevo queda «Cambio manual» |
| 54 | Calificación: qué es (persona, empresa nueva, empresa con movimiento), ventas aproximadas, trabajadores, urgencia | P2 | Con esos datos se sugiere un plan |
| 55 | Plan y precio sugeridos según el tramo (la misma regla del Cobro del Mes) | P2 | Cotizar parte con el plan ya elegido |
| 56 | La cotización arriba, con su estado (enviada, vista, aceptada) | P2 | Se ve sin bajar |
| 57 | Desde la cotización: link de pago Flow o «contratar», para cerrar en la misma conversación | P2 | El prospecto paga sin que nadie cree nada a mano |
| 58 | Valor estimado mensual de cada prospecto, sumable en el embudo | P2 | Las pestañas muestran $ |
| 59 | Editar los datos en su lugar, sin el modo «editar» que cambia toda la tarjeta | P2 | Cada campo se guarda al salir de él |
| 60 | Datos agrupados: Contacto · Empresa · Calificación · Origen | P2 | Hoy es una sola lista larga |
| 61 | RUT con dígito verificador; si la empresa ya existe en el sistema, trae razón social y giro | P2 | No se crean empresas repetidas |
| 62 | Los 7 botones «+ Prospectar 1ª vez…» pasan a «Próximo paso» con tipo y fecha rápida (hoy, mañana, en 3 días, próxima semana) | P1 | Agendar toma 2 clics |
| 63 | «Fusionar» aparece solo cuando hay un posible duplicado (mismo teléfono o RUT) | P3 | Sale el bloque fijo del final |
| 64 | Eliminar manda a la papelera con «deshacer»; borrar para siempre solo el administrador | P2 | Un borrado por error se recupera |
| 65 | Historial legible: «Matías lo pasó a Propuesta enviada el 12-11» | P2 | Se lee como una frase |
| 66 | Notas con @mención a un compañero, que recibe el aviso | P3 | La mención llega como notificación |
| 67 | Atajos: N nota, W WhatsApp, flechas para el siguiente o el anterior | P3 | Funcionan con la ficha abierta |
| 68 | Pasar al siguiente prospecto sin cerrar la ficha | P1 | Es la base del modo «uno tras otro» |
| 69 | «No contactar» visible en la cabecera y bloquea plantillas y envíos | P1 | No se puede escribir a quien pidió que no |

### E. Seguimiento automático (5)

| # | Requerimiento | P | Hecho cuando |
|---|---|---|---|
| 70 | Resumen diario a las 8:30 para cada ejecutivo: a quién contactar hoy, quién respondió, propuestas sin respuesta | P2 | Llega todos los días hábiles |
| 71 | Propuesta sin respuesta en 3 días → tarea de seguimiento | P2 | La tarea aparece sola |
| 72 | Si el prospecto paga (Flow u oficina virtual), se convierte solo y se crea su empresa | P2 | Pagar = cliente, sin pasos a mano |
| 73 | Aviso de «caliente»: respondió hace menos de 2 h y nadie le contestó | P2 | La notificación llega al dueño |
| 74 | Medir el tiempo entre el primer mensaje del cliente y la primera respuesta | P3 | Sale en el tablero |

### F. Medición (5)

| # | Requerimiento | P | Hecho cuando |
|---|---|---|---|
| 75 | Embudo por mes: nuevos → contactados → propuesta → ganados, con sus tasas | P2 | Gráfico con datos reales |
| 76 | Motivos de pérdida en gráfico | P2 | Muestra los motivos de la lista nueva |
| 77 | Resultados por origen y por ejecutivo | P2 | Se ve qué canal trae clientes |
| 78 | Tiempo promedio desde que entra hasta que se cierra | P3 | Cifra mensual |
| 79 | Ingreso mensual que trajeron los prospectos convertidos | P3 | Cruzado con el Cobro del Mes |

### G. Datos (3)

| # | Requerimiento | P | Hecho cuando |
|---|---|---|---|
| 80 | Dejar de mostrar el texto automático de «observaciones» como necesidad y limpiar los 80 | P1 | Ninguna necesidad es texto de sistema |
| 81 | Marcar los 29 nombres que son apodos para completarlos | P1 | Lista de pendientes de nombre |
| 82 | Separar persona de oportunidad: un cliente actual que quiere otro servicio (por ejemplo, la renta) es una oportunidad nueva, no un prospecto | P3 | Un cliente puede tener oportunidades abiertas |

---

## 6. Decisiones para Felipe (DECIDIR ·)

1. **Etapas del embudo.** Propuesta: Nuevo, Contactado, Propuesta enviada, Negociando, Ganado, Perdido. ¿Van esas?
2. **Tope diario de reactivación por WhatsApp.** Propuesta: 25 por día y por número. Mandar en ráfaga desde un número personal arriesga el bloqueo.
3. **Regla de 3 intentos.** ¿Se propone pasar a perdido (recomendado) o se pasa solo?
4. **¿Activo e Inactivo salen de Prospectos?** Recomendado: sí; viven en Clientes.
5. **Celular.** ¿Matías trabaja los prospectos desde el teléfono? Si es así, el punto 43 pasa a P1.

## 7. Orden propuesto

- **Fase 1 · revivir (P1, unos 3 días):** 1–14, 17, 20, 21, 24–28, 30, 32–36, 42, 44, 50–53, 62, 68, 69, 80, 81. Al terminar, Matías trabaja los 81 con el modo «uno tras otro» y la lista deja de estar toda en rojo.
- **Fase 2 · embudo y ficha (P2):** pestañas por etapa, kanban, tarjetas, ficha nueva con línea de tiempo y WhatsApp adentro, cotizar y cobrar desde la ficha.
- **Fase 3 · automatizar y medir (P3).**

Cada fase se prueba con sus casos en `qa/casos/` y se revisa en pantalla antes de subir.

---

## 8. Estado al 09-12-2026 (hecho en LOCAL, sin subir)

Felipe: «si dale full» (08-12-2026), con las 5 decisiones tomadas como se recomendaron:
etapas Nuevo · Contactado · Propuesta enviada · Negociando · Ganado · Perdido; tope 25
WhatsApp por día; 3 intentos → se **propone** perder; Activo/Inactivo fuera de Prospectos;
vista de celular en la fase 1.

✅ hecho y probado · 🟡 hecho en parte · ⏸ queda pendiente

| # | Estado | Dónde / nota |
|---|---|---|
| 1 | ✅ | Pestaña «Para revivir» (209 al 08-12: 81 sin trabajar + 128 perdidos por no responder) |
| 2 | ✅ | «Revisar con IA» → «Guardar qué necesita»: escribe lo que la IA leyó, solo donde está vacío |
| 3 | ✅ | La misma revisión clasifica: archivar / revisar / vincular / mantener |
| 4 | ✅ | `SesionContacto.jsx` · modo «Uno tras otro», teclas 1-5 y S |
| 5 | ✅ | `lib/plantillasProspecto.js` · inicio, renta, oficina virtual, contabilidad, genérico |
| 6 | ✅ | Tope 25/día por persona, revisado en el servidor antes de guardar (429) |
| 7 | ✅ | `POST /personas/:id/intento` · queda como acción completada «Intento · canal · resultado» |
| 8 | ✅ | Filtro «3 intentos sin respuesta» + perder en lote con motivo |
| 9 | ✅ | «Revivir» en la fila, en la ficha y en lote |
| 10 | ✅ | `services/prospectos/seguimiento.js` · aviso al ejecutivo, máx. 1 cada 12 h |
| 11 | ✅ | «Repartir atrasados» · días hábiles, los más prometedores primero |
| 12 | ✅ | Marca «ya es cliente» (mismo teléfono que una empresa); vincular desde la ficha |
| 13 | ✅ | Causa: no es un error. De 68 conversaciones, la IA calificó 40 (26 personales, 4 proveedores, 4 clientes, 4 sin datos, 1 spam, 1 interés) y 28 no llegaron a 3 mensajes |
| 14 | ✅ | Botón «¿Es prospecto?» con contador + aviso diario si espera más de 48 h |
| 15 | ✅ | Pie de la lista: cuántas sugerencias esperan a otro del equipo (sin ver los chats) |
| 16 | ✅ | Pasada diaria: solicitud de oficina virtual sin pagar (2 h a 30 días) → prospecto «web» |
| 17 | ✅ | «Rápido»: nombre, teléfono, servicio y cómo llegó |
| 18 | 🟡 | Origen con lista fija en «Rápido»; la campaña se guarda con la migración |
| 19 | 🟡 | «Referido por» listo; se guarda con la migración |
| 20 | 🟡 | Se marca «falta el nombre real» (heurística); no hay columna aparte para el nombre de WhatsApp |
| 21–39 | ✅ | `prospectos/ProspectosPanel.jsx`, `piezas.jsx`, `VistaKanban.jsx` |
| 40 | 🟡 | «Mostrando X de Y» sí; carga por partes no hizo falta (219 en ~0,6 s) |
| 41–43 | ✅ | Lista vacía con motivo, lote nuevo (sin «Activar»), tarjetas en el celular |
| 44 | 🟡 | Todo lo nuevo ≥ 11 px y sin mayúsculas forzadas; Cotizaciones e «Iniciar proceso» conservan su estilo |
| 45–48 | ✅ | Ficha ancha `modo="panel"`, cabecera de venta, historial único, chat de WhatsApp adentro |
| 49 | 🟡 | La IA escribe qué necesita (#2); un resumen vivo de cada conversación queda pendiente |
| 50–53 | ✅ | Próximo paso obligatorio, llamada en un clic, un solo «Convertir», motivos de lista |
| 54–55 | ✅ | Bloque «Venta» y plan sugerido con `plan_precio_tramo` (guardar requiere la migración) |
| 56 | 🟡 | «Cotizar» lleva a las cotizaciones; su estado aún no sale en la fila |
| 57 | ⏸ | Link de pago Flow desde la cotización |
| 58 | ✅ | Valor estimado (con la migración); suma en Kanban y tarjetas |
| 59–60 | 🟡 | Qué necesita, etapa, fecha y venta se editan en su lugar; «Datos» sigue con su modo edición |
| 61 | ⏸ | Traer razón social y giro por RUT |
| 62–69 | ✅ | Próximo paso rápido, duplicado solo si hay, papelera con «Deshacer», historial legible, @menciones, atajos, anterior/siguiente, «No contactar» |
| 70–71 | ✅ | Resumen 8:30 (lunes a viernes) y seguimiento de cotización a los 3 días |
| 72 | ⏸ | Pagar = convertir solo (la oficina virtual ya lo hace en su alta) |
| 73–79 | ✅ | Aviso «respondió», primera respuesta, embudo, motivos, origen, ejecutivo, cierre, ingreso |
| 80–81 | ✅ | El texto automático ya no se muestra; filtros «Falta qué necesita» y «Falta el nombre real» |
| 82 | ⏸ | Persona ≠ oportunidad (cambio de modelo; conversarlo) |

**Pendiente para dejarlo andando:**
1. ✅ APLICADA el 09-12-2026 (con OK de Felipe): `2026-12-08_prospectos.sql` (4 columnas opcionales
   y un índice). Sin ella todo funciona, menos guardar valor, referido, campaña y calificación.
2. Subir a producción. El aviso «respondió» y el resumen de las 8:30 corren en el servidor.

**Pruebas:** `qa/casos/prospectos-embudo.test.mjs` (49). La suite sin base ni red: 1.664 pasan;
las únicas fallas fueron 4 suites de la oficina virtual que corren contra la base real y se
agotaron al correr en paralelo; solas pasan (ov-planes 40/40). Build de Vite OK.
