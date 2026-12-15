# F29 · Propuesta del SII · revisión y 50 requerimientos (v2, 14-12-2026)

Pedido de Felipe: revisar **todo** lo que muestra el SII en «Declarar y Pagar F29» y mejorar el módulo mirando como contador, como QA y como jefe de proyecto. Ventas, compras y honorarios tienen que coincidir con el SII; si no coinciden, el robot no guarda el formulario.

Este documento trae:

1. La revisión línea por línea de lo que trajo el SII (Entre Planchas, noviembre 2026).
2. Lo que ya está hecho.
3. 50 requerimientos: 34 funcionales y 16 no funcionales. Cada uno lleva su pro, su contra, su prioridad y la mirada desde la que sale (C = contador, QA, JP = jefe de proyecto).
4. El orden sugerido y los criterios para dar el módulo por terminado.

---

## 1. Todo lo que sale en el SII (Entre Planchas, noviembre 2026)

El robot guardó 75 líneas de la propuesta en `f29_propuesta_linea`, más tres asistentes. De esas 75, 20 traen un valor; el resto viene vacío, que en el SII significa $0.

### 1.1 Líneas con valor

| Cód. | Qué es | SII | Sistema | ¿Cuadra? | Qué hacemos hoy |
|---|---|---:|---:|---|---|
| 111 | Boletas (IVA débito) | 3.942.168 | — | — | Solo se muestra |
| 759 | Comprobantes de pago electrónico (IVA) | 42.151 | — | — | Solo se muestra |
| **538** | **Total débitos** (111 + 759) | **3.984.319** | **3.984.319** | ✅ | Se compara y frena el guardado |
| 520 | Facturas recibidas (IVA) | 1.790.162 | — | — | Solo se muestra |
| 528 | Notas de crédito recibidas (IVA) | 6.686 | — | — | Solo se muestra |
| **511** | **Con derecho a crédito** (520 − 528) | **1.783.476** | **1.783.476** | ✅ | Se compara y frena el guardado |
| 504 | Remanente del mes anterior (ya reajustado) | 1.137.167 | 1.137.167 | ✅ | Se toma del SII; nuestro octubre daba 954.625 |
| 537 | Total créditos | 2.920.643 | 2.920.643 | ✅ | Se compara |
| 89 | IVA determinado | 1.063.676 | 1.063.676 | ✅ | Se compara |
| 563 | Base PPM (ingresos del mes) | 20.970.100 | 20.970.085 | ✅ ($15, redondeo) | Se compara con tolerancia de $100 |
| 115 | Tasa PPM | 0,125 % | 0,125 % | ✅ | Se toma del SII si la ficha no la tiene |
| 62 / 68 | PPM | 26.213 | 26.213 | ✅ | Se compara |
| **151** | **Retención de honorarios** | **827.440** | **827.440** | ✅ | Se compara y frena el guardado; sale de las 101 boletas recibidas |
| 547 / 595 | Subtotal determinado | 1.917.329 | — | — | No se compara |
| **91** | **Total a pagar en plazo** | **1.917.329** | **1.917.329** | ✅ | Se compara |
| 756 | (cantidad) | 2 | — | — | Sin uso: es una cantidad, no un monto |
| 773 | (cantidad) | 120 | — | — | Sin uso |
| 778 | (cantidad) | 612 | — | — | Sin uso |
| 779 | — | 0 | — | — | Sin uso |

### 1.2 Lo que muestran los asistentes

- **PPM.** Trae la base (563), la tasa (115) y el PPM (62). También trae «Acogido a suspensión PPM» (pérdida del art. 90) y el aviso de la tasa rebajada Pro Pyme. El robot acepta con «Aceptar PPMO Neto Determinado».
- **Boletas de honorarios.** Lista boleta por boleta, con bruto, retención del emisor, retención del receptor y líquido. Totales: bruto $5.425.906, retención del receptor $827.440, líquido $4.598.466. Coincide con nuestras 101 boletas de `honorario_recibido`. Hay además una sección de **boletas manuales**, con el botón «No tengo información manual que declarar».
- **Boletas de venta (resumen del Registro de Venta).** Abre en otra pestaña, con los tipos 35, 38, 39, 41 y 48. El robot leyó la pantalla con los valores **vacíos**: no esperó a que cargaran. Hay que arreglarlo (RF09).

### 1.3 Problemas que encontró la revisión

1. **Números de boleta leídos como códigos.** En el asistente de honorarios, los folios 61, 86, 87, 95, 96 y 102–106 quedaron como «códigos» sin valor. También el 102 quedó guardado como línea de la propuesta. → RF31 (catálogo de códigos).
2. **Glosas con caracteres rotos.** La línea 818 se guardó como «Liquidaci�n». → RNF12.
3. **Glosas vacías.** Los códigos 62, 115, 151, 563, 48 y otros no traen nombre, porque el SII los muestra sin glosa en la misma fila. → RF31.
4. **El detalle no se compara.** Solo se comparan los totales (538, 511, 151). Si un documento falta en un tipo y sobra en otro, el total puede cuadrar por casualidad. → RF02, RF03.
5. **Nuestro octubre está incompleto.** Ventas netas de $1,3 millones, contra $21 millones en noviembre. Por eso el remanente nuestro no coincidía; hoy se usa el del SII. → RF12.

### 1.4 Segunda empresa: MR. PASTA SPA, noviembre 2026 (en vivo, 14-12-2026)

| Cód. | Qué es | SII | Sistema | ¿Cuadra? |
|---|---|---:|---:|---|
| 502 / 111 / 759 / 510 | Facturas 3.509.210 + boletas 718.107 + comprobantes 8.661.412 − notas de crédito 3.022.508 | | | |
| **538** | **Total débitos** | **9.866.221** | **9.866.221** | ✅ |
| 520 / 528 | Facturas recibidas 6.733.120 − notas de crédito 256.088 | | | |
| **511** | **Con derecho a crédito** | **6.477.032** | **6.477.032** | ✅ |
| 89 | IVA determinado | 3.389.189 | 3.389.189 | ✅ |
| 563 / 115 / 62 | Base 51.927.479 × 0,125 % = PPM | 64.909 | 64.909 | ✅ |
| **151** | **Retención de honorarios** | **7.198** | **0** | ❌ |
| 556 / 543 / 598 | IVA anticipado del período / anticipo a imputar | 50.880 | — | ❌ no lo calculamos |
| 595 | Subtotal (89 + 62 + 151) | 3.461.296 | — | |
| **91** | **Total a pagar** (595 − 598) | **3.410.416** | **3.454.098** | ❌ +43.682 |

**Resultado:** el robot aceptó el PPM y leyó la propuesta. **No guardó el formulario**, porque los honorarios no coinciden: «no coinciden los honorarios (sistema $0, SII $7.198, diferencia −$7.198)». Es lo que se pidió.

**Por qué no cuadra el total (+43.682 = +50.880 − 7.198):**

1. **Honorarios (−7.198):** no hemos bajado las boletas de honorarios recibidas de MR. PASTA de noviembre. El asistente «Boletas de Honorarios» del SII aparece como «No realizado». Se arregla corriendo el robot de boletas de honorarios para esa empresa y ese mes.
2. **IVA anticipado (+50.880):** MR. PASTA paga IVA anticipado en algunas compras; en una fábrica de pastas lo más probable es la harina (cambio de sujeto). Ese anticipo se descuenta del total en el F29 (líneas 556, 543 y 598). Nuestro cálculo no lo tiene. → RF33. **15-12-2026, primera parte hecha:** el sistema toma el 598 de la propuesta leída y lo descuenta del total (no pasa del IVA a pagar; escrito a mano manda); MR. PASTA 11-2026 quedó en $3.410.416, igual que el SII, con la boleta de noviembre (151 = $7.198).

**Otro hallazgo:** la primera corrida falló porque zeus.sii.cl cortó la conexión al bajar uno de sus scripts. La aplicación del F29 se quedó en «Cargando la aplicación» aunque se recargara. Ahora el robot baja esos archivos con hasta 4 reintentos, y la segunda corrida entró sin problemas.

---

## 2. Lo que ya está hecho (en main)

| Qué | Commit |
|---|---|
| Botón «Iniciar»: entra con la clave de la empresa, acepta el PPM, lee y guarda el formulario como borrador. **Nunca envía.** | 56c7436, 2e91bb1 |
| Probado en vivo con Entre Planchas: el SII respondió «Se han guardado tus datos… borrador». | 2e91bb1 |
| La propuesta queda en tablas (`f29_propuesta_sii`, `f29_propuesta_linea`, vista `f29_propuesta_ultima`). La migración ya está aplicada. | 2e91bb1 |
| Nuestro cálculo usa el remanente 504 y la tasa 115 del SII, y la retención de las boletas de honorarios. | 2e91bb1 |
| Ventas (538), compras (511) y honorarios (151) se comparan contra el SII. | 2e91bb1 |
| **Si alguno no coincide, el robot no guarda** y avisa qué revisar, con las cifras. | 66de25a |
| Si la página se recarga y vuelve al período, el robot lo elige de nuevo. | 2e91bb1 |
| Si zeus.sii.cl corta un script, el robot lo baja de nuevo (hasta 4 intentos). | (este cambio) |
| Probado en vivo con una segunda empresa (MR. PASTA): ventas y compras cuadran, honorarios no, y el robot **no guardó**. | (este cambio) |
| 22 pruebas automáticas contra una copia local del SII. | 66de25a |
| **El PPM se acepta solo si es correcto** (Felipe, 15-12-2026: «debe solo leer y ver si la información es correcta nomás y en ese caso aceptar»). El robot lee la ventana y compara: 750 sin marcar, 30 vacío, base 563 contra nuestras ventas netas + exentas (hasta $100), tasa 115 contra la de la ficha o la escrita a mano, y PPM 62 (hasta $10). Si algo no coincide, aprieta «Cancelar», sigue leyendo la propuesta y **no guarda**. Una tasa que el sistema sacó de una propuesta anterior del SII no cuenta como confirmada. | (este cambio) |
| En «Para el SII», bloque «PPM contra el SII» con botón «Usar 0,125 % en la ficha» cuando lo único que falta es confirmar la tasa (cumple RF13). | (este cambio) |
| «Extraer del SII» del F29 trae también las boletas de honorarios recibidas del mes, antes de recalcular. | (este cambio) |

### Caso HM SPA, noviembre 2026 (propuesta del SII del 15-12-2026)

| Código | SII | Sistema | ¿Coincide? | Por qué |
|---|---|---|---|---|
| 538 | 583.084 | 583.084 | ✅ | |
| 511 (520 − 528) | 574.725 | 574.725 | ✅ | |
| 504 | 2.326.752 | 630.237 | ❌ | Nuestro primer F29 es de septiembre 2026 y partió con remanente 0: falta lo que el cliente traía de antes. |
| 77 | 2.318.393 | 621.878 | ❌ | Arrastra el 504. |
| 563 | 3.068.863 | 3.068.863 | ✅ | |
| 115 | 0,125 % | sin tasa | ❌ | 0 fichas tributarias en la base. |
| 62 / 91 | 3.836 | 0 | ❌ | Sin tasa. Con el robot nuevo el PPM **no se acepta** hasta confirmar la tasa. |

---

## 3. Requerimientos funcionales (34)

### 3.1 Que todo coincida con el SII (contador)

| # | Requerimiento | Pro | Contra | Prioridad | Mirada |
|---|---|---|---|---|---|
| RF01 | **No guardar si ventas, compras u honorarios no coinciden** (tolerancia $10). | Nunca queda en el SII un borrador con cifras que no revisamos. **Hecho.** | Un documento atrasado del SII frena el guardado hasta corregirlo. | Alta · hecho | C |
| RF02 | **Comparar el débito por tipo de documento**: facturas (502) con nuestros tipos 33/34, boletas (111) con 39/41, comprobantes (759) con 48, notas de crédito (510) con 61, notas de débito (513) con 56. | Dice qué tipo de documento falta, no solo que el total no cuadra. | Hay que mapear bien cada tipo y cubrir los casos raros (liquidaciones factura, ventas de inmuebles). | Alta | C |
| RF03 | **Comparar el crédito por tipo**: facturas recibidas (520), activo fijo (525), notas de débito (532), notas de crédito (528), importaciones DIN (535, 553). | Detecta facturas de activo fijo mal clasificadas o notas de crédito que faltan. | Más filas en pantalla: mostrar el detalle solo cuando el total no cuadra. | Alta | C |
| RF04 | **Comparar las cantidades de documentos** (las líneas de cantidad, junto a cada monto). | Si el monto cuadra pero la cantidad no, hay documentos en cero o duplicados. | Hay que identificar con certeza cuáles códigos son cantidades (RF31). | Media | C/QA |
| RF05 | **IVA sin derecho a crédito (514) y compras exentas (562)**: compararlos con nuestras compras con IVA no recuperable y exentas. | Evita usar como crédito IVA que no corresponde, que es un error que el SII multa. | Depende de que el RCV distinga bien «no recuperable», y no siempre viene limpio. | Media | C |
| RF06 | **Ventas exentas (142) y base PPM (563)** contra nuestras ventas netas más exentas. | La base del PPM sale de aquí; un error cambia el PPM. | Diferencias de redondeo por documento: usar tolerancia de $100 (ya está). | Media | C |
| RF07 | **Impuesto único de trabajadores (48)** contra el libro de remuneraciones o Previred del mes. | Cierra la tercera fuente del total (IVA, honorarios, remuneraciones). | Depende del módulo de Previred, que todavía no tiene el archivo real. | Alta | C |
| RF08 | **Retención del emisor contra la del receptor** en las boletas de honorarios: solo la del receptor va al 151. | Evita sumar retenciones que pagó el prestador. **Hecho en el cálculo.** | Ninguno relevante. | Alta · hecho | C |
| RF09 | **Leer bien el resumen de boletas de venta** (tipos 35, 38, 39, 41, 48): esperar a que cargue y guardar la cantidad y el total por tipo. | Compara las boletas día por día con lo que bajamos. | Esa pantalla es lenta y abre en otra pestaña: suma unos 20 segundos. | Media | QA/C |
| RF10 | **Boletas de honorarios manuales**: si el cliente tiene boletas en papel, ingresarlas y no apretar «No tengo información manual» por él. | Evita omitir retenciones de boletas manuales. | Casi nadie las usa ya; agrega una decisión al flujo. | Baja | C |
| RF11 | **Remanente: usar el del SII y avisar si el nuestro es distinto.** | El SII es la fuente oficial (viene del F29 presentado). **Hecho.** | Si el F29 presentado el mes anterior estaba mal, el error se arrastra igual. | Alta · hecho | C |
| RF12 | **Marcar el mes anterior para revisar** cuando su remanente no coincide (octubre de Entre Planchas). | Arregla la causa y no solo el síntoma. | Si el mes ya se declaró, solo puede quedar como «revisión», sin cambiar lo declarado. | Alta | C |
| RF13 | **Tasa PPM: guardarla en la ficha con confirmación** cuando la ficha no la tiene y el SII la trae. | Termina con el «PPM $0» en la cartera (122 empresas sin ficha). | La tasa del SII puede no ser la que quiere el contador (rebaja Pro Pyme, suspensión por pérdida). | Alta | C |
| RF14 | **Suspensión del PPM por pérdida (art. 90)**: leer «Acogido a suspensión» y el código 30, y avisar si el cliente tuvo pérdida el año anterior y no está acogido. | Ahorro real de caja para el cliente. | Requiere el dato del balance anterior; sin él, solo puede avisar. | Media | C |
| RF15 | **IVA postergado (755, 775, 780)**: registrar si el cliente posterga y el monto de la cuota. | Necesario para el flujo de caja y el mes siguiente. | Pocos clientes lo usan. | Baja | C |
| RF16 | **Cuadre de subtotales del SII**: comprobar que 595 = 89 + 62 + 151 + 48 y que 91 = 595 (menos créditos). | Detecta una lectura mal hecha de la página antes de confiar en ella. | Hay códigos de créditos especiales (por ejemplo Sence o gastos rechazados) que hay que conocer para que la suma cierre. | Media | QA/C |
| RF17 | **Pago fuera de plazo**: leer reajuste, intereses y multas (92, 93, 94) y avisar del recargo. | El cliente sabe cuánto le cuesta atrasarse. | Solo aplica después del día 20. | Baja | C |

### 3.2 Decidir con los datos guardados (contador y jefe de proyecto)

| # | Requerimiento | Pro | Contra | Prioridad | Mirada |
|---|---|---|---|---|---|
| RF18 | **Guardar cada lectura en tablas propias** (lectura y líneas). | Se consulta por cliente, mes y código con un SELECT. **Hecho.** | Dos lugares para lo mismo (evento y tablas) mientras conviven. | Alta · hecho | JP |
| RF19 | **Foto de nuestro cálculo** en el momento de leer. | Se sabe contra qué se comparó aunque después se recalcule. **Hecho.** | Datos repetidos. | Alta · hecho | JP |
| RF20 | **Guardar el motivo del bloqueo** en la lectura: qué fila no cuadró y por cuánto. | Se puede contar cuántos F29 se frenaron y por qué. | Hoy queda en el mensaje: pasarlo a columnas requiere una migración. | Alta | JP/QA |
| RF21 | **Botón «Usar lo del SII»** en cada línea que no cuadra, con el motivo automático. | Se corrige con un clic y queda la traza. | Puede tapar un error nuestro que convendría entender. | Media | C |
| RF22 | **Tablero de la cartera del mes**: total SII contra total sistema, con filtros «no coincide», «sin leer», «guardado en el SII» y «bloqueado». | Dice en un vistazo dónde mirar primero. | Hay que mantener rápida la consulta con 300+ declaraciones. | Alta | JP |
| RF23 | **Reporte de diferencias recurrentes** por código y por cliente («151 distinto en 12 clientes»). | Muestra problemas de proceso, no de un mes. | Sirve recién con varios meses guardados. | Media | JP |
| RF24 | **Historial de lecturas del mes**: cuántas veces se leyó y cómo cambió el total. | Se ve si el cliente emitió documentos después de la primera lectura. | Más pantalla que mantener. | Media | C |
| RF25 | **«Iniciar» para toda la cartera**, en cola, una empresa por RUT. | Escala: hoy cada F29 se hace uno por uno. | Unos 3 minutos por empresa; el SII puede bloquear si se apura. | Alta | JP |
| RF26 | **Aviso al consultor cuando el robot frena**, con el motivo y el enlace al F29. | Nadie tiene que revisar a mano si el robot guardó. | Más notificaciones: agruparlas por día. | Alta | JP |
| RF27 | **Estado «Guardado en el SII»** solo cuando el SII lo confirma (petición de guardado y mensaje). | El estado dice la verdad. | Si cambia el mensaje del SII, el estado no cambia (falla del lado seguro). | Media | C/QA |
| RF28 | **Aviso al cliente con el total del SII** una vez guardado el formulario, con la fecha de la lectura. | El cliente ve el monto real que va a pagar. | Si alguien cambia el formulario en el SII después, el aviso queda viejo. | Media | JP |
| RF29 | **Leer el F29 presentado del mes anterior** para tomar el remanente oficial (77). | Fuente oficial; evita arrastrar errores. | Otro robot y otra pantalla del SII que mantener. | Media | C |
| RF30 | **«Declaración vigente» = marcar como declarado**, con el folio y la fecha del F29 presentado. | Cierra los meses que alguien declaró directo en el SII. | Hay que distinguir rectificatorias. | Media | C |
| RF31 | **Catálogo de códigos F29** (código, glosa, si es monto, cantidad o tasa, y a qué sección pertenece). | Glosas en todas las líneas; los folios de boletas no se leen como códigos; las cantidades no se suman. | Hay que actualizarlo cuando el SII cambie el formulario (aprox. una vez al año). | Alta | QA/C |
| RF32 | **Permisos**: solo administradores inician y guardan en el SII; los consultores ven. | Nadie guarda en el SII de un cliente por error. **Hecho.** | Los consultores dependen de un administrador. | Alta · hecho | JP |
| RF33 | **IVA anticipado y cambio de sujeto** (556, 543, 598, 573): calcular el anticipo a imputar desde las facturas de compra con IVA retenido o anticipado (harina, carne, otros) y descontarlo del total. Si nos falta, compararlo con el del SII. | MR. PASTA paga $43.682 menos de lo que calculamos: sin esto, el total no cuadra en ninguna empresa que compre con anticipo. | Hay que leer el detalle de las facturas (otros impuestos del RCV) y conocer cada régimen de anticipo. **Hecho (15-12):** se usa el 598 del SII y se muestra en «Cambio de sujeto». **Falta:** calcularlo nosotros desde el RCV (otros impuestos; hoy se guardan mal como «compras exentas») para compararlo con el SII. | Alta | C |
| RF34 | **Checklist del contador antes de guardar**: RCV descargado, boletas de honorarios bajadas, remuneraciones del mes, tasa PPM confirmada, pagos conciliados. | Ordena el trabajo y evita olvidos. | Un paso más; debe marcarse solo cuando el sistema ya lo sabe. | Media | C/JP |

---

## 4. Requerimientos no funcionales (16)

| # | Requerimiento | Pro | Contra | Prioridad | Mirada |
|---|---|---|---|---|---|
| RNF01 | **Nunca enviar**: el botón está prohibido en el código, la red corta envío y pago, y una prueba lo verifica. | Imposible declarar por accidente. **Hecho.** | Si el SII cambia un botón, el robot se detiene. | Alta · hecho | QA |
| RNF02 | **La sesión del SII siempre se cierra**, también si se pierde la pestaña; un candado por RUT. | No se bloquea la clave del cliente. **Hecho.** | Cada lectura abre una sesión nueva. | Alta · hecho | QA |
| RNF03 | **Credenciales**: solo la «Clave SII · Empresa», cifrada; nunca en registros ni capturas. | Cumple con el cliente y con la ley de datos. **Hecho.** | Depurar es más difícil. | Alta · hecho | JP |
| RNF04 | **Trazabilidad**: quién inició, cuándo, cuánto demoró y con qué versión del robot. | Si algo sale mal se sabe todo. Usuario y duración **hechos**; falta la versión. | Una columna más. | Media | QA |
| RNF05 | **Resiliencia**: recargar si el SII se queda en «Cargando», elegir de nuevo el período, sin reintentos si la clave falla. | Funciona con el SII lento. **Hecho.** | Una lectura con problemas tarda 2 a 3 minutos más. | Alta · hecho | QA |
| RNF06 | **Rendimiento**: menos de 4 minutos por lectura; en cola, máximo 2 a la vez. | Previsible y no satura el SII. | 100 clientes toman horas: correr de noche o por lotes. | Media | JP |
| RNF07 | **Idempotencia**: leer de nuevo agrega una lectura sin pisar la anterior; guardar dos veces no rompe nada. | Se puede reintentar sin miedo. **Hecho.** | La tabla crece (la vista «última lectura» lo resuelve). | Media | QA |
| RNF08 | **Evidencia**: capturas de cada paso solo al fallar o en depuración, guardadas 30 días con acceso restringido. | Se ve qué mostró el SII sin volver a entrar. | Espacio, y las capturas tienen datos tributarios. | Media | QA |
| RNF09 | **Pruebas contra la copia local del SII** en cada cambio, con cada pantalla real nueva agregada a la copia. | Se prueba sin tocar el SII. **Hecho (22 pruebas).** | La copia se desactualiza si el SII cambia. | Alta · hecho | QA |
| RNF10 | **Casos reales anonimizados como pruebas**: guardar las propuestas de Entre Planchas y MR. PASTA (sin RUT ni nombres) y exigir que el cálculo dé lo mismo. | Cada arreglo futuro se prueba contra casos verdaderos. | Hay que anonimizar bien. | Alta | QA |
| RNF11 | **Vigía del SII**: una lectura diaria sin guardar de una empresa de prueba, que avise si cambia una pantalla. | Nos enteramos antes del día 20, no el día 20. | Usa una sesión del SII por día. | Media | QA/JP |
| RNF12 | **Texto bien codificado**: leer las glosas en UTF-8 y corregir las que vengan rotas («Liquidaci�n»). | Pantallas y reportes legibles. | Hay que revisar de dónde viene el error (página o lectura). | Baja | QA |
| RNF13 | **Conservación**: lecturas guardadas al menos 6 años, separadas por organización. | Respaldo ante una fiscalización. | Volumen moderado (unas 75 líneas por lectura). | Media | JP |
| RNF14 | **Indicadores del proceso**: % de la cartera que coincide, F29 frenados por motivo, tiempo por F29, F29 guardados antes del día 15. | Se mide si el módulo ayuda de verdad. | Hay que definir dónde se miran (tablero o reporte semanal). | Alta | JP |
| RNF15 | **Despliegue gradual**: piloto con 5 clientes en diciembre, después la cartera completa en enero. | Los problemas aparecen con pocos clientes. | Dos formas de trabajar durante un mes. | Alta | JP |
| RNF16 | **Calendario del F29**: leer hasta el día 15, revisar hasta el 18 y que el cliente pague antes del 20 (vencimiento). | Ordena al equipo y deja margen ante una caída del SII. | Requiere que el RCV y las boletas estén descargados antes. | Alta | JP |

---

## 5. Orden sugerido

1. **Ya:** desplegar el backend (sin eso, «Iniciar» en la aplicación no tiene el bloqueo ni las tablas).
2. **Esta semana:** RF33 (IVA anticipado), bajar las boletas de honorarios de toda la cartera antes de «Iniciar», RF31 (catálogo de códigos), RF02 y RF03 (detalle por tipo de documento), RF20 y RF26 (motivo del bloqueo y aviso al consultor).
3. **Antes del 20 de enero:** RF13 (tasa PPM en las fichas), RF12 (revisar meses anteriores incompletos), RF07 (impuesto único), RF22 (tablero) y RNF15 (piloto).
4. **Después:** RF25 (cartera completa en cola), RNF10 y RNF11 (casos reales y vigía), y el resto.

## 6. Criterios para dar el módulo por terminado

- En el piloto, el 100 % de los F29 guardados en el SII tienen ventas, compras y honorarios iguales a los del SII.
- Ningún F29 enviado por el robot. Lo verifica una prueba automática y la revisión de los registros de red.
- Todo F29 frenado le avisa al consultor con el motivo y las cifras.
- Cada lectura queda en la base con su foto, su duración y quién la inició.
- Las pruebas automáticas pasan en cada cambio, incluidos los casos reales anonimizados.
