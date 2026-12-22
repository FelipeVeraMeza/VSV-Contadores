# Conciliación de banco y Flow: auditoría y requerimientos

Estado al 21-12-2026. El código está en el computador de Felipe, **sin subir**. Las dos migraciones ya están aplicadas en la base (ver al final).

Pedido de Felipe: «la conciliación de Flow automática, pero solo y siempre y cuando el cliente pague por el link», y después «audita todo Bancos y plantea al menos 60 requerimientos funcionales y no funcionales para la conciliación de banco y Flow».

## 1. Auditoría (datos reales, solo lectura, 21-12-2026)

### Flow

| Hallazgo | Dato |
|---|---|
| Pagos por link pagados, con la factura todavía pendiente | **13**, el más antiguo del 28-11 |
| Pagos por link de facturas ya anotadas a mano | 2, solo falta ligarlos |
| Tiempo que tardó una persona en aprobar un pago por link | de 4 horas a 8 días (12 casos) |
| Efecto en otros pagos | un cliente pagó por link el 28-11 y su pago del 21-12 salía propuesto otra vez a esa misma factura |
| Factura pagada por link y reenviada como impaga | una se reenvió el 21-12 |
| Oficina virtual y Operación Renta | ya se aprobaban solas al pagar por link: se usó el mismo camino |
| Pagos de Flow sin revisar hace más de 30 días | 50 (2 por link, el resto del botón general de la web) |
| Links abiertos de facturas que ya no se cobran | 4 (Flow no los anula por API) |
| Depósitos de Flow de noviembre y diciembre | todos unidos a sus pagos |
| Pagos de Flow de agosto a octubre sin depósito | 51, porque esos meses no tienen cartola (decidido el 05-12: no se cargan) |

### Banco (cuenta BCI de la oficina)

| Hallazgo | Noviembre | Diciembre |
|---|---|---|
| La cartola cuadra (saldo inicial + entradas − salidas = final) | sí | sí |
| Entradas explicadas | 23 de 97 | 33 de 101 |
| Salidas con categoría | **0 de 39** | **0 de 29** |
| Pagos de Flow en su depósito | 28 de 28 | 20 de 22 (2 llegan el 22-12) |

Además: 333 abonos de febrero a mayo siguen «pendientes» (anteriores a la conciliación), nunca se ha cerrado un mes, no hay movimientos duplicados y el asiento automático sigue apagado (falta que Víctor valide las cuentas).

En «Pagos por aprobar» hay 211 pagos. De ellos, 82 son de facturas ya pagadas a mano y solo hay que vincularlos.

## 2. Lo que cambia

- **Pago por link de Flow:** cuando el cliente paga por el link de su factura y el monto es su saldo, la factura queda pagada sola. Firma «Sistema · pago por link de Flow» y se puede deshacer. Todo lo demás sigue esperando el visto bueno: botón de la web, transferencias, tarjeta inscrita y WhatsApp.
- **Bancos › Pagos por aprobar:** dos paneles nuevos.
  - **Pagos por link:** interruptor, lista de lo aprobado solo con «Deshacer» y «Revisar ahora».
  - **Revisión:** lo que no cuadra entre facturas, Flow y banco.
- **Cuentas y movimientos:** botón «Conciliación» en la barra del mes. Muestra qué falta para cerrar, el avance, Flow del mes y el día en que salta el saldo, y se baja en Excel.

Al subir el código, la primera pasada deja pagadas las 13 facturas y liga los 2 pagos de facturas ya anotadas.

## 3. Requerimientos

**Estados.** *Hecho*: programado y probado. *Ya existía*: se revisó y funciona. *Depende del equipo*: no lo resuelve el código.

### A. Pago por link de Flow, aprobado solo

| N° | Tipo | Requerimiento | Cómo se comprueba | Estado |
|---|---|---|---|---|
| RF01 | Funcional | Si el cliente paga por el link de una factura y el monto es su saldo (±$1), la factura queda pagada sola | prueba S01, L01, L02 | Hecho |
| RF02 | Funcional | Con el link de varias facturas, se aprueban todas si el monto es la suma de sus saldos | S08, L11 | Hecho |
| RF03 | Funcional | Se revisa en el aviso de Flow, en la vuelta del cliente, en la pasada de cada 30 minutos y en «Traer pagos de Flow» | S09, S10 | Hecho |
| RF04 | Funcional | Nunca se aprueba solo el botón de la web, una transferencia, la tarjeta inscrita, un pago por WhatsApp ni una venta manual | L04, S07 | Hecho |
| RF05 | Funcional | Si el monto no calza (abono parcial o sobra), el pago queda en la bandeja con el motivo | L03, S03 | Hecho |
| RF06 | Funcional | Factura anulada, con nota de crédito, de prueba o que ya no existe: no se aprueba sola, y el sistema dice qué hacer | L06, L07 | Hecho |
| RF07 | Funcional | Factura anotada pagada a mano desde 1 día antes hasta 15 días después del pago por link: se liga sin cambiarla | L08, S06 | Hecho |
| RF08 | Funcional | Factura que ya figuraba pagada antes del pago por link: se avisa como posible pago doble y no se liga | L09, L10 | Hecho |
| RF09 | Funcional | Interruptor en Bancos, prendido de partida; solo un administrador lo cambia | S15, navegador | Hecho |
| RF10 | Funcional | Firma «Sistema · pago por link de Flow» en la factura, el pago, la conciliación y la bitácora | S01 | Hecho |
| RF11 | Funcional | Cada aprobación automática se puede deshacer desde Bancos | S05, navegador | Hecho |
| RF12 | Funcional | Un pago que alguien deshizo ya no se vuelve a aprobar solo | S05 | Hecho |
| RF13 | Funcional | Lista de lo aprobado solo en 30 días, con monto, cliente y cuántos fueron hoy | S01, navegador | Hecho |
| RF14 | Funcional | «Revisar ahora», sin esperar la próxima pasada | navegador | Hecho |
| RF15 | Funcional | En la bandeja, cada pago por link dice si se aprobará solo o por qué no | S11, navegador | Hecho |
| RF16 | Funcional | Una factura pagada por link no se propone para otro pago | S11 | Hecho |
| RF17 | Funcional | Los pagos por link que ya llegaron se procesan en la primera pasada | simulación con datos reales: 13 se aprueban y 2 se ligan | Hecho (corre al subir) |
| RF18 | Funcional | Al quedar pagada, Cobranza, el CRM y los recordatorios dejan de tratarla como deuda | estado PAGADA | Ya existía |
| RF19 | Funcional | El resumen diario de las 20:30 dice cuántos pagos por link se aprobaron solos | código | Hecho |
| RF20 | Funcional | Si Flow revierte un pago ya aprobado (anulación o contracargo), avisa a los administradores sin deshacer nada solo | S12 | Hecho |

### B. Depósitos y comisión de Flow

| N° | Tipo | Requerimiento | Cómo se comprueba | Estado |
|---|---|---|---|---|
| RF21 | Funcional | Los depósitos de Flow se unen a sus pagos después de cada lectura del banco | datos: noviembre 28 de 28 | Ya existía |
| RF22 | Funcional | También se unen después de traer los pagos de Flow | código | Hecho |
| RF23 | Funcional | Diferencia de $1 a $2 por pago y depósitos separados por medio de pago | pruebas de tesorería | Ya existía |
| RF24 | Funcional | Aviso de depósito que no llegó a los 4 días, sin falsas alarmas en meses sin cartola | Caja | Ya existía |
| RF25 | Funcional | Marcar a mano un depósito que no se une solo | bandeja | Ya existía |
| RF26 | Funcional | Comisión de Flow por mes, también en la conciliación del mes y en el PDF | Caja, S16 | Hecho |
| RF27 | Funcional | Flow del mes: pagos, monto, comisión, cuántos están en su depósito y cuántos se aprobaron solos | S16, navegador | Hecho |

### C. Transferencias y pagadores

| N° | Tipo | Requerimiento | Cómo se comprueba | Estado |
|---|---|---|---|---|
| RF28 | Funcional | Las transferencias siguen pidiendo visto bueno | L04 | Vigente |
| RF29 | Funcional | El correo con que se pagó por Flow queda aprendido: la próxima vez sale con su cliente | S14 | Hecho |
| RF30 | Funcional | El pagador de una transferencia queda aprendido al aprobarla | pruebas de tesorería | Ya existía |
| RF31 | Funcional | Aprobar en bloque lo seguro (sin advertencias) | bandeja | Ya existía |
| RF32 | Funcional | Vincular en bloque los pagos de facturas ya pagadas a mano (hoy 82) | botón «Vincular» | Ya existía; falta usarlo |
| RF33 | Funcional | Archivar los abonos anteriores a la conciliación (hoy 333, de febrero a mayo) | botón en la bandeja | Ya existía; falta decidir |
| RF34 | Funcional | Aviso de pago doble (Flow y transferencia, o dos transferencias) | bandeja | Ya existía |
| RF35 | Funcional | Lo que sobra queda como saldo a favor | pruebas | Ya existía |

### D. Conciliación del mes y cierre

| N° | Tipo | Requerimiento | Cómo se comprueba | Estado |
|---|---|---|---|---|
| RF36 | Funcional | «Conciliación» del mes con lo que falta para cerrar: cartola cuadrada, entradas, salidas, Flow y contabilidad | S16, navegador | Hecho |
| RF37 | Funcional | Avance: entradas explicadas y salidas con categoría | S16, navegador | Hecho |
| RF38 | Funcional | El día en que salta el saldo (ahí falta o sobra un movimiento) | S16 | Hecho |
| RF39 | Funcional | Excel de la conciliación: resumen y movimientos con su estado y categoría | navegador | Hecho |
| RF40 | Funcional | El informe PDF incluye Flow, el avance y la lista para cerrar | código | Hecho |
| RF41 | Funcional | Un mes cerrado no se cambia; reabrirlo lo hace un administrador | pruebas de tesorería | Ya existía |
| RF42 | Funcional | Cerrar noviembre cuando esté listo | hoy faltan 74 entradas y 39 salidas | Depende del equipo |
| RF43 | Funcional | Aceptar en bloque las categorías sugeridas de los gastos | Bancos › Gastos | Ya existía; falta usarlo |

### E. Revisión de la conciliación

| N° | Tipo | Requerimiento | Cómo se comprueba | Estado |
|---|---|---|---|---|
| RF44 | Funcional | Lista de pagos que Flow revirtió después de aprobados | S12, navegador | Hecho |
| RF45 | Funcional | Pagos aplicados a facturas que se reabrieron o anularon, con «devuelve o deja a favor» | S13 | Hecho |
| RF46 | Funcional | Facturas marcadas «pagadas por Flow» sin un pago de Flow que lo respalde | S13, navegador | Hecho |
| RF47 | Funcional | Cuántos pagos llevan más de 30 días sin revisar (Flow y banco), también en el resumen diario | navegador | Hecho |
| RF48 | Funcional | Cuántos links hay por anular en Flow | navegador | Hecho (la lista ya existía) |
| RF49 | Funcional | Anular en el panel de Flow los 4 links abiertos | Flow no anula por API | Depende del equipo |

### F. No funcionales

| N° | Tipo | Requerimiento | Cómo se comprueba | Estado |
|---|---|---|---|---|
| RNF50 | No funcional | Un pago se aprueba una sola vez aunque lleguen a la vez el aviso, la vuelta y la pasada | S02 (bloqueo de fila y «ya revisado») | Hecho |
| RNF51 | No funcional | El aviso de Flow responde bien aunque la aprobación falle: el pago queda en la bandeja | código | Hecho |
| RNF52 | No funcional | No se confía en lo que llega: el estado y el monto se le preguntan a Flow con firma | código | Ya existía |
| RNF53 | No funcional | Cada organización ve y aprueba solo lo suyo | todas las consultas filtran por organización | Hecho |
| RNF54 | No funcional | Sin la migración sigue funcionando (prendido) y lo dice si se intenta apagar | S15 | Hecho |
| RNF55 | No funcional | Las migraciones solo agregan y tienen vuelta atrás | archivos ROLLBACK_ | Hecho |
| RNF56 | No funcional | No se mandan correos nuevos al cliente: Flow ya le manda su comprobante | código | Hecho |
| RNF57 | No funcional | Rapidez con datos reales: evaluar los pagos 0,7 s; revisión 0,7 s; mes 0,5 a 0,8 s; bandeja hasta 3 s | medido | Hecho |
| RNF58 | No funcional | Montos en pesos enteros, con $1 de tolerancia por el IVA | L02 | Hecho |
| RNF59 | No funcional | Fechas en hora de Chile | consultas con America/Santiago | Hecho |
| RNF60 | No funcional | Las pruebas nunca aprueban pagos reales: la pasada nueva corre solo con la sincronización real y las pruebas se acotan a sus pagos | S10 | Hecho |
| RNF61 | No funcional | Permisos: el interruptor solo para administradores; el perfil «solo Cobranza» no entra a Bancos | navegador con rol Contador | Hecho |
| RNF62 | No funcional | Queda registrado quién, cuándo y por qué en cada aprobación | S01 | Hecho |
| RNF63 | No funcional | Pruebas: 29 nuevas, regresión completa y navegador | ver §5 | Hecho |
| RNF64 | No funcional | Documentación | este archivo | Hecho |
| RNF65 | No funcional | Celular: sin desbordes ni botones tapados | navegador a 390 px | Hecho |

**Total: 65.** 48 hechos y 1 vigente (RF28); 14 ya existían (3 esperan que el equipo los use o decida: RF32, RF33 y RF43); 2 dependen del equipo (RF42 y RF49). RF17 corre recién al subir el código.

## 4. Decisiones que tomé y conviene confirmar

1. **Prendido de partida**, porque lo pediste así. Se apaga en Bancos › Pagos por aprobar › Pagos por link.
2. **Ligar una factura ya anotada:** solo si se anotó desde 1 día antes hasta 15 días después del pago por link (medido el 04-11: entre 1 y 4 días). Fuera de ese rango, posible pago doble.
3. **Lo deshecho a mano no vuelve a aprobarse solo.**
4. **La tarjeta inscrita no entra:** es un cobro automático, no un pago por link.
5. **Sin correo al cliente:** Flow ya le manda su comprobante.

## 5. Pruebas

- `qa/casos/flow-link-automatico.test.mjs`: 30 casos, todos en verde. Las reglas se prueban sin base y el servicio contra la base real dentro de una transacción que se deshace al final.
- Navegador con datos simulados (escritorio, celular y rol Contador): 42 de 42. Una corrida falló una vez por tiempo, con tres corridas a la vez, y en la repetición pasó.
- Simulación con datos reales, solo lectura: lo que haría la primera pasada (ver §2).
- Regresión completa (185 grupos, 21-12-2026): 182 en verde en la primera pasada. Los 3 restantes se arreglaron y se repitieron en verde:
  - conciliacion-servicio: la «factura reservada» escondía la factura a uno de dos pagos por link de la misma factura. Ahora la ven los dos (prueba S11b).
  - renta-chat: el commit de Renta de hoy agregó banco, tipo y número de cuenta sin su nombre para el asistente.
  - tareas: a su lista le faltaban dos tipos de aviso con prioridad, `correo_rebotado` (ya en producción) y `flow_revertido` (nuevo).

## 6. Migraciones (aplicadas el 21-12-2026)

| Archivo | Qué hace | Vuelta atrás |
|---|---|---|
| `2026-12-21_flow_link_automatico.sql` | agrega el interruptor `tesoreria_config.flow_auto_enlace`, prendido | `ROLLBACK_2026-12-21_flow_link_automatico.sql` |
| `2026-12-21_plan_cobranza.sql` | tablas de Cobranza (casos, comprobantes), responsable por cliente y perfil «solo Cobranza» | `ROLLBACK_2026-12-21_plan_cobranza.sql` |

El código que está hoy en producción no usa nada de esto: no cambia nada hasta subir.
