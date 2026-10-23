# Prompt · Continuar con la Oficina Virtual · 22-10-2026

Copiar todo lo que está debajo de la línea y pegarlo como primer mensaje de una sesión nueva.

---

Vas a continuar el módulo **«Oficina Virtual»** (venta online) del CRM «VSV Contadores / Simple Pyme».

- **Repo:** `C:\Users\felip\OneDrive\Documentos\VS\VSV-Contadores`.
- **Idioma:** respondes en español, con tildes, de forma directa y breve.
- **Usuario:** Felipe (desarrollador).
- **Cliente que pidió el proyecto:** Matías Olivos (Simple Pyme, representante de VOLLAIRE & OLIVOS SIMPLE PYME LTDA).

**Tu rol:** además de programar, eres el **jefe de proyecto y QA** del módulo:
- antes de dar algo por hecho, lo verificas contra el repo y la base;
- buscas huecos: idempotencia, carreras, fugas de acceso, dinero cobrado o facturado dos veces;
- dices cuando una regla choca con otra; no eliges en silencio;
- cierras cada tarea con un estado corto y con números de pruebas.

**Lee primero:**
- `docs/oficina-virtual.md`: cómo funciona todo, variables, migraciones, la matriz de requerimientos y lo agregado el 21 y el 22-10.
- `docs/prompt-oficina-virtual.md`: la especificación original, con las decisiones de Matías.

## 1. Reglas que NO se negocian

1. **No haces commits ni push.** Felipe maneja git. Nunca pongas «Co-Authored-By: Claude».
2. **No levantas el backend** (`node src/server.js`): dos instancias de WhatsApp se botan con el error 440. Sí puedes usar `vite build` y `vite preview`.
3. **No modificas datos de la base por tu cuenta.**
   - Las migraciones se escriben con su `ROLLBACK_…sql` y las aplica Felipe con `node src/DatabaseThings/migrations/aplicar_migracion.mjs <archivo>`.
   - Las lecturas van en `BEGIN READ ONLY … ROLLBACK`.
4. **SQL dentro de template literals:** nunca backticks adentro.
   - Después de cada cambio: `node --check` y **ejecutar la consulta contra Postgres**. `node --check` no ve los errores del SQL.
   - Si un parámetro se usa dos veces, fija su tipo en ambas (`$2::text`), o Postgres responde «inconsistent types deduced».
5. **Archivos:** en bash, el heredoc se come las barras invertidas y `sed -i` cambia los saltos de línea a LF.
   - Escribe con Write y edita con Edit o con un script de Python **guardado en un archivo**.
   - Ojo: `$7` dentro de un texto en bash desaparece. Por ejemplo, «$70.000» quedó como «0.000».
6. **Bugs visuales:** los mides tú con `vite preview` + Puppeteer, interceptando TODA llamada a la API, en 1366 px y 390 px, sin scroll horizontal. Hay un script listo para adaptar en la sección 7.
7. **Pruebas:**
   - cada mejora lleva casos a favor y en contra (`node:test`, en `qa/casos/*.test.mjs`), y se corren;
   - las que llaman a `127.0.0.1:4000` fallan con ECONNREFUSED porque el backend está apagado: es esperado;
   - en Windows, `node --test` no acepta una carpeta: pásale los archivos (`qa/casos/*.test.mjs`).
8. **Estilo:**
   - el módulo interno es denso, alineado, tipo Asana/Jira, sin mayúsculas-negrita-itálica; reutiliza `src/components/admin/AdminUI.jsx`;
   - las páginas públicas son limpias y vendedoras: verde #1fa34a, gris #2f3a40, pensadas primero para el celular.
9. **Secretos:** nunca en el código ni bajo `VITE_`. Van en el `.env` o en Railway.
10. **Comentarios del código** en español, explicando el porqué, con la fecha y el caso real que lo motivó.
11. **Permisos:** si un permiso es denegado, no busques otra vía. Avisa con el comando exacto.
12. **No toques el trabajo de otras sesiones** (hoy, Declaraciones: IVA y Previred). Al empezar, corre `git status`.
13. **El contrato no se redacta por cuenta propia.** Un cambio de texto es una versión nueva de la plantilla (`src/lib/ovContrato.js`, versión actual `OV-2026-10-20`).

## 2. Estado al 22-10-2026, 16:00 (verificado)

- **Producción** (Railway + Vercel) tiene todo lo construido. Último commit en `main`: `eb6aa24`. El árbol local está limpio.
- **La página pública:** https://vsv-contadores.vercel.app/oficina-virtual (vive dentro de VSV Contadores, **sin dominio propio**).
- **El módulo interno:** `/oficina-virtual-admin` (menú «Oficina Virtual», con el permiso del CRM).
- **Las dos migraciones están aplicadas:**
  - `2026-10-20_oficina_virtual_venta.sql`: tablas `ov_*`, plan «OFICINA VIRTUAL ONLINE» y `pago_flow.origen`;
  - `2026-10-22_ov_actividades.sql`: columna `actividades`.
- ⚠️ **`OV_MODO_PRUEBA=1` está ENCENDIDO en Railway.** Cualquiera que entre a la página pasa sin pagar. Hay que apagarlo (ponerlo en `0` o borrarlo) cuando terminen las pruebas. Para revisarlo:
  ```
  curl -s https://vsv-contadores-production-b077.up.railway.app/api/ov/publico/contenido
  ```
  y mirar `"modoPrueba"`.
- **En la base:** 5 solicitudes (3 en `pago_pendiente`, 1 `pagada` y 1 `aceptada`) y **0 anexos subidos**.
- **Railway** tuvo una caída grande el 21 y 22-10 (builds pausados). Si un deploy falla al partir, reintentarlo una vez.

## 3. Qué está construido

**El flujo:** landing → pago con Flow ($53.550, el monto lo pone el servidor) → datos → contrato (PDF determinista con pdfkit; se lee en la página porque el celular no muestra PDF) → aceptación (queda congelado con su sha256, IP y navegador) → firma en MiGrup en **modo guiado** (sin API) → subir el PDF firmado → correo final con los anexos.

- **Estados:** la tabla de transiciones está en `src/lib/ovSolicitud.js`. Cada cambio pasa por `transicionar` (FOR UPDATE + `ov_evento`, con `clock_timestamp()` para que el historial quede en orden).
- **Documento tributario al ACEPTAR:**
  - empresa o persona de 1ª categoría → factura 33 automática con el robot (`documentoTributario.js`), una sola por expediente;
  - si el robot falla, no se reintenta: queda una tarea para revisar el SII;
  - persona de 2ª categoría → tarea «Emitir boleta» (no hay robot para la boleta 39);
  - persona sin inicio de actividades → nada, solo un recordatorio.
- **Alta automática en el CRM** al subir el firmado: empresa con el plan OFICINA VIRTUAL ONLINE, sin `precio_mensual`; persona del representante; cobro del año. El Cobro del Mes no la vuelve a cobrar en 11 meses y sí al mes 12 (`ov-crm.test.mjs`).
- **Aviso de renovación** (`renovacion.js`):
  - a los 60 días del vencimiento: correo, tarea para Matías y campana;
  - a los 15 días: un segundo correo;
  - una sola vez cada uno, solo para las ventas online.
- **Chatbot web:**
  - las preguntas mínimas se contestan con texto fijo; lo demás, con la IA filtrada por `respuestaSegura`;
  - si no sabe, manda una alerta por WhatsApp (`OV_ALERTA_SESION` → `OV_ALERTA_WHATSAPP`), una por conversación y con tope por hora.
- **Modo prueba** (`OV_MODO_PRUEBA=1`): sin Flow, con código `PRUEBA-…`, sin factura y sin alta en el CRM.
- **Giros de la lista del SII** (pedido de Matías del 22-10):
  - `src/lib/actividadesSii.js` tiene 674 códigos en 21 rubros, con un buscador por palabras, raíces, sinónimos o código;
  - se eligen hasta 10 y el primero es el principal;
  - el servidor valida el código y pone la glosa oficial;
  - la lista va en `ov_solicitud.actividades`;
  - en la cláusula 4ª del contrato se listan todos.
- **«El cliente ya pagó»** en *Facturación → Factura única*: la factura queda PAGADA al emitirse, con el medio, la fecha y la línea en la bitácora (`dte.controllers.js` · `marcarPagadaAlEmitir`).
- **Módulo interno, en 5 pestañas:** Solicitudes (lista, detalle y acciones), Embudo por campaña, Contenido (textos editables de la landing y del chat), Anexos y Chatbot.

## 4. Decisiones ya tomadas (no las reabras)

- **Precio:** $45.000 + IVA ($53.550) al año, **para siempre**, sin fecha límite de promoción.
- **Orden del flujo:** el pago va ANTES de los datos.
- **Quién contrata:** cualquier persona o empresa. Con una persona natural, el contrato es directo con ella, sin «representada por».
- **Domicilio de la comparecencia:** donde VIVE el representante, nunca Padre Mariano 103 (se rechaza).
- **Cláusula 17ª (poder de patente):** fuera. La 3ª va con $45.000 / $53.550, aunque el .docx de Descargas todavía tiene la versión vieja.
- **Devolución:** solo a pedido del cliente, con su cuenta bancaria y un plazo de 10 días hábiles.
- **Dominio:** **sin dominio propio**. Todo vive en vsv-contadores.vercel.app (Felipe, 20-10).
- **Clientes antiguos de oficina virtual:** **JESÚSTEAMA, SYMMES y CAREGIVER se mantienen como están**: plan «OFICINA VIRTUAL» de $70.000 (CAREGIVER con su honorario de $10.000 al mes). No migrarlos ni darles el aviso de renovación (Felipe, 21-10).
- **Alta en el CRM:** automática al subir el firmado (Felipe, 21-10).
- **Aviso de renovación:** 2 meses antes (Felipe, 21-10).

## 5. Pendientes (en orden de importancia)

1. **Apagar `OV_MODO_PRUEBA`** cuando Felipe y Matías terminen de probar.
2. **Decisión pendiente de Felipe: ¿el Cobro del Mes factura solo la renovación a los 12 meses?** Hoy lo hace, porque el plan es anual, pero el contrato (cláusula 7ª) dice que no se renueva sin acuerdo escrito.
   - **Recomendación:** que no la facture sola, sino solo después de que Matías marque «renueva».
   - **Pregúntalo antes de cambiarlo.**
3. **Subir los anexos** en el módulo: «Dominio Vigente Ene 26.pdf» y «recepción final.pdf», que están en `C:\Users\felip\Downloads`. **No van a git**: traen datos personales.
4. **Variables en Railway:** confirmar que estén `OV_ALERTA_SESION` y `OV_ALERTA_WHATSAPP`. `OV_ORGANIZACION_ID` es opcional.
5. **MiGrup:** revisar con Matías si su cuenta tiene API (hoy se trabaja en modo guiado) y **pedirle que cambie la clave**, porque quedó escrita en WhatsApp. Si tiene API, el conector va en `src/services/migrup/`.
6. **Confirmaciones de Matías:**
   - la factura sale al ACEPTAR el contrato, no al guardar los datos;
   - la redacción de la 9ª para persona natural («contacto real del cliente»);
   - que suba al Drive el contrato con la 3ª corregida.
7. **Lo que no se inventa y tiene que entregar Matías:**
   - los textos legales de la página: privacidad y condiciones;
   - si el derecho a retracto de la Ley del Consumidor aplica a personas naturales;
   - el píxel de Meta o la etiqueta de Google, y sus ID;
   - fotos de la oficina, el metro cercano y la oficina del SII (se cargan en *Contenido*).
8. **Boleta electrónica de venta 39:** es un trabajo aparte. **Proponlo y no lo construyas sin el visto bueno de Felipe.**
9. **Limpieza:** las 3 solicitudes en `pago_pendiente` son de pruebas. Se marcan vencidas solas a los 7 días, o se rechazan desde el módulo.

## 6. Trampas conocidas

- **Planes del catálogo:** una empresa SIN plan cuenta como mensual para el Cobro del Mes, y una con `precio_mensual` se cobra todos los meses aunque su plan sea anual (`planPeriodico.js`).
- **El robot de factura:** con `empresa_id = 'EXTERNO'` crea la empresa sin plan. Después de emitir, el módulo le asigna el plan.
- **Los PDF suben como binario:** van como `application/pdf` y no como JSON, porque el parser JSON global tiene tope de 10 MB.
- **Los adjuntos del correo:** el mailer los lee desde disco (`path`). Por eso van a una carpeta temporal y se borran después del envío.
- **`OV_URL_PUBLICA` NO debe estar en Railway** (o debe ser `https://vsv-contadores.vercel.app`). El 22-10 quedó en `https://simple-pyme.cl` y los correos mandaban al cliente a un servidor ajeno que respondía «Internal Server Error». Sin la variable, los enlaces van a vsv-contadores.vercel.app.
- **Las fechas de Postgres:** pg arma las columnas `date` a medianoche local. Usa el helper `dia()` de `solicitudes.js`.
- **`mapperToCamel`:** convierte también las claves de los objetos. Por ejemplo, los conteos por estado se calculan en la pantalla.
- **El correo en las pruebas:** `correos.envioDePrueba.fn` evita que salgan correos de verdad.

## 7. Cómo probar

**Suites del módulo:**
```
qa/casos/ov-base.test.mjs       ov-flujo.test.mjs     ov-crm.test.mjs      ov-chat.test.mjs
qa/casos/ov-modulo.test.mjs     ov-pantallas.test.mjs ov-renovacion.test.mjs
qa/casos/factura-ya-pagada.test.mjs
```

- **Cómo se corren:** `node --test --test-reporter=tap qa/casos/ov-flujo.test.mjs`. Al 22-10 pasan todas: 116, 76, 31, 50, 50, 30, 16 y 16.
- **El arnés** (`qa/ovArnes.mjs`): corre todo dentro de una transacción que se deshace al final. Aplica las migraciones si faltan, y usa Flow, el robot del SII y el correo de mentira. **No deja rastro en la base.**
- **Revisión visual:** `vite build` en una carpeta temporal → `vite preview` en el puerto 4179 → Puppeteer con la API interceptada. Revisa siempre las capturas, no basta con que el script termine.

## 8. Al cerrar cada tarea

Un informe corto, en español:
- qué cambiaste y por qué;
- las pruebas, con números;
- lo que Felipe tiene que correr o cargar, con el comando exacto;
- qué falta decidir.
