# WhatsApp que vende y agenda · landing /agendar (16-12-2026)

Pedido de Felipe: «que la IA venda, que pueda agendar una reunión con Octopus, y una
landing para que la persona se meta». Decisiones tomadas como jefe de proyecto.

## Lo que se encontró (auditoría del 16-12-2026)

| Hallazgo | Qué se hizo |
|---|---|
| Desde el 01-12 00:18 UTC «mati personal» figuraba **conectado** pero no guardó ningún mensaje entrante (antes 100 a 180 por día). Baileys estaba en `7.0.0-rc13`; WhatsApp cambió algo y Baileys sacó la 7.0.0 ese mismo día y 8 versiones más en dos semanas | Baileys → **7.2.3**. Los mensajes que no se pueden descifrar ya no se descartan en silencio: se cuentan y quedan en el log (`🔐`). `getMessage` para los reenvíos. **Vigilancia** cada 30 min: si un número conectado no recibe nada, avisa a su dueño |
| La IA de ventas respondió 32 mensajes en toda su historia (el último el 06-10): en el único número activo (el personal de Matías) está apagada | Se mantiene apagada ahí (contestaría a familia y amigos). Ver «Para dejarlo andando» |
| La revisión diaria de la oficina virtual creaba **un prospecto duplicado cada día** (5 copias de OV-2026-2267): `LOWER($2)` con el mismo parámetro hacía fallar el INSERT del correo | Arreglado en `services/prospectos/seguimiento.js` |
| 218 prospectos viejos sin trabajar (81 de WhatsApp de octubre, 133 perdidos, 4 duplicados) | **Borrados** el 16-12 con OK de Felipe. Respaldo en `Documentos/respaldos-octopus/prospectos-borrados-2026-12-16.csv` (fuera del repo: datos personales) |
| «mati personal» guarda en la base los chats personales de Matías y los manda a Gemini gratuito para calificarlos | **Pendiente de decisión** (ley 21.719) |

## Cómo vende ahora la IA

1. Descubre → diagnostica → propone → cierra (igual que antes, `conocimiento.js`).
2. **Agenda de verdad.** En cada mensaje el servidor le pasa «AGENDA DE REUNIONES»: hasta
   3 horas libres reales del dueño del número (sus reuniones en Octopus), en días distintos,
   mañana y tarde, con su código. La IA ofrece 2 o 3; cuando el cliente elige, deja
   `[[AGENDAR: 2026-12-17 10:00 | motivo]]`.
3. El **servidor** revisa la hora (`problemaDeHora`), la reserva con candado por anfitrión
   (nunca dos en la misma hora), crea/usa el prospecto, y manda la confirmación con el enlace
   de la videollamada. La IA nunca escribe el enlace. Si la hora se ocupó, ofrece otras; si
   algo falla, tarea a una persona.
4. Si el contacto ya tiene una reunión próxima, la IA lo sabe y no agenda otra.

Reglas (`src/lib/agendaVentas.js`): 30 minutos, **solo videollamada** (Padre Mariano es una
oficina virtual sin salas), lunes a viernes hábiles de 9:30 a 17:00, 2 horas de aviso,
10 días hábiles a la vista. Feriados en `FERIADOS` (actualizar cada año).

## Landing `simple-pyme.cl/octopus/agendar`

Pública, primero el celular, con la marca de la oficina virtual. Tres pasos en la misma
página: de qué quiere hablar → día y hora (horas libres reales) → nombre, celular, correo
opcional. Crea el prospecto (origen `web`, sin duplicar por teléfono o correo) y la reunión,
y confirma por WhatsApp y correo. Botón «Agregar a mi calendario». Límite: 5 reservas por
hora por IP y trampa para robots.

API: `GET /api/agenda/publico/horarios`, `POST /api/agenda/publico/reservar`.

## Para dejarlo andando (lo hace una persona)

1. **Número de ventas con la IA encendida.** Conectar «VENTAS MATI» (u otro número solo de
   ventas) escaneando el QR en Comunicaciones → WhatsApp y encender la IA. No encenderla en
   el personal.
2. En Railway: `AGENDA_WHATSAPP=569XXXXXXXX` (el número de ventas) para el botón de
   WhatsApp de la landing.
3. Revisar que «mati personal» vuelva a recibir mensajes después del despliegue. Si en 30
   minutos no entra nada, desconectarlo y escanear el QR de nuevo.
4. Poner el enlace `/agendar` en la bio de Instagram, la web y los anuncios.

## Pruebas

`node --test qa/casos/agenda-ventas.test.mjs` (25, sin base ni red). Siguen pasando
`whatsapp-traspaso` (52), `whatsapp-prospecto` (12), `whatsapp-conocimiento` (16),
`prospectos-whatsapp` (20), `whatsapp-ia-eficiencia` (8), `prospectos-embudo` (49),
`whatsapp-lid` (5), `whatsapp-por-usuario` (5). Las consultas nuevas se validaron contra el
esquema real en una transacción de solo lectura. La landing se recorrió con Chrome sin
interfaz a 390 px y 1366 px contra una API simulada.
