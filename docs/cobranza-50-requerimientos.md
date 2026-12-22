# Cobranza: los 50 requerimientos

Estado al 21-12-2026. El código está en el computador de Felipe, sin subir; la migración ya está aplicada. La conciliación de Flow y Bancos sigue en `docs/bancos-flow-60-requerimientos.md`.

**Estados.** *Hecho*: programado y probado. *Ya existía*: se revisó y se dejó a la vista. *Depende de Felipe*: no se puede hacer desde el código.

## Para que funcione completo

1. La migración `src/DatabaseThings/migrations/2026-12-21_plan_cobranza.sql` **ya está aplicada** (21-12-2026). Solo agrega; la vuelta atrás es `ROLLBACK_2026-12-21_plan_cobranza.sql`. Falta subir el código.
2. Vincular un WhatsApp en Comunicaciones → WhatsApp. Cada persona usa el suyo.
3. Revisar las reglas en Cobranza → Control. **Todo lo automático nace apagado.**

## Etapa 1 · Urgente

| N° | Requerimiento | Estado |
|---|---|---|
| 1 | Subir Cobranza y usarla una semana | Subido el 22-12-2026; falta usarla una semana |
| 2 | Conectar el WhatsApp de Matías y probarlo | Depende de Felipe y Matías: hay que escanear el QR |
| 3 | Avisar cuando un WhatsApp se desconecta | Hecho: aviso a su dueño y en el Dashboard |
| 4 | Cambiar las claves expuestas y cerrar el repositorio | Depende de Felipe: ver abajo |
| 5 | Completar los teléfonos que faltan | Hecho: lista en Control, y se guarda en la ficha al escribir |
| 6 | Enviar las 3 facturas que no llegaron | Depende de Felipe: son correos reales. 1606 y 1616 no tienen dirección |
| 7 | Revisar la factura 1833 | Resuelto: ya figura pagada |
| 8 | No emitir con vencimiento pasado | Hecho: esos meses ya no se pueden elegir |
| 9 | Tope de avisos por cliente | Hecho: 2 por semana y 48 h, sumando correo y WhatsApp. Se puede forzar viéndolo |
| 10 | Robot del BCI: paso que falla y reintento | Hecho: límite por paso y un reintento a los 10 minutos, nunca si falla la clave |

## Etapa 2 · WhatsApp

| N° | Requerimiento | Estado |
|---|---|---|
| 11 | Mensaje según el caso | Hecho: por vencer, vencida, segundo aviso y último plazo |
| 12 | Editar los textos | Hecho: Control → Mensajes de WhatsApp |
| 13 | Un solo mensaje por varias facturas | Hecho |
| 14 | Adjuntar el PDF | Hecho: sale cerca de un minuto después |
| 15 | Elegir a quién escribirle | Hecho |
| 16 | Ver si llegó y se leyó | Hecho: en la fila |
| 17 | Ver la respuesta | Hecho: en la fila y en Hoy |
| 18 | Avisar cuando contesta | Hecho: al dueño del WhatsApp y al responsable (a este, sin el texto) |
| 19 | Reconocer un comprobante | Hecho: queda por revisar. Nunca marca nada pagado |
| 20 | Lista de WhatsApp de hoy, con pausa | Hecho: 30 segundos entre envíos |
| 21 | Horario | Hecho: lunes a viernes 9 a 20, sábado 10 a 14; nunca domingo ni feriado |
| 22 | Respetar a quien no quiere WhatsApp | Hecho: se marca a mano o solo, si lo pide por el chat |
| 23 | Evaluar la API oficial | Hecho: ver abajo |

## Etapa 3 · Seguimiento

| N° | Requerimiento | Estado |
|---|---|---|
| 24 | Calendario automático | Hecho, por correo y apagado: -3, 0, 3, 10 y 20 días |
| 25 | Pausar si prometió pagar | Hecho: en correo y WhatsApp |
| 26 | Reactivar si no cumple | Hecho |
| 27 | Tarea para llamar a los 15 días | Hecho, apagado |
| 28 | Responsable por deudor | Hecho: en la ficha |
| 29 | Mi cobranza de hoy | Hecho: vista Hoy |
| 30 | Acuerdos en cuotas | Hecho: avanza solo con los pagos |
| 31 | Factura en disputa | Hecho |
| 32 | Suspensión con aprobación | Hecho: la aprueba otra persona. No apaga servicios: deja constancia |
| 33 | Reactivar al pagar | Hecho: aparece en Hoy y avisa |
| 34 | Incobrables | Hecho: con aprobación. No hace el asiento contable |

## Etapa 4 · Pagos

| N° | Requerimiento | Estado |
|---|---|---|
| 35 | Proponer el pago que calza | Ya existía: «pago que calza» |
| 36 | Aprobar varios | Hecho: botón en Control (usa lo de Bancos) |
| 37 | Avisar si sobra o cubre varias | Ya existía: al marcar pagada |
| 38 | Facturas duplicadas | Hecho: en Control |
| 39 | Un enlace por toda la deuda | Hecho: Bancos propone repartirlo |
| 40 | Ofrecer pago con tarjeta | Hecho: lista en Control. La inscripción es la de siempre |
| 41 | Adjuntar comprobante | Hecho: foto o PDF de hasta 5 MB |
| 42 | Fecha real del pago | Hecho: ya no viene puesta la de hoy |

## Etapa 5 · Control

| N° | Requerimiento | Estado |
|---|---|---|
| 43 | Resumen semanal | Hecho, apagado: aviso interno los lunes |
| 44 | Meta del mes | Hecho: Control y Dashboard |
| 45 | Qué aviso funciona | Hecho: es una pista, no una prueba |
| 46 | Clientes que empiezan a atrasarse | Hecho |
| 47 | Proyección de caja | Ya existía: Facturación → Resumen |
| 48 | Perfil solo Cobranza | Hecho: Administración → Usuarios. El servidor lo exige |
| 49 | Historial de cambios | Hecho: en la ficha |
| 50 | Corregir las pruebas que fallaban | Hecho |

**Además, el Dashboard principal:** «Para hoy» arriba, meta de cobro, saldo del banco, comparación contra los mismos días del mes anterior, y cifras de la oficina con «Todas las empresas» (antes mostraba $0).

## Punto 4 · Claves expuestas

El 21-12-2026 el repositorio **seguía público** (responde sin iniciar sesión) y el archivo de claves está en su historia. En orden:

1. **GitHub → Settings → General → Change visibility → Private.** Un minuto; es lo primero. No borra lo ya copiado, por eso hay que seguir.
2. Clave de la base de datos (Supabase), y actualizarla en Railway.
3. Clave del BCI.
4. Clave del SII de la firma y del certificado digital.
5. Clave de Gmail y la clave secreta de Supabase.
6. Clave que cifra las credenciales de los clientes. Esta va al final y con ayuda: exige volver a cifrar todo con un script, probado antes sobre una copia.

Detalle en `docs/sec-003-rotacion-de-credenciales.md`.

## Punto 23 · API oficial de WhatsApp

| | Hoy (WhatsApp vinculado) | API oficial |
|---|---|---|
| Costo | $0 | Cerca de $18 a $22 por mensaje de aviso |
| Varios a la vez | No: arriesga el bloqueo del número | Sí |
| Textos | Libres | Plantillas aprobadas por Meta |
| Número | El de cada persona | Uno de la empresa |

El costo sale de terceros y no coincide entre ellos: [un agregador](https://www.useinvent.com/es/whatsapp-pricing/chile) indica $17,66 y [ManyChat](https://help.manychat.com/hc/en-us/articles/14281380243740) US$ 0,023. La tarifa oficial está en [Meta](https://developers.facebook.com/docs/whatsapp/pricing); hay que confirmarla antes de presupuestar.

**Recomendación:** no todavía. Con unos 40 clientes vencidos, escribir de a uno alcanza y el costo no es el problema. Conviene revisarlo si Control muestra que WhatsApp cobra bastante mejor que el correo (39 % se paga dentro de 7 días).
