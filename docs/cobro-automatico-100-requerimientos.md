# Cobro con tarjeta guardada (Flow) · 100 requerimientos y su estado

23-12-2026 · Los 100 son **solo** del cobro con tarjeta. Las decisiones D1–D7 y la matriz original están en [plan-flow-cargo-automatico.md](plan-flow-cargo-automatico.md).

**En producción está apagado y ningún cliente tiene su tarjeta guardada.** Subido a main el 23-12, apagado y sin aplicar la migración `2026-12-23_tarjeta_autorizacion.sql`: así no se ofrece ni se cobra (`qa/casos/cargo-tarjeta-sin-migracion.test.mjs`).

## La regla (Felipe, 23-12-2026)

Reemplaza el «día 3 automático» del 09-12.

1. El cliente registra su tarjeta en la página de Flow. **Solo se guarda: no se cobra nada**, y sirve pague como pague.
2. Tú **pides** el cobro de una factura en Bancos › Cobro con tarjeta, viendo el monto. Sin ese pedido no se carga nunca.
3. Pasan **1 o 2 días** (tú eliges, por omisión 2). Hasta ese momento lo puedes cancelar.
4. Ese día a las 09:00 se carga la tarjeta. **Si el monto cambió o el cliente ya pagó, no se cobra** y el pedido se cierra diciendo por qué.
5. Si el banco rechaza, un solo reintento 2 días después, dentro del mismo pedido. Luego, cobranza normal.
6. Lo cobrado entra a «Pagos por aprobar» y espera el visto bueno.

**Decidido el 23-12-2026:** registrar la tarjeta solo la guarda; no paga ninguna factura. La marca «Tarjeta ···1234» en Cobranza (45) y el aviso si un cobro pedido no salió (90) ya están hechos. Devolver un cargo desde Octopus (74) queda para la segunda etapa.

## Qué se guarda

| Qué | Dónde | Detalle |
|---|---|---|
| El número de la tarjeta, vencimiento y CVV | **Flow, nunca nosotros** | No pasan por nuestros servidores. |
| Tipo y últimos 4 números, código del cliente en Flow, fecha de alta y de baja | `flow_cliente` | Una fila por empresa. |
| Lo que autorizó el cliente: texto, versión, fecha, IP y navegador | `flow_inscripcion` | Es la respuesta a «yo no autoricé esto». |
| El pedido: factura, monto, día, quién lo pidió y cómo terminó | `cargo_solicitud` | Nueva. La base no acepta un cargo sin su pedido. |
| Cada cargo y su resultado | `cargo_tarjeta` y `pago_flow` | Con el número de orden de Flow. |
| Qué hizo la pasada de cada día | `cargo_corrida` | |

## En qué etapa está

| Etapa | Estado | Para salir de ella |
|---|---|---|
| 1. Desarrollo | Lista para el piloto | — |
| 2. QA sin Flow | Pasa: 147 pruebas automáticas y 38 comprobaciones en navegador | — |
| 3. QA con Flow de verdad | **No empezada** | Claves de sandbox y correr `node qa/flow-sandbox-tarjeta.mjs` (58, 86) |
| 4. Subir apagado | Subido el 23-12. Falta aplicar la migración `2026-12-23_tarjeta_autorizacion.sql` | Correos idénticos a los de hoy (92, ya probado) |
| 5. Piloto solo con la empresa propia | — | Flow activa el servicio (68, 96–98) y Matías aprueba el texto (57) |
| 6. Piloto con 3 a 5 clientes, un mes | — | Cero cobros dobles o con monto errado (99) |
| 7. Todos los clientes | — | Decisión de Felipe y Matías (100) |

## Riesgos

| Riesgo | Qué lo frena hoy | Responsable |
|---|---|---|
| Cobrar un monto equivocado | Pedido con el monto a la vista, 1 o 2 días para cancelar y monto fijo. Si igual pasa: devolverlo en el portal de Flow | Quien pide el cobro |
| Cobrar dos veces | 23 a 28, 61, 62 y el aviso de doble pago (26) | Desarrollo |
| Que Flow no tenga activo el cargo a tarjeta en la cuenta | Nada: se sabrá en la etapa 3 (sandbox) y al activarlo | Felipe |
| Que un cliente diga que no autorizó | La constancia (72) y el correo antes del cargo (37) | Matías aprueba el texto |
| Seguridad de las claves | — | Felipe: puntos 30 y 83 |

## Los 100

**Desarrollo:** Hecho · Parcial · Falta · Externo (depende de Flow, Matías, Felipe o Victor).
**QA:** Pasa (prueba automática) · Navegador (visto en pantalla con datos de prueba) · Leído (comprobado leyendo el código) · Pendiente · — (nada que probar todavía).
**Evidencia:** CT = `qa/casos/cargo-tarjeta.test.mjs` · CR = `cargo-tarjeta-reglas` · CC = `cargo-tarjeta-correos` · RU = `cargo-tarjeta-rutas`.
**P:** P1 piloto · P2 lanzamiento · P3 después.

### A. El cliente registra su tarjeta
| N° | P | Requerimiento | Desarrollo | QA | Evidencia o qué falta |
|---|---|---|---|---|---|
| 01 | P1 | Enlace «Registrar una tarjeta» en factura, recordatorio y suspensión, con lo que autoriza. El pago de siempre no cambia. | Hecho | Pasa | CC «01» |
| 02 | P1 | Al volver de Flow la tarjeta queda guardada y no se cobra nada. | Hecho | Pasa | CT I01, I01b |
| 03 | P1 | Enlace de un solo uso, 30 días, con o sin factura. | Hecho | Pasa | CT I04, «enlace vencido» |
| 04 | P1 | Un solo cliente en Flow por empresa. | Hecho | Pasa | CT I01 |
| 05 | P1 | Se guarda solo el tipo y los últimos 4 números. | Hecho | Pasa | CT I01 |
| 06 | P1 | Página de vuelta clara: guardada, cambiada o no registrada. | Hecho | Navegador | |
| 07 | P2 | Cambiar de tarjeta sin quedar con dos. | Hecho | Pasa | CT «07 y 08» |
| 08 | P2 | «Mi tarjeta»: verla, cambiarla o darla de baja sin escribirnos. | Hecho | Pasa + Navegador | CT «07 y 08» |
| 09 | P3 | Dueño de varias empresas: la misma tarjeta en todas. | Falta | — | |
| 10 | P3 | Lo mismo para oficina virtual y renta. | Falta | — | |

### B. El pedido y el cargo
| N° | P | Requerimiento | Desarrollo | QA | Evidencia o qué falta |
|---|---|---|---|---|---|
| 11 | P1 | Solo se carga lo que una persona pidió 1 o 2 días antes, a las 09:00. | Hecho | Pasa + Navegador | CT «Nunca se cobra sin que alguien lo pida» (21) |
| 12 | P1 | Antes de cobrar se traen los pagos de Flow y se exige el banco leído hace menos de 6 horas. | Hecho | Pasa | CT RQ-12 |
| 13 | P1 | «Impaga» estricto: ni pagada, ni anulada, ni con un pago por aprobar. | Hecho | Pasa | CR «pudo pasar algo» |
| 14 | P1 | Saldo con IVA menos abonos, calculado en el servidor. Si no es el que se vio, no se programa. | Hecho | Pasa | CT «monto que se vio», «abono parcial» |
| 15 | P1 | Más del doble de lo habitual: hay que elegirla una por una, con el aviso a la vista. | Hecho | Pasa + Navegador | CT, CR «lo raro se avisa» |
| 16 | P1 | Deuda de meses anteriores: lo mismo. | Hecho | Pasa | CT «con avisos» |
| 17 | P1 | Máximo dos intentos por pedido. | Hecho | Pasa | CT C08 |
| 18 | P1 | Límite diario de cobros (40): lo que no cabe pasa al día siguiente. | Hecho | Pasa | CT RQ-18 |
| 19 | P1 | Interruptor general y modo prueba solo con la empresa propia. | Hecho | Pasa | CT RQ-19, «70» |
| 20 | P2 | «No cobrar este mes», con motivo. | Hecho | Pasa + Navegador | CT RQ-20 |
| 21 | P2 | Las empresas fuera de cartera llevan aviso. | Hecho | Pasa | CR «lo raro se avisa» |
| 22 | P2 | Se cobra aunque sea feriado, y el correo lo dice. | Hecho | Pasa | CC «37 y 22» |

### C. Nunca cobrar dos veces
| N° | P | Requerimiento | Desarrollo | QA | Evidencia o qué falta |
|---|---|---|---|---|---|
| 23 | P1 | Orden única por factura e intento, exigida por la base. | Hecho | Pasa | CT C02 |
| 24 | P1 | Dos servidores no corren la misma pasada. | Hecho | Pasa | CT C02 |
| 25 | P1 | Si Flow no responde, se pregunta por la orden; nunca se reintenta a ciegas. | Hecho | Pasa | CT C03 |
| 26 | P1 | Avisar si la misma factura recibió otro pago después del cargo. | Hecho | Pasa | CT «26 y 33» |
| 27 | P1 | Límite de intentos en las páginas públicas de la tarjeta. | Hecho | Leído | `src/routes/flow.routes.js` |
| 28 | P1 | El resultado se le pregunta a Flow; no se cree al navegador. | Hecho | Pasa | CT «71 y 72» |
| 29 | P1 | Bitácora de cada acción y de quién la hizo. | Hecho | Pasa | CT «71 y 72», RU |
| 30 | P2 | Regenerar las claves de Flow antes del lanzamiento. | Externo | — | Felipe |

### D. Aprobación y conciliación
| N° | P | Requerimiento | Desarrollo | QA | Evidencia o qué falta |
|---|---|---|---|---|---|
| 31 | P1 | Cada cargo entra a «Pagos por aprobar» ligado a su factura. | Hecho | Pasa | CT «pedida el 1 a 2 días» |
| 32 | P1 | Aprobar en bloque los cargos del día. | Hecho | Pasa | `bandeja-pagos` |
| 33 | P1 | La factura queda pagada con «Tarjeta (automático)». | Hecho | Pasa | CT «26 y 33» |
| 34 | P2 | El depósito de Flow se liga a sus cargos, con la comisión. | Parcial | Pendiente | Existe para Flow; sin probar con cargos de tarjeta |
| 35 | P2 | Registrar una devolución y dejar la factura pendiente otra vez. | Falta | — | |
| 36 | P3 | Asiento contable del cobro y de la comisión. | Falta | — | |

### E. Correos al cliente
| N° | P | Requerimiento | Desarrollo | QA | Evidencia o qué falta |
|---|---|---|---|---|---|
| 37 | P1 | Al pedir el cobro: «El 25 de diciembre cobraremos…», con monto, día y últimos 4 números. Se puede desmarcar. | Hecho | Pasa | CT «se le avisa el día y el monto» |
| 38 | P1 | Comprobante después de cada cargo. | Hecho | Pasa | CT «38 y 39» |
| 39 | P1 | Aviso de rechazo en palabras simples, con el enlace para pagar o cambiar la tarjeta. | Hecho | Pasa | CT «38 y 39» |
| 40 | P1 | Sin recordatorios ni suspensión mientras haya un cobro pedido. | Hecho | Pasa | CT R01, R02 |
| 41 | P2 | Confirmación de la baja, y de un cobro cancelado que ya se había avisado. | Hecho | Pasa | CT |
| 42 | P2 | El WhatsApp responde «¿cuándo me cobran?» y «¿cómo saco mi tarjeta?». | Falta | — | |
| 43 | P2 | Correo de lanzamiento a los clientes. | Externo | — | Victor |
| 44 | P3 | Aviso antes de que venza la tarjeta. | Falta | — | Ver si Flow entrega la fecha |

### F. Pantallas del equipo
| N° | P | Requerimiento | Desarrollo | QA | Evidencia o qué falta |
|---|---|---|---|---|---|
| 45 | P1 | Marca «Tarjeta ···1234» en Cobranza y en el Cobro del Mes. | Hecho | Pasa | CR «45», RU «45» y navegador. Son una sola pantalla. Con el cobro pedido dice qué día se carga |
| 46 | P1 | Pantalla en Bancos: tarjetas, cargos, pausar, dar de baja y copiar enlace. | Hecho | Navegador | |
| 47 | P1 | Qué está por pedir, qué está pedido y para cuándo, y qué queda fuera y por qué. | Hecho | Pasa + Navegador | CT RQ-47 |
| 48 | P1 | Resultado de cada pasada: cobrados, rechazados, por revisar y cerrados sin cobrar. | Hecho | Navegador | |
| 49 | P2 | Filtro «con tarjeta / sin tarjeta» en Clientes. | Falta | — | |
| 50 | P2 | Pedir cobros en grupo y cancelarlos. No existe «cobrar ahora»: se saltaba la espera. | Hecho | Pasa + Navegador | CT |
| 51 | P2 | Rechazos, pedidos no cobrados y posibles dobles llegan a la campana. | Hecho | Pasa | CT |
| 52 | P2 | Solo administradores piden cobros, pausan o dan de baja. Cancelar puede todo el equipo de cobranza. | Hecho | Pasa | RU |

### G. Medición
| N° | P | Requerimiento | Desarrollo | QA | Evidencia o qué falta |
|---|---|---|---|---|---|
| 53 | P2 | Porcentaje de clientes con tarjeta, mes a mes. | Falta | — | |
| 54 | P2 | Porcentaje cobrado al primer intento, rechazos y motivos. | Falta | — | |
| 55 | P3 | Días entre factura y pago, antes y después. Base: 12 días (agosto a noviembre de 2026). | Falta | — | |
| 56 | P3 | Comisión de Flow comparada con transferencias. | Falta | — | |

### H. Autorización y soporte
| N° | P | Requerimiento | Desarrollo | QA | Evidencia o qué falta |
|---|---|---|---|---|---|
| 57 | P1 | Texto de autorización y cláusula del contrato aprobados. | Externo | — | Matías |
| 58 | P1 | Probar de punta a punta en el ambiente de pruebas de Flow. | Externo | Pendiente | Claves de sandbox (Felipe) |
| 59 | P1 | Manual de una página para el equipo. | Hecho | Leído | Al final |
| 60 | P2 | Una baja pedida por el cliente queda registrada, y él también puede hacerla solo. | Hecho | Pasa | CT RQ-60 |

### I. Protecciones agregadas
| N° | P | Requerimiento | Desarrollo | QA | Evidencia o qué falta |
|---|---|---|---|---|---|
| 61 | P1 | Si no se puede revisar quién ya pagó, no se programa ni se cobra. | Hecho | Pasa | CT |
| 62 | P1 | Con un pago del cliente sin ligar, no se cobra. | Hecho | Pasa | CT «botón de la web», CR |
| 63 | P1 | Las facturas puntuales llevan aviso y se eligen una por una. | Hecho | Pasa | CT «con avisos» |
| 64 | P1 | «Lo habitual» son sus últimos 6 meses, no la misma factura. | Hecho | Pasa | CT «más del doble» |
| 65 | P1 | Si el servidor se reinicia a mitad de la pasada, otra la termina sin repetir. | Hecho | Pasa | CT |
| 66 | P1 | Un cargo sin confirmar se aclara a las 12:00 o a las 15:00. | Hecho | Pasa | CT |
| 67 | P1 | Tope de $250.000 por cobro, el de Flow (`FLOW_CARGO_TOPE`, máximo $500.000). | Hecho | Pasa | CR, CT |
| 68 | P1 | Pedir a Flow un límite mayor: 3 facturas con plan lo superan cada mes. | Externo | — | soporte@flow.cl |
| 69 | P2 | Respetar el máximo de Flow por cliente y día ($500.000 y 5 pagos). | Falta | — | |
| 70 | P1 | Apagado o en modo prueba no se ofrece ni se cobra. | Hecho | Pasa + Navegador | CT «70» |
| 71 | P1 | Comprobar que la tarjeta que vuelve de Flow es del mismo cliente. | Hecho | Pasa | CT «71 y 72» |
| 72 | P1 | Constancia de la autorización: texto, versión, fecha e IP. | Hecho | Pasa | CT «71 y 72» |
| 73 | P2 | Tras el cargo, avisar si quedó un enlace de pago abierto de la misma factura. | Parcial | Pendiente | Aparece cuando la factura ya figura pagada |
| 74 | P2 | Devolver un cargo desde el sistema dentro de las 24 horas de Flow. | Falta | — | `customer/reverseCharge`; probar antes en sandbox |

### J. Rendimiento y disponibilidad
| N° | P | Requerimiento | Desarrollo | QA | Evidencia o qué falta |
|---|---|---|---|---|---|
| 75 | P1 | La pasada lee los pagos una sola vez, no una por cliente. | Hecho | Leído | |
| 76 | P2 | 120 clientes en menos de 10 minutos. | Hecho | Pendiente | Falta medirlo contra el sandbox |
| 77 | P1 | Un fallo de Flow no afecta al resto del sistema. | Hecho | Pasa | CT RQ-12 |
| 78 | P1 | Si la pasada de las 09:00 falla, se reintenta a las 12:00 y a las 15:00. | Hecho | Pasa | CT RQ-12 |
| 79 | P1 | Todas las fechas en hora de Chile. | Hecho | Leído | |

### K. Seguridad y privacidad
| N° | P | Requerimiento | Desarrollo | QA | Evidencia o qué falta |
|---|---|---|---|---|---|
| 80 | P1 | Cada organización ve y cancela solo lo suyo. | Hecho | Pasa | CT, RU |
| 81 | P1 | Tablas con seguridad por fila activada. | Hecho | Pasa | Migración probada de ida y vuelta |
| 82 | P1 | El número de la tarjeta nunca pasa por nuestros servidores. | Hecho | Leído | |
| 83 | P1 | Claves solo en variables del servidor. | Parcial | Pendiente | Ver la tarea SEGURIDAD en Octopus |
| 84 | P1 | En la base queda solo la huella del enlace. | Hecho | Pasa | CT I05 |
| 85 | P2 | Plazo para guardar y borrar los datos según la ley de datos personales. | Externo | — | Matías |

### L. Calidad y operación
| N° | P | Requerimiento | Desarrollo | QA | Evidencia o qué falta |
|---|---|---|---|---|---|
| 86 | P1 | Prueba guiada contra el ambiente de pruebas (`qa/flow-sandbox-tarjeta.mjs`). | Hecho | Pendiente | Ensayada con un Flow falso; faltan las claves |
| 87 | P1 | Pruebas automáticas sin tocar Flow ni la base real. | Hecho | Pasa | 147, en 4 archivos |
| 88 | P1 | Se apaga con una variable, sin perder las tarjetas. | Hecho | Pasa | CT «70» |
| 89 | P1 | La migración tiene vuelta atrás. | Hecho | Pasa | Aplicada, deshecha y vuelta a aplicar en una base desechable |
| 90 | P2 | Alerta si la pasada no corrió y había cobros pedidos para ese día. | Hecho | Pasa | CT «90». Se mira cada hora, de 09:30 a 20:30; una vez al día, a los administradores |
| 91 | P2 | Exportar los cargos del mes a Excel. | Falta | — | |
| 92 | P1 | Con todo apagado, los correos salen idénticos a los de hoy. | Hecho | Pasa | CC «92», letra por letra |

### M. Uso
| N° | P | Requerimiento | Desarrollo | QA | Evidencia o qué falta |
|---|---|---|---|---|---|
| 93 | P1 | Mensajes al cliente en palabras simples, sin códigos. | Hecho | Pasa | CT «38 y 39» |
| 94 | P1 | Pantallas usables en celular y a 1536×730. | Hecho | Navegador | |
| 95 | P2 | Páginas públicas usables con teclado y lector de pantalla. | Hecho | Pendiente | Falta probarlas con un lector |

### N. Contratación y lanzamiento
| N° | P | Requerimiento | Desarrollo | QA | Evidencia o qué falta |
|---|---|---|---|---|---|
| 96 | P1 | Confirmar la comisión de Cargo Automático. | Externo | — | Flow |
| 97 | P1 | Publicar precio y condiciones del servicio en la web; Flow lo exige. | Externo | — | Revisar simple-pyme.cl |
| 98 | P1 | Confirmar que la cuenta de Flow es de empresa, con banco a su nombre. | Externo | — | Matías |
| 99 | P1 | Piloto de un mes sin cobros dobles ni montos errados. | Falta | — | Etapas 5 y 6 |
| 100 | P2 | Lanzar solo si el piloto cierra limpio y con responsable para volver atrás. | Falta | — | Etapa 7 |

## Lo que dice Flow

Leído el 22 y 23-12-2026 en su [página de Cargo Automático](https://web.flow.cl/en-cl/preguntas-frecuentes/cargo-automatico/) y su [documentación técnica](https://developers.flow.cl/en/api):

- Se activa en su portal: Medios de pago › Editar detalles. Solo para empresas, con el precio y las condiciones publicados en la web.
- Límites de partida: $250.000 por cobro, y $500.000 y 5 pagos al día por cliente. Se suben escribiendo a soporte@flow.cl.
- Su página dice que acepta crédito, débito y prepago; la documentación técnica solo menciona crédito.
- **Hay ambiente de pruebas gratuito**, con cuenta y claves aparte: [registro](https://sandbox.flow.cl/app/web/register.php).
- Un cargo se puede devolver completo dentro de 24 horas (`customer/reverseCharge`).

Consulta de solo lectura a la cuenta real, 23-12-2026: la parte de clientes con tarjeta responde y hay 0 clientes. Eso **no prueba** que registrar o cobrar esté habilitado.

Sin confirmar: la comisión, si hace un cobro de validación al registrar la tarjeta y qué pasa si se repite un número de orden.

## Manual de una página

- **Guardar la tarjeta de un cliente:** Bancos › Cobro con tarjeta › Clientes sin tarjeta › Copiar enlace, y mandárselo.
- **Cobrar:** en «Por pedir», revisar el monto, elegir las facturas, 1 o 2 días y «Pedir cobro». Las que tienen un aviso en color se eligen una por una.
- **Me equivoqué en el monto:** «Cancelar» en «Cobros pedidos», corregir la factura y pedirlo de nuevo. Si ya se corrigió y nadie canceló, el sistema igual no cobra el monto viejo.
- **Ya se cobró mal:** no aprobar el pago, devolverlo desde el portal de Flow (dentro de 24 horas) y avisar al cliente.
- **Llega «Hoy no se cobró a las tarjetas»:** no se cobró a nadie. Si el motivo es el banco, actualizarlo en Bancos › Cuentas y movimientos. Se reintenta solo a las 12:00 y a las 15:00.
- **«Pedidos que no se cobraron»:** dice por qué (ya pagó, cambió el monto, venció). Si corresponde, se pide de nuevo.
- **Posible pago doble:** no aprobar el segundo. Devolver uno y dejarlo anotado en la factura.
- **«Yo no autoricé este cobro»:** dar de baja la tarjeta, devolver el cargo y avisar a Matías.
- **Apagar todo:** en Railway, `FLOW_CARGO_AUTOMATICO=0`. Las tarjetas quedan guardadas y no se cobra a nadie.
