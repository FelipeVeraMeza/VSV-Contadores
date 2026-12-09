# Plan · Cobro automático con tarjeta inscrita (Flow «Cargo Automático»)

09-12-2026 · Estado: **propuesta**. Antes de programar faltan las confirmaciones de la fase 0 y las decisiones D1–D7.

## Objetivo

El cliente que acepte deja su tarjeta inscrita en Flow una sola vez. Desde ahí sus facturas se cobran solas el día de vencimiento (5 del mes de pago) y no hay que perseguirlo con recordatorios.

**Cómo se mide** (línea base hoy, medir cada mes):
- % de clientes activos con tarjeta inscrita.
- % de facturas de inscritos cobradas el día de vencimiento.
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
| D3 | **Cuándo y cuántas veces se cobra.** | El día de vencimiento a las 09:00 (hora Chile). Un reintento 3 días después. Si vuelve a fallar: aviso al equipo y recordatorio normal. |
| D4 | **Recordatorios y aviso de suspensión a inscritos.** | No mandárselos mientras el cargo esté programado. Sí mandarlos si el cargo falla. |
| D5 | **Autorización del cliente.** | Texto de consentimiento antes de inscribir, más una cláusula en el contrato. Lo redacta y revisa Matías. |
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
- Oferta en la página de «pago recibido»: «¿Quieres que tus próximas facturas se paguen solas?».
- Marca «tarjeta inscrita / sin tarjeta» en la ficha del cliente y en Envío de facturas.
- **Salida:** los casos I01–I06 pasan y se probó inscribiendo una tarjeta propia.

### F2 · Cobro automático
- Tarea diaria que cobra con `charge` los cobros que vencen hoy de los clientes inscritos.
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
- **Límite diario de Flow:** el día 5 se juntan todos los cobros.
- **Hora:** la tarea corre en hora Chile (`TZ` del servidor). `toISOString` y `now()` de Postgres están en UTC.

## Matriz de pruebas

| ID | Caso | Resultado esperado |
|---|---|---|
| I01 | Inscribe tarjeta de crédito | Queda «inscrita» con los últimos 4 dígitos |
| I02 | Abandona la página de Flow | Queda «sin tarjeta» y no se cobra nada |
| I03 | Tarjeta de débito | Según D6: se acepta, o se rechaza con un mensaje claro |
| I04 | Reusar el enlace de inscripción | Rechazado: es de un solo uso |
| I05 | Enlace de la empresa A abierto por la empresa B | No inscribe en A ni en B |
| I06 | Dar de baja desde la ficha | `unRegister` en Flow, y no se cobra más |
| C01 | Cobro vence hoy, cliente inscrito | Un cargo por el bruto y un pago en la bandeja como exacto |
| C02 | La tarea corre dos veces el mismo día | Un solo cargo |
| C03 | Timeout de Flow con el cargo hecho | Se consulta el estado y no hay segundo cargo |
| C04 | Ya transfirió, falta visto bueno | No se cobra |
| C05 | Ya pagó con enlace Flow, falta visto bueno | No se cobra |
| C06 | Factura anulada o con nota de crédito | No se cobra |
| C07 | Abono parcial | Se cobra solo el saldo |
| C08 | Tarjeta rechazada | Reintento según D3, después aviso y recordatorio |
| C09 | Tarjeta vencida o dada de baja en Flow | Pasa a «sin tarjeta», con aviso al equipo y al cliente |
| C10 | Más cobros que el límite diario | Los que no alcanzan se reprograman, ninguno se pierde |
| R01 | Recordatorio a inscrito con cargo pendiente | Excluido, con el motivo a la vista |
| R02 | Aviso de suspensión a inscrito cuyo cargo falló | Se envía |
| R03 | Cliente sin tarjeta | Todo sigue igual que hoy |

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
