# WhatsApp que vende · preguntas y flujo

> 05-10-2026. Cómo responde el bot de WhatsApp, qué guarda en el CRM y por qué.
> **Actualizado el mismo día:** se integró el manual de creación de empresas
> (docs/wa-manual-creacion-empresas.md). La oficina virtual pasó a **$70.000 + IVA
> por 12 meses** (antes el bot decía $10.000 mensual, que era un error), el bot
> **tutea y se presenta como asistente virtual**, y al cerrar una creación ofrece
> la contabilidad como opción. Donde este documento diga otra cosa, manda el manual.
> Las instrucciones viven en `src/services/whatsapp/conocimiento.js`; los
> precios salen de la tabla oficial (`plan_precio_tramo`), nunca escritos a mano.
>
> **06-10-2026 · manual v3.0** (docs/wa-manual-v3.md): el tramo contable se
> busca con **compras + ventas**, no con la facturación; se ofrecen solo
> Emprendedor (sin movimientos), Go y Executive, ya no Full Emprendedor; los
> trabajadores van por RRHH; el cierre es «¿contratar o reunión?», y la reunión
> queda como solicitud con tarea. Donde este documento diga otra cosa, manda ese.

**La meta:** que quien escribe contrate un servicio. El bot descubre qué
necesita, recomienda un plan, cierra y deja la venta lista para que una persona
la firme. Nunca da por contratado nada.

**La regla del CRM:** un contacto nuevo es **prospecto**; cuando se concreta la
venta, una persona lo convierte en **cliente**.

---

## 1 · El flujo

```
Llega un mensaje
   │
   ├─ ¿El número está en el CRM? ── no ──► se crea PROSPECTO (origen WhatsApp,
   │                                        cartera del dueño del número,
   │                                        contacto para hoy)
   │
   ├─ ¿Es CLIENTE? ── sí ──► se le atiende; no se le vende lo que ya tiene
   │
   ▼
1 DESCUBRIR   ¿Qué servicio busca?            (si no lo dijo)
2 CALIFICAR   ¿Cuánto factura al mes? ¿Tiene trabajadores?   (solo contabilidad)
3 RECOMENDAR  Un plan + precio neto + IVA + una razón       → etapa «Propuesta enviada»
              «¿Se lo dejamos listo?»                         seguimiento día hábil siguiente
4 CERRAR      «Necesito nombre, RUT y correo»
              Datos recibidos → «un ejecutivo le envía el contrato»
                              → TAREA «cerrar venta: <servicio>» al dueño del número
5 PERSONA     Llama, envía contrato, cobra → «Convertir» a cliente en el CRM
```

---

## 2 · Las preguntas y lo que contesta

### Primer contacto

| Escribe el cliente | Responde el bot | Qué pasa en el CRM |
|---|---|---|
| «Hola» | «Hola, gracias por escribir a Simple Pyme. ¿Qué servicio busca?» | Prospecto nuevo |
| «¿Cuánto cobran?» / «¿Cuáles son los valores?» | «¿Qué servicio busca: contabilidad mensual, oficina virtual, creación de empresa u otro?» | — |
| «¿Cuánto sale la contabilidad?» / «Necesito contador» | Directo: «¿Cuánto factura su empresa al mes?» (no repregunta el servicio) | Qué necesita: Contabilidad Mensual |

### Contabilidad mensual

| Escribe el cliente | Responde el bot |
|---|---|
| «Facturo 1 millón» (recién parte) | Plan EMPRENDEDOR, $10.000 + IVA. «¿Se lo dejamos listo?» |
| «Facturo 8 millones», sin trabajadores | Plan GO del tramo que corresponde ($40.000 + IVA) + una razón + cierre |
| «Tengo 3 trabajadores» | FULL EMPRENDEDOR ($85.000 + IVA en ese tramo), «incluye sus remuneraciones» + cierre |
| No quiere decir cuánto factura | Da el primer tramo como referencia y sigue |
| «Vengo de otro contador» / «estoy atrasado» | Anota posible Normalización Tributaria |

### Oficina virtual

| Escribe el cliente | Responde el bot |
|---|---|
| «Oficina virtual» | «$10.000 más IVA al mes. ¿Se lo dejamos listo?» (sin preguntar facturación) |
| «Quiero la oficina virtual» | No repregunta: confirma el precio y pide los datos que faltan |

### Servicios sin precio en la tabla

| Escribe el cliente | Responde el bot |
|---|---|
| «Quiero emitir facturas pero no tengo empresa» | Creación de empresa + inicio de actividades; pregunta qué tipo de sociedad |
| Término de giro, renta, normalización, auditoría | «Sí, lo hacemos. ¿Se lo cotizamos?» → se cotiza con una persona (tarea) |

### Cierre

| Escribe el cliente | Responde el bot | Qué pasa en el CRM |
|---|---|---|
| «Sí» / «Dale» | Pide en un mensaje: nombre completo, RUT de la empresa y correo (solo lo que falte) | — |
| Manda los datos | «Un ejecutivo le envía el contrato y la forma de pago» | Guarda nombre, RUT y correo validados · tarea «cerrar venta» |
| «Prefiero que me llamen» | Lo pasa igual | Tarea «cerrar venta (prefiere llamada)» |

### Objeciones

| Escribe el cliente | Responde el bot |
|---|---|
| «Está caro» | La alternativa más económica que le calce. Sin descuentos inventados |
| «Lo voy a pensar» | Deja el resumen del plan y el precio. No vuelve a presionar |
| «Ya tengo contador» / «solo veo precios» | Pide la facturación para una comparación justa; el cambio se hace revisando antes su situación tributaria |
| «¿Son confiables?» | Más de 200 empresas, cada una con su contabilidad separada. Nada más |
| «¿Cómo se paga?» | No nombra medios de pago: «el ejecutivo se los envía con el contrato» |
| Cambia de tema | Contesta y vuelve a la venta una sola vez |

### Casos delicados

| Escribe el cliente | Responde el bot |
|---|---|
| Manda su clave del SII | «No envíe claves por WhatsApp; el equipo se la pide por un canal seguro» + tarea |
| Ya es cliente y pregunta el precio de lo que tiene | «Su contabilidad ya la lleva la oficina»; ofrece revisar su plan con el ejecutivo |
| Reclamo o urgencia | Lo reconoce en una línea y lo pasa a una persona |

---

## 3 · Las marcas (el cliente nunca las ve)

| Marca | Cuándo la pone la IA | Qué hace el sistema |
|---|---|---|
| `[[SERVICIO: Oficina Virtual]]` | Apenas sabe qué busca | Lo suma a «Qué necesita» del prospecto |
| `[[COTIZADO]]` | Al dar un precio concreto | Etapa → «Propuesta enviada»; seguimiento el día hábil siguiente a las 10:00 |
| `[[DATOS: nombre=…; rut=…; correo=…]]` | Cuando el cliente entrega datos | Los valida y guarda (RUT con dígito verificador y cifrado; correo con @) |
| `[[PASAR: motivo]]` | Cierre con datos, cotización a medida, reclamo | Tarea de llamada al dueño del número, con los últimos mensajes |

---

## 4 · Las 50 mejoras

**Descubrir**
1. Un «Hola» solo recibe saludo y la pregunta por el servicio, en una frase.
2. «¿Cuánto cobran?» sin servicio → pregunta el servicio nombrando los 4 más pedidos.
3. Si el mensaje ya nombra el servicio, no lo repregunta (con ejemplos literales en las instrucciones).
4. La IA recibe «Este contacto» (nuevo, prospecto o cliente) antes de responder.
5. A un cliente no le cotiza lo que ya tiene: ofrece revisar su plan con el ejecutivo.
6. Un prospecto perdido que vuelve a escribir se trata con interés, sin reproches.

**Calificar**
7. Una sola pregunta por mensaje.
8. Contabilidad → primero cuánto factura al mes.
9. Trabajadores → orienta a FULL EMPRENDEDOR.
10. Viene de otro contador o atrasado → anota posible Normalización Tributaria.
11. Sin empresa → Creación de Empresa + Inicio de Actividades, y después la contabilidad.
12. Máximo dos preguntas de calificación; si no da el dato, primer tramo como referencia.

**Recomendar**
13. Un solo plan, no la tabla entera.
14. Regla de plan: recién parte → EMPRENDEDOR; sin trabajadores → GO; con trabajadores → FULL EMPRENDEDOR.
15. Precio neto + IVA, referencial, leído de la tabla oficial.
16. Una razón concreta para contratar, sacada del conocimiento (no inventada).
17. Oficina virtual: precio directo, sin calificar.
18. Venta cruzada: a quien pide oficina virtual y no tiene contador, se le menciona la contabilidad.

**Cerrar**
19. Toda respuesta con precio termina en una pregunta de cierre.
20. Si ya dijo «quiero» o «dale», no hay otra pregunta de cierre: pasa a los datos.
21. Nombre, RUT y correo se piden en un solo mensaje.
22. No pide lo que el CRM ya tiene.
23. El caso se pasa recién con los datos (o si prefiere llamada).
24. Nunca dice «contratado», «activado» ni «reservado».
25. Motivo estándar de la tarea: «cerrar venta: <servicio>».

**Objeciones**
26. «Está caro» → alternativa más económica, sin descuentos inventados.
27. «Lo voy a pensar» → resumen y sin presión.
28. «Ya tengo contador» → compara con su facturación; menciona la revisión previa al cambio.
29. «¿Son confiables?» → solo datos reales (200+ empresas).
30. «¿Cómo se paga?» → no inventa medios de pago.
31. Cambio de tema → contesta y vuelve a la venta una sola vez.

**Seguridad**
32. Nunca pide claves; si se las mandan, advierte y pasa a un canal seguro.
33. No inventa descuentos, promociones, plazos ni medios de pago.
34. Sin consejo tributario sobre el caso particular.
35. De los datos solo acepta nombre, RUT y correo: cualquier otra cosa en la marca se descarta.

**Lo que queda escrito en el CRM**
36. Número nuevo → prospecto automático (origen WhatsApp, cartera del dueño, contacto hoy).
37. No duplica: compara los últimos 8 dígitos, en cualquier estado.
38. El servicio se suma a «Qué necesita» sin pisar lo que escribió el equipo.
39. El nombre completo reemplaza al de WhatsApp («Felipe💻»), nunca a uno ya completo.
40. RUT con dígito verificador válido, cifrado; si otro registro lo tiene, no se fuerza.
41. Correo válido, agregado sin duplicar.
42. La etapa solo avanza (En conversación → Propuesta enviada); nunca Ganado ni Perdido.
43. Si se dio precio, seguimiento el día hábil siguiente a las 10:00 (aparece en «A quién contactar»).
44. La tarea de venta se actualiza con los últimos mensajes: los datos llegan aunque la IA la haya creado antes.

**Operación**
45. «Este contacto» va primero en el texto que lee la IA (al final lo ignoraba).
46. Si el modelo principal está saturado, responde enseguida el de respaldo.
47. El respaldo (`gemini-3.5-flash-lite`) se eligió probando los casos difíciles: los 2.5 inventaban medios de pago.
48. La tarea queda a nombre del dueño del número y le llega el aviso.
49. Cada WhatsApp es de su dueño: nadie más ve sus chats.
50. Panel: el encabezado dice Prospecto o Cliente, botón «Crear prospecto», y «Nuevo chat» ordenado por nombre.

---

## 5 · Cómo se verificó

- Pruebas automáticas (sin servidor): `whatsapp-traspaso` (15), `whatsapp-prospecto` (11),
  `whatsapp-conocimiento` (16), `whatsapp-por-usuario` (5). Las reglas de datos (RUT, etapa
  que solo avanza, duplicados, actualización de la tarea) se comprobaron rompiéndolas a
  propósito: las pruebas fallan.
- 10 conversaciones reales contra el modelo con los precios de producción, el 05-10-2026.
  Las 10 siguieron el flujo; el respaldo entró 5 veces sin que el cliente lo notara.

## 6 · Límites conocidos

- El modelo no siempre pone las marcas: a veces omite `[[SERVICIO]]` o pasa el caso antes
  de tiempo. Por eso lo importante está en el código (la tarea se actualiza, la etapa no
  retrocede, los datos se validan) y no solo en las instrucciones.
- La capa gratuita de Gemini se satura seguido. El respaldo lo cubre; para volumen real
  conviene la capa pagada.
- El bot no hace seguimiento por su cuenta: deja la fecha para que una persona llame. Es a
  propósito, mandar mensajes no pedidos es la «reactivación automática» que está congelada.

## 7 · Para decidir (Mati)

1. ¿Qué medios de pago se ofrecen? Cuando estén, se agregan al conocimiento y el bot los dice.
2. ¿Horario de atención y dirección? Hoy el bot dice que no los tiene.
3. ¿Está bien que la IA mueva la etapa hasta «Propuesta enviada»? (Nunca a Ganado/Perdido.)
4. ¿Qué incluye exactamente cada plan? Hoy el bot solo dice lo que está en el conocimiento.
