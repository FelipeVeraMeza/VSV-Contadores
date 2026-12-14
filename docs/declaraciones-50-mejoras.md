# Declaraciones (IVA · F29 y Previred): 50 mejoras con pros y contras · 14-12-2026

Pedido: «agrégale también las cifras a Previred y mejóralos, unos 50 requerimientos».
Las 50 están hechas. Se probaron en el navegador con la pantalla real y datos
simulados; con datos reales todavía no (ver «Falta»).

Cada mejora dice qué se hizo, qué se gana (**Pro**) y qué cuesta (**Contra**).

## Los contras que más pesan

- **Todo el IVA vence el 20.** La franja y el color del vencimiento (16, 29 y 43) pintan la lista entera de ámbar y después de rojo el mismo día, así que pierden fuerza justo cuando más importan.
- **«Sin tasa de PPM» (26) marca hoy a los 350 F29.** No sirve hasta que se carguen las tasas.
- **El CSV cambió de orden (31 y 46).** Una planilla o macro que lea columnas fijas se descuadra.
- **«actualizado HH:MM» (15) es la hora en que el navegador pidió los datos,** no la de la extracción del SII. Puede dar a entender que las cifras del SII están frescas.
- **«Seleccionar las N filtradas» (50) permite actuar sobre filas que no se ven.**
- **Lo repetido quedó en `tablaCifras.jsx`.** Un cambio ahí afecta a las dos listas a la vez.

## Cifras de Previred

**1. El servidor suma las cifras de cada planilla.** Renta imponible, SIS, asignación familiar, cargas y trabajadores con movimiento (`previred.controllers.js`, LEFT JOIN LATERAL sobre `previred_linea`, sin DDL).
- Pro: no hay que tocar la base, y las cifras siempre calzan con las líneas cargadas.
- Contra: se recalcula en cada consulta en vez de guardarse. Con muchas planillas y líneas, la lista tarda más.

**2. «Cifras del mes» en el Dashboard de Previred.** Muestra renta imponible, AFP (con SIS), salud, cesantía, mutual/ISL, CCAF, IPS, asignación familiar y el total a pagar.
- Pro: se ve el total del mes sin abrir planilla por planilla.
- Contra: solo dice algo cuando hay planillas cargadas con líneas. En noviembre no hay ninguna, así que hoy la tarjeta sale vacía.

**3. Cuántas planillas tienen cifras («19 de 22 con cifras»).**
- Pro: una planilla sin trabajar no se lee como si fuera $0.
- Contra: el total igual mezcla planillas completas con vacías. Hay que leer la nota para no confiarse.

**4. «Trabajadores» dice cuántos tuvieron movimiento de personal.**
- Pro: avisa los meses con ingresos, finiquitos o licencias que hay que revisar.
- Contra: cuenta las líneas con código de movimiento distinto de 0, sin decir de qué tipo. Además, depende de que el archivo se haya cargado bien.

**5. «Por resolver»: planillas con errores (urgente), con su lista filtrada.**
- Pro: lo que frena la carga aparece primero.
- Contra: es una línea más en «Por resolver», y repite lo que ya muestra la columna «Carga».

**6. «Por resolver»: clientes con liquidaciones sin aprobar.**
- Pro: evita mandar una planilla con remuneraciones que nadie revisó.
- Contra: depende de que el equipo marque la aprobación en la app. Si no lo hace, el aviso sale siempre y se vuelve ruido.

**7. «Por resolver»: clientes sin clave de Previred.**
- Pro: se pide la clave antes del día de pago, no ese mismo día.
- Contra: un cliente que paga Previred por su cuenta aparece como pendiente para siempre.

## Dashboard (IVA y Previred)

**8. Las cifras del IVA dicen si subieron o bajaron contra el mes anterior (▲ 12 % / ▼ 4 %).**
- Pro: un salto raro salta a la vista, por ejemplo un cliente que no declaró ventas.
- Contra: al abrir el Dashboard se pide también el mes anterior, y la primera carga es más lenta.

**9. La misma comparación en Previred.**
- Pro y contra: los mismos del 8.

**10. Solo se comparan los clientes que tienen cifras en los dos meses.** El globo dice cuántos son y muestra los montos de antes y de ahora.
- Pro: un mes a medio extraer no aparece como una caída del 85 %.
- Contra: deja fuera a los clientes nuevos y a los que se fueron. Por eso la variación no calza con la diferencia entre los dos totales, y eso puede confundir.

**11. Tocar una cifra del IVA abre la lista ordenada por esa columna, de mayor a menor.**
- Pro: «¿quién explica este total?» se responde en un clic.
- Contra: reemplaza el orden que el usuario tenía. Además, nada indica que la cifra se puede tocar hasta pasarle el mouse encima.

**12. Lo mismo en Previred.**
- Pro y contra: los mismos del 11.

**13. Botón para descargar las cifras del IVA en CSV** (total, clientes comparados y mes anterior).
- Pro: el resumen se lleva a Excel o a un correo sin copiar a mano.
- Contra: es un botón y un formato más que mantener cuando cambien las cifras.

**14. Lo mismo en Previred.**
- Pro y contra: los mismos del 13.

**15. Cada módulo dice a qué hora se trajeron sus cifras («actualizado 18:44»).**
- Pro: se sabe si la pantalla lleva horas abierta sin refrescar.
- Contra: es la hora en que el navegador pidió los datos, no la de la extracción del SII. Puede dar a entender que las cifras del SII están al día cuando no lo están.

**16. El vencimiento se pinta ámbar cuando quedan 3 días o menos y rojo cuando ya pasó.**
- Pro: la urgencia se ve sin leer fechas.
- Contra: todo el IVA vence el 20, así que todo cambia de color a la vez. Además, el aviso es solo de color, y quien no distingue bien los colores se lo pierde.

**17. Cada etapa dice, al pasar el mouse, qué porcentaje del mes representa.**
- Pro: da la proporción sin llenar la tarjeta de números.
- Contra: solo funciona con mouse; en celular o tablet no se ve.

**18. Un mes sin comenzar dice «El mes todavía no comienza» en vez de «0 de 0».**
- Pro: se entiende de inmediato.
- Contra: casi ninguno. Solo cubre el caso de cero declaraciones; un mes con dos creadas ya muestra el avance normal.

**19. Mientras carga se ve un esqueleto con la forma de la página: nada salta cuando llegan los datos.**
- Pro: la carga se siente más rápida y ordenada.
- Contra: si la página cambia y nadie actualiza el esqueleto, este deja de parecerse a la página real.

**20. «Por pagar entre todos» quedó en «Por pagar».** En Previred se cortaba.
- Pro: cabe en una línea en los dos módulos.
- Contra: sin «entre todos», alguien puede leerlo como el monto de un solo cliente.

## Lista del IVA

**21. Fila de totales al pie, como en la planilla de trabajo.**
- Pro: el total de cada columna está a la vista sin sacar la calculadora.
- Contra: suma todo lo filtrado, todas las páginas incluidas, no solo la página visible. Quien sume la página a mano no va a llegar al mismo número; el pie lo avisa («Total de N clientes»), pero hay que leerlo.

**22. Menú «Columnas» para ocultar cifras.** Muestra cuántas se ven (8/9) y no deja ocultarlas todas.
- Pro: cada uno deja la tabla tan densa como la necesite.
- Contra: se recuerda por navegador, no por usuario, y en otro computador vuelven a aparecer todas. Una columna oculta también se puede olvidar; el contador 8/9 ayuda, pero no lo resuelve.

**23. Filtro «Con impuesto a pagar».**
- Pro: muestra de una vez a quién hay que avisarle que pague.
- Contra: los filtros pasan de 9 a 13 opciones y cuesta más encontrar el que se busca.

**24. Filtro «Con remanente (más compras)».**
- Pro: responde directo a «¿quién tuvo más compras que ventas?».
- Contra: depende de que el remanente venga del SII. Si la extracción quedó incompleta, ese cliente no aparece aunque haya comprado más.

**25. Filtro «Sin movimiento».**
- Pro: esos clientes se revisan rápido y se despachan juntos.
- Contra: depende de que la declaración esté marcada así. Un F29 todavía sin extraer no cae aquí, aunque al final resulte sin movimiento.

**26. Filtro «Sin tasa de PPM».**
- Pro: deja a la vista lo que hoy frena el PPM.
- Contra: hoy marca a los 350 F29, porque ninguno tiene tasa cargada. No sirve hasta que se carguen las tasas.

**27. Al pasar el mouse por el impuesto a pagar se ve su desglose:** IVA, PPM, retención de honorarios e impuesto único.
- Pro: se entiende de dónde sale el total sin abrir el detalle.
- Contra: solo funciona con mouse.

**28. «sin movimiento» bajo el nombre del cliente cuando corresponde.**
- Pro: se ve sin abrir la fila.
- Contra: esa fila queda más alta y la tabla un poco menos pareja.

**29. Franja de 3 px en el borde de la fila: roja si venció, ámbar si vence en 3 días o menos.**
- Pro: se ve sin leer la columna «Vence».
- Contra: con todo el IVA venciendo el 20, alrededor de esa fecha la lista entera queda con franja. También es solo color.

**30. Los encabezados de cifras explican qué son (con el código del formulario) al pasar el mouse.**
- Pro: el código del SII queda a mano para quien está aprendiendo.
- Contra: solo funciona con mouse, y el subrayado punteado agrega algo de ruido visual a los encabezados.

**31. El CSV del IVA agrega débito fiscal, crédito fiscal, «sin movimiento» y los meses del PPM acumulado, y sale en el orden de la tabla.**
- Pro: trae más datos para cuadrar en Excel.
- Contra: cambió el orden de las columnas, y una planilla o macro que lea columnas fijas se descuadra.

**32. La columna «Acciones» (el botón del próximo paso) queda fija a la derecha.** Con tantas cifras se iba fuera de la pantalla.
- Pro: el próximo paso siempre está a un clic.
- Contra: ocupa unos 180 px fijos, y en un notebook queda menos espacio para las cifras.

**33. El ancho de la tabla se ajusta a las columnas que se ven.**
- Pro: no quedan espacios vacíos al ocultar columnas.
- Contra: al ocultar o mostrar una columna, la tabla cambia de ancho y el scroll horizontal puede saltar.

## Lista de Previred

**34. Columnas de cifras, todas ordenables:** trabajadores, renta imponible, AFP, salud, cesantía, mutual/ISL, CCAF, IPS y asignación familiar.
- Pro: la lista se parece a la planilla de trabajo del equipo.
- Contra: la tabla queda mucho más ancha, y en un notebook hay que usar el scroll horizontal.

**35. La casilla y el cliente quedan fijos a la izquierda.**
- Pro: al moverse a la derecha no se pierde de qué cliente es la fila.
- Contra: en una pantalla angosta, entre lo fijo a la izquierda y «Acciones» a la derecha queda poco espacio para las cifras.

**36. «Acciones» fija a la derecha.**
- Pro y contra: los mismos del 32.

**37. Fila de totales al pie.**
- Pro y contra: los mismos del 21. Además, las planillas sin cargar suman $0.

**38. Menú «Columnas», igual que en el IVA.**
- Pro y contra: los mismos del 22. Cada módulo recuerda sus columnas por separado.

**39. Filtro «Con errores».** Cuenta solo las planillas que no se han cargado: en una ya pagada, un error viejo no frena nada.
- Pro: no hay falsas alarmas por planillas que ya se pagaron.
- Contra: si alguien marca como cargada una planilla que todavía tenía errores, deja de aparecer en el filtro.

**40. Filtro «Liquidaciones sin aprobar».**
- Pro y contra: los mismos del 6.

**41. Filtro «Sin clave de Previred».**
- Pro y contra: los mismos del 7.

**42. Filtro «Con movimientos de personal».**
- Pro: junta los clientes con ingresos o finiquitos para revisarlos antes de pagar.
- Contra: no dice qué tipo de movimiento es; hay que abrir la planilla.

**43. Franja de vencidas y por vencer, como en el IVA.**
- Pro: la urgencia se ve igual en los dos módulos.
- Contra: es solo color, igual que en el 29.

**44. Las advertencias se ven bajo «Carga Previred».** No frenan la carga, pero conviene mirarlas.
- Pro: se revisan antes de cargar, no después del rechazo.
- Contra: algunas advertencias son menores y pueden alarmar de más. Si salen siempre, el equipo aprende a ignorarlas.

**45. La columna «Liquidaciones» se puede ordenar.**
- Pro: deja juntas las que faltan por aprobar.
- Contra: es poco probable que se use mucho, y es un orden más que mantener.

**46. El CSV de Previred agrega renta imponible, SIS, CCAF, IPS, asignación familiar, cargas, movimientos, advertencias y si el cliente tiene clave.**
- Pro: trae todo lo necesario para cuadrar en Excel.
- Contra: igual que en el 31, cambió el orden de las columnas.

**47. Bajo el nombre ya no se repite «N trab.», que ahora tiene su propia columna.** En su lugar dice «N con movimiento».
- Pro: no se repite el dato, y lo que queda bajo el nombre es lo que hay que mirar.
- Contra: si se oculta la columna «Trab.», la cantidad de trabajadores desaparece de la fila.

## Las dos listas

**48. El buscador encuentra por RUT, con o sin puntos y guion, o por un pedazo del RUT.** «Inversiones 2020» no busca por RUT. «/» enfoca el buscador desde cualquier parte, y ✕ o Esc lo limpian.
- Pro: el cliente se encuentra con el RUT tal como viene en el correo o en el SII.
- Contra: el RUT necesita al menos 3 dígitos. El atajo «/» no se ve si nadie lo cuenta.

**49. El orden y la búsqueda quedan guardados en la dirección de la página.** Recargar o volver atrás no los pierde, y el enlace se puede compartir con el mismo orden. Además, «Limpiar filtros» ahora también limpia la búsqueda; antes hacía dos cambios seguidos y el segundo deshacía el primero.
- Pro: lo que uno estaba mirando no se pierde, y se puede mandar a un compañero tal cual.
- Contra: cada tecla reescribe la dirección (sin llenar el historial). Además, la búsqueda sigue puesta al cambiar de mes, y alguien puede creer que el mes está vacío cuando en realidad el filtro sigue activo.

**50. «Seleccionar las N filtradas» aparece al marcar toda la página,** para actuar sobre todas sin ir de página en página.
- Pro: una acción masiva sobre 32 clientes se hace en un paso.
- Contra: se puede actuar sobre filas que no se están viendo. Conviene mirar bien el filtro antes de confirmar.

## Además

**Encabezados alineados.** Los encabezados ordenables quedaban 2 px desfasados; ahora todos están a la misma altura.
- Pro: la tabla se ve pareja.
- Contra: ninguno.

**Lo repetido entre las dos listas quedó en un solo archivo: `src/components/declaraciones/tablaCifras.jsx`.**
- Pro: el buscador, las columnas, los totales y la franja se arreglan una vez y quedan iguales en los dos módulos.
- Contra: un cambio pensado para el IVA también cambia Previred, así que hay que probar las dos listas.

## Cómo se probó

- Las consultas nuevas de las dos listas se corrieron contra Postgres (solo lectura).
- El build de Vite pasa, y ESLint no encuentra variables sin definir ni sin usar en los archivos tocados.
- La pantalla real, con sesión y API simuladas en el navegador (Puppeteer), pasó 17 de 17 pruebas:
  - las cifras y variaciones aparecen;
  - el clic en una cifra ordena la lista;
  - el RUT se encuentra con y sin puntos;
  - «/» y Esc funcionan;
  - las columnas ocultas se recuerdan;
  - el total del pie es la suma de la columna;
  - los filtros nuevos filtran;
  - se pueden seleccionar todas las filtradas;
  - Previred se ordena desde la dirección.
- Se sacaron capturas a 1280 y 1440 de ancho. Los archivos de la demo se borraron.

## Falta

- Probarlo con datos reales. En noviembre no hay planillas de Previred y casi ningún F29 tiene cifras: falta cargar la tasa de PPM y extraer del SII.
- La comparación con el mes anterior va a servir recién cuando haya dos meses seguidos con cifras de los mismos clientes.
- Reiniciar el backend y desplegar.
