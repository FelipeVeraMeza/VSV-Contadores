# PROMPT DE CONTINUIDAD · 24-09-2026
## Mundos y submundos + comunicaciones al 30

Este documento reemplaza al briefing anterior. Todo lo que dice ACÁ está medido
contra la base de producción (Railway) y contra el código, no contra el tablero.
Lo que no pude medir está marcado como PREGUNTA ABIERTA, no como hecho.

---

## CÓMO USAR ESTE PROMPT

El encargo es grande y tiene fecha (el 30). El entregable que pidió Felipe NO es
código todavía, es **backlog ordenado**: «dejame muchos requerimientos o tareas
en orden así vamos mejorando». Primero requerimientos, después las tareas.

Decisiones ya tomadas por Felipe, no volver a preguntarlas:

- **CRM se valida con Puppeteer contra PRODUCCIÓN** (front con `npx vite --port
  5199`). No se levanta `src/server.js`.
- **Alcance del CRM: lectura + altas de prueba marcadas y borradas.** Los
  registros de prueba van con prefijo `QA_` y se borran al terminar. Sí, escribe
  en producción: por eso el prefijo y el borrado son obligatorios, no opcionales.

---

## PARTE 1 · EL MODELO DE MUNDOS, VERIFICADO

El modelo mental de Felipe es correcto. Medido el 24-09-2026:

```
VOLLAIRE & OLIVOS SIMPLE PYME LTDA   232 empresas · 3 usuarios · 9 proyectos
VSV CONSULTORES                        0 empresas · 0 usuarios · 0 proyectos
```

- Mundo = `organizacion`. Submundo = `empresa`.
- 232 empresas, **0 huérfanas** (todas con `organizacion_id`).
- Las contabilidades **no se mezclan**: cada consulta de contabilidad filtra por
  `c.empresa_id`. Verificado en `condicionEmpresaComprobante`
  (accounting.controllers.js:545) y en las 4 ramas del libro de compras
  (dteConsulta.controllers.js:521-562).
- El plan de cuentas compartido funciona como Felipe describe: 289 cuentas con
  `empresa_id IS NULL`, y la validación al contabilizar acepta
  `empresa_id = $2 OR empresa_id IS NULL` (accounting.controllers.js:414).

### El aislamiento está bien diseñado

`src/utils/scope.js` (122 líneas) tiene DOS recortes independientes:

1. **Por organización** — absoluto, ningún mundo ve otro.
2. **Por usuario** — `ve_solo_empresas_asignadas` vía la tabla `audita`.

`empresaPermitida()` devuelve `null` (403/404), nunca «sin filtro», que es la
decisión de diseño correcta.

### DOS COSAS QUE SÍ FALTAN

**1. El rol «Cliente» existe en el enum y NUNCA se usó.**

```
ENUM rol: Administrador · Consultor · Cliente
usuarios:   3 Administrador · 0 Consultor · 0 Cliente
admin_modulos: 3 filas, los 6 módulos en TRUE para los 3
```

El aislamiento está escrito y jamás corrió en producción. No está roto: está
SIN PROBAR, que es distinto y menos cómodo. `sucursal` tiene 17 filas y cuelga
de `empresa_id`.

**2. El portero está en 7 controllers de 26.**

```
IMPORTAN utils/scope.js (7):
  accounting · bancos · caja · companies · dteConsulta · remuneraciones
  whatsappFactura

NO lo importan pero tocan empresa_id (19):
  clientes(87 usos) cobros(59) liquidaciones(19) personas(15) contactos(12)
  dte(11) finiquitos(9) correos(7) crm(7) centralizacion(6) bandeja(5)
  asistencia(4) whatsapp(4) users(3) plantillas(2) reuniones(2)
  catalogo(1) auth(1) claveSII(1)
```

**IMPORTANTE — no llamar a esto un agujero.** Verifiqué que esos 19 SÍ filtran
por organización, con SQL propio: cobros tiene 89 referencias a organización,
crm 76, clientes 44, liquidaciones 43, correos 42. **No hay fuga de datos hoy.**
El problema es de mantenimiento: cada endpoint nuevo reimplementa la regla a
mano, y ya hay precedente de que se olvide (el 19-08-2026 se midió que
Contabilidad, Remuneraciones y el selector global ignoraban
`ve_solo_empresas_asignadas`).

---

## PARTE 2 · HALLAZGO NUEVO: COLISIÓN EN EL PLAN DE CUENTAS

No estaba en ninguna lista. **Demostrado contra la base con ROLLBACK**, no
deducido.

El índice es por `(empresa_id, codigo)`:

```
uq_plan_cuentas_empresa_codigo ON plan_cuentas (empresa_id, codigo) NULLS NOT DISTINCT
```

Una empresa PUEDE crear la cuenta `1` aunque ya exista la compartida
`1 = ACTIVOS`. El INSERT pasa: lo corrí y pasó.

Y el listado de comprobantes y el balance hacen:

```sql
LEFT JOIN plan_cuentas pc ON pc.codigo = cd.cuenta_codigo   -- SIN filtro de empresa
```

(accounting.controllers.js:610 y dentro de `calcularBalanceData`, línea ~620)

Con el código duplicado el JOIN devuelve 2 filas → **el asiento se duplica en el
listado y en el balance**.

### Por qué hoy no muerde, y por qué va a morder

```
289 cuentas · 289 códigos únicos · 0 duplicados
es_editable = false en las 289
comprobantes = 0 filas · comprobantes_detalle = 0 filas
```

Hoy no muerde porque nadie personalizó su plan y no hay asientos. Muerde el día
que una empresa personalice el plan — que es exactamente el «submundo con su
propia contabilidad» del encargo.

**Es el mismo patrón de los tres errores del briefing anterior, al revés:** la
tabla se ve sana porque nadie la usó todavía. Una tabla en 0 no dice si la
función falta o si existe sin uso.

El arreglo es acotado: el índice + el LEFT JOIN. Con prueba que falle primero.

---

## PARTE 3 · COMUNICACIONES, MEDIDO

| Tabla | Filas | Lectura |
|---|---|---|
| `correo_envio` | 672 | enviar funciona y se usa |
| `correos_facturas` | 277 | el envío de facturas rueda |
| `correo_campana` | 27 | correo masivo tiene uso real |
| `correo_plantilla` | 5 | plantillas apenas empezadas |
| `correo_recibido` | **0** | ver abajo |
| `correo_baja` | 0 | sin bajas registradas |
| `whatsapp_credencial` | 742 | el grueso del módulo está acá |
| `whatsapp_mensaje` | 17 | conversación casi sin uso |
| `whatsapp_conversacion` | 2 | idem |
| `whatsapp_sesion` | 1 | una sesión |
| `whatsapp_conocimiento` | **0** | la IA no tiene qué responder |
| `whatsapp_ia_config` | **0** | sin configurar |
| `reunion` | 12 | se usa |
| `reunion_participante` | 23 | se usa |
| `reunion_tarea` | **0** | el vínculo reunión→tarea no se usa |
| `tarea_plantilla` | 2 (18 ítems) | esqueleto |

### `correo_recibido` en 0 — NO es que falte el código

Esto se verificó en el código justamente para no repetir el error del briefing
anterior:

- **Escribe:** `src/utils/imapBandeja.js:97` (`INSERT INTO correo_recibido`),
  con `ImapFlow` + `mailparser`, control de UID, tope por pasada y candado de
  una sincronización a la vez.
- **Lee:** `src/controllers/bandeja.controllers.js` — listar, detalle, marcar
  visto, responder.
- **Rutas:** `src/routes/correos.routes.js:77-84`.

**El modelo de importancia YA EXISTE:** `correo_recibido` tiene las columnas
`visto`, `destacado` y `archivado`.

O sea: cuando Felipe dice «los recibidos no están en importancia», el modelo está
construido y sin datos. El módulo entero está escrito y nunca se llenó.

`sincronizarBandeja()` se dispara SOLO por `POST /bandeja/sincronizar`, manual.
No hay cron ni arranque automático.

`imapConfigurado()` exige `IMAP_HOST`, `IMAP_USER`, `IMAP_PASSWORD` como
variables de entorno.

> **PREGUNTA ABIERTA #1 — para Felipe.** ¿Están configuradas `IMAP_HOST`,
> `IMAP_USER` e `IMAP_PASSWORD` en Railway? No puedo leer las variables de
> entorno de producción desde acá. La respuesta decide si el frente de correo
> recibido es «apretar Sincronizar y ver qué pasa» (media hora) o «conseguir y
> cargar las credenciales primero» (bloqueado hasta que él las tenga).

---

## PARTE 4 · LO QUE VIENE DEL BRIEFING ANTERIOR, REVERIFICADO HOY

Todo confirmado contra la base, con **dos correcciones**:

| Afirmación | Medición |
|---|---|
| 289 cuentas compartidas | 289, todas con `empresa_id NULL` (0 propias) |
| 232 empresas | 232 |
| Columna + CHECK + índice del periodo | los 4 objetos existen |
| 239 documentos en NULL | ver corrección 2 |
| `comprobantes` = 0 | 0, y `comprobantes_detalle` también 0 |
| 1.172 en el respaldo, todos de Victor | 1.172, un autor, 0 con `empresa_id_original` |
| El respaldo no guarda partidas | confirmado: no hay `cuenta_codigo`, `debe` ni `haber` |
| Prueba del periodo tributario | 14/14 en verde |
| Duplicado por tilde | ambos activos: «TERMINO DE GIRO» 3 tareas, «TÉRMINO DE GIRO» 1 |

**CORRECCIÓN 1 — el monto son $3.572.015, no $3.571.015.** Mil pesos. Está mal
escrito en el briefing Y en el comentario de
`src/DatabaseThings/migrations/2026-09-24_periodo_tributario.sql`. Las 12
facturas y sus fechas calzan una a una. **Corregir el comentario del .sql.**

**CORRECCIÓN 2 — el alcance de la reextracción es mayor.** No son 239 documentos
de MR PASTA:

```
MR PASTA SPA    2026-07   12 docs   $3.572.015   <- las de julio
MR PASTA SPA    2026-08  146 docs  $33.877.391
MR PASTA SPA    2026-09   80 docs  $20.992.527
A&L SOLUCIONES  2026-08    1 doc        $11.900   <- QUEDA FUERA
                          ---
                          239 recibidos + 8 emitidos (MR PASTA) = 247 en NULL
```

Reextraer solo agosto y septiembre de MR PASTA deja esa factura de A&L
($11.900, agosto) en NULL para siempre. **Incluirla en el alcance.**

### Sobre el punto (B): el orden del briefing era correcto, por otra razón

`grep -rn "periodo_tributario" src/controllers/` → sin resultados. Confirmado:
la columna existe, el extractor la llena, nadie la lee.

Pero hay algo que el briefing anterior no decía: **el libro de compras no filtra
por mes en absoluto.** Las 4 ramas de dteConsulta.controllers.js:521-562 traen
TODOS los documentos de la empresa con `ORDER BY fecha_emision DESC` y sin
ningún `WHERE` de fecha. El recorte por mes lo hace el front.

Eso convierte (B) de «cambiar una columna en el WHERE» a «decidir dónde vive el
recorte por periodo». Es más trabajo del que aparenta. Y explica por qué hoy
nadie nota el problema: el libro muestra todo, y el error aparece recién al
declarar.

---

## PARTE 5 · BACKLOG PROPUESTO, EN ORDEN

Orden por: (a) lo que bloquea a otros, (b) lo que tiene fecha, (c) lo que se
degrada si se espera.

### BLOQUE 0 · Lo que se cierra ya, es chico y evita daño

- **0.1** Corregir $3.571.015 → $3.572.015 en el comentario de la migración.
- **0.2** Incluir la factura de A&L en el alcance de la reextracción.
- **0.3** Decidir la tilde: «TERMINO DE GIRO» (3 tareas) vs «TÉRMINO DE GIRO»
  (1). Mover las del que se descarte. **Decisión de Felipe.**

### BLOQUE 1 · Riesgo con fecha de vencimiento

- **1.1** Colisión del plan de cuentas (PARTE 2). Prueba que falle primero, después
  el índice y el LEFT JOIN. Cerrarlo ANTES de que alguien personalice un plan o
  contabilice: hoy `comprobantes` está en 0 y no arrastra nada.

### BLOQUE 2 · Comunicaciones (fecha: el 30)

- **2.1** Correo recibido: responder la PREGUNTA ABIERTA #1, correr
  `POST /bandeja/sincronizar`, y recién entonces evaluar la bandeja con datos
  reales. Hoy se está opinando sobre una tabla vacía.
- **2.2** Importancia en recibidos: el modelo (`visto`/`destacado`/`archivado`)
  ya existe. Verificar qué de eso llega a la pantalla. Depende de 2.1.
- **2.3** WhatsApp IA: `whatsapp_conocimiento` y `whatsapp_ia_config` en 0. La
  IA no tiene qué responder. Cargar el conocimiento es el primer paso, no
  programar más. (Ya estaba anotado en memoria como pendiente.)
- **2.4** WhatsApp compra/venta y agendamiento: depende de 2.3.
- **2.5** Plantillas: 5 de correo, 2 de tarea con 18 ítems. Es esqueleto.
  Requiere definir con Felipe qué plantillas necesita la oficina de verdad.
- **2.6** Correo masivo: 27 campañas, tiene uso real. Revisar sobre lo que ya
  funciona, no rehacer.
- **2.7** Reuniones: `reunion_tarea` en 0 — el vínculo reunión→tarea existe y no
  se usa. Misma pregunta de siempre: ¿falta UI o falta uso?
- **2.8** Manual de usuario para Mati. Va AL FINAL de este bloque: documentar
  algo que va a cambiar es trabajo que se tira. Ya existe
  `docs/contabilidad-manual-usuario.md` como molde.
- **2.9** Actualizar documentación del módulo.

### BLOQUE 3 · CRM (validación manual con Puppeteer)

- **3.1** Levantar el front (`npx vite --port 5199`) y recorrer todas las
  pantallas del CRM.
- **3.2** Altas de prueba con prefijo `QA_`, validar los flujos, **borrarlas al
  terminar**. Dejar constancia de qué se creó y que se borró.
- **3.3** Cada hallazgo → tarea aparte. No mezclarlo con la tarea en curso.

### BLOQUE 4 · Aislamiento de submundos (la base, sin fecha pero estructural)

- **4.1** Probar el rol «Cliente» que nunca corrió. Propuesta del briefing
  anterior, que sigue siendo la correcta: un contador de prueba sobre VSV
  CONSULTORES (0 empresas, riesgo cero) y ver si el aislamiento aguanta.
- **4.2** Centralizar el portero en los 19 controllers que hoy reimplementan el
  filtro a mano. No urgente (no hay fuga), sí estructural.
- **4.3** «Cada empresa ve sus cobros» (60756986): `CobrosMensuales.jsx` no
  recibe `empresaId`, está hecha para la oficina. Bloqueado por 4.1.

### BLOQUE 5 · Contabilidad, del briefing anterior

- **5.1** (A) Reextraer agosto y septiembre de MR PASTA + la factura de A&L.
  **Necesita la clave del SII de Felipe.** Desbloquea 5.2.
- **5.2** (B) El libro y el F29 leen `fecha_emision` (d8362531). Va DESPUÉS de
  5.1: con los 247 en NULL, un libro que filtre por esa columna muestra cero.
  Conviene junto con «El F29 no lee las boletas» (d6bdc2ff): mismo cálculo.
- **5.3** (C) Los 1.172 asientos del respaldo (ab9d2d61, crítica). **Necesita
  decisión de Victor.** Dato nuevo para acotar la pregunta:
  ```
  2025:  351 asientos · 145 contrapartes
  2026:  821 asientos · 180 contrapartes
  ventas 1.049 · compras 123 · ene-2025 a ago-2026
  ```
  Recontabilizar solo 2026 corta el trabajo ~70%; solo desde agosto lo deja en
  una fracción. El respaldo NO tiene partidas: no se restauran, se
  recontabilizan.

---

## DECISIONES PENDIENTES DE FELIPE / VICTOR

1. **PREGUNTA ABIERTA #1** — ¿Están las credenciales IMAP en Railway? Bloquea 2.1.
2. **Redondeo 46→50 / 44→40** (1131284e) — ¿cosmético o regla contable? Si llega
   al asiento o al F29 descuadra la declaración: el SII declara en pesos
   enteros. Recomendación: redondear solo en pantalla.
3. **Ciclo de facturación** (f19ad0d9) — ¿el cobro de septiembre paga agosto o
   septiembre? ¿Qué día se emite? ¿Cuántos días vence? Ojo: «no emitir agosto en
   septiembre» tiene filo tributario, la factura se declara en el F29 del mes en
   que se EMITE.
4. **Dashboard** (5c605a58) — ¿«se ve mal» es el diseño o los números no cuadran?
   Si es lo segundo es un bug de datos. Un pantallazo marcado ahorra la mitad.
5. **La tilde** (0.3) — cuál de los dos proyectos queda.
6. **El respaldo** (5.3) — año y medio completo, o desde una fecha de corte.

---

## PENDIENTE DE VERIFICAR EN LA APP REAL

Lo del 23 y 24 se probó con Puppeteer contra un banco de pruebas
(`qa/casos/fixtures/banco-de-pruebas.html`) que replica los trozos de JSX. Eso
confirma que el JSX produce el DOM esperado, NO que en la pantalla real aparezca
donde corresponde. Falta abrir la app y mirar:

- el botón «Cerrar» del asiento
- que el rango de fechas se reinicie al cambiar de empresa
- la columna «Periodo» en COBRO DEL MES → filtro Vencidos
- el campo de periodo de servicio en «Datos de facturación»

---

## CÓMO TRABAJAR ACÁ (reglas que no se negocian)

- Protocolo: leer → QA → comentar en la tarea → cerrar.
- **Una prueba que pasa sin el fix no vale.** Escribir el fixture primero,
  confirmar que FALLA, después el arreglo. Probar con mutaciones y restaurar los
  archivos idénticos (verificar md5).
- **`node --check` NO ve los errores dentro del SQL embebido.** Preparar las
  consultas contra Postgres antes de dar por bueno un cambio de backend.
- Nunca backticks dentro de SQL en template literal: rompe el archivo.
- Hallazgo fuera de alcance → tarea aparte, no meterlo en la que está en curso.
- **No levantar `src/server.js`:** reconecta las sesiones de WhatsApp (línea 595)
  y dos instancias se botan con error 440. Para ver la UI:
  `npx vite --port 5199`.
- **Git lo maneja Felipe:** no commitear ni pushear sin pedirle permiso.
- Los scripts de consulta van en `src/DatabaseThings/migrations/` con prefijo
  `_tmp_` y **se borran al terminar**.
- La app apunta a producción (Railway) en `config.js`. Felipe lanza las
  extracciones.
- `schema_master.sql` está desactualizado: verificar contra la base.
- Los nombres de tabla y columna se verifican antes de consultarlos. En esta
  sesión asumí `cuenta_contable` (es `plan_cuentas`) y `empresa.rut` (es
  `rut_encrypted` + `rut_hash`). Dos consultas perdidas por no mirar primero.

---

## EL ERROR QUE NO HAY QUE REPETIR

Los tres errores del briefing anterior son **el mismo**: mirar los DATOS y
deducir el estado del CÓDIGO.

1. «1.296 documentos en la tabla equivocada» — FALSO. En `documentos_emitidos`,
   `empresa_id` es A QUIÉN LE FACTURÓ la firma, no el dueño
   (dteConsulta.controllers.js:50-62). Esa migración habría roto el Cobro del
   Mes: 955 cobros perdían su factura.
2. «Hay que conectar cobro_abono» — FALSO. Los pagos parciales están completos
   desde el 17-09. La tabla está en 0 porque nadie los usa.
3. «Un doble clic duplica abonos» — FALSO por lo mismo.

**Una tabla vacía puede significar «no existe la función» o «existe y no se
usa», y son problemas opuestos.** Antes de proponer mover datos contables o
escribir código: leer quién escribe y quién lee esa tabla.

En esta sesión el patrón apareció tres veces más, y las tres se resolvieron
leyendo el código primero:

- `correo_recibido` en 0 → **el módulo IMAP entero existe** y nunca se corrió.
- `plan_cuentas` sin duplicados → **el índice permite duplicados**, solo que
  nadie los creó todavía. Al revés que los otros: se ve sano porque no se usó.
- Los 19 controllers sin `scope.js` → **sí filtran**, con SQL propio. Parecía
  agujero y era estilo.
