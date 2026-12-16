# Ventas por WhatsApp · precios y qué pasa cuando alguien paga (16-12-2026)

Para el equipo de ventas. Los precios son los que cobra el sistema hoy: los servicios
salen de `src/services/whatsapp/tarifario.js` y la contabilidad de la tabla
`plan_precio_tramo` (la misma del Cobro del Mes). Si cambia un precio, se cambia ahí y
la IA y los enlaces de pago lo toman solos.

## El camino de una venta

```
Escribe al número de ventas ──► PROSPECTO en el CRM (desde el primer mensaje)
        │
        ▼
La IA pregunta qué necesita, cotiza con estos precios y ofrece una videollamada
        │
        ├─ quiere hablar antes ──► elige hora ──► reunión de venta (15 min, sala con enlace)
        │
        ▼
«¿Avanzamos?» ──► débito o crédito ──► pide el correo ──► ENLACE DE FLOW por el total exacto
        │                                                   (lo calcula el servidor, no la IA)
        └─ transferencia ──► datos de la cuenta BCI ──► manda el comprobante ──► lo verifica una persona
        │
        ▼
Flow confirma el pago ──► pasa a CLIENTE en el CRM (estado «activo», etapa «Ganado»)
        ├─ al cliente: «ya eres cliente», qué sigue con lo que compró y 3 horas para la
        │  videollamada de inicio (o el enlace /agendar)
        └─ al equipo: tarea «pagó $X y ya es cliente» + nota en la ficha con los pasos
```

- **Número de ventas** = un WhatsApp con la IA de respuestas encendida. En un número
  personal (IA apagada) se sigue usando la calificación: solo el interés real pasa a
  prospecto, para no meter a la familia en el CRM.
- **No contrata**: la IA lo marca y el prospecto pasa a «inactivo». **No responde**: sigue
  el seguimiento automático de la cotización.
- **Transferencia**: no se puede verificar sola. Cuando la persona del equipo confirma el
  comprobante, pone la etapa «Ganado» en la ficha y el sistema lo pasa a cliente.
- **La empresa no se crea sola**: hace falta su RUT y razón social (y en una creación aún
  no existe). Cuando se tengan, botón «Crear empresa» en la ficha de la persona.

## Precios

Todos más IVA (19 %), salvo la firma. El enlace de Flow cobra el **total**.

### Servicios de una vez

| Servicio | Neto | Total con IVA |
|---|---:|---:|
| Formaliza tu Pyme (creación de empresa) | $100.000 | $119.000 |
| Giro adicional (cada uno) | $30.000 | $35.700 |
| Creación tradicional | $300.000 | $357.000 |
| Oficina virtual, 12 meses | $70.000 | $83.300 |
| Patente en Providencia (gestión) | $60.000 | $71.400 |
| Paquete oficina virtual + patente | $100.000 | $119.000 |
| Registro de marca | $199.000 | $236.810 |
| Modificación de EIRL o Limitada | $70.000 | $83.300 |
| Modificación de SpA | $150.000 | $178.500 |
| Firma digital de escritura (cada firma, sin IVA) | $500 | $500 |
| Web, auditoría y otros «desde» | lo cotiza el equipo | sin enlace automático |

Combinaciones frecuentes: creación + oficina $202.300 · creación + patente $190.400 ·
creación + oficina + patente $273.700. No incluye certificado digital, el pago municipal
de la patente (referencia $30.000 a $60.000 semestrales), notaría ni cobros de terceros.

### Contabilidad mensual (el enlace cobra el primer mes)

El tramo se mide por **compras + ventas del mes**.

| Tramo (compras + ventas) | Go | Executive |
|---|---:|---:|
| 1 · hasta $3 millones | $30.000 ($35.700) | $50.000 ($59.500) |
| 2 · $3 a $10 millones | $40.000 ($47.600) | $70.000 ($83.300) |
| 3 · $10 a $50 millones | $50.000 ($59.500) | $100.000 ($119.000) |
| 4 · $50 a $100 millones | $70.000 ($83.300) | $200.000 ($238.000) |
| 5 · $100 a $300 millones | $70.000 ($83.300) | $350.000 ($416.500) |

- **Emprendedor** $10.000 + IVA ($11.900): solo empresas **sin movimientos** (una compra ya
  la saca).
- **Remuneraciones**: $10.000 + IVA ($11.900) por trabajador, aparte del plan.
- Solo Executive trae una reunión mensual incluida.
- ⚠️ **Go tramo 5 cuesta lo mismo que el tramo 4** ($70.000). Puede estar bien, pero parece
  un error de carga: confirmarlo.
- Full Emprendedor sigue en la tabla para los clientes que lo tienen, pero no se vende.

## Qué pasa en cada caso cuando paga

Lo que **le llega al cliente** (sin plazos: el equipo todavía no los definió) y lo que
**hace el equipo**. Si compró varias cosas, van en este orden.

| Compró | Le decimos al cliente | Hace el equipo |
|---|---|---|
| Creación (Formaliza, tradicional, giros, firmas) | En la reunión revisamos socios, nombre, giro y domicilio; preparamos la escritura, lo acompañamos a firmar y hacemos el inicio de actividades | Giros y forma jurídica, escritura y firma, inicio de actividades, facturación, solicitud de cuenta en 5 bancos, inscripciones (DT, ISL, Registro de Pymes, Mercado Público) |
| Oficina virtual (o paquete) | Le mandamos el contrato para firmar en línea; firmado, registra la dirección en el SII | Contrato de 12 meses, alta en Contratos de oficina virtual y, si es paquete, la patente |
| Patente | Pedimos los documentos y hacemos el trámite en Providencia; el pago municipal es aparte | Documentos, solicitud en la municipalidad, recordarle el pago municipal |
| Contabilidad (Emprendedor, Go, Executive) | En la reunión vemos su situación con el SII y cómo nos manda la información; las claves por canal seguro, nunca por el chat; desde ahí llevamos su F29 y libros | Crear la empresa en el CRM con su RUT, contrato del plan, claves por canal seguro, asignar contador y dejarla en el Cobro del Mes |
| Remuneraciones | Pedimos los datos de sus trabajadores para contratos, liquidaciones y Previred | Datos de trabajadores, contratos, liquidaciones y Previred |
| Marca | Revisamos que esté disponible y presentamos la solicitud en INAPI | Búsqueda de disponibilidad y solicitud en INAPI |
| Modificación | Revisamos el cambio y preparamos la escritura para firmarla | Definir el cambio, escritura, firma e inscripción |

En todos los casos el equipo además **aprueba el pago en «Pagos por aprobar» y emite la
factura**. La videollamada de inicio dura 15 minutos y queda en la agenda de quien es dueño
del número (si el cliente elige una hora en el chat, la IA la agenda sola).

## Lo que falta definir (lo dice el manual de creación, punto 5)

Plazos que se ofrecen, costos de firma online y notaría, canal seguro para documentos y
claves, y cómo se elige la forma jurídica. Mientras no estén, la IA dice «lo confirma el
equipo».

Código: `src/lib/ventaPagada.js` (textos y orden), `src/services/whatsapp/ventaPagada.js`
(pasa a cliente), `avisarPagoRecibido` en `whatsappBot.js`. Pruebas:
`qa/casos/venta-pagada.test.mjs` y `qa/casos/prospectos-whatsapp.test.mjs` (P17, C18).
