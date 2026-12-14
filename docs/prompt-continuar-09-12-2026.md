Retoma el trabajo del 08 y 09-12-2026 en Octopus (repo VSV-Contadores). Lee primero docs/prospectos-requerimientos.md (sección 8, «Estado») y tu memoria.

ESTADO
- En main (subido): recordatorio de pago con el formato aprobado por Felipe, siempre el mismo correo (5fed42d).
- Aplicado en la base el 09-12: migración 2026-12-08_prospectos.sql (4 columnas opcionales en `persona`).
- En LOCAL, sin commit (falta el «súbelo» de Felipe):
  1. Prospectos rehecho: src/components/crm/prospectos/, src/controllers/prospectos.controllers.js,
     src/lib/embudoProspectos.js, src/lib/plantillasProspecto.js, src/services/prospectos/
     (aviso «respondió» + resumen 8:30), cambios en PersonaDetailDrawer, CRM.jsx, whatsappBot/Repo, cotizaciones.
  2. Arreglo del aviso «Enviados: 1» en Recordar pago (src/controllers/dte.controllers.js).
  3. Tesorería compacta (src/components/bancos/CuentasBancarias, MovimientosBancarios, CierreMes).

QUÉ HACER
1. Si Felipe dice «súbelo»: confirma que no haya un envío de correos en curso
   (proceso_en_curso tipo 'recordatorio_pago' en estado 'activo'), corre
   node --test qa/casos/prospectos-embudo.test.mjs y `npx vite build` a una carpeta temporal,
   haz commit SOLO de esos tres cambios y sube a main.
2. Después del despliegue, verificar en producción: la pestaña Prospectos (tarjetas, «Para revivir» 209,
   «Uno tras otro»), Recordar pago (el aviso debe mostrar la tanda real) y Bancos.
   Al día hábil siguiente, a las 8:30, debe llegar «Tu venta de hoy» a Matías.
3. Sugerir a Matías empezar por los 35 que «Respondieron y esperan» con «Uno tras otro» (tope 25 WhatsApp/día).

PENDIENTES (no hacer sin preguntar)
- Prospectos ⏸: link de pago Flow desde la cotización (#57), razón social por RUT (#61),
  convertir solo al pagar (#72), separar persona de oportunidad (#82, conversarlo).
- Hallazgos fuera de alcance (tarea aparte): en Bancos salió un «Abono Terceros» con fecha 09-12 cuando era 08-12;
  el 08-12 unos 25 clientes recibieron dos recordatorios el mismo día (11:51 y 13:18): ofrecer un freno de
  «un recordatorio por factura por día».
- src/components/crm/views/PersonasPanel.jsx quedó sin uso; borrarlo solo si Felipe está de acuerdo.

REGLAS
- No subir sin «súbelo». No matar procesos node ni levantar un segundo backend.
- Contra la base: nada de SET de sesión en el pooler; leer con BEGIN READ ONLY; consultas de a una.
- Correos: siempre una prueba a felipe.veram2001@gmail.com antes de un envío real.
- El recordatorio de pago es SIEMPRE el mismo correo: no agregar frases, plazos ni variantes sin preguntar.
- Las suites qa ov-* fallan por timeout si se corren todas juntas contra la base; córrelas solas.
