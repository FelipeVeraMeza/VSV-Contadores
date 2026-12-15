# F29 · Propuesta del SII en nuestra base · requerimientos (14-12-2026)

Pedido de Felipe: la información que lee el robot en «Declarar y Pagar F29» tiene que quedar en nuestra base de datos, para saber qué valores tiene cada cliente y decidir bien. Este documento trae dos cosas: la comparación real de ENTRE PLANCHAS SPA de noviembre 2026 (la foto del SII contra lo que tenemos) y 30 requerimientos (20 funcionales y 10 no funcionales), cada uno con su pro y su contra.

Lo que ya está hecho va marcado como **Hecho**. La migración de las tablas está lista en `src/DatabaseThings/migrations/2026-12-14_f29_propuesta_sii.sql` y todavía **no está aplicada**.

---

## 1. Entre Planchas, noviembre 2026: la foto del SII contra lo que tenemos

Propuesta leída por el robot en vivo el 14-12-2026. «Sistema» es el F29 guardado en `f29_declaracion`.

| Cód. | Línea | SII | Sistema | Diferencia | ¿Coincide? |
|---|---|---:|---:|---:|---|
| 111 | Boletas (IVA) | 3.942.168 | — | — | (detalle del SII) |
| 759 | Comprobantes de pago electrónico (IVA) | 42.151 | — | — | (detalle del SII) |
| **538** | **Total débitos** | **3.984.319** | **3.984.319** | 0 | ✅ Ventas cuadran |
| 520 | Facturas recibidas (IVA) | 1.790.162 | — | — | (detalle) |
| 528 | Notas de crédito recibidas (IVA) | 6.686 | — | — | (detalle) |
| **511** | **Con derecho a crédito (520 − 528)** | **1.783.476** | **1.783.476** | 0 | ✅ Compras cuadran |
| 504 | Remanente mes anterior | 1.137.167 | 954.625 | −182.542 | ❌ |
| 537 | Total créditos | 2.920.643 | 2.738.101 | −182.542 | ❌ (por el 504) |
| 89 | IVA determinado | 1.063.676 | 1.246.218 | +182.542 | ❌ (por el 504) |
| 563 | Base PPM | 20.970.100 | 20.970.085 | −15 | ✅ redondeo |
| 115 | Tasa PPM | 0,125 % | 0 % (sin dato) | — | ❌ falta cargar |
| 62 | PPM | 26.213 | 0 | −26.213 | ❌ |
| 151 | Retención honorarios | 827.440 | 0 | −827.440 | ❌ |
| **91** | **Total a pagar** | **1.917.329** | **1.246.218** | **−671.111** | ❌ |

**Conclusiones:**

1. **Las compras y ventas coinciden exactas.** El RCV que descargamos es el mismo que ve el SII (débito 538 y crédito 511 al peso). El problema no está en los documentos del mes.
2. **Remanente: −182.542.** Nosotros arrastramos 954.625 desde nuestro F29 de octubre, y el SII trae 1.137.167, que sale del F29 que realmente se presentó. Nuestro octubre muestra ventas netas de $1.328.118, contra $20.970.085 en noviembre. Lo más probable es que a octubre le falten las boletas, así que se calculó con datos incompletos. Ver RF05 y RF19.
3. **PPM: −26.213.** El cliente no tiene la tasa cargada. El SII usa 0,125 %. Ver RF06.
4. **Retención de honorarios: −827.440.** El SII suma las boletas de honorarios recibidas: brutos $5.425.906 y retención $827.440, según el asistente «Boletas de Honorarios». Nosotros tenemos los honorarios en 0. Ver RF07.
5. La suma 182.542 + 26.213 + 827.440 da 1.036.195. Esa cifra no es igual a 671.111, y la cuenta sí cierra con el signo de cada diferencia: el remanente nos hace calcular **más** IVA (+182.542) y PPM y retención nos hacen calcular **menos** (−853.653). El neto es −671.111.

---

## 2. Requerimientos funcionales (RF)

| # | Requerimiento | Pro | Contra | Prioridad |
|---|---|---|---|---|
| RF01 | **Guardar cada lectura en tablas propias**: `f29_propuesta_sii` (una fila por lectura) y `f29_propuesta_linea` (un código por fila, con el valor del SII, el nuestro y la diferencia). | Se puede consultar por cliente, mes y código: «¿quién tiene PPM distinto del SII?» se responde con un SELECT. | Una migración más, y escribir en dos lados (evento + tablas) mientras conviven. | Alta · migración lista |
| RF02 | **Foto de nuestro cálculo** (`calculo_sistema`) en el momento de leer. | Si después se recalcula, se sigue sabiendo contra qué se comparó y por qué se decidió algo. | Datos repetidos: el mismo débito queda en dos tablas. | Alta |
| RF03 | **Compras y ventas como primer control**: 538 contra el débito y 511 contra el crédito, con tolerancia de $10. Si no cuadran, «Marcar guardado» pide un motivo. | Evita declarar con el RCV incompleto, el error más caro. **Hecho en pantalla.** | Hay casos legítimos (documentos fuera de plazo, reclamados) que obligan a escribir un motivo. | Alta · parte hecha |
| RF04 | **Botón «Usar lo del SII»** en las líneas que no cuadran (504, 115, 151…). Copia el valor a nuestra cifra con un motivo automático («tomado de la propuesta del SII del 14-12»). | Se corrige con un clic y queda la traza de dónde salió. | Puede tapar un error nuestro que convendría entender, por ejemplo un mes anterior mal calculado. | Alta |
| RF05 | **Alerta «el mes anterior no coincide con lo presentado»**: si nuestro remanente ≠ 504 del SII, el mes anterior queda marcado para revisar. | Encuentra meses mal calculados, como octubre de Entre Planchas, antes de que se arrastren. | Más avisos en pantalla; si el SII reajusta por UTM puede haber falsos positivos pequeños. | Alta |
| RF06 | **Tasa PPM desde el asistente PPM**: si la ficha no tiene tasa (115), proponer la del SII (0,125 %) y guardarla en la ficha con confirmación. | Termina con el «PPM $0» en toda la cartera, que es una alerta abierta desde noviembre. | La tasa del SII puede no ser la que el contador quiere (rebaja Pro Pyme, suspensión): por eso con confirmación y no automática. | Alta |
| RF07 | **Honorarios desde las BHE recibidas**: llenar honorarios brutos y retención (151) con el robot de boletas de honorarios (en main 6a06557). | Cierra la mayor diferencia (827.440) con datos del propio SII. | Depende de que el robot de BHE se haya corrido para ese mes; si no, sigue en 0. | Alta |
| RF08 | **Guardar lo que muestra cada asistente** (PPM: base, tasa, PPM; Honorarios: brutos, retención, líquido; Boletas: resumen) en `asistentes`. | Explica de dónde sale cada número del SII sin volver a entrar. | JSON variable: si el SII cambia la pantalla, cambia la forma. | Media |
| RF09 | **Estado «Guardado en el SII» automático** cuando el robot confirma «Guardar Formulario». | Un paso menos para el equipo, y el estado dice la verdad. | Si la detección falla, queda un estado falso. Solo debe cambiar con la confirmación real del SII (petición de guardar + mensaje). | Media |
| RF10 | **Historial de lecturas por mes**: cuántas veces se leyó y cómo cambió el total del SII entre lecturas. | Se ve si el cliente emitió o recibió documentos después de la primera lectura. | Más pantalla que mantener. | Media |
| RF11 | **«Iniciar» para toda la cartera del mes**, en cola, de a una empresa por RUT. | Escala: hoy cada F29 se hace a mano, uno por uno. | ~3 minutos por empresa; el SII puede bloquear por exceso de sesiones si se apura. | Media |
| RF12 | **Tablero de cartera**: total SII contra total sistema por cliente, con filtros «no cuadra», «sin leer» y «guardado». | Dice en un vistazo dónde mirar primero. | Hay que mantener la consulta rápida con muchas empresas (vista + índices). | Media |
| RF13 | **Reporte de diferencias recurrentes** por código y por cliente (por ejemplo «151 distinto en 12 clientes»). | Muestra problemas de proceso (honorarios que nunca se cargan, tasas faltantes). | Sirve recién con varios meses de datos guardados. | Media |
| RF14 | **Aviso al cliente con el total del SII** cuando el formulario ya está guardado. | El cliente ve el monto que de verdad va a pagar. | Si alguien cambia el formulario en el SII después, el aviso queda viejo: hay que mostrar la fecha de la lectura. | Media |
| RF15 | **Leer el F29 presentado del mes anterior** (consulta de declaraciones) para tomar el remanente oficial (77). | Fuente oficial del remanente; evita arrastrar errores. | Otro robot y otra pantalla del SII que mantener. | Media |
| RF16 | **«Declaración vigente» → marcar declarado** leyendo el folio y la fecha del F29 presentado. | Cierra los meses que alguien declaró directo en el SII. | Hay que distinguir rectificatorias; un error marcaría como cerrado algo pendiente. | Media |
| RF17 | **Catálogo de códigos F29** (tabla `f29_codigo`: código, glosa, si es monto, cantidad o tasa). | Glosas en las líneas que el SII trae sin nombre (151, 563…) y se dejan de leer como montos las cantidades (756 = 2). | Hay que mantenerlo cuando el SII cambie el formulario (una vez al año, aprox.). | Media |
| RF18 | **Postergación del IVA** (755/756): registrar si el cliente la usa y el monto. | Dato necesario para el flujo de caja del cliente y para el mes siguiente. | Pocos clientes la usan; agrega una decisión más al flujo. | Baja |
| RF19 | **Recalcular el mes anterior** cuando se detecta que sus documentos estaban incompletos (octubre con 1,3 M de ventas). | Arregla la causa del remanente distinto, no solo el síntoma. | Si el mes anterior ya fue declarado, recalcularlo puede confundir: debe quedar como «revisión», sin cambiar lo declarado. | Media |
| RF20 | **Permisos**: solo los administradores pueden «Iniciar» y guardar en el SII; los consultores ven la propuesta y la comparación. | Nadie guarda en el SII de un cliente por error. | Los consultores dependen de un administrador para refrescar. | Alta · hecho (requireAdmin) |

## 3. Requerimientos no funcionales (RNF)

| # | Requerimiento | Pro | Contra | Prioridad |
|---|---|---|---|---|
| RNF01 | **Nunca enviar**: triple barrera. El botón «Enviar Declaración» está prohibido en el código, la red corta envío y pago, y hay una prueba que lo verifica. | Imposible declarar por accidente. **Hecho.** | Si el SII cambia el nombre de un botón, el robot se detiene (falla cerrado) y hay que ajustarlo. | Alta · hecho |
| RNF02 | **La sesión del SII siempre se cierra** (autTermino), también si la pestaña se pierde, y hay un candado por RUT. | No se bloquea la clave del cliente por sesiones colgadas. **Hecho.** | Cada lectura es una sesión nueva: lento si se lee muchas veces. | Alta · hecho |
| RNF03 | **Credenciales**: solo la «Clave SII · Empresa», cifrada; nunca en logs, capturas ni en la base en claro. | Cumple el trato con el cliente y la ley de datos. | Depurar es más difícil (no se ve qué clave se usó). | Alta · hecho |
| RNF04 | **Trazabilidad**: quién inició, cuándo, cuánto demoró y con qué versión del robot (`usuario_id`, `duracion_ms`). | Si algo sale mal se sabe quién, cuándo y con qué versión. | Columnas extra. | Alta |
| RNF05 | **Resiliencia**: si el SII se pega en «Cargando», recarga a los 15 s (hasta 2 veces); clave rechazada = sin reintentos. | Funciona con el SII lento sin bloquear la clave. **Hecho.** | Una lectura con problemas puede tardar 2–3 minutos más. | Alta · hecho |
| RNF06 | **Rendimiento**: una lectura en menos de 4 minutos; en cola, 1 por RUT y máximo 2 a la vez. | Previsible para el equipo y no satura el SII. | Leer 100 clientes toma horas: hay que correrlo de noche o por lotes. | Media |
| RNF07 | **Idempotencia**: leer de nuevo agrega una fila y no pisa la anterior; guardar dos veces el formulario no rompe nada. | Se puede reintentar sin miedo. | La tabla crece; se resuelve con la vista «última lectura». | Media |
| RNF08 | **Evidencia**: capturas (PNG/HTML) de cada paso, solo en modo depuración o al fallar, guardadas 30 días. | Si el SII cambia, se ve qué mostró sin volver a entrar. | Espacio, y las capturas tienen datos tributarios del cliente: acceso restringido. | Media |
| RNF09 | **Pruebas con la copia local del SII** en cada cambio. Cada pantalla nueva del SII se agrega a la copia con la captura real. | Se prueba sin tocar el SII ni la clave del cliente. **Hecho (12 pruebas).** | La copia puede quedar desactualizada respecto del SII real. | Alta · hecho |
| RNF10 | **Conservación**: las lecturas se guardan al menos 6 años (plazo de fiscalización del SII), separadas por organización (`organizacion_id`). | Respaldo ante una fiscalización; cada oficina ve solo lo suyo. | Volumen: ~30 líneas por lectura; con índices no es problema. | Media |

---

## 4. Orden sugerido

1. Aplicar la migración (Felipe) y escribir las tablas desde `leerPropuestaSiiF29` (RF01, RF02, RNF04).
2. RF06 (tasa PPM) y RF07 (honorarios), porque son las dos diferencias más grandes en toda la cartera.
3. RF05 + RF19: revisar octubre de Entre Planchas, que es el origen del remanente distinto.
4. RF04 (usar lo del SII) y RF12 (tablero).
