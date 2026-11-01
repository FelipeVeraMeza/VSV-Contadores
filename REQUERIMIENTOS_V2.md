# 📋 VSV PRO · 150 requerimientos funcionales y 150 no funcionales

> Versión 2 · 01-11-2026 · reemplaza y amplía `REQUERIMIENTOS.md`.
>
> Cada requerimiento dice **si el sistema ya lo cumple**, revisado contra el
> código de este repositorio (rutas, controladores, suite `qa/`). Al final hay
> cinco lecturas del mismo documento: **jefe de proyecto, QA, contador,
> auditor y jefatura**.

---

## Cómo leer este documento

| Columna | Significado |
|---|---|
| **ID** | `RF-###` funcional · `RNF-###` no funcional. Estables: no se renumeran. |
| **Prio** | **M** debe estar (Must) · **S** debería (Should) · **C** puede (Could) |
| **Estado** | ✅ implementado (visto en el código) · 🟡 parcial · ❌ no existe · 🔍 por verificar (no se ve en el código: infraestructura o proceso) |
| **Criterio de aceptación** | Lo que QA comprueba para darlo por cumplido |
| **Miradas** | A quién le importa más: **JP** jefe de proyecto · **QA** · **CON** contador · **AUD** auditor · **JEF** jefatura |

Actores: **Administrador** (jefatura del estudio), **Consultor** (equipo
contable), **Cliente** (empresa atendida, entra al portal), **VSV AI**
(asistente interno).

---

# PARTE I · REQUERIMIENTOS FUNCIONALES (150)

## A. Acceso y cuentas · RF-001 a RF-010

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RF-001 | Iniciar sesión con correo y contraseña | M | ✅ | Credenciales válidas entregan sesión; inválidas, mensaje genérico | QA |
| RF-002 | Cerrar sesión invalidando la sesión en el servidor | M | ✅ | Tras cerrar, la misma sesión responde 401 | QA, AUD |
| RF-003 | Recuperar contraseña por correo con enlace de un solo uso | M | ✅ | El enlace vence y no sirve dos veces | QA |
| RF-004 | Cambiar la propia contraseña desde «Mi perfil» | M | ✅ | Pide la actual; la nueva cumple la política | QA |
| RF-005 | Editar datos del propio perfil | S | ✅ | Cambios visibles al volver a entrar | QA |
| RF-006 | Registro de cuentas nuevas controlado | M | 🟡 | Hay límite de intentos; definir si el registro es abierto o solo por invitación | JP, JEF |
| RF-007 | Sesión que caduca por inactividad | M | ✅ | 24 h, renovación deslizante (suite `qa sesion`) | QA, AUD |
| RF-008 | Avisar al usuario cuando su sesión caducó y llevarlo al login | M | ✅ | Un 401 limpia y redirige explicando por qué | QA |
| RF-009 | Ver quién del equipo está conectado | C | ✅ | Lista de conectados de la propia organización | JEF |
| RF-010 | Segundo factor de autenticación para administradores | S | ❌ | Código OTP o app al iniciar sesión como Administrador | AUD, JEF |

## B. Organización, empresas y permisos · RF-011 a RF-022

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RF-011 | Cada organización (dueño) ve solo sus datos | M | ✅ | Suite `qa seguridad`: ninguna fuga entre organizaciones | AUD, QA |
| RF-012 | Crear, editar y desactivar usuarios (admin) | M | ✅ | Usuario desactivado no puede entrar | JEF |
| RF-013 | Asignar roles Administrador, Consultor y Cliente | M | ✅ | Cada rol ve solo lo suyo (suite `qa roles`) | AUD |
| RF-014 | Habilitar módulos por usuario (CRM, contabilidad, facturación, RRHH…) | M | ✅ | Sin el módulo, la ruta responde 403 | JEF, AUD |
| RF-015 | Asignar y desasignar empresas a cada usuario | M | ✅ | «Ve solo empresas asignadas» limita la cartera | JEF |
| RF-016 | Seleccionar la empresa activa de trabajo | M | ✅ | Los módulos muestran solo esa empresa | CON |
| RF-017 | Crear y editar empresas clientes con su ficha | M | ✅ | Ficha con RUT, giro, contacto, plan, responsable | CON |
| RF-018 | Medir la completitud de la ficha de cada empresa | S | ✅ | Indicadores «incompletas, sin giro, sin correo…» | JEF |
| RF-019 | Suspender, reactivar y dar de baja empresas | M | ✅ | Estado visible; la baja no borra historia | CON, AUD |
| RF-020 | Asignar un responsable interno a cada empresa | S | ✅ | Filtro por responsable | JEF |
| RF-021 | Guardar credenciales SII/Previred de cada empresa, cifradas | M | ✅ | Nunca viajan en claro a la pantalla | AUD |
| RF-022 | Resumen de administración: empresas y usuarios por estado | S | ✅ | Totales coinciden con la base | JEF |

## C. Dashboard e indicadores · RF-023 a RF-028

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RF-023 | Ingresos y gastos del mes de la empresa | M | ✅ | Cuadran con libros de ventas y compras | CON |
| RF-024 | DTE emitidos del mes y empleados activos | M | ✅ | Cuadran con historial y RRHH | CON |
| RF-025 | Serie de ventas de los 12 meses del año | S | ✅ | Suma igual al libro de ventas anual | CON |
| RF-026 | Panel del estudio: recaudación, cartera, tareas, embudo | M | ✅ | Suite `qa funcional`: cifras cuadran | JEF |
| RF-027 | Meta mensual del estudio y avance | C | ✅ | Meta editable; avance en % | JEF |
| RF-028 | Comparar contra el mismo mes del año anterior | C | ❌ | Variación % visible | JEF |

## D. CRM · clientes y prospectos · RF-029 a RF-042

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RF-029 | Listar clientes con filtros por estado | M | ✅ | Activos, suspendidos, por completar, de baja | CON |
| RF-030 | Registrar prospectos con origen | M | ✅ | Origen visible (web, WhatsApp, referido…) | JEF |
| RF-031 | Estados comerciales de lista cerrada | M | ✅ | No se pueden inventar estados | AUD |
| RF-032 | Notas en la ficha, marcando si las escribió la IA | M | ✅ | Marca «VSV AI» visible | AUD |
| RF-033 | Agenda de próximas acciones por prospecto | S | ✅ | Acción con fecha; filtro «atrasados» | JEF |
| RF-034 | Importar prospectos desde Excel con previsualización | S | ✅ | Previsualiza antes de guardar | QA |
| RF-035 | Detectar y fusionar personas duplicadas | S | ✅ | La fusión conserva notas y acciones | QA |
| RF-036 | Contactos de cada empresa (quién paga, quién firma) | M | ✅ | Suite `qa contactos` | CON |
| RF-037 | Servicios contratados por empresa | M | ✅ | Coinciden con el plan facturado | CON |
| RF-038 | Bitácora de interacciones con el cliente | M | ✅ | Fecha, canal y autor de cada contacto | AUD |
| RF-039 | Buscar empresa por nombre o RUT | M | ✅ | Encuentra con parte del nombre | QA |
| RF-040 | Últimas facturas y tickets vinculados en la ficha | S | ✅ | Coinciden con facturación y tareas | CON |
| RF-041 | Convertir prospecto en cliente sin reingresar datos | M | ✅ | Crear empresa desde la persona | JP |
| RF-042 | Motivo de pérdida obligatorio al marcar «Perdido» | C | ❌ | No se guarda «Perdido» sin motivo | JEF |

## E. Tareas, proyectos y reuniones · RF-043 a RF-052

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RF-043 | Crear tareas con responsable, prioridad y vencimiento | M | ✅ | Hora de Chile respetada | JP |
| RF-044 | Subtareas hasta dos niveles, heredando proyecto y responsable | S | ✅ | Suite `qa tareas` | QA |
| RF-045 | Proyectos con integrantes y árbol de tareas | S | ✅ | Solo integrantes ven lo privado | JP |
| RF-046 | Plantillas de tareas recurrentes (cierre de mes, F29) | S | ✅ | Usar plantilla crea el árbol completo | CON |
| RF-047 | Comentarios y adjuntos en tareas | M | ✅ | Tope de 7 MB por envío | QA |
| RF-048 | Notificaciones en tiempo real de asignaciones | S | ✅ | Llegan sin recargar la página | JP |
| RF-049 | Agendar reuniones con el equipo y el cliente | M | ✅ | Hora de Chile; aviso a participantes | JP |
| RF-050 | Videollamada integrada | S | ✅ | Sala propia por reunión | JP |
| RF-051 | Temario de la reunión con tareas vinculadas | C | ✅ | Agenda editable | JP |
| RF-052 | Historial de cambios de estado de una tarea | S | ❌ | Quién cambió qué estado y cuándo (hoy no se guarda) | AUD |

## F. Comunicaciones · RF-053 a RF-060

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RF-053 | Enviar correos a clientes con plantillas | M | ✅ | Plantilla con variables reemplazadas | CON |
| RF-054 | Envío masivo con protecciones (límite, confirmación) | M | ✅ | Suite `qa comunicaciones` | AUD |
| RF-055 | Bandeja de enviados y respuestas | S | ✅ | Hilo por cliente | CON |
| RF-056 | WhatsApp integrado con la ficha del cliente | S | ✅ | Mensajes y adjuntos en la ficha | JEF |
| RF-057 | Darse de baja de correos (cliente final) | M | ✅ | Enlace de baja funcional | AUD |
| RF-058 | Oficina virtual: landing, contratación y solicitud | S | ✅ | Flujo público hasta el pago | JEF |
| RF-059 | Contratos y anexos de oficina virtual | S | ✅ | Documento generado y archivado | CON |
| RF-060 | Registro de qué correo se envió a quién | M | ✅ | Log por factura y destinatario | AUD |

## G. Cobranza y recaudación · RF-061 a RF-074

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RF-061 | Generar el cobro mensual de cada empresa según su plan | M | ✅ | Suite `qa cobro-del-mes`; sin duplicados | CON |
| RF-062 | Precio por tramo de facturación del cliente | M | ✅ | Tramo correcto según ventas | CON |
| RF-063 | Toda factura emitida queda con su cobro | M | ✅ | Suite `qa cobro-de-factura` | CON, AUD |
| RF-064 | Registrar pagos y abonos parciales | M | ✅ | Saldo recalculado | CON |
| RF-065 | Anular un cobro dejando motivo y fecha | M | ✅ | La anulación no borra; queda rastro | AUD |
| RF-066 | Pendiente vs. vencido diferenciados | M | ✅ | Vencido = pasó la fecha de pago | CON |
| RF-067 | Gestión de cobranza: último contacto y promesa de pago | S | ✅ | Ficha de cobranza por empresa | JEF |
| RF-068 | Recordatorios de pago automáticos a morosos | S | ✅ | Vista previa antes de enviar | CON |
| RF-069 | Pago en línea del cliente (Flow) | S | ✅ | Confirmación del pasarela registra el pago | CON |
| RF-070 | Conciliar pagos recibidos con cobros | M | ✅ | Candidatos por monto y fecha | CON, AUD |
| RF-071 | Sugerir qué pago calza con cada factura | S | ✅ | Sugerencia aceptable con un clic | CON |
| RF-072 | Detectar posibles cobros duplicados | M | ✅ | Aviso antes de crear el segundo | AUD |
| RF-073 | Control del mes: correos enviados y por emitir | S | ✅ | Lista de pendientes de meses anteriores | JEF |
| RF-074 | Exportar la revisión de cobranza a Excel | S | ✅ | Archivo cuadra con pantalla | CON |

## H. Facturación electrónica · RF-075 a RF-088

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RF-075 | Emitir factura electrónica (33) individual | M | ✅ | Folio del SII y PDF guardado | CON |
| RF-076 | Emitir factura exenta (34) | M | ✅ | Sin IVA; folio propio | CON |
| RF-077 | Emitir notas de crédito (61) y débito (56) referenciadas | M | ✅ | Referencia al documento original | CON, AUD |
| RF-078 | Emitir guías de despacho (52) | S | ❌ | No hay flujo de emisión de guías | CON |
| RF-079 | Emitir boletas electrónicas (39/41) | S | 🟡 | Resumen de boletas del SII existe; emisión, por definir | CON |
| RF-080 | Facturación masiva del mes, con progreso y detención | M | ✅ | Se puede detener a mitad sin perder lo emitido | CON |
| RF-081 | Previsualizar la facturación antes de emitir | M | ✅ | Lista de qué se va a emitir y por cuánto | CON, AUD |
| RF-082 | Historial de documentos emitidos y recibidos | M | ✅ | Filtro por empresa | CON |
| RF-083 | Descargar el PDF de un folio | M | ✅ | PDF idéntico al del SII | CON |
| RF-084 | Reenviar el documento por correo | M | ✅ | Queda en el log de correos | CON |
| RF-085 | Facturas emitidas sin cobro asociado (control) | S | ✅ | Lista para revisar | AUD |
| RF-086 | Emisión desde el portal por el propio cliente | S | ✅ | Con su empresa y sus credenciales | JEF |
| RF-087 | Conexión al SII por servicio web oficial (no navegador automatizado) | S | ❌ | Hoy se emite automatizando el portal del SII | JP, JEF |
| RF-088 | Traer compras y ventas registradas en el SII automáticamente | M | 🟡 | Hay descarga de documentos; definir frecuencia automática | CON |

## I. Contabilidad · RF-089 a RF-104

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RF-089 | Plan de cuentas por empresa | M | ✅ | Código, descripción, tipo, normativa | CON |
| RF-090 | Crear y editar cuentas sin romper asientos existentes | M | ✅ | Cuenta usada no se borra | CON, AUD |
| RF-091 | Registrar comprobantes (ingreso, egreso, traspaso) | M | ✅ | Debe = Haber o no se guarda | CON |
| RF-092 | Flujo de comprobante: borrador → contabilizado → aprobado | M | ✅ | Aprobado no se edita | AUD |
| RF-093 | Libro diario y libro mayor | M | ✅ | Saldos cuadran con el balance | CON |
| RF-094 | Balance de 8 columnas y balance general | M | ✅ | Indica si cuadra | CON |
| RF-095 | Estado de resultados con margen | M | ✅ | Utilidad = ingresos − gastos | CON |
| RF-096 | Balance en PDF con datos de la empresa | M | ✅ | PDF con RUT y período | CON |
| RF-097 | Libro de ventas y libro de compras por rango | M | ✅ | Totales neto, IVA, total | CON |
| RF-098 | Cuentas por cobrar y por pagar con antigüedad | M | ✅ | Tramos de vencimiento | CON |
| RF-099 | Libro de honorarios | M | ✅ | Retención calculada | CON |
| RF-100 | Activos fijos y depreciación | S | 🟡 | Libro de activos existe; validar cálculo de depreciación | CON |
| RF-101 | Inventario | C | ✅ | Libro de inventario | CON |
| RF-102 | Centralización contable de remuneraciones, reversible | M | ✅ | Previsualizar, centralizar, reversar | CON |
| RF-103 | Cierre de período que bloquea cambios en meses cerrados | M | ❌ | Mes cerrado no admite comprobantes | CON, AUD |
| RF-104 | Traspaso de saldos de apertura entre años | M | ❌ | Apertura generada desde el cierre anterior | CON |

## J. Tributario · RF-105 a RF-114

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RF-105 | Panel F29 de la cartera por mes con estados | M | ✅ | Estado, vencimiento, total a pagar, responsable | CON |
| RF-106 | Extraer los datos del F29 desde el SII | M | ✅ | Ventas, compras, débito, crédito, PPM | CON |
| RF-107 | Avisar al cliente el monto a pagar del F29 | M | ✅ | Aviso con progreso; queda registrado | CON |
| RF-108 | Detectar meses anteriores pendientes de declarar | M | ✅ | Lista de períodos pendientes | CON, AUD |
| RF-109 | Panel Previred por mes con lista de control | M | ✅ | Liquidaciones, carga, aviso, DNP | CON |
| RF-110 | Generar archivo de carga Previred | M | ✅ | Layout vigente | CON |
| RF-111 | Indicadores previsionales y tributarios del mes | M | ✅ | Editables por admin | CON |
| RF-112 | Operación Renta: análisis, cálculo y declaraciones | M | ❌ | Los 5 endpoints responden «sin implementar» | CON, JEF |
| RF-113 | Análisis de retiros de socios | S | 🟡 | Libro de retiros existe; falta su vínculo con renta | CON |
| RF-114 | Calendario tributario con vencimientos por empresa | S | 🟡 | Vencimientos por F29/Previred; falta vista calendario | CON |

## K. RRHH y remuneraciones · RF-115 a RF-126

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RF-115 | Ficha del trabajador con contrato, AFP y salud | M | ✅ | Datos previsionales completos | CON |
| RF-116 | Listado de trabajadores activos | M | ✅ | Cuadra con el dashboard | CON |
| RF-117 | Registrar asistencia | S | ✅ | Por día y trabajador | CON |
| RF-118 | Haberes fijos y movimientos del mes | M | ✅ | Se suman a la liquidación | CON |
| RF-119 | Licencias médicas | M | ✅ | Descuentan días | CON |
| RF-120 | Previsualizar y generar liquidaciones (individual y masiva) | M | ✅ | Cálculo con parámetros del mes | CON |
| RF-121 | Enviar la liquidación al trabajador y descargarla | M | ✅ | PDF y registro de envío | CON |
| RF-122 | Marcar remuneraciones del período como pagadas | M | ✅ | Estado «pagada» | CON |
| RF-123 | Vacaciones: saldo y registro | M | ✅ | Saldo por trabajador | CON |
| RF-124 | Finiquitos con causal y cálculo | M | ✅ | Previsualizar antes de guardar | CON |
| RF-125 | Certificados de remuneraciones | S | ✅ | Por trabajador | CON |
| RF-126 | Generar contratos de trabajo desde plantilla | S | ❌ | Hoy solo contratos de oficina virtual | CON |

## L. Bancos y caja · RF-127 a RF-132

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RF-127 | Registrar cuentas bancarias por empresa | M | ✅ | Banco, tipo, número | CON |
| RF-128 | Cargar cartolas y evitar movimientos repetidos | M | ✅ | Repetido por cuenta, no por empresa | CON |
| RF-129 | Conciliación bancaria contra contabilidad | M | 🟡 | Estado de conciliación por movimiento; validar cuadratura | CON, AUD |
| RF-130 | Movimientos de caja (ingresos y egresos en efectivo) | M | ✅ | Con medio de pago y glosa | CON |
| RF-131 | Conexión directa con bancos (API) | C | 🟡 | Hay «bancos conectados»; validar alcance | JP |
| RF-132 | Saldo bancario vs. saldo contable con diferencia | S | ❌ | Reporte de diferencia por cuenta | AUD |

## M. Reportería y exportación · RF-133 a RF-138

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RF-133 | KPIs por rango de fechas (ventas, compras, margen) | M | ✅ | Rango libre | JEF |
| RF-134 | Libro de remuneraciones | M | ✅ | Por período | CON |
| RF-135 | Exportar listados a Excel | M | 🟡 | Existe en cobranza e importaciones; falta en libros | CON |
| RF-136 | Reportes en PDF con identificación de la empresa | M | 🟡 | Balance sí; libros, por agregar | CON |
| RF-137 | Estadísticas por empresa de la cartera | S | ✅ | Recaudación e indicadores por empresa | JEF |
| RF-138 | Documentación del sistema dentro de la aplicación | C | ✅ | Módulo de documentación, solo lectura | QA |

## N. Portal del cliente · RF-139 a RF-142

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RF-139 | El cliente entra y ve solo sus empresas | M | ✅ | Candado de rutas por rol Cliente | AUD |
| RF-140 | Resumen y ficha de su empresa | M | ✅ | Datos de su empresa | JEF |
| RF-141 | Emitir sus propias facturas | S | ✅ | Con límite de envío masivo | CON |
| RF-142 | Ver y pagar sus cobros pendientes | S | 🟡 | Pago Flow existe; integrarlo en el portal | JEF |

## O. Auditoría · RF-143 a RF-146

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RF-143 | Registrar quién hizo qué y cuándo en acciones sensibles | M | ✅ | `bitacora_sistema`; suite `qa auditoria` | AUD |
| RF-144 | Consultar la bitácora con filtros (fecha, módulo, usuario) | M | ✅ | `GET /api/auditoria`, solo admin | AUD |
| RF-145 | Pantalla de auditoría para el administrador | S | ❌ | Hoy se consulta por API o preguntándole a VSV AI | AUD, JEF |
| RF-146 | Exportar la bitácora para revisión externa | S | ❌ | CSV/Excel del rango | AUD |

## P. Asistente VSV AI · RF-147 a RF-150

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RF-147 | Responder preguntas sobre todos los módulos con datos reales | S | ✅ | 30 herramientas; rutas verificadas por prueba | JEF |
| RF-148 | Proponer acciones (tarea, reunión, nota) y ejecutarlas solo al confirmar | S | ✅ | Tarjeta + «Confirmar»; sin duplicados | AUD |
| RF-149 | Hablarle y que responda por voz; resumen del día | C | ✅ | Micrófono, modo conversación, «Oye VSV» | JEF |
| RF-150 | Aprender lo que el equipo le enseña y poder olvidarlo | C | ✅ | «Lo que sé»; no guarda claves | AUD, JEF |

---

# PARTE II · REQUERIMIENTOS NO FUNCIONALES (150)

## 1. Seguridad · autenticación y sesiones · RNF-001 a RNF-012

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RNF-001 | Contraseñas almacenadas con hash bcrypt | M | ✅ | Ninguna contraseña legible en la base | AUD |
| RNF-002 | Política de contraseña mínima (largo, complejidad) | M | 🔍 | Definir y probar la regla exacta | QA, AUD |
| RNF-003 | Límite de intentos de login por cuenta y por IP | M | ✅ | 10 por cuenta, 60 por IP en la ventana | QA |
| RNF-004 | Mensaje de login que no revela si el correo existe | M | 🔍 | Mismo mensaje para correo o clave incorrecta | QA |
| RNF-005 | Sesión validada en cada petición | M | ✅ | Sesión inválida → 401 | QA |
| RNF-006 | Sesión con vencimiento y barrido de caducadas | M | ✅ | Suite `qa sesion` | AUD |
| RNF-007 | Token de recuperación guardado con hash, vencimiento y un solo uso | M | ✅ | Token reutilizado → rechazo | AUD |
| RNF-008 | Usuario desactivado pierde el acceso de inmediato | M | ✅ | Suite `qa roles` | AUD |
| RNF-009 | Re-autenticación para acciones críticas (borrar empresa, cambiar rol) | S | ❌ | Pide la contraseña otra vez | AUD |
| RNF-010 | Segundo factor para administradores | S | ❌ | Ver RF-010 | AUD, JEF |
| RNF-011 | Cerrar todas las sesiones de un usuario a pedido | S | ❌ | Botón «cerrar sesión en todos lados» | AUD |
| RNF-012 | Aviso de inicio de sesión desde un dispositivo nuevo | C | ❌ | Correo al usuario | AUD |

## 2. Seguridad · autorización y aislamiento · RNF-013 a RNF-022

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RNF-013 | Aislamiento por organización en TODA consulta | M | ✅ | Suite `qa seguridad`; ningún dato cruzado | AUD |
| RNF-014 | Permisos verificados en el servidor, no solo ocultando botones | M | ✅ | Llamar la API directo sin permiso → 403 | QA, AUD |
| RNF-015 | Módulos por usuario aplicados en el servidor | M | ✅ | `requireModulo` en cada montaje | AUD |
| RNF-016 | El rol Cliente solo alcanza una lista cerrada de rutas | M | ✅ | Cualquier otra → denegada | AUD |
| RNF-017 | Imposibilidad de escalar privilegios cambiándose el rol | M | ✅ | Suite `qa roles` | AUD |
| RNF-018 | Referencias a otra organización rechazadas (ids ajenos) | M | ✅ | Tarea/reunión con id ajeno → 400 | QA |
| RNF-019 | Identificadores mal formados → 404, no error de base | S | ✅ | `validarUuidParams` | QA |
| RNF-020 | Principio de mínimo privilegio para cuentas nuevas | M | ✅ | Usuario nuevo empieza sin empresas | AUD |
| RNF-021 | Revisión periódica de accesos (quién tiene qué) | S | 🔍 | Reporte trimestral firmado por jefatura | AUD, JEF |
| RNF-022 | Separación de funciones: quien emite no aprueba | S | 🟡 | Flujo de aprobación existe; validar que sean personas distintas | AUD |

## 3. Seguridad de la aplicación · RNF-023 a RNF-032

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RNF-023 | Consultas SQL parametrizadas (sin inyección) | M | ✅ | Suite `qa seguridad` y `validar-sql` | QA |
| RNF-024 | Cabeceras de seguridad HTTP | M | ✅ | `helmet` activo | QA |
| RNF-025 | Límite de peticiones por cliente | M | ✅ | `apiLimiter`, límites de envío masivo | QA |
| RNF-026 | Errores sin detalles internos (trazas, SQL, rutas) | M | ✅ | 5xx con mensaje genérico | QA, AUD |
| RNF-027 | Tamaño máximo de archivos y cuerpos | M | ✅ | 7 MB por envío; mensaje claro | QA |
| RNF-028 | Validación de entrada en todos los formularios del servidor | M | 🟡 | Esquemas en usuarios; extender a todos | QA |
| RNF-029 | Secretos solo en variables de entorno, nunca en el repo | M | ✅ | `verificar-config-produccion` en CI | AUD |
| RNF-030 | Dependencias sin vulnerabilidades críticas | M | 🔍 | `npm audit` en CI sin críticas | QA |
| RNF-031 | Lectura de archivos del servidor restringida | M | ✅ | Suite `qa documentacion` | QA |
| RNF-032 | Prueba de penetración externa anual | S | 🔍 | Informe y plan de corrección | AUD, JEF |

## 4. Protección de datos personales · RNF-033 a RNF-042

> Marco: Ley 19.628 y Ley 21.719 de protección de datos personales (Chile).
> Confirmar con asesoría legal las obligaciones y plazos exactos.

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RNF-033 | RUT y correo cifrados en reposo | M | ✅ | Columnas `*_encrypted` + hash para buscar | AUD |
| RNF-034 | Credenciales de terceros (SII, Previred) cifradas | M | ✅ | Nunca en texto plano | AUD |
| RNF-035 | Datos sensibles de trabajadores (salud, previsión) solo para quien corresponde | M | ✅ | RRHH exige Administrador | AUD |
| RNF-036 | No enviar a terceros (incluida la IA) más datos que los necesarios | M | ✅ | VSV AI declara qué campos recibe | AUD |
| RNF-037 | Inventario de datos personales y su finalidad | M | 🔍 | Documento de tratamiento | AUD, JEF |
| RNF-038 | Derechos del titular: acceso, rectificación, supresión | M | 🟡 | Baja de correos existe; falta procedimiento completo | AUD |
| RNF-039 | Plazo de conservación y eliminación de datos | S | ❌ | Política y proceso de purga | AUD |
| RNF-040 | Acuerdos de tratamiento con proveedores (Supabase, Railway, Groq, Flow) | M | 🔍 | Contratos revisados | AUD, JEF |
| RNF-041 | Procedimiento ante una filtración de datos | M | 🔍 | Plan escrito y responsables | AUD, JEF |
| RNF-042 | No guardar claves en campos de texto libre | M | 🟡 | Bloqueado en VSV AI; extender al resto de campos libres | AUD |

## 5. Trazabilidad y auditoría · RNF-043 a RNF-054

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RNF-043 | Toda acción sobre dinero deja quién, qué y cuándo | M | ✅ | Suite `qa auditoria` | AUD |
| RNF-044 | La bitácora guarda el NOMBRE, no solo el id | M | ✅ | Sobrevive al borrado del usuario | AUD |
| RNF-045 | La bitácora es solo de inserción (append-only) | M | 🟡 | Sin rutas de edición; falta bloqueo a nivel de base | AUD |
| RNF-046 | Fecha y hora con zona horaria (Chile) | M | ✅ | `timestamptz` | AUD |
| RNF-047 | Las anulaciones no borran: marcan | M | ✅ | Cobros, conocimiento IA | AUD, CON |
| RNF-048 | Lo hecho por la IA queda marcado como tal | M | ✅ | Tareas `origen=ia`, notas `esIa` | AUD |
| RNF-049 | Quién contabilizó y aprobó cada comprobante | M | ✅ | `contabilizado_por`, estado aprobado | AUD, CON |
| RNF-050 | Historial de cambios de fichas (antes/después) | S | ❌ | Ver qué valor tenía antes | AUD |
| RNF-051 | Registro de accesos (logins exitosos y fallidos) | S | 🟡 | Sesiones guardadas; falta registro de fallidos | AUD |
| RNF-052 | Retención de la bitácora por al menos 6 años | M | 🔍 | Política y respaldo de la tabla | AUD |
| RNF-053 | Revertir un cambio cuando sea posible | S | 🟡 | Centralización reversible; tareas no | AUD |
| RNF-054 | Rastreo de una cifra hasta su documento de origen | M | 🟡 | Factura→cobro→pago sí; asiento→documento por validar | AUD, CON |

## 6. Integridad contable y financiera · RNF-055 a RNF-066

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RNF-055 | Todo comprobante cuadra (Debe = Haber) | M | ✅ | No se guarda descuadrado | CON |
| RNF-056 | Montos en pesos sin errores de redondeo acumulados | M | 🔍 | Pruebas de redondeo en IVA y totales | CON, QA |
| RNF-057 | Operaciones de dinero en transacciones (todo o nada) | M | 🟡 | Usado en procesos críticos; auditar el resto | QA, AUD |
| RNF-058 | Sin cobros ni facturas duplicadas por reintento | M | ✅ | Detección de duplicado; acciones idempotentes en IA | CON |
| RNF-059 | Folios del SII únicos por empresa y tipo | M | ✅ | Folio BIGINT, unicidad | CON |
| RNF-060 | Facturar ≠ cobrar: nunca se mezclan en reportes | M | ✅ | Recaudación por fecha de pago | CON |
| RNF-061 | Período cerrado no admite cambios | M | ❌ | Ver RF-103 | CON, AUD |
| RNF-062 | Cifras de pantallas cuadran con la base | M | ✅ | Suite `qa funcional` | CON, QA |
| RNF-063 | Integridad referencial entre CRM, cobranza, SII y correos | M | ✅ | Suite `qa integracion` | QA |
| RNF-064 | Fechas de negocio en hora de Chile (no UTC) | M | ✅ | `instanteDesdeTexto`, `hoyChile` | CON |
| RNF-065 | Validación de RUT con dígito verificador | M | 🔍 | Prueba con RUT inválidos | CON, QA |
| RNF-066 | Respaldo antes de eliminaciones masivas | S | ❌ | Copia automática previa | AUD |

## 7. Cumplimiento normativo · RNF-067 a RNF-074

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RNF-067 | Documentos tributarios conforme a la normativa del SII vigente | M | 🟡 | Emisión real vía portal; validar cambios normativos | CON |
| RNF-068 | Parámetros legales (UF, UTM, topes, tasas) actualizables sin programar | M | ✅ | Indicadores y parámetros editables | CON |
| RNF-069 | Liquidaciones conforme al Código del Trabajo y Previred | M | 🔍 | Revisión por contador con casos reales | CON |
| RNF-070 | Conservación de documentos tributarios por 6 años | M | 🔍 | PDFs y XML respaldados | CON, AUD |
| RNF-071 | Libros con el formato exigido por el SII | S | 🔍 | Comparación con formato oficial | CON |
| RNF-072 | Plazos legales (F29, Previred) visibles con alertas | M | ✅ | Vencimiento y «fuera de plazo» | CON |
| RNF-073 | Consentimiento para comunicaciones comerciales | S | 🟡 | Baja existe; registrar el consentimiento | AUD |
| RNF-074 | Términos de uso y política de privacidad publicados | M | 🔍 | Visibles en el sitio y el portal | AUD, JEF |

## 8. Rendimiento · RNF-075 a RNF-084

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RNF-075 | Dashboard carga en menos de 2 s | M | 🟡 | Suite `qa rendimiento` mide; fijar umbral en CI | QA |
| RNF-076 | Búsquedas responden en menos de 1 s | M | 🟡 | Medido en buscador; umbral formal | QA |
| RNF-077 | Listados de admin en menos de 3 s | S | 🟡 | Idem | QA |
| RNF-078 | Reportes en menos de 5 s para un año de datos | S | 🔍 | Medir con la empresa más grande | QA, CON |
| RNF-079 | 10 usuarios simultáneos sin degradación | M | ✅ | Suite `qa rendimiento` (10 en paralelo) | QA |
| RNF-080 | Listados paginados o acotados | M | 🟡 | Muchos con tope 1000; paginar los grandes | QA |
| RNF-081 | Procesos masivos en segundo plano con progreso | M | ✅ | Facturación, avisos, PDFs con progreso | JP |
| RNF-082 | Tamaño de respuestas acotado | S | ✅ | Medido en suite de rendimiento | QA |
| RNF-083 | Índices en tablas de alto volumen | S | 🟡 | Bitácora indexada; revisar documentos | QA |
| RNF-084 | Asistente responde en menos de 10 s (p95) | C | 🔍 | Depende del plan de Groq | JEF |

## 9. Disponibilidad y continuidad · RNF-085 a RNF-096

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RNF-085 | Disponibilidad mensual ≥ 99,5 % | M | 🔍 | Monitor externo con historial | JEF |
| RNF-086 | Respaldo diario automático de la base | M | 🔍 | Confirmar plan Supabase y retención | AUD, JEF |
| RNF-087 | Prueba de restauración trimestral | M | 🔍 | Acta con tiempo real de restauración | AUD |
| RNF-088 | Recuperación ante falla en menos de 1 hora (RTO) | M | 🔍 | Simulacro documentado | JEF |
| RNF-089 | Pérdida máxima de datos de 24 h (RPO) | M | 🔍 | Coherente con el respaldo | JEF |
| RNF-090 | Respaldos en más de una ubicación | S | 🔍 | Copia fuera del proveedor | AUD |
| RNF-091 | Un módulo caído no tumba los demás | M | ✅ | VSV AI separado; «arranque blindado» del servidor | JP |
| RNF-092 | Si un servicio externo falla, el sistema lo dice claro | M | ✅ | SII, Groq, Flow con mensajes legibles | QA |
| RNF-093 | Procesos largos sobreviven a una caída o se pueden retomar | S | 🟡 | Se pueden detener; retomar por validar | JP |
| RNF-094 | Ventanas de mantenimiento avisadas | S | 🔍 | Aviso con 48 h | JEF |
| RNF-095 | Plan de continuidad si el SII no responde el día de vencimiento | M | 🔍 | Procedimiento manual escrito | CON |
| RNF-096 | Salud de servicios externos visible para el admin | S | 🟡 | Estado de VSV AI y robots; falta panel único | JEF |

## 10. Escalabilidad y multi-organización · RNF-097 a RNF-102

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RNF-097 | Soportar varias organizaciones independientes | M | ✅ | Multi-tenant por organización | JEF |
| RNF-098 | 500 empresas por organización sin cambios de diseño | S | 🔍 | Prueba de carga con datos sintéticos | QA |
| RNF-099 | Alta de una organización nueva sin intervención técnica | S | 🟡 | Modelo listo; falta asistente de alta | JEF |
| RNF-100 | Crecer en usuarios sin degradar la sesión | S | 🔍 | Prueba con 50 sesiones | QA |
| RNF-101 | Servicios con estado (memoria IA) preparados para más de una instancia | C | ❌ | Memoria de VSV AI a Redis/Postgres | JP |
| RNF-102 | Costos por organización medibles | C | ❌ | Uso de IA, correos y almacenamiento por organización | JEF |

## 11. Usabilidad · RNF-103 a RNF-112

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RNF-103 | Interfaz en español de Chile, sin tecnicismos | M | ✅ | Revisión de textos | JEF |
| RNF-104 | Errores en lenguaje claro y con qué hacer | M | ✅ | Sin códigos ni trazas | QA |
| RNF-105 | Confirmación antes de acciones destructivas o masivas | M | ✅ | Diálogo de confirmación | AUD |
| RNF-106 | Responsive: escritorio, tablet y móvil | M | 🟡 | Panel IA sí; revisar módulos contables en móvil | QA |
| RNF-107 | Montos con separador de miles y sin decimales en pesos | M | ✅ | $4.671.956 | CON |
| RNF-108 | Estados vacíos que explican qué hacer | S | 🟡 | Revisar módulo por módulo | QA |
| RNF-109 | Navegación sin perder el contexto (empresa, filtros) | S | ✅ | Empresa activa persistente | CON |
| RNF-110 | Atajos de teclado en tareas frecuentes | C | 🟡 | Enter/Escape en el asistente | JP |
| RNF-111 | Ayuda contextual o documentación en la app | S | ✅ | Módulo de documentación | JEF |
| RNF-112 | Tiempo de aprendizaje de un usuario nuevo ≤ 1 día | S | 🔍 | Prueba con persona nueva | JEF |

## 12. Accesibilidad · RNF-113 a RNF-117

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RNF-113 | Contraste suficiente (WCAG 2.1 AA) | S | 🔍 | Auditoría automática | QA |
| RNF-114 | Uso completo con teclado | S | 🔍 | Recorrido sin mouse | QA |
| RNF-115 | Botones con nombre accesible (lectores de pantalla) | S | 🟡 | Muchos íconos con `title`; validar | QA |
| RNF-116 | Texto escalable al 200 % sin romper el diseño | C | 🔍 | Prueba de zoom | QA |
| RNF-117 | Uso por voz como alternativa | C | ✅ | Asistente por voz | JEF |

## 13. Compatibilidad e integración · RNF-118 a RNF-124

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RNF-118 | Chrome, Edge, Firefox y Safari (últimas 2 versiones) | M | 🟡 | «Oye VSV» solo Chrome/Edge (avisado) | QA |
| RNF-119 | Integración SII tolerante a cambios del portal | M | 🟡 | Robot de navegador: frágil ante cambios del SII | JP, CON |
| RNF-120 | Integración Previred con layout versionado | M | ✅ | Versión de layout declarada | CON |
| RNF-121 | Integración de pagos con confirmación del servidor (no del navegador) | M | ✅ | Flow `confirmacion` del lado del servidor | AUD |
| RNF-122 | Exportaciones en formatos abiertos (Excel, PDF, CSV) | M | 🟡 | Ver RF-135/136 | CON |
| RNF-123 | Importación desde Excel validada antes de guardar | S | ✅ | Previsualización | QA |
| RNF-124 | API interna documentada | S | 🟡 | Comentarios extensos; falta especificación formal | JP |

## 14. Mantenibilidad · RNF-125 a RNF-132

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RNF-125 | Código con las decisiones explicadas donde se toman | M | ✅ | Comentarios con fecha y motivo | JP |
| RNF-126 | Esquema de base versionado (migraciones) | M | 🟡 | Carpeta de migraciones + verificación al arrancar; unificar | JP |
| RNF-127 | Configuración por variables de entorno | M | ✅ | Sin URLs fijas en el backend | JP |
| RNF-128 | Módulos desacoplados (IA en servicio aparte) | S | ✅ | VSV AI independiente | JP |
| RNF-129 | Bitácora de cambios del sistema | S | ✅ | `BITACORA_SESION.md`, commits descriptivos | JP |
| RNF-130 | Funciones de pantallas grandes divididas en componentes | S | 🟡 | Revisar archivos > 1.500 líneas | JP |
| RNF-131 | Dependencias actualizadas trimestralmente | S | 🔍 | Registro de actualización | JP |
| RNF-132 | Repositorio sin archivos de datos reales | M | 🟡 | Hay logs/JSON en la raíz: revisar y sacar | AUD |

## 15. Calidad y pruebas · RNF-133 a RNF-140

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RNF-133 | Suite de QA automatizada contra API real | M | ✅ | `qa/`: 124 casos, ~25 s | QA |
| RNF-134 | CI que compila y prueba en cada cambio | M | 🟡 | `qa.yml`; la suite no corre sin secretos de base | QA, JP |
| RNF-135 | Pruebas de seguridad y roles en cada versión | M | ✅ | `qa:seguridad` | QA, AUD |
| RNF-136 | Pruebas de regresión | M | ✅ | Suite `regresion` (26) | QA |
| RNF-137 | Pruebas del asistente sin red ni modelo | S | ✅ | 357 pruebas en `vsv-ai/tests` | QA |
| RNF-138 | Benchmark del modelo de IA con casos reales | S | ✅ | 45 casos; vetar al que inventa cifras | QA |
| RNF-139 | Ambiente de pruebas separado de producción | M | 🔍 | Base de pruebas propia | QA, AUD |
| RNF-140 | Criterio de «listo»: pruebas verdes + revisión | M | 🔍 | Definición escrita y aplicada | JP, QA |

## 16. Observabilidad y soporte · RNF-141 a RNF-145

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RNF-141 | Logs con identificador por petición | S | 🟡 | En VSV AI sí; extender al backend | JP |
| RNF-142 | Alertas automáticas ante errores 5xx o caídas | M | 🔍 | Notificación al equipo técnico | JP, JEF |
| RNF-143 | Monitoreo de procesos programados (avisos, sincronizaciones) | S | 🟡 | Progreso visible; falta alerta si no corrió | JP |
| RNF-144 | Soporte en horario hábil con tiempos de respuesta | S | 🔍 | Acuerdo escrito | JEF |
| RNF-145 | Registro de incidentes y causa raíz | S | 🟡 | Comentarios en código; formalizar | JP, AUD |

## 17. IA responsable · RNF-146 a RNF-150

| ID | Requerimiento | Prio | Estado | Criterio de aceptación | Miradas |
|---|---|---|---|---|---|
| RNF-146 | La IA nunca inventa cifras del negocio | M | ✅ | Benchmark de alucinación; regla del prompt | AUD, CON |
| RNF-147 | La IA no puede ver más que el usuario que pregunta | M | ✅ | Usa la sesión del usuario; no hay cuenta de servicio | AUD |
| RNF-148 | La IA no escribe sin confirmación humana | M | ✅ | Tarjeta de confirmación | AUD |
| RNF-149 | Lo que la IA aprende es visible, atribuible y reversible | M | ✅ | «Lo que sé», autor, olvidar | AUD |
| RNF-150 | La IA se puede apagar sin desplegar código | M | ✅ | `VSV_AI_ACCIONES`, `VSV_AI_APRENDER`, `VSV_AI_URL` | JEF |

---

# PARTE III · CINCO MIRADAS AL MISMO DOCUMENTO

## Resumen del estado

| | ✅ | 🟡 | ❌ | 🔍 | Total |
|---|---|---|---|---|---|
| Funcionales | 126 | 11 | 13 | 0 | 150 |
| No funcionales | 70 | 34 | 10 | 36 | 150 |
| **Total** | **196** | **45** | **23** | **36** | **300** |

Prioridad: 194 **M** (deben estar), 89 **S**, 17 **C**.

Lectura rápida: **lo funcional está maduro** (84 % listo). Lo que falta está
en **lo no funcional que no vive en el código**: respaldos, continuidad,
privacidad formal y monitoreo. Eso no se programa: se decide, se contrata y se
documenta.

---

## 👷 Mirada del jefe de proyecto

**Qué mira:** alcance, dependencias, riesgos de plazo, deuda técnica.

**Riesgos principales**
1. **RF-087 / RNF-119 · SII por robot de navegador.** La emisión automatiza el
   portal del SII. Funciona, pero un cambio de pantalla del SII lo detiene el
   día menos pensado. Es el riesgo técnico #1.
2. **RF-112 · Operación Renta sin implementar.** Es un módulo entero con
   temporada fija (abril). Si se quiere para la próxima Operación Renta, hay
   que empezar ahora.
3. **RF-103 / RF-104 · Cierre de período y apertura.** Sin cierre, cualquier
   comprobante puede tocar un mes ya declarado.
4. **RNF-134 · CI sin la suite de QA.** El CI compila pero la suite no corre
   sin secretos de base: los errores se detectan después.

**Siguiente iteración sugerida (orden por valor/riesgo)**

| # | Bloque | IDs | Tamaño |
|---|---|---|---|
| 1 | Cierre de período y apertura | RF-103, RF-104, RNF-061 | M |
| 2 | Continuidad: respaldos y restauración probada | RNF-086 a RNF-090 | S (gestión) |
| 3 | Pantalla de auditoría + exportar | RF-145, RF-146 | S |
| 4 | Seguridad de admin: 2FA, re-autenticación | RF-010, RNF-009 a RNF-011 | M |
| 5 | Operación Renta | RF-112, RF-113 | L |
| 6 | Exportación de libros a Excel/PDF | RF-135, RF-136 | S |
| 7 | Guías de despacho y boletas | RF-078, RF-079 | M |

## 🧪 Mirada de QA

**Qué mira:** que cada requerimiento sea comprobable y esté comprobado.

- **Cobertura actual:** `qa/` (124 casos contra API real) + `vsv-ai/tests`
  (357 pruebas sin red). Cubren bien seguridad, roles, aislamiento, cobranza,
  CRM, integración y auditoría.
- **Huecos de prueba** (requerimientos ✅ o 🟡 sin prueba automática
  identificada): RNF-056 redondeo de IVA, RNF-065 validación de RUT, RF-094
  balance cuadrado con casos límite, RF-120 cálculo de liquidaciones con casos
  del Código del Trabajo, RNF-106 responsive, RNF-113/114 accesibilidad.
- **Bloqueante de proceso:** RNF-139 (ambiente de pruebas separado) y
  RNF-134 (que la suite corra en CI). Sin eso, «pasa en QA» depende de que
  alguien la corra a mano.
- **Regla propuesta:** ningún requerimiento pasa a ✅ sin su criterio de
  aceptación automatizado o un acta de prueba manual firmada.

**Plan de prueba por prioridad**

| Prioridad | Qué | Cómo |
|---|---|---|
| 1 | Cálculos de dinero (IVA, liquidaciones, tramos, balance) | Casos con resultado calculado por contador |
| 2 | Seguridad y roles | Suites existentes, en CI |
| 3 | Integraciones (SII, Previred, Flow) | Casos contra ambiente de certificación |
| 4 | Rendimiento | Umbrales de RNF-075 a RNF-078 en CI |
| 5 | Usabilidad y accesibilidad | Recorridos y herramienta automática |

## 🧮 Mirada del contador

**Qué mira:** que las cifras sean correctas, cuadren y cumplan la norma.

**Lo que está bien**
- Comprobantes cuadrados y con flujo de aprobación (RF-091, RF-092).
- Facturar y cobrar no se mezclan (RNF-060).
- Libros de ventas, compras, honorarios y remuneraciones (RF-097, RF-099, RF-134).
- F29 y Previred de toda la cartera con estados y vencimientos (RF-105 a RF-110).
- Centralización de remuneraciones reversible (RF-102).

**Lo que preocupa**
1. **Sin cierre de período (RF-103).** Un mes declarado en el F29 se puede
   modificar después. Es lo primero a corregir.
2. **Sin traspaso de apertura (RF-104).** El cambio de año se hace a mano.
3. **Operación Renta (RF-112)** no existe: la temporada de abril se hará
   fuera del sistema.
4. **Depreciación (RF-100) y conciliación bancaria (RF-129)** requieren
   validación con casos reales antes de confiar en ellas.
5. **Guías de despacho y boletas (RF-078, RF-079)** si hay clientes que las
   necesitan.

**Validaciones que el contador debe firmar:** RNF-056 (redondeo), RNF-069
(liquidaciones), RNF-071 (formato de libros), RF-094 (balance).

## 🔎 Mirada del auditor

**Qué mira:** control interno, trazabilidad, segregación de funciones,
evidencia.

**Controles presentes**
- Bitácora con nombre, rol, fecha y zona horaria (RNF-043, RNF-044, RNF-046).
- Anular no es borrar (RNF-047).
- Aislamiento entre organizaciones probado (RNF-013).
- Credenciales y RUT cifrados (RNF-033, RNF-034).
- Lo que hace la IA queda marcado y no ejecuta sin confirmación (RNF-048, RNF-148).

**Hallazgos**

| # | Hallazgo | IDs | Riesgo |
|---|---|---|---|
| H1 | No existe cierre de período contable | RF-103, RNF-061 | Alto |
| H2 | Respaldos y restauración no evidenciados | RNF-086 a RNF-090 | Alto |
| H3 | Administradores sin segundo factor ni re-autenticación | RF-010, RNF-009 | Alto |
| H4 | La bitácora no está protegida contra edición a nivel de base | RNF-045 | Medio |
| H5 | No hay historial antes/después de fichas ni de estados de tareas | RNF-050, RF-052 | Medio |
| H6 | Segregación de funciones (emite/aprueba) no forzada | RNF-022 | Medio |
| H7 | Sin pantalla ni exportación de auditoría | RF-145, RF-146 | Medio |
| H8 | Protección de datos sin documentación formal (inventario, plazos, filtraciones) | RNF-037 a RNF-041 | Medio |
| H9 | Archivos de datos en la raíz del repositorio | RNF-132 | Bajo |

**Evidencia a pedir:** acta de restauración de respaldo, lista de usuarios
con rol Administrador revisada por jefatura, contratos con proveedores
(Supabase, Railway, Groq, Flow), muestra de 20 eventos de bitácora vs.
operaciones reales.

## 👔 Mirada de jefatura

**Qué mira:** si el sistema sostiene el negocio, cuánto riesgo hay y qué
decidir.

**En una frase:** el sistema ya opera el día a día del estudio (clientes,
cobranza, facturación, contabilidad, F29, Previred, remuneraciones) y lo que
falta es sobre todo **blindaje**: cierre contable, respaldos probados y
seguridad de administradores.

**Decisiones que solo jefatura puede tomar**

| # | Decisión | Por qué importa |
|---|---|---|
| 1 | ¿Se implementa Operación Renta antes de abril? | Es el módulo más grande pendiente (RF-112) |
| 2 | ¿Se migra la emisión del SII de robot a servicio web oficial? | Riesgo #1 de continuidad (RF-087) |
| 3 | ¿Quién es responsable de respaldos y de la prueba de restauración? | Hoy no hay evidencia (RNF-086/087) |
| 4 | ¿Se exige segundo factor a los administradores? | Hallazgo de auditoría H3 |
| 5 | ¿El sistema se venderá a otros estudios? | Define la prioridad de RNF-099 y RNF-102 |
| 6 | ¿Plan pagado de IA (Groq) o servidor propio? | Fluidez del asistente (RNF-084) |
| 7 | Contratar revisión legal de protección de datos | Ley 21.719 (RNF-037 a RNF-041) |

**Indicadores para seguir mes a mes:** disponibilidad (RNF-085), errores 5xx,
requerimientos ❌ cerrados, hallazgos de auditoría abiertos, tiempo de cierre
mensual de la cartera.

---

## Trazabilidad con `REQUERIMIENTOS.md` (v1)

| v1 | v2 |
|---|---|
| RF-1.x Autenticación | RF-001 a RF-010 |
| RF-2.x Selección de empresa | RF-015, RF-016, RNF-013 |
| RF-3.x Dashboard | RF-023 a RF-028 |
| RF-4.x Contabilidad | RF-089 a RF-104 |
| RF-5.x Facturación | RF-075 a RF-088 |
| RF-6.x RRHH | RF-115 a RF-126 |
| RF-7.x Operación Renta | RF-112, RF-113 |
| RF-8.x CRM | RF-029 a RF-042 |
| RF-9.x Bancos | RF-127 a RF-132 |
| RF-10.x a RF-15.x Administración | RF-011 a RF-022, RF-133 a RF-138, RF-143 a RF-146 |
| RNF-1 a RNF-9 (v1) | RNF-001 a RNF-150, por categoría |

> Los estados se revisaron contra el código el 01-11-2026. Los marcados 🔍 no
> se pueden comprobar leyendo el repositorio (infraestructura, contratos,
> procesos): requieren evidencia de quien los opera.
