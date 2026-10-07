# Manual de atención y ventas por WhatsApp v3.0 · qué cumple el bot

> Simple Pyme · 06-10-2026. Revisión del sistema contra el «Manual de atención y
> ventas por WhatsApp» v3.0 (41 capítulos, 14 gráficas) entregado el mismo día.
> Reemplaza al manual de creación de empresas v1.1 (docs/wa-manual-creacion-empresas.md).
> Lo que lee el bot está en `src/services/whatsapp/conocimiento.js`
> (`CONOCIMIENTO`, `MANUAL_VENTAS`, `INSTRUCCIONES`) y la tabla de planes sale de
> `plan_precio_tramo` (`armarTextoPrecios` en `whatsappRepo.js`).

## Antes de este cambio

El bot seguía el manual v1.1, que contradecía al v3.0 en:

| Tema | Bot (v1.1) | Manual v3.0 |
|---|---|---|
| Base del tramo contable | Lo que **factura** al mes | **Compras + ventas** del mes |
| Planes | Go, Emprendedor, Full Emprendedor, Executive | Solo Emprendedor, Go y Executive |
| Emprendedor | «Para quien recién parte» | Solo **sin movimientos**: una compra ya lo saca |
| Trabajadores | → Full Emprendedor | RRHH aparte, $10.000 + IVA por trabajador |
| Oficina + patente | Suma suelta, creación + ambas = $230.000 + IVA | Paquete $100.000 + IVA; con creación $200.000 + IVA |
| Firma de la escritura | «No definido» | $500 por firma digital, aparte |
| Oficina virtual | Revisión si hay stock | Solo empresas de servicios; sin devolución tras firmar |
| Patente municipal | Referencia $30.000–$60.000 semestrales | Sin montos fijos: 2,5–5 por mil del capital, 1 a 8.000 UTM |
| RRHH, web, marca, auditoría, modificaciones | Sin precio | Con precio y alcance |
| Reuniones | — | Solicitud pendiente; nunca confirmada sin agenda real |

La base no tenía conocimiento ni instrucciones cargadas (`whatsapp_conocimiento`
y `whatsapp_ia_config` en 0 filas), así que mandaba el archivo.

## Qué cumple ahora, por capítulo

| Cap. | Tema | Estado | Dónde |
|---|---|---|---|
| 1 | Instrucción principal, tono, no inventar, no pedir claves | ✔ | `INSTRUCCIONES` |
| 1 | «Una o dos preguntas relacionadas» | ◐ el bot hace **una**: decisión del 05-10 tras pruebas (dos se sentían interrogatorio) | `INSTRUCCIONES` |
| 2 | Identificar servicio, consultas mixtas, cuándo pasar al equipo | ✔ | `INSTRUCCIONES` 1 y «Cuándo pasar» |
| 3–4 | Diagnóstico de creación y representante legal | ✔ | `MANUAL_VENTAS` |
| 5–6 | Formaliza tu Pyme, firma $500, notaría ~$4.000, certificado aparte | ✔ | `MANUAL_VENTAS` |
| 7–8 | Oficina virtual solo servicios, no devolución, reclamos al equipo, cambio de oficina | ✔ | `MANUAL_VENTAS` |
| 9–10 | Patente $60.000 y paquete $100.000 + IVA | ✔ | `MANUAL_VENTAS` |
| 11–16 | Tres planes, compras + ventas, límites al equipo, neto/IVA/total | ✔ | `MANUAL_VENTAS` + `armarTextoPrecios` |
| 17–22 | RRHH, web, marca $199.000, auditoría, modificación SpA / EIRL-Ltda. | ✔ | `MANUAL_VENTAS` |
| 23 | Complementarios: máximo uno o dos, una vez, opcionales | ✔ | `MANUAL_VENTAS` + `INSTRUCCIONES` 4 |
| 24–25 | Cotizar sin duplicar, ejemplos | ✔ | `MANUAL_VENTAS` |
| 26 | Agendamiento automático | ✘ **no hay agenda conectada**. El bot hace lo que el manual pide para ese caso: pregunta motivo y modalidad, deja «solicitud de reunión» y crea la tarea | `INSTRUCCIONES` 4 + `motivoDeReunion` |
| 27 | Ficha: contacto, diagnóstico, compras, ventas, plan, valor, reunión | ✔ (sin «versión del tarifario») | `CLAVES_FICHA`, nota «📋 Ficha de WhatsApp» |
| 27 | Siete estados del contacto | ◐ el CRM tiene sus etapas (Por contactar → En conversación → Propuesta enviada); la solicitud de reunión no mueve la etapa a «Reunión» | `registrarVentaDesdeWhatsapp` |
| 28 | Comprobaciones de comportamiento | ✔ probadas en tests y contra Gemini (abajo) | `qa/casos/whatsapp-traspaso.test.mjs` |
| 29–33 | Forma jurídica, nombres, juntas, patentes, MEF | ✔ resumido para orientar | `MANUAL_VENTAS` |
| 34–35 | F29 (plazos de referencia 12/20/28), renta no incluida por inferencia | ✔ | `CONOCIMIENTO` + `MANUAL_VENTAS` |
| 36–37 | Sociedades de profesionales y comparación de impuestos | ✔ orienta en una línea y ofrece reunión; la tabla de cálculo **no** se cargó a propósito: el bot no calcula impuestos de un caso | `MANUAL_VENTAS` |
| 38–40 | Creación tradicional $300.000, Executive, web, marca y dominio, situaciones frecuentes | ✔ | `MANUAL_VENTAS` |
| 41 | Fuentes oficiales | — no se le pasan al bot: no envía enlaces | este documento |

Las gráficas no las envía el bot. Para quien las use a mano: **no enviar** la
de patente (dice Las Condes y Vitacura), la de marca (dice $199.990) ni la tabla
de valores (incluye Full Emprendedor y Advance). La de Go dice `simplepyme.com`
y las demás `simple-pyme.cl`: hay que confirmar el dominio.

## Pruebas contra Gemini (06-10-2026)

Se llamó a `responder()` con el mismo conocimiento que arma el bot (sin
WhatsApp ni servidor). Resultado después de los ajustes:

| Caso | Resultado |
|---|---|
| «No he vendido, quiero el de $10.000» → «compré $100.000» | Pregunta por compras, luego Go $35.700 ✔ |
| Compras $2M + ventas $2M | Base $4M → Go $40.000 + IVA ($47.600), 3 de 3 ✔ (antes del ajuste daba $30.000) |
| Compras $6M + ventas $8M, quiere contador | Base $14M → Executive $100.000 + IVA ($119.000), 3 de 3 ✔ |
| Creación + oficina + patente | $200.000 + IVA, $238.000 ✔ |
| Ropa en bodega pide oficina virtual | No se la ofrece: es solo para servicios ✔ |
| Marca | $199.000 + IVA ($236.810), INAPI aparte ✔ |
| RRHH con 3 trabajadores | $30.000 + IVA ($35.700) ✔ |
| Cliente Go pide revisar balance | Explica que es Executive ✔ |
| Patente municipal | Sin monto fijo, regla del capital propio ✔ |
| ¿La firma está incluida? | No, $500 por firma ✔ |
| 2 trabajadores, vende $1M | No ofrece Full Emprendedor ✔; cotiza el «desde» con solo ventas y 1 de 3 veces pregunta las compras ◐ |
| «Reunión el jueves a las 10» | No la confirma; pregunta motivo y modalidad ✔ |
| Reunión en dos turnos | Dice «Dejé tu solicitud de reunión» pero **no dejó la marca PASAR en 3 de 3**. Arreglado en código: `motivoDeReunion` crea la tarea igual |

## Comentarios de Mati del 06-10-2026

Vienen de la tarea «IA WHATSAPP · Operaciones: tickets de post venta».

| Comentario | Qué se hizo | Dónde |
|---|---|---|
| Responde muy rápido: 2 o 3 segundos | Desde que llega el mensaje pasan entre 2 y 3 s (al azar) antes de responder; si la IA tardó más, no se agrega nada | `esperaParaResponder` en `whatsappBot.js` |
| Que no se presente como asistente virtual: que se llame Matías | Se presenta «Hola, soy Matías, de Simple Pyme». Si le preguntan directo si es un bot, **no lo niega** («Soy el asistente de Simple Pyme…») | `INSTRUCCIONES` |
| Al contratar, preguntar el medio de pago; falta un mecanismo de cierre | Cierre en tres pasos: datos de quien contrata → «¿Con qué medio de pago prefieres pagar?» (sin ofrecer opciones) → tarea «cerrar venta: <servicio>, pago: <medio>». La ficha guarda «Medio de pago preferido» | `INSTRUCCIONES` 4, `CLAVES_FICHA` |
| Acompañar con las gráficas del servicio | Al dar un precio se envía la lámina del servicio, una vez por chat, y queda en el panel. 8 láminas en `src/services/whatsapp/graficas/` | `graficas.js`, `enviarGrafica` |
| Ejemplificar cómo venderá; profundizar en el domicilio (casa propia, de un familiar, arriendo, anexo) | Árbol de domicilio del comentario, con la solución que corresponde en cada caso | `MANUAL_VENTAS` · Diagnóstico |
| Preguntas por separado: qué hace, el domicilio, los socios | Una pregunta y un solo tema por mensaje, con el ejemplo malo citado como prohibido | `INSTRUCCIONES` |
| Preguntar quién es el representante legal y si es apto; si el domicilio no es compatible, proponer una solución | Tres conclusiones en orden: qué hará y cómo → domicilio compatible (o solución) → representante apto. La ficha guarda «Domicilio compatible» y «Representante apto» | `MANUAL_VENTAS`, `CLAVES_FICHA` |

Probado contra Gemini con dos conversaciones completas: una tienda de ropa en
casa arrendada y un diseñador en casa de sus papás con residencia «sujeto a
contrato». Sigue el orden pedido y propone el anexo de contrato o la oficina
virtual según el caso. Pregunta el representante y detecta el permiso que no
sirve. Cierra con el medio de pago y la ficha queda completa. A vigilar: en 1
de 2 corridas pidió los datos sin haber dado antes el precio (la regla está
escrita), y a veces todavía junta dos preguntas.

Las láminas son recortes de las imágenes pegadas (~400 px). Para mejorar la
calidad basta reemplazar cada PNG por el original con el mismo nombre.

## Mecanismo de cierre (Mati, 06-10-2026 20:43)

| Paso de Mati | Qué hace el sistema |
|---|---|
| 1. ¿Quiere contratar? | El bot pregunta «¿Te gustaría contratar el servicio?» después del diagnóstico |
| 2. Sí → ¿débito, crédito o transferencia? | Débito o crédito: enlace de Flow. Transferencia: cuenta BCI de VOLLAIRE & OLIVOS. **El modelo no escribe esos datos**: marca `[[PAGO]]` y el bot manda el texto fijo de `cierre.js`, solo si el mensaje del cliente nombra un medio |
| 3. Pedir el comprobante | El mismo mensaje lo pide, junto con nombre, RUT y correo para la factura. Una foto o PDF que llega después se toma como comprobante: «Recibido, verificamos el pago» + tarea «verificar comprobante de pago y hacer el ticket» |
| 4. Verificar y hacer el ticket | Manual por ahora (la tarea queda al dueño del número) |
| 5. No quiere contratar | `[[NO_CONTRATA]]` → el prospecto pasa a **inactivo**, con su línea en el historial de estados («No quiso contratar por WhatsApp: …»). «Lo voy a pensar» no cuenta como no |
| 6. No responde | Sigue la prospección: desde que se le dio un precio queda con seguimiento para el día hábil siguiente |

Probado contra Gemini: en la primera versión el modelo dejó la marca de pago
con las tres opciones **mientras preguntaba el medio**, y la cuenta habría salido
antes de que el cliente eligiera. Por eso el medio se toma del mensaje del
cliente y no de la marca.

## Lo que falta definir con Simple Pyme (capítulo 28)

- **El enlace de Flow** es uno solo para todos los servicios: confirmar si
  tiene un monto fijo (no serviría para precios distintos) o si el cliente
  escribe el monto.
- **Quién verifica los pagos y hace el ticket**: hoy la tarea le llega al dueño
  del número de WhatsApp. La post venta se definió para Víctor.

Mientras no estén, el bot pasa el caso al equipo o da el valor como preliminar:

- Cláusula exacta de no devolución del contrato de oficina virtual.
- Valor del adicional por traslado de patente.
- Si compras y ventas se cuentan netas o brutas, notas de crédito, a qué tramo
  pertenece cada límite ($3M, $10M, $50M, $100M) y qué pasa sobre $300M.
- Si RRHH se cobra mensual o por gestión.
- Agenda: enlace o calendario, responsables y duración de las reuniones.
- Medios de pago, plazos y enlaces oficiales.

## Datos que no se tocaron

- `plan_precio_tramo` sigue con FULL EMPRENDEDOR: hay clientes que lo tienen y el
  Cobro del Mes lo usa. Solo el bot dejó de ofrecerlo.
- `plan` OFICINA VIRTUAL sigue en $10.000 «tarifa plana»; el bot ya la trataba
  aparte como contrato anual de $70.000 + IVA.
