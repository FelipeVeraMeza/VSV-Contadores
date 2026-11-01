# VSV PRO · Propuesta de diseño módulo por módulo

> Fuente: `docs/auditoria-diseno/fuente/modulos.py` (el PDF sale del mismo archivo).
> Diagnóstico general y sistema de diseño: `Auditoria_Diseno_VSV_PRO.pdf`.

## Antes de editar · nueve reglas

1. **Primero los tokens.** Ninguna pantalla se toca antes de que existan en Tailwind los colores, la escala de letra, radios y sombras del sistema (Fase 0).
2. **Un componente, muchos usos.** Si una pieza se repite (botón, KPI, estado, vacío, error, toast), se usa el componente del sistema; no se copia y ajusta.
3. **Nada bajo 12 px.** Texto que se lee: mínimo 12 px. MAYÚSCULAS solo en títulos de sección de 11 px.
4. **Color con significado.** Verde = acción principal y éxito; ámbar = por vencer; rojo = vencido/error; azul = en proceso; morado = IA. El módulo no tiene color propio.
5. **Movimiento corto.** 100–250 ms, ease-out, respetar «reducir movimiento». Esqueletos en vez de spinners.
6. **Nunca un error técnico.** Ni «undefined», ni «NaN», ni trazas. Formato seguro de cifras y componente de error con Reintentar.
7. **Español de Chile, sin jerga.** Sin «búnker», sin inglés, mayúscula inicial. Decir qué pasó y qué hacer.
8. **Antes y después.** Cada pantalla se captura antes y después (escritorio y móvil) y se revisa contra la lista de control.
9. **No tocar la lógica.** El rediseño cambia presentación. Rutas, servicios y permisos no se modifican en la misma tarea.

## Resumen

| Módulo | Prioridad | Esfuerzo | Fase | Lo nuevo más valioso |
|---|---|---|---|---|
| Acceso (login) | Media | S | 1 | «Recordar este equipo» (sesión de 30 días en equipos de confianza). |
| Inicio (Dashboard) | Alta | M | 2 | Indicadores personalizables (cada persona elige qué ve). |
| CRM · Panel, clientes y prospectos | Alta | M | 2 | Vista Kanban del embudo de prospectos (arrastrar entre etapas). |
| CRM · Interacciones, catálogo y métricas | Media | S | 2 | Comparar planes lado a lado y simular el precio de un cliente por tramo. |
| Administración | Media | S | 2 | Pantalla de Auditoría con filtros (fecha, persona, módulo) y exportar (RF-145/146). |
| Facturación · Cobro del mes y emisión | Alta | L | 3 | Vista previa del PDF antes de emitir. |
| Facturación · Historial y envíos | Alta | M | 3 | Reenviar con un clic desde la fila, con estado (enviado, abierto, rebotado). |
| Comunicaciones | Media | M | 3 | Variables visibles como chips ({empresa}, {monto}, {vence}) al redactar. |
| Tickets y tareas | Media | M | 3 | Vista calendario de vencimientos. |
| Declaraciones · F29 y Previred | Media | S | 3 | Vista calendario con los vencimientos de toda la cartera. |
| Bancos y tesorería | Media | S | 3 | Conciliación por arrastre: soltar un pago sobre una factura. |
| Contabilidad | Alta | L | 4 | Cierre de período con candado visible por mes (RF-103). |
| Recursos humanos | Alta | M | 4 | Asistente de cierre de remuneraciones paso a paso (movimientos → liquidaciones → aprobación → Previred → centralización). |
| Operación Renta | Alta | L | 4 | Diseñarlo con el patrón de Declaraciones (estado por empresa, vencimientos, avance) cuando se construya (RF-112). |
| Oficina virtual | Baja | S | 4 | Vista de embudo visual con conversión entre etapas. |
| Mi perfil | Baja | S | 5 | Preferencias: modo oscuro, densidad, voz del asistente, notificaciones. |
| Documentación | Baja | S | 5 | Preguntarle a VSV AI sobre la documentación («¿cómo se hace el cierre de mes?»). |
| VSV AI (ya rediseñado) | Hecho | — | Hecho | Búsqueda global Ctrl+K que también pueda preguntarle a VSV AI. |

## 01 · Acceso (login)

Prioridad **Media** · esfuerzo **S** · fase 1

![Acceso (login)](capturas/login.png)

**Cómo se ve hoy**

- Pantalla limpia y centrada: buena base.
- Todo en MAYÚSCULAS con espaciado ancho («SISTEMA DE GESTIÓN CENTRAL», «ENTRAR AL SISTEMA»).
- Textos en inglés: «SECURE ACCESS», «VSV PRO V2.0».
- El campo RUT pide «sin puntos y sin dígito verificador»: obliga a recordar una regla.
- Error de conexión dice «Búnker inaccesible».

**Propuesta**

- Frases en mayúscula inicial: «Entrar», «¿Olvidaste tu clave?».
- RUT que acepta cualquier formato (con o sin puntos, con o sin DV) y lo normaliza solo.
- Mensajes de error claros: «RUT o clave incorrectos», «No pudimos conectar».
- Quitar el pie en inglés y la versión.

**Funciones y modalidades nuevas**

- «Recordar este equipo» (sesión de 30 días en equipos de confianza).
- Segundo factor para administradores (RF-010).
- Indicador de bloqueo de mayúsculas en la clave.

## 02 · Inicio (Dashboard)

Prioridad **Alta** · esfuerzo **M** · fase 2

![Inicio (Dashboard)](capturas/dashboard.png)

**Cómo se ve hoy**

- Título «Dashboard Principal» en inglés y saludo que ocupa espacio.
- Íconos en cuadros de colores con degradé (verde, rojo, azul, morado).
- Gráficos vacíos con texto técnico: «Los datos se cargarán dinámicamente».
- «Actividad reciente» casi siempre vacía.
- En móvil, un indicador por pantalla.

**Propuesta**

- Mismo estilo que el Panel comercial del CRM: secciones con nombre (Dinero, Estado, Pendientes).
- Cada indicador con comparación vs. mes anterior y una línea de tendencia.
- «Requiere atención»: F29 vencidos, cobros por vencer, Previred pendientes, en un solo lugar.
- Grilla 2×2 en móvil.

**Funciones y modalidades nuevas**

- Indicadores personalizables (cada persona elige qué ve).
- El resumen del día de VSV AI como tarjeta al abrir.
- Exportar el tablero a PDF para enviar a un cliente.

## 03 · CRM · Panel, clientes y prospectos

Prioridad **Alta** · esfuerzo **M** · fase 2

![CRM · Panel, clientes y prospectos](capturas/modulos/CRM-dashboard.jpg)

**Cómo se ve hoy**

- El Panel comercial es la mejor pantalla de la app: ordenado, con secciones y cifras grandes.
- Clientes y Prospectos con títulos en MAYÚSCULAS negrita y barras de 8–9 filtros chicos.
- Ver el detalle de un cliente cambia de vista: se pierde el filtro y la posición.
- El menú activo de CRM es rosado; nada más en la app lo es.

**Propuesta**

- Panel comercial = modelo de todo el sistema (tipografía, tarjetas, secciones).
- Filtros principales como pestañas (Activos · Con deuda · F29 pendiente) y el resto en «Más filtros».
- Detalle del cliente en un panel lateral sobre la lista.
- Estados con los cuatro colores con significado (al día, por vencer, vencido, en proceso).

**Funciones y modalidades nuevas**

- Vista Kanban del embudo de prospectos (arrastrar entre etapas).
- Acciones masivas con barra flotante al seleccionar (asignar, etiquetar, enviar correo).
- Línea de tiempo del cliente: facturas, pagos, correos, WhatsApp y notas en un solo hilo.

## 04 · CRM · Interacciones, catálogo y métricas

Prioridad **Media** · esfuerzo **S** · fase 2

![CRM · Interacciones, catálogo y métricas](capturas/modulos/CRM-interacciones.jpg)

**Cómo se ve hoy**

- Métricas muestra un aviso «DATOS DE EJEMPLO» y gráficos vacíos: confunde.
- Seis indicadores con íconos de colores en la esquina, cada uno distinto.
- Catálogo: tabla vacía con encabezados grises poco legibles.
- Interacciones: filtros por canal claros (buen patrón).

**Propuesta**

- Nunca mostrar datos de ejemplo: un vacío útil que explique qué falta para ver el gráfico.
- Indicadores sin íconos decorativos, con la cifra como protagonista.
- Catálogo como tarjetas de plan (precio, tramos, empresas que lo usan).

**Funciones y modalidades nuevas**

- Comparar planes lado a lado y simular el precio de un cliente por tramo.
- Registrar una interacción en un clic desde la ficha («Llamé», «Escribí»).

## 05 · Oficina virtual

Prioridad **Baja** · esfuerzo **S** · fase 4

![Oficina virtual](capturas/modulos/ov-solicitudes.jpg)

**Cómo se ve hoy**

- Solicitudes: lista simple, con filtros de fecha nativos del navegador (mm/dd/yyyy, formato de EE. UU.).
- Embudo: con datos incompletos la pantalla se cae y muestra el error técnico.
- Menú propio con 5 secciones para un flujo que es lineal (pago → contrato → firma).

**Propuesta**

- Selector de fechas en formato chileno (dd-mm-aaaa) y rangos rápidos («Este mes»).
- Cada solicitud como tarjeta con su avance (Pagó · Contrato · Firmó · Activa).
- Gráficos protegidos contra datos faltantes.

**Funciones y modalidades nuevas**

- Vista de embudo visual con conversión entre etapas.
- Aviso automático cuando una solicitud se queda detenida más de 48 h.

## 06 · Comunicaciones

Prioridad **Media** · esfuerzo **M** · fase 3

![Comunicaciones](capturas/modulos/comunicaciones-correo.jpg)

**Cómo se ve hoy**

- Correo: buena estructura de tres columnas (carpetas, lista, lectura).
- Subtítulos en MAYÚSCULAS espaciadas («LO QUE LLEGA, LO QUE SALE…»): bonitos pero difíciles de leer.
- Plantillas: editor completo, pero el botón «Crear plantilla» queda abajo y deshabilitado sin explicar por qué.
- WhatsApp y Reuniones con buenos estados vacíos (explican y ofrecen la acción).

**Propuesta**

- Unificar Correo y WhatsApp en una «Bandeja» con filtro por canal.
- Explicar qué falta para habilitar un botón («Ponle nombre y asunto»).
- Vista previa de la plantilla con datos de un cliente real antes de guardar.

**Funciones y modalidades nuevas**

- Variables visibles como chips ({empresa}, {monto}, {vence}) al redactar.
- Programar envíos y ver el estado de entrega por destinatario.
- Redactar con VSV AI («escribe un recordatorio amable para TELEX»).

## 07 · Tickets y tareas

Prioridad **Media** · esfuerzo **M** · fase 3

![Tickets y tareas](capturas/modulos/tareas-inicio.jpg)

**Cómo se ve hoy**

- Inicio con buen saludo («Hola Felipe, tienes 3 tareas atrasadas») y columnas por urgencia.
- El módulo se llama «Tickets» en el menú y «Tareas» en las pantallas.
- Menú activo morado.
- Lista, Tablero y Árbol como pestañas pequeñas: no se descubre que existen.

**Propuesta**

- Un solo nombre: «Tareas».
- Selector de vista visible con íconos y nombre (Lista · Tablero · Árbol · Calendario).
- Detalle de la tarea en panel lateral, sin salir de la lista.

**Funciones y modalidades nuevas**

- Vista calendario de vencimientos.
- Crear tarea escribiendo en lenguaje natural («Revisar F29 TELEX el viernes para Cata»).
- Plantillas de cierre mensual que se generan solas el día 1.

## 08 · Contabilidad

Prioridad **Alta** · esfuerzo **L** · fase 4

![Contabilidad](capturas/modulos/contabilidad-compras.jpg)

**Cómo se ve hoy**

- Las 8 secciones requieren elegir una empresa: con «Todas las empresas» se muestra el mensaje «ELIGE UNA EMPRESA».
- El mensaje explica bien el porqué, pero obliga a ir al selector de arriba.
- Submenú largo (8 ítems) en 9–10 px.
- Tablas densas: el lugar donde más importa la legibilidad.

**Propuesta**

- Selector de empresa DENTRO del mensaje vacío: elegir sin moverse.
- Recordar la última empresa con que se trabajó en contabilidad.
- Densidad «compacta» por defecto en este módulo, con letra de 13 px y números tabulares.
- Agrupar el submenú: Libros (Compras, Ventas, Honorarios) · Tesorería (Recaudaciones, Pagos) · Cierre (Centralización, Apertura) · Reportes.

**Funciones y modalidades nuevas**

- Cierre de período con candado visible por mes (RF-103).
- Atajos de teclado para registrar comprobantes (Tab, Enter, Ctrl+S).
- Indicador «cuadrado / descuadrado» siempre visible al editar un asiento.

## 09 · Facturación · Cobro del mes y emisión

Prioridad **Alta** · esfuerzo **L** · fase 3

![Facturación · Cobro del mes y emisión](capturas/modulos/facturacion-cobros.jpg)

**Cómo se ve hoy**

- Cobro del mes: barra con más de 15 botones y pestañas de 9–10 px; difícil saber por dónde empezar.
- Emitir DTE: tarjetas grandes con íconos de colores y «CÓDIGO SII: 33» en letra de máquina de escribir.
- Guía de despacho y Boleta marcadas «EN PROCESO»: se ven como opciones que no funcionan.
- El menú activo es naranjo-rojo, el mismo color que se usa para errores.

**Propuesta**

- Cobro del mes como asistente de 3 pasos: Revisar → Emitir → Enviar, con el avance arriba.
- Acciones secundarias en un menú «⋯»; solo la acción del paso actual en verde.
- Emitir: lista simple de tipos de documento; lo no disponible, oculto o explicado («Disponible en 2027»).

**Funciones y modalidades nuevas**

- Vista previa del PDF antes de emitir.
- Duplicar la factura del mes pasado de un cliente con un clic.
- Barra de progreso de la emisión masiva que se puede dejar corriendo y seguir trabajando.

## 10 · Facturación · Historial y envíos

Prioridad **Alta** · esfuerzo **M** · fase 3

![Facturación · Historial y envíos](capturas/modulos/facturacion-documentos.jpg)

**Cómo se ve hoy**

- Historial se llama «Bóveda de documentos» y el vacío dice «BÓVEDA VACÍA» en itálica mayúscula.
- Envío de facturas: la pantalla más densa de la app (contadores, 6 pestañas, 5 filtros, acciones masivas).
- Resumen de facturación: con datos incompletos se cae y muestra el error técnico.

**Propuesta**

- «Historial de documentos» a secas; vacío útil: «No hay facturas con estos filtros · Limpiar filtros».
- Envíos: separar «Qué falta enviar» (acción) de «Historial de envíos» (consulta).
- Proteger el Resumen contra datos faltantes y mostrar un error amable con Reintentar.

**Funciones y modalidades nuevas**

- Reenviar con un clic desde la fila, con estado (enviado, abierto, rebotado).
- Filtro guardado: «Mis clientes con factura sin enviar».

## 11 · Declaraciones · F29 y Previred

Prioridad **Media** · esfuerzo **S** · fase 3

![Declaraciones · F29 y Previred](capturas/modulos/declaraciones-iva.jpg)

**Cómo se ve hoy**

- El mejor patrón de la aplicación: tarjetas de estado con conteo, filtros con número, tabla y paginación.
- Vacío útil: explica qué hacer y ofrece «Comenzar proceso del mes».
- F29 y Previred se ven iguales: consistencia real.

**Propuesta**

- Conservar casi todo; solo aplicar los tokens de color y tipografía.
- Usar este patrón (estados → filtros → tabla) como plantilla para Cobro del mes y RRHH.

**Funciones y modalidades nuevas**

- Vista calendario con los vencimientos de toda la cartera.
- Avisar al cliente desde la fila con plantilla y vista previa.
- Semáforo por responsable: quién tiene más atrasos.

## 12 · Recursos humanos

Prioridad **Alta** · esfuerzo **M** · fase 4

![Recursos humanos](capturas/modulos/rrhh.jpg)

**Cómo se ve hoy**

- Indicador que muestra «undefined / u…» y «undefined% vs mes anterior» cuando falta un dato.
- Paleta morada propia, distinta del resto de la app.
- Muchos íconos de colores en tarjetas y accesos rápidos.
- Buen contenido: estado del período, vencimientos, alertas, acciones rápidas.

**Propuesta**

- Formato seguro de cifras: «—» cuando no hay dato, nunca «undefined».
- Mismos colores y tarjetas que el resto (el morado se reserva para la IA).
- Ordenar la pantalla como Declaraciones: estado del período → pendientes → acciones.

**Funciones y modalidades nuevas**

- Asistente de cierre de remuneraciones paso a paso (movimientos → liquidaciones → aprobación → Previred → centralización).
- Ficha del trabajador en panel lateral con su historial.

## 13 · Operación Renta

Prioridad **Alta** · esfuerzo **L** · fase 4

![Operación Renta](capturas/modulos/operacion-renta.jpg)

**Cómo se ve hoy**

- Título en itálica mayúscula pesada «MÓDULO DE OPERACIÓN RENTA».
- Aviso honesto de que el módulo no está construido (bien).
- Tarjetas «Sin datos» y un «Asistente IA tributario» que no hace nada.
- Botón «Generar borrador F22» visible aunque no funciona.

**Propuesta**

- Mientras no exista: una sola pantalla de «Próximamente» con qué hará y cuándo.
- Reemplazar el «Asistente IA tributario» por VSV AI, que ya existe.
- No mostrar botones que no funcionan.

**Funciones y modalidades nuevas**

- Diseñarlo con el patrón de Declaraciones (estado por empresa, vencimientos, avance) cuando se construya (RF-112).

## 14 · Bancos y tesorería

Prioridad **Media** · esfuerzo **S** · fase 3

![Bancos y tesorería](capturas/bancos.png)

**Cómo se ve hoy**

- Buen diseño: estados como pestañas con conteo y monto, aviso amarillo cerrable.
- Título con dos íconos (escudo morado y banco): uno sobra.
- Selectores nativos del navegador para filtros.

**Propuesta**

- Un solo ícono; filtros con el componente de la app.
- Mostrar la factura sugerida al lado de cada pago con «Aceptar» en un clic.

**Funciones y modalidades nuevas**

- Conciliación por arrastre: soltar un pago sobre una factura.
- Saldo banco vs. saldo contable con la diferencia destacada (RF-132).

## 15 · Administración

Prioridad **Media** · esfuerzo **S** · fase 2

![Administración](capturas/admin.png)

**Cómo se ve hoy**

- Dos tarjetas con listas de pendientes: clara.
- Imprime «undefined activos» cuando falta un dato.
- Menú activo amarillo.
- No hay pantalla de auditoría (RF-145).

**Propuesta**

- Conteo junto a cada ítem («Sin giro · 12») y clic para ver esas empresas filtradas.
- Formato seguro de cifras.

**Funciones y modalidades nuevas**

- Pantalla de Auditoría con filtros (fecha, persona, módulo) y exportar (RF-145/146).
- Revisión trimestral de accesos: quién tiene qué módulo, firmada por jefatura.

## 16 · Mi perfil

Prioridad **Baja** · esfuerzo **S** · fase 5

![Mi perfil](capturas/modulos/perfil.jpg)

**Cómo se ve hoy**

- Tarjeta de cabecera grande con sombra fuerte y un escudo decorativo.
- Banda «SEGURIDAD» morada.
- Credenciales SII en la misma pantalla que los datos personales.

**Propuesta**

- Pestañas: Datos · Seguridad · Credenciales SII · Preferencias.
- Sombras suaves; sin decoración de fondo.

**Funciones y modalidades nuevas**

- Preferencias: modo oscuro, densidad, voz del asistente, notificaciones.
- Sesiones abiertas con «Cerrar en todos los equipos» (RNF-011).

## 17 · Documentación

Prioridad **Baja** · esfuerzo **S** · fase 5

![Documentación](capturas/documentacion.png)

**Cómo se ve hoy**

- Lectura de los documentos del sistema dentro de la app (bien).
- Navegación por archivo, no por pregunta.

**Propuesta**

- Buscador arriba y documentos agrupados por módulo.
- Enlaces «¿Cómo se hace esto?» desde cada pantalla a su documento.

**Funciones y modalidades nuevas**

- Preguntarle a VSV AI sobre la documentación («¿cómo se hace el cierre de mes?»).

## 18 · VSV AI (ya rediseñado)

Prioridad **Hecho** · esfuerzo **—** · ya hecho

![VSV AI (ya rediseñado)](capturas/ia_flotante.png)

**Cómo se ve hoy**

- Siempre en pantalla: burbuja, ventana flotante arrastrable, acoplado y grande.
- Burbuja con contador y vista previa cuando responde minimizado.
- Tarjeta de confirmación para acciones; aviso «Aprendido · Olvidar»; vista «Lo que sé».

**Propuesta**

- Es la referencia de movimiento y tono para el resto del rediseño.

**Funciones y modalidades nuevas**

- Búsqueda global Ctrl+K que también pueda preguntarle a VSV AI.
- Sugerencias contextuales según la pantalla abierta («¿Te resumo este cliente?»).

## Lista de control por pantalla

- [ ] Usa solo colores del sistema (ningún #hex nuevo en el JSX).
- [ ] Ningún texto legible bajo 12 px; ninguna itálica decorativa.
- [ ] Una sola acción principal (verde) visible.
- [ ] Estados con los cuatro colores de significado.
- [ ] Vacío útil (qué pasa + qué hacer) y error amable con Reintentar.
- [ ] Carga con esqueleto; sin saltos al llegar los datos.
- [ ] Hover, foco visible y estado deshabilitado explicado.
- [ ] Funciona a 390 px de ancho sin scroll horizontal.
- [ ] Contraste AA en texto y botones.
- [ ] Textos revisados con la guía de redacción.
- [ ] `npx vite build` sin errores y `npm run qa:rapido` en verde.

## Prompt para implementarlo

Ver `PROMPT_DISENO.md`.
