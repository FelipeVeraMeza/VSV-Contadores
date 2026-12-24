# Plan · Cobro automático con tarjeta inscrita (Flow «Cargo Automático»)

> **La decisión D3 (cobrar solo el día 3) ya no vale.** Desde el 23-12-2026 nunca se carga una tarjeta sin que una persona lo pida, y pasan 1 o 2 días para poder cancelarlo. Registrar la tarjeta solo la guarda. La regla vigente está en [cobro-automatico-100-requerimientos.md](cobro-automatico-100-requerimientos.md).

09-12-2026 · **El motor ya está hecho y apagado.** Estado al día y lista de 100 requerimientos: [cobro-automatico-100-requerimientos.md](cobro-automatico-100-requerimientos.md) (23-12-2026). Este documento conserva las decisiones D1–D7 y la matriz de pruebas.

## Objetivo

El cliente que acepte deja su tarjeta inscrita en Flow una sola vez. Desde ahí sus facturas se cobran solas **el día 3 de cada mes**, junto con la facturación y antes del vencimiento del día 5, y no hay que perseguirlo con recordatorios.

**Cómo se mide** (línea base hoy, medir cada mes):
- % de clientes activos con tarjeta inscrita.
- % de facturas de inscritos cobradas el día 3 (o el día que se emitieron, si salieron después).
- Recordatorios y avisos de suspensión enviados por mes (debería bajar).

## Cómo funciona en Flow

1. `customer/create`: creamos al cliente en Flow.
2. `customer/register`: el cliente entra a una página de Flow e inscribe su tarjeta. Nosotros nunca vemos los datos de la tarjeta.
3. `customer/getRegisterStatus`: confirmamos que quedó inscrita.
4. `customer/charge`: le cobramos el monto de una factura.
5. `customer/unRegister`: se borra la tarjeta.

Un pago normal con el enlace de Flow **no** guarda la tarjeta. Inscribirla es un paso aparte, con autorización del cliente.

Docs: https://developers.flow.cl/en/api · https://developers.flow.cl/en/docs/suscripciones/register-card

## Lo que hay hoy (verificado en el repo)

| Pieza | Dónde |
|---|---|
| Enlace de pago por cobro | `enlaceDeCobro` / `enlaceParaCorreo` en `src/services/flow/pagosFlow.js` |
| Avisos de Flow y vuelta del cliente | `/api/flow/confirmacion` y `/api/flow/retorno` (`src/routes/flow.routes.js`) |
| Pagos traídos solos (07:00 y cada 30 min) | `src/utils/sincronizacionFlow.js`. Solo trae, nunca aprueba |
| Visto bueno | Bancos → «Pagos por aprobar». Ninguna factura pasa a pagada sin aprobación |
| Exclusiones de cobranza | `pagadoPorFlow` y `cobrosConTransferencia` en `recordatorio_pago.mjs` |
| Tarjeta inscrita | **No existe nada** |

## Decisiones pendientes (choques con reglas vigentes)

| # | Decisión | Recomendación |
|---|---|---|
| D1 | **Visto bueno.** La regla dice «ninguna factura pasa a pagada sin visto bueno». ¿Un cargo automático exitoso también pasa por la bandeja? | Sí: que entre a la bandeja como coincidencia **exacta**, aprobable en bloque. La regla no cambia y Matías sigue siendo dueño de los números. |
| D2 | **¿`collect` o `charge`?** `customer/collect` le manda a quien no tiene tarjeta un cobro por correo **de Flow**, que se duplica con nuestros correos y no tiene nuestro formato. | Usar `customer/charge` solo con los inscritos. Los demás siguen con el flujo de hoy. |
| D3 | **Cuándo y cuántas veces se cobra.** | **Decidido por Felipe (09-12-2026):** se factura a fin de mes (ej. el 28) y el cliente puede pagar como quiera desde ese día. **El día 3 se cobra a la tarjeta solo a los inscritos que todavía no han pagado.** Quien pagó antes (tarjeta, transferencia o Flow) no recibe ningún cargo el día 3. Hora propuesta: 09:00 hora Chile, **después** de la sincronización de la mañana del banco y de Flow. Si la factura sale **después** del día 3, se cobra al día siguiente de emitida, para darle un día al cliente. Nunca se cobra algo sin factura emitida. Si el cargo falla, un reintento el día 5 (vencimiento); si vuelve a fallar, aviso al equipo y recordatorio normal. |
| D4 | **Recordatorios y aviso de suspensión a inscritos.** | No mandárselos mientras el cargo esté programado. Sí mandarlos si el cargo falla. |
| D5 | **Autorización del cliente.** | **Sin casilla ni botón extra** (lo pidieron los clientes). La autorización es la línea de aviso bajo «Pagar con tarjeta» más una cláusula en el contrato. Matías revisa el texto. |
| D6 | **Débito.** Una fuente no oficial dice que el cargo automático solo sirve con crédito. | Confirmarlo con Flow. Si es solo crédito, la oferta lo dice desde el principio. |
| D7 | **Dar de baja la tarjeta.** | El cliente lo pide y se hace desde su ficha (`customer/unRegister`), dejando registro de quién lo hizo. |

## Fases y criterios de salida

### F0 · Confirmaciones externas (Felipe / Matías)
- Flow activa el Cargo Automático en la cuenta de Simple Pyme.
- Respuesta sobre débito y sobre el límite diario de cobros.
- **Credenciales de sandbox.** Hoy las claves son solo de producción, y sin sandbox las pruebas son con plata real.
- **Salida:** las tres respuestas por escrito y el texto de D5 aprobado.

### F1 · Inscripción de tarjeta
- Migración: tabla `flow_cliente` con `empresa_id`, `customer_id`, estado, tipo y últimos 4 dígitos de la tarjeta, fecha, quién la inscribió y quién la dio de baja. Con su ROLLBACK. La aplica Felipe.
- Enlace de inscripción **por empresa**: de un solo uso y con vencimiento.
- Página de vuelta que consulta `getRegisterStatus`.
- **Pagar con tarjeta = dejarla guardada, en un solo paso (Felipe, 09-12-2026).** Los clientes esperan que funcione como Netflix o Uber: ingresan la tarjeta y queda guardada, sin un botón aparte para decir «guárdala». Por eso:
  - El correo tiene **un solo** botón de tarjeta, «Pagar con tarjeta». No existe la opción de pagar con tarjeta sin guardarla; quien no quiera dejarla paga por transferencia.
  - Ese botón lleva a la inscripción de Flow (`customer/register`). Al volver, el sistema **cobra al tiro la factura del mes** con `customer/charge`. Para el cliente es ingresar la tarjeta una vez y listo.
  - Bajo el botón va una línea de aviso, sin casilla ni clic extra: «Tu tarjeta queda registrada para pagar automáticamente tus próximas facturas el día 3 de cada mes. Puedes darla de baja cuando quieras respondiendo este correo.» El aviso es lo que separa esto de un cobro no autorizado.
  - Ver en sandbox qué muestra la página de Flow, que no controlamos, y si hace algún cargo de validación.
- Marca «tarjeta inscrita / sin tarjeta» en la ficha del cliente y en Envío de facturas.
- **Salida:** los casos I01–I06 pasan y se probó inscribiendo una tarjeta propia.

### F2 · Cobro automático
- Tarea diaria con `charge`. El día 3 cobra, a los inscritos, los cobros con factura emitida que **siguen impagos**. Después del 3, cada factura que salga atrasada se cobra al día siguiente de emitida (D3).
- **«Impago» es estricto.** No se cobra si el cobro está pagado, si tiene un pago Flow o una transferencia identificada esperando visto bueno (`pagadoPorFlow`, `cobrosConTransferencia`), o si está anulado. Con abono parcial se cobra solo el saldo.
- **Antes de cobrar se trae lo último del banco y de Flow.** Una transferencia hecha el 2 en la noche tiene que verse antes de la tarjeta del 3.
- El correo de la factura a un inscrito avisa: «Si no la pagas antes, el día 3 se cargará a tu tarjeta terminada en XXXX». Así el cargo no lo toma por sorpresa y sabe que puede pagar antes por otra vía.
- **Cobro doble igual** (transfirió el 3 en la mañana y además se cargó la tarjeta): aviso a Matías para devolver uno. Procedimiento de reembolso por Flow a definir en F0.
- **Idempotente:** `commerceOrder` único por cobro e intento. Antes de reintentar se consulta el estado en Flow.
- El pago queda en `pago_flow` y entra a «Pagos por aprobar» (D1).
- Reintento según D3. Si falla: aviso al equipo y el cobro vuelve al flujo normal.
- **Salida:** C01–C10 pasan, con dos corridas seguidas sin un solo cobro doble.

### F3 · Ajustes de cobranza
- Recordatorio y aviso de suspensión excluyen a los inscritos con cargo pendiente (D4), con el motivo a la vista en la confirmación.
- **Salida:** R01–R03 pasan.

### F4 · Piloto (1 mes)
- La cuenta propia más 3 a 5 clientes que acepten.
- **Salida:** todos los cobros del mes correctos, cero dobles, cero cobros a facturas pagadas por otra vía, y Matías aprueba los números.

### F5 · Lanzamiento
- Oferta a todos: página post-pago y un correo con la invitación, que coordina Victor.

## Riesgos que la QA tiene que cubrir

- **Cobro doble:** la tarea corre dos veces, hay dos instancias del servidor, o un timeout donde Flow sí cobró y nosotros reintentamos.
- **Cobrar algo ya pagado** por transferencia o por enlace Flow que todavía no tiene visto bueno.
- **Monto equivocado:** `monto_facturado` es neto y se cobra el bruto (`brutoDe`). Tampoco se puede cobrar una factura anulada, con nota de crédito o con abono parcial (se cobra solo el saldo).
- **Fuga entre clientes:** que el enlace de inscripción de una empresa deje inscribir la tarjeta en otra.
- **Límite diario de Flow:** el día 3 se juntan todos los cobros del mes.
- **Factura que no salió el día 3** (falló el SII, factura manual tardía): no se puede quedar sin cobrar ni cobrarse antes de existir.
- **Hora:** la tarea corre en hora Chile (`TZ` del servidor). `toISOString` y `now()` de Postgres están en UTC.

## Matriz de pruebas

| ID | Caso | Resultado esperado |
|---|---|---|
| I01 | Aprieta «Pagar con tarjeta» e ingresa una tarjeta de crédito | Queda «inscrita» con los últimos 4 dígitos, la factura del mes se cobra en ese momento, y no hubo ninguna pregunta extra |
| I01b | El cargo inmediato falla después de inscribir | La tarjeta queda inscrita, la factura sigue impaga, aviso al equipo y no hay reintento en loop |
| I02 | Abandona la página de Flow | Queda «sin tarjeta» y no se cobra nada |
| I03 | Tarjeta de débito | Según D6: se acepta, o se rechaza con un mensaje claro |
| I04 | Reusar el enlace de inscripción | Rechazado: es de un solo uso |
| I05 | Enlace de la empresa A abierto por la empresa B | No inscribe en A ni en B |
| I06 | Dar de baja desde la ficha | `unRegister` en Flow, y no se cobra más |
| C01 | Día 3, factura del mes impaga, cliente inscrito | Un cargo por el bruto y un pago en la bandeja como exacto |
| C01a | Facturado el 28 y pagado el mismo 28 (con tarjeta, transferencia o Flow) | El día 3 no se le cobra nada |
| C01b | Día 3, factura de un inscrito todavía sin emitir | No se cobra ese día; se cobra al día siguiente de emitida |
| C01c | Pagó el día 3 temprano, antes de la tarea | La sincronización lo ve y no se cobra; si no alcanza a verlo, aviso de posible doble a Matías |
| C01d | Facturado el 28 e inscribe su tarjeta pagando el 30 | Se cobra en ese momento (el pago mismo); el día 3 no hay cargo |
| C02 | La tarea corre dos veces el mismo día | Un solo cargo |
| C03 | Timeout de Flow con el cargo hecho | Se consulta el estado y no hay segundo cargo |
| C04 | Ya transfirió, falta visto bueno | No se cobra |
| C05 | Ya pagó con enlace Flow, falta visto bueno | No se cobra |
| C06 | Factura anulada o con nota de crédito | No se cobra |
| C07 | Abono parcial | Se cobra solo el saldo |
| C08 | Tarjeta rechazada el día 3 | Reintento el día 5; si vuelve a fallar, aviso al equipo y recordatorio |
| C09 | Tarjeta vencida o dada de baja en Flow | Pasa a «sin tarjeta», con aviso al equipo y al cliente |
| C10 | Más cobros que el límite diario | Los que no alcanzan se reprograman, ninguno se pierde |
| R01 | Recordatorio a inscrito con cargo pendiente | Excluido, con el motivo a la vista |
| R02 | Aviso de suspensión a inscrito cuyo cargo falló | Se envía |
| R03 | Cliente sin tarjeta | Todo sigue igual que hoy |

## 60 requerimientos

Prioridad: **P1** = necesario para el piloto (F4) · **P2** = necesario para el lanzamiento (F5) · **P3** = después.

### A. Pagar con tarjeta e inscribirla (cliente)
| ID | P | Requerimiento |
|---|---|---|
| RQ-01 | P1 | Un solo botón «Pagar con tarjeta» en el correo de la factura, el recordatorio y el aviso de suspensión, siempre con la línea de aviso fija debajo. |
| RQ-02 | P1 | El botón lleva a `customer/register`. Al volver, se cobra en ese momento el saldo de esa factura con `customer/charge`. |
| RQ-03 | P1 | El enlace es por cobro, firmado, de un solo uso y con vencimiento (30 días). Si se abre otra vez después de usado, muestra «Factura ya pagada». |
| RQ-04 | P1 | Un solo cliente Flow por empresa: `customer/create` idempotente, con `externalId` = id de la empresa. |
| RQ-05 | P1 | Se guarda solo lo que devuelve Flow (tipo de tarjeta y últimos 4 dígitos). Nunca el número. |
| RQ-06 | P1 | Página de vuelta con tres desenlaces claros: «Pagado y tarjeta registrada», «Tarjeta registrada, pero el cobro falló» y «No se registró la tarjeta». |
| RQ-07 | P2 | Cambiar de tarjeta: volver a inscribir reemplaza la anterior y la vieja se borra en Flow. |
| RQ-08 | P2 | Página «Mi tarjeta», a la que se llega desde cualquier correo: ver la tarjeta inscrita, cambiarla o darla de baja sin tener que escribirnos. |
| RQ-09 | P3 | Dueño con varias empresas: al inscribir, ofrecerle dejar la misma tarjeta para sus otras empresas del mismo correo (una inscripción por empresa). |
| RQ-10 | P3 | El mismo «Pagar con tarjeta» en oficina virtual y en renta. |

### B. Cargo del día 3
| ID | P | Requerimiento |
|---|---|---|
| RQ-11 | P1 | Tarea diaria a las 09:00 (hora Chile). El día 3 cobra la tanda del mes. Los demás días cobra las facturas emitidas el día anterior después del 3, y los reintentos. |
| RQ-12 | P1 | Antes de cobrar, se sincronizan Flow y el banco. **Si la sincronización falla, ese día no se cobra** y se avisa. |
| RQ-13 | P1 | «Impago» estricto: cobro `PENDIENTE_PAGO`, sin pago Flow esperando visto bueno, sin transferencia identificada, no anulado y sin nota de crédito total. |
| RQ-14 | P1 | El monto es el saldo bruto que calcula el servidor (total con IVA menos abonos). Nunca el precio del plan. |
| RQ-15 | P1 | Tope de seguridad: si un cargo supera el doble del precio mensual del cliente, no sale sin aprobación de una persona. |
| RQ-16 | P1 | Solo se cobra la factura del mes. La deuda de meses anteriores no se carga sola: la decide una persona (RQ-50). |
| RQ-17 | P1 | Máximo dos intentos por factura (día 3 y día 5). Nunca reintentos en loop. |
| RQ-18 | P1 | Respeta el límite diario de Flow: lo que no cabe pasa al día siguiente, con aviso, y no se pierde ningún cobro. |
| RQ-19 | P1 | Interruptor general `FLOW_CARGO_AUTOMATICO` y modo prueba que solo cobra a la empresa propia (como `OV_MODO_PRUEBA`). |
| RQ-20 | P2 | «No cobrar este mes» por cliente desde su ficha, con motivo (acuerdo de pago, reclamo). |
| RQ-21 | P2 | Las empresas fuera de cartera o de baja no se cobran solas: pasan a revisión. |
| RQ-22 | P2 | Si el 3 cae en fin de semana o feriado se cobra igual (la tarjeta no depende de días hábiles), y el correo de la factura lo dice. |

### C. Seguridad y cero cobros dobles
| ID | P | Requerimiento |
|---|---|---|
| RQ-23 | P1 | `commerceOrder` único por cobro e intento, con restricción UNIQUE en la base. |
| RQ-24 | P1 | Candado en la base para que dos servidores (Railway y local) nunca corran la tarea al mismo tiempo. |
| RQ-25 | P1 | Ante un timeout o error dudoso, se consulta el estado en Flow antes de cualquier reintento. |
| RQ-26 | P1 | Detector de doble pago después del hecho: un mismo cobro con dos pagos avisa a Matías (reusar `pagosGemelos`). |
| RQ-27 | P1 | Rutas públicas de inscripción con límite de intentos. El token solo da acceso a su empresa. |
| RQ-28 | P1 | El resultado se confirma consultando la API de Flow, nunca solo con los parámetros de la URL de vuelta. |
| RQ-29 | P1 | Bitácora de cada acción (inscribir, cobrar, fallar, pausar, dar de baja), con quién o «automático». |
| RQ-30 | P2 | Regenerar las claves de Flow antes del lanzamiento (pendiente desde octubre). |

### D. Conciliación y visto bueno
| ID | P | Requerimiento |
|---|---|---|
| RQ-31 | P1 | Cada cargo exitoso entra a «Pagos por aprobar» como coincidencia exacta, ligado a su cobro. |
| RQ-32 | P1 | Aprobar con un clic todos los cargos automáticos del día. |
| RQ-33 | P1 | Al aprobarlo, el cobro queda pagado con medio «Tarjeta (automático)» y su fecha. |
| RQ-34 | P2 | El depósito de Flow en el BCI se liga a los cargos que incluye, y la comisión de Flow queda registrada. |
| RQ-35 | P2 | Botón para registrar una devolución: deja el cobro pendiente otra vez y anota el motivo. |
| RQ-36 | P3 | Asiento contable automático del cobro y de la comisión. |

### E. Comunicación con el cliente
| ID | P | Requerimiento |
|---|---|---|
| RQ-37 | P1 | Correo de la factura a un inscrito: «Si no la pagas antes, el día 3 se cargará a tu tarjeta terminada en XXXX». |
| RQ-38 | P1 | Comprobante por correo después de cada cargo: monto, factura y tarjeta. |
| RQ-39 | P1 | Correo cuando el cargo falla: qué pasó, en lenguaje simple, con el enlace para pagar o cambiar la tarjeta. |
| RQ-40 | P1 | Los inscritos con cargo pendiente no reciben recordatorio ni aviso de suspensión, y en la confirmación se ve el motivo. |
| RQ-41 | P2 | Confirmación por correo cuando el cliente da de baja su tarjeta. |
| RQ-42 | P2 | El bot de WhatsApp responde «¿cuándo me cobran?» y «¿cómo saco mi tarjeta?». |
| RQ-43 | P2 | Correo de lanzamiento a todos los clientes (Victor), con el mismo botón. |
| RQ-44 | P3 | Aviso 30 días antes de que venza la tarjeta, si Flow entrega ese dato. |

### F. Pantallas del equipo
| ID | P | Requerimiento |
|---|---|---|
| RQ-45 | P1 | Marca «Tarjeta ****1234» en Envío de facturas y en Cobro del Mes. |
| RQ-46 | P1 | En la ficha del cliente: estado de la tarjeta, historial de cargos y botones para pausar y dar de baja. |
| RQ-47 | P1 | Vista previa del cargo del día 3, disponible desde el día 1: a quiénes, cuánto, quién queda fuera y por qué. |
| RQ-48 | P1 | Resultado del día: cobrados, rechazados y saltados, cada uno con su motivo. |
| RQ-49 | P2 | Filtro «con tarjeta / sin tarjeta» en Envío de facturas y en el CRM. |
| RQ-50 | P2 | «Cobrar ahora» manual a un inscrito, con confirmación, para deudas antiguas. |
| RQ-51 | P2 | Rechazos y posibles dobles llegan a la campana de notificaciones (`notificarA`). |
| RQ-52 | P2 | Solo administradores pueden cobrar a mano, pausar o dar de baja una tarjeta. |

### G. Métricas
| ID | P | Requerimiento |
|---|---|---|
| RQ-53 | P2 | % de clientes activos con tarjeta inscrita, mes a mes. |
| RQ-54 | P2 | % cobrado el día 3, tasa de rechazo y motivos. |
| RQ-55 | P3 | Días promedio entre factura y pago, antes y después del cobro automático. |
| RQ-56 | P3 | Comisiones de Flow comparadas con transferencias. |

### H. Operación, legal y soporte
| ID | P | Requerimiento |
|---|---|---|
| RQ-57 | P1 | Cláusula en el contrato y texto del aviso revisados por Matías. |
| RQ-58 | P1 | Pruebas en sandbox. Si Flow no lo da, piloto con la empresa propia y monto chico. |
| RQ-59 | P1 | Manual de una página: qué hacer si la tarea falla, si hay un cobro doble o si un cliente reclama. |
| RQ-60 | P2 | Una baja pedida por el cliente se hace en máximo 1 día hábil y queda registrada. |

**Conteo:** 36 P1 · 18 P2 · 6 P3.

## Responsables

- **Felipe:** desarrollo, migraciones y despliegue.
- **Matías:** Flow (activación y límites), texto de autorización y visto bueno de los pagos.
- **Victor:** comunicación a clientes y piloto.

---

## Anexo · Aviso de suspensión (hecho el 09-12-2026): criterios de salida antes de desplegar

Lo hecho: botón «Aviso de suspensión» en Envío de facturas. El correo dice que, si no paga a más tardar mañana, el servicio queda suspendido. Va solo a vencidas.

- [x] Sintaxis OK y 22/22 tests de `recordatorio-fecha-y-flow` pasan.
- [x] Correo de ejemplo recibido en Gmail (versión suave).
- [ ] Desplegar el backend y el frontend.
- [ ] Primer envío real marcando **una** factura propia o de confianza: revisar el correo, Comunicaciones → Enviados («Aviso de suspensión») y la ficha de cobranza (gestión «Suspensión»).
- [ ] Confirmar que quedan fuera, con su motivo: un cliente en plazo, uno que transfirió sin visto bueno y uno sin correo.
- [ ] Decidir si el envío marca al cliente como «SERVICIO SUSPENDIDO» en el CRM o si eso se hace a mano.
- [ ] Al día siguiente del plazo: quién revisa quién no pagó y cómo se suspende de verdad (hoy no hay nada automático).
