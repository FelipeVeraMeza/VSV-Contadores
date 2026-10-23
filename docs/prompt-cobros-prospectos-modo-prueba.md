# Prompt · Cobros, facturación con plan, prospectos con IA y modo prueba total

> Escrito el 23-10-2026 para abrirlo en una sesión nueva. Copia TODO este archivo
> como primer mensaje. Está pensado para que quien lo lea no tenga que adivinar
> nada: dice qué está mal, dónde está el código, qué se quiere y cómo se prueba.

> **ESTADO 23-10-2026 (tarde): implementado en este repo, sin desplegar.**
> Bloques 2, 3, 4, 5, 6 y 8 hechos, más la tarea madre de la oficina virtual.
> Falta: aplicar la migración `2026-10-23_pagos_prueba_prospectos.sql` ANTES de
> desplegar (el código nuevo la necesita), commit + push, y decidir el
> backfill de planes (`node src/DatabaseThings/backfill_planes_sin_plan.mjs
> --aplicar`). MiGrup (7) sigue para la reunión. Pruebas nuevas:
> `pago-de-cobro`, `plan-de-factura`, `revision-excel`, `prospectos-whatsapp`,
> `correo-factura-pagada`, `humo-23-10` (con la migración aplicada corren
> solas; antes, `QA_MIGRAR=1` y en corrida corta).

---

## 0. Cómo trabajar (obligatorio, leer antes de tocar nada)

Actúa como **jefe de proyecto y QA** del sistema VSV / Simple Pyme. Verifica todo
contra el repo y contra la base real, busca huecos, y no des nada por terminado
sin criterios de salida cumplidos y probados.

Reglas del proyecto que NO se negocian:

1. **No hacer commits ni push.** Felipe maneja git. Al final entrega la lista de
   archivos tocados.
2. **No levantar el servidor** (`npm run dev`, `node server.js`): dos instancias
   del WhatsApp se botan entre sí (error 440). Para ver la interfaz usa
   `vite preview` + Puppeteer y mide tú; no le pidas a Felipe que inspeccione.
3. **El esquema real manda**, no `src/DatabaseThings/schema_master.sql` (está
   desactualizado). Antes de usar una columna, compruébala en la base.
4. **SQL embebido**: nunca backticks dentro del SQL de un template literal. Tras
   editar, `node --check` del archivo **y** preparar cada consulta nueva contra
   Postgres (`PREPARE`/`EXPLAIN`), porque `node --check` no ve errores de SQL.
5. **Hora**: `server.js` fija `TZ=America/Santiago`. `new Date()` ya es Chile;
   `toISOString()` y `now()` de Postgres son UTC. pg entrega las columnas `date`
   como `Date` a medianoche local (ver el arreglo del 23-10 en el punto 1.2).
6. **Claves por cliente**: cada cliente usa SUS claves SII/Previred cifradas.
   Nunca la credencial del `.env` para datos de un cliente.
7. **Cobro del mes** (reglas de negocio): no facturar a morosos; precio por
   tramo; la planilla manda; Oficina Virtual anual = $70.000 para clientes de
   la oficina (la venta online es $45.000 + IVA); honorario = `precio_mensual`.
   Detalle en `docs/cobro-del-mes-agosto-2026.md`.
8. **Estilo visual**: denso y alineado tipo Asana/Jira. Nada de MAYÚSCULAS en
   negrita en todo (el Facturador actual es justo el ejemplo de lo que NO se
   quiere: «FACTURADOR ELECTRÓNICO», «BUSCADOR DE CLIENTES BÚNKER»…).
9. **La tabla `tarea` no guarda historial**: un cambio de estado no se revierte
   «a como estaba». Cuidado al tocar estados.
10. Pruebas en `qa/casos/*.test.mjs` con el formato existente: `P` = caso a
    favor, `C` = caso en contra. Corre `npm run qa:rapido` y los casos del
    módulo que toques. Cada bug arreglado deja una prueba que lo habría pillado.
11. Todo lo que el usuario ve, en español de Chile, claro, sin jerga técnica.

---

## 1. Estado de partida (lo que ya se hizo y lo que quedó pendiente)

### 1.1 Cambios sin commitear (Felipe debe hacer commit + push)

Oficina virtual, del 22-10:
`docs/prompt-continuar-oficina-virtual.md`, `qa/casos/ov-base.test.mjs`,
`qa/casos/ov-flujo.test.mjs`, `qa/ovArnes.mjs`,
`src/components/oficinaVirtual/admin/DetalleSolicitudOv.jsx`,
`src/components/oficinaVirtual/admin/SolicitudesOv.jsx`,
`src/components/oficinaVirtual/publico/SolicitudOficinaVirtual.jsx`,
`src/controllers/ov.controllers.js`, `src/lib/ovSolicitud.js`,
`src/routes/ov.routes.js`, `src/services/ov/documentoTributario.js`,
`src/services/ov/solicitudes.js`, `src/services/ovApi.js`.

Lo que traen: modo prueba que ya no reutiliza una solicitud normal (abre
`PRUEBA-…`); ninguna factura sin pago real confirmado por Flow; factura OV con
el mismo robot de «Emitir DTE → Factura Única» (plan «OFICINA VIRTUAL ONLINE»,
$45.000 neto, mes de servicio y mes de pago sugerido) y queda PAGADA conciliada
con el pago de Flow; error de factura visible en rojo con «Reintentar factura»
(exige marcar «Revisé en el SII que esta factura no salió»); auto‑refresco cada
5 s mientras trabaja el robot; enlace directo al PDF del contrato; se rechaza
mismo RUT para empresa y representante.

### 1.2 Arreglado el 23-10 (también sin commitear)

- **Correo «Recibimos tu aceptación» decía «aceptaste el .»** (fecha vacía).
  Causa: pg entrega `fecha_contrato` como `Date` y `fechaEnPalabras` solo
  aceptaba el texto `AAAA-MM-DD`. Arreglado en `src/lib/ovSolicitud.js`
  (`fechaEnPalabras` y `fechaCorta` aceptan `Date`). Afectaba también a
  «Inicio de vigencia / Último día» del correo final. Prueba: B54b/B54c en
  `qa/casos/ov-base.test.mjs`.

### 1.3 Pendientes operativos (los hace Felipe o Matías, no el código)

> **Actualización 23-10 (Felipe):** `OV_URL_PUBLICA` ya se borró en Railway.
> La factura 1615 ya tiene nota de crédito. **Todas las solicitudes de oficina
> virtual hechas hasta hoy son pruebas**, también las `OV-…`: ninguna es una
> venta real. En Railway está `OV_MODO_PRUEBA=1` (encendido): mientras siga
> así, cualquiera que entre a la landing pasa sin pagar. Hay que apagarlo antes
> de publicar la venta online.

1. **El enlace de los correos da «Internal Server Error».** Verificado el
   23-10: `https://simple-pyme.cl/` es la web estática de marketing en un
   cPanel (Apache) y CUALQUIER ruta interna (`/oficina-virtual/...`) responde
   500. La app real está en `https://vsv-contadores.vercel.app` y ahí la misma
   ruta responde 200. Causa: en Railway está definida `OV_URL_PUBLICA` con
   `simple-pyme.cl`. Arreglo inmediato: **borrar `OV_URL_PUBLICA` en Railway**
   (cae a `FRONTEND_URL`). Si se quiere un dominio propio, hacerlo bien: un
   subdominio (ej. `oficina.simple-pyme.cl`) con CNAME a Vercel, agregarlo en
   Vercel y en CORS (`src/config/security.js · origenesOficinaVirtual`), y
   recién ahí volver a definir la variable.
   - Al cliente de la OV-2026-0023 ya le llegó el enlace roto: reenviarle el
     enlace con el dominio de Vercel (mismo token).
2. **Rechazar la OV-2026-0092** con motivo «prueba» (quedó pagada sin pagar).
3. **Cerrar la tarea «revisar el SII»** que se le creó a Matías por esa
   solicitud.
4. **Revisar la factura N°1615 (OV SPORTS LIMITADA, OV-2026-0023, emitida el
   22-10 a las 16:31).** Si esa solicitud fue una prueba, es una factura REAL
   en el SII: emitir nota de crédito y anular el cobro. Si fue una venta real,
   queda como está.
5. **MiGrup: el correo de firma no llega porque no hay integración.** El
   sistema trabaja en «modo guiado»: crea la tarea «enviar el contrato a firma
   en MiGrup» y alguien debe subir el PDF a MiGrup a mano; recién ahí MiGrup le
   escribe al cliente. Pero el correo al cliente dice «te llegará un correo de
   MiGrup», como si fuera automático. **Esto se define en una reunión** (ver
   punto 7). Mientras tanto, no tocar el flujo de MiGrup salvo el texto si la
   reunión lo pide.

---

## 2. MODO PRUEBA TOTAL (prioridad 1: es lo que permite probar todo lo demás)

### Qué hay hoy
`src/services/ov/solicitudes.js` (bloque «MODO PRUEBA · 21-10-2026»):
`OV_MODO_PRUEBA=1` hace que el paso 2 no pase por Flow; el código es
`PRUEBA-AAAA-NNNN`; NO se emite factura; **NO se da de alta en el CRM**
(`src/services/ov/admin.js · darDeAlta`). O sea, hoy una prueba se corta a la
mitad y no prueba la creación de la empresa.

### Qué quiere Felipe (textual)
«Que todo lo dejemos en modo prueba: lo de crear empresas, que todo esté ligado
a prueba, no se emita nada, solo se envíe el correo, y hacer las pruebas
correspondientes.»

### Qué hay que construir
1. **Una prueba recorre el flujo completo**, igual que una venta real, pero
   cada cosa que crea queda **marcada como prueba** y ligada a su solicitud
   `PRUEBA-…`:
   - empresa en el CRM/Búnker (con su plan, contactos, representante);
   - cobro del mes, tareas (MiGrup, boleta, etc.), avisos al equipo;
   - documento tributario **simulado**: el robot NO abre el SII; se genera un
     «folio» ficticio (`PRUEBA-…`) y un PDF con marca de agua «PRUEBA — sin
     validez tributaria», para poder probar el correo de factura completo.
2. **Lo único que sale de verdad son los correos**, y salen con el asunto
   prefijado `[PRUEBA]` y una franja visible en el cuerpo. Decidir con Felipe
   si van al correo que escribió el cliente de prueba (lo normal) o a una
   casilla fija (`OV_PRUEBA_CORREO`).
3. **Marca de prueba en la base**: verificar en la base qué tablas ya tienen
   algo así; si no, agregar una columna `es_prueba boolean default false` (o
   `prueba_de uuid` → `ov_solicitud.id`) en: empresa, cobro_mensual, tarea,
   dte/documentos emitidos, persona. Migración en `src/DatabaseThings/` con el
   formato de las otras.
4. **Lo marcado como prueba NO aparece** en: Cobro del mes, Honorarios del mes,
   Envíos de facturas, reportes, conteos, «A quién contactar», Bancos/
   conciliación, exportaciones. Hacer una función única de filtro y usarla en
   todos lados (no copiar el `WHERE` en 15 consultas).
5. **Candados duros** (defensa en profundidad, además de la marca):
   - el robot del SII se niega a correr para cualquier empresa/solicitud de
     prueba, y para una OV sin pago real de Flow (ya existe para la OV, extender
     al resto);
   - Flow no crea enlaces de pago para cobros de prueba;
   - «Marcar pagada» de un cobro de prueba no toca Bancos.
6. **Botón «Borrar datos de prueba»** en Oficina Virtual → Solicitudes (solo
   admin): borra en cascada todo lo ligado a las solicitudes `PRUEBA-…`, con
   confirmación que muestra qué se va a borrar (n empresas, n cobros, n tareas).
7. Encender/apagar: hoy es variable de entorno. Evaluar un interruptor en la
   pantalla de admin (guardado en base, con quién lo prendió y cuándo) y un
   aviso visible en todo el admin mientras esté encendido. Recordar el riesgo
   ya documentado: con el modo encendido, cualquiera en la landing pasa sin
   pagar.

### Criterios de salida
- Una compra de prueba de punta a punta deja: empresa de prueba, cobro de
  prueba, factura simulada con PDF marcado, tareas, y TODOS los correos con
  `[PRUEBA]`. Nada de eso aparece en Cobro del mes ni en Envíos.
- Prueba C: con el modo prueba encendido, ningún camino llama al robot real
  (mockear el robot y afirmar 0 llamadas).
- Prueba C: una solicitud `OV-…` abierta antes de prender el modo no se vuelve
  prueba ni se marca pagada (el caso OV-2026-0092).
- «Borrar datos de prueba» deja la base como antes (contar filas antes/después).

---

## 3. COBRO DEL MES · «Marcar pagada» con medio de pago y vínculo con Flow

### Qué hay hoy
- `src/components/facturacion/tabs/CobrosMensuales.jsx`: el botón «Marcar
  pagada» llama `marcar(c, 'PAGADA')` → `cambiarEstadoCobroApi` →
  `PUT /cobros/:id/estado` (`cambiarEstadoCobro`). **No pregunta cómo se pagó.**
- Ya existe un endpoint mejor que no se usa desde ahí:
  `PATCH /crm/cobros/:cobroId/pago` (`registrarPago` en
  `src/controllers/contactos.controllers.js`) que guarda `medio_pago`, quién
  pagó y la fecha, con validaciones (no paga ANULADA ni POR_EMITIR, no acepta
  fechas futuras). `MEDIOS = ['transferencia','efectivo','cheque','tarjeta','otro']`
  — **falta `flow`**.
- Pagos de Flow: `src/services/flow/pagosFlow.js`, bandeja «Pagos por aprobar»
  (`src/lib/bandejaPagos.js`, `src/components/Bancos.jsx`,
  `src/services/conciliacionService.js`, `src/routes/conciliacion.routes.js`).
- Abonos parciales: `cobro_abono` (tiene `medio_pago`).

### Qué se quiere
1. «Marcar pagada» abre un diálogo corto:
   - **Medio de pago** (obligatorio): Flow · Transferencia · Efectivo · Cheque ·
     Tarjeta · Otro (con nota obligatoria si es «Otro»).
   - Fecha de pago (por defecto hoy, no futura), quién pagó (contacto o nombre
     suelto), nota.
2. **Si es Flow**: el pago se vincula con un pago de Flow ya registrado.
   - El sistema **sugiere solo** el o los pagos de Flow candidatos: mismo
     RUT/empresa, monto igual al saldo con IVA (tolerancia $0 por defecto),
     fecha cercana, no conciliados aún. Muestra «¿Es este?» con los datos del
     pago (fecha, monto, pagador, orden Flow) y un botón «Sí, es este».
   - Si no hay candidato o no es ninguno: **búsqueda manual** por monto, RUT,
     nombre, orden de Flow o rango de fechas.
   - Al vincular, el pago sale de «Pagos por aprobar» y queda conciliado (misma
     lógica que la aprobación desde Bancos; reutilizarla, no duplicarla).
   - Prueba C: un pago de Flow no se puede vincular a dos cobros; un monto que
     no cuadra pide confirmación explícita y queda anotado.
3. **Si es transferencia u otro medio**: pasa igual («ok»), pero queda guardado
   el medio, la fecha, quién lo registró (usuario) y la nota. Si existe la
   cartola bancaria importada, ofrecer el movimiento candidato igual que con
   Flow (opcional, fase 2).
4. En la fila y en el detalle del folio se ve **cómo se pagó**: «Pagada el
   05-10-26 · Flow · orden 12345» / «· Transferencia · registró Matías».
5. Unificar: el botón de la lista usa `registrarPago` (o un endpoint nuevo que
   lo envuelva), no `cambiarEstadoCobro`. Revisar también
   `registrarPagoCliente` (`src/controllers/cobros.controllers.js` ~l.1372),
   que salda en bloque sin medio de pago: debe pedir el medio también.
6. Agregar `'flow'` a `MEDIOS` y migrar los cobros ya conciliados con Flow para
   que digan `flow` (verificar cuáles con la tabla de conciliación).

### Inconsistencias vistas en las capturas (investigar y corregir)
- Septiembre: «**111 de 106 cobros**» (el contador muestra más filas que el
  total). Octubre: «99 de 109 cobros · 3 en $0». Revisar cómo se cuentan
  filas vs. empresas cuando una empresa tiene varias facturas en el mes.
- «Honorarios del mes $5.474.940 · 107 empresas» vs. «Por emitir 99 ·
  $4.829.940» vs. «19 bloqueados por deuda · $1.066.214»: dejar escrito en
  pantalla (tooltip o «Ver resumen del mes») cómo se suman, y que cuadre.
- «¿ya pagó?» en DOK PRODUCCIONES: confirmar que la sugerencia viene de un pago
  de Flow/cartola real y que se puede resolver desde ahí con el diálogo nuevo.

---

## 4. EXCEL DE REVISIÓN ANTES DE FACTURAR («Facturar 80»)

### Qué quiere Felipe
Antes de emitir, revisar que todo esté bien en un Excel con nombres y valores;
si algo está mal, lo edita en el Excel, lo devuelve, y el sistema lo corrige
por dentro.

### Qué construir
1. Botón **«Descargar para revisar (Excel)»** en Cobro del mes, sobre el filtro
   actual (por defecto «Por emitir»). Usar la librería xlsx que ya tenga el
   proyecto (verificar en `package.json`). Columnas:
   `id_cobro` (oculta o protegida) · Empresa · RUT · Plan · Tramo · Neto · IVA ·
   Total · Mes de servicio · Vence · Estado · Bloqueo (deuda/sin correo/sin
   plan/$0) · Correo de envío · Representante · Observación · **Acción**
   (lista: `facturar` / `no facturar este mes` / `cambiar monto`).
   Hoja 2 «Alertas»: empresas con algo raro (sin correo, sin plan, monto distinto
   al precio del tramo, deuda, RUT inválido, duplicadas en el mes).
2. Botón **«Subir Excel revisado»**: lee el archivo, compara con lo actual y
   muestra una **vista previa de cambios** (antes → después, por fila) antes de
   aplicar nada. Solo se pueden cambiar: Neto, Acción, Correo de envío,
   Observación. Cambios fuera de eso se ignoran y se avisan.
3. Aplicar crea un registro de auditoría (quién, cuándo, qué cambió) y NO emite:
   después se emite con el botón de siempre.
4. Pruebas: P sube el mismo Excel sin cambios → «0 cambios»; P cambia un monto
   → se ve en vista previa y queda aplicado; C fila con `id_cobro` de otra
   organización → rechazada; C monto negativo o texto → rechazado; C cobro que
   ya se emitió entre la descarga y la subida → se avisa y no se toca.
5. Mientras eso no exista, se puede hacer a mano: exportar a
   `docs/` un Excel con los «por emitir» de noviembre, Felipe lo corrige y en la
   sesión se aplican los cambios con SQL revisado.

---

## 5. FACTURA MANUAL · «Plan / Concepto» desde los planes reales

### Qué hay hoy
`src/components/facturacion/modals/dte/FacturaElectronicaModal.jsx`: «Plan /
Concepto» es un texto libre («EJ: PLAN CONTABLE»). Por eso el folio 1614
(TRANSPORTE MOISES PEREZ, $70.000, Oficina Virtual) sale **«sin plan
asignado»** en `DetalleDocumento.jsx` (l.337): la factura no se liga al plan de
la empresa. El catálogo de planes existe (`/catalogo`, rutas en
`src/routes/clientes.routes.js`; planes y tramos).

### Qué se quiere (a prueba de errores)
1. «Plan / Concepto» pasa a ser un **selector de los planes del catálogo** (con
   buscador), más la opción «Otro concepto (texto libre)» para cobros puntuales.
2. Al elegir la empresa:
   - **Empresa con plan**: el plan aparece **ya seleccionado** y el neto sale
     del tramo de su precio. Se puede cambiar.
   - **Empresa nueva o sin plan**: hay que elegir uno; al emitir, ese plan
     **queda asignado** a la empresa (con fecha de inicio = mes del servicio).
3. Si la empresa YA tiene un plan y se elige OTRO, preguntar explícitamente:
   - **«Agregar como servicio adicional»** → se suma al que tiene (ej. GO +
     Oficina Virtual); el cobro del mes pasa a incluir ambos.
   - **«Cambiar de plan»** → reemplaza al anterior desde el mes del servicio;
     el historial conserva el plan anterior con su fecha de término.
   - **«Solo esta factura»** → cobro puntual, no cambia la ficha.
4. El cobro del mes, la ficha del CRM, el detalle del folio y el Excel del
   punto 4 leen el mismo dato (una sola fuente de verdad: verificar en la base
   si la empresa admite varios planes/servicios o si hay que crear la relación
   `empresa_plan` con vigencias).
5. Backfill: las facturas ya emitidas «sin plan asignado» se ligan por
   concepto/monto cuando no haya duda; las dudosas se listan para Felipe.
6. Aprovechar para bajar el estilo del modal a la línea densa del resto (sin
   todo en mayúsculas).
7. Pruebas: P empresa con plan → preseleccionado; P empresa nueva → al emitir
   queda con plan; P adicional → dos servicios y el cobro suma; P cambio →
   historial con fechas; C emitir sin plan ni concepto → no deja; C cambio de
   plan con cobro del mes ya emitido → avisa que aplica desde el mes siguiente.

---

## 6. ENVÍOS DE FACTURAS · filtros y lectura del panel

1. Ubicar la pantalla (Felipe la llama «envíos de facturas»; revisar
   `src/components/facturacion/tabs/CorreoMasivo.jsx`, `DocumentosDTE.jsx`,
   `src/components/comunicaciones/ClienteCorreo.jsx` y confirmar con él).
2. Filtros mínimos: mes de servicio · estado del envío (enviado / falló /
   pendiente / rebotado) · estado de pago (pagada / por cobrar / vencida) ·
   medio de pago · plan · ejecutivo/responsable · empresa o RUT · con/sin
   correo · prueba (oculto por defecto). Que los filtros queden en la URL o se
   recuerden por usuario.
3. Arriba, cifras clicables (como en Cobro del mes): enviados, fallidos,
   pendientes, sin correo.
4. **El correo de factura** (`src/components/facturacion/scripts/revisar para
   envios/mensajes_facturador_masivo.mjs`):
   - l.279 borra los guiones `-` y `|` de la línea del plan que saca del PDF:
     por eso salió «Vigencia del 22102026 al 21102027. Solicitud OV20260023».
     Corregir: no borrar guiones dentro de fechas/códigos, o mejor, tomar el
     concepto de los datos de la factura y no del texto del PDF.
   - Una factura **ya pagada** (la de la OV, pagada por Flow) no debe decir
     «disponible para pago», ni traer vencimiento ni enlace de pago Flow: debe
     decir «Factura pagada, gracias» y adjuntarla.
   - La descripción de la factura OV ahora es
     `OFICINA VIRTUAL ANUAL · VIGENCIA dd-mm-aaaa AL dd-mm-aaaa · OV-AAAA-NNNN`
     (`src/services/ov/documentoTributario.js · datosParaRobot`): comprobar
     cómo la imprime el SII y cómo la lee el correo.

---

## 7. MiGrup (para la reunión, no programar todavía)

Llevar a la reunión:
- Hoy: sin API. Tarea «enviar el contrato a firma en MiGrup» para el equipo;
  alguien sube el PDF con 2 firmantes (Matías por Simple Pyme y el
  representante). Recién ahí MiGrup escribe al cliente.
- Problema: el correo al cliente promete «te llegará un correo de MiGrup» y
  puede pasar días sin llegar si nadie hace la tarea.
- Opciones: (a) API de MiGrup (pedir documentación, costo, sandbox);
  (b) seguir guiado pero con plazo y alerta si la tarea no se cierra en X horas,
  y cambiar el texto al cliente a «en las próximas 24 horas hábiles»;
  (c) otra plataforma de firma con API.
- Definir quién es responsable y el plazo comprometido.

---

## 8. PROSPECTOS DESDE WHATSAPP CON IA (que funcione como una empresa)

### Qué pasa hoy (captura de Prospectos: 75 prospectos, 74 atrasados)
`src/services/whatsapp/whatsappRepo.js · asegurarProspectoDesdeWhatsapp`
(llamado en `src/services/whatsapp/whatsappBot.js` ~l.524): **cualquier número
nuevo que escribe** a una sesión de la oficina se vuelve prospecto, con
contacto para hoy y «Qué necesita» = «Escribió por primera vez al WhatsApp
“mati personal”». Por eso la lista está llena de contactos personales («La
Pam!», «Profe Javi», «Feña», «Benja», «anita»…) y casi todo sale atrasado.
Eso no sirve.

### Qué se quiere
1. **Un número nuevo NO es prospecto por escribir.** Queda como
   **conversación por calificar** (no aparece en Prospectos ni en atrasados).
2. **La IA califica la conversación** (con el manual de ventas v3.0,
   `docs/wa-manual-v3.md`) y clasifica: `personal` · `cliente actual` ·
   `proveedor/otro` · `interés comercial` · `spam`. Guarda la razón y la
   confianza.
3. **Pasa a prospecto solo con interés real**: pregunta por un servicio o
   precio, pide cotización, quiere constituir empresa / contratar oficina
   virtual / contabilidad, o acepta una reunión/llamada. «Cuando logramos que
   diga que sí, que va en serio» → ahí se crea el prospecto. Con confianza
   media, se crea como «por confirmar» y un humano lo aprueba con un clic.
4. Al crear el prospecto, la IA llena:
   - **Qué necesita**: resumen en una línea de lo que pidió (no «escribió por
     primera vez»);
   - nombre (del perfil o de la conversación), empresa/RUT si los dio;
   - **próximo contacto** con fecha real según lo conversado (no «hoy» a todos);
   - responsable: el dueño de la sesión de WhatsApp.
5. **Sesiones personales** (ej. «mati personal»): por defecto NO generan
   prospectos automáticamente; solo sugerencias que el dueño aprueba. Que cada
   sesión tenga su ajuste (`genera prospectos: automático / con aprobación /
   nunca`).
6. Botones en la fila y en la conversación: **«No es prospecto (personal)»**
   → archiva y agrega el número a una lista de exclusión para que no vuelva a
   aparecer; **«Es prospecto»** → lo confirma.
7. **Limpieza de los 75 actuales**: correr la clasificación sobre los
   prospectos creados por WhatsApp sin gestión, y mostrar a Felipe una lista
   «propuestos para archivar» (no borrar nada sin su visto bueno).
8. La IA **interactúa** con la persona según el manual v3.0 (saludo, detectar
   necesidad, ofrecer el servicio, pedir datos, agendar). En la etapa 1 del
   bot (`proyecto-bot-aprende-tickets`) solo vende la oficina virtual
   ($45.000 + IVA anual, firma en MiGrup): respetar ese alcance.
9. Verificar en la base los estados de `persona` (y su CHECK) antes de agregar
   uno nuevo; registrar cada paso en `persona_estado_historial`.
10. Pruebas: P número desconocido que solo saluda → no es prospecto; P «cuánto
    cuesta la oficina virtual» → prospecto con «Qué necesita» lleno; C número
    en lista de exclusión → nunca prospecto; C sesión de empresa cliente → no
    genera prospectos para VSV (ya existe, no romperlo); C número ya en el CRM
    → no se duplica. Probar la clasificación con conversaciones reales
    anonimizadas (al menos 20, con lo esperado anotado).

---

## 9. Orden sugerido y entrega

1. Modo prueba total (2) — sin esto no se puede probar el resto sin riesgo.
2. Marcar pagada con medio de pago y vínculo Flow (3).
3. Plan en la factura manual (5) + correo de factura (6.4).
4. Excel de revisión (4).
5. Filtros de envíos (6).
6. Prospectos con IA (8).
7. Volver a revisar todos los pendientes de 1.3.

Al terminar cada bloque: pruebas P/C pasando, `npm run qa:rapido` verde,
capturas medidas con `vite preview` + Puppeteer, y un resumen para Felipe en
lenguaje simple: qué cambió, qué tiene que hacer él (migraciones, variables en
Railway, commit), y qué quedó pendiente con su motivo. Sin commits ni push.
