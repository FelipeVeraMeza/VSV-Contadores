# Auditoría Facturación y Contabilidad · 03-10-2026

Hecha sobre `main` con la ronda 3 ya fusionada. Sin commit: lo sube Felipe.

Contexto que define casi todo: hoy hay **dos organizaciones** en la base.
VOLLAIRE & OLIVOS (3 usuarios, 234 empresas) y VSV CONSULTORES (vacía). Lo de
aislamiento todavía no le pasó a nadie, pero pasa el día que entre la segunda.

## Facturación (`dte.controllers.js`, `dte.routes.js`, robots)

1. **Cuenta del SII del sistema prestada a cualquiera.** Un usuario sin credenciales
   propias facturaba con la cuenta del `.env`, aunque fuera de otra organización:
   documentos tributarios reales con el RUT de V&O. Ahora solo se presta a la
   organización dueña de esa cuenta (`organizacionDelSistema`, se detecta por el RUT
   o se fija con `DTE_ORGANIZACION_ID`). Al resto se le pide cargar las suyas.
   Para V&O no cambia nada (verificado).
2. **Reenvío de correos y descarga de PDF** entraban al SII con la cuenta del sistema
   por cualquier folio. Si el PDF no traía un correo real, se usaba el que venía en la
   petición: otra organización podía hacerse mandar una factura de V&O. Ahora solo
   la organización dueña de la cuenta.
3. **Robots globales.** El avance del lote (con RUT y razón social) lo veía cualquiera
   con el módulo, y su «Detener» cortaba el lote ajeno. Ahora cada robot recuerda
   quién lo lanzó; los demás lo ven en reposo (`ocupado: true`).
4. **Dos lotes a la vez** (cuentas SII distintas) escribían el mismo `estadoRobot`.
   Ahora un lote no arranca mientras otro corre.
5. **`empresa_id` de la petición, sin validar**, en factura, exenta, lote y nota: el
   documento y el cobro podían quedar en una empresa de otra organización.
6. **Nota de crédito:** el bloqueo de doble anulación y la búsqueda de la factura
   original (por folio o por RUT) miraban todas las organizaciones. Cada firma tiene
   su serie de folios: el 1472 de otra frenaba o enganchaba la nota equivocada.
7. **Facturas sin cobro:** listaba (con total en pesos, razón social y correo) las de
   todas las organizaciones, y un cobro ajeno con el mismo folio escondía una propia.
   Para V&O el resultado es el mismo que antes (35).
8. **Registro de correos:** el cobro de cada folio se buscaba en todas las organizaciones.
9. Lote exento: si el robot reventaba quedaba «activo» para siempre (el 33 ya se liberaba).

## Contabilidad (`accounting.controllers.js`, caja, `comprobantes.js`)

1. **Métricas y Libro Diario sin portero.** Con el id de cualquier empresa devolvían su
   activo/pasivo y su libro diario completo. «Todas» daba 500.
2. **Métricas mal calculadas:** el activo sumaba solo el debe de la clase 1 y el pasivo
   solo el haber de la clase 2. Cobrar o pagar no los bajaba. Ahora es el saldo.
   Con los 2 asientos actuales el activo pasa de 9.502 a −50.015 (es lo que dicen).
3. **Selector de «documento afectado» de la firma vacío.** Para la empresa principal
   buscaba en las tablas `_empresa`; la firma lleva su libro en las base (1.405
   ventas, 54 compras). Ahora devuelve sus documentos.
4. **Cuenta nueva sin empresa** entraba al plan BASE, compartido por todas las
   organizaciones, y editable. Ahora exige empresa, y el plan base no se edita ni se
   borra desde la API (las 289 ya eran `es_editable = false`).
5. **Balance:** fecha imposible → 500; mes «9» → balance vacío sin aviso.
6. **«Pago recibido» al contabilizar:** sin validar medio ni fecha (una imposible se
   guardaba como HOY), y sus errores salían como 500 genérico. La lista de medios
   ahora es una sola (`utils/caja.js`) para las dos entradas.
7. **`/api/caja` sin módulo:** quien solo tenía CRM podía crear movimientos y asientos.
   Ahora exige el módulo de contabilidad, como `/api/accounting`.

## Cómo se verificó

- Llamando a los controladores con usuarios simulados de las dos organizaciones
  (solo lecturas): 15/15 en Contabilidad, 6/6 en credenciales.
- `PREPARE` contra Postgres de las 399 consultas estáticas de los 27 archivos
  tocados: 0 fallas nuevas. ESLint sin errores, módulos importan.
- **No se corrió `npm run qa`** (necesita el servidor levantado).

## Pendiente / para decidir

- `/api/dte-consulta` no exige módulo: lo usan Facturación y Contabilidad, haría falta
  un «cualquiera de los dos».
- El correo de recordatorios sale por el Gmail del sistema para todas las organizaciones.
- `report.controllers.js` y `/accounting/importar-excel` siguen apagados (documentado).
- En `crm`/`plantillas` quedaron dos comprobaciones de organización duplicadas tras la
  fusión de la ronda 3 (el control de permisos no dejó quitar una).
