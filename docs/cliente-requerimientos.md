# Acceso de clientes · requerimientos (28-10-2026)

El cliente entra a **la misma página que el equipo** (vsv-contadores.vercel.app), con el mismo diseño, pero con menos pestañas y viendo solo lo suyo: **Dashboard**, **CRM › Mis empresas**, **Facturación** (Emitir DTE e Historial) y **Mi Perfil**. Es «iniciar sesión como un administrador, pero cliente».

Pilotos: MR. PASTA SPA, CARVAJAL Y ANACONA KINESIOLOGÍA LIMITADA y FIAMMA COGNITIVA SPA.

**266 requerimientos:** los 200 originales y, al final, 66 más sobre lo que ve el cliente (RF-101 a RF-146 y RNF-101 a RNF-120, 28-10-2026).

**Estado:** ✅ hecho y probado · 🟡 parcial · ⬜ pendiente

---

## Requerimientos funcionales (100)

### A. Acceso y cuenta

| ID | Requerimiento | Estado |
|---|---|---|
| RF-001 | El cliente inicia sesión en la misma pantalla de login que el equipo. | ✅ |
| RF-002 | El cliente entra con el RUT del representante legal, sin dígito verificador. | ✅ |
| RF-003 | El login acepta también el RUT con puntos, guion o dígito verificador. | ✅ |
| RF-004 | Cada cuenta de cliente tiene el rol «Cliente». | ✅ |
| RF-005 | Una cuenta de cliente puede tener una o varias empresas asignadas (un representante con varias sociedades). | ✅ |
| RF-006 | La pantalla de login ofrece «¿Olvidaste tu clave?». | ✅ |
| RF-007 | «¿Olvidaste tu clave?» pide solo el RUT. | ✅ |
| RF-008 | El enlace para restablecer la clave se envía SOLO al correo ya registrado en la cuenta. | ✅ |
| RF-009 | El sistema no permite indicar otro correo de destino para el enlace. | ✅ |
| RF-010 | El enlace lleva a una pantalla para elegir la clave nueva y repetirla. | ✅ |
| RF-011 | Tras cambiar la clave, el cliente puede entrar de inmediato con ella. | ✅ |
| RF-012 | Tras cambiar la clave, se cierran todas sus sesiones abiertas en otros equipos. | ✅ |
| RF-013 | El primer acceso de un piloto se hace con «¿Olvidaste tu clave?» (la clave inicial no la conoce nadie) o con una clave temporal entregada por la oficina. | ✅ |
| RF-014 | El cliente puede cerrar sesión desde la página. | ✅ |
| RF-015 | La oficina puede suspender y reactivar la cuenta de un cliente. | ✅ (Administración › Usuarios) |

### B. Navegación y menú

| ID | Requerimiento | Estado |
|---|---|---|
| RF-016 | El cliente ve el mismo armazón de la página: menú lateral, encabezado y selector de empresa. | ✅ |
| RF-017 | El menú del cliente muestra solo Dashboard, CRM, Facturación SII y Mi Perfil. | ✅ |
| RF-018 | Dentro de CRM, el cliente ve solo «Mis empresas». | ✅ |
| RF-019 | Dentro de Facturación, el cliente ve solo «Emitir DTE» e «Historial de Documentos». | ✅ |
| RF-020 | Si el cliente escribe en la barra de direcciones una sección de la oficina, vuelve al Dashboard. | ✅ |
| RF-021 | El encabezado no le muestra al cliente el asistente, «quién está conectado», la campana ni el aviso de facturación. | ✅ |
| RF-022 | Al entrar, el cliente aterriza en el Dashboard. | ✅ |
| RF-023 | En teléfono, el menú se abre y cierra igual que para el equipo. | ✅ |
| RF-024 | El nombre y el rol del cliente aparecen arriba a la derecha. | ✅ |
| RF-025 | La sección «Documentación» no se le muestra al cliente. | ✅ |

### C. Selector de empresa

| ID | Requerimiento | Estado |
|---|---|---|
| RF-026 | El selector de empresa le muestra al cliente solo sus empresas asignadas. | ✅ |
| RF-027 | El selector nunca le muestra la empresa de la firma, aunque se la asignen por error. | ✅ |
| RF-028 | El selector no ofrece al cliente la vista «Todas las empresas (consolidado)». | ✅ |
| RF-029 | Si el cliente tiene una sola empresa, queda elegida sola al entrar. | ✅ |
| RF-030 | Si la cuenta no tiene empresas, cada sección explica que Simple Pyme debe vincularla. | ✅ |

### D. Dashboard

| ID | Requerimiento | Estado |
|---|---|---|
| RF-031 | El Dashboard del cliente muestra las ventas netas del período en curso. | ✅ |
| RF-032 | Muestra las compras netas del período en curso. | ✅ |
| RF-033 | Compara ventas y compras con el mes anterior (variación en %). | ✅ |
| RF-034 | Muestra el IVA estimado del mes (IVA de ventas menos IVA de compras), a pagar o a favor. | ✅ |
| RF-035 | Rotula el IVA como «estimado» y explica de dónde sale. | ✅ |
| RF-036 | Muestra el estado del F29 y su período. | ✅ |
| RF-037 | Muestra un gráfico de ventas y compras de los últimos 6 meses. | ✅ |
| RF-038 | El gráfico muestra el detalle de cada mes al pasar el mouse. | ✅ |
| RF-039 | Muestra a qué clientes les vendió más en el período (top 5). | ✅ |
| RF-040 | Muestra a qué proveedores les compró más en el período (top 5). | ✅ |
| RF-041 | Permite moverse al mes anterior y volver, sin pasar del mes en curso. | ✅ |
| RF-042 | Informa la fecha de la última carga de datos desde el SII. | ✅ |
| RF-043 | Si el mes no tiene movimiento, lo dice y advierte que puede faltar sincronizar. | ✅ |
| RF-044 | Las notas de crédito restan y las de débito suman en los totales. | ✅ |
| RF-045 | Al cambiar de empresa en el selector, el Dashboard se recalcula. | ✅ |

### E. CRM › Mis empresas

| ID | Requerimiento | Estado |
|---|---|---|
| RF-046 | El cliente ve la misma tabla de Clientes del CRM, con solo sus empresas. | ✅ |
| RF-047 | La tabla muestra plan, contacto, estados (deuda, mes pagado, F29), última factura y neto mensual. | ✅ |
| RF-048 | Los filtros por estado (deuda vencida, F29 pendientes, sin vencidos) funcionan sobre sus empresas. | ✅ |
| RF-049 | El buscador de la tabla funciona sobre sus empresas. | ✅ |
| RF-050 | El cliente no ve los botones «Importar» ni «Crear cliente». | ✅ |
| RF-051 | El cliente no ve «Seleccionar» ni las acciones masivas (registrar pago, asignar responsable, eliminar). | ✅ |
| RF-052 | Al pinchar una empresa se abre su ficha en solo lectura. | ✅ |
| RF-053 | La ficha muestra giro, régimen, representante legal, correo y teléfono. | ✅ |
| RF-054 | La ficha muestra los planes vigentes con su precio y periodicidad. | ✅ |
| RF-055 | La ficha muestra sus últimas 12 facturas de Simple Pyme, pagadas o pendientes. | ✅ |
| RF-056 | La ficha muestra cuánto debe en total a Simple Pyme, o «Al día». | ✅ |
| RF-057 | Para cada factura pendiente se muestra cuánto falta y cuándo vence. | ✅ |
| RF-058 | La ficha invita a pedirle a Simple Pyme la corrección de un dato. | ✅ |
| RF-059 | El cliente no ve notas internas, bitácora, nota urgente, responsable, score ni precio sugerido. | ✅ |
| RF-060 | El cliente no puede editar ni borrar nada del CRM. | ✅ |

### F. Facturación › Emitir DTE

| ID | Requerimiento | Estado |
|---|---|---|
| RF-061 | El cliente emite facturas afectas (DTE 33) a nombre de SU empresa. | ✅ (falta la primera emisión real supervisada) |
| RF-062 | La factura se emite con las claves del SII del propio cliente. | ✅ |
| RF-063 | Nunca se usan las claves ni el certificado de la firma para un cliente. | ✅ |
| RF-064 | Sin claves cargadas, la pantalla avisa y lleva a Mi Perfil; el botón de emitir no aparece. | ✅ |
| RF-065 | El formulario pide RUT del receptor, qué se factura, descripción opcional y monto neto. | ✅ |
| RF-066 | El RUT del receptor se valida con su dígito verificador antes de enviar. | ✅ |
| RF-067 | El IVA (19 %) y el total se calculan solos mientras se escribe. | ✅ |
| RF-068 | Antes de emitir hay un paso de revisión con todos los datos. | ✅ |
| RF-069 | La revisión advierte que es un documento tributario real. | ✅ |
| RF-070 | Mientras el robot trabaja se muestra en qué paso va. | ✅ |
| RF-071 | Al terminar se muestra el folio, el receptor y los montos. | ✅ |
| RF-072 | Si falla antes de firmar, se reintenta solo una vez y se informa el motivo. | ✅ |
| RF-073 | Si falla después de firmar, no se reintenta y se pide revisar en el SII (no duplicar). | ✅ |
| RF-074 | La factura emitida queda en el libro de ventas de la empresa del cliente. | ✅ |
| RF-075 | La factura del cliente no entra al libro de la firma ni al Cobro del Mes. | ✅ |
| RF-076 | El robot comprueba en pantalla que la empresa emisora es la del cliente antes de escribir nada. | ✅ |
| RF-077 | No se puede facturar a la propia empresa. | ✅ |
| RF-078 | Emitir factura exenta (34), nota de crédito (61) y varias líneas de detalle. | ⬜ |

### G. Historial de documentos

| ID | Requerimiento | Estado |
|---|---|---|
| RF-079 | El cliente ve el historial de ventas y compras de su empresa en la pantalla de siempre. | ✅ |
| RF-080 | El historial no muestra documentos de otras empresas ni de la firma. | ✅ |
| RF-081 | El historial permite buscar y filtrar como para el equipo. | ✅ |
| RF-082 | El historial permite exportar a Excel. | ✅ |
| RF-083 | El cliente no ve «Sincronizar el SII» (lo hace la oficina). | ✅ |
| RF-084 | El cliente no ve los botones de PDF y WhatsApp (hoy salen con la cuenta de la firma). | ✅ |
| RF-085 | Descargar el PDF de sus documentos con su propia cuenta del SII. | ⬜ |
| RF-086 | Tope de las últimas 20 facturas en el historial (hoy muestra todo). | ⬜ (decidir) |

### H. Mi Perfil

| ID | Requerimiento | Estado |
|---|---|---|
| RF-087 | El cliente ve su nombre, RUT y correo. | ✅ |
| RF-088 | El cliente carga su RUT, su clave del SII, la clave de su certificado y su ciudad. | ✅ |
| RF-089 | Las claves guardadas nunca vuelven a mostrarse; la pantalla solo dice si hay una guardada. | ✅ |
| RF-090 | Dejar un campo de clave vacío conserva la clave anterior. | ✅ |
| RF-091 | El cliente puede cambiar su propia clave de acceso desde el perfil. | ✅ |
| RF-092 | El cliente no puede cambiar su correo ni su RUT (los cambia Simple Pyme). | ✅ |
| RF-093 | Comprobar contra el SII que la clave cargada funciona, al guardarla. | ⬜ |

### I. Gestión por la oficina

| ID | Requerimiento | Estado |
|---|---|---|
| RF-094 | La oficina crea la cuenta del cliente con el RUT del representante y el correo de la ficha. | ✅ (por ahora con script; Administración › Usuarios también sirve) |
| RF-095 | La oficina asigna una o varias empresas a la cuenta. | ✅ |
| RF-096 | Botón «Dar acceso al cliente» en la ficha del CRM. | ⬜ |
| RF-097 | Panel del Administrador: qué clientes tienen acceso, última conexión y claves cargadas (sí/no). | ⬜ |
| RF-098 | Panel del Administrador: facturas emitidas por cada cliente. | ⬜ |
| RF-099 | La sincronización de compras y ventas de los pilotos corre sola cada noche. | ⬜ |
| RF-100 | El asistente responde en modo cliente: explica la página y sus números, sin modificar nada. | ⬜ |

---

## Requerimientos no funcionales (100)

### Seguridad

| ID | Requerimiento | Estado |
|---|---|---|
| RNF-001 | El servidor niega al Cliente toda ruta que no esté en una lista explícita (cerrado por defecto). | ✅ |
| RNF-002 | La lista se define por método y ruta exacta (leer el CRM sí; sus subrutas no). | ✅ |
| RNF-003 | Una ruta nueva que se agregue queda cerrada para el cliente sin tocar nada más. | ✅ |
| RNF-004 | Esconder un botón es cortesía; el candado de verdad está en el servidor. | ✅ |
| RNF-005 | El cliente no puede escribir en el CRM (editar, notas, planes, pagos). | ✅ |
| RNF-006 | El cliente no accede a las claves del SII guardadas por la oficina (`/crm/:id/credenciales`). | ✅ |
| RNF-007 | Toda consulta de una empresa pasa por `empresaPermitida` (organización + asignación). | ✅ |
| RNF-008 | El cliente nunca accede a la empresa de la firma, aunque esté asignada. | ✅ |
| RNF-009 | Sin claves propias, el cliente no factura: no hay caída a la cuenta del sistema. | ✅ |
| RNF-010 | Las claves del SII se guardan cifradas en la base. | ✅ |
| RNF-011 | Las claves del SII nunca viajan al navegador. | ✅ |
| RNF-012 | La clave de acceso se guarda con bcrypt. | ✅ |
| RNF-013 | El enlace de restablecer es aleatorio (256 bits) y en la base se guarda solo su hash. | ✅ |
| RNF-014 | El enlace vence en 30 minutos. | ✅ |
| RNF-015 | El enlace sirve una sola vez. | ✅ |
| RNF-016 | Pedir un enlace nuevo invalida los anteriores. | ✅ |
| RNF-017 | «¿Olvidaste tu clave?» responde igual exista o no la cuenta. | ✅ |
| RNF-018 | La respuesta sale antes de buscar la cuenta, para que el tiempo tampoco delate nada. | ✅ |
| RNF-019 | Máximo un enlace por cuenta cada 2 minutos. | ✅ |
| RNF-020 | Máximo 10 intentos de recuperar clave por IP cada 15 minutos. | ✅ |
| RNF-021 | La clave nueva tiene entre 8 y 128 caracteres. | ✅ |
| RNF-022 | El cliente no puede cambiar el correo al que llega la recuperación. | ✅ |
| RNF-023 | El cliente no puede cambiar el RUT con el que entra. | ✅ |
| RNF-024 | Emitir tiene tope de 5 por usuario cada 15 minutos. | ✅ |
| RNF-025 | El login mantiene sus topes por IP y por usuario. | ✅ |
| RNF-026 | Una cuenta suspendida no puede entrar. | ✅ |
| RNF-027 | Las cuentas piloto quedan suspendidas hasta que el candado esté en producción. | ✅ |
| RNF-028 | Cerrar sesión borra la sesión en la base. | ✅ |
| RNF-029 | El registro público no debe crear clientes sin organización. | ⬜ (cerrar `/register`) |
| RNF-030 | Exigir la clave actual para cambiar la clave desde el perfil. | ⬜ |

### Privacidad de datos

| ID | Requerimiento | Estado |
|---|---|---|
| RNF-031 | La fila del CRM que recibe el cliente no lleva campos internos de la oficina. | ✅ |
| RNF-032 | El cliente no recibe el tarifario de planes ni los precios por tramo de la firma. | ✅ |
| RNF-033 | El cliente no ve a otros clientes ni prospectos. | ✅ |
| RNF-034 | El cliente no ve a los usuarios del equipo ni quién está conectado. | ✅ |
| RNF-035 | Los textos de ejemplo no usan RUT de personas reales. | ✅ |
| RNF-036 | Los registros del servidor no escriben claves. | ✅ |
| RNF-037 | Los errores del servidor no muestran rutas, consultas ni trazas al cliente. | ✅ |
| RNF-038 | El correo de recuperación no incluye datos de la empresa ni de la cuenta. | ✅ |
| RNF-039 | Las pruebas usan cuentas marcadas que se borran al terminar. | ✅ |
| RNF-040 | Documentar el tratamiento de las claves del SII (Ley 19.628). | ⬜ |

### Rendimiento

| ID | Requerimiento | Estado |
|---|---|---|
| RNF-041 | El Dashboard del cliente responde en menos de 2 segundos con datos de 6 meses. | ⬜ (medir en producción) |
| RNF-042 | El resumen se calcula en la base con consultas agregadas, no en el navegador. | ✅ |
| RNF-043 | Las consultas usan los índices por empresa y fecha que ya existen. | ✅ |
| RNF-044 | Las pantallas del cliente se cargan dentro del mismo paquete; no hay páginas nuevas. | ✅ |
| RNF-045 | Cambiar de mes no recarga toda la página. | ✅ |
| RNF-046 | El avance de la emisión se consulta cada 2,5 segundos, no más seguido. | ✅ |
| RNF-047 | El CRM del cliente trae solo sus filas, no la cartera completa. | ✅ |
| RNF-048 | El cliente no dispara consultas que serían rechazadas (catálogo, sincronización). | ✅ |
| RNF-049 | Una emisión tarda de 1 a 2 minutos, y se avisa. | ✅ |
| RNF-050 | El robot emite de a una por servidor; si está ocupado, se avisa. | ✅ |

### Disponibilidad y robustez

| ID | Requerimiento | Estado |
|---|---|---|
| RNF-051 | Si el robot del SII falla, el resto de la página sigue funcionando. | ✅ |
| RNF-052 | Una factura emitida que no se pudo guardar se informa como aviso, no como error (no se reemite). | ✅ |
| RNF-053 | Si el correo de recuperación falla, la respuesta al usuario no cambia y el error queda en el registro. | ✅ |
| RNF-054 | El robot cierra la sesión del SII, el navegador y la conexión a la base pase lo que pase. | ✅ |
| RNF-055 | Si la empresa del cliente no aparece al entrar al SII, se aborta antes de escribir. | ✅ |
| RNF-056 | Una empresa de prueba nunca se factura en el SII. | ✅ |
| RNF-057 | El sistema funciona con el plan gratuito de Resend (100 correos al día). | ✅ |
| RNF-058 | Las migraciones de base son aditivas y tienen su archivo para deshacerlas. | ✅ |
| RNF-059 | El despliegue no reinicia campañas ni sesiones de WhatsApp en curso. | ⬜ (verificar al desplegar) |
| RNF-060 | Alerta si la sincronización nocturna de un piloto falla. | ⬜ |

### Usabilidad

| ID | Requerimiento | Estado |
|---|---|---|
| RNF-061 | El cliente usa el mismo diseño de la página (colores, tipografía, tarjetas). | ✅ |
| RNF-062 | Los textos están en español de Chile, sin jerga de la oficina. | ✅ |
| RNF-063 | Los montos en pesos chilenos, con separador de miles. | ✅ |
| RNF-064 | Las fechas en formato chileno (dd-mm-aaaa). | ✅ |
| RNF-065 | Cada error dice qué pasó y qué hacer. | ✅ |
| RNF-066 | Cada pantalla vacía explica por qué está vacía. | ✅ |
| RNF-067 | El formulario de emisión valida mientras se escribe y no deja enviar datos incompletos. | ✅ |
| RNF-068 | Las acciones irreversibles tienen un paso de confirmación. | ✅ |
| RNF-069 | Lo que el cliente no puede hacer no aparece, en vez de aparecer y fallar. | ✅ |
| RNF-070 | Usar el RUT sin dígito verificador, como en el resto del sistema. | ✅ |
| RNF-071 | El cliente entiende la página sin capacitación: el asistente explica cada pantalla. | ⬜ |
| RNF-072 | Guía corta para el cliente («cómo emitir mi primera factura»). | ⬜ |

### Accesibilidad

| ID | Requerimiento | Estado |
|---|---|---|
| RNF-073 | Los colores del gráfico están validados para daltonismo y contraste. | ✅ |
| RNF-074 | El gráfico tiene leyenda y una descripción de texto para lectores de pantalla. | ✅ |
| RNF-075 | Los botones con solo ícono tienen etiqueta accesible. | ✅ |
| RNF-076 | Los formularios tienen etiquetas visibles en cada campo. | ✅ |
| RNF-077 | El estado (pagada / pendiente) se dice con ícono y texto, no solo con color. | ✅ |
| RNF-078 | Toda la página se puede usar con teclado. | 🟡 (heredado de la página actual; sin auditar) |

### Compatibilidad

| ID | Requerimiento | Estado |
|---|---|---|
| RNF-079 | Funciona en Chrome, Edge, Firefox y Safari actuales. | 🟡 (sin probar en navegador) |
| RNF-080 | Funciona en teléfono, sin desplazamiento horizontal de la página. | 🟡 (las tablas se desplazan dentro de su caja) |
| RNF-081 | La ficha en solo lectura ocupa toda la pantalla en teléfono. | ✅ |
| RNF-082 | El enlace de recuperación abre bien desde el correo en el teléfono. | 🟡 (la pantalla existe; llega a producción con el despliegue) |
| RNF-083 | El frontend sigue en Vercel y el backend en Railway, sin servicios nuevos. | ✅ |
| RNF-084 | Las fechas del libro se leen sin correr un día por la zona horaria. | ✅ |

### Mantenibilidad

| ID | Requerimiento | Estado |
|---|---|---|
| RNF-085 | Sin portal ni páginas aparte: se reutilizan Dashboard, CRM, Facturación y Mi Perfil. | ✅ |
| RNF-086 | La lista de rutas del cliente vive en un solo lugar (`RUTAS_DEL_CLIENTE`). | ✅ |
| RNF-087 | La regla «el cliente no ve la firma» vive en `empresaPermitida`, una sola vez. | ✅ |
| RNF-088 | El robot de la oficina y el del cliente son el mismo, con un modo `portal`. | ✅ |
| RNF-089 | Los campos internos que no viajan al cliente están en una sola lista (`SOLO_DE_LA_OFICINA`). | ✅ |
| RNF-090 | El código nuevo sigue el estilo del proyecto: comentarios del porqué, nombres en español. | ✅ |
| RNF-091 | Cada decisión queda registrada en la memoria del proyecto. | ✅ |
| RNF-092 | Los cambios se suben en commits separados por responsabilidad. | ⬜ |

### Auditoría y trazabilidad

| ID | Requerimiento | Estado |
|---|---|---|
| RNF-093 | Cada emisión del cliente queda en la bitácora con quién, empresa, receptor y resultado. | ✅ |
| RNF-094 | El registro del servidor dice con qué cuenta del SII salió cada documento. | ✅ |
| RNF-095 | Cada envío de enlace de recuperación queda en el registro del servidor (sin el enlace); falta llevarlo a la bitácora. | 🟡 |
| RNF-096 | El panel del Administrador muestra la actividad de cada cliente. | ⬜ |

### Pruebas y despliegue

| ID | Requerimiento | Estado |
|---|---|---|
| RNF-097 | Prueba automática de los candados, contra las rutas reales: 55 de 55. | ✅ |
| RNF-098 | Se demostró que la prueba del candado falla sin el arreglo (15 módulos abiertos). | ✅ |
| RNF-099 | Primera emisión real de un piloto, supervisada y revisada en el SII. | ⬜ |
| RNF-100 | Desplegar a producción y reactivar las cuentas piloto. | ⬜ |

---

## Lo que ve el cliente · 60 requerimientos más (28-10-2026)

Rediseño de las cuatro pantallas del cliente con el mismo linaje de la página (tema claro, verde #199b4d, fondo beige), tomando como referencia un panel de tres columnas: **F29 del período · ventas y compras · acumulado del año**. Todo sale de lo que ya trabaja la oficina: los libros de su empresa y la declaración de Declaraciones (`f29_declaracion`). Nada de páginas nuevas.

**Estado:** ✅ hecho y probado · 🔵 hecho y compila, falta verlo en el navegador con un piloto · 🟡 parcial · ⬜ pendiente

### J. Dashboard del cliente

| ID | Requerimiento | Estado |
|---|---|---|
| RF-101 | Arriba, cuatro indicadores: ventas netas, compras netas, F29 del período y su cuenta con Simple Pyme. | 🔵 |
| RF-102 | Las ventas incluyen los comprobantes de pago electrónico (48) y las boletas se cuentan por su período tributario, así que las ventas del mes cuadran con las ventas netas del F29. | ✅ (MR. PASTA, septiembre: $18.303.198 = F29; antes mostraba $1.718.181) |
| RF-103 | Bloque «Declaración de IVA · F29» con el estado del período dicho para el cliente: Por preparar, En preparación, Listo para pagar, Declarado, Vencido. | 🔵 |
| RF-104 | El bloque F29 desglosa ventas (netas, exentas, IVA débito) y compras (netas, exentas, IVA crédito). | ✅ |
| RF-105 | Con la declaración hecha, el bloque muestra remanente, PPM con su tasa, retención de honorarios e impuesto único. | ✅ |
| RF-106 | El bloque destaca el total a pagar y el vencimiento, o la fecha de pago si ya se declaró. | ✅ |
| RF-107 | Si la oficina todavía no prepara el F29, el bloque usa los libros, lo rotula «estimado» y advierte que el monto final puede cambiar. | ✅ |
| RF-108 | El vencimiento sale de la ficha tributaria; si no tiene, el 20 del mes siguiente. | ✅ |
| RF-109 | Tira de los últimos 12 meses del F29, cada mes con su estado, más un resumen escrito («Declarado: 3 · Por preparar: 1»). | 🔵 |
| RF-110 | Bloque «Ventas y compras»: gráfico de 6 meses y los 5 principales clientes y proveedores del mes, con su número de documentos. | 🔵 |
| RF-111 | Bloque «Acumulado del año»: ventas y compras afectas, exentas, notas de crédito y totales, de enero al período. | ✅ |
| RF-112 | El acumulado muestra «Ventas − compras» como referencial, aclarando que no es la renta (faltan sueldos, honorarios y gastos sin factura). | 🔵 |
| RF-113 | El acumulado muestra los F29 pagados, el PPM y las retenciones del año, solo de declaraciones cerradas. | ✅ |
| RF-114 | Gráfico de área con el acumulado de ventas − compras mes a mes, con detalle al pasar el mouse. | 🔵 |
| RF-115 | Remuneraciones (trabajadores vigentes y última planilla de Previred) aparece solo si la empresa tiene esos datos. | ✅ (los pilotos no tienen: no aparece) |
| RF-116 | Botón «Emitir factura» en el encabezado del Dashboard. | 🔵 |
| RF-117 | «Volver a este mes» cuando se está mirando otro período. | 🔵 |
| RF-118 | «Primeros pasos»: cargar claves del SII, sincronización y primera factura. Se esconde cuando está todo hecho. | 🔵 |
| RF-119 | Si la empresa nunca se sincronizó, un solo aviso («Estamos trayendo tus compras y ventas del SII») en vez de una pantalla de ceros. | 🔵 (es lo que verá CARVAJAL hoy) |
| RF-120 | «Datos al …» dice hace cuántos días, y se pone en ámbar pasados 7. | 🔵 |
| RF-121 | La tarjeta de la cuenta dice cuántas facturas debe y cuándo vence la próxima, y lleva a «Mi empresa». | ✅ |

### K. Emitir factura

| ID | Requerimiento | Estado |
|---|---|---|
| RF-122 | Barra de pasos: Datos → Revisar → Emitir. | 🔵 |
| RF-123 | Sus 6 clientes más recientes como botones que llenan el RUT con un clic. | ✅ |
| RF-124 | Al escribir un RUT válido aparece el nombre del cliente si está en sus libros (ventas o compras). | ✅ |
| RF-125 | Se muestra la última factura a ese cliente y un botón «Repetir» que llena el monto y, si se emitió desde acá, el detalle. | ✅ |
| RF-126 | La revisión dice A QUIÉN se factura por nombre, o avisa «cliente nuevo: revisa bien el RUT». | 🔵 |
| RF-127 | La revisión marca en ámbar un total sobre $10.000.000 («confirma que no sobra un cero»). | 🔵 |
| RF-128 | Al terminar: «Ver en mis documentos» y «Emitir otra», con el formulario limpio. | 🔵 |
| RF-129 | El navegador pide confirmación si se cierra la pestaña mientras se emite. | 🔵 |
| RF-130 | La bitácora de cada emisión guarda qué se facturó (detalle y descripción), para poder repetirla. | ✅ |

### L. Mi empresa

| ID | Requerimiento | Estado |
|---|---|---|
| RF-131 | Con una sola empresa, «Mi empresa» abre su ficha directamente. | 🔵 |
| RF-132 | La tabla del cliente no muestra los filtros de cobranza y F29 de la cartera, las pestañas Activos/De baja ni el medidor «ficha %». | 🔵 |
| RF-133 | Botón «Pedir un cambio» en la ficha: el cliente escribe qué hay que corregir. | ✅ |
| RF-134 | El pedido entra como ticket (tipo `ticket`, origen `cliente`) al responsable de la empresa o, si no tiene, al administrador más antiguo de la organización, con aviso en la campana. | ✅ |
| RF-135 | Tras enviar, la ficha confirma «Recibimos tu pedido» y deja pedir otro. | 🔵 |
| RF-136 | Si debe, la ficha destaca la fecha del próximo vencimiento. | ✅ |

### M. Armazón y Mi Perfil

| ID | Requerimiento | Estado |
|---|---|---|
| RF-137 | El cliente ve «Simple Pyme» en el logo y en la pestaña del navegador; bajo su nombre no aparece el rol. | 🔵 |
| RF-138 | Menú del cliente: «Mi empresa» como entrada directa y «Facturación › Emitir factura / Mis documentos», sin siglas. | 🔵 |
| RF-139 | Con una sola empresa, el selector de arriba es un nombre fijo, sin desplegable, y se elige solo. | 🔵 |
| RF-140 | En Mi Perfil las claves del SII van primero, con estado «Listo para emitir» o «Falta la clave del certificado»; correo y RUT se ven fijos, con candado, y explican cómo pedir el cambio. | 🔵 |

### N. Más detalle para mirar

| ID | Requerimiento | Estado |
|---|---|---|
| RF-141 | «Cómo vendes»: las ventas del mes por tipo de documento (facturas, boletas, pagos con tarjeta, exentas, notas), con monto y porcentaje. | ✅ (MR. PASTA: la tarjeta es la mayor) |
| RF-142 | «IVA mes a mes»: IVA de ventas − IVA de compras de 12 meses (a pagar arriba de la línea, a favor abajo) y, al pasar el mouse, el F29 de ese mes. | ✅ |
| RF-143 | «Próximos vencimientos» desde hoy: F29, Previred (si declara), facturas de Simple Pyme impagas y la renta de abril, con cuenta regresiva en palabras. | ✅ |
| RF-144 | «Con quién trabajaste en el año»: 5 principales clientes y proveedores del año y qué porcentaje del total es cada uno. | ✅ |
| RF-145 | «Tus pagos a Simple Pyme»: las últimas facturas como tira (a tiempo, con atraso, por pagar, vencida), con leyenda y «N de M pagadas a tiempo». | ✅ |
| RF-146 | Los rankings ya no muestran el total de boletas o tarjeta como si fuera un cliente. | ✅ (sin el filtro aparecía «Comprobantes de pago electrónico del mes» como principal cliente) |

### Calidad de lo nuevo

| ID | Requerimiento | Estado |
|---|---|---|
| RNF-101 | Todo lo nuevo en pantalla depende del rol Cliente (`esCliente`, `soloLectura`, `paraCliente`): el equipo no ve ningún cambio. | ✅ (revisado en el código) |
| RNF-102 | Mismo linaje visual: tema claro, verde #199b4d, fondo beige, tarjetas blancas con borde #efe8dd; sin colores fuera de la paleta. | ✅ |
| RNF-103 | Los colores del gráfico (verde ventas, azul compras) pasan el validador de dataviz: daltonismo, contraste y separación. | ✅ (corrido el 28-10-2026) |
| RNF-104 | Un solo eje por gráfico, leyenda cuando hay dos series y descripción en texto (`aria-label`) en cada gráfico. | ✅ |
| RNF-105 | El estado del F29 se dice con palabra además de color: insignia con texto, y la tira con el estado en el título y un resumen escrito. | ✅ |
| RNF-106 | Los textos del cliente van en frases normales, sin MAYÚSCULAS sostenidas ni siglas en los títulos. | 🟡 (lo nuevo sí; el historial de documentos hereda el estilo de la oficina) |
| RNF-107 | Lo que se le dice distinto al cliente (marca, estados del F29, títulos) vive en un solo archivo: `src/lib/vistaCliente.js`. | ✅ |
| RNF-108 | Las rutas nuevas cuelgan de `/api/portal`: `RUTAS_DEL_CLIENTE` no se tocó. | ✅ |
| RNF-109 | Toda ruta nueva pasa por `empresaDelPortal`: otra empresa responde 404 y el equipo 403. | ✅ (prueba) |
| RNF-110 | Buscar al receptor mira solo los libros de SU empresa y no consulta al SII (no gasta sesiones del robot). | ✅ (prueba) |
| RNF-111 | «Pedir un cambio» tiene freno propio: 5 por hora por usuario; el sexto responde 429. | ✅ (prueba; sin el freno entraba) |
| RNF-112 | El pedido se valida (de 5 a 1.000 caracteres) y la bitácora guarda solo su largo, no el contenido. | ✅ |
| RNF-113 | El Dashboard hace dos peticiones al cargar (resumen y claves); el resumen arma todo en una ida, con las consultas en paralelo. | ✅ (~0,4 s por resumen contra la base de producción) |
| RNF-114 | La búsqueda del nombre espera 350 ms tras la última tecla y descarta respuestas viejas. | ✅ |
| RNF-115 | Las fechas `AAAA-MM-DD` se muestran sin pasar por `new Date`, así no se corren un día. | ✅ |
| RNF-116 | Los bloques van en una columna en teléfono y en tres en escritorio, sin desplazamiento horizontal. | 🔵 |
| RNF-117 | Los avisos nuevos usan `role="status"` o `"alert"`, y el nombre del receptor y el mes elegido se anuncian con `aria-live`. | ✅ |
| RNF-118 | Prueba automática contra las rutas reales: 18 de 18, sin dejar residuos en la base. | ✅ |
| RNF-119 | Se demostró que la prueba falla sin el arreglo: ventas $1.718.181 contra $18.303.198 del F29, y el sexto pedido entraba (201 en vez de 429). | ✅ |
| RNF-120 | El frontend compila (`vite build`) sin errores. | ✅ |

**Para pasar los 🔵 a ✅:** reiniciar el backend del puerto 4000 (con permiso) y recorrer las cuatro pantallas con MR. PASTA (tiene datos y F29 de septiembre) y con CARVAJAL (sin sincronizar: debe verse el aviso único, no los ceros).
