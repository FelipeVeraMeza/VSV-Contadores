# Auditoría RRHH, Bancos y Administración · 03/04-10-2026

Segunda tanda del día, después de `auditoria-facturacion-contabilidad-03-10-2026.md`.
51 correcciones (se anunciaron 52; la 27 resultó no ser un error). Sin commit: lo sube Felipe.

Dos ideas explican casi todo:

- **«Solo la organización» no basta.** RRHH comparaba únicamente `organizacion_id`.
  Quien ve solo sus empresas asignadas (`veSoloAsignadas`) abría fichas, sueldos,
  liquidaciones, licencias y finiquitos de toda la oficina. Ahora todo pasa por
  `empresaPermitida`, como Contabilidad.
- **El registro público (`/auth/register`) crea cuentas activas sin organización.**
  Varias consultas ponían el filtro de organización solo «si el usuario tenía una».

## Críticas

1. `getCompanies`: una cuenta sin organización (cualquiera que se registre) recibía las
   empresas de **todas** las organizaciones, con RUT. Ahora el filtro va siempre.
2. `getCompanyById`: sin portero. Un administrador de otra organización leía la ficha de
   cualquier empresa **con la clave del SII descifrada**.
3. `getCompanies`: `usuarioId` lo decidía el navegador; quien solo ve lo asignado recibía
   la organización entera. Ahora lo decide el servidor.
4. Login: «Cuenta suspendida» se respondía antes de mirar la clave (decía qué RUT existe
   y su estado), y el tiempo de respuesta delataba si el usuario existía.
5. Login: el límite era por IP+usuario; rociar una clave sobre muchos RUT no tenía tope.
   Nuevo `loginIpLimiter` (60 fallidos / 15 min por IP) y `registroLimiter` (5/h por IP).
6. Indicadores previsionales y comisiones AFP (tablas globales): cualquier organización
   los cambiaba para todas. Ahora solo la organización dueña de la plataforma
   (`organizacionDelSistema`, la misma de la cuenta SII; hoy V&O).
7. `GET /credenciales/global` devolvía la clave del SII y la del certificado en texto.
   Ahora dice si hay una guardada; la pantalla conserva la guardada si el campo va vacío.

## RRHH (`remuneraciones`, `liquidaciones`, `finiquitos`, `asistencia`, `centralizacion`)

8–10. Ficha, edición y borrado de trabajador; consolidado del dashboard.
11. `updateTrabajador` liberaba la conexión dos veces (error con la respuesta ya enviada).
12. Plan de cuentas de RRHH solo traía las propias: 231 de 232 empresas salían vacías.
13. Tasa de mutual sin validar. 14. `personaId` de otra organización.
15–21. Liquidaciones: alcance en cargar trabajador, empresa (4 endpoints + consolidado),
    liquidación por id (ver/cambiar estado/borrar), imprimible y envío por correo,
    lote con trabajadores de otra empresa, licencias, borrar novedad/fijo/licencia.
22. Ids que no son uuid daban 500 en seis endpoints.
23–24. Concepto de otra organización en novedades y haberes fijos.
25–26. Novedades y licencias en un mes ya aprobado o pagado (no se aplicaban y nadie se
    enteraba): ahora 409, hay que reabrir.
27. ~~Fecha del certificado en hora del servidor~~ **retirado**: no era un error. El
    proceso fija `TZ=America/Santiago` (src/config/zonaHoraria.js), así que `new Date()`
    ya está en hora de Chile. El cambio se revirtió. Quedan **51** correcciones.
28–34. Finiquitos (trabajador, vacaciones/listado consolidado, ficha), asistencia
    (trabajador, listado, borrado), centralización (organización y asignación).
35. Centralizar dos veces seguidas daba 500 (choque con el índice único): ahora 409.
36. Reversar una centralización cuyo asiento ya fue APROBADO en Contabilidad.

## Bancos

37. Conectar o subir cartola sin empresa dejaba movimientos huérfanos (empresa NULL).
38. Las tandas no iban en transacción: una falla dejaba media cartola.
39. Montos sin validar (negativos, Infinity, ilegibles como $0).
40. Sin tope de filas ni de largo de texto (varchar → 500).
41. Una fecha ilegible del robot tumbaba toda la sincronización.
42. Anti-duplicados O(n×m) y no detectaba filas repetidas dentro del mismo archivo.

## Usuarios y autenticación

43. Sin clave (o usuario sin clave guardada) el login daba 500.
44. Alta con clave vacía u omitida (500, o cuenta con clave vacía).
45. `assignedCompanies` aceptaba empresas de otra organización.
46. Edición parcial: sin `rut` lo dejaba vacío (no podía entrar), sin `email` 500.
47. Edición sin `assignedCompanies` le borraba todas sus empresas.
48. Clave cambiada por un admin no cerraba las sesiones abiertas.
49. Clave cambiada por uno mismo no cerraba sus otras sesiones.
50. `getCompanies` con `limit` que no es número → 500 (y sin tope).
51. Cartola o banco con «Todas» respondía «sin acceso» en vez de pedir la empresa.
52. Sin tope de registros públicos.

## Verificación

- 22/22 comprobaciones llamando a los controladores con usuarios simulados (solo
  lecturas o rechazos previos a escribir), incluidas las consultas armadas con `${}`.
- `PREPARE` de 415 consultas estáticas de 32 archivos tocados: 0 fallas nuevas.
- ESLint sin errores, módulos importan, `vite build` compila.
- **No se corrió `npm run qa`.**

## Para decidir

- **Registro público**: cualquiera crea una cuenta activa y entra. Hoy no ve datos (los
  arreglos de arriba), pero es superficie sin dueño: ¿se quita, o queda «pendiente de
  aprobación»? (Una cuenta sin organización no aparece en ningún listado de admin.)
- `requireModulo` deja pasar a quien no tiene fila en `admin_modulos` (acceso completo).
- Finiquito sin paso de aprobación: la liquidación masiva no puede saber que terminó.
- `/api/dte-consulta` sin módulo (lo usan Facturación y Contabilidad).
