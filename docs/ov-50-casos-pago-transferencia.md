# Oficina virtual · 50 casos del pago (transferencia y Flow) · 16-12-2026

Pregunta de Felipe: si marco que la persona pagó por transferencia, ¿el sistema hace todo el procedimiento igual que con el pago en línea? Respuesta: **sí, desde estos cambios**. Abajo, 50 situaciones revisadas en el código, qué hace el sistema y qué se arregló.

Estados: **OK** (ya funcionaba) · **ARREGLADO** (falla encontrada y corregida hoy) · **MEJORA** (propuesta, no hecha).

## Lo que hace un pago, venga de donde venga

Contrato del equipo pagado (Flow, «Ya pagó» al enviar o «Registrar pago» después):

1. Aviso al equipo «pago recibido».
2. Documento tributario: factura por el robot del SII, o tarea de boleta / «facturar cuando tenga RUT».
3. Correo al cliente «Recibimos tu pago», si todavía no firma.
4. Sube a MiGrup para firmar, con el nombre `OFV-<cliente> <número>.pdf`.
5. Cuando firman los dos: alta en el CRM y correo final con el contrato firmado y los anexos.

## A · Marcar el pago por transferencia

| # | Caso | Estado | Qué hace |
|---|------|--------|----------|
| 1 | «Ya pagó» al enviar el contrato | OK | Queda pagado con la constancia (`PAGO_MANUAL`), sale la factura y sube a MiGrup. El correo dice «Ya recibimos tu pago». |
| 2 | «Registrar pago» después de enviarlo | OK | Lo mismo que el caso 1, pasando por `efectosDePagoEquipo`. |
| 3 | Lo marca alguien que no es administrador | OK | Se rechaza (`exigirAdmin`). |
| 4 | Fecha de pago en el futuro o sin nota | OK | `validarPagoManual` lo rechaza. |
| 5 | Registrar pago en un borrador sin enviar | OK | Se pide marcarlo al enviar. |
| 6 | Registrar pago en un contrato ya pagado | OK | 409 «ya figura pagado». |
| 7 | Registrar pago cuando Flow ya lo confirmó | OK | 409: sería cobrar dos veces. |
| 8 | Registrar pago en un contrato rechazado o cerrado | OK | 409. |
| 9 | Modo prueba encendido y «Registrar pago» en un contrato real | OK | 409. |
| 10 | Modo prueba encendido y «Enviar» en un contrato real | ARREGLADO | Quedaba «pagado» sin cobrarle y con la firma simulada. Ahora da 409. |

## B · Documento tributario

| # | Caso | Estado | Qué hace |
|---|------|--------|----------|
| 11 | Factura con pago por transferencia | OK | Solo con la constancia `PAGO_MANUAL`; un «pagado» sin constancia no abre el SII. |
| 12 | Texto de la tarea de factura | ARREGLADO | Decía «pagado por Flow» aunque fuera transferencia. |
| 13 | Persona con boleta, contrato del equipo | ARREGLADO | No se creaba la tarea «emitir boleta» (la landing sí la creaba). Ahora se crea al pagar. |
| 14 | Persona sin inicio de actividades, contrato del equipo | ARREGLADO | Faltaba la tarea «facturar cuando tenga RUT». Ahora se crea con el precio pactado. |
| 15 | El robot del SII no alcanza a abrir el navegador (Railway sin recursos) | ARREGLADO | Pasaba directo a tarea manual. Ahora reintenta hasta 3 veces. |
| 16 | El SII rechaza o el robot falla después de enviar | OK | Tarea manual. Nunca se reintenta: podría salir duplicada. |
| 17 | Posible factura duplicada | OK | Tarea manual con el motivo. |
| 18 | Contrato de prueba | OK | La factura se simula (folio P-). |
| 19 | Devolución pedida antes de emitir | OK | No se emite. |
| 20 | Rechazo después de emitir la factura | MEJORA | Hoy la nota de crédito es manual. Propuesta: emitirla sola. |

## C · Pago por Flow y pagos que no calzan

| # | Caso | Estado | Qué hace |
|---|------|--------|----------|
| 21 | Flow confirma el pago normal | OK | Lo mismo que la transferencia. |
| 22 | Llega por el barrido (el aviso de Flow no llegó) | OK | `barridoPagos` lo marca igual. |
| 23 | Flow paga OTRO monto | ARREGLADO | Se anotaba en cada barrido. Ahora queda una vez «Pago para revisar», con aviso. |
| 24 | Flow paga un contrato rechazado o cerrado | ARREGLADO | Se ignoraba en silencio. Ahora «Pago para revisar» y aviso de alta prioridad. |
| 25 | Pagó por transferencia y además por Flow | ARREGLADO | Pasaba sin aviso. Ahora «Posible pago doble» y la tarea «Devolver $X». |
| 26 | Dos órdenes de Flow pagadas (dos enlaces) | ARREGLADO | Igual que el caso 25. |
| 27 | Solicitud de la landing pagada dos veces | ARREGLADO | Igual que el caso 25. |
| 28 | Flow avisa dos veces la misma orden | OK | No se repite nada. |
| 29 | Un enlace de Flow viejo sigue activo después de pagar por transferencia | MEJORA | La API de Flow no permite anularlo. El caso 25 lo detecta si alguien paga. |
| 30 | Diferencia de precio tras corregir un contrato pagado | MEJORA | Propuesta: tarea para cobrar o devolver la diferencia. |

## D · MiGrup

| # | Caso | Estado | Qué hace |
|---|------|--------|----------|
| 31 | Contrato enviado sin pagar | ARREGLADO | Ya no sube a MiGrup. Sube cuando paga (`alPagarSubirAMigrup`). |
| 32 | Paga y el servidor se reinicia antes de subirlo | ARREGLADO | Se perdía (el barrido exige `migrup_tomado_at`). Ahora se marca al pagar y el barrido lo retoma. |
| 33 | Paga con un envío anterior en error (Fernando, OV-2026-2837) | ARREGLADO | No pasaba nada. Ahora aviso de alta prioridad «pagado, falta subirlo a MiGrup» → «Revisar en MiGrup». |
| 34 | La cuenta de MiGrup está ocupada | OK | Reintenta en el barrido. |
| 35 | Faltan las claves de MiGrup | OK | Tarea manual. |
| 36 | El envío queda a medias (reinicio en «enviando») | OK | Tarea «revisar en MiGrup». Nunca se reenvía solo. |
| 37 | Nombre del documento en MiGrup | ARREGLADO | Era `OV-2026-2837.pdf` y no se sabía de quién era. Ahora `OFV-FERNAND 2837.pdf` (máximo 20 caracteres). |
| 38 | Documentos con el nombre antiguo | OK | Se siguen reconociendo. «Revisar en MiGrup» busca en toda la lista. |
| 39 | Corregir con el contrato anterior por firmar | ARREGLADO | Había que anularlo a mano. Ahora el sistema lo anula y comprueba. |
| 40 | Corregir con el contrato ya firmado por el cliente | OK | No se toca ni se corrige. |
| 41 | Cliente desiste o pide devolución con el contrato en firma | ARREGLADO | Se anula solo en MiGrup. Si no se puede, queda la tarea. |
| 42 | Más de 20 contratos esperando firma | ARREGLADO | El barrido revisaba 20 y los nuevos quedaban sin revisar. Ahora revisa 200 (una sola lista). |
| 43 | El cliente no firma en días | MEJORA | Propuesta: recordatorio automático con `ProcesoFirma/ReenviarSolicitud`. |

## E · Cliente y cierre

| # | Caso | Estado | Qué hace |
|---|------|--------|----------|
| 44 | El cliente no sabía que su pago llegó | ARREGLADO | Nuevo correo «Recibimos tu pago» (dice si fue por transferencia y que llega el correo de MiGrup). |
| 45 | Firma antes de pagar | OK | Sin alta ni correo final hasta que pague. |
| 46 | Paga después de firmar | OK | Alta en el CRM y correo final al tiro. |
| 47 | Contrato nuevo que parte en el pasado (Fernando, desde el 04-11) | ARREGLADO | Se permite hasta un año atrás. |
| 48 | Fecha de pago anterior a la fecha del contrato | MEJORA | Propuesta: advertirlo al registrar el pago. |
| 49 | Monto transferido distinto al del contrato | MEJORA | Propuesta: anotar el monto transferido y avisar si no calza. |
| 50 | Rechazar, devolución hecha, dar de alta o reintentar factura sin ser administrador | MEJORA | Propuesta: exigir administrador, como al marcar el pago. |

## Resumen

- 24 casos ya funcionaban.
- 19 fallas se arreglaron hoy.
- 7 mejoras quedan propuestas.

Pruebas:

- Pasan las suites que no usan la base: 153/153 en ov-base y ov-pantallas, más las pruebas aisladas del robot, el correo y las tareas.
- No se corrieron las pruebas que usan la base, porque corren contra producción. Las nuevas y las cambiadas son Q83, Q98b-d, Q101, Q106b, Q109, RM1-RM3, RM1b, R04 y N10.
