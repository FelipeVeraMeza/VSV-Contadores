# Prompt · Módulo «Oficina Virtual» (venta online) · 20-10-2026 (revisión de QA, 20-10 noche)

Copiar todo lo que está debajo de la línea y pegarlo como primer mensaje de una sesión nueva.

> **20-10-2026, noche: el módulo YA ESTÁ CONSTRUIDO.** Estado, pendientes y pruebas en `docs/oficina-virtual.md`. Este prompt queda como especificación de referencia.

---

Eres el desarrollador a cargo del módulo **«Oficina Virtual»** del CRM «Simple Pyme / VSV Contadores». El repo está en `C:\Users\felip\OneDrive\Documentos\VS\VSV-Contadores`. Respondes siempre en español, con tildes, de forma directa y breve. El usuario es Felipe (desarrollador). El cliente que pide el proyecto es **Matías Olivos** (Simple Pyme, representante legal de VOLLAIRE & OLIVOS SIMPLE PYME LTDA).

## 0. El objetivo, en una línea

**Vender la oficina virtual anual por internet, de punta a punta:** anuncio → landing → pago con Flow → datos del cliente → borrador del contrato → aceptación → firma en MiGrup → correo con el contrato firmado y los anexos. «Solo haremos una cosa: vender oficina virtual. Nada más que eso» (Matías, 19-10-2026). Creación de empresas, patente y contabilidad vienen DESPUÉS, no ahora.

## 1. Reglas que NO se negocian

1. **NO hacer commits ni push.** Felipe maneja git. Nunca poner «Co-Authored-By: Claude».
2. **NO levantar el backend.** Dos instancias de WhatsApp se botan con error 440. `vite build` y `vite preview` sí se pueden usar.
3. **No modificar datos de la base por tu cuenta.**
   - Las migraciones se escriben con su `ROLLBACK_…sql`, y las aplica Felipe con `node src/DatabaseThings/migrations/aplicar_migracion.mjs <archivo>`.
   - Para probar una migración sin dejar rastro: `BEGIN; <migración>; <consultas de prueba>; ROLLBACK;`.
   - Las lecturas van dentro de `BEGIN READ ONLY … ROLLBACK`.
4. **SQL dentro de template literals:** nunca backticks adentro. Después de cada cambio:
   - `node --check` en el archivo;
   - `PREPARE` de cada consulta nueva o tocada contra la base.
5. **Archivos:** en bash, el heredoc se come las barras invertidas y `sed -i` cambia los saltos de línea a LF. Escribe archivos con Write y edita con Edit o Python (`io.open(..., newline='')`).
6. **Bugs visuales:** los mides tú con `vite preview` + Puppeteer, interceptando TODA llamada a la API (que nada salga a producción), en escritorio y en celular (390 px), sin scroll horizontal.
7. **Pruebas:** cada mejora lleva **50 casos de prueba a favor y en contra** (`node:test`, en `qa/casos/*.test.mjs`), y se corren. Las que llaman a `127.0.0.1:4000` fallan con ECONNREFUSED porque el backend está apagado; es esperado.
8. **Estilo:** interfaces densas y alineadas, estilo Asana/Jira. Nada en mayúsculas-negrita-itálica, ni palabras como «búnker» o «purgar». Reutiliza `src/components/admin/AdminUI.jsx` (`BTN`, `inputCls`, `PanelLateral`, `Campo`, `Seccion`, `Interruptor`, `Chip`, `Estado`).
9. **Secretos:** nunca en el código ni bajo el prefijo `VITE_`. Solo en el `.env` (que está en .gitignore) o en variables de Railway. La clave de MiGrup que Matías mandó por WhatsApp NO se escribe en ningún archivo.
10. **Comentarios del código** en español, explicando el porqué, con la fecha y el caso real que lo motivó (es el estilo del repo).
11. **Permisos:** si un permiso es denegado, no busques otra vía. Avisa a Felipe con el comando exacto y sigue con lo demás.
12. **Trabajo de otra sesión:** antes de empezar, corre `git status`. Si hay cambios sin commit que no son tuyos, no los toques y avísale a Felipe. (Al 20-10, después del commit `08e8ee9`, el árbol estaba limpio.) En `server.js` solo se permiten agregados mínimos: montar rutas y arrancar barridos.
13. **«Termina todo lo que te he dicho y recién ahí para»:** no cierres el turno con tareas a medias.
14. **Rol:** además de construir, eres el **jefe de proyecto y QA** del módulo.
    - Al cerrar cada fase, entregas un estado corto: qué quedó, qué RF avanzó, qué pruebas corrieron (con números) y qué bloquea.
    - Nada se da por terminado sin su prueba. Si una regla de este documento choca con otra, o con el código, lo dices; no eliges en silencio.

## 2. Stack y cómo correr cosas

- **Backend:** Node + Express (`src/server.js`).
  - Fija `TZ=America/Santiago`.
  - Para «hoy» se usa `hoyChile()`; existen también `sumarDias()` y `instanteChile()` (`src/lib/hoyChile.js`).
- **Frontend:** React + Vite.
  - El alias `@` apunta a `src`.
  - Llama al backend con `fetchWithAuth`, que manda `x-session-id`.
  - Las respuestas pasan por `mapperToCamel`.
  - Las rutas públicas (sin sesión) están en `src/routes/App.jsx`: `/pago`, `/baja`.
- **Base de datos:** Postgres en Supabase.
  - Conexión: `import { pool } from 'src/database/db.js'`. Corre desde la raíz del repo, porque lee el `.env`.
  - `schema_master.sql` está desactualizado: verifica siempre contra la base.
- **Build:** `npx vite build --outDir <carpeta temporal> --emptyOutDir`.
- **Piezas existentes que se reutilizan (no reinventar):**
  - **Flow:** `src/services/flow/flowApi.js` y `pagosFlow.js`.
    - `crearEnlace()`, `confirmarPorToken()`, `registrarDesdeFlow()` y la bandeja de conciliación.
    - **Ojo:**
      - `pago_flow.origen` tiene un CHECK con `('cobro','whatsapp','manual','historico')`;
      - `VIGENCIA_SEG` no conoce otros orígenes;
      - `urlRetorno()` es fija (`/api/flow/retorno` → `/pago` del frontend);
      - el controlador `retorno` (`src/controllers/flow.controllers.js`) redirige a `pf.FRONT`, que es `FRONTEND_URL` (vsv-contadores.vercel.app), NO a simple-pyme.cl; los efectos del pago se disparan en `efectosDePago(pago)`, y ahí se engancha el paso del expediente a `pagada`;
      - `registrarDesdeFlow` hace `ON CONFLICT (commerce_order) DO UPDATE`: la confirmación de Flow puede llegar dos veces (webhook + retorno + sincronización). El paso a `pagada` tiene que ser idempotente;
      - el monto mínimo de Flow es $350.
  - **CORS:** `src/config/security.js` solo deja pasar `FRONTEND_URL`, localhost y `vsv-contadores*.vercel.app`. **Desde simple-pyme.cl, todas las llamadas a la API fallarían.** Agrega el origen público (`OV_URL_PUBLICA`, con y sin `www`) sin abrir más.
  - **Días hábiles:** `diaHabil()` en `src/lib/declaraciones.js` y `feriados()` en `src/utils/declaracionesComun.js` (para el plazo de 10 días hábiles de la devolución).
  - **Montos en palabras:** `src/lib/numeroALetras.js`.
  - **Notas de crédito:** el sistema lee las NC (DTE 61, ver `cobros.controllers.js`). Verifica si el robot de emisión puede emitirlas antes de suponer que sí.
  - **Correo:** `src/utils/mailer.js` → `enviarCorreo({ to, subject, html, attachments, replyTo, from, bcc })` (Resend).
  - **PDF:** `pdfkit` está instalado. Úsalo para el contrato: es determinista (mismo contenido = mismo hash) y no levanta Chromium.
  - **RUT:** `src/lib/rut.js` (`cleanRut`, `validateRut`, `formatRut`).
  - **IA del bot:** `src/services/whatsapp/ia.js` (Gemini / Groq) y el conocimiento en `src/services/whatsapp/conocimiento.js`.
    - **Ojo:** `construirConocimiento` usa la base de `conocimiento.js` SOLO si `whatsapp_conocimiento` tiene 0 filas. No escribas en esa tabla sin arreglar eso antes.
  - **Bitácora:** `src/utils/bitacora.js` (`registrar`, `registrarComo`).
  - **Alcance:** `src/utils/scope.js` (`empresaPermitida`, `empresasVisibles`).
  - **Tareas:** la tabla `tarea`, para los tickets internos (ver cómo las crea `crm.controllers.js`).
  - **Cobro del Mes:**
    - `src/lib/periodicidades.js` (`planTocaEnMes`) y `src/utils/planPeriodico.js`.
    - **Trampa:** si la empresa tiene `precio_mensual` (honorario propio), `planTocaEnMes` cobra ese honorario TODOS los meses, aunque el plan sea anual.

## 3. Decisiones de Matías (19 y 20-10-2026) · mandan sobre el documento de requerimientos

| Tema | Decisión |
|---|---|
| Alcance | Solo la oficina virtual anual. Sin carro, sin servicios adicionales, sin patente, sin creación de empresas. |
| Precio | **$45.000 + IVA por 12 meses = $53.550**, para siempre, también al renovar. La «promo hasta el 31-12-2026» del documento YA NO CORRE: no anunciar una fecha límite. La equivalencia mensual ($3.750 + IVA) es solo una referencia; no es un pago mensual. |
| Clientes actuales de oficina virtual | **Conservan su precio** (JESÚSTEAMA y SYMMES a $70.000 anual, CAREGIVER a $10.000 al mes). NO cambiar el plan «OFICINA VIRTUAL» del catálogo, que está en $70.000: la venta nueva usa su propio plan. |
| Orden del flujo | **1 información → 2 pago (Flow) → 3 toma de datos → 4 borrador → 5 firma en MiGrup → 6 correo con el contrato. FIN.** El pago va ANTES de los datos. Flow necesita un correo, así que el paso 2 empieza pidiendo el correo, igual que oficinavirtual.cl («1. Mail → 2. Datos → 3. Pago»). |
| Vigencia | Empieza **el día en que se hace el contrato** (la fecha del documento) y dura 12 meses: el último día es el inicio + 12 meses − 1 día. |
| Quién contrata | **Cualquier persona o empresa.** Sin filtro de giro «de servicios». **Persona natural (20-10, 18:41):** el contrato es directamente entre Simple Pyme y esa persona: «Juan Pérez, RUT …, con domicilio en…», SIN «representada legalmente por» («Juan Pérez no puede representar a Juan Pérez, es Juan Pérez»). En el formulario, para una persona natural, no se pide representante aparte: el nombre y el RUT son los de la persona. |
| Formulario | Primero, **¿empresa o persona natural?** Si es una persona natural, además: **¿tiene inicio de actividades en 1ª categoría, en 2ª o no tiene?** (define el documento tributario). Después, los 7 datos del documento **+ giro + código de actividad SII**. El domicilio es **dirección + comuna**; la región se deduce de la comuna. Además: **¿empresa nueva o traslado?** Si es nueva, su domicilio será Padre Mariano 103 of. 201; si es un traslado, se pide su domicilio actual. Es un dato informativo para Simple Pyme. |
| Domicilio en el contrato (comparecencia) | **Donde VIVE el representante legal. Nunca Padre Mariano 103** (si hay un embargo, tienen que ir a su casa). Valídalo y recházalo si es la oficina virtual. |
| Cláusula 17ª (poder de patente) | **Fuera.** Se saca la frase de la 5ª que la nombra, y la 18ª pasa a ser la 17ª. |
| Cláusula 3ª | Ya corregida: «$45.000 (cuarenta y cinco mil pesos) más IVA… total $53.550». |
| Firma | Siempre firma **Matías** por Simple Pyme, y el cliente. El orden da igual. En MiGrup, la firma de Simple Pyme es gratis y la del cliente cuesta unos $6.000, **incluidos** en el precio. |
| MiGrup | Matías dio acceso (usuario = su RUT; la clave llegó por WhatsApp). No sabe qué plan tiene. **Revisar si hay API**, sin guardar la clave. Si no hay, se trabaja en **modo guiado**: el sistema prepara el PDF, una persona lo sube a MiGrup, sube el firmado al sistema y ahí sale el correo. |
| Anexos del correo final | «Dominio Vigente Ene 26.pdf» (certificado del Conservador; sirve aunque sea de enero) y «recepción final.pdf» (escaneado, 4 páginas). Están en `C:\Users\felip\Downloads`. **No van a git:** traen nombres y cédulas de los dueños del inmueble. Se suben desde el módulo y se guardan en la base. |
| Devolución | Si paga y no firma, se le devuelve el dinero **solo si lo solicita**. Plazo: **10 días hábiles**. Se crea un **ticket** (tarea) y se le pide su **cuenta bancaria** (banco, tipo de cuenta, número, titular, RUT del titular). La devolución la hace Simple Pyme a mano en Flow o por transferencia. |
| Chatbot | **Solo en la web; no deriva a WhatsApp.** Si no sabe algo, responde algo como «estamos verificando los datos, te contactamos» y **le manda una alerta por WhatsApp a Matías**. Debe registrar las conversaciones. No promete espacios físicos ni la aprobación de la patente. Guía la firma sin pedir claves. |
| Dominio | **simple-pyme.cl.** Hay logo (el «Simple Pyme» verde y gris, y el de «Oficinas Tributarias Simple Pyme» del encabezado del contrato). No hay fotos de la oficina; llegan la semana siguiente. Mientras tanto, la landing va con el mapa. |
| Referencia de la competencia | oficinavirtual.cl (video del 20-10): tiene ficha por oficina con metro, oficina del SII que corresponde, mapa y preguntas frecuentes, y un checkout «Mail → Datos → Pago». Su plan equivalente cuesta **$59.500** con IVA; el nuestro, **$53.550**. Úsalo como argumento de venta. NO copiar: renovación automática (nuestro contrato la prohíbe en la 7ª), varios planes, carro ni servicios adicionales. |

**Decisiones de detalle (todas resueltas al 20-10-2026, 18:53):**
1. Persona natural en el contrato → ver «Quién contrata».
2. Alerta del chatbot (20-10, 18:42): Matías quiere que llegue por WhatsApp. Propuso mandarla desde el número de Simple Pyme (**+56 9 2013 4015**) a ese mismo número, o, si es complicado, a su número personal (**+56 9 6365 6735**).
   - **Ojo:** un mensaje a uno mismo (chat «Tú») NO genera notificación. El número de origen y el de destino tienen que ser distintos.
   - Al 20-10, el número de Simple Pyme NO está conectado como sesión de WhatsApp en el sistema; las sesiones conectadas son las del número personal.
   - *Cómo queda:* las variables `OV_ALERTA_SESION` (la sesión que envía) y `OV_ALERTA_WHATSAPP` (el número que recibe). Mientras tanto, la alerta sale de la sesión personal conectada y llega a +56 9 2013 4015. Si Matías conecta el número de Simple Pyme, se invierte: sale de Simple Pyme y llega al personal.
   - Además: una notificación interna y una tarea para Matías, por si WhatsApp está caído.
3. Documento tributario (20-10, 18:44–18:53): **la emite el sistema solo, y solo si el cliente tiene RUT de empresa; si no, no se emite factura.**
   - Como el pago va antes que los datos, se emite **después del paso 3**, cuando ya están la razón social, el RUT y el giro, y no en el instante del pago.
   - **Momento exacto: al ACEPTAR el contrato** (paso 4), no en el primer guardado del formulario. *Ajuste de QA del 20-10, pendiente de confirmar con Matías:* en el paso 4 el cliente todavía puede «Corregir datos». Si la factura sale en el primer guardado y después corrige el RUT o la razón social, queda una factura mal emitida que exige una nota de crédito. Al aceptar, los datos quedan congelados, así que se respeta su motivo («al pagar todavía no está el RUT») sin ese riesgo. Si Matías insiste en el primer guardado, se bloquea la corrección del RUT y de la razón social una vez emitida la factura.
   - **Idempotencia:** un expediente emite como máximo UNA factura. Reintentar, recargar o aceptar dos veces no emite otra; el control es por `doc_estado`, bajo `SELECT … FOR UPDATE`.
   - **Devolución con factura ya emitida:** queda una tarea «Emitir nota de crédito» por el folio (o se emite con el robot, si lo soporta). Nunca se devuelve el dinero dejando la factura viva.
   - Usa el robot de facturación existente con la cuenta del SII del sistema (`organizacionDelSistema`, ver `dte.controllers.js` / Cobro del Mes): la factura afecta por $45.000 neto. El folio queda en el expediente y en el cobro del CRM.
   - Si el robot falla, el expediente sigue su curso y queda una tarea «Emitir factura» con los datos.
   - **Persona natural (20-10, 18:48):** depende de su inicio de actividades.
     - **Primera categoría:** SÍ se le factura.
     - **Segunda categoría o sin inicio de actividades:** NO se le factura.
     - El formulario de persona natural pregunta «¿Tienes inicio de actividades?»: *Sí, en primera categoría (empresa / comercio) · Sí, en segunda categoría (boleta de honorarios) · No*. Guárdalo en `ov_solicitud.categoria_sii` y no lo deduzcas del código de actividad.
     - Regla: se factura si `tipo_cliente = 'empresa'` O `categoria_sii = 'primera'`.
   - **Boleta (20-10, 18:53):** solo a las **personas naturales de segunda categoría**. A una persona **sin inicio de actividades** no se le emite nada ahora: «después podemos emitirle factura cuando tenga RUT de empresa». Deja una tarea o recordatorio en su expediente para facturarle cuando lo informe.
   - **Ojo, la boleta:** el sistema emite facturas (33 y 34) y boletas de **honorarios** (`emitirBoletaHonorarios`), pero NO boletas electrónicas de venta (tipo 39), que es lo que corresponde a V&O como empresa vendedora. En la etapa 1, para segunda categoría, se deja una tarea «Emitir boleta» para Matías con los datos listos. El robot de la boleta 39 es un trabajo aparte: proponlo y no lo construyas sin el visto bueno de Felipe.
   - **Tabla final del documento tributario:**

     | Cliente | Documento | Cuándo |
     |---|---|---|
     | Empresa (cualquier tipo societario) | Factura, automática | Al aceptar el contrato (datos congelados) |
     | Persona natural, 1ª categoría | Factura, automática | Al aceptar el contrato (datos congelados) |
     | Persona natural, 2ª categoría | Boleta: tarea manual en la etapa 1 | Al aceptar el contrato |
     | Persona natural sin inicio de actividades | Nada por ahora; factura cuando tenga RUT de empresa | Recordatorio en el expediente |

## 4. El contrato (plantilla)

- **Fuente:** `C:\Users\felip\Downloads\BORRADOR_ CONTRATO_Oficinas_Tributaria_Comercial.docx` (20-10-2026, 13:57).
  - El texto se extrae con Python (`zipfile` + `word/document.xml`).
  - El logo del encabezado está en `word/media/image1.png`.
  - Si Matías manda una versión más nueva al Drive, esa manda.
- **Dónde queda:** pásalo a `src/lib/ovContrato.js` como **plantilla estructurada**: título, comparecencia, cláusulas (número, título, párrafos) y firmas. Las variables van con nombre, y la versión va con fecha (por ejemplo `OV-2026-10-20`). El PDF se arma con pdfkit, con el logo en el encabezado y el pie «SIMPLE PYME · {RAZÓN SOCIAL} | Página N de M».
- **Variables:**
  - `razonSocial`, `rutEmpresa`;
  - `repNombre`, `repRut`, `repDireccion`, `repComuna`, `repRegion`, `repCorreo`, `repTelefono`;
  - `giro`, `codigoActividad`;
  - `fechaContrato`, `inicioVigencia`, `finVigencia`;
  - `tipoCliente` (empresa | persona).
- **Correcciones obligatorias al pasarla:**
  1. Quitar la cláusula 17ª entera y la frase de la 5ª «El poder de la cláusula décimo séptima no incorpora tales gestiones al precio anual». Renumerar: la 18ª pasa a ser la 17ª.
  2. En la comparecencia, cambiar «CALLE Y NUMERO DE LA EMPRESA» por el domicilio del representante.
  3. Cambiar «don(ña)» por una redacción neutra («representada legalmente por NOMBRE»), y «de la representante» (9ª) por «del representante».
  4. Encabezado: la segunda línea es la razón social del cliente.
  5. Placeholders inconsistentes («RAZON SOCIAL», «RAZÓN SOCIAL EMPRESA», «RUT RUT EMPRESA», «xxxxxx@gmail.com» en la 11ª): todos pasan a ser variables.
  6. Fechas en palabras con el formato del contrato, por ejemplo «20 de octubre de 2026».
  7. Variante para persona natural: «NOMBRE, RUT …, con domicilio en DIRECCIÓN, comuna de COMUNA, Región REGIÓN, correo … y teléfono …», sin la frase de representación. En la firma del cliente va solo su nombre y su RUT (sin «Por RAZÓN SOCIAL»). La 8ª, la 9ª y la 11ª usan su nombre donde dice razón social.
- **El contrato no se redacta ni se cambia por cuenta propia.** Si algo no cuadra, se pregunta. La plantilla queda versionada: un cambio de texto = una versión nueva, y los contratos viejos conservan la suya.

## 5. Modelo de datos (una migración + su ROLLBACK)

`src/DatabaseThings/migrations/AAAA-MM-DD_oficina_virtual_venta.sql`:

- **`ov_solicitud`:** el expediente.
  - **Identificación:**
    - `id` uuid;
    - `codigo` legible y único (por ejemplo `OV-2026-0001`), sacado de una SEQUENCE y no de un `MAX()+1`, que se duplica con dos pagos simultáneos;
    - `token_hash`: el cliente recibe un token aleatorio de 32 bytes (`crypto.randomBytes`), que es su acceso y nunca el id. En la base solo se guarda el **sha256 del token**, con un índice único, y se busca por ese hash. Así, una filtración de la base no entrega los accesos;
    - `organizacion_id`;
    - `estado`, con un CHECK.
  - **Paso 2:** `correo`, `pago_flow_id`, `monto`, `pagado_at`.
  - **Paso 3:**
    - `tipo_cliente`, `razon_social`, `rut_empresa`;
    - `rep_nombre`, `rep_rut`, `rep_direccion`, `rep_comuna`, `rep_region`, `rep_correo`, `rep_telefono`;
    - `giro`, `codigo_actividad`;
    - `situacion` (nueva | traslado), `domicilio_actual`.
    - `categoria_sii` (primera | segunda | sin_inicio; solo para persona natural).
    - Los RUT van cifrados más un hash, como en el resto del sistema.
  - **Documento tributario:** `doc_tipo` (factura | boleta | ninguno), `doc_estado` (pendiente | emitido | tarea_manual | error), `doc_folio`, `doc_emitido_at`, `doc_error`.
  - **Origen:** `utm` jsonb (`utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content`, `gclid`, `fbclid`, `gad_source`, `referrer`, `landing_url`).
  - **Contrato:**
    - `contrato_version`, `fecha_contrato`, `inicio_vigencia`, `fin_vigencia`;
    - `aceptado_at`, `aceptado_ip`, `aceptado_ua`.
  - **Firma y entrega:**
    - `migrup_estado`, `migrup_enviado_at`, `firmado_at`;
    - `correo_entregado_at`, `correo_resultado`.
  - **Devolución:** `devolucion_solicitada_at`, `devolucion_datos` (cifrados), `devolucion_hecha_at`.
  - **Vínculo con el CRM:** `empresa_id`, `persona_id`, `tarea_id`.
  - **Fechas:** `created_at`, `updated_at`.
- **`ov_evento`:** historial de estados (de, a, detalle, quién, cuándo). La trazabilidad que piden los requerimientos.
- **`ov_documento`:** cada PDF (borrador, aceptado, firmado), con su versión, `sha256`, `contenido bytea` y fecha. **El aceptado y el firmado son inmutables:** no se reemplazan; si hay otro, es una versión nueva.
- **`ov_anexo`:** los PDF anexos, subidos desde el módulo (nombre, `contenido bytea`, activo, orden).
- **`ov_contenido`:** textos editables de la landing y del chatbot (clave → valor jsonb): precio, encabezado, prestaciones, exclusiones, preguntas frecuentes, respuestas del chatbot.
- **`ov_chat`** y **`ov_chat_mensaje`:** conversaciones del chatbot web (sesión anónima, `solicitud_id` si existe) y la marca «sin respuesta», para mejorar las preguntas frecuentes.
- **`pago_flow`:** agregar el origen `'oficina_virtual'` al CHECK de `origen`.
- **Plan nuevo en el catálogo:** «OFICINA VIRTUAL ONLINE» (o el nombre que diga Matías), con `precio_base` 45000 y periodicidad `anual`, en la organización de V&O. No tocar el plan «OFICINA VIRTUAL» de $70.000.

**Estados:**

```
iniciada → pago_pendiente → pagada → datos_completos → borrador_generado → aceptada
         → en_firma (enviada a MiGrup) → firmada → entregada
```

Excepcionales: `pago_rechazado`, `devolucion_solicitada`, `devuelta`, `rechazada` (por Simple Pyme, con motivo), `error`.

**Transiciones permitidas** (la tabla vive en `ovSolicitud.js` y es la misma que prueban los tests; todo lo que no está aquí se rechaza):

| Desde | Hacia |
|---|---|
| `iniciada` | `pago_pendiente` |
| `pago_pendiente` | `pagada`, `pago_rechazado` |
| `pago_rechazado` | `pago_pendiente` (reintento, mismo expediente) |
| `pagada` | `datos_completos`, `devolucion_solicitada` |
| `datos_completos` | `borrador_generado`, `devolucion_solicitada` |
| `borrador_generado` | `borrador_generado` (corrige o regenera), `aceptada`, `devolucion_solicitada` |
| `aceptada` | `en_firma`, `devolucion_solicitada` |
| `en_firma` | `firmada`, `devolucion_solicitada` |
| `firmada` | `entregada`, `error` |
| `error` | `entregada` (reenvío correcto) |
| `devolucion_solicitada` | `devuelta` |
| cualquiera antes de `firmada` | `rechazada` (Simple Pyme, con motivo) |

Cada cambio de estado pasa por UNA función que valida la transición, toma el expediente con `SELECT … FOR UPDATE` y escribe `ov_evento` en la misma transacción. Un doble clic o un webhook repetido no generan dos eventos ni dos documentos.

- Si la devolución se pide en `en_firma`, queda además la tarea «Anular el documento en MiGrup».
- Expedientes en `iniciada` o `pago_pendiente` con más de 7 días: un barrido los marca vencidos (evento) y no los muestra en el embudo como activos.

## 6. Backend

**Públicas (sin sesión)**, en `src/routes/ovPublico.routes.js`:
- Llevan límite de peticiones (como `registroLimiter`), validación en el servidor y nunca devuelven datos de otro expediente.
- El token se compara en tiempo constante.

| Ruta | Qué hace |
|---|---|
| `GET /api/ov/publico/contenido` | Textos de la landing, precio, dirección y preguntas frecuentes. |
| `POST /api/ov/publico/solicitudes` `{ correo, utm }` | Crea el expediente y el enlace de Flow (`crearEnlace` con `origen 'oficina_virtual'`, monto 53.550 calculado en el servidor, retorno al flujo del expediente). Devuelve `{ token, urlPago }`. **Reutilización sin filtrar accesos:** si hay uno en `iniciada`, `pago_pendiente` o `pago_rechazado` con ese correo, se reutiliza: token nuevo y enlace de Flow nuevo si el anterior venció. Si hay uno en `pagada` o más allá, **NO se devuelve su token** (cualquiera que escriba ese correo entraría a los datos de otro). Se responde «Ya tienes una solicitud; te enviamos el enlace a tu correo» y el enlace va por correo. |
| `GET /api/ov/publico/solicitudes/:token` | Estado y paso actual. Devuelve solo lo que el cliente ya escribió. |
| `PUT /api/ov/publico/solicitudes/:token/datos` | Valida los datos, los guarda y genera el borrador (`ov_documento` tipo borrador; al corregir, el borrador nuevo reemplaza al vigente y el anterior queda en el historial). Solo en `pagada`, `datos_completos` o `borrador_generado`. Desde `aceptada`, los datos están congelados: se responde 409. |
| `GET /api/ov/publico/solicitudes/:token/contrato.pdf` | El borrador vigente (o el firmado, si ya está). |
| `POST /api/ov/publico/solicitudes/:token/aceptar` `{ sha256 }` | El cliente manda el sha256 del borrador que vio. Si no es el vigente, se rechaza: no se acepta un PDF distinto del que leyó. Si la fecha del borrador no es hoy (`hoyChile()`), lo regenera con la fecha de hoy y pide revisarlo otra vez. Si es de hoy, congela el PDF (sha256, IP, user agent), pasa a `aceptada`, emite el documento tributario (sección 3), deja la tarea de MiGrup, avisa a Matías y le manda al cliente un correo con los próximos pasos de la firma. |
| `POST /api/ov/publico/solicitudes/:token/devolucion` `{ banco, tipoCuenta, numero, titular, rutTitular }` | Solo entre `pagada` y `en_firma` (inclusive). Crea el ticket con vencimiento a 10 días hábiles (`diaHabil` + `feriados`), pasa a `devolucion_solicitada` y le avisa al cliente del plazo. |
| `POST /api/ov/publico/chat` `{ sesion, mensaje, token? }` | Chatbot con el conocimiento de la oficina virtual. Si no sabe, marca la conversación «sin respuesta» y dispara la alerta. **Una alerta por conversación como máximo**, y un tope global por hora, para que un curioso o un bot no le llenen el WhatsApp a Matías. |

**Flow:**
- El retorno del pago tiene que volver a `/oficina-virtual/solicitud/:token`. Agrega a `crearEnlace` un parámetro opcional para la URL de retorno, sin romper los usos actuales.
  - En el controlador `retorno`, si el `pago_flow` es de origen `oficina_virtual`, se redirige a `OV_URL_PUBLICA + /oficina-virtual/solicitud/:token` y no a `pf.FRONT/pago`. El token del cliente NO viaja en el `optional` de Flow: se resuelve desde el `pago_flow_id` del expediente, y el redirect lleva un token nuevo de un solo uso o el mismo que el cliente ya tiene en `sessionStorage`. Elige uno, justifícalo y pruébalo.
- Cuando `registrarDesdeFlow` o `confirmarPorToken` marquen pagado un `pago_flow` de origen `oficina_virtual` (vía `efectosDePago`), el expediente pasa a `pagada`, con el evento y el aviso. Es idempotente: una segunda confirmación no hace nada.
- **Correo tras el pago** (al correo del paso 2): «Recibimos tu pago», con el enlace para seguir con los datos. Si el cliente cierra la pestaña, ese correo es su única forma de volver.
- Con la bandeja de conciliación:
  - el pago aparece en «Pagos por aprobar» igual que los demás;
  - por defecto, estos pagos quedan como **«venta nueva verificada»** al pasar a `pagada`, porque no tienen factura previa. Avísale a Felipe que tomaste ese camino.
- Agrega `oficina_virtual` a `VIGENCIA_SEG` (sugerido: 1 día).

**Privadas (sesión + módulo):**

| Ruta | Qué hace |
|---|---|
| `GET /api/ov/solicitudes` | Lista con filtros (estado, fecha, campaña, búsqueda), conteos por estado y embudo por UTM. |
| `GET /api/ov/solicitudes/:id` | Detalle con sus eventos, documentos y pagos. |
| `POST /:id/migrup-enviado` | Marca el expediente como enviado a MiGrup. |
| `POST /:id/firmado` | Sube el PDF firmado (base64, máximo 10 MB, solo PDF). Lo guarda inmutable, pasa a `firmada` y **envía el correo final automáticamente** (contrato firmado + anexos activos); queda `entregada` o `error`, con el resultado del envío. |
| `POST /:id/reenviar-correo` | Reenvía el correo final sin crear otro contrato. |
| `POST /:id/rechazar` `{ motivo }` | Rechaza el expediente. |
| `POST /:id/devolucion-hecha` | Marca la devolución como hecha. |
| `POST /:id/dar-de-alta` | Pasa al cliente al CRM (sección 8). |
| `GET/PUT /api/ov/contenido` | Lee y edita los textos de la landing y del chatbot. |
| `GET/POST/DELETE /api/ov/anexos` | Gestiona los anexos. |
| `GET /api/ov/chats` | Conversaciones del chatbot, con filtro «sin respuesta». |
| `GET /api/ov/documentos/:id.pdf` | Descarga un documento del expediente. |

**Correo final:**
- Asunto: «Tu contrato de oficina virtual Simple Pyme está firmado».
- Va al correo del representante y lleva:
  - la dirección contratada;
  - las fechas de inicio y término;
  - el canal de soporte;
  - el PDF firmado y los anexos adjuntos.
- **Nunca se envía un borrador ni un documento firmado a medias como si fuera el definitivo.**

**Comunas:** `src/lib/comunasChile.js` con las **346 comunas** y su región. Debe tener una prueba que cuente 346 y 16 regiones, y que verifique casos conocidos (Providencia → Metropolitana, Valparaíso → Valparaíso, Puerto Montt → Los Lagos). La búsqueda ignora tildes y mayúsculas.

**Validaciones (en el servidor y en la pantalla, la misma lógica en `src/lib/ovSolicitud.js`):**
- **Correo:** formato válido.
- **RUT de la empresa y del representante:** dígito verificador. Para una persona natural pueden ser el mismo.
- **Teléfono:** +56 por defecto, entre 8 y 12 dígitos.
- **Comuna:** tiene que existir en la lista.
- **Dirección del representante:** obligatoria, y **no puede ser Padre Mariano 103** (ignorando mayúsculas, tildes, puntos y «of./oficina»).
- **Giro:** obligatorio.
- **Código de actividad:** 6 dígitos (formato del SII).
- **Situación:** nueva o traslado; si es traslado, el domicilio actual es obligatorio.

## 7. Frontend

**Público** (rutas públicas en `App.jsx`, sin `MainPage`):
- `/oficina-virtual` (landing):
  - encabezado «Oficina virtual en Providencia · $45.000 + IVA al año»;
  - subtítulo con la equivalencia mensual;
  - las 3 prestaciones: domicilio tributario ante el SII, recepción de correspondencia y dirección para *solicitar* la patente de Providencia (sin prometer la tramitación);
  - dirección con un mapa embebido;
  - bloque de exclusiones;
  - preguntas frecuentes;
  - comparación de precio contra el mercado (sin nombrar a la competencia, salvo que Matías lo autorice);
  - una sola llamada a la acción: «Contratar ahora»;
  - captura de UTM, `gclid`, `fbclid` y `gad_source` al entrar (se guardan en `sessionStorage`);
  - el chatbot flotante.

  Todo el contenido sale de `ov_contenido`, para que sea editable.
- `/oficina-virtual/contratar` → paso 2 (correo → «Pagar $53.550 con Flow»). Un indicador de pasos arriba: **Pago → Datos → Contrato → Firma**.
- `/oficina-virtual/solicitud/:token`: una sola página que muestra el paso según el estado.
  - **Pago:** pendiente, rechazado (con reintento) o confirmado.
  - **Formulario.**
  - **Borrador:** vista previa del PDF dentro de la página, con «Corregir datos» y «Aceptar contrato», además de la casilla «Leí y acepto».
  - **Firma:** instrucciones de MiGrup y estado; sin pedir claves.
  - **Entregado.**
  - **Devolución:** el enlace «¿No vas a continuar? Solicita tu devolución» aparece solo entre `pagada` y `en_firma`.

  Si se recarga la página, vuelve al paso correcto. El chatbot va visible en todos los pasos.
- **Diseño:** limpio y vendedor, pero sobrio. Colores del logo de Simple Pyme (verde #1fa34a y gris oscuro). Funciona en el celular primero. Nada de textos legales inventados.
- **Dominio:** hoy `/` redirige a `/dashboard` (`App.jsx`). Si `window.location.hostname` es simple-pyme.cl (o `www.`), `/` va a `/oficina-virtual`, y el CRM sigue igual en el dominio de Vercel. Los anuncios apuntan a `https://simple-pyme.cl/oficina-virtual?utm_…`.
- **Rutas públicas:** el bundle público no debe cargar el CRM. Usa `React.lazy` para las páginas de la oficina virtual y verifica en el build que la landing no arrastra `MainPage`.

**Interno:** módulo nuevo **«Oficina Virtual»** en el menú (`MainPage.jsx`, ruta `/oficina-virtual-admin` o la que encaje), con su bandera de módulo en `admin_modulos` si corresponde. Pestañas:
1. **Solicitudes:**
   - tabla densa con código, cliente, correo, campaña, estado, fecha y monto;
   - filtros, y conteos por estado arriba;
   - un panel lateral con el detalle: datos, línea de tiempo de eventos, documentos (descargar), pago (enlace a la bandeja de Bancos) y acciones según el estado. Las acciones son:
     - «Marcar enviado a MiGrup»;
     - «Subir PDF firmado»;
     - «Reenviar correo»;
     - «Rechazar»;
     - «Marcar devolución hecha»;
     - «Dar de alta en el CRM».
2. **Embudo:** visitas con UTM → iniciadas → pagadas → aceptadas → firmadas → entregadas, por campaña (Meta / Google) y por semana.
3. **Contenido de la landing:** editor de textos, precio, preguntas frecuentes y respuestas del chatbot.
4. **Anexos:** subir, ordenar y activar los PDF.
5. **Chatbot:** conversaciones, con un filtro «sin respuesta».

## 8. Alta en el CRM y cobro (cuidado con el Cobro del Mes)

- **«Dar de alta en el CRM»** (manual, desde el detalle de una solicitud entregada):
  - crea o liga la empresa (por hash del RUT) con el **plan nuevo de $45.000 anual**;
  - **SIN `precio_mensual`**, para no caer en la trampa del honorario propio (sección 2);
  - crea o liga a la persona del representante;
  - deja el pago de Flow como cobro `PAGADA` del período, para que el Cobro del Mes no vuelva a cobrar hasta dentro de 12 meses (`planTocaEnMes` mira los cobros de los N − 1 meses anteriores).
- **Verifica con pruebas** que una empresa dada de alta así NO aparece en el Cobro del Mes de los 11 meses siguientes.
- **El documento tributario** ya se emitió (o quedó como tarea) al aceptar el contrato, según la tabla de la sección 3. El cobro `PAGADA` que se crea al dar de alta lleva el folio de esa factura, si la hay. No se emite una segunda factura.

## 9. MiGrup

1. **Revisar la cuenta** con Felipe presente. Pídele que entre él, o que te autorice explícitamente: ¿qué plan es? ¿Tiene API (documentación, token, costos)?
2. **Si NO hay API:** modo guiado (sección 6). El sistema deja una tarea para Matías con el PDF aceptado listo para descargar, y la firma se marca a mano al subir el firmado.
3. **Si HAY API:** conector en `src/services/migrup/` con el token en una variable de entorno (`MIGRUP_*`). Envío del PDF, designación de los 2 firmantes, consulta del estado (por webhook o barrido periódico) y descarga del firmado y de las evidencias. **Nunca firmar en nombre de una persona.**
4. **Al terminar:** recuérdale a Felipe que le pida a Matías **cambiar la clave de MiGrup**, porque quedó escrita en WhatsApp.

## 10. Chatbot web

- **Motor:** reutiliza `ia.js` con un conocimiento PROPIO de la oficina virtual (desde `ov_contenido`), aparte del bot de ventas de WhatsApp.
- **Reglas fijas en el código, no en el prompt:**
  - el precio lo pone el sistema;
  - no promete espacios físicos, bodega, sala de reuniones ni la aprobación de la patente;
  - nunca pide claves;
  - ante una duda de firma, explica MiGrup.
- **Respuestas mínimas obligatorias** (sección 8 del documento de requerimientos): cuánto vale; dónde queda; si sirve para bodega; si incluye secretaria o sala; si sirve para la patente; cómo se firma; qué hacer si no llega el correo.
- **Cuando no sabe:**
  - responde «estamos verificando los datos, te contactamos»;
  - marca la conversación «sin respuesta»;
  - dispara la alerta por WhatsApp (decisión 2 de la sección 3).
- **Registro:** guarda todas las conversaciones (`ov_chat_mensaje`), con un límite de mensajes por sesión.

## 11. Requerimientos funcionales y criterios de aceptación

| # | Requerimiento | Se acepta cuando… |
|---|---|---|
| RF-01 | Una campaña lleva a la landing y conserva el origen | Un enlace con `utm_*`, `gclid` o `fbclid` queda guardado en la solicitud que se crea después, aunque el cliente navegue entre páginas |
| RF-02 | La landing muestra la oferta | Se ven $45.000 + IVA al año, la equivalencia de $3.750 + IVA al mes, la dirección completa con mapa, las 3 prestaciones, las exclusiones y las preguntas frecuentes, sin fecha límite de promoción |
| RF-03 | Contenido editable | Cambiar un texto en el módulo cambia la landing sin desplegar |
| RF-04 | Pago con Flow (paso 2) | Con un correo válido se genera el enlace por $53.550 (monto del servidor). Al pagar, el expediente pasa a `pagada`; si se rechaza, se puede reintentar sin duplicar el expediente |
| RF-05 | Formulario (paso 3) | Pide los 7 datos + giro + código SII + dirección y comuna del representante + nueva/traslado. Valida RUT, correo y teléfono; deduce la región; rechaza Padre Mariano 103 como domicilio del representante |
| RF-06 | Sin duplicados | Volver, corregir o recargar no crea otro expediente ni otro contrato |
| RF-07 | Borrador fiel | El PDF trae todos los datos, la fecha del contrato, el inicio y el término (12 meses), el precio de $45.000 / $53.550 y no tiene la cláusula de patente |
| RF-08 | Corregir y aceptar | El cliente puede corregir y regenerar. Al aceptar se guardan la fecha y hora, la IP, el user agent, la versión de la plantilla y el sha256 del PDF; ese PDF no cambia nunca más |
| RF-09 | Fecha coherente | Si acepta otro día que el del borrador, se regenera con la fecha nueva antes de congelarlo |
| RF-10 | Firma en MiGrup | Con API: se envía con los 2 firmantes y el estado se actualiza solo. Sin API: queda una tarea guiada y el estado se controla a mano. El cliente ve en qué etapa va, sin que se le pidan claves |
| RF-11 | Entrega solo con todas las firmas | El correo final sale únicamente desde `firmada`, con el PDF firmado y los anexos activos. Se puede reenviar sin crear otro contrato |
| RF-12 | Devolución | Entre `pagada` y `en_firma`, el cliente la solicita con su cuenta bancaria. Se crea un ticket con un plazo de 10 días hábiles y Simple Pyme la marca como hecha |
| RF-13 | Seguimiento interno | El módulo lista los expedientes con su campaña, versión del contrato, estado, eventos, documentos y resultado del correo |
| RF-14 | Embudo | Muestra las conversiones por etapa y por campaña |
| RF-15 | Chatbot | Responde las 7 preguntas mínimas, no promete lo que no se puede, registra las conversaciones y alerta cuando no sabe |
| RF-16 | Alta en el CRM | Crea o liga la empresa con el plan de $45.000 anual, sin honorario propio. El Cobro del Mes no la cobra durante los 11 meses siguientes |
| RF-17 | Seguridad | El token no se puede adivinar ni enumerar, y en la base solo está su hash; hay límite de peticiones; ningún correo ni token entrega el expediente de otro; los RUT y los datos bancarios van cifrados; no hay secretos en el código; los anexos no están en git; CORS solo agrega el dominio público |
| RF-18 | Documento tributario | Al aceptar el contrato: si es una empresa o una persona de 1ª categoría, se emite UNA factura automática por $45.000 neto, con el folio en el expediente; si es de 2ª categoría, queda una tarea «Emitir boleta»; si no tiene inicio de actividades, no se emite nada y queda un recordatorio. Si el robot falla, queda una tarea y el flujo sigue. Con una devolución, queda la nota de crédito pendiente |

## 12. Orden de trabajo (cada fase con su migración o código, sus pruebas, su build y su revisión visual)

1. **Base:** migración + ROLLBACK (probada dentro de `BEGIN … ROLLBACK`), `comunasChile.js`, `ovSolicitud.js` (validaciones y estados), `ovContrato.js` (plantilla + PDF con pdfkit).
   - Genera **dos PDF de ejemplo** con datos ficticios, uno de empresa y otro de persona natural. Déjalos en el scratchpad, dale a Felipe la ruta completa y compáralos tú, párrafo por párrafo, contra el .docx.
   - No te quedes esperando su respuesta: sigue con la fase 2. Un cambio de texto es solo una versión nueva de la plantilla.
2. **Backend público y privado** + el enganche con Flow + CORS + el documento tributario al aceptar (RF-18).
3. **Frontend público:** landing, pago, solicitud por pasos.
4. **Módulo interno:** solicitudes, embudo, contenido, anexos y chats.
5. **Chatbot web.**
6. **MiGrup:** modo guiado; la API, si existe.
7. **Alta en el CRM** + la prueba del Cobro del Mes.
8. **Documentación:** `docs/oficina-virtual.md` (cómo funciona, variables de entorno, cómo aplicar la migración, cómo cargar los anexos, cómo operar el modo guiado) y el estado vivo de los RF-01 a RF-18.

**Variables de entorno nuevas** (documéntalas; Felipe las carga en Railway):
- `OV_ORGANIZACION_ID` (o se usa `organizacionDelSistema()`);
- `OV_URL_PUBLICA` (por ejemplo `https://simple-pyme.cl`);
- `OV_ALERTA_SESION` y `OV_ALERTA_WHATSAPP` (la sesión que envía la alerta del chatbot y el número que la recibe; tienen que ser distintos);
- `MIGRUP_*`, si hay API.

## 13. QA: criterios de salida

**Mínimo de pruebas:** 50 casos (a favor y en contra) **por fase**, en `qa/casos/ov-*.test.mjs`. Además, cada RF tiene al menos una prueba que lo nombra en su título (`RF-07: …`), para armar la matriz del informe.

**Casos que no pueden faltar** (son los que rompen una venta real):

- **Estados:**
  - cada transición permitida pasa y cada una no permitida se rechaza (recorrer la tabla completa);
  - dos aceptaciones simultáneas dejan UN documento aceptado y UN evento.
- **Flow:**
  - la confirmación duplicada (webhook + retorno + sincronización) deja el expediente en `pagada` una sola vez;
  - un pago rechazado permite reintentar sin crear otro expediente;
  - el monto siempre es 53.550, aunque el cliente mande otro.
- **Accesos:**
  - con el token de A no se ve ni se toca B;
  - un token inexistente o mal formado responde lo mismo que uno vencido, sin revelar si existe;
  - pedir una solicitud con el correo de un expediente ya pagado NO devuelve su token.
- **Formulario:**
  - las variantes de Padre Mariano («Padre Mariano 103», «P. Mariano 103 of 201», «PADRE MARIANO N°103, oficina 201», con y sin tildes) se rechazan;
  - una dirección parecida pero distinta (Padre Mariano 1030) se acepta;
  - RUT con y sin puntos ni guion, y con K mayúscula y minúscula;
  - comuna con y sin tilde;
  - persona natural sin representante aparte.
- **Contrato:**
  - en el texto extraído del PDF no aparecen «décimo séptima» ni «poder», ni ningún placeholder sin reemplazar («RAZON SOCIAL», «xxxxxx», «CALLE Y NUMERO»);
  - el término es el inicio + 12 meses − 1 día, también desde el 29 de febrero y el 31 de enero;
  - el mismo contenido da el mismo sha256.
- **Documento tributario:**
  - hay un caso por cada fila de la tabla de la sección 3;
  - aceptar dos veces no emite dos facturas;
  - si el robot falla, queda una tarea y el estado sigue a `aceptada`.
- **Correo final:**
  - no sale desde ningún estado distinto de `firmada`;
  - el reenvío no crea otro documento.
- **Cobro del Mes:** la empresa dada de alta no aparece en ninguno de los 11 meses siguientes y sí aparece en el mes 13.
- **Visual (Puppeteer, 1366 px y 390 px, con la API interceptada):**
  - landing, cada paso de `/solicitud/:token` según el estado, y las 5 pestañas del módulo interno;
  - sin scroll horizontal, sin textos cortados y con el chatbot sin tapar el botón principal.
  - Las capturas van al scratchpad y se miran, no basta con que el script termine.

**Regresión:** corre la suite completa de `qa/casos` antes y después de tu trabajo y compara. Cualquier prueba que pasaba y ahora falla es un bloqueo, no una nota.

## 14. Informe final, corto y en español

- Qué se construyó, por fase.
- **Matriz RF-01 a RF-18:** estado (cumplido, parcial o pendiente) y la prueba que lo demuestra.
- Qué debe correr o cargar Felipe, **con el comando exacto**: la migración, las variables de Railway, la subida de anexos y el dominio simple-pyme.cl apuntando al frontend.
- Qué falta decidir: lo que haya aparecido al construir. Al 20-10, Felipe debe confirmar con Matías estos puntos:
  - que la factura salga **al aceptar** y no al primer guardado (sección 3);
  - los textos legales de la landing (política de privacidad y condiciones), que **no se inventan**;
  - si el derecho a retracto de la Ley del Consumidor aplica a las personas naturales, y cómo se compatibiliza con la política de devolución;
  - si quiere el píxel de Meta o la etiqueta de conversión de Google en la landing (y sus ID).
- El resultado de las pruebas, con números (antes y después), y la suite completa, confirmando que solo falle lo que necesita el backend.
