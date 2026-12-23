Retoma el trabajo del 22 y 23-12-2026 en Octopus (repo VSV-Contadores, rama main). Lee primero
docs/cobro-automatico-100-requerimientos.md y docs/plan-flow-cargo-automatico.md.
Responde en español, breve. Quien pide es Felipe; con Matías se deciden pagos y textos al cliente.

ANTES DE EMPEZAR
- Corre `git pull`, `git status` y `git log -3`. Si no aparece el commit del 23-12 que trae este archivo,
  estás en una copia atrasada: actualízala antes de tocar nada.

LO QUE SE SUBIÓ A MAIN EL 23-12-2026 (Felipe: «sube a main todo»)

1. Pagos por aprobar (Bancos)
   - Los botones «Aprobar los N» y «Vincular los N» actúan solo sobre lo que se ve con el filtro puesto,
     y antes de aprobar muestran cliente, monto y factura. Antes aprobaban también lo oculto.
   - Dos pagos iguales a la misma factura ya no se aprueban en bloque.
   - Si el pago es anterior a la factura, se ofrecen las facturas pagadas a mano por ese monto.
   Archivos: src/components/bancos/BandejaPagos.jsx, src/lib/bandejaPagos.js,
   src/services/conciliacion/motor.js, src/services/flow/pagosFlow.js,
   src/controllers/cobranza.controllers.js, src/components/facturacion/cobranza/CobranzaControl.jsx,
   qa/casos/{bandeja-pagos,tesoreria,conciliacion-servicio}.test.mjs

2. Buscador del Historial de facturas y de «Emitir»
   - Al buscar por nombre salía casi todo el historial. Ahora solo busca por RUT si lo escrito parece RUT.
   Archivos: src/lib/rut.js, src/components/facturacion/tabs/DocumentosDTE.jsx,
   src/components/facturacion/modals/dte/{Factura,Exenta}ElectronicaModal.jsx, qa/casos/buscar-por-rut.test.mjs

3. Cobro automático con tarjeta (sigue APAGADO)
   - No cobra si no se puede revisar quién ya pagó, ni si el cliente tiene un pago sin ligar.
   - No cobra solas las facturas puntuales. Tope de $250.000. Retoma una pasada cortada.
   Archivos: src/lib/cargoTarjeta.js, src/services/flow/cargoTarjeta.js, src/services/flow/pagosFlow.js
   (senalesDePago), qa/casos/cargo-tarjeta*.test.mjs, docs/cobro-automatico-100-requerimientos.md

4. De otras sesiones, subido junto con lo demás
   - Oficina virtual: el contrato en MiGrup lleva la razón social completa (src/lib/ovNombreArchivo.js,
     src/services/migrup/cliente.js, src/services/ov/firmaMigrup.js, ContratosOv.jsx, SolicitudesOv.jsx,
     qa/casos/ov-firma-*.test.mjs, docs/oficina-virtual.md, docs/prompt-migrup-robot.md).
   - Reuniones: si se corta el video ya no se toma como colgar (SalaJitsi.jsx, LlamadaContext.jsx,
     qa/casos/reunion-corte-no-es-colgar.test.mjs, docs/reuniones-modulo.md).

PRUEBAS YA HECHAS
- Pasan: cargo-tarjeta 30, cargo-tarjeta-reglas 36, bandeja-pagos 123, tesoreria 24, sincronizacion-flow 50,
  cobranza-unificada 20, buscar-por-rut 3. `vite build` pasó con los cambios de pantalla de los puntos 1 y 2.
- Pasan también, sin base ni internet: ov-firma-posicion 28, el cliente de MiGrup de ov-firma-robot 19 y reunion-corte-no-es-colgar 4.
- En navegador, sin escribir en la base: los botones de Bancos y el buscador del Historial.
- SIN probar: el buscador dentro de Emitir factura y Factura exenta en el navegador; el botón de Cobranza › Control;
  conciliacion-servicio y el resto de ov-firma-robot (usan la base real: fuera de horario); nada contra Flow de verdad.

QUÉ HACER
1. Confirma con Felipe cómo se ven en producción Bancos › Pagos por aprobar y el Historial de facturas, y prueba
   lo que quedó sin probar. Lo nuevo que hagas vuelve a esperar su «súbelo».
2. Sigue con el cobro automático, en local y apagado, en este orden:
   a. Pantalla «Cobro automático» en Bancos (46, 47, 48, 50, 20). El servidor ya responde en
      /api/conciliacion/tarjetas y /tarjetas/vista-previa, /tarjetas/:empresaId/pausa y /baja,
      /cobros/:cobroId/enlace-tarjeta y /cobrar-tarjeta. Falta agregarlos a src/services/conciliacionService.js
      y la pestaña en src/components/Bancos.jsx, con las piezas de src/components/bancos/piezas.jsx.
   b. No ofrecer la tarjeta si está apagado (70), comprobar el cliente al volver de Flow (71) y guardar la
      constancia de la autorización (72). Van en crear/retornoTarjeta de cargoTarjeta.js.
   c. Página pública «Mi tarjeta» (07, 08). Copiar el enlace firmado de src/services/renta/enlacePago.js.
   d. Correos (01, 37, 38, 39, 40). Con el interruptor apagado tienen que salir idénticos a hoy (92).
   e. Aviso de doble pago después del cargo (26) y medio «Tarjeta (automático)» (33).
3. Venta de la renta a externos, para enero. Idea de Felipe: el prospecto entra, se revisa su situación (renta, F29,
   declaraciones juradas), ve su precio, contrata, paga, le llega el correo y llena el cuestionario.
   Ya existe: pago por Flow, factura, correo y cuestionario. Falta: la entrada, la revisión, el precio y el descuento.
   Precios netos: enero $150.000, febrero $225.000, marzo $337.500, abril $506.250. Con contabilidad, 50 % menos.
   Falta que Felipe decida: precio de la renta simple sin balance; cómo se revisa a un prospecto (recomendación:
   entrega su clave en el formulario y una persona confirma el resultado antes de mostrarlo); si puede pagar antes
   de que lo demos de alta.

PENDIENTES DE OTROS
- Flow: activar Cargo Automático, subir el límite de $250.000, claves de prueba, comisión, plazo para reversar.
- Matías: texto de autorización y cláusula del contrato.

REGLAS
- No subir a main sin «súbelo». Las migraciones, con su OK.
- Ninguna factura pasa a pagada sin visto bueno. Única excepción: el pago por el link de la factura.
- La base del .env es la de PRODUCCIÓN y las claves de Flow también: nunca llamar a Flow en pruebas.
  Leer con BEGIN READ ONLY, una consulta a la vez, nunca un SET de sesión.
- No matar procesos node ajenos ni levantar un segundo backend.
- Las suites que usan la base real (conciliacion-servicio, flow-link-automatico, ov-*), fuera de horario.
- No escribir nombres de clientes, claves ni montos personales en archivos del repositorio.
