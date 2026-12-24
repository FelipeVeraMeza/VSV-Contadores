# Contabilidad con «Todas las empresas» · 23-12-2026

Pedido de Felipe: con «Todas las empresas» arriba, el Dashboard de Contabilidad muestra el panel general; un botón extrae todas del SII; queda el registro de las que no se pudieron y cómo cambiarles la clave; y el botón «Extraer del SII» es el mismo en todas las pantallas.

«Servicios postinternos» y «servicio de puesto interno» son el dictado de **Servicio de Impuestos Internos (SII)**.

**Estado:** construido y probado en local, también separado del cobro con tarjeta (compila y pasa solo). Subido a main el 23-12. No necesita migración. La extracción de todas contra el SII real **no se ha corrido**: falta que Felipe diga con qué meses.

**24-12-2026:** la clave se escribe donde falló, la empresa propia no se extrae y se corrigieron 8 errores (más abajo). Construido y probado en local; sin migración.

## Cómo se usa

1. Arriba, «Todas las empresas» → Contabilidad › Dashboard.
2. «Extraer del SII: todas las empresas» → se eligen los meses → «Extraer». Corre en el servidor; se puede cerrar la ventana. Al terminar llega un aviso.
3. «Claves y problemas»: las que no se pudieron, agrupadas por causa, con el campo de la clave en la misma fila. Enter guarda y pasa a la siguiente; arriba aparece «Extraer estas» con las que se guardaron.
   También se puede escribir en la ventana de la extracción, mientras corre (la empresa vuelve a la cola) y al terminar (entra en el próximo intento).
4. «Contabilizar» en una fila elige esa empresa y abre su revisión con el mismo período. Desde el panel no se escribe ningún asiento.

## Requerimientos

| ID | Requerimiento | Estado | Evidencia |
|---|---|---|---|
| CONT-001 | Botón de extracción global en el Dashboard | Hecho | `PanelTodasLasEmpresas.jsx`, `BotonExtraerSii.jsx` |
| CONT-002 | Extraer del SII todas las empresas | Hecho, sin correr en vivo | `extraccionTodas.js`; mismo motor que una empresa (`extraerEmpresaCompleta`) |
| CONT-003 | Una sola operación | Hecho | `POST /api/contabilidad/extraer-todas` |
| CONT-004 | Que entren todos los registros del período | Hecho | El robot compara cada mes con lo que declara el SII. Si falta algo, la empresa queda «Por revisar», no «lista» (`loQueFalto`) |
| CONT-005 | A qué empresa pertenece cada registro | Hecho | Cada empresa entra con su RUT y su clave, y guarda en sus libros |
| CONT-006 | Sin duplicados ni incompletos | Hecho | Lo ya guardado se omite; lo que no se pudo guardar se cuenta y se dice |
| CONT-007 | Elegir el período | Hecho | La misma ventana de una empresa; tope de 12 meses por vez |
| CONT-008 | Resumen del resultado | Hecho | Listas, con problemas, documentos nuevos |
| CONT-009 | Qué empresas fallaron y por qué | Hecho | «Claves y problemas» y el resultado de la ventana |
| CONT-010 | Trazabilidad | Hecho | «Registro»: fecha, hora, quién, meses, resultado y motivo |
| CONT-011 | Exportar | Hecho | Excel con 4 hojas: Empresas, Por mes, Claves y problemas, Registro. No trae documento por documento; eso sigue en cada empresa |
| CONT-012 | Permisos | Hecho | Extraer y cambiar claves: solo Administrador. Ver: Administrador o quien ve solo sus empresas. Cliente: nunca |

## Requerimientos del 24-12-2026, con su pro y su contra

| ID | Requerimiento | Pro | Contra | Estado |
|---|---|---|---|---|
| CONT-013 | Escribir la clave en la fila de la que falló | 34 claves se cargan sin abrir 34 ventanas | Es más fácil guardar una clave equivocada; por eso la guía dice probarla antes en sii.cl | Hecho |
| CONT-014 | Colocar la clave mientras corren las demás | No hay que esperar horas para probarla | La extracción se alarga un poco | Hecho |
| CONT-015 | La empresa propia no se extrae | No sale como problema ni guarda copias que su contabilidad no lee | Sus boletas de honorarios recibidas no llegan solas: hoy hay 0 registradas | Hecho |
| CONT-016 | Una clave rechazada no entra a «todas» | No se arriesga el bloqueo de la cuenta en el SII | Si el SII se equivocó, hay que apretar «Probar igual» | Hecho |
| CONT-017 | Nunca más de 4 a la vez, sumando las sueltas | El servidor no se queda sin recursos | Una suelta puede esperar unos minutos su turno | Hecho |
| CONT-018 | Retomar una extracción que se cortó | Un despliegue ya no la pierde en silencio | El aviso sale 15 minutos después del corte | Hecho |
| CONT-019 | El navegador no ofrece guardar las claves de los clientes | No quedan en un computador de la oficina | Tampoco se autocompletan | Hecho en el campo nuevo; la ventana «Colocar clave» y las del F29 siguen con el tipo antiguo |
| CONT-020 | Que el F29 masivo tampoco reintente una clave rechazada | Misma protección en los dos lados | Cambia el F29, que hoy funciona; se prueba aparte | Propuesto |
| CONT-021 | Pedirle la clave al cliente por un enlace seguro | Nadie la dicta por WhatsApp ni la vuelve a escribir | Hay que construirlo y explicárselo al cliente | Propuesto |
| CONT-022 | Extraer todas solas, de noche | Las cifras amanecen al día | Entra al SII sin que nadie mire; primero tiene que salir bien a mano | Propuesto, no conviene todavía |

## Errores encontrados y corregidos el 24-12-2026

1. La empresa propia salía «Sin clave» y como problema. Con clave habría entrado a la extracción.
2. Cada extracción de todas volvía a probar las claves que el SII ya había rechazado.
3. En el resultado de «todas» no se podía escribir la clave.
4. Guardar la clave de Previred o la del representante hacía pasar por «nueva» una clave del SII rechazada. Ahora se compara la huella del texto cifrado, no la fecha.
5. Una falla del servidor, o un F29 recalculado sin entrar al SII, borraba el aviso de clave rechazada.
6. «Máximo de sesiones» del SII se trataba como clave mala y mandaba a cambiar una correcta.
7. Extraer una empresa suelta mientras corrían todas abría un quinto navegador.
8. Si el servidor se reiniciaba, la extracción se perdía sin aviso; y «saltar las de hoy» fallaba al cruzar la medianoche. Ahora son las últimas 24 horas.

## Reglas que no hay que romper

- **La empresa propia no se extrae.** Sus ventas las emite Octopus y sus compras llegan por Facturación › Historial. Lo decide el servidor (`esEmpresaPropia`), no la pantalla.
- **La clave rechazada se decide en el servidor** (`empresasConSituacion`): aunque la pantalla la pida, no entra.
- **Máximo 4 empresas a la vez.** Con 10 el servidor se quedó sin recursos y 55 fallaron sin entrar al SII (15-12-2026).
- **Una clave rechazada no se reintenta sola:** con varios intentos el SII bloquea la cuenta.
- **Un solo motor y un solo botón.** Si se cambia uno, cambian todos.
- **Las cifras del panel son las de cada empresa.** El SQL de `contabilidadPanel.js` repite las reglas de `src/lib/documento.js`; una prueba con documentos al azar las compara.
- **El mes es el del SII**, no el de la fecha del documento. El dashboard de una empresa usaba la fecha y se corrigió.
- La bitácora guarda quién cambió una clave, nunca la clave.

## Pruebas

- `node --test qa/casos/contabilidad-todas.test.mjs`: 45 pruebas, sobre un Postgres desechable y sin abrir el SII.
- Con datos reales, solo leyendo: 127 de 127 empresas calzan con su propia pantalla en tres rangos de fechas.
- En navegador (1536 px y teléfono): panel, extracción, claves, registro, Excel, aviso y vuelta al panel.

## Falta

1. La primera extracción real, con el rango que diga Felipe. Conviene partir por un mes.
2. Decidir si entran las empresas fuera de cartera que declaran F29: hoy no salen en el selector ni en el panel.
3. Contabilizar varias empresas de una vez: no existe. Cada asiento se revisa dentro de su empresa.
