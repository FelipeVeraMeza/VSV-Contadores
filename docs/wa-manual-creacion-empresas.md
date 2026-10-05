# Manual de atención por WhatsApp · Creación de empresas · v1.1

> Simple Pyme · 05-10-2026. Versión 1.1 del manual entregado el mismo día (v1.0),
> ya integrado al asistente de WhatsApp. Lo que el bot lee está en
> `src/services/whatsapp/conocimiento.js` (`MANUAL_CREACION` e `INSTRUCCIONES`).
> Si cambia un valor o una condición, se cambia ahí y en este documento.

## Qué cambió respecto de la v1.0

| # | Cambio | Por qué |
|---|---|---|
| 1 | **Oficina virtual: $70.000 + IVA por 12 meses, pago anual**, en todo el sistema | El bot decía «$10.000 mensual» (venía de la tabla de planes). Lo que se factura es $83.300 (Symmes 1483, Jesústeama 1485). Decisión de Felipe |
| 2 | **Venta cruzada:** al cerrar una creación se ofrece la contabilidad desde el primer mes, **una vez y como opción** | El negocio recurrente es la contabilidad. Decisión de Felipe: se ofrece, el cliente decide. Si el modelo no la menciona, el sistema manda una línea fija |
| 3 | **Una pregunta por mensaje** (la v1.0 permitía dos) | En las pruebas, dos preguntas seguidas sonaban a interrogatorio |
| 4 | **Patente fuera de Providencia:** no se cotiza, la revisa el equipo | La v1.0 solo cubre la gestión en Providencia |
| 5 | **Sin formulario:** por WhatsApp solo se tiene el nombre del perfil | La v1.0 asumía un formulario previo |
| 6 | **La ficha mínima se guarda sola** en el CRM, como nota del prospecto | La v1.0 pedía «entregar un resumen»; ahora una segunda lectura de la conversación la llena |
| 7 | **No se suman servicios que el cliente no pidió**, y nunca la oficina virtual a quien tendrá stock | En las pruebas el bot sumó la oficina virtual por su cuenta |
| 8 | **Tono del manual:** tutea y se presenta como asistente virtual (solo en el primer mensaje) | Decisión de Felipe |

## 1 · El flujo

```
Mensaje de un número nuevo → se crea PROSPECTO en el CRM
  │
  ├─ ¿Qué necesita?  «¿En qué te puedo ayudar: contabilidad, crear una empresa,
  │                    oficina virtual u otro?»
  │   «Necesito facturar» es ambiguo → «¿Ya tienes una empresa creada?»
  │
  ├─ CREAR EMPRESA (una pregunta por mensaje, solo lo que falta)
  │   1 actividad y cómo vende
  │   2 ¿stock o fabricación? ¿dónde?
  │   3 socios
  │   4 representante legal: chileno/extranjero, cédula, ClaveÚnica + clave SII
  │   5 domicilio y su respaldo
  │   → propuesta: servicios pedidos, neto + IVA + total, exclusiones, pendientes
  │   → «¿Avanzamos?» → nombre, RUT, correo → tarea «cerrar venta» al equipo
  │   → «Si quieres, también podemos llevarte la contabilidad desde el primer mes»
  │
  ├─ OFICINA VIRTUAL sola → $70.000 + IVA por 12 meses; ¿a qué se dedica y guardará mercadería?
  ├─ CONTABILIDAD → facturación mensual → un plan → cierre
  └─ OTRO TRÁMITE → lo mínimo para cotizar → lo cotiza una persona
```

Si el cliente pregunta el precio en cualquier momento, se le da de inmediato y se
sigue con el diagnóstico.

## 2 · Valores autorizados

| Servicio | Neto | IVA | Total |
|---|---|---|---|
| Formaliza tu Pyme — creación | $100.000 | $19.000 | $119.000 |
| Oficina virtual — 12 meses (pago anual) | $70.000 | $13.300 | $83.300 |
| Gestión de patente en Providencia (honorario, una vez) | $60.000 | $11.400 | $71.400 |
| Cada giro adicional | $30.000 | $5.700 | $35.700 |

| Combinación (sin giros extra) | Neto | Total |
|---|---|---|
| Solo creación | $100.000 | $119.000 |
| Creación + oficina virtual | $170.000 | $202.300 |
| Creación + patente | $160.000 | $190.400 |
| Creación + oficina virtual + patente | $230.000 | $273.700 |

Son sumas, no promociones. La cantidad de giros la confirma el equipo antes de cerrar.

**Incluye:** escritura y asistencia para firmar online (o coordinación en notaría),
inicio de actividades, habilitación para facturar con un giro, solicitud de cuenta en
5 bancos (el cliente elige; aprobación y costos los pone cada banco), inscripción en
Dirección del Trabajo, ISL, Registro Nacional de Pymes y Mercado Público.

**No incluye (se dice siempre):** certificado digital, pago municipal de la patente
(referencia $30.000–$60.000 semestrales, lo calcula la municipalidad), costos de
firma electrónica o notaría, cobros de terceros de los registros.

## 3 · Preguntas frecuentes y respuesta

| Cliente | Asistente |
|---|---|
| «Hola» | «Hola, soy el asistente virtual de Simple Pyme. ¿En qué te puedo ayudar: contabilidad, crear una empresa, oficina virtual u otro?» |
| «Quiero empezar a facturar» | «Te ayudamos. ¿Ya tienes una empresa creada o necesitas crear una nueva?» |
| «Venderé ropa por Instagram y la guardaré en mi casa» | «Como tendrás mercadería en casa, hay que revisar ese domicilio y su autorización de uso. ¿La propiedad es tuya, de un socio o de otra persona?» |
| «El proveedor entrega directo al comprador» | «¿Tú recibirás o guardarás productos en algún momento, o todo lo despacha el proveedor?» |
| «Tengo residencia temporal» | «¿Tu cédula está vigente y qué permiso tienes? Lo revisamos antes de confirmar la representación legal.» |
| «Solo tengo ClaveÚnica» | «Para trabajar el proceso con nosotros necesitamos también tu clave del SII activa. Te orientamos para obtenerla.» |
| «¿Me aseguran cuenta gratis?» | «Gestionamos la solicitud en cinco bancos y tú eliges. La aprobación y los costos los pone cada banco: no podemos garantizar una cuenta gratuita.» |
| «¿Los $60.000 incluyen la patente para siempre?» | «Son $60.000 + IVA por nuestra gestión, una vez. El cobro municipal es aparte, por período; como referencia $30.000–$60.000 semestrales.» |
| «Quiero creación, oficina y patente» | «Los tres suman $230.000 + IVA, total $273.700. La oficina cubre 12 meses. Aparte van el certificado digital y la patente municipal.» |
| «¿Cuánto cuesta la oficina virtual?» | «$70.000 + IVA por 12 meses. ¿A qué se dedica tu empresa y guardarás mercadería?» |
| Manda su clave del SII | «No envíes tus claves por aquí; el equipo las pide por un canal seguro.» (la clave no se guarda en ningún lado) |
| «¿Cómo se paga? ¿Cuánto demora?» | No nombra medios de pago ni plazos: los envía el ejecutivo con el contrato |

## 4 · La ficha que recibe el equipo

Se guarda sola como nota del prospecto («📋 Ficha de WhatsApp (asistente virtual)»),
una por persona, y se completa a medida que el cliente cuenta más:

`Actividad · Cómo vende · Stock · Fabricación · Socios · Representante legal ·
Requisitos · Domicilio · Servicios · Valor informado · Pendientes`

Todo queda marcado como «declarado por el cliente, sin verificar». Nunca guarda
contraseñas: si el cliente escribe una, se borra antes de guardar.

## 5 · Lo que el equipo todavía tiene que definir

Mientras no esté, el asistente dice que «lo confirma el equipo»:

1. Costos de firma online y de notaría.
2. Plazos que se ofrecen.
3. Medios y condiciones de pago.
4. Canal seguro para recibir documentos y claves.
5. Qué cobros de terceros de los registros cubre el servicio.
6. Procedimiento de revisión migratoria.
7. Cómo se elige la forma jurídica (SpA, EIRL, Limitada).
8. Gestión de patente fuera de Providencia.

## 6 · Fuentes

- Instrucciones comerciales de Simple Pyme, 05-10-2026 (manual v1.0).
- Registro de Empresas y Sociedades, Inicio de Actividades en el SII.
  https://www.registrodeempresasysociedades.cl/InicioActividadesSII.aspx
- SII, Oficio 3294 de 2015, uso de oficinas virtuales.
  https://www.sii.cl/normativa_legislacion/jurisprudencia_administrativa/otras_normas/2015/ja3294.htm
