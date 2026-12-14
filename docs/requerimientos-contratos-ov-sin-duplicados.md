# Contratos de Oficina Virtual sin duplicados · requerimientos

*11-12-2026 · Oficina Virtual → Contratos · análisis del incidente OV-2026-2021 / OV-2026-2648*

## 1. Qué pasó y por qué

**Resumen.** El contrato OV-2026-2021 (Isidora Torres) estaba enviado, sin firmar, pagado por transferencia ($83.300) y con la factura N° 1830 emitida. Había que cambiar el giro u objeto. En vez de «Corregir contrato», que existe desde el 04-12 y conserva el código, el pago y la factura, se rechazó el 2021 («modificar objeto») y se armó el OV-2026-2648, con el mismo RUT, precio y plazo, marcado «Ya pagó · transferencia». El sistema:

- registró un segundo pago de $83.300 que no existió;
- mandó al robot a emitir una segunda factura. No salió solo porque el SII cortó la conexión, y quedó la tarea «revisar el SII y emitir la factura» con el botón «Reintentar factura»;
- creó la tarea «Devolver $83.300 · OV-2026-2021», como si el cliente se hubiera arrepentido;
- dejó la factura 1830 colgando de un contrato rechazado, sin nota de crédito.

Además, al firmar el 2648, el alta en el CRM habría creado un segundo cobro pagado. Todo se arregló a mano el mismo día. El patrón ya se había visto con OCARANZA (facturas 1726 y 1727).

**Causa raíz**

| Plano | Causa |
|---|---|
| Proceso | No hay una regla escrita que diga que un contrato enviado y sin firmar se cambia **solo** con «Corregir». «Rechazar + contrato nuevo» parece igual de válido. |
| Sistema | Cada `ov_solicitud` es una isla. `guardarContrato` no mira si el RUT tiene otro contrato vivo (`contratosEquipo.js:361`). `emitirDocumento` no busca una factura previa del mismo servicio (`documentoTributario.js:117`). `rechazar` no distingue «el cliente desiste» de «lo reemplazo» y siempre crea la tarea «Devolver» si estaba pagado (`admin.js:243`). `darDeAlta` sin folio solo reutiliza cobros `POR_EMITIR` (`admin.js:555`), así que un cobro PAGADO del mismo plan no lo detiene. El botón «Rechazar» del Expediente no muestra ninguna consecuencia (`DetalleSolicitudOv.jsx:98-108`). |
| Comunicación | La pregunta «¿se emite una nueva factura?» se respondió «sí» sin mirar el estado del contrato. No hay un checklist que obligue a revisar pago, factura y MiGrup antes de contestar. |

## 2. Requerimientos (50)

Prioridad: **A** = Alta, **M** = Media, **B** = Baja. «(ya existe)» = el código ya lo hace; se incluye para no volver a pedirlo y para cubrirlo con pruebas.

### 2.1 Prevención en pantalla

| ID | Título | Descripción | P | Criterio de aceptación | Dónde |
|---|---|---|---|---|---|
| RF-01 | Aviso de contrato vivo | Al elegir la empresa en «Nuevo contrato o renovación», si el RUT tiene un contrato del equipo en borrador, `aceptada` o `en_firma`, se muestra un aviso con el código, el estado, el pago y la factura, y el botón «Corregir ese contrato». | A | Para una empresa con OV-A en `aceptada`, el aviso aparece antes del paso 2 y el botón abre OV-A en modo corrección. *Parcial (ya existe): «Por renovar» muestra `renovacionEnCurso`, pero solo para empresas que ya tienen un plan OV en `empresa_plan`, y un cliente nuevo como Isidora no lo tiene.* | `prepararDesdeEmpresa`, `planesOvConVencimiento` (contratosEquipo.js:87,179); ContratosOv.jsx Paso 1 |
| RF-02 | Bloqueo de contrato nuevo duplicado | Guardar un contrato **nuevo** responde 409 si el mismo RUT tiene un contrato no cerrado que está pagado o con factura emitida no anulada, salvo el override de RF-35. | A | `POST /ov/contratos` con el RUT de OV-A pagado da 409 y el texto «Usa Corregir en OV-A». Sin pago ni factura, solo avisa (RF-01). | `guardarContrato` (contratosEquipo.js:375-394) |
| RF-03 | «Rechazar» no es la salida en contratos pagados | En un contrato del equipo pagado o facturado, el Expediente cambia «Rechazar» por dos botones: «Corregir este contrato» y «El cliente desiste (devolver)». | A | Un contrato con `pagadoAt` o `docFolio` no muestra el «Rechazar» genérico. | DetalleSolicitudOv.jsx:98 |
| RF-04 | Rechazo con tipo obligatorio | El rechazo exige un tipo: `desiste` (devolución real), `reemplazado` (con el código que lo reemplaza) o `error_sin_cobro`. | A | Sin tipo, la ruta responde 400. El tipo queda en `ov_evento` y en `rechazo_motivo`. | `rechazar` (admin.js:234) |
| RF-05 | El rechazo muestra lo que va a pasar | Antes de confirmar, el diálogo lista qué pasará con el pago, la factura N°, el contrato en MiGrup y las tareas abiertas. | M | El texto nombra el folio y el monto reales del expediente. | DetalleSolicitudOv.jsx:103-110 |
| RF-06 | «Ya pagó» detecta un pago repetido | Al marcar «Ya pagó · transferencia», si el mismo RUT tiene en los últimos 180 días otro `PAGO_MANUAL` por el mismo monto, se pregunta: «¿es el mismo pago (traspasar) o es otro pago?». | A | Con el pago de OV-A registrado, enviar OV-B como pagado obliga a elegir. Si se elige «mismo», va a RF-17 y no se crea un segundo evento. | `enviarContrato`, `registrarPagoContrato`, `marcarPagoManualEquipo` (contratosEquipo.js:532,492; solicitudes.js:372) |
| RF-07 | «Corregir» también desde el Expediente | El panel del Expediente ofrece «Corregir contrato» cuando `corregible` es verdadero. Hoy solo aparece dentro del editor. | M | Desde Contratos → Expediente de un contrato `aceptada` sin firmar se ve «Corregir» y lleva al editor. *El servicio ya existe: `corregirContrato` (contratosEquipo.js:666).* | DetalleSolicitudOv.jsx |
| RF-08 | Insignia de duplicado en la lista | En «Contratos hechos», marcar las filas cuyo RUT tiene más de un contrato no cerrado. | M | Dos contratos vivos del mismo RUT muestran la insignia «2 vivos». | `listarContratos` (contratosEquipo.js:242) |

### 2.2 Una factura por servicio

| ID | Título | Descripción | P | Criterio de aceptación | Dónde |
|---|---|---|---|---|---|
| RF-09 | Idempotencia de la factura por cliente, plan y vigencia | Antes de abrir el SII, `emitirDocumento` busca una factura 33 no anulada del mismo RUT con un cobro de oficina virtual cuya vigencia se cruce con la del contrato. Si la encuentra, no emite: deja la tarea «Posible factura duplicada» con los dos códigos. | A | Con la 1830 vigente, emitir para OV-2648 no abre el robot y deja `doc_estado='tarea_manual'`. Una renovación con vigencias que no se cruzan sí emite. | `emitirDocumento` antes de :171 |
| RF-10 | El reemplazo usa el folio del contrato anterior | Si OV-B reemplaza a OV-A (RF-16), OV-B toma el `doc_folio` y el cobro de OV-A, y no emite una factura nueva. | A | Después del reemplazo, OV-B tiene `doc_estado='emitido'`, folio 1830, y el robot no corrió. | contratosEquipo.js (nuevo), `ligarFacturaAlCrm` |
| RF-11 | Reintentar revisa duplicados | `reintentarFactura` aplica la verificación de RF-09. *(ya existe: exige marcar «Revisé en el SII», documentoTributario.js:522.)* | A | Si hay una factura del mismo servicio, «Reintentar» responde 409 con el folio. | `reintentarFactura` (:521) |
| RF-12 | Anotar a mano el folio que sí salió | Acción «La factura sí salió: anotar el folio». Valida el folio contra `documentos_emitidos` (mismo RUT), lo deja `emitido`, lo liga al CRM y lo marca pagado. La tarea del robot pide «anota el folio», pero hoy no hay dónde hacerlo. | A | Con un folio válido, el contrato queda emitido y con el cobro ligado. Con un folio de otro RUT, responde 409. | documentoTributario.js (nueva), DetalleSolicitudOv.jsx:158 |
| RF-13 | (ya existe) Candado de una emisión por solicitud | El `UPDATE … WHERE doc_estado='pendiente'` toma la factura una sola vez. | A | Dos llamadas en paralelo producen una sola emisión. | documentoTributario.js:175 |
| RF-14 | (ya existe) Sin pago confirmado no hay factura | Solo se emite con Flow `pagado` o con la constancia `PAGO_MANUAL`. | A | Un `pagado_at` sin constancia no emite. | documentoTributario.js:152-162 |
| RF-15 | No reintentar sobre una factura anulada | Si `facturaAnulada(s)`, «Reintentar» se bloquea y lleva a «Corregir y reenviar». | M | Responde 409 con el texto «Corrige el contrato: la factura nueva sale al reenviar». | `reintentarFactura`; DetalleSolicitudOv.jsx:158 |

### 2.3 Pagos

| ID | Título | Descripción | P | Criterio de aceptación | Dónde |
|---|---|---|---|---|---|
| RF-16 | Vínculo de reemplazo | Columna `reemplaza_a` en `ov_solicitud` (migración aparte). El contrato viejo queda «reemplazado por OV-B», no «rechazado» a secas. | A | Ambos expedientes muestran el vínculo y el viejo no cuenta como venta perdida en el embudo. | ovSolicitud.js (TRANSICIONES), solicitudes.js:98 |
| RF-17 | Traspasar el pago entre contratos | Acción de administrador «Traspasar el pago de OV-A a OV-B». Mueve `pagado_at` y la constancia (un evento «traspasado desde OV-A») y deja OV-A sin pago. | A | OV-B queda pagado con un solo `PAGO_MANUAL`, OV-A queda sin `pagado_at` y no se crea la tarea «Devolver». | solicitudes.js (nueva junto a `marcarPagoManualEquipo`) |
| RF-18 | Transferencia cotejada con Bancos | Al registrar «Ya pagó», se muestran los abonos de la cartola sin conciliar por ese monto y se sugiere ligarlo. | M | Con un abono de $83.300 sin conciliar, aparece como sugerencia. Ligado una vez, no se ofrece a otro contrato. | `validarPagoManual` (contratosEquipo.js:479); Bancos |
| RF-19 | N° de operación obligatorio y único | La nota de una transferencia exige el N° de operación, y no puede repetirse en la organización. | M | Un N° ya usado da 409 con el código del contrato que lo tiene. | `validarPagoManual`, `errorDePagoManual` |
| RF-20 | (ya existe) Flow y transferencia en el mismo contrato | Si llega un pago de Flow a un contrato ya pagado por transferencia, queda anotado «Posible pago doble». **Falta**: que además cree una tarea y salga en el tablero (RNF-03). | M | Hoy solo hay una nota en el historial. Debe existir la tarea. | solicitudes.js:389-397 |

### 2.4 Devoluciones y notas de crédito

| ID | Título | Descripción | P | Criterio de aceptación | Dónde |
|---|---|---|---|---|---|
| RF-21 | Sin «Devolver» cuando hay reemplazo | Un rechazo de tipo `reemplazado` o `error_sin_cobro` no crea la tarea de devolución. Crea «Traspasar pago y factura a OV-B». | A | Rechazar OV-A como reemplazado deja 0 tareas «Devolver». | admin.js:243-250 |
| RF-22 | Nota de crédito obligatoria si el cliente desiste con factura | Un rechazo `desiste` con factura emitida ofrece «Anular factura» en el mismo paso. Si no se hace, queda una tarea con vencimiento. | A | El contrato rechazado con folio y sin NC aparece en el tablero hasta que se emite la NC. | `rechazar`; `anularFactura` (documentoTributario.js:420) |
| RF-23 | «Devolución hecha» con respaldo | Exige administrador, fecha, medio y N° de operación. Si había factura, exige que exista la NC (`notaQueAnula`). | A | Sin NC registrada, responde 409. | `devolucionHecha` (admin.js:255) |
| RF-24 | Rechazar cierra MiGrup y las tareas | Rechazar cancela la `tarea_id` de MiGrup y, si el contrato pudo llegar a MiGrup, exige `exigirSinContratoVivo` como lo hace «Corregir». | A | Rechazar un contrato que sigue vivo en MiGrup responde 409 con «Anúlalo allá». La tarea de MiGrup queda `cancelada`. | admin.js:234; firmaMigrup.js:369 |
| RF-25 | (ya existe) Anular la factura desde el contrato | NC con el robot de Facturación, una sola por factura y sin reintentos a ciegas. | A | Cubierto por las pruebas Q90–Q101. | documentoTributario.js:420-484 |

### 2.5 Robots del SII y de MiGrup

| ID | Título | Descripción | P | Criterio de aceptación | Dónde |
|---|---|---|---|---|---|
| RF-26 | (ya existe) Corte del SII = revisar, no reintentar | Un fallo del robot o un estado «emitiendo» colgado pasan a `error` con la tarea «revisar el SII». | A | El barrido no reintenta lo que quedó colgado. | documentoTributario.js:208-216, 546-564 |
| RF-27 | Consultar antes de reemitir | Antes de un reintento, buscar en `documentos_emitidos` una factura del mismo día al mismo RUT cuya glosa tenga el código OV. Si existe, ligarla (RF-12) en vez de emitir. | M | Si se simula un corte después de firmar con la factura ya en `documentos_emitidos`, el reintento la liga y no emite. | `reintentarFactura`, `emitirDocumento` |
| RF-28 | (ya existe) MiGrup 500 que crea igual | Busca por nombre antes de rendirse. «Revisar en MiGrup» liga el contrato o lo reenvía solo si no está. | A | Pruebas de los casos 2509/2555. | firmaMigrup.js:258-270, 461 |
| RF-29 | Contrato nuevo con otro vivo en MiGrup | Si el contrato vivo de RF-01 tiene `migrup_estado` `enviado` o `error`, el aviso dice que hay que anularlo allá antes de cualquier camino. | M | El aviso nombra el documento de MiGrup. | contratosEquipo.js; firmaMigrup.js |

### 2.6 CRM y cobros

| ID | Título | Descripción | P | Criterio de aceptación | Dónde |
|---|---|---|---|---|---|
| RF-30 | Alta sin cobro duplicado | Si el contrato no tiene folio, `darDeAlta` busca también un cobro **PAGADA** del mismo plan OV y empresa con la vigencia cruzada (no solo `POR_EMITIR`). Si existe, lo usa y avisa. | A | Firmar OV-2648 sin folio con el cobro de la 1830 ya pagado no inserta otro `cobro_mensual`. | admin.js:550-577 |
| RF-31 | El reemplazo hereda el cobro | Con `reemplaza_a`, el alta usa el cobro y la `empresa_plan_id` del contrato anterior. | A | Un solo cobro y un solo plan OV vigente después del alta. | `darDeAlta`, `registrarPlanContratado` (admin.js:281) |
| RF-32 | El cobro de un contrato rechazado queda marcado | Al rechazar con folio, el cobro recibe la nota «contrato OV-A rechazado: falta la NC o el traspaso» y sale en el tablero. | M | La nota aparece en el Cobro del Mes y desaparece con la NC o el traspaso. | `rechazar`; cobro_mensual |

### 2.7 Permisos y doble confirmación

| ID | Título | Descripción | P | Criterio de aceptación | Dónde |
|---|---|---|---|---|---|
| RF-33 | Acciones con plata solo para administradores | `rechazar`, `devolucion-hecha`, `reintentar-factura` y `dar-de-alta` hoy no tienen `requireAdmin`. Agregarlo en la ruta y en el servicio. | A | Un usuario no administrador recibe 403 en las cuatro. | ov.routes.js:24-27 |
| RF-34 | Confirmar escribiendo el código | Rechazar algo pagado, traspasar un pago y el override piden escribir el código del contrato. | M | Con el código mal escrito, el botón no se habilita. | DetalleSolicitudOv.jsx, ContratosOv.jsx |
| RF-35 | Override del bloqueo con motivo | Solo un administrador puede saltar RF-02, con un motivo de al menos 20 caracteres que queda en el historial y en la bitácora. | M | El evento «Contrato duplicado autorizado por X: motivo» existe en el nuevo contrato. | `guardarContrato`; ov.controllers.js:20 (bitácora) |

### 2.8 No funcionales

| ID | Título | Descripción | P | Criterio de aceptación | Dónde |
|---|---|---|---|---|---|
| RNF-01 | (ya existe) Trazabilidad por evento | Cada cambio queda en `ov_evento`, en la misma transacción, y en la bitácora. **Falta**: que los eventos nombren el contrato relacionado (reemplazo o traspaso). | A | Todo evento de RF-16/17/21 lleva los dos códigos. | solicitudes.js:172-191; ov.controllers.js:20 |
| RNF-02 | Vínculo navegable | Desde OV-A se abre OV-B y al revés. | M | Un clic en el código abre el otro Expediente. | DetalleSolicitudOv.jsx |
| RNF-03 | Tablero diario de inconsistencias | Lista: (a) un RUT con más de un contrato no cerrado; (b) más de un `PAGO_MANUAL` con el mismo RUT y monto en 60 días; (c) folio en un contrato rechazado sin NC; (d) más de un cobro OV PAGADA de la misma empresa con vigencia cruzada; (e) una tarea «Devolver» en un contrato con reemplazo; (f) «posible pago doble» abierto. | A | Con un caso sembrado de cada tipo, salen 6 filas, y cada una con enlace al expediente. | servicio nuevo `ov/inconsistencias.js` |
| RNF-04 | Una alerta al día | Si el tablero tiene filas, se manda un solo aviso al equipo, no uno por caso. | M | Dos barridos el mismo día producen un aviso. | avisos.js (`avisarEquipo`) |
| RNF-05 | Consultas livianas y seguras | El tablero corre sus consultas una a la vez, dentro de `BEGIN READ ONLY` con `SET LOCAL statement_timeout = '5s'`. **Nunca** un `SET` de sesión contra el pooler 6543. Nada de 50 consultas seguidas. | A | Como máximo 6 consultas, menos de 2 s en total, y el log sin `SET` fuera de una transacción. | inconsistencias.js |
| RNF-06 | Índices suficientes | Revisar los índices `ov_solicitud(rut_empresa_hash, estado)` y `cobro_mensual(empresa_id, periodo)`. Si falta alguno, va en una migración aparte y con permiso. | M | `EXPLAIN` de las consultas de RF-02, RF-09 y RF-30 sin recorrido completo de la tabla. | migración |
| RNF-07 | (ya existe) Idempotencia de las acciones | Las acciones toman la fila con `FOR UPDATE` y validan el estado (`transicionar`). Los caminos nuevos (traspaso, folio a mano) siguen el mismo patrón. | A | Un doble clic deja un solo evento. | solicitudes.js:179 |
| RNF-08 | Pruebas automatizadas | Los CP de §3 van a `qa/casos/ov-contratos-equipo.test.mjs`. Cada prueba tiene que fallar sin el arreglo. | A | Se corre de a una suite (bloquean `ov_solicitud`). | qa/casos |
| RNF-09 | (ya existe) Robots fuera de la transacción y uno por cuenta | Candado de cuenta del SII y de MiGrup, y el robot después del COMMIT. | A | Sin cambios. | documentoTributario.js:171-206 |
| RNF-10 | Mensajes que dicen qué hacer | Cada bloqueo nombra el contrato y el botón a usar («Usa Corregir en OV-2026-2021»). | M | Ningún 409 nuevo es solo un «no se puede». | servicios OV |
| RNF-11 | Capacitación y guía | Guía de una página, «Cambiar, rechazar o rehacer un contrato», en docs/oficina-virtual.md §8, más una sesión de 20 minutos con quienes preparan contratos. | A | Guía publicada y sesión hecha con fecha. | docs |
| RNF-12 | Respuesta estándar a «¿sale otra factura?» | Antes de responder, se miran el pago, la factura y MiGrup del contrato. La respuesta por defecto es «Corregir; la factura no cambia». | M | Checklist en la guía de RNF-11. | proceso |
| RNF-13 | Funciona en modo prueba | Los caminos nuevos funcionan con `PRUEBA-…` sin abrir el SII, MiGrup ni Bancos. | A | CP-23 pasa con `OV_MODO_PRUEBA=1`. | patrón `esPrueba` |
| RNF-14 | Aviso rápido | La consulta de RF-01 responde en menos de 500 ms. | B | Medido en producción con 200 contratos. | `prepararDesdeEmpresa` |
| RNF-15 | Se puede deshacer | El traspaso y el vínculo de reemplazo se pueden revertir (solo un administrador) mientras no haya firma, y queda el evento. | B | Revertir deja los dos contratos como antes y registra el evento «revertido». | solicitudes.js |

## 3. Casos de prueba

| ID | Dado | Cuando | Entonces | Cubre |
|---|---|---|---|---|
| CP-01 | **Isidora**: OV-A `aceptada`, pagado por transferencia, factura 1830 | se elige su empresa en «Nuevo contrato» y se guarda | aparece el aviso con OV-A y «Corregir»; guardar da 409 | RF-01, RF-02 |
| CP-02 | **Isidora** por el camino correcto | «Corregir» cambia el giro y «Guardar y reenviar» | mismo código y folio 1830; 0 pagos nuevos; el robot no corre | ya existe (Q90–Q101) |
| CP-03 | **Isidora** con rechazo tipo `reemplazado` → OV-B | se rechaza y se arma OV-B | 0 tareas «Devolver»; tarea de traspaso; OV-B hereda el folio 1830 y el pago | RF-04, RF-10, RF-17, RF-21 |
| CP-04 | **Isidora**, segundo «Ya pagó» por $83.300 | se envía OV-B como pagado | pregunta si es el mismo pago u otro; con «mismo», un solo `PAGO_MANUAL` | RF-06, RF-17 |
| CP-05 | **OCARANZA**: OV-A con factura 1726 sin anular; OV-B del mismo RUT, plan y vigencia, pagado (override admin) | `emitirDocumento(OV-B)` | el robot no abre; tarea «Posible factura duplicada 1726» | RF-09, RF-35 |
| CP-06 | OV-B sin folio, cobro de la 1830 PAGADA | OV-B se firma y se da de alta | no se inserta otro `cobro_mensual`; aviso «se usó el cobro de la 1830» | RF-30, RF-31 |
| CP-07 | El cliente **sí paga dos veces** (dos transferencias distintas) | se elige «otro pago» con N° de operación distinto | se registra; el tablero lo muestra en (b) para devolver uno | RF-06, RF-19, RNF-03 |
| CP-08 | El mismo N° de operación ya usado en OV-A | se registra en OV-B | 409 con el código OV-A | RF-19 |
| CP-09 | **Renovación legítima**: OV-A entregado, vigente hasta el 30-11-2026; OV-B renovación desde el 01-12-2026 | se guarda y se paga OV-B | sin bloqueo; la factura sale (las vigencias no se cruzan) | RF-02, RF-09 |
| CP-10 | **Rechazo real**: el cliente desiste; OV-A pagado con factura | rechazo tipo `desiste` | tarea «Devolver» y oferta de anular la factura; «Devolución hecha» da 409 sin NC | RF-04, RF-22, RF-23 |
| CP-11 | Igual que CP-10, con la NC emitida | «Devolución hecha» con fecha, medio y N° de operación | pasa a `devuelta`; sale del tablero | RF-23, RNF-03 |
| CP-12 | **MiGrup 500 que crea igual** | el robot recibe 500 | busca por nombre, lo liga y no reenvía | RF-28 (ya existe) |
| CP-13 | **MiGrup 500 que no crea** | «Revisar en MiGrup» | no lo encuentra y reenvía una sola vez | RF-28 (ya existe) |
| CP-14 | **El SII cae a mitad de la firma**; la factura alcanzó a salir | el robot lanza un error después de firmar | `doc_estado='error'` y tarea «revisar el SII»; Reintentar sin la casilla da 400 | RF-26, RF-11 |
| CP-15 | Igual que CP-14, con la factura en `documentos_emitidos` | Reintentar con la casilla marcada | la liga y no emite | RF-27, RF-12 |
| CP-16 | El servidor se reinicia con la factura en «emitiendo» | pasan 20 minutos y corre el barrido | pasa a `error` con tarea; no reintenta | RF-26 (ya existe) |
| CP-17 | Folio a mano | se anota un folio válido / uno de otro RUT | queda emitido, ligado y pagado / 409 | RF-12 |
| CP-18 | Usuario no administrador | `POST` rechazar, devolución hecha, reintentar o dar de alta | 403 en las cuatro | RF-33 |
| CP-19 | OV-A vivo en MiGrup («Por Firmar Otros») | se rechaza | 409 «anúlalo allá»; con MiGrup anulado, la tarea de MiGrup queda `cancelada` | RF-24 |
| CP-20 | OV-A con la factura anulada desde el contrato | «Reintentar factura» | 409: hay que corregir y reenviar | RF-15 |
| CP-21 | Contrato pagado por transferencia y llega un pago de Flow | el barrido confirma el pago | «Posible pago doble» más una tarea y una fila (f) en el tablero | RF-20, RNF-03 |
| CP-22 | Base con un caso de cada tipo (a)–(f) | corre el tablero diario dos veces | 6 filas; un solo aviso; menos de 2 s; sin `SET` de sesión | RNF-03/04/05 |
| CP-23 | `OV_MODO_PRUEBA=1` con contratos `PRUEBA-` | se repiten CP-01 a CP-06 | mismo resultado sin abrir el SII ni MiGrup | RNF-13 |

## 4. Orden recomendado

**Los 5 primeros (mayor riesgo de plata):**

1. **RF-09 · Idempotencia de la factura.** Es la última barrera contra una factura duplicada en el SII (Isidora y OCARANZA) y protege aunque falle todo lo demás.
2. **RF-02 · Bloquear el contrato nuevo cuando hay uno vivo pagado o facturado** (con RF-01 como aviso). Corta el camino «rechazar + nuevo» en el origen.
3. **RF-30 · Alta sin cobro duplicado.** Evita el segundo cobro PAGADO en el CRM, que ensucia el Cobro del Mes y Bancos sin que nadie lo vea.
4. **RF-21 (junto con RF-04) · Rechazo con tipo; sin «Devolver» cuando es reemplazo.** Evita devolver plata que el cliente nunca pagó dos veces.
5. **RF-06 · «Ya pagó» detecta un pago repetido del mismo RUT y monto.** Evita un ingreso falso por transferencia, que a su vez abre la factura.

Agregar de inmediato **RF-33** (es una línea por ruta): hoy cualquier usuario con el módulo CRM puede rechazar, marcar una devolución o reintentar una factura.

**Regla de proceso desde hoy, sin esperar código:**

> Un contrato **enviado y sin firmar** se cambia **solo** con «Corregir contrato». Nunca «Rechazar + contrato nuevo» para cambiar datos.
> - Si hay que cambiar precio, plazo o RUT: «Corregir» → «Anular factura» (administrador) → «Guardar y reenviar».
> - «Rechazar» se usa solo si el cliente desiste y hay que devolverle plata.
> - Antes de responder «¿sale otra factura?», mirar en el Expediente el pago, el folio y MiGrup. La respuesta por defecto es «no: se corrige el mismo contrato».
> - «Ya pagó · transferencia» lleva siempre el banco y el N° de operación en la nota.
> - «Reintentar factura» solo después de buscar la factura en el SII.
