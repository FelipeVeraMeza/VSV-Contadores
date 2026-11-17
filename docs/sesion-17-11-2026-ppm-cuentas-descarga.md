# Sesión 17-11-2026 · PPM, cuentas contables y descarga única

Pedido de Felipe:

- Que la contabilización diga qué cuenta contable lleva cada documento y si está bien o no.
- Que la ayuda para elegir la cuenta sea más amigable.
- Que la información se baje del SII una sola vez y deje el IVA listo.
- Que salga la tasa de la renta, el código 115 del F29.

Todo quedó **en local, sin commit**, en la rama `main` (actualizada desde `origin/main` en avance rápido). Falta el «súbelo» y reiniciar el backend del 4000.

## Resumen

| # | Pedido | Estado |
|---|---|---|
| 1 | Tasa de PPM (código 115) | Hecho. **Era urgente:** los 223 F29 de septiembre y octubre tenían el PPM en $0 |
| 2 | Decir qué cuenta lleva cada compra y si está bien | Hecho: un semáforo por compra |
| 3 | Elegir la cuenta de forma más amigable | Hecho: un buscador por palabras |
| 4 | Bajar del SII una sola vez y dejar el IVA listo | Hecho, sin migración |
| 5 | Saber desde el F29 si la contabilidad del mes está al día | Hecho |

---

## 1. Tasa de PPM (código 115)

**Lo que se encontró en la base (solo lectura):**
- Ninguna de las fichas tributarias tenía la tasa de PPM.
- Los 223 F29 de septiembre y octubre tenían la tasa en 0, así que el PPM era $0 en todos.
- La pantalla solo mostraba un aviso amarillo («la tasa de PPM es 0 %») que no bloqueaba nada.

**Cambios:**
- **Alerta nueva `ppm_falta`, de nivel error** (en `src/lib/f29Calculo.js`). Aparece cuando la ficha no tiene tasa, nadie la escribió a mano y el cliente tuvo ingresos ese mes.
  - Un error no se puede marcar «guardado en el SII» sin escribir un motivo.
  - Si la ficha dice 0 % a propósito (por ejemplo, PPM suspendido por pérdida tributaria), sigue siendo solo un aviso amarillo.
- **Franja roja en IVA · F29:** «N clientes sin tasa de PPM (código 115): su PPM sale en $0», con el botón **«Cargar tasas»**.
- **Ventana para cargar todas las tasas juntas** (`TasasPpm.jsx`):
  - Muestra primero los clientes que no tienen tasa, con sus ingresos del mes.
  - Rechaza tasas fuera de 0 a 50 %.
  - Guarda la tasa en la ficha y **recalcula sola** el F29 del mes cuando está en «pendiente» o «datos listos».
  - Si una declaración ya estaba «guardada en el SII», no la toca: avisa para que se corrija también en el SII.
- **«Comenzar proceso» muestra la tasa** y, si falta, deja escribirla ahí mismo.
- El resumen del detalle dice «PPM · X % de las ventas (cód. 115)» y avisa cuando falta la tasa.
- **Servicios nuevos:**
  - `GET /api/iva/ppm?periodo=AAAA-MM`
  - `PUT /api/iva/ppm` (body: `{ periodo, tasas: [{ empresaId, tasa }] }`)
  - Mismo permiso que guardar la ficha: módulo Contabilidad. Cada cambio queda en la bitácora.

**Sigue sin hacer:** que el robot lea la tasa del SII, del código 115 del último F29 declarado. Por ahora la carga el equipo, una vez por cliente.

## 2 y 3. Cuentas contables con semáforo y buscador

**Lo que se encontró:**
- Al contabilizar en lote, **todas las compras iban a 4201-08 Gastos generales**, sin importar el proveedor.
- En la base hay solo 2 asientos guardados. Lo que se veía como «contabilizado» era el asiento propuesto, no uno real.

**Cambios:**
- **Cada compra trae una cuenta propuesta con un color** (la regla está en `src/lib/cuentaSugerida.js`):
  - 🟢 **Cuenta de siempre:** ese proveedor ya se contabilizó antes en esa empresa, y se repite la cuenta más usada.
  - 🟡 **Sugerida:** el nombre del proveedor dice qué es (COPEC → combustibles, ENEL → luz, ENTEL → teléfono, inmobiliaria → arriendo, etc.). Hay que revisarla.
  - 🔴 **Sin cuenta:** no se sabe qué es.
- **En la revisión del lote:**
  - Arriba se cuenta cuántas compras hay de cada color.
  - Las rojas **quedan fuera del lote** hasta que alguien les elija una cuenta.
  - Hay un botón «Incluirlas igual en Gastos generales» para meterlas todas de una vez.
  - Al elegir la cuenta de una compra, **se aplica a todas las del mismo proveedor** en el lote y quedan incluidas.
  - La próxima vez, ese proveedor sale en verde.
- **Buscador por palabras:** se escribe «arriendo», «luz», «internet», «bencina» o el código, y se elige con las flechas y Enter. Reemplaza la lista de 197 cuentas ordenadas por código.
- **En la lista de compras**, bajo cada proveedor, se ve la cuenta de gasto con su color: la del asiento guardado, o la propuesta si todavía no se contabiliza.

**Medido en la base:** el nombre reconoce a 24 de 103 proveedores reales (84 de 366 documentos). El resto parte en rojo y se va aprendiendo a medida que se contabiliza.

## 4. Bajar del SII una sola vez

Contabilidad y el F29 ya guardaban en las mismas tablas, pero cada uno corría su propio robot del SII. Ahora se avisan entre sí:

- **Cuando Contabilidad descarga meses del SII** (Sincronizar con una empresa):
  - El F29 de esos meses queda marcado como extraído y se recalcula.
  - Si estaba «pendiente» y llegaron documentos, pasa a «datos listos».
  - El mensaje de la descarga lo dice: «IVA: el F29 de 2026-10 se recalculó…».
- **Cuando el F29 extrae** («Extraer todas»):
  - Si el mes ya se bajó **después de cerrar**, no vuelve a entrar al SII: recalcula con lo que ya hay.
  - La ventana dice cuántos clientes van a reutilizar los documentos.
  - Para forzar una descarga nueva, se usa «Extraer del SII» en el detalle del cliente.
- No necesitó migración: usa `f29_declaracion.extraido_at` y el historial `f29_evento`.

## 5. El F29 dice si la contabilidad del mes está al día

El detalle del F29 muestra, por ejemplo, «Contabilidad del mes: 12 de 40 compras y 30 de 30 ventas contabilizadas», o «al día» en verde. Cuenta los documentos del mes que ya tienen asiento. Las boletas no se cuentan, porque entran como un total del mes.

---

## Archivos

| Archivo | Qué cambió |
|---|---|
| `src/lib/f29Calculo.js` | Alerta `ppm_falta` (error) separada de «tasa 0 a propósito» (aviso) |
| `src/controllers/iva.controllers.js` | `tasasPpmF29`, `guardarTasasPpmF29`, `mesYaDescargado`, `refrescarF29TrasDescarga`, extracción con `forzar`, `contabilidadDelPeriodo` en el detalle |
| `src/routes/iva.routes.js` | `GET` y `PUT /api/iva/ppm` |
| `src/server.js` | La descarga manual de Contabilidad deja el F29 al día |
| `src/services/declaracionesService.js` | `tasasPpmApi`, `guardarTasasPpmApi`, `extraerF29Api(…, forzar)` |
| `src/components/declaraciones/TasasPpm.jsx` | **Nuevo.** Ventana de tasas y bloque de «Comenzar» |
| `src/components/declaraciones/DetalleF29.jsx` | Tasa en «Comenzar», aviso en el resumen, franja de contabilidad, extraer forzado |
| `src/components/declaraciones/IvaMensual.jsx` | Franja «sin tasa», reutilizadas en «Extraer todas» |
| `src/lib/cuentaSugerida.js` | **Nuevo.** Reglas por nombre, lo aprendido, búsqueda por palabras |
| `src/components/contabilidad/MovimientosContables.jsx` | Semáforo, buscador, rojas fuera del lote, cuenta por proveedor, cuenta en la fila |
| `qa/…` | Pruebas nuevas y SQL validado (ver abajo) |

## Qué se verificó

- `vite build` compila. `node --check` pasa en el servidor y los controladores. El linter no encuentra variables sin definir.
- **SQL:** las 45 consultas se preparan bien contra Postgres (`qa/validar-sql-declaraciones.mjs`), incluidas las 4 nuevas.
- `declaraciones-calculo`: **28/28**, con 4 pruebas nuevas del PPM.
- `declaraciones-flujo`: **22/22**. Sin regresión.
- `f29-ppm-y-descarga` (**nueva, contra la base**): **9/9**.
  - Prueba la alerta de error, el guardado en lote, el rechazo del 80 %, que otra organización no puede escribir, la descarga desde Contabilidad y el conteo de lo contabilizado.
  - Creó su empresa QA y la borró al terminar: verificado que quedan 0 empresas «QA-%».
- `cuenta-sugerida` (**nueva, sin base**): **14/14**.
- `dom-17-11` (**nueva, en el navegador con Puppeteer**): **14/14**.
  - Monta los componentes reales con datos inventados.
  - Para correrla hay que levantar `npx vite --port 5199 --strictPort`.

## Qué NO se verificó

- `declaraciones-aislamiento` no corrió: necesita el backend del 4000, y no se levantó otro.
- No se probó en la app real con sesión: ni la pantalla de Movimientos completa ni la del F29 con datos reales.
- No se corrió ningún robot (SII ni BCI).
- No se probó la descarga de Contabilidad de punta a punta, porque necesita el robot. Sí se probó la función que deja el F29 al día.
- La selección de cuenta en el detalle de una fila (fuera del lote) y el modal «Ver asiento» siguen usando la lista anterior.

## Pendiente para Felipe

1. **Cargar las tasas de PPM** de los 108 clientes de octubre con «Cargar tasas». Mientras no estén, el PPM sale $0.
2. **Fusionar `ov-robot-migrup` en `main`.** Tiene dos commits que `main` no tiene: «Flow al día» y «VSV AI modo mixto». Los dos tocan `RegistrarPagoCobro.jsx` y `pagosFlow.js`, que también cambiaron en `main`.
3. **«Súbelo»** y reiniciar el backend del 4000.
4. **Decidir si el robot debe leer la tasa del 115 desde el SII.** Es más trabajo y entra con las claves de los clientes.
