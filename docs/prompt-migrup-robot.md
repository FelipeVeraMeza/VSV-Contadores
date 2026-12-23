# Prompt · Robot de firma en MiGrup (Oficina Virtual) · 28-10-2026

Copiar todo lo que está debajo de la línea y pegarlo como primer mensaje de una sesión nueva.

---

Vas a construir el **robot que envía a firma en MiGrup** los contratos de la **Oficina Virtual** (venta online) del CRM «VSV Contadores / Simple Pyme».

- **Repo:** `C:\Users\felip\OneDrive\Documentos\VS\VSV-Contadores`.
- **Idioma:** respondes en español, con tildes, de forma directa y breve.
- **Usuario:** Felipe (desarrollador).
- **Dueño del proceso:** Matías Olivos (Simple Pyme). La cuenta de MiGrup y el certificado de firma son **suyos**.

**Tu rol:** programar y además hacer de QA:
- verificas contra el repo y la base antes de dar algo por hecho;
- buscas huecos: envíos dobles, carreras entre procesos, fugas entre organizaciones;
- dices cuando una regla choca con otra; no eliges en silencio;
- cierras cada tarea con un estado corto y el número de pruebas que pasaron.

**Lee primero:**
- `docs/oficina-virtual.md`: el flujo completo. Hoy el paso 5, «Firma», va en **modo guiado**: lo hace Matías a mano.
- `src/services/ov/documentoTributario.js`: el robot de la factura. **Es el modelo a copiar**: candado, un solo intento, tarea manual si falla, modo prueba simulado.
- `src/services/ov/solicitudes.js`, alrededor de las líneas 570-645: `aceptarContrato` crea la tarea de MiGrup y lanza la factura.
- `src/services/ov/admin.js`, alrededor de las líneas 100-150: `migrupEnviado` y `subirFirmado`.
- `src/services/ov/contratoPdf.js`: cómo se dibuja el bloque de firmas.

## 1. Reglas que NO se negocian

1. **No haces commits ni push.** Felipe maneja git.
2. **No levantas un segundo backend** (`node src/server.js`), porque reconecta WhatsApp y corta las campañas en curso. Tampoco matas procesos `node`: podrías cortar una facturación al SII a medias.
3. **No modificas datos de la base por tu cuenta.**
   - Las migraciones van con su `ROLLBACK_…sql` y las aplica Felipe.
   - Las lecturas van en `BEGIN READ ONLY … ROLLBACK`.
4. **Nunca haces un envío real a MiGrup sin el permiso explícito de Felipe en ese momento.** Enviar **firma con el certificado de Matías**, que tiene validez legal (Ley 19.799). Además MiGrup le escribe por correo al firmante y gasta un documento del plan, que hoy va en 38 de 500.
   - Las pruebas automáticas usan un MiGrup **de mentira**, inyectado por `deps`, igual que el robot del SII en las pruebas de la oficina virtual.
   - El único envío real permitido es el de prueba de la sección 6, con permiso.
5. **Secretos:** solo en el `.env` o en Railway, nunca en el código ni bajo `VITE_`. Ya existen en el `.env` local:
   - `MIGRUP_RUN`: el RUN de Matías, con guion y dígito verificador;
   - `MIGRUP_CLAVE`: la clave para entrar a MiGrup;
   - `MIGRUP_CLAVE_FIRMA`: la clave del certificado de firma.

   No los escribas en logs, pruebas, comentarios ni respuestas. Faltan en Railway: avisa a Felipe el nombre exacto de cada variable.
6. **SQL dentro de template literals:** sin backticks adentro. Después de cada cambio, corre `node --check` **y** ejecuta la consulta contra Postgres.
7. **Pruebas:** casos a favor y en contra en `qa/casos/ov-*.test.mjs` (`node:test`), usando la transacción que se deshace de `qa/ovArnes.mjs`. En Windows, pasa los archivos uno por uno: `node --test` no acepta una carpeta.
8. **Comentarios del código** en español, explicando el porqué, con la fecha y el caso real.
9. **El texto del contrato no se toca.** Sí se puede tocar el **espaciado** del PDF (sección 5).
10. **Hallazgos fuera de alcance** van a una tarea aparte. No los arregles de pasada.

## 2. Qué se quiere

Hoy, cuando el cliente acepta el contrato, el sistema crea la tarea «Oficina virtual X: enviar el contrato a firma en MiGrup». Después Matías:
1. descarga el PDF;
2. lo sube a MiGrup;
3. agrega a los 2 firmantes;
4. arrastra las firmas a su lugar;
5. firma y lo envía;
6. marca «Enviado a MiGrup» en el sistema.

**Lo nuevo:** al aceptar el contrato, el sistema hace todo eso solo. El estado de la solicitud pasa a `en_firma` y `migrup_estado` a `'enviado'`. Si algo falla, queda la tarea manual de hoy, como pasa con la factura.

**Opcional (fase 2):** un barrido que detecte cuando firmaron todos, descargue el PDF firmado y llame a la lógica de `subirFirmado`. Así el correo final y el alta en el CRM también salen solos.

## 3. Lo que ya se sabe de MiGrup (explorado el 28-10-2026, sin enviar nada)

MiGrup (https://www.migrup.cl, «Powered by ecert») es una aplicación Angular con **API JSON interna**. Las rutas salieron del código de la página, porque no hay documentación pública. **Pueden cambiar sin aviso**, así que el robot tiene que fallar de forma limpia (tarea manual) si la respuesta no trae lo esperado.

- **Base:** `https://www.migrup.cl/ApiGatewayGrup/api/`.
- **Autenticación:** todas las llamadas son POST JSON con `Authorization: Bearer <token>`, salvo el login.
- **Login:** `POST Usuarios/UsuariosPorRutyClave` con `{ RutUsuario, DVUsuario, ClaveUsuario }`.
  - Devuelve el token y el usuario.
  - Hay que confirmar los nombres de los campos en la respuesta real. La página guarda `token`, `idUser` y `userLogged.usuarioId` en `sessionStorage`.
- **Contactos (firmantes externos):**
  - `Contacto/ListarContactos` con `{ pageNumber:1, pageSize:1000, idUsuario, nombre:"", apellidoPaterno:"", apellidoMaterno:"", rut:0, rutDv:"", correo:"" }`. Responde `items[]` con `contId`, `contRut`, `contRutDv`, `contEmail` y `contNombres`.
  - `Contacto/CrearContacto` con `{ idUsuario, nombres, paterno, materno, rut (sin DV ni puntos), digitoVerificador, email }`.
  - Antes de crear, **busca por RUT** para no duplicar.
- **Enviar a firma:** es una sola llamada, `ProcesoFirma/ProcesoFirmaDocumentos`:
  ```json
  {
    "usuarioId": "<usuario de Matías>",
    "comentario": "",
    "nroDocumentos": 1,
    "texto": "<MIGRUP_CLAVE_FIRMA>",
    "documentos": [{
      "doctoBase64": "<PDF en base64, sin el prefijo data:>",
      "doctoNombre": "OV-2026-0594.pdf",
      "modoFirma": 1,
      "firmantes": [
        { "usuarioId": "<Matías>", "contactoId": null, "firmaOrden": 1, "firmaPagina": 6, "firmaPosX": 120, "firmaPosY": 589 },
        { "usuarioId": null, "contactoId": "<contId del cliente>", "firmaOrden": 2, "firmaPagina": 6, "firmaPosX": 382, "firmaPosY": 589 }
      ]
    }],
    "enviarCopiaAMi": false,
    "enviarCopiaAFirmantes": false,
    "listaCorreosEnvioCopia": ""
  }
  ```
  - `modoFirma`: 1 es secuencial y 2 es simultánea.
  - Para «Mi Firma» va `usuarioId` y no `contactoId`.
  - La respuesta trae `codigo === 200` y `documentos[]`. Confirma con el envío de prueba qué identificador devuelve y **guárdalo**, porque se necesita para seguir el estado y para anular.
- **Otras rutas útiles:**
  - `Dashboard/ListadoDocumentosConFiltros`, `Dashboard/UltimosDocumento` y `Dashboard/GetFile` para el estado y la descarga del firmado;
  - `ProcesoFirma/CancelarSolicitud` para anular (devoluciones);
  - `ProcesoFirma/ReenviarSolicitud` para reenviar;
  - `ProcesoFirma/TraerComentarios`.
- **Límites:**
  - solo PDF (`accept="application/pdf"`), de 10 MB como máximo;
  - (22-12-2026: **esto resultó falso**, hay documentos de hasta 87 caracteres en la cuenta) **`doctoNombre` admite como máximo 20 caracteres**. «Contrato_PRUEBA-2026-0594.pdf» falla; usa algo como `OV-2026-0594.pdf`;
  - cuando la página sube el PDF no llama a la API: no se crea nada hasta `ProcesoFirmaDocumentos`.
- **TLS:** Node rechaza el certificado de migrup.cl (`UNABLE_TO_VERIFY_LEAF_SIGNATURE`, cadena incompleta), incluso con `--use-system-ca`. El navegador sí lo acepta. Hay dos opciones:
  - **(recomendada)** puppeteer: entras con el formulario y haces las llamadas con `page.evaluate(fetch…)` desde la misma página. Es lo que hace hoy el robot del SII (`puppeteer-extra` con el plugin stealth), y en Railway va oculto (`headless` en producción o sin `DISPLAY`);
  - descargar el certificado intermedio y usar `NODE_EXTRA_CA_CERTS`. Así no hace falta navegador, pero queda frágil si renuevan el certificado.

  **Nunca** uses `NODE_TLS_REJECT_UNAUTHORIZED=0`.
- **Pantalla de bienvenida:** el primer login puede caer en `/signed/onboarding`, con los botones «Ir al Home» y «¡Vamos!».

## 4. Dónde van las firmas

El contrato lo generamos nosotros con pdfkit, en tamaño carta (612 × 792 pt). En `contratoPdf.js` el bloque de firmas está en la **última página**, en dos columnas:
- a la izquierda, Matías: «MATÍAS IGNACIO OLIVOS BUSTAMANTE»;
- a la derecha, el representante del cliente.

Matías revisó la ubicación: cada recuadro va **sobre su línea de firma**.

- **Coordenadas de MiGrup:** puntos PDF con origen abajo a la izquierda. `firmaPosY` es la **base** de un recuadro de unos 53 pt de alto. La página lo calcula así: `firmaPosY = alto − 53 − y_pantalla/escala`.
- **Medido en PRUEBA-2026-0594** (6 páginas): los nombres de las firmas tienen su línea base en Y=573,6, así que la línea de firma está en Y≈587.
  - Matías: `firmaPagina 6`, `firmaPosX ≈ 120`, `firmaPosY ≈ 589`.
  - Cliente: `firmaPagina 6`, `firmaPosX ≈ 382`, `firmaPosY ≈ 589`.
- **No uses números fijos.** La línea sube o baja según el largo del contrato. Lee el PDF **aceptado** con `pdfjs-dist`, que ya está instalado (`pdfjs-dist/legacy/build/pdf.mjs`):
  - toma la última página;
  - busca el nombre del representante de Simple Pyme y el del cliente;
  - calcula X centrando el recuadro en cada columna;
  - calcula Y = línea base del nombre + unos 15 pt.

  Hay un script de referencia que ya lo mide: `posicion_firmas.mjs`, en el scratchpad de la sesión del 28-10. Pon esto en una función pura en `src/lib/` con sus pruebas.
- **Falta espacio:** entre la línea de firma y el último párrafo («Declaran haber completado…», Y≈637) quedan unos 48 pt, y el recuadro mide 53. Ver la decisión D4.

## 5. Diseño esperado (copiar el patrón de `emitirDocumento`)

- **Disparo:** en `aceptarContrato`, después del commit y junto a donde se lanza la factura (`setImmediate`). No se espera: si falla, queda la tarea.
- **Un solo envío por expediente:** `migrup_estado` pasa de `'pendiente'` a un estado intermedio (por ejemplo `'enviando'`) con un UPDATE condicional.
  - La columna tiene un CHECK con `('pendiente','enviado','firmado')` en `2026-10-20_oficina_virtual_venta.sql`. Ampliarlo necesita una migración con su ROLLBACK.
  - Agrega también columnas para el identificador del documento en MiGrup y para el error, como `doc_error`.
- **Si falla, no reintenta solo.** Pudo haber firmado antes de caerse, y reintentar mandaría el contrato dos veces. En ese caso:
  1. la tarea manual de hoy queda abierta, con un aviso: «revisa en MiGrup si alcanzó a salir»;
  2. se envía `avisarEquipo` con prioridad alta.
- **Solo reintenta lo seguro:** el login fallido o la cuenta ocupada, en el barrido que ya existe (`barridoDocumentos`) o en uno parecido.
- **Candado por cuenta:** si dos aceptaciones llegan juntas, no se abren dos sesiones con la misma cuenta. Usa el patrón de `utils/candadoSii.js`.
- **Si sale bien:** `transicionar(…, 'en_firma', { actor: 'Sistema', detalle: 'Contrato enviado a firma en MiGrup (automático)', campos: { migrup_estado: 'enviado', migrup_enviado_at } })`. Además:
  - cierra la tarea manual;
  - guarda el id de MiGrup.
- **Modo prueba** (`esPrueba(s)` u `OV_MODO_PRUEBA=1`): **nunca** abre MiGrup.
  - Se simula como la factura `P-NNNN` y queda anotado «Modo prueba: no se envió a MiGrup».
  - Lleva **segundo candado**: justo antes de enviar, vuelve a revisar `esPrueba` sobre la fila tomada.
- **Interruptor:** una variable como `MIGRUP_AUTOMATICO=1`. Si está apagada, sigue el modo guiado de hoy. Así se puede apagar sin desplegar.
- **Los datos del firmante salen de la solicitud:**
  - `rep_nombre` se separa en nombres y apellidos. Ojo: MiGrup pide paterno y materno, y el materno puede venir vacío;
  - el RUT viene de `decrypt(s.rep_rut_enc)`;
  - el correo viene de `rep_correo`.
- **Devolución:** hoy, si el contrato está `en_firma`, se crea la tarea «anular el documento en MiGrup». Con el id guardado, puede usar `ProcesoFirma/CancelarSolicitud`. Déjalo para después de confirmarlo con Felipe.

## 6. Pasos sugeridos

1. Lee los archivos de arriba. Corre `git status`: hay cambios de otras sesiones en curso (acceso de clientes, el portal) que **no se tocan**.
2. Escribe la función pura que calcula la posición de las firmas, con sus pruebas. Pruébala con contratos de 5, 6 y 7 páginas, de empresa y de persona natural.
3. Escribe el cliente de MiGrup en `src/services/migrup/`: login, buscar o crear contacto, enviar, consultar estado. Todo inyectable para las pruebas.
4. Haz la migración: estados nuevos, id de MiGrup y error. Con su ROLLBACK, y la aplica Felipe.
5. Conecta el robot en `aceptarContrato` con el patrón de la sección 5, y escribe las pruebas con el MiGrup de mentira:
   - un solo envío aunque se llame dos veces;
   - si falla, queda la tarea manual;
   - el modo prueba no envía;
   - con el interruptor apagado, todo queda como hoy;
   - el nombre del documento tiene 20 caracteres o menos;
   - el contacto existente se reutiliza.
6. **Pide permiso a Felipe** para el envío real de prueba:
   - el archivo es un PDF que diga «PRUEBA — NO FIRMAR» en grande;
   - firman Matías y un contacto de prueba con felipe.veram2001@gmail.com;
   - después lo anulas.

   Con eso confirmas lo que devuelve la API, el tamaño real del sello y que las firmas caen sobre las líneas.
7. Actualiza `docs/oficina-virtual.md`: paso 5, RF-10 y la sección de MiGrup.

## 7. Decisiones pendientes (pregúntaselas a Felipe antes del paso 5)

- **D1 · Envío real de prueba:** ¿se autoriza? Firma con el certificado de Matías y gasta 1 documento del plan.
- **D2 · ¿Firma automática con el certificado de Matías?** `ProcesoFirmaDocumentos` exige la clave del certificado y Matías firma en ese mismo momento. La otra opción es que el robot deje todo listo y Matías apriete el último botón, con lo que se pierde parte de la automatización. **Que lo confirme Matías**, porque es su firma.
- **D3 · ¿Secuencial o simultánea?** Si es secuencial, ¿en qué orden? Hoy la tarea dice «el orden da igual».
- **D4 · Más espacio sobre las líneas de firma** en `contratoPdf.js`: hoy hay `moveDown(3)` (líneas 78-79) y harían falta unos 85 pt.
  - No cambia el texto.
  - Los contratos ya aceptados quedan intactos, porque se guardan como bytes en `ov_documento` con su sha256.
  - La prueba B91, que verifica que el PDF sale siempre igual, sigue pasando.
- **D5 · Seguridad:** la clave del certificado de Matías ya pasó por WhatsApp y por el chat. Recomienda a Felipe que Matías la cambie apenas terminen las pruebas y que actualice el `.env` y Railway.
