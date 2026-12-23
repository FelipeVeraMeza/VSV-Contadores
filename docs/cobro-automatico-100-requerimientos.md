# Cobro automático con tarjeta (Flow) · 100 requerimientos y su estado

23-12-2026 · Reemplaza la lista de 60 de [plan-flow-cargo-automatico.md](plan-flow-cargo-automatico.md), que sigue valiendo para las decisiones y la matriz de pruebas.

**Hoy está apagado y ningún cliente tiene la tarjeta inscrita.**

## Cómo funciona

1. El cliente recibe su factura con el botón «Pagar con tarjeta». La ingresa una vez, en la página de Flow, y paga esa factura.
2. La tarjeta queda registrada. Nosotros solo vemos el tipo y los últimos 4 números.
3. Desde el mes siguiente, **el día 3 a las 09:00** se cobra sola la factura del mes si sigue impaga. Quien pagó antes no recibe ningún cargo.
4. Si el banco rechaza, se intenta otra vez el día 5. Después sigue la cobranza normal.
5. El pago entra a «Pagos por aprobar» y espera el visto bueno.

## Qué falta para prenderlo, en orden

1. **Flow (Matías o Felipe):** activar Cargo Automático, subir el límite por cobro y pedir las claves de prueba (68, 86, 96, 97).
2. **Desarrollo:** la pantalla del equipo, los correos y «Mi tarjeta» (01, 08, 20, 37 a 40, 46 a 48, 50, 70 a 72).
3. **Matías:** aprobar el texto de autorización y la cláusula del contrato (57).
4. **Piloto de un mes:** la cuenta propia y 3 a 5 clientes (99).

## Estados

- **Hecho:** está en el código y con prueba automática, o comprobado leyendo el código.
- **Parcial:** el servidor lo hace, pero falta la pantalla, el correo o una comprobación. Se dice qué.
- **Falta:** no está hecho.
- **Externo:** depende de Flow, Matías o Felipe.

Prioridad: **P1** para el piloto · **P2** para el lanzamiento · **P3** después.

## Funcionales

### A. El cliente registra su tarjeta
| N° | P | Requerimiento | Estado |
|---|---|---|---|
| 01 | P1 | Botón «Pagar con tarjeta» en factura, recordatorio y aviso de suspensión, con la línea de aviso debajo. | Falta |
| 02 | P1 | El botón lleva a Flow; al volver se cobra esa factura en el momento. | Hecho |
| 03 | P1 | Enlace por factura, de un solo uso y con 30 días de vigencia. | Hecho |
| 04 | P1 | Un solo cliente en Flow por empresa. | Hecho |
| 05 | P1 | Se guarda solo el tipo de tarjeta y los últimos 4 números. | Hecho |
| 06 | P1 | Página de vuelta clara: pagado y guardada, guardada sin pago, o no registrada. | Hecho |
| 07 | P2 | Cambiar de tarjeta sin quedar con dos. | Falta |
| 08 | P2 | Página «Mi tarjeta»: verla, cambiarla o darla de baja sin escribirnos. | Falta |
| 09 | P3 | Dueño de varias empresas: usar la misma tarjeta en todas, una autorización por empresa. | Falta |
| 10 | P3 | Lo mismo para oficina virtual y renta. | Falta |

### B. El cargo del día 3
| N° | P | Requerimiento | Estado |
|---|---|---|---|
| 11 | P1 | Pasada diaria a las 09:00: el 3 la tanda del mes, después las atrasadas y los reintentos. | Hecho |
| 12 | P1 | Antes de cobrar se traen los pagos de Flow y se exige que el banco se haya leído hace menos de 6 horas. | Hecho |
| 13 | P1 | «Impaga» estricto: ni pagada, ni anulada, ni con un pago por aprobar. | Hecho |
| 14 | P1 | Se cobra el saldo con IVA menos los abonos, calculado en el servidor. | Hecho |
| 15 | P1 | Más del doble de lo habitual no se cobra sin una persona. | Hecho |
| 16 | P1 | La deuda de meses anteriores no se cobra sola. | Hecho |
| 17 | P1 | Máximo dos intentos automáticos por factura. | Hecho |
| 18 | P1 | Límite diario de cobros (40): lo que no cabe pasa al día siguiente. | Hecho |
| 19 | P1 | Interruptor general y modo prueba que solo cobra a la empresa propia. | Hecho |
| 20 | P2 | «No cobrar este mes», con motivo. | Parcial: falta la pantalla |
| 21 | P2 | Las empresas fuera de cartera pasan a revisión. | Hecho |
| 22 | P2 | Si el 3 es feriado se cobra igual, y el correo lo dice. | Parcial: falta el correo |

### C. Nunca cobrar dos veces
| N° | P | Requerimiento | Estado |
|---|---|---|---|
| 23 | P1 | Número de orden único por factura e intento, exigido por la base. | Hecho |
| 24 | P1 | Dos servidores no pueden correr la misma pasada. | Hecho |
| 25 | P1 | Si Flow no responde, se pregunta por la orden; nunca se reintenta a ciegas. | Hecho |
| 26 | P1 | Después del cargo, avisar si la misma factura recibió otro pago. | Parcial: la bandeja marca posibles dobles de Flow; falta el cruce con tarjeta y banco |
| 27 | P1 | Límite de intentos en las páginas públicas de la tarjeta. | Parcial: solo el límite general del sistema |
| 28 | P1 | El resultado se le pregunta a Flow; no se cree lo que trae el navegador. | Hecho |
| 29 | P1 | Bitácora de cada acción y de quién la hizo. | Parcial: falta el registro de la tarjeta |
| 30 | P2 | Regenerar las claves de Flow antes del lanzamiento. | Externo: Felipe |

### D. Aprobación y conciliación
| N° | P | Requerimiento | Estado |
|---|---|---|---|
| 31 | P1 | Cada cargo entra a «Pagos por aprobar» ligado a su factura. | Hecho |
| 32 | P1 | Aprobar en bloque los cargos del día. | Hecho |
| 33 | P1 | La factura queda pagada con medio «Tarjeta (automático)». | Falta: hoy quedaría como «flow» |
| 34 | P2 | El depósito de Flow en el banco se liga a sus cargos, con la comisión. | Parcial: existe para Flow, sin probar con cargos de tarjeta |
| 35 | P2 | Registrar una devolución y dejar la factura pendiente otra vez. | Falta |
| 36 | P3 | Asiento contable del cobro y de la comisión. | Falta |

### E. Correos al cliente
| N° | P | Requerimiento | Estado |
|---|---|---|---|
| 37 | P1 | Al inscrito: «Si no la pagan antes, el día 3 se cargará a la tarjeta terminada en XXXX». | Falta |
| 38 | P1 | Comprobante después de cada cargo. | Falta |
| 39 | P1 | Aviso de rechazo en palabras simples, con el enlace para pagar o cambiar la tarjeta. | Falta |
| 40 | P1 | Sin recordatorios ni suspensión mientras haya un cargo programado. | Falta |
| 41 | P2 | Confirmación cuando da de baja la tarjeta. | Falta |
| 42 | P2 | El WhatsApp responde «¿cuándo me cobran?» y «¿cómo saco mi tarjeta?». | Falta |
| 43 | P2 | Correo de lanzamiento a los clientes. | Externo: Victor |
| 44 | P3 | Aviso antes de que venza la tarjeta, si Flow entrega la fecha. | Falta |

### F. Pantallas del equipo
| N° | P | Requerimiento | Estado |
|---|---|---|---|
| 45 | P1 | Marca «Tarjeta ···1234» en Cobranza y en el Cobro del Mes. | Falta |
| 46 | P1 | Pantalla «Cobro automático» en Bancos: tarjetas, cargos, pausar, dar de baja y copiar enlace. | Parcial: falta la pantalla |
| 47 | P1 | Vista previa: a quién se cobrará, cuánto, y quién queda fuera y por qué. | Parcial: falta la pantalla |
| 48 | P1 | Resultado del día: cobrados, rechazados y para revisar. | Parcial: falta la pantalla |
| 49 | P2 | Filtro «con tarjeta / sin tarjeta». | Falta |
| 50 | P2 | «Cobrar ahora» a mano, con confirmación. | Parcial: falta la pantalla |
| 51 | P2 | Rechazos y posibles dobles llegan a la campana. | Parcial: los dobles no |
| 52 | P2 | Solo administradores cobran a mano, pausan o dan de baja. | Hecho |

### G. Medición
| N° | P | Requerimiento | Estado |
|---|---|---|---|
| 53 | P2 | Porcentaje de clientes con tarjeta, mes a mes. | Falta |
| 54 | P2 | Porcentaje cobrado el día 3, rechazos y motivos. | Falta |
| 55 | P3 | Días entre factura y pago, antes y después. Base: 12 días en promedio (agosto a noviembre de 2026). | Falta |
| 56 | P3 | Comisión de Flow comparada con transferencias. | Falta |

### H. Autorización y soporte
| N° | P | Requerimiento | Estado |
|---|---|---|---|
| 57 | P1 | Texto de autorización y cláusula del contrato aprobados. | Externo: Matías |
| 58 | P1 | Probar de punta a punta en el ambiente de pruebas de Flow. | Externo: faltan las claves de prueba |
| 59 | P1 | Manual de una página para el equipo. | Hecho: al final de este documento |
| 60 | P2 | Una baja pedida por el cliente se hace en un día hábil y queda registrada. | Parcial: falta la pantalla |

### I. Protecciones agregadas
| N° | P | Requerimiento | Estado |
|---|---|---|---|
| 61 | P1 | Si no se puede revisar quién ya pagó, no se cobra a nadie. Antes ese fallo se leía como «nadie transfirió». | Hecho 23-12 |
| 62 | P1 | Si el cliente tiene un pago sin ligar (botón de la web o transferencia que no calza), no se cobra y pasa a revisión. | Hecho 23-12 |
| 63 | P1 | Las facturas puntuales no se cobran solas: el cliente autorizó su mensualidad. | Hecho 23-12 |
| 64 | P1 | «Lo habitual» son sus últimos 6 meses, no la misma factura que se va a cobrar. | Hecho 23-12 |
| 65 | P1 | Si el servidor se reinicia a mitad de la pasada, otra la termina sin repetir cargos. | Hecho 23-12 |
| 66 | P1 | Un cargo sin confirmar se aclara a las 12:00 o a las 15:00 del mismo día. | Hecho 23-12 |
| 67 | P1 | Tope de $250.000 por cobro, el de Flow. Se sube con `FLOW_CARGO_TOPE`, máximo $500.000. | Hecho 23-12 |
| 68 | P1 | Pedir a Flow un límite mayor: 3 facturas con plan lo superan cada mes. | Externo: soporte@flow.cl |
| 69 | P2 | Respetar el máximo de Flow por cliente y día ($500.000 y 5 pagos). | Falta |
| 70 | P1 | No ofrecer la tarjeta mientras el cobro automático esté apagado. | Falta |
| 71 | P1 | Comprobar que la tarjeta que vuelve de Flow es del mismo cliente. | Falta |
| 72 | P1 | Guardar la constancia de la autorización: texto, versión, fecha e IP. | Falta |
| 73 | P2 | Tras el cargo, avisar si quedó un enlace de pago abierto de la misma factura. | Parcial: aparece cuando la factura ya figura pagada |
| 74 | P2 | Reversar un cargo desde el sistema dentro del plazo de Flow. | Falta: confirmar el plazo con Flow (parece ser 24 horas) |

## No funcionales

### J. Rendimiento y disponibilidad
| N° | P | Requerimiento | Estado |
|---|---|---|---|
| 75 | P1 | La pasada lee los pagos una sola vez, no una por cliente. | Hecho 23-12 |
| 76 | P2 | 120 clientes en menos de 10 minutos. | Falta medirlo |
| 77 | P1 | Un fallo de Flow no afecta al resto del sistema. | Hecho |
| 78 | P1 | Si la pasada de las 09:00 falla, se reintenta a las 12:00 y a las 15:00. | Hecho |
| 79 | P1 | Todas las fechas en hora de Chile. | Hecho |

### K. Seguridad y privacidad
| N° | P | Requerimiento | Estado |
|---|---|---|---|
| 80 | P1 | Cada organización ve solo sus tarjetas y cargos. | Hecho |
| 81 | P1 | Tablas con seguridad por fila activada. | Hecho |
| 82 | P1 | El número de la tarjeta nunca pasa por nuestros servidores. | Hecho |
| 83 | P1 | Claves solo en variables del servidor. | Parcial: revisar la historia del repositorio y rotarlas |
| 84 | P1 | En la base queda solo la huella del enlace, no el enlace. | Hecho |
| 85 | P2 | Plazo para guardar y borrar los datos de la tarjeta según la ley de datos personales. | Externo: revisar con Matías |

### L. Calidad y operación
| N° | P | Requerimiento | Estado |
|---|---|---|---|
| 86 | P1 | Prueba manual contra el ambiente de pruebas (`qa/flow-sandbox-tarjeta.mjs`). | Externo: faltan las claves |
| 87 | P1 | Pruebas automáticas sin tocar Flow ni la base real. | Hecho: 66 |
| 88 | P1 | Se apaga con una variable, sin perder las tarjetas. | Hecho |
| 89 | P1 | La migración tiene vuelta atrás. | Hecho |
| 90 | P2 | Alerta si el día 3 la pasada no corrió. | Falta |
| 91 | P2 | Exportar los cargos del mes a Excel. | Falta |
| 92 | P1 | Con todo apagado, los correos salen idénticos a los de hoy. | Falta: se prueba al hacer el 01 |

### M. Uso
| N° | P | Requerimiento | Estado |
|---|---|---|---|
| 93 | P1 | Mensajes al cliente en palabras simples, sin códigos. | Hecho |
| 94 | P1 | Pantallas usables en celular y a 1536×730. | Falta: con la pantalla |
| 95 | P2 | Páginas públicas usables con teclado y lector de pantalla. | Falta revisarlo |

### N. Contratación y lanzamiento
| N° | P | Requerimiento | Estado |
|---|---|---|---|
| 96 | P1 | Confirmar la comisión de Cargo Automático. | Externo: Flow |
| 97 | P1 | Publicar precio y condiciones del servicio en la web; Flow lo exige. | Externo: revisar simple-pyme.cl |
| 98 | P1 | Confirmar que la cuenta de Flow es de empresa, con banco a su nombre. | Externo: Matías |
| 99 | P1 | Piloto de un mes sin cobros dobles ni montos errados. | Falta |
| 100 | P2 | Lanzar solo si el piloto cierra limpio y con responsable para volver atrás. | Falta |

## Decisiones ya tomadas (09-12-2026)

- Se factura a fin de mes y se cobra el día 3 solo a quien no ha pagado.
- Una factura emitida después del 3 se cobra al día siguiente.
- Pagar con tarjeta es dejarla registrada: un solo botón, sin casilla extra, con la línea de aviso.
- Texto propuesto, sin aprobar: «Tu tarjeta queda registrada para pagar automáticamente tus próximas facturas el día 3 de cada mes. Puedes darla de baja cuando quieras respondiendo este correo.»

## Lo que dice Flow

De su [página de Cargo Automático](https://web.flow.cl/en-cl/preguntas-frecuentes/cargo-automatico/), leída el 22-12-2026:

- Acepta crédito, débito y prepago.
- Solo para empresas, con cuenta bancaria a nombre de la empresa y el servicio publicado en la web con precio y condiciones.
- Límites de partida: $250.000 por cobro, y $500.000 y 5 pagos al día por cliente. Se suben escribiendo a soporte@flow.cl.

Sin confirmar: la comisión, el plazo exacto para reversar, si cobra un monto de validación al registrar la tarjeta y qué hace si se repite un número de orden. La [documentación técnica](https://developers.flow.cl/en/api) se leyó solo en parte.

## Manual de una página

- **Llega «Hoy no se cobró a las tarjetas»:** no se cobró a nadie. Si el motivo es el banco, actualizarlo en Bancos › Cuentas y movimientos. Se reintenta solo a las 12:00 y a las 15:00.
- **Un cliente aparece «para revisar» por un pago sin ligar:** buscar ese pago en «Pagos por aprobar» y ligarlo a su factura, o descartarlo si es de otro servicio.
- **Rechazo:** el primero se reintenta solo el día 5. Después del segundo, cobranza normal.
- **Cobro doble:** no aprobar el segundo pago. Devolverlo desde el portal de Flow y dejarlo anotado en la factura.
- **«Yo no autoricé este cobro»:** dar de baja la tarjeta, devolver el cargo y avisar a Matías.
- **Apagar todo:** en Railway, `FLOW_CARGO_AUTOMATICO=0`. Las tarjetas quedan guardadas y no se cobra a nadie.
