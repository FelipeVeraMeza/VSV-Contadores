# Contabilidad con «Todas las empresas» · 23-12-2026

Pedido de Felipe: con «Todas las empresas» arriba, el Dashboard de Contabilidad muestra el panel general; un botón extrae todas del SII; queda el registro de las que no se pudieron y cómo cambiarles la clave; y el botón «Extraer del SII» es el mismo en todas las pantallas.

«Servicios postinternos» y «servicio de puesto interno» son el dictado de **Servicio de Impuestos Internos (SII)**.

**Estado:** construido y probado en local, también separado del cobro con tarjeta (compila y pasa solo). Subido a main el 23-12. No necesita migración. La extracción de todas contra el SII real **no se ha corrido**: falta que Felipe diga con qué meses.

## Cómo se usa

1. Arriba, «Todas las empresas» → Contabilidad › Dashboard.
2. «Extraer del SII: todas las empresas» → se eligen los meses → «Extraer». Corre en el servidor; se puede cerrar la ventana. Al terminar llega un aviso.
3. «Claves y problemas»: las que no se pudieron, agrupadas por causa, con «Cambiar clave» en la fila y «Guardar y extraer de nuevo».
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

## Reglas que no hay que romper

- **Máximo 4 empresas a la vez.** Con 10 el servidor se quedó sin recursos y 55 fallaron sin entrar al SII (15-12-2026).
- **Una clave rechazada no se reintenta sola:** con varios intentos el SII bloquea la cuenta.
- **Un solo motor y un solo botón.** Si se cambia uno, cambian todos.
- **Las cifras del panel son las de cada empresa.** El SQL de `contabilidadPanel.js` repite las reglas de `src/lib/documento.js`; una prueba con documentos al azar las compara.
- **El mes es el del SII**, no el de la fecha del documento. El dashboard de una empresa usaba la fecha y se corrigió.
- La bitácora guarda quién cambió una clave, nunca la clave.

## Pruebas

- `node --test qa/casos/contabilidad-todas.test.mjs`: 32 pruebas, sobre un Postgres desechable y sin abrir el SII.
- Con datos reales, solo leyendo: 127 de 127 empresas calzan con su propia pantalla en tres rangos de fechas.
- En navegador (1536 px y teléfono): panel, extracción, claves, registro, Excel, aviso y vuelta al panel.

## Falta

1. La primera extracción real, con el rango que diga Felipe. Conviene partir por un mes.
2. Decidir si entran las empresas fuera de cartera que declaran F29: hoy no salen en el selector ni en el panel.
3. Contabilizar varias empresas de una vez: no existe. Cada asiento se revisa dentro de su empresa.
