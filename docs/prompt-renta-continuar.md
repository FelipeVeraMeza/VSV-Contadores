# Prompt · Operación Renta: seguir desde el 04-12-2026

Pega esto en una sesión nueva de Claude Code abierta en este repositorio.

---

Trabajamos en **Operación Renta** de Octopus (simple-pyme.cl/octopus). Actúa como jefe de proyecto técnico y QA: cada cambio con evidencia (una prueba que pase igual con y sin el arreglo no vale), nada de commit ni push hasta que yo diga «súbelo», y las decisiones de negocio me las preguntas, no las tomas tú.

## Lo que ya existe

**En producción** (commits `8be377d` y `f2d449a`):
- Formulario público `https://simple-pyme.cl/octopus/formulario-renta` (con `?rut=` entra directo a una empresa). El cliente entra con el RUT de su empresa, sin cuenta. Lo que ya está en la ficha se muestra tapado y confirmado, con botón «Cambiar». Un envío por año; si lo manda de nuevo queda como otra versión y la anterior se conserva. Las respuestas NO tocan la ficha del CRM; las claves van cifradas aparte y verlas queda en la bitácora.
- Tablas `renta_formulario` y `renta_evento` (migración `2026-12-04_renta_formulario.sql`, aplicada). Hoy están vacías: las pruebas se borraron.
- Operación Renta con submenú Dashboard / Clientes / Novedades / Formulario.

**En local, SIN SUBIR** (fase 1 de mejoras, probada):
- Todo lo visible dice «Renta 2026» = datos de enero a diciembre de 2026. Por dentro se guarda el año tributario (2027); la conversión está en `anioDeLaRenta` (`src/lib/rentaFormulario.js`).
- Filtro Todos / Internas / Externas (`grupoRenta`): interna = renta contratada y cliente mensual (en cartera y activo); externa = renta contratada sin ser cliente mensual; sin_contrato = no la contrató pero abrió o envió el formulario.
- Dashboard con el link de producción siempre visible (copiar, WhatsApp, abrir), % que respondió, barra por estado, listas «Por revisar» y «Lo abrieron y no lo enviaron».
- Clientes: fecha de envío, quién revisó, orden, acciones por fila (copiar link, WhatsApp, correo con el mensaje y el RUT puestos) y «Descargar Excel» con las columnas de la planilla de Google (las claves no van: solo «La envió / En la ficha / Falta»). Ruta nueva `GET /api/renta/respuestas`.
- Novedades agrupadas por día con filtros; página Formulario con mensaje sugerido.
- Pruebas: `qa/casos/renta-formulario.test.mjs` (25, puras). Las de la API se corrieron contra un Postgres desechable (PGlite), no contra la base real.

Archivos: `src/components/publico/FormularioRenta.jsx`, `src/components/OperacionRenta.jsx`, `src/components/operacion-renta/PanelRenta.jsx`, `src/controllers/rentaFormulario.controllers.js`, `src/routes/rentaPublico.routes.js`, `src/routes/renta.routes.js`, `src/services/rentaService.js`, `src/lib/rentaFormulario.js`. Las 4 pestañas viejas (`AnalisisOperaciones`, `CalculoImpuestos`, `AnalisisSocios`, `GestionDeclaraciones`) se sacaron de la pantalla; sus archivos siguen y su servidor responde 501.

## Estado de los datos

- El 04-12-2026 dejé **«Contrato renta» en NO para todas** las empresas (`empresa.contrato_renta`): estaban 95 en SÍ y el dato no era confiable. Respaldo con la lista completa en `bitacora_sistema` (`accion = 'reiniciar_contrato_renta'`). Por eso hoy el panel muestra 0 clientes.
- **Te voy a pasar la lista de quiénes sí contrataron.** Primero compárala con el respaldo y muéstrame las diferencias antes de marcar nada.

## Decisiones ya tomadas (04-12-2026)

1. **Externas** (RUT que no está en el CRM): llenan una versión larga del formulario y quedan «Externa por dar de alta». El EQUIPO las crea en el CRM con un botón; nunca se crean solas desde la página pública.
2. **Factura**: se emite sola cuando pagan por Flow, igual que la oficina virtual, y la renta queda contratada.
3. **Precio**: varía; se escribe por cliente al enviar el link de pago (con un sugerido editable) y queda como precio pactado.
4. **Recordatorios**: botón del equipo, con envío de prueba primero. Quien pagó o envió sale solo de la lista. Nada automático.
5. **Precio NETO + IVA** (como la oficina virtual); sugerido = el pactado del año anterior, si no hay, vacío.
6. **Externas: primero el alta en el CRM, después el link de pago.**
7. **Un solo link** para todos: si el RUT está en el CRM, el formulario de siempre; si no, en la misma página el largo de externas.

## Fases 2, 3 y 4 · construidas en LOCAL el 04-12 (sin subir)

- **Servicio:** tabla `renta_contrato` (por año: por contratar → link enviado → pagada, o «contratada» a mano), migración `2026-12-04_renta_servicio.sql` + ROLLBACK, **SIN APLICAR**. Aplicarla ANTES de subir el código: el panel lee `renta_contrato`. No va en `empresa_servicio` (una fila no «Activo» saca a la empresa del Cobro del Mes). `empresa.contrato_renta` sigue y se sincroniza solo con el año en curso. «Interna» = plan mensual vigente (no «activa»).
- **Link y factura:** `src/services/renta/servicio.js` (crearEnlace origen `renta`, 30 días; un link vivo por otro precio bloquea uno nuevo), `flow.controllers.js` → `alConfirmarPagoFlow` → factura sola con el robot, SIN `periodoServicio` (si no, salda la mensualidad del mismo monto). Links de renta vivos en rentas contratadas/canceladas salen en «enlaces por anular».
- **Recordatorios:** `lanzarAvisos` (cupo diario, remitente por cuenta), máx. 60 por envío, real solo después de una prueba en la última hora.
- **Externas:** `POST /api/renta/publico/enviar-externa`, sub-página «Externas», alta = activa, sin plan, `declara_f29=false`, renta por contratar.
- **Pruebas:** `qa/casos/renta-servicio.test.mjs` (24 puras) y `qa/casos/renta-servicio-api.test.mjs` (41, Postgres desechable: `qa/rentaPostgres.mjs`, esquema copiado de producción con `node qa/generar-esquema-renta.mjs`). Correr con `node --test --test-concurrency=1`.

## Lo que sigue

- Aplicar la migración (con OK de Felipe), probar en el navegador con datos reales y recién ahí subir.
- La lista de contratos de Felipe: cruzar por RUT con el respaldo y marcar con `marcarContratada(via 'lista')`.

## Auditoría del 09-12-2026 · arreglos hechos (en local, sin subir)

- **Corregir pide código:** un envío ya hecho solo se corrige con un código de 6 dígitos que llega al correo de la FICHA (en una externa, al de su primer envío). Vale 30 min, 5 intentos, otro recién al minuto y máx. 5 por hora; se guarda en memoria (`src/services/renta/codigoCorreccion.js`), solo su hash. Rutas `POST /api/renta/publico/codigo` y `/codigo/verificar`. Sin correo en la ficha → la corrección la hace el equipo.
- **La búsqueda por RUT dice menos:** ya no devuelve giro ni si hay claves en la ficha; límite 15 búsquedas / 15 min por IP. La página pide las claves «solo si cambiaron».
- **«Lo abrió» → «Lo empezó»:** se anota en `POST /publico/abrio` cuando el cliente escribe el primer dato, no al buscar el RUT.
- **Pasar a la ficha:** botón del equipo (`POST /api/renta/formularios/:id/claves/a-ficha`): clave empresa → `web_password_encrypted`, representante → `sii_password_encrypted` (+ RUT del representante si lo cambió). Las claves pasadas SALEN del formulario (envíos hasta esa versión). Las de socios se quedan.
- **Alta de externa:** guarda el régimen que contestó y pasa sus claves a la ficha nueva (no a una que ya existía).
- **Externa descartada que vuelve:** revive solo la de ese año.
- **Flow paga otro monto:** además de la nota, una tarea alta (una sola por orden).
- **Representante que no es socio:** pregunta nueva; si no lo es, el socio 1 da RUT y clave (`repEsSocio`, `socioUno`). Excel con «RUT Socio 1».
- **Borrador:** lo escrito queda en el navegador (sin claves) y se recupera al volver.
- Pruebas: 122 en verde (64 puras + 58 contra PGlite); consultas nuevas preparadas contra producción; recorrido en navegador 23/23.
- **No cambiado, a decidir:** el corte de año en septiembre; el módulo solo para administradores (`requireAdmin`); las 4 pestañas viejas sin uso.

## El flujo por correo · 10-12-2026 (pedido de Felipe por WhatsApp, en local, sin subir)
- **Link de pago por correo**: al crear el link, le llega al cliente (`correoLinkPago`). Si el correo falla, el link igual queda y el historial lo dice.
- **Al pagar por Flow**: contratada + factura (la manda el SII) + **correo de bienvenida** con el link del formulario y el de la reunión (`RENTA_LINK_REUNION`, https; sin él, el correo dice que lo contactamos para agendar). Una sola vez por empresa y año.
- **«Registrar pago»** (detalle del cliente; lo hace el equipo): medio **transferencia** u **otro** (con nota obligatoria). Para transferencia lista los abonos pendientes de la cuenta de la oficina (120 días, sin renta ligada) que **nombran a la empresa** o calzan con el precio; al elegir uno, el monto, el neto (total/1,19) y la fecha salen del banco. Factura: «Emitirla ahora» (el robot; al salir se concilia sola contra el abono, `pagarConBanco` → `pagosFlow.aprobar` origen banco) o «Ya tiene factura» + folio (debe ser de la empresa, no anulada y del mismo neto; se concilia al tiro). Precio distinto por cliente: `precio_neto` de cada contrato.
- **Si pagó primero (transferencia)**: no le llega link de pago, solo el correo «Recibimos tu pago» con el formulario y su clave (casilla en el modal, marcada por defecto).
- **Clave de acceso**: 8 letras y números (sin 0/O/1/I/L), cifrada en `renta_contrato.acceso_encrypted`, se crea al pagar y no vence. El link del correo trae `?rut=…&clave=…` y entra directo; si sale, vuelve con RUT + clave. 10 intentos malos por hora y empresa. Con clave, corregir el formulario no pide el código por correo. Las rentas sin clave (antiguas) siguen entrando solo con RUT. El equipo la ve en el detalle («Copiar su link»).
- **Etapas** (paso 7 del diagrama): Balance → Declaraciones juradas → Presentación del F22 → Pago o devolución → Terminada. Cambiarla escribe en el historial y, si se marca, le manda al cliente un correo con el avance y un mensaje opcional.
- **Insistencia**: todos los días 10:00, a quien recibió la bienvenida y no envía el formulario: cada 7 días, máximo 3, máximo 30 por día, con la clave en el correo. **Apagada** salvo `RENTA_INSISTIR_AUTOMATICO=1` (`src/utils/insistenciaRenta.js`).
- **Migración `2026-12-10_renta_pago_y_etapas.sql` (+ ROLLBACK)**: `medio_pago`, `movimiento_id` (único), `etapa`, `etapa_at`, `acceso_encrypted`. **Aplicarla ANTES de desplegar**: sin ella el panel, el detalle y «Registrar pago» fallan (42703). La bienvenida y las insistencias siguen marcadas en `renta_evento`.
- Pendiente: el paso 6 (que el contador vea las respuestas) choca con `requireAdmin` en todas las rutas de renta — decidir si se abre a consultores.
- Pruebas: 152/152 (`renta-servicio-api`, `renta-servicio`, `renta-formulario`) en PGlite con el esquema de producción + migración; 4 mutaciones detectadas; revisión en navegador 22/22 (modal de pago, etapas, clave en el formulario público).

## El link del correo que no se muere · 21-12-2026
- **Qué pasó**: Constructora AJV y otro cliente abrieron el link del correo del 10-12 y Flow dijo «Esta transacción … ya no está disponible para pago». Flow anula links antes del `timeout` que le pedimos (igual que con las facturas el 23-11). La base los seguía mostrando «vigentes» hasta el 31-12, así que «Enviar links» en bloque los saltaba y el recordatorio de pago mandaba el link muerto.
- **El correo ya no lleva el link de Flow** sino `simple-pyme.cl/octopus/pagar/<token>` (`src/services/renta/enlacePago.js`, token HMAC del id del contrato con `RENTA_PAGO_SECRETO` o `ENCRYPTION_KEY`; sin secreto, el de Flow como antes). La página (`PagarRenta.jsx`) hace POST a `/api/flow/renta/:token` (`abrirPagoRenta`): ya pagada → lo dice; Flow lo tiene vivo → a ese link; Flow lo pagó → se registra y queda pagada; anulado, rechazado o vencido → crea otro **sin correo** y lo anota en el historial. Es POST para que los revisores de enlaces de Outlook/Gmail no creen cobros.
- **Precio al renovar** (`netoParaRenovar`): si el anterior era el de la lista de su mes, el de la lista de hoy (en enero sube, como dice el correo); si era un precio a mano, ese mismo.
- **Reenvío en bloque**: «Enviar links» ahora incluye a quien ya tenía link (marcado «reenvío»), salvo si lo recibió hace menos de 12 horas. Revisa Flow: reutiliza el link si sigue vivo, crea otro si murió. El panel, «Copiar mensaje», WhatsApp y el recordatorio de pago usan nuestro link.
- Los correos que salieron antes llevan el link de Flow escrito: a esos clientes hay que reenviarles el correo.

## Cuidado (ya pasó antes)

- Una externa dada de alta como «cliente activo» cae en el Cobro del Mes y en el F29: crearla sin plan mensual y con «no declara F29».
- Resend permite 100 correos al día (el día corta a las 20:00 de Chile): un recordatorio masivo puede comerse el cupo.
- Flow no anula enlaces por la API: no crear dos links para el mismo cliente.
- La base es la de producción también en local. Para leer: `BEGIN READ ONLY`, nunca `SET` de sesión (el 6543 es un pooler). Para probar escrituras, un Postgres desechable.
- No levantar un segundo backend normal: para probar en local, `QA_SOLO_API=1 npm run server` en el 4000 y el frontend con `VITE_API_LOCAL=1 npm run dev`. Al 04-12 quedaron así levantados en mi computador.
- En el mismo repositorio trabajan otras sesiones a la vez: antes de commitear, revisar `git status` y subir solo lo propio (el 04-12 otra sesión hizo un commit que se llevó archivos preparados por esta).

Empieza leyendo los archivos de arriba y `git status`, dime en qué estado encuentras la fase 1 y espera mi lista de contratos antes de tocar datos.
