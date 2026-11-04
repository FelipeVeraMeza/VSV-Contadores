# Reportería contable · libros auxiliares

**Fecha:** 28 de octubre de 2026
**Pedido:** «necesito un módulo de auxiliares —ventas, compras, honorarios,
clientes (cuentas por cobrar), proveedores (cuentas por pagar), inventario y
mercadería, remuneraciones, activos fijos y retiros— y el dashboard, dentro de
una reportería en Contabilidad» (Felipe)
**Estado:** construido y probado contra la base real (lógica y controladores).
Falta reiniciar el backend para probar las rutas por HTTP (ver 6).

---

## 1. Dónde vive

`Contabilidad → Reportería` (antes «Reportes»; misma URL `?sub=reportes`). Cada
reporte tiene su enlace: `?sub=reportes&rep=<id>`.

| Grupo | Reporte (`rep`) | Fuente de datos | Cuenta de control |
|---|---|---|---|
| General | `dashboard` | todo lo de abajo | — |
| Libros auxiliares | `ventas` | registro de ventas (SII) | — |
| | `compras` | registro de compras (SII) | — |
| | `honorarios` | **`honorario_recibido`** (nueva) | 2105-04 · 2108-04 |
| | `clientes` = cuentas por cobrar | ventas − cobros − NC | 1104 |
| | `proveedores` = cuentas por pagar | compras − pagos − NC | 2116 |
| | `remuneraciones` | `rem_liquidacion` (aprobadas/pagadas) | 2105-02 |
| | `activo-fijo` | **`activo_fijo`** (nueva) | 12xx · 1207 |
| | `inventario` | **`inventario_producto` + `inventario_movimiento`** (nuevas) | 1109 |
| | `retiros` | **`retiro_socio`** (nueva) | 1111 |
| Estados financieros | `libro-diario`, `libro-mayor`, `balance`, `resultados` | comprobantes (lo que ya existía) | — |

El rango de fechas global de Contabilidad manda: **«Desde»** acota los
movimientos del período y **«Hasta»** es la **fecha de corte** de los saldos.

## 2. Cómo está armado

| Capa | Archivo |
|---|---|
| Cálculo puro (sin base) | `src/lib/librosAuxiliares.js` |
| Lectura de la base + alcance | `src/controllers/reporteria.controllers.js` |
| Rutas `/api/reporteria/*` | `src/routes/reporteria.routes.js` (candado `contabilidad`) |
| Tablas nuevas | `src/DatabaseThings/migrations/2026-10-28_libros_auxiliares.sql` (+ ROLLBACK) |
| Pantallas | `src/components/contabilidad/reporteria/*.jsx` y `ReportesHub.jsx` |

**Siempre sobre una empresa**, igual que el resto de Contabilidad. La empresa
pasa por `empresaPermitida` (organización + recorte por usuario). Las tablas
nuevas llevan `organizacion_id` y `empresa_id` NOT NULL.

## 3. Reglas de negocio (las que deciden un número)

1. **Un libro auxiliar es el detalle de una cuenta del Mayor.** Cada auxiliar
   trae su **cuadre** contra la cuenta de control, a la fecha de corte. Tolerancia: $1.
2. **Los pagos se cruzan por RUT + folio** (+ tipo de DTE si viene). Por folio a
   secas no: dos proveedores pueden tener la misma factura 1520, y los folios de
   las NC son otra serie que choca con los de las facturas. Un pago sin RUT que
   calza con varios documentos queda como «pago sin documento (ambiguo)», a la vista.
3. **La firma cobra por el Cobro del Mes.** Para SIMPLE PYME, una cuota `PAGADA`
   salda su factura y los abonos (`cobro_abono`) son pagos parciales. Además
   cuenta lo registrado en Recaudaciones (`movimientos_caja`).
4. **Las NC restan siempre.** Con referencia (`folio_ref`) se descuentan de su
   factura; sin referencia quedan como partida a favor del mismo RUT.
5. **Boletas (39/41), comprobantes de pago electrónico (48) y guías (52) no son
   cuentas por cobrar/pagar**: son ventas al contado o no son cobros. Siguen en el
   libro de ventas/compras.
6. **Antigüedad desde la emisión** (0-30 · 31-60 · 61-90 · 91-180 · +180). Los
   documentos del SII no traen vencimiento, y suponer uno inventaría morosidad.
7. **Honorarios:** la tasa de retención es la del año de la boleta
   (`parametro_tributario_anual`; 2026 = 15,25%) y se **copia** en la boleta. Se
   anula, no se borra (pudo ir a un F29, código 151).
8. **Activo fijo:** lineal, por meses de uso **incluido el de adquisición**;
   acelerada = un tercio de la vida normal sin fracción de año (mín. 1 año);
   residual por defecto $1; **sin corrección monetaria**. La depreciación se
   calcula, no se guarda.
9. **Inventario:** kardex a **costo promedio ponderado**. La salida sale al
   promedio vigente; el ajuste ± también. Un stock negativo no se bloquea, se marca.
10. **Remuneraciones:** solo liquidaciones `aprobada`/`pagada`; los borradores se
    informan aparte. El cuadre es por **movimiento del período** de 2105-02.
11. **Retiros:** se cuadran por **ejercicio** (1111 se cierra contra capital cada año).
12. **Honorarios y retiros dejan su asiento** (desde el 03-11-2026), en la misma
    transacción que el registro, con clase `auxiliar`:

    | Hecho | Debe | Haber | Tipo |
    |---|---|---|---|
    | Registrar la boleta | 4201-02 bruto | 2108-04 retención · 2105-04 líquido | TRASPASO |
    | Pagar la boleta | 2105-04 líquido | 1101-01 efectivo / 1101-02 el resto | EGRESO |
    | Registrar un retiro | 1111-01 o 1111-02 | 1101-01 efectivo / 1101-02 el resto | EGRESO |

    - Se deshacen **desde su libro**: anular la boleta, quitar el pago o eliminar el
      retiro borra su asiento. Centralización responde 409 si se intenta por ahí.
    - **Un asiento aprobado no se deshace** (409): aprobar es el punto en que queda firme.
    - Una boleta pagada no se anula: primero se quita el pago.
    - La glosa dice «N° 15» y no «#15»: Recaudaciones y Pagos dan por contabilizada
      una factura si encuentran `#folio` en cualquier comprobante de la empresa.
    - La retención **no** se paga desde este libro: 2108-04 se salda con el F29.

## 4. Lo que se encontró al construirlo (28-10-2026)

| Hallazgo | Cifra | Qué se hizo |
|---|---|---|
| Hay **2 comprobantes** en toda la base | todos de MR. PASTA | Por eso los auxiliares salen de los documentos y no del Mayor. Los cuadres dan diferencia, y es correcto que la den. |
| MR. PASTA mostraba **$62 M de «Boletas del mes»** como deuda | 176 boletas | Regla 5. Con ella su cuenta por cobrar real es de $138.419. |
| **5 facturas de la firma anuladas dos veces** (dos NC por la misma factura) | folios 1472, 215, 81, 3, 995 | Se muestran como «NC excede el folio» en «Saldos a favor». **Hay que revisarlas con quien factura.** |
| **165 facturas abiertas de la firma sin fila en el Cobro del Mes** | $5,4 M solo de dic-2025 | Se marcan «sin seguimiento». **Decidir:** ¿se cobraron por fuera o son deuda real? |
| La firma tiene $11,2 M por cobrar al 28-10 | $7,7 M a más de 180 días | Informado; depende del punto anterior. |

## 5. Lo que NO hace (tareas aparte)

- **Activo fijo e inventario no generan asientos.** Falta una decisión contable,
  no código (el patrón está en `utils/asientosAuxiliares.js`):
  - Activo fijo: ¿contra qué cuenta se registra la compra del bien, y a qué cuenta
    de gasto va la depreciación? El plan solo tiene 1207-01 (acumulada) y 1208-01
    (ejercicio), ambas de activo; no hay una cuenta de gasto por depreciación.
  - Inventario: ¿las compras de mercadería van a 1109-01 al contabilizar la factura
    (inventario permanente) o a gasto con ajuste al cierre? De eso depende el costo
    de venta.

  Hasta decidirlo, el cuadre de esos dos libros muestra la diferencia.
- **Si una boleta o un retiro se deshace estando el asiento aprobado**, hay que
  corregirlo con un asiento manual: el sistema no lo revierte solo.
- **Sin corrección monetaria** de activo fijo ni de existencias.
- **Honorarios se cargan a mano.** Traerlos del SII (BHE recibidas) se puede
  hacer después con el mismo robot de compras/ventas.
- **Recaudaciones/Pagos (GestionCaja) siguen cruzando por folio a secas** y solo
  con lo contabilizado. No se tocó: es otra pantalla, con otra regla, y cambiarla
  cambia lo que hoy se cobra. Queda como hallazgo para su propia tarea.

## 6. Cómo verificar

```bash
node --test qa/casos/libros-auxiliares.test.mjs        # 32 · lógica pura
node --test --test-concurrency=1 qa/casos/reporteria-controlador.test.mjs   # 20 · base real
node --test qa/casos/reporteria-http.test.mjs          # rutas (necesita el backend reiniciado)
```

`reporteria-controlador` crea una empresa temporal `es_prueba`, escribe en ella
y la borra al final (en cascada), comprobando que no queden filas.

**Prueba de que las pruebas valen** (protocolo): se rompieron a propósito el
cruce por RUT, la exclusión de boletas y la causa de la NC duplicada → fallaron
A03, A12 y A08; se quitó el portero → fallaron P02, P03 y P04. Restaurado con
hash idéntico, todo verde.
