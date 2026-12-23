# Oficina Virtual · venta online

Estado al 20-10-2026. Venta de la oficina virtual anual de Simple Pyme, de punta a punta: **landing → pago con Flow → datos → contrato → aceptación → firma en MiGrup → correo con el contrato firmado y los anexos**.

> «Solo haremos una cosa: vender oficina virtual. Nada más que eso» (Matías, 19-10-2026).

---

## 1. Cómo funciona

| Paso | Quién | Qué pasa |
|---|---|---|
| 1. Información | Cliente | Entra a `simple-pyme.cl/octopus/oficina-virtual` desde un anuncio. Se guarda el origen (UTM, `gclid`, `fbclid`, `gad_source`) y se cuenta la visita. |
| 2. Pago | Cliente | Escribe su correo y paga **$53.550** ($45.000 + IVA) con Flow. El monto lo pone el servidor. |
| 3. Datos | Cliente | ¿Empresa o persona natural? (y, si es persona, su inicio de actividades). Razón social, RUT, representante, domicilio **donde vive el representante**, comuna, correo, teléfono, giro, código SII y si la empresa es nueva o se traslada. |
| 4. Contrato | Cliente | Lee el contrato en la página (o en PDF), corrige si hace falta y lo **acepta**. Queda congelado con su sha256, IP, navegador y versión. |
| 5. Firma | Simple Pyme | **Modo guiado**: Matías descarga el contrato aceptado, lo sube a MiGrup con los 2 firmantes y lo marca «Enviado a MiGrup». Con `MIGRUP_AUTOMATICO=1` lo hace el robot (ver «Robot de firma»), que está construido pero apagado. |
| 6. Entrega | Sistema | Al subir el PDF firmado, sale solo el correo final con el contrato firmado y los anexos activos. |

Después: **«Dar de alta en el CRM»** desde el detalle de la solicitud.

### Documento tributario (se emite al ACEPTAR el contrato)

| Cliente | Documento |
|---|---|
| Empresa | Factura afecta (33) automática, con el robot de la factura individual y la cuenta del SII del sistema |
| Persona natural, 1ª categoría | Factura automática |
| Persona natural, 2ª categoría | Tarea «Emitir boleta» para Matías: el sistema no emite la boleta de venta 39 |
| Persona sin inicio de actividades | Nada; tarea de recordatorio para facturar cuando tenga RUT de empresa |

**Por qué al aceptar y no al guardar los datos:** en el paso 4 el cliente todavía puede corregir el RUT. Una factura emitida antes quedaría mal y habría que anularla con una nota de crédito. **Falta que Matías lo confirme.**

Reglas del robot:

- **Una factura como máximo por expediente**: `doc_estado` pasa de `pendiente` a `emitiendo` con un UPDATE condicional.
- **Si el robot falla, NO se reintenta solo.** Pudo haber firmado antes de caerse, y reintentar emitiría una segunda factura. Queda una tarea para revisar el SII.
- **Solo se reintenta «la cuenta del SII está ocupada»**, en el barrido de cada 10 minutos.
- **Lo que el robot deja en el CRM.** Crea o liga la empresa por su RUT y registra el cobro con el folio. Después, el módulo:
  - le asigna el plan **OFICINA VIRTUAL ONLINE**, sin honorario propio, para que el Cobro del Mes no la trate como mensual;
  - liga el pago de Flow a ese cobro, para aprobarlo en *Bancos → Pagos por aprobar*.

### Estados

```
iniciada → pago_pendiente → pagada → datos_completos → borrador_generado → aceptada → en_firma → firmada → entregada
```

Estados de excepción: `pago_rechazado`, `devolucion_solicitada`, `devuelta`, `rechazada` y `error` (cuando el correo final no salió).

- **La tabla de transiciones está en `src/lib/ovSolicitud.js`** y la recorren las pruebas.
- **Cada cambio pasa por `transicionar`** (`src/services/ov/solicitudes.js`): toma la fila con `FOR UPDATE` y escribe `ov_evento` en la misma transacción.
- **Diferencias con el prompt original:**
  - `pago_rechazado → pagada`: Flow puede confirmar tarde.
  - `rechazada → devuelta`: si Simple Pyme rechaza una solicitud ya pagada, el dinero se devuelve igual.
  - Un reenvío fallido desde `entregada` no la baja a `error`.

### Devolución

- **Cuándo:** el cliente puede pedirla entre `pagada` y `en_firma`.
- **Qué entrega:** su cuenta bancaria. Se guarda cifrada y solo se muestra en el detalle.
- **Ticket:** queda con vencimiento a **10 días hábiles**, descontando los feriados de la tabla `feriado`.
- **En firma:** además, queda una tarea para anular el documento en MiGrup.
- **Con factura emitida:** queda una tarea de nota de crédito.
- **Con la factura todavía pendiente:** deja de emitirse.

### Chatbot (solo en la web)

1. **Preguntas mínimas:** precio, dirección, bodega, sala, patente, firma, correo que no llegó, correspondencia y devolución. Se responden con texto fijo, sin IA.
2. **Lo demás:** lo responde la IA (`ia.js`) con el conocimiento de la landing. Si su respuesta trae un monto que no es del sistema, promete bodega o sala, garantiza la patente o pide claves, se descarta.
3. **Si no sabe:**
   - responde «Estamos verificando los datos, te contactamos» y pide un correo o WhatsApp;
   - crea una tarea y un aviso en la campana;
   - manda una **alerta por WhatsApp**: una por conversación, con un tope de 10 por hora.

**La alerta sale de un número y llega a otro**, porque un mensaje a uno mismo no suena.

- **Hoy:** sale de la sesión personal de Matías y llega al número de Simple Pyme (+56 9 2013 4015).
- **Si se conecta el número de Simple Pyme:** se invierten las dos variables.
- **El chat de alertas queda sin la IA de ventas**, para que el bot no le conteste a Simple Pyme como si fuera un cliente.

---

## 2. Lo que tiene que hacer Felipe

1. **Aplicar la migración** (probada dentro de `BEGIN … ROLLBACK`; es idempotente):
   ```
   node src/DatabaseThings/migrations/aplicar_migracion.mjs src/DatabaseThings/migrations/2026-10-20_oficina_virtual_venta.sql
   ```
   Deshacer: `ROLLBACK_2026-10-20_oficina_virtual_venta.sql` (borra los expedientes: respalda antes).
2. **Variables en Railway** (backend):

   | Variable | Valor | Para qué |
   |---|---|---|
   | `OV_URL_PUBLICA` | *(no hace falta)* | La venta vive dentro de la app: los enlaces van a `simple-pyme.cl/octopus` (`FRONTEND_URL` de `config.js`). Solo se define si algún día la venta se separa a otro dominio, y debe incluir la ruta de la app |
   | `OV_ORGANIZACION_ID` | `e5815fad-7ecb-4903-a28c-0c2188583e24` (V&O) | La organización que vende. Sin ella se usa la de la cuenta del SII del sistema |
   | `OV_ALERTA_SESION` | id de la sesión de WhatsApp que envía (hoy «mati personal»: `49101f40-03e3-428b-8e3a-bc51bc262580`) | Alerta del chatbot |
   | `OV_ALERTA_WHATSAPP` | `+56920134015` | Número que recibe la alerta (distinto del que envía) |
   | `OV_RESPONSABLE_USUARIO_ID` | *(opcional)* | A quién van las tareas. Por defecto, Matías |
   | `OV_CORREO_SOPORTE` | *(opcional)* | «Responder a» de los correos. Por defecto, matias.olivos@vsvconsultores.com |
   | `OV_CORREO_REMITENTE` | *(opcional)* | Remitente. Por defecto, `RESEND_FROM` |
   | `OV_ALERTAS_POR_HORA` | *(opcional, 10)* | Tope de alertas del chatbot |
   | `OV_BARRIDO=0` / `OV_EMISION_AUTO=0` | *(opcionales)* | Apagan el barrido o la emisión automática de facturas |

   Ya existentes que se usan: `ENCRYPTION_KEY` (obligatoria: tokens, RUT y cuentas van cifrados), `FLOW_*`, `RESEND_API_KEY` o Gmail, `DTE_*` y `GEMINI_API_KEY`.
3. **Dominio (06-11-2026):** la app vive en `simple-pyme.cl/octopus`, en Vercel, junto al sitio de marketing. Los anuncios deben apuntar a `https://simple-pyme.cl/octopus/oficina-virtual?utm_source=…`. Los enlaces viejos a `vsv-contadores.vercel.app/oficina-virtual` redirigen solos, conservando los UTM. La vista previa de WhatsApp y Facebook (título, descripción e imagen) la arma `scripts/armar-sitio.mjs`.
4. **Anexos:** entrar a *Oficina Virtual → Anexos* y subir «Dominio Vigente Ene 26.pdf» y «recepción final.pdf» (están en `C:\Users\felip\Downloads`). **No van a git**: traen datos personales de los dueños del inmueble.
5. **MiGrup:**
   - la API interna ya se conoce y el robot está construido (ver «Robot de firma en MiGrup»); hoy sigue en modo guiado;
   - después, **pedirle a Matías que cambie la clave**, porque quedó escrita en WhatsApp.

---

## 3. Archivos

| Qué | Dónde |
|---|---|
| Reglas puras (precio, vigencia, estados, validaciones, UTM) | `src/lib/ovSolicitud.js` |
| 346 comunas y 16 regiones | `src/lib/comunasChile.js` |
| Plantilla del contrato (versión `OV-2026-10-20`) | `src/lib/ovContrato.js` |
| Textos por defecto de la landing y del chat | `src/lib/ovContenido.js` |
| PDF con pdfkit (determinista) | `src/services/ov/contratoPdf.js` |
| Expediente y pasos del cliente | `src/services/ov/solicitudes.js` |
| Factura | `src/services/ov/documentoTributario.js` |
| Módulo interno y alta en el CRM | `src/services/ov/admin.js` |
| Chatbot | `src/services/ov/chat.js` |
| Tareas, campana y WhatsApp | `src/services/ov/avisos.js` |
| Correos | `src/services/ov/correos.js` |
| Barrido de 10 minutos | `src/utils/barridoOficinaVirtual.js` |
| Rutas | `src/routes/ovPublico.routes.js` (públicas, con límite por IP) y `src/routes/ov.routes.js` (sesión y permiso del CRM) |
| Pantallas públicas | `src/components/oficinaVirtual/publico/` |
| Módulo interno | `src/components/OficinaVirtual.jsx` y `src/components/oficinaVirtual/admin/` |
| Migración | `src/DatabaseThings/migrations/2026-10-20_oficina_virtual_venta.sql` |

Cambios en archivos existentes (mínimos):

- **`src/server.js`:** monta las dos rutas y arranca el barrido.
- **`src/config/security.js`:** agrega a CORS un dominio propio, solo si se define `OV_URL_PUBLICA`.
- **`src/services/flow/pagosFlow.js`:** vigencia de 1 día para el origen `oficina_virtual`, que además cuenta como venta nueva en la bandeja.
- **`src/controllers/flow.controllers.js`:** cuando Flow confirma el pago, el expediente pasa a pagado, y el retorno vuelve a la solicitud del cliente.
- **`src/routes/App.jsx`:** las rutas públicas (y la raíz de un dominio propio, si algún día se usa).
- **`src/components/MainPage.jsx`:** el módulo en el menú.
- **`src/components/ui/CampanaNotificaciones.jsx`:** el aviso abre la solicitud.

---

## 4. Requerimientos y sus pruebas

Pruebas: `qa/casos/ov-*.test.mjs`. Las que tocan la base corren dentro de una transacción que se deshace (`qa/ovArnes.mjs`): no dejan rastro y no necesitan la migración aplicada. Correo, Flow y robot del SII son de mentira.

| RF | Estado | Prueba |
|---|---|---|
| RF-01 Origen de la campaña | Cumplido | F05, B69–B71, M48 |
| RF-02 La landing muestra la oferta | Cumplido | P24–P30, revisión visual |
| RF-03 Contenido editable | Cumplido | M16–M21, H49 |
| RF-04 Pago con Flow | Cumplido | F01, F02, F10–F12, F17 |
| RF-05 Formulario | Cumplido | B15–B45, F19 |
| RF-06 Sin duplicados | Cumplido | F06, F22, F30 |
| RF-07 Borrador fiel | Cumplido | B76–B94, F20, P10–P11 |
| RF-08 Corregir y aceptar | Cumplido | F23, F28, F32 |
| RF-09 Fecha coherente | Cumplido | F27 |
| RF-10 Firma en MiGrup | Cumplido en modo guiado; robot con fase 2 probado contra un MiGrup de mentira, apagado | F53, F55, M01–M25, R00–R97 |
| RF-11 Entrega solo con todas las firmas | Cumplido | F52, F55–F58b |
| RF-12 Devolución | Cumplido | F44–F51 |
| RF-13 Seguimiento interno | Cumplido | F60–F63, M32–M36 |
| RF-14 Embudo | Cumplido | M11–M15, M37, F66 |
| RF-15 Chatbot | Cumplido | H01–H50 |
| RF-16 Alta en el CRM | Cumplido | C01–C31 (sin cobro en los 11 meses siguientes y con cobro al mes 12) |
| RF-17 Seguridad | Cumplido | F03, F08, F09, F14, F21, F60, F61, M30, M35, M36, P07–P09 |
| RF-18 Documento tributario | Cumplido (factura automática; boleta 39 como tarea manual) | F33–F43, B64–B68 |

---

## 5. Pendientes y decisiones abiertas

- **Matías:**
  - confirmar que la factura se emite al ACEPTAR el contrato;
  - los textos legales de la landing (política de privacidad y condiciones): no se inventaron;
  - si aplica el retracto de la Ley del Consumidor para personas naturales;
  - el píxel de Meta o la etiqueta de Google (y sus ID);
  - las fotos de la oficina, el metro y la oficina del SII. Se cargan en *Contenido* y, vacíos, no se muestran.
- **Contrato:**
  - el .docx de Descargas (13:57) todavía dice «$53.550 (setenta mil pesos) más IVA… $83.300» en la 3ª. Se usó el texto que Matías confirmó a las 15:03 ($45.000 + IVA = $53.550);
  - en la persona natural, la 9ª dice «contacto real **del cliente**» (no hay representante) y la comparecencia conserva «con domicilio para fines judiciales en», por coherencia con la 9ª. Confirmar con Matías.
- **Boleta electrónica de venta (39):** el robot no existe. Construirlo es un trabajo aparte y necesita el visto bueno de Felipe.
- **Robot de firma en MiGrup (05-11-2026):** construido con la fase 2, migración aplicada, **apagado**; ver la sección siguiente.

## Robot de firma en MiGrup

**Estado al 05-11-2026:** construido, con la fase 2 (detectar la firma y entregar) y probado contra un MiGrup de mentira (63 pruebas en `qa/casos/ov-firma-robot.test.mjs`). La migración `2026-11-04_ov_migrup_robot.sql` **ya está aplicada** (05-11). **Todavía no ha enviado nada real a migrup.cl.** Las rutas salieron del código de la página de MiGrup y pueden cambiar.

Flujo completo con el robot encendido:

1. El cliente paga, completa los datos y **acepta** el contrato. Se mantiene el «Acepto»: es la constancia de que lo leyó, y sin él cada corrección gastaría un documento de MiGrup.
2. El robot entra a MiGrup, busca o crea al cliente como contacto, ubica las firmas leyendo el PDF y lo envía. Matías firma con su certificado en ese momento. La solicitud pasa a `en_firma`.
3. MiGrup le escribe al cliente y este firma.
4. **Fase 2:** el barrido revisa MiGrup cada 30 minutos como máximo. Si el documento está **Finalizado**, lo descarga y sigue por `subirFirmado`, como la subida manual: guarda el PDF, la solicitud pasa a «firmada», se da de alta en el CRM y sale el correo final. Si está **Rechazado** o **Cancelado**, queda en `error`, la tarea se reabre y llega un aviso.

Para encenderlo en producción, en este orden:

1. Matías confirma que acepta la firma automática con su certificado.
2. Envío real de prueba en localhost (ver más abajo). Confirma el login, el id y que el sello cae sobre la línea.
3. En Railway: `MIGRUP_RUN`, `MIGRUP_CLAVE`, `MIGRUP_CLAVE_FIRMA` y, al final, `MIGRUP_AUTOMATICO=1`. **No** definir `MIGRUP_EN_PRUEBA` ni `MIGRUP_VER` en Railway.

Lo que se leyó en el código de la página de MiGrup (05-11-2026):

- **El envío no devuelve el id del documento.** Devuelve `documentos[]` con `nombre` y `base64`, que es el PDF ya firmado por Matías. El id se busca después en `Dashboard/ListadoDocumentosConFiltros` por el nombre del documento (`OV-2026-0601.pdf`).
- **La página le resta 8 pt a `firmaPosY` justo antes de enviar.** El robot hace lo mismo para que el sello caiga donde Matías lo vio.
- **Estados** (`estadoDocumentoId`): 1 Rechazado, 2 Por firmar, 3 Por firmar otros, 4 Finalizado, 6 Cancelado.
- **Descarga:** `Dashboard/GetFile` con `{ idDocumento }` devuelve `{ base64, nombre }`.
- **Anular:** `ProcesoFirma/CancelarSolicitud` con `{ idDocumento, idUsuario, mantenerDoc }`. El robot todavía no la usa: las devoluciones siguen con su tarea manual.

Lo que se vio en el recorrido en pantalla con Felipe (05-11-2026, envío real `PRUEBA-NOFIRMAR.pdf` a las 22:04):

- **El recuadro de firma mide 136,8 × 54,7 pt.** Con el ancho supuesto de 110 pt quedaba corrido a la derecha. Ahora se centra en la línea: Matías en X≈107 y el cliente en X≈369, ambos en Y≈538.
- **Los contactos nuevos van en MAYÚSCULAS**, como el resto de la cuenta. Se conservan las tildes y la Ñ (`separarNombre`).
- **«Enviar documento(s) por correo electrónico» va marcado**, con «Enviar a mí» y «Enviar a participantes del flujo» (`enviarCopiaAMi` y `enviarCopiaAFirmantes` en `true`).
- **En pantalla, el recuadro de un firmante aparece en la hoja que está a la vista:** hay que ir a la última hoja antes de agregarlo. El robot no tiene ese problema, porque manda `firmaPagina` directamente.
- **El primer envío de prueba se hizo desde la pantalla** (`PRUEBA-NOFIRMAR.pdf`, 22:04).
- **El robot ya envió de verdad** (`PRUEBA-2026-0837`, 23:14:38): del «Acepto» a MiGrup pasaron 4 segundos, la factura se simuló (P-0837) y el sello de Matías cayó centrado sobre su línea.
- **La tarea no se cierra al enviar.** Pasa a «esperando la firma del cliente en MiGrup», con una nota de quién falta, y vence 3 días después del envío (`DIAS_PARA_FIRMAR`). La cierra la fase 2 cuando el documento queda Finalizado. Si queda Rechazado o Cancelado, se renombra y queda pendiente.
- **El nombre del representante** se pasa a mayúscula inicial cuando viene todo en minúsculas o todo en mayúsculas (`nombrePropio` en `src/lib/ovSolicitud.js`): «felipe vera» → «Felipe Vera». Si viene mezclado, se respeta.

Cómo se comporta:

- **Un contrato se envía una sola vez.** `migrup_estado` pasa a `enviando` con un UPDATE condicional.
- **Antes de la llamada de envío** no existe ningún documento: un login fallido se reintenta en el barrido, hasta 3 veces.
- **Desde esa llamada no se reintenta nunca:** Matías pudo haber firmado. Queda en `error`, con la tarea abierta y el aviso de revisar MiGrup.
- **Las solicitudes antiguas en «aceptada» no salen solas al encenderlo:** el barrido solo retoma las que el robot ya tocó (`migrup_tomado_at`).
- **Modo prueba:** una `PRUEBA-…` o `OV_MODO_PRUEBA=1` se simula y nunca abre MiGrup.
- **`MIGRUP_EN_PRUEBA=1`, solo en local:** una `PRUEBA-…` sí va a MiGrup, pero con el contrato regenerado con la marca «PRUEBA — NO FIRMAR» en cada página. Si la marca no aparece en el PDF, no sale. Una solicitud normal con `OV_MODO_PRUEBA=1` se sigue simulando. Firma de verdad y gasta un documento del plan: se anula a mano en MiGrup.
- **`MIGRUP_VER=1`, solo en local:** abre la ventana de Chrome a la vista para mirar el robot.
- **Firma secuencial:** primero Matías, después el cliente.

Las firmas se ubican leyendo el PDF aceptado (`src/lib/ovFirmasMigrup.js`). Desde el 04-11 hay 85 pt sobre la línea de firma: antes el sello pisaba 5 pt el último párrafo. Los contratos ya aceptados no cambian.

- **Concurrencia real:** las pruebas van por una sola conexión. El `FOR UPDATE` y el UPDATE condicional son los mecanismos, pero dos conexiones simultáneas no se probaron.

### Prueba en localhost

El frontend apunta a Railway, salvo que Vite se levante con `VITE_API_LOCAL=1` (`config.js`). El backend local va con `QA_SOLO_API=1`, para no tocar el esquema, WhatsApp, las campañas ni los barridos:

```
QA_SOLO_API=1 WHATSAPP_AUTOCONECTAR=0 OV_BARRIDO=0 DECLARACIONES_AUTO=0 OV_MODO_PRUEBA=1 MIGRUP_AUTOMATICO=1 MIGRUP_EN_PRUEBA=1 MIGRUP_VER=1 node src/server.js
VITE_API_LOCAL=1 npm run dev
```

Se entra a `http://localhost:3000/oficina-virtual`, se completan los datos con un correo propio como firmante y se acepta. Como los barridos no corren en local, la fase 2 se lanza a mano después de firmar, con `barridoFirmados({ forzar: true })`.

---

## 6. Agregado el 21-10-2026

### Modo prueba (`OV_MODO_PRUEBA=1` en Railway)
- **El pago se omite:** sin Flow, la solicitud queda pagada y el cliente sigue directo a los datos. Arriba de la página sale una franja amarilla y el botón dice «Continuar sin pagar (modo prueba)».
- **El código es `PRUEBA-AAAA-NNNN`:** así se reconoce en el módulo y en las tareas.
- **No deja nada real:** no emite factura en el SII y no se da de alta en el CRM.
- **Apágalo después de probar** (`0` o borrar la variable). Mientras esté encendido, **cualquiera** pasa sin pagar.

### Alta automática en el CRM
Al subir el PDF firmado, el cliente queda dado de alta solo: empresa con el plan OFICINA VIRTUAL ONLINE, persona del representante y el cobro del año. No se espera al correo final.

- **Si la empresa ya tenía otro plan o un honorario propio:** igual se da de alta, y llega un aviso a la campana para revisarla.
- **Si el alta falla:** llega un aviso y el botón «Dar de alta en el CRM» queda para hacerlo a mano.
- **Las solicitudes de prueba:** nunca se dan de alta.

### Aviso de renovación (`src/services/ov/renovacion.js`)
El contrato **no se renueva solo** (cláusula 7ª), pero el plan es anual y el Cobro del Mes lo vuelve a incluir a los 12 meses. Por eso hay dos avisos:

- **60 días antes del último día:**
  - un correo al cliente («no se renueva solo; responde para renovar»);
  - una tarea para Matías: confirmar si renueva y, si no renueva, sacarlo del Cobro del Mes;
  - un aviso en la campana.
- **15 días antes:** un segundo correo y un aviso en la campana.

Lo corre el barrido de cada 10 minutos. Cada aviso queda en el historial y no se repite. Pruebas: `qa/casos/ov-renovacion.test.mjs`.

**Pendiente de decidir:**
- ¿El Cobro del Mes debe facturar solo la renovación a los 12 meses, o solo si el cliente confirmó?
- ~~¿Los 3 clientes actuales también reciben el aviso?~~ **Resuelto (Felipe, 21-10):** JESÚSTEAMA, SYMMES y CAREGIVER se mantienen como están (plan OFICINA VIRTUAL, su precio y su cobro de siempre). No reciben el aviso: es solo para las ventas online.

---

## 7. Agregado el 22-10-2026

### Giros de la lista del SII (pedido de Matías)
- **Cómo se elige:** el giro se busca en la lista oficial del SII y el código se completa solo. Se pueden elegir **hasta 10 giros**; el primero es el principal.
- **De dónde sale la lista:** `src/lib/actividadesSii.js`, con 674 códigos en 21 rubros, descargada el 22-10-2026 de https://www.sii.cl/ayudas/ayudas_por_servicios/1956-codigos-1959.html.
- **El buscador:** encuentra por palabras (sin tildes, por su raíz y con sinónimos como «contador» → contabilidad o «abogado» → jurídica) o por código.
- **Lo que valida el servidor:**
  - el código tiene que estar en la lista;
  - la glosa la pone el SII, nunca la que escriba el cliente.
- **Lo que se guarda:**
  - la lista, en `ov_solicitud.actividades`;
  - `giro`, con las glosas juntas;
  - `codigo_actividad`, con el giro principal.
- **El contrato:** la 4ª lista todos los giros y códigos en sus dos líneas. El texto de la plantilla no cambió (versión `OV-2026-10-20`).
- **Migración:** `2026-10-22_ov_actividades.sql`, que agrega la columna `actividades`. Sin ella el formulario sigue funcionando, pero guarda un solo giro.

### «El cliente ya pagó» en la factura única
En *Facturación → Emitir DTE → Factura única* hay una casilla para marcar que el cliente ya pagó, con el medio de pago y la fecha.

- **Al emitir:** apenas sale el folio, la factura queda PAGADA en el Cobro del Mes y la bitácora registra quién lo dijo.
- **Antes de emitir:** se validan los datos del pago. Si vienen mal, no se emite.
- **Pruebas:** `qa/casos/factura-ya-pagada.test.mjs`.

## 8. Agregado del 13 al 16-11-2026 (commits 8450a11 y e604848)

### Contrato nuevo: Domicilio y Con Poder (16-11)
- Fuente: `Simple_Pyme_Contrato_Domicilio.pdf` y `Simple_Pyme_Contrato_Con_Poder.pdf` de Matías. Reemplazan en **todas partes** (landing y equipo) al contrato de 17 cláusulas. Plantilla: `src/lib/ovContrato.js` (versiones `OV-2026-11-16` y `OV-2026-11-16-P`; `+AE` con acuerdos especiales). Comparada palabra por palabra con los PDF.
- 18 cláusulas + «Integridad» + **ANEXO A** (giros con código SII, actividad y lugar real, plan, fechas, precios) + suscripción + notas. El de poder suma título, cláusula 19ª «Mandato especial» (Víctor Vollaire y Matías Olivos) e integridad pasa a 20ª.
- **Con poder** cuando el cliente pide «Tramitación de patente municipal» (servicio extra nuevo, $60.000 + IVA, se cotiza) o el equipo marca la casilla en el editor. Columna `ov_solicitud.con_poder`.
- Dato nuevo **obligatorio** `operacion` («qué hace y dónde opera de verdad»), en el formulario de la landing y en el editor. Columna `ov_solicitud.operacion`.
- Persona natural: sin «representada…» (decisión de Matías del 20-10).
- PDF (`contratoPdf.js`): Anexo A en hoja propia; firmas en la última hoja (el robot de MiGrup las encuentra).
- Migración `2026-11-16_ov_contrato_nuevo.sql`: **aplicada**.

### Contratos y renovaciones del equipo (Oficina Virtual → Contratos)
- Servicio `src/services/ov/contratosEquipo.js`, pantalla `admin/ContratosOv.jsx`. Un contrato del equipo es una `ov_solicitud` con `origen='equipo'` y usa el mismo circuito (PDF, MiGrup, firmados, correo final con anexos, alta en el CRM, avisos de renovación).
- **Por renovar**: cada cliente con plan de oficina virtual, su plan, precio y vencimiento con su fuente (contrato = exacta; factura = estimada por último cobro + meses; mensual no vence; sin datos = sin fecha).
- **Editor** con el contrato en vivo a la izquierda (completado en verde, faltante en rojo). Se editan datos, plazo, precio pactado, fechas, acuerdos especiales y la casilla de poder.
- **Enviar al cliente** (antes «Enviar a MiGrup»): manda al cliente el contrato con el enlace de pago de Flow; desde el 16-12-2026 sube a MiGrup recién con el pago (ver abajo). Alta en el CRM y correo final con pago y firma.
- Renovar da de baja la oficina anterior y nunca empieza antes de hoy (sin cobertura retroactiva).
- **Pagado por transferencia (17-11, sin migración):** al enviar se elige «Por pagar · enlace de Flow» o «Ya pagó · transferencia» (fecha y nota); un contrato enviado sin pagar tiene «Ya pagó por transferencia». Solo **Administrador** (pantalla, ruta `POST /ov/contratos/:id/pago` con `requireAdmin` y el servicio). Sigue el mismo recorrido que Flow: factura, alta en el CRM, cobro `PAGADA` con `medio_pago = 'transferencia'` y correo final. La constancia es el evento «Pago por transferencia registrado…» (`PAGO_MANUAL` en `solicitudes.js`): es la única llave para emitir factura sin un pago de Flow; un `pagado_at` suelto (modo prueba) sigue sin abrirla. Al registrarla se suelta el enlace de Flow (queda anotado que hay que anularlo en el panel de Flow); si el cliente igual paga por Flow, queda «posible pago doble» + aviso. Pruebas Q80–Q88.
- **Corregir un contrato enviado y sin firmar (04-12, sin migración):** «Corregir contrato» → «Guardar y reenviar». Es el mismo contrato (código, pago y factura); el anterior queda como versión vieja y el nuevo sube a MiGrup como `OV-AAAA-NNNN-2.pdf`. Antes de reemplazarlo el sistema mira en MiGrup que el anterior esté anulado (anular se hace allá, a mano). Con factura emitida, el precio, el plazo y el RUT quedan fijos hasta «Anular factura» (nota de crédito con el robot de Facturación, solo Administrador); al reenviar sale la factura nueva, pagada con el mismo pago. Lo pagado por Flow no cambia de monto. Pruebas Q90–Q101.
- Migración `2026-11-14_ov_contratos_equipo.sql` (origen, motivo, precio_neto, acuerdos_especiales, preparado_por): **aplicada**.
- **Primero el pago, después MiGrup (16-12-2026, Felipe: «el tipo paga y se hace el contrato»).** «Enviar al cliente» manda el contrato y el enlace de Flow, y **no** sube a MiGrup. Sube cuando llega el pago (Flow, «Ya pagó» al enviar o después): `efectosDePagoEquipo` → `alPagarSubirAMigrup` crea la tarea de respaldo y llama a `enviarAFirma(id, { activo: true })`. El robot y el barrido no toman un contrato del equipo sin `pagado_at` (`esperaElPago`). Mientras no paga, corregirlo no deja nada vivo en MiGrup. Los ya subidos antes de este cambio siguen igual.
- **MiGrup se anula solo (16-12-2026).** Al corregir, si el contrato anterior sigue por firmar, el robot llama a `ProcesoFirma/CancelarSolicitud` (`{ idDocumento, idUsuario, mantenerDoc: true }`, la misma llamada del botón «Cancelar» de su panel, leída ese día) y vuelve a listar para comprobar que quedó «Cancelado». Si no lo comprueba, no corrige y pide anularlo a mano, como antes. Uno firmado por el cliente nunca se toca. Al rechazar (cliente desiste) o pedir devolución con el contrato en firma, se anula igual después del COMMIT (`anularContratoEnMigrup`) y, si no se puede, queda la tarea «anular el documento en MiGrup». Los documentos de un contrato se reconocen por su id, el nombre con el cliente o un nombre que empieza con el código, nunca otro código más largo (`documentosDelContrato`). **Primera anulación real: revisarla en MiGrup.**
- **Nombre en MiGrup: «OFV-» + razón social COMPLETA + número (22-12-2026, Felipe: «debe colocarlo completo»).** `nombreEnMigrup` → `nombreOfvMigrup` (`src/lib/ovNombreArchivo.js`): `OFV-FERNANDO FERRUZOLA CONSTRUCCIONES SPA 2837.pdf`, persona natural con su nombre completo, corregido con letra (`…2837B.pdf`), prueba con `P` (`… P0601.pdf`). Entre el 16 y el 22-12 se abreviaba a 20 caracteres por una frase de ayuda de MiGrup y salían nombres como `OFV-Y 3374.pdf`; **ese tope no existe**: su página no lo revisa y 70 de los 85 documentos de la cuenta lo pasan (hasta 87, con tildes, «&» y puntos), y su buscador los encuentra. Solo se corta, por palabra entera, lo que pase de 87. El número va siempre porque es lo que lo hace único. Los nombres antiguos se siguen reconociendo (`esNombreOfvDe`, `documentosDelContrato`) y si el filtro de MiGrup no trae el documento se mira la lista completa antes de darlo por no enviado. Con `MIGRUP_NOMBRE_CODIGO=1` vuelve el nombre por código. Pruebas N10, R04, R81d.
- **El pago, con transferencia o con Flow, hace lo mismo (16-12-2026, revisión de 50 casos: `docs/ov-50-casos-pago-transferencia.md`).** Al pagar un contrato del equipo: aviso al equipo, factura (o la tarea de boleta / «facturar cuando tenga RUT», que antes no se creaba), correo al cliente «Recibimos tu pago» si aún no firma, y subida a MiGrup con `migrup_tomado_at` (si el servidor se reinicia, el barrido lo retoma). Pagado con un envío anterior en error (OV-2026-2837): aviso «pagado, falta subirlo a MiGrup» → «Revisar en MiGrup». Un pago de Flow que no calza (otro monto, contrato cerrado) queda «Pago para revisar», y uno sobre un contrato ya pagado, «Posible pago doble» con la tarea de devolver, una vez por orden. El robot del SII que no alcanza a abrir el navegador reintenta hasta 3 veces antes de la tarea manual. Con el modo prueba encendido un contrato real no se envía (quedaba pagado sin cobrar). El barrido de firmados revisa hasta 200 contratos por pasada (una sola lista de MiGrup).
- **Contrato nuevo con fecha pasada (16-12-2026, caso FERNANDO FERRUZOLA OV-2026-2837):** nuevo o renovación pueden partir hasta un año atrás. La fecha del contrato (la firma) sigue siendo la del día. Pruebas Q14, Q17, Q45, Q46, Q98b-d, Q106b, Q109 y F49.

### Otros cambios
- Alta en el CRM: lo vendido entra a `empresa_plan` con su periodicidad (anual/trienal/quinquenal); empresa existente = se le suma el plan. La renovación se cobra al cumplirse el período.
- Contratar: «Hoy pagas solo la oficina virtual» y aparte «Te lo cotizamos por correo» (los extras no se suman).
- Chat «¿Dudas?» **sin IA**: responde solo con los textos de la página.
- Embudo y Solicitudes de la venta web: sin contratos del equipo, sin PRUEBA-… ni visitas desde localhost.
- Si Flow no crea el enlace, queda anotado en el historial.
- Anexos del correo final cargados en `ov_anexo`: Recepción final, Primitivo VSV Provi, Primitivo Simple Pyme y VSV, Dominio Vigente Ene 26 (no van a git).
- Píxel de Meta (`src/lib/metaPixel.js`, otra sesión): solo en la página de la oficina virtual; PageView, InitiateCheckout y Purchase por `/meta-compra.html` (sin mandar el token).

### Pruebas
ov-base 123, ov-flujo 88, ov-chat 65, ov-firma-robot 63, ov-modulo 50, ov-contratos-equipo 48, ov-crm 40, ov-planes 40, ov-pantallas 30, ov-firma-posicion 20, ov-renovacion 16. Las suites con base abren una transacción que bloquea `ov_solicitud`: correrlas de a una (`--test-force-exit` en las que no usan `describe` asíncrono).

### Pendientes
- Prueba real de punta a punta por Matías (producción en modo real; nada simulado).
- Robot de MiGrup: el 14-11 MiGrup respondió OK pero el documento no apareció en el listado; no reenviar.
- Bot de WhatsApp sigue en $70.000 + IVA (decisión: la campaña va por la landing).
- Validar razón social escrita como RUT y teléfonos no chilenos.
- Avisos por campana/tarea de vencimientos de clientes antiguos.

## 9. Seguimiento por correo y WhatsApp (17-12-2026)

Pedido de Felipe: «si el cliente no genera la compra le mandamos un WhatsApp y un correo cada 2 días; si es por WhatsApp, la IA debería generar la venta». Medido ese día: ~720 visitas desde el 10-11, 8 llegaron a pagar y 1 compró; ninguna automatización de seguimiento estaba prendida.

- **Nombre y WhatsApp al contratar.** La página de pago pide nombre, correo y WhatsApp, los tres obligatorios en la página; nombre y WhatsApp son opcionales en la API. Quedan en `ov_solicitud.rep_nombre` y `rep_telefono` (sin migración) mientras no pague, y rellenan el formulario de datos, donde el cliente los puede corregir.
- **Botón de WhatsApp** flotante en todas las páginas públicas de la oficina virtual, y «¿Dudas? Escríbenos por WhatsApp» junto al pago. Lleva al WhatsApp de la empresa, +56 9 2013 4015 (o a `OV_WHATSAPP_VENTAS` si está), con el mensaje «Hola, vengo de la página de la oficina virtual…» ya escrito. Ese número no está conectado al sistema: ahí contesta una persona, no la IA. Los mensajes de seguimiento salen de la sesión `OV_SEGUIMIENTO_SESION` / `OV_ALERTA_SESION` (hoy «mati personal») y ahí sí contesta la IA. Si se conecta el número de la empresa como sesión, basta con poner su id en `OV_SEGUIMIENTO_SESION` para que todo salga y se conteste desde ahí.
- **Automatización «Seguimiento de la oficina virtual por correo y WhatsApp»** (`ov_seguimiento`, en Correos → Automatizaciones, parte APAGADA): correo y WhatsApp a las 2 horas y después cada 2 días, **máximo 3 veces**, de lunes a viernes de 9 a 18 (horario del motor de automatizaciones). Incluye a quienes quedaron sin pagar en los últimos 14 días. Se corta si pagó, si abrió otra solicitud con el mismo correo o WhatsApp, o si respondió por WhatsApp. La invitación manual «Invitar a terminar» cuenta como uno de los 3. Cada envío queda en el historial («Seguimiento automático N de 3: …»). Reemplaza a «Invitar a terminar»: no prender las dos.
- **La IA atiende a los de la página.** En un número con la IA apagada (el personal de Matías), el bot contesta SOLO si quien escribe dejó ese WhatsApp en una solicitud web sin pagar de los últimos 30 días, o si escribió en ese chat el mensaje del botón. A nadie más. Apagar la IA en ese chat se respeta. La IA recibe el precio de la página ($45.000 + IVA anual, no los $70.000 del tarifario del bot) y el enlace de SU solicitud. Si pide pagar, el bot manda ese enlace en vez de armar otro cobro de Flow; si quiere transferencia, pasa a una persona.

- **Páginas rehechas.** «Contrata tu oficina virtual» ya no ofrece servicios extra («¿Necesitas algo más para tu empresa?»): solo plazo, resumen, correo y WhatsApp. En el celular el pago va justo después del plazo. La portada tiene planes lado a lado (el de menor precio por año marcado «Mejor precio»), qué incluye y qué no, cómo funciona, preguntas frecuentes y botones de WhatsApp arriba, junto a las preguntas y al cierre.

Archivos: `src/lib/ovSeguimiento.js` (reglas puras), `src/services/ov/seguimiento.js` (envío y quién viene de la página), `correoSeguimiento` en `src/services/ov/correos.js`, la puerta de la IA en `whatsappBot.js`. Pruebas: `qa/casos/ov-seguimiento.test.mjs` (15, sin base ni red). Las consultas se validaron contra el esquema real en una transacción de solo lectura.
