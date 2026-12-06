# Bancos · las 50 mejoras (05-12-2026)

Pedido de Felipe: «haz las 50 completas como jefe de proyectos y cuando termines haz de QA».
Línea base medida ese día en la cuenta BCI de la oficina: 471 abonos cargados y **0 conciliados**.
De 127 transferencias por aprobar, **0** quedaban en «alta», aunque el banco ya dice quién paga
en el 88 % de los abonos desde noviembre.

**Estado:** en local, sin subir. Falta aplicar la migración `2026-12-05_tesoreria.sql`.
Sin ella todo lo de antes sigue funcionando y lo nuevo se puede mirar, pero no guardar.

## Resultado con datos reales (solo lectura, 05-12-2026)

| Medida | Antes | Después |
|---|---|---|
| Transferencias con factura propuesta | 0 de 127 | 73 (6 seguras, 53 por vincular, 14 por revisar) |
| Abonos con nombre reconocidos como cliente | 0 | 82 de 105 (los 22 restantes se asignan una vez) |
| Depósitos de Flow explicados | 11 de 17 | 17 de 17 |
| Egresos con destinatario | 34 % | 58 % (la cuenta de destino viene en el N° de documento) |
| Avisos nuevos | — | 2 pagos dobles, 4 pagos de clientes de baja, 1 precio antiguo, 11 «espera el nombre» |

## Estado por punto

✅ hecho y probado · 🟡 hecho en parte · ⏸ espera una decisión · ⛔ bloqueado

| # | Mejora | Estado | Dónde / nota |
|---|---|---|---|
| 1 | Nombre y RUT de la transferencia → cliente | ✅ | `lib/pagadores.js`, `services/bancos/abonos.js` |
| 2 | Recordar a cada pagador | ✅ | tabla `pagador_conocido`; se aprende al aprobar |
| 3 | Buscar en representantes y contactos | ✅ | `services/bancos/pagadores.js` |
| 4 | Pagador con varias empresas: repartir | ✅ | `services/conciliacion/motor.js` |
| 5 | Lista de pagadores desconocidos | ✅ | Bancos › Clientes |
| 6 | Esperar el nombre del día siguiente | ✅ | aviso «Espera el nombre» |
| 7 | Pago doble por transferencia | ✅ | mismo pagador y monto en 3 días |
| 8 | Pagó por Flow y por transferencia | ✅ | mismo cliente y monto en 10 días |
| 9 | Pagos anteriores del cliente | ✅ | «Pagó antes» en el detalle |
| 10 | Aprobar en bloque las seguras | ✅ | lo que tiene una advertencia queda fuera del lote |
| 11 | Sin recordatorio a quien ya transfirió | ✅ | `recordatorio_pago.mjs` (cambio mínimo, archivo compartido con la sesión de correos) |
| 12 | Atraso respecto de su costumbre | ✅ | Bancos › Clientes |
| 13 | Paga el precio antiguo | ✅ | aviso en la bandeja |
| 14 | Paga un cliente de baja | ✅ | aviso en la bandeja |
| 15 | Saldo a favor | ✅ | lo que sobra se guarda solo; deshacer lo quita |
| 16 | Resumen diario | ✅ | 20:30, campanita a administradores |
| 17 | Cuánto tarda cada cliente | ✅ | Bancos › Clientes |
| 18 | Meta del mes | ✅ | usa `crm_config.meta_mensual` |
| 19 | Clasificar egresos | ✅ | Bancos › Gastos |
| 20 | Pedir el motivo de lo que sale sin destino | 🟡 | el resumen diario dice cuántos faltan; la pantalla sirve en el celular. Sin WhatsApp |
| 21 | Retiros de socios aparte | ✅ | categoría propia, no es gasto |
| 22 | Egreso ↔ factura de compra | ✅ | un documento no se une dos veces |
| 23 | Egreso ↔ gasto menor, sueldo, honorario, retiro | ✅ | mismo selector |
| 24 | Recordar la categoría por destinatario | ✅ | tabla `regla_egreso` |
| 25 | Pago doble a un proveedor | ✅ | mismo destinatario y monto en 5 días |
| 26 | Gasto fuera de lo normal | ✅ | +50 % y +$50.000 sobre el promedio |
| 27 | Comparar meses por categoría | ✅ | panel «Por categoría» |
| 28 | Alerta de saldo bajo | ✅ | mínimo configurable, un aviso al día |
| 29 | Proyección a 30 días | ✅ | según cómo paga cada cliente; lo vencido va aparte |
| 30 | Calendario de pagos | ✅ | pagos fijos + F29 + IVA estimado |
| 31 | Apartar el IVA | ✅ | incluye el IVA del mes anterior si su F29 no está hecho |
| 32 | Gráfico del saldo | ✅ | real y proyectado |
| 33 | Simulador «¿puedo pagar esto?» | ✅ | Bancos › Caja |
| 34 | Unir solos los depósitos de Flow | ✅ | después de cada lectura del banco; Flow separa por medio de pago |
| 35 | Ordenar los 60 pagos de Flow sin revisar | 🟡 | las herramientas están; aprobarlos sigue pidiendo visto bueno (regla) |
| 36 | Flow no depositó a tiempo | ✅ | sin falsas alarmas con la cartola real |
| 37 | Comisiones de Flow por mes | ✅ | Bancos › Caja |
| 38 | Comisión como gasto | ✅ | asiento del depósito (apagado, ver 39) |
| 39 | Asiento al aprobar | ✅ | **apagado**: lo enciende un administrador cuando Víctor valide las cuentas |
| 40 | Una sola conciliación | ✅ | la de Contabilidad no estaba en ningún menú; ahora es Bancos › Conciliar (empresas cliente) |
| 41 | Corregir esa conciliación | ✅ | cada pago con su fecha y asiento, marca el movimiento, se puede deshacer |
| 42 | Informe PDF del mes | ✅ | Cuentas y movimientos |
| 43 | Cerrar el mes | ✅ | bloquea aprobar, descartar, clasificar y cargar cartola en ese mes |
| 44 | Banco contra contabilidad | ✅ | barra del mes |
| 45 | Cargar junio a octubre | ✅ | decidido por Felipe el 05-12-2026: no se cargan, esos meses están bien así (la Cartola Histórica cobraba 0,025 UF por consulta) |
| 46 | Movimientos repetidos de abril | ✅ | ya estaba hecho: 115 filas respaldadas en `movimientos_bancarios_dup_20261007` |
| 47 | Usuario del banco solo de consulta | 🟡 | guía en la pantalla; crearlo lo hace Matías en el BCI |
| 48 | Avisar si el robot falla | ✅ | segunda falla seguida o clave rechazada: campanita + correo |
| 49 | Otros bancos | ⛔ | sin acceso a otros bancos para hacer el robot; el Excel de 14 bancos ya existe |
| 50 | El banco para los clientes | ✅ | «Tu banco» en su dashboard, solo lectura |

## QA

- `qa/casos/tesoreria-logica.test.mjs`: 17 casos de la lógica pura.
- `qa/casos/tesoreria.test.mjs`: 23 casos con escritura, contra un Postgres en memoria con la estructura real
  (`qa/fixtures/esquema-bancos.sql`, `node qa/generar-esquema-renta.mjs bancos`). Ni producción, ni el banco, ni Flow, ni correo.
- Regresión: motor, bandeja, cuentas bancarias, sincronización del banco, conciliación.
- Pantallas abiertas en un navegador con datos inventados (escritorio y 390 px), con clics reales:
  pago fijo, aceptar sugerencias, unir factura, asignar pagador, cerrar y reabrir mes, aprobar en bloque, conciliar una empresa.
  Sin errores de JavaScript ni respuestas con error, y sin desbordes en el celular.
- Con datos reales, solo lectura: bandeja, caja y gastos.

## Para subir

1. Aplicar `src/DatabaseThings/migrations/2026-12-05_tesoreria.sql`. Solo crea tablas; se deshace con `ROLLBACK_2026-12-05_tesoreria.sql`.
2. Commit solo de bancos: hay cambios de otra sesión (correos, oficina virtual) en el mismo árbol.
3. En producción: «Actualizar» una vez en Bancos para confirmar que el navegador del robot abre en Railway.
