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
1. Confirma con Felipe cómo se ven en producción Bancos › Pagos por aprobar y el Historial de facturas. El buscador
   dentro de Emitir y Factura exenta y el botón de Cobranza › Control ya se probaron en navegador (23-12, tarde).
2. Cobro con tarjeta: REHECHO el 23-12 en la tarde y subido a main APAGADO. Regla nueva de Felipe: el cliente
   solo guarda la tarjeta; una persona pide el cobro viendo el monto; pasan 1 o 2 días y se puede cancelar; si el
   monto cambia, no se cobra. Reemplaza el «día 3 automático». No existe «cobrar ahora».
   - Estado de los 100 requerimientos, con evidencia: docs/cobro-automatico-100-requerimientos.md.
   - Pruebas: node --test qa/casos/cargo-tarjeta*.test.mjs (147).
   - Falta, en orden: las claves de sandbox de Flow (las saca Felipe) y correr qa/flow-sandbox-tarjeta.mjs;
     aplicar la migración 2026-12-23_tarjeta_autorizacion.sql.
   - Decidido: registrar la tarjeta solo la guarda, no paga nada. Hechos el 45 (marca en Cobranza) y el 90 (aviso si un
     cobro pedido no salió). El 74 (devolver un cargo) queda para la segunda etapa.
3. Contabilidad con «Todas las empresas»: HECHO el 23-12, subido a main, sin migración. Panel general, botón único
   «Extraer del SII», claves y problemas, registro y Excel. Detalle: docs/contabilidad-panel-todas.md.
   Pruebas: node --test qa/casos/contabilidad-todas.test.mjs (32). Falta la primera extracción real: Felipe dice con qué
   meses. Falta decidir si entran las empresas fuera de cartera que declaran F29.
4. Tickets: MEJORADO el 23-12, subido a main, sin migración. Filtros en la dirección web, cambiar varias a la vez y
   deshacer, historial por tarea, «Para ordenar», tablero con cupo por columna, exportar, descripción que no se pisa y
   «limpiar completadas» que archiva en vez de borrar. Auditoría y 150 requerimientos: docs/tickets-150-requerimientos.md.
   Pruebas: node --test qa/casos/tickets-mejoras.test.mjs (30, en base desechable). Las suites antiguas de tareas escriben en
   la base configurada: no se corrieron con estos cambios.
   En Octopus quedó una observación en 32 tareas de Felipe y la tarea «COBRANZA · Cobro con tarjeta», con una hija para
   Matías, una para Víctor y una para Felipe: ahí se leen sus respuestas.
5. Venta de la renta a externos, para enero. Hay 13 preguntas como comentario en la tarea de Octopus; esperar respuesta. Idea de Felipe: el prospecto entra, se revisa su situación (renta, F29,
   declaraciones juradas), ve su precio, contrata, paga, le llega el correo y llena el cuestionario.
   Ya existe: pago por Flow, factura, correo y cuestionario. Falta: la entrada, la revisión, el precio y el descuento.
   Precios netos: enero $150.000, febrero $225.000, marzo $337.500, abril $506.250. Con contabilidad, 50 % menos.
   Falta que Felipe decida: precio de la renta simple sin balance; cómo se revisa a un prospecto (recomendación:
   entrega su clave en el formulario y una persona confirma el resultado antes de mostrarlo); si puede pagar antes
   de que lo demos de alta.

PENDIENTES DE OTROS
- Felipe: la tarea SEGURIDAD en Octopus.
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
