# Tickets · auditoría y 150 requerimientos

23-12-2026 · Continúa a [tareas-requerimientos.md](tareas-requerimientos.md), que guarda la especificación original y las decisiones anteriores.

**Lo marcado «Hoy» se subió a main el 23-12-2026.**

## Qué encontró la auditoría

Medido el 23-12-2026 en la base real, solo leyendo.

| Hallazgo | Medida | Qué se hizo |
|---|---|---|
| Lo que está botado no se veía en ninguna parte | 286 de 378 tareas abiertas sin movimiento en 30 días | «Para ordenar» en Inicio y el filtro «Sin movimiento» |
| Los atrasos vivían en las subtareas y la lista solo mostraba madres | La persona con más carga tiene 107 vencidas; 98 son subtareas | Inicio y Mi día cuentan subtareas; la madre dice cuántas tiene atrasadas |
| La tarjeta «Vencen hoy» nunca mostró número | Siempre vacía, por un nombre de dato mal leído | Corregido, con una prueba que lo vigila |
| Subtareas abiertas bajo una madre ya cerrada | 34, bajo 7 madres | Filtro propio y aviso dentro de la tarea |
| El avance contaba las canceladas como pendientes | 6 madres con el avance mal | Ya no cuentan |
| No se sabía quién cambió qué | Un cambio de estado no se podía revertir | Historial dentro de cada tarea |
| Una columna larga del tablero dejaba vacías las otras | Con más de 60 pendientes | Cada columna tiene su propio cupo |
| «Limpiar completadas» borraba para siempre | Un clic, con comentarios y archivos | Ahora archiva |
| Dos personas escribiendo la misma descripción | La segunda borraba lo de la primera | Avisa y guarda las dos |
| Tareas sin fecha | 173 de 280 de la persona con más carga | Filtro y fechas rápidas; **ponerlas es decisión del equipo** |

## Cómo leer la tabla

**Estado:** Hoy (hecho el 23-12, local) · Estaba (ya existía) · Parcial · Falta.
**P:** 1 primero · 2 después · 3 cuando sobre tiempo.
Prueba de lo hecho hoy: `qa/casos/tickets-mejoras.test.mjs` (30 pruebas en una base desechable) y revisión en navegador en computador y celular.

**Resumen: 72 hechos hoy, 32 que ya estaban, 6 parciales y 40 que faltan.**

## Funcionales

### A. Encontrar
| N° | P | Requerimiento | Estado | A favor | En contra |
|---|---|---|---|---|---|
| 1 | 1 | Buscar en título y descripción | Estaba | Se encuentra sin recordar el nombre exacto | Palabras comunes traen mucho |
| 2 | 1 | Buscar también en comentarios | Hoy | La respuesta casi siempre está en un comentario | Más resultados por búsqueda |
| 3 | 1 | Buscar por la empresa vinculada | Hoy | Un cliente llama y aparece lo suyo | Solo sirve si se vincula la empresa; hoy ninguna abierta la tiene |
| 4 | 2 | Buscar por el nombre de la tarea madre | Hoy | «Cobranza» trae también sus pasos | La lista sale más larga |
| 5 | 1 | Ver solo atrasadas, de hoy o de los próximos 7 días | Hoy | Responde «qué hago ahora» | Sin fecha no aparece nada |
| 6 | 1 | Ver las que nadie ha tocado en 30 días | Hoy | Muestra lo abandonado | Algunas esperan a un tercero a propósito |
| 7 | 1 | Ver las sin fecha y las sin responsable | Hoy | Se completan de una pasada | Puede leerse como reproche |
| 8 | 1 | Ver subtareas abiertas bajo una madre cerrada | Hoy | Rescata trabajo perdido | Hay que decidir una por una |
| 9 | 2 | Ver solo las críticas | Hoy | Lo urgente a la vista | Si todo es crítico, no sirve |
| 10 | 2 | Ver las que yo creé, aunque las haga otro | Hoy | Se sigue lo que uno pidió | Se cruza con «mis tareas» |
| 11 | 1 | Filtrar por estado, prioridad, proyecto y responsable | Estaba | Lo básico de cualquier tablero | Muchos controles juntos |
| 12 | 1 | Los filtros quedan en la dirección web | Hoy | Se comparte la vista exacta y se vuelve atrás | La dirección se alarga |
| 13 | 1 | Limpiar todos los filtros de una vez | Hoy | Sale del «no aparece nada» | — |
| 14 | 2 | Ordenar por cualquier columna | Hoy | Cada uno mira a su manera | Cambia el orden de urgencia por omisión |
| 15 | 2 | «Ver más» sin perder ni repetir filas | Hoy | Se puede recorrer completo | Varios clics si son cientos |
| 16 | 2 | Guardar vistas con nombre | Falta | Un clic en vez de cuatro filtros | Necesita guardar datos nuevos |
| 17 | 3 | Buscar dentro de los archivos adjuntos | Falta | Encuentra contratos y cartolas | Caro y lento |
| 18 | 2 | Filtrar por la persona que colabora | Parcial | Reparto real del trabajo | Existe para uno mismo, no para elegir a otro |
| 19 | 3 | Filtrar por rango de fechas | Falta | Cierre de mes o trimestre | «Próximas» cubre casi todo |

### B. Lista
| N° | P | Requerimiento | Estado | A favor | En contra |
|---|---|---|---|---|---|
| 20 | 1 | Elegir varias tareas y cambiarlas juntas | Hoy | Ordenar 100 toma minutos | Un error alcanza a varias |
| 21 | 1 | Deshacer un cambio de varias | Hoy | Quita el miedo a usarlo | Solo mientras el aviso está abierto |
| 22 | 1 | Cambiar juntas: estado, responsable, prioridad, fecha, proyecto y archivar | Hoy | Cubre todo el orden del mes | — |
| 23 | 1 | Explicar cuáles no cambiaron y por qué | Hoy | No queda la duda | Un mensaje más que leer |
| 24 | 2 | Elegir un tramo con Mayús | Hoy | Rápido, como en Excel | Hay que conocerlo |
| 25 | 2 | Elegir todas las del filtro, no solo las visibles | Hoy | Evita ir de 60 en 60 | Tope de 200 por vez |
| 26 | 2 | Exportar lo filtrado a Excel | Hoy | Para una reunión o un informe | Es una foto, no se actualiza |
| 27 | 1 | Cambiar el estado sin abrir la tarea | Estaba | Un clic | Se puede tocar sin querer |
| 28 | 1 | Mostrar avance, comentarios y archivos en la fila | Estaba | Se sabe qué abrir | Fila más cargada |
| 29 | 1 | Mostrar cuántas subtareas están atrasadas | Hoy | El atraso deja de esconderse | — |
| 30 | 2 | Editar título, fecha o responsable en la misma fila | Falta | Menos clics | Se choca con el clic que abre |
| 31 | 3 | Agrupar por persona, proyecto o fecha | Falta | Lectura más ordenada | El árbol ya agrupa por madre |
| 32 | 3 | Elegir qué columnas se ven | Falta | Cada uno su vista | Más configuración que mantener |

### C. Tablero
| N° | P | Requerimiento | Estado | A favor | En contra |
|---|---|---|---|---|---|
| 33 | 1 | Arrastrar entre columnas para cambiar el estado | Estaba | Natural | En celular no se puede |
| 34 | 1 | En celular, mover con un desplegable | Estaba | Funciona con el dedo | Un toque más |
| 35 | 1 | Cada columna con su propio cupo | Hoy | Ninguna queda vacía por culpa de otra | — |
| 36 | 1 | El total de la columna es el real | Hoy | Antes contaba solo lo visible | — |
| 37 | 2 | Traer más en todas las columnas | Hoy | No obliga a volver a la lista | Pantalla más larga |
| 38 | 3 | Ordenar a mano dentro de una columna | Falta | Refleja la prioridad del día | Se descartó antes: manda la urgencia |
| 39 | 3 | Límite de tareas en proceso por persona | Falta | Obliga a terminar antes de empezar | Puede molestar más que ayudar |
| 40 | 2 | Tablero por persona | Falta | Se ve el reparto | Con 3 o 4 personas basta «Equipo» |

### D. Árbol y subtareas
| N° | P | Requerimiento | Estado | A favor | En contra |
|---|---|---|---|---|---|
| 41 | 1 | Ver madre, subtareas y nietas | Estaba | El plan completo de un vistazo | Largo con cientos |
| 42 | 1 | Ver solo las ramas con algo abierto | Hoy | Se va lo terminado | Hay que cambiar el filtro para ver la historia |
| 43 | 2 | Recordar qué se dejó contraído | Hoy | No se empieza de cero | Por equipo, no por cuenta |
| 44 | 1 | Máximo tres niveles | Estaba | Evita planes imposibles de seguir | Un proyecto grande necesita varias madres |
| 45 | 1 | Mover una tarea dentro de otra desde su ficha | Hoy | Se corrige lo mal ubicado | Se mueve con sus subtareas |
| 46 | 1 | Impedir mover una tarea dentro de sí misma | Estaba | No se rompe el árbol | — |
| 47 | 1 | Ordenar las subtareas arrastrando | Estaba | Sirve para procedimientos | Las terminadas no se mueven |
| 48 | 1 | Avisar si se cierra una madre con subtareas abiertas | Estaba | No se pierde trabajo | Una pregunta más |
| 49 | 1 | Avisar dentro de la subtarea que su madre está cerrada | Hoy | Se entiende por qué nadie la ve | — |
| 50 | 1 | El avance no cuenta canceladas ni archivadas | Hoy | 100 % quiere decir terminado | Algunos avances suben de golpe |
| 51 | 2 | Convertir una subtarea en tarea suelta | Hoy | Cuando el paso creció | — |
| 52 | 3 | Arrastrar entre ramas del árbol | Falta | Reordenar un plan completo | Fácil de equivocar; ya hay «Mover» |
| 53 | 3 | Contraer o abrir todo | Estaba | Rápido | — |

### E. Ficha de la tarea
| N° | P | Requerimiento | Estado | A favor | En contra |
|---|---|---|---|---|---|
| 54 | 1 | Historial: quién cambió qué y cuándo | Hoy | Se puede volver atrás | Solo desde que se suba |
| 55 | 1 | Cancelar una tarea sin darla por terminada | Hoy | Las cifras dicen la verdad | Hay que distinguir cancelar de archivar |
| 56 | 1 | Fechas rápidas: hoy, mañana, en 7 días | Hoy | Poner fecha cuesta un clic | — |
| 57 | 1 | Quitar la fecha o el responsable | Hoy | Antes el responsable no se podía quitar | Puede quedar sin dueño |
| 58 | 1 | Copiar el enlace de la tarea | Hoy | Se manda por WhatsApp y abre justo ahí | Pide sesión iniciada |
| 59 | 1 | El botón atrás cierra la tarea y no sale del módulo | Hoy | Lo que la gente espera, sobre todo en celular | — |
| 60 | 1 | Dos personas no se pisan la descripción | Hoy | No se pierde lo escrito | Una pregunta cuando pasa |
| 61 | 2 | Lo mismo en título y fecha | Falta | Completa la protección | Se corrige fácil y ya queda en el historial |
| 62 | 1 | Preguntar antes de borrar subtarea, comentario o archivo | Hoy | Evita pérdidas por un clic | Un clic más |
| 63 | 1 | Decir si la tarea ya no existe | Hoy | Antes giraba para siempre | — |
| 64 | 2 | Quién la creó y quién la tiene | Hoy | Se sabe a quién preguntar | — |
| 65 | 1 | Pegar imágenes en descripción y comentarios | Estaba | Una captura explica más | Ocupa la base de datos |
| 66 | 2 | Marcar «espera a un tercero» con motivo | Falta | Separa lo botado de lo que espera | Estado nuevo en la base |
| 67 | 2 | Lista de verificación simple dentro de la tarea | Falta | Pasos chicos sin crear subtareas | Dos formas de hacer lo mismo |
| 68 | 3 | Tiempo estimado y dedicado | Falta | Sirve para cobrar y planificar | Nadie lo llena sin una regla |

### F. Crear
| N° | P | Requerimiento | Estado | A favor | En contra |
|---|---|---|---|---|---|
| 69 | 1 | Crear con responsable, fecha, prioridad y subtareas | Estaba | Todo en una pantalla | — |
| 70 | 1 | Avisar si ya hay una parecida | Hoy | Había 7 grupos de títulos repetidos | A veces es a propósito |
| 71 | 1 | Impedir la tarea doble por doble clic | Estaba | Un pedido, una tarea | — |
| 72 | 1 | Plantillas con pasos y plazos | Estaba | Procedimientos iguales | Alguien debe mantenerlas |
| 73 | 1 | Importar desde Excel | Estaba | Cargar un plan completo | Trae los errores de la planilla |
| 74 | 1 | Tareas que se repiten cada mes | Falta | F29 y cierres salen solos | Si nadie las cierra, se acumulan |
| 75 | 2 | Crear desde un correo o un WhatsApp | Falta | El pedido no se pierde | Entra ruido; la bandeja de correo aún no recibe |
| 76 | 2 | Vincular empresa al crear | Estaba | Se ve en la ficha del cliente | Hoy nadie lo usa |
| 77 | 2 | Proponer la empresa según el título | Falta | Resuelve el punto anterior | Puede acertar mal; la persona confirma |
| 78 | 2 | Duplicar una tarea | Falta | Rápido para casos iguales | Para eso están las plantillas |
| 79 | 3 | Dictar la tarea por voz | Falta | Cómodo en celular | El teclado del teléfono ya lo hace |

### G. Comentar y avisar
| N° | P | Requerimiento | Estado | A favor | En contra |
|---|---|---|---|---|---|
| 80 | 1 | Comentar con varias líneas | Hoy | Antes Enter lo mandaba a medias | Enter envía; Mayús+Enter baja de línea |
| 81 | 1 | Los enlaces se pueden pulsar | Hoy | Un clic | Solo http y https, por seguridad |
| 82 | 1 | Avisar al asignar, comentar, revisar y completar | Estaba | Nadie se entera tarde | Muchos avisos |
| 83 | 1 | Un solo aviso por persona al cambiar varias | Hoy | 50 tareas no son 50 avisos | Menos detalle |
| 84 | 1 | Resumen de avisos por correo, agrupado | Estaba | Llega aunque no entre | Correo de más |
| 85 | 1 | Aviso en vivo en la campana | Estaba | Inmediato | — |
| 86 | 1 | Avisar un día antes de vencer y al vencer | Falta | Hoy la fecha pasa en silencio | Con 107 vencidas hay que partir agrupado |
| 87 | 2 | Mencionar a alguien con @ | Falta | Se pregunta a quien corresponde | Más avisos |
| 88 | 2 | Editar un comentario propio | Falta | Corregir un error | Debe quedar marcado como editado |
| 89 | 2 | Silenciar una tarea | Falta | Menos ruido | Se puede perder algo |
| 90 | 3 | Responder a un comentario puntual | Falta | Orden en hilos largos | Más complejo de leer |
| 91 | 2 | Resumen semanal para el jefe de proyecto | Falta | Qué avanzó y qué no, sin preguntar | Otro correo |

### H. Inicio, equipo y proyectos
| N° | P | Requerimiento | Estado | A favor | En contra |
|---|---|---|---|---|---|
| 92 | 1 | Cada número de Inicio abre exactamente esas tareas | Hoy | El número y la lista no se contradicen | — |
| 93 | 1 | Inicio cuenta las subtareas | Hoy | Muestra la carga real | Los números suben de golpe |
| 94 | 1 | «Para ordenar»: sin movimiento, sin fecha, sin dueño, madre cerrada | Hoy | Una lista de aseo | — |
| 95 | 1 | «Vencen hoy» muestra su número | Hoy | Estaba siempre vacío | — |
| 96 | 1 | Lo de otro del equipo, para administradores | Estaba | Seguimiento | Puede sentirse como control |
| 97 | 2 | Carga por persona: abiertas, atrasadas y sin fecha | Parcial | Reparto justo | Existe filtrando, falta en una sola tabla |
| 98 | 1 | Avance del proyecto sin contar canceladas | Hoy | Cifra correcta | — |
| 99 | 1 | Ver el árbol de un proyecto | Estaba | Todo junto | — |
| 100 | 2 | Avisar de proyectos con el mismo nombre | Falta | Hay uno repetido hoy | — |
| 101 | 3 | Cuántas se cierran por semana | Falta | Se ve si el atraso baja | Invita a cerrar por cerrar |
| 102 | 2 | Días que tarda una tarea en cerrarse | Falta | Ayuda a comprometer fechas | El historial recién empieza |

### I. Celular y teclado
| N° | P | Requerimiento | Estado | A favor | En contra |
|---|---|---|---|---|---|
| 103 | 1 | Estado, responsable y fecha visibles en celular | Hoy | Antes solo se veía el título | Filas más altas |
| 104 | 1 | Nada se sale del ancho del celular | Hoy | Se lee sin arrastrar de lado | — |
| 105 | 2 | «/» busca, «n» crea y Esc cierra | Hoy | Rápido para quien vive ahí | Hay que saberlo |
| 106 | 2 | Los atajos no actúan mientras se escribe | Hoy | No borra lo escrito | — |
| 107 | 3 | Usar sin conexión | Falta | Terreno | Caro y con choques de versiones |

### J. Archivar, borrar y permisos
| N° | P | Requerimiento | Estado | A favor | En contra |
|---|---|---|---|---|---|
| 108 | 1 | Archivar y recuperar una rama completa | Estaba | No se pierde nada | — |
| 109 | 1 | «Limpiar completadas» archiva en vez de borrar | Hoy | Se puede recuperar | La base guarda más |
| 110 | 1 | Borrar pide confirmación y dice cuántas subtareas arrastra | Estaba | Se sabe qué se pierde | Un clic más |
| 111 | 2 | Papelera de 30 días | Falta | Red de seguridad | Archivar ya cubre casi todo |
| 112 | 2 | Archivar solas las cerradas hace más de 90 días | Falta | Listas livianas | Alguien puede buscarlas y no verlas |
| 113 | 1 | Tarea privada para los involucrados | Estaba | Sueldos y temas delicados | — |
| 114 | 1 | Activar de verdad el bloqueo por permisos | Parcial | Hoy solo anota lo que habría bloqueado | Puede cortar algo legítimo; revisar antes |

## No funcionales

### K. Seguridad y privacidad
| N° | P | Requerimiento | Estado | A favor | En contra |
|---|---|---|---|---|---|
| 115 | 1 | Cada organización ve solo lo suyo, también al cambiar varias | Hoy | Probado con otra organización | — |
| 116 | 1 | Nadie cambia una tarea que no puede ver | Hoy | Tampoco al cambiar varias juntas | — |
| 117 | 1 | El historial no guarda el texto de la descripción | Hoy | Hay tareas con claves pegadas | Dice que cambió, no qué decía |
| 118 | 1 | Avisar al escribir algo que parece una clave | Falta | Hoy se escriben claves en tareas | Falsos avisos |
| 119 | 1 | Sacar las claves que ya están escritas | Falta | Riesgo real | Hay que revisarlas a mano y rotarlas |
| 120 | 1 | El Excel exportado no ejecuta fórmulas | Hoy | Cierra un ataque conocido | Un apóstrofo visible en pocos casos |
| 121 | 1 | Un enlace escrito no puede ejecutar código | Hoy | Probado | — |
| 122 | 1 | Validar datos y tamaños en el servidor | Estaba | Nada mal escrito llega a la base | — |
| 123 | 2 | Revisar el tipo real de los archivos | Falta | Evita archivos disfrazados | Puede rechazar alguno válido |

### L. Datos correctos
| N° | P | Requerimiento | Estado | A favor | En contra |
|---|---|---|---|---|---|
| 124 | 1 | Una sola regla de «atrasada» en todo Octopus | Hoy | Antes cada pantalla contaba distinto | — |
| 125 | 1 | Vence por día de Chile, no por hora | Hoy | Lo de hoy no sale atrasado | — |
| 126 | 1 | Lo cancelado nunca figura atrasado | Hoy | Menos rojo falso | — |
| 127 | 1 | Las fechas se guardan en hora de Chile | Estaba | Las 18:00 son las 18:00 | — |
| 128 | 1 | Un cambio de varias se hace completo o no se hace | Hoy | No queda a medias | — |
| 129 | 1 | Corregir el título de una cerrada no cambia su fecha de cierre | Estaba | Las cifras del mes no se mueven | — |
| 130 | 2 | Ordenar los datos de hoy: 34 huérfanas, 173 sin fecha y 7 grupos repetidos | Falta | Sin eso las cifras no sirven | Lo decide el equipo, no el sistema |

### M. Rendimiento
| N° | P | Requerimiento | Estado | A favor | En contra |
|---|---|---|---|---|---|
| 131 | 1 | Buscar y filtrar en el servidor | Estaba | No depende del equipo | — |
| 132 | 1 | Una respuesta lenta no pisa a una más nueva | Hoy | Se ve lo que se pidió | — |
| 133 | 1 | Máximo 200 tareas por cambio | Hoy | No bloquea la base | Hay que repetir si son más |
| 134 | 2 | Índice para tareas por organización y estado | Falta | Más rápido al crecer | Con 975 tareas no se nota |
| 135 | 2 | Sacar los archivos de la base de datos | Falta | Respaldos livianos | Trabajo mayor; hoy 25 MB por tarea |
| 136 | 2 | Lista en menos de 1 segundo con 5.000 tareas | Falta | Margen para dos años | Falta medirlo |

### N. Uso y accesibilidad
| N° | P | Requerimiento | Estado | A favor | En contra |
|---|---|---|---|---|---|
| 137 | 1 | Una falla se dice y se puede reintentar | Hoy | Antes parecía que no había tareas | — |
| 138 | 1 | Volver a la lista en el mismo punto | Estaba | No se pierde el lugar | — |
| 139 | 2 | Los colores siempre van con texto | Parcial | Se entiende sin distinguir colores | Falta una revisión completa |
| 140 | 2 | Todo se puede usar con teclado | Parcial | Accesible y rápido | Arrastrar no tiene equivalente en todas partes |
| 141 | 2 | Probado con lector de pantalla | Falta | Accesible | Falta hacerlo |
| 142 | 2 | Misma letra, colores y botones que el resto | Estaba | No se siente otro sistema | — |

### O. Pruebas, operación y documentación
| N° | P | Requerimiento | Estado | A favor | En contra |
|---|---|---|---|---|---|
| 143 | 1 | Pruebas que no tocan la base real | Hoy | Se corren a cualquier hora | El esquema de prueba se debe actualizar |
| 144 | 1 | Pasar las pruebas antiguas a esa misma base | Parcial | Las 6 antiguas escriben en la base configurada | Trabajo de un día; lo principal ya se cubrió |
| 145 | 1 | Revisión en navegador en computador y celular | Hoy | Se ve lo que ve la persona | — |
| 146 | 1 | Sin cambios en la base de datos | Hoy | Se sube y se devuelve sin riesgo | Limita lo que se puede agregar |
| 147 | 2 | Cada acción queda en la bitácora | Hoy | Se sabe quién fue | — |
| 148 | 2 | La bitácora no llena la actividad reciente | Hoy | El Dashboard sigue legible | — |
| 149 | 2 | Manual de una página para el equipo | Hoy | Al final de este documento | Hay que mantenerlo |
| 150 | 2 | Respaldo probado antes de sacar claves o borrar | Falta | Condición para la limpieza | Depende de una persona del equipo |

## Qué sigue, en orden

1. Revisar en producción lo de hoy.
2. Una hora del equipo en «Para ordenar» (130).
3. Aviso de vencimiento agrupado (86) y tareas que se repiten (74): lo que más falta.
4. «Espera a un tercero» (66), para que «Sin movimiento» muestre solo lo botado.
5. Aviso de claves (118) y su limpieza (119), con respaldo antes (150).

## Manual de una página

- **Empezar el día:** Tickets › Inicio. Cada número abre esas tareas.
- **Ordenar:** Inicio › «Para ordenar». Elegir varias, cambiarlas juntas y, si algo salió mal, «Deshacer».
- **Elegir un tramo:** marcar la primera, apretar Mayús y marcar la última.
- **Compartir una vista o una tarea:** copiar la dirección del navegador, o «Copiar enlace» en la tarea.
- **No se va a hacer:** cancelar. **Ya se hizo y molesta:** archivar.
- **¿Quién cambió esto?:** al final de la tarea, en Historial.
- **Atajos:** «/» busca, «n» crea y Esc cierra.
