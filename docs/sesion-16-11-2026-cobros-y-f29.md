# Sesión 16-11-2026 · Cobro del Mes y F29

Observaciones de la reunión semanal (pantalla de Víctor). Todo quedó **en local, sin subir**: falta el «súbelo» de Felipe y reiniciar el backend del 4000 (con permiso).

## Resumen

| # | Observación | Estado |
|---|---|---|
| 1 | ¿Dónde se anota un pago parcial en Cobro del Mes? | Ya existía; explicado |
| 2 | En «Transferencia» solo aparecen depósitos de mayo | Explicado. La cartola baja sola al tener clave |
| 3 | El calendario es tosco: debería cerrarse al elegir el día | Hecho |
| 4 | ¿Se le está avisando al cliente que se registró su pago? | Verificado: sí |
| 5 | En IVA · F29 la tabla tiene poco espacio | Hecho |
| 6 | «Comenzar proceso» no dice nada ni de qué mes es | Hecho |
| 7 | Si la clave del SII es incorrecta, debe decir «colocar nueva clave» | Hecho |
| 8 | Extracción masiva y decir cuáles tienen problemas de clave | Hecho |
| 9 | Separar lo extraído para el IVA de lo que muestra la contabilidad | **Falta decidir** |

---

## 1. Pagos parciales en Cobro del Mes

Ya estaban; no se cambió nada. Hay dos caminos, en los botones que aparecen al pasar el mouse por la fila:

- **«Marcar pagada»**
  - Elegir el medio de pago.
  - En el campo «Monto pagado · con IVA», escribir menos que el total.
  - Queda como **abono** y la factura sigue pendiente por la diferencia.
- **«Pagos (n)»**
  - Registra el monto recibido, la fecha y el medio.
  - Muestra la lista de abonos, que se pueden borrar.

El monto va **siempre con IVA**. La factura pasa sola a PAGADA cuando los abonos cubren el total.

## 2. «Transferencia» solo muestra mayo

**Causa.** La cartola de la oficina llega al 29-05-2026 y la lista solo mira 180 días hacia atrás. Además, la cuenta BCI de la oficina (`cuenta_bancaria a3b661e0…`) **nunca tuvo la clave guardada**: el robot del banco no ha corrido nunca. Las 440 filas que hay se subieron a mano.

**Cambio.** Al elegir «Transferencia» con la cartola atrasada (más de 7 días):

- **Si la cuenta tiene la clave guardada:**
  - Se corre el robot del BCI solo y la lista se recarga al terminar.
  - El robot es el mismo de Bancos → sincronizar.
  - No se repite antes de 3 horas.
- **Siempre aparece** el botón «Actualizar cartola ahora».
- **Si no hay clave:** el aviso dice que hay que guardarla en **Bancos → Cuentas**, y que mientras tanto se registre la transferencia a mano.

**Falta (Felipe o Víctor):** guardar una vez el RUT y la clave del BCI de la oficina en Bancos → Cuentas. Es la primera corrida del robot con esa cuenta: hay que mirar que entre bien, porque el banco puede pedir un paso extra de seguridad.

## 3. Calendario nuevo

Componente `src/components/ui/SelectorFecha.jsx`:

- **Cierre:** se cierra solo al elegir el día; también con Esc o con clic afuera.
- **Atajos:** tiene «Hoy» y «Ayer».
- **Escritura:** acepta fechas escritas, como `5/11`, `05-11-2026` o `05112026`.
- **Rangos:** respeta el mínimo y el máximo; por ejemplo, los pagos no aceptan fechas futuras.

Reemplaza al calendario del navegador en los cuatro campos de fecha de Cobro del Mes:

- «Marcar pagada».
- «Pagos».
- La fecha de facturación.
- El pago de varias facturas a la vez.

Lo que se guarda no cambia: sigue siendo `aaaa-mm-dd`.

## 4. Aviso al cliente

Se verificó en la base. El abono de $14.300 al folio 1588 (COMERCIAL OFTATO), que registró Víctor a las 13:48, dejó en la gestión de cobranza: *«Aviso automático de pago registrado ($14.300, quedan $21.400) enviado a pabloceballosmadrid@gmail.com»*. Esa línea solo se escribe si el proveedor de correo acepta el envío.

## 5. Espacio en IVA · F29 (y Previred)

En `declaraciones/comunes.jsx`:

- El encabezado es más bajo.
- Las tarjetas de resumen ocupan una sola línea. La explicación queda en la ayuda del mouse y se ve escrita solo en pantallas grandes.
- Los avisos y los botones de filtro son más delgados.

En IVA · F29, además, se sacaron los filtros que repetían las tarjetas (Por preparar, Por avisar, Esperando pago, Vencidas, Declaradas): las tarjetas ya filtran al hacer clic. Los cuatro filtros que quedan subieron a la fila de la búsqueda.

## 6. «Comenzar proceso» pregunta antes

Antes, el botón comenzaba a ciegas: sin documentos del SII no pasaba nada visible, y no quedaba claro de qué mes era la declaración.

Ahora, desde la fila o desde el detalle, abre una ventana (`ModalComenzar` en `DetalleF29.jsx`) que muestra:

- **El mes que se declara**, en grande, con la fecha de vencimiento y los días que faltan o que pasaron.
- **Los meses anteriores sin cerrar**, si los hay, con un enlace para ir al más antiguo.
- **De dónde salen las cifras:** documentos del SII, Remuneraciones y el mes anterior.
- **Dos opciones:** «Extraer del SII y comenzar» o «Comenzar e ingresar a mano».
- **El problema de clave del cliente**, si lo tiene, con su botón.

Además, el título «Próximo paso» del detalle muestra el mes («F29 de Septiembre 2026»).

## 7 y 8. Claves del SII y extracción masiva

**Clasificación de la falla.** `tipoFallaExtraccion` (`src/lib/declaraciones.js`) separa las fallas por el texto del motivo:

| Tipo | Qué significa | Salida que ofrece la pantalla |
|---|---|---|
| `clave` | El SII rechazó el ingreso | «Colocar nueva clave» |
| `sin_clave` | No hay clave guardada | «Colocar clave» |
| `datos` | Falta el RUT de la empresa o del representante | «Completar RUT» |
| `otro` | Portal caído, timeout, etc. | Se muestra el motivo |

**Servidor** (`iva.controllers.js` y `iva.routes.js`):

- `GET /api/iva/extraer/problemas?periodo=AAAA-MM`
  - Cruza la ficha (falta clave o RUT, sin entrar al SII) con la **última** extracción fallida de cada declaración.
  - Sale del historial, así que no se pierde al reiniciar el servidor.
- `PUT /api/iva/clave-sii/:empresaId` (solo administradores)
  - Guarda la clave del SII y/o el RUT del representante, cifrados.
  - Usa la misma tabla que la ficha del cliente.
  - La bitácora dice quién la cambió, nunca la clave.
- Los errores de la extracción ahora llevan `tipo` y `empresaId`.

**Pantalla:**

- **«Extraer todas».** Extrae del SII todas las del mes que no se han avisado. Se salta las que no tienen datos.
- **Franja «N clientes no se pueden extraer del SII».** Muestra cuántos hay por tipo y se abre en una lista con el botón para cada uno.
- **Ventana de la clave** (`ClavesSii.jsx`).
  - Pide la clave y, si falta, el RUT del representante.
  - Tiene «Guardar y extraer de nuevo».
- **En el detalle,** el problema de clave aparece arriba, con su botón.

**Situación al 16-11 (F29 de octubre, 108 clientes).** Nunca se había corrido una extracción del F29, así que todavía no se sabe si alguna clave guardada está mala. Eso aparece después de la primera extracción. Lo que se sabe sin entrar al SII es que **33 no se pueden extraer porque les faltan datos**:

- **Sin clave del SII ni RUT del representante (24):** SUHOUSE, AWKA, BEDOMAX, CASA RITUAL, ALTAIR, CENTRO INSPIRO, CONSTRUCTORA AJV, ALTAVOZ, FIAMMA COGNITIVA, GLOBALINK, TECNOCIELO, GYF COSMETIC, INTER PACKING FRUITS, INVERSIONES HM, JESÚSTEAMA, MAURICIO SILVA ALIMENTOS, CASTINOX, NOVA TECH, PULITREK, SERVICIOS OVIEDO, SMARTER, SYMMES GONZALEZ INVICTUS, TRANSPORTE MOISES PEREZ y VIMAGU TRUCKS.
- **Solo sin clave (4):** CONSTRUYE B&F, MAESTRANZA CVM, PARTY CARS y PIPAZ SERVICE.
- **Solo sin RUT del representante (5):** AYV INVERSIONES, CAREGIVER, NEW MEDIA PRODUCTION, SERVICIOS Y MAQUINARIAS INDUSTRIALES y MINERALES MADSAL.

El robot entra de a un cliente, a cerca de un minuto por cliente: los 75 aptos tardan alrededor de 1 hora y cuarto.

## 9. Pendiente de decidir: «separar» F29 y contabilidad

Hoy el F29 lee **los mismos documentos** que Ventas y Compras de la contabilidad:

- Tablas `documentos_*_empresa`.
- Para la firma, las tablas base (ver `documentos-libros-por-empresa`).

Por eso no hay nada que comparar: si falta un documento, falta en los dos lados.

**Propuesta:** que la extracción del F29 guarde su propio resumen de lo que dice el SII ese mes (por tipo de documento: neto, IVA y cantidad). Así, el detalle del F29 mostraría una comparación «SII vs. contabilidad» con las diferencias marcadas. **Hay que confirmarlo con Felipe antes de construirlo.**

---

## Archivos tocados

| Archivo | Qué cambió |
|---|---|
| `src/components/ui/SelectorFecha.jsx` | **Nuevo.** Calendario que se cierra al elegir |
| `src/components/facturacion/modals/RegistrarPagoCobro.jsx` | Calendario nuevo; bajar la cartola sola; avisos de la cartola |
| `src/components/facturacion/tabs/CobrosMensuales.jsx` | Calendario nuevo en tres campos |
| `src/services/flow/pagosFlow.js` | `candidatosDeCobro` devuelve `cuentaBanco` (clave guardada, última sincronización) |
| `src/components/declaraciones/comunes.jsx` | Encabezado, tarjetas, avisos y filtros más compactos |
| `src/components/declaraciones/IvaMensual.jsx` | Filtros en la fila de búsqueda, «Extraer todas», franja de problemas, comenzar desde la fila |
| `src/components/declaraciones/DetalleF29.jsx` | `ModalComenzar`, mes visible, aviso de clave con botón |
| `src/components/declaraciones/ClavesSii.jsx` | **Nuevo.** `ModalClaveSii` y `PanelProblemasSii` |
| `src/lib/declaraciones.js` | `tipoFallaExtraccion` y `FALLA_EXTRACCION` |
| `src/controllers/iva.controllers.js` | `problemasExtraccionF29`, `guardarClaveSiiF29`, errores con tipo |
| `src/routes/iva.routes.js` | Las dos rutas nuevas |
| `src/services/declaracionesService.js` | `problemasExtraccionF29Api`, `guardarClaveSiiApi` |

No hay migraciones: todo usa tablas que ya existen.

## Qué se verificó y qué no

**Verificado:**
- `vite build` compila.
- Las rutas del IVA cargan.
- `problemasExtraccionF29` corrido contra la base, en solo lectura: 33 problemas, que calzan con el conteo directo.
- La regla `tipoFallaExtraccion` clasifica bien los 7 mensajes reales del robot (7/7).
- La consulta de `cuentaBanco` funciona.
- El aviso del folio 1588 está en la base.

**No verificado:**
- Nada se vio en el navegador.
- No se probó `guardarClaveSiiF29` (escribe en la base).
- No se corrió el robot del BCI ni el del SII.
- No hay prueba automática nueva en `qa/`.

**Antes de subir conviene:**
1. Probar en local: el calendario, «Comenzar proceso» en un cliente sin documentos y la franja de problemas.
2. Guardar la clave de una empresa de prueba y confirmar que deja de aparecer como «sin clave».
