# Auditoría · última tanda · 04-10-2026

Después de `auditoria-rrhh-bancos-admin-03-10-2026.md`. 20 correcciones. Sin commit.

## Corregido

1. **Documentación interna** visible para administradores de otra organización (casos de
   clientes con nombre). Ahora solo la organización dueña de la plataforma.
2. **Panel de inicio con números inventados** (ingresos $1, gastos $2, 3 DTE, 12 empleados
   para cualquier empresa). Ahora sale de los libros de compra/venta y de RRHH.
3. El mismo panel no revisaba de quién era la empresa.
4. **Asistente**: sin hilo, todos los usuarios compartían la conversación `'default'`.
   Ahora el hilo lleva el usuario delante.
5. WhatsApp: un Cliente leía las plantillas internas de la oficina.
6. Temario de reuniones: cualquier invitado comentaba en una tarea privada que no puede ver.
7. Vínculos entre tareas: crear uno no exigía poder editar la tarea de origen.
8. Vínculos y sugerencias mostraban títulos de tareas privadas.
9. **Cobro del Mes** devolvía el avance del robot (RUT y razones sociales) a cualquiera.
10. **«Facturar» en Cobro del Mes usaba la cuenta del SII del sistema** desde cualquier
    organización (el robot se lanzaba sin credenciales y tomaba las del `.env`).
11. Ese camino no tomaba el candado de la cuenta del SII: con una factura manual a la vez,
    el SII botaba las dos sesiones.
12. Cobros por HTTP para una cuenta sin organización (registro público): el SQL con
    `IS NULL OR` veía todas. Se corta en la ruta; el barrido automático sigue igual.
13. Usuarios: `limit`/`page` negativos daban 500.
14. Facturación devolvía al navegador errores de Postgres y rutas del servidor.
15. Subida de Excel en Contabilidad sin tope de tamaño (en memoria: tumbaba el servidor).
16. Logo del cliente: cualquier texto hasta 10 MB; ahora solo imagen y < 500 KB.
17. **XSS** al imprimir un finiquito (nombre, RUT y empresa sin escapar en una ventana del
    mismo origen).
18. **XSS** al imprimir una liquidación (nombre, cargo y glosas).
19. **El token de sesión quedaba en los logs** de Railway (`?sesion=` del canal en vivo).
20. Nombre y correo de cada usuario en el log al editar su perfil.

## Retirado

Se «corrigieron» 13 formateos de hora y la fecha del certificado de RRHH asumiendo el
servidor en UTC. No eran errores: `src/config/zonaHoraria.js` fija `TZ=America/Santiago`.
Se revirtió todo y no cuenta.

## Verificación

- `PREPARE` de 431 consultas de 40 archivos tocados: 0 fallas nuevas.
- ESLint sin errores nuevos (solo `report.*`, apagado desde el 10-09). Rutas importan,
  incluida la importación circular cobros ↔ dte. `vite build` compila.
- Repetidas las pruebas de las rondas anteriores: Contabilidad 15/15, RRHH/Admin 21/21,
  Facturación sin fallas. Panel de inicio probado con datos reales.
- **No se corrió `npm run qa`.**
