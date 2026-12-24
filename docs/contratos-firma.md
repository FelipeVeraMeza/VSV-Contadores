# Contratos de contabilidad con firma propia

24-12-2026. CRM, Contratos (`/CRM?sub=contratos`). El cliente firma en `/firmar/<enlace>`.

## Cómo se usa

1. **Plantillas y ajustes, Ajustes:** quién firma por nosotros (nombre, RUT, cargo y firma dibujada).
2. **Plantillas y ajustes, Texto por plan:** se escribe el contrato de cada plan y su valor base. Trae un modelo con partes `[COMPLETAR]`; mientras quede una no se puede aprobar.
3. **Mandarme una prueba:** llega al correo de quien la pide, marcada «Prueba, sin validez», y se puede firmar completa.
4. **Aprobar este texto.**
5. **Completar los datos** de los clientes que digan «Datos pendientes». Con la clave del SII guardada, se eligen varios y «Traer datos del SII» llena lo vacío.
6. **Generar, dar por revisados y enviar a firmar**, de a uno o en grupo.

## Reglas

- No sale ningún contrato sin plantilla aprobada, sin quién firma por nosotros o con un dato faltante.
- El valor es siempre el **valor base** de la plantilla. Generar un contrato no cambia lo que se factura.
- Un solo contrato en curso por cliente (candado en la base). Cambiar de plan pide otro y conserva el anterior.
- Lo firmado no se modifica ni se borra, tampoco desde el código (disparadores en la base).
- Generar lo puede hacer cualquiera del equipo con CRM y cartera completa. Aprobar, enviar, anular, validar y cambiar textos o ajustes, solo un administrador.
- Los recordatorios (3, 7 y 15 días, alerta a los 30) y la generación automática por plan nuevo parten **apagados**. Lo automático deja el contrato pendiente de revisión, nunca lo envía.

## Cómo firma el cliente

Lee el texto, escribe su nombre y RUT (tiene que ser el del representante del contrato), dibuja la firma y pone un código de 6 números que llega al correo de la ficha. El código dura 15 minutos, acepta 5 intentos y no queda guardado ni en el historial de correos. También puede pedir una corrección, no aceptarlo o subir el PDF firmado a mano o con firma avanzada (queda «Por validar»).

El PDF firmado lleva una hoja de constancia: quién, cuándo, correo comprobado, IP, dispositivo y la huella SHA-256 del texto que se le mostró. Es firma electrónica simple (Ley 19.799); la validez de cada contrato la revisa quien asesora legalmente a la empresa.

## Piezas

| Qué | Dónde |
|---|---|
| Migración y vuelta atrás | `src/DatabaseThings/migrations/2026-12-24_contratos_firma.sql` y su `ROLLBACK_` (se niega si hay firmados) |
| Reglas compartidas | `src/lib/documentoFirma.js` |
| Servicio | `src/services/documentos/` (`contratos`, `firmaPublica`, `pdf`, `correos`, `base`) |
| Tarea diaria (lunes a viernes 10:00) | `src/utils/contratosAutomaticos.js` |
| Pantallas | `src/components/contratos/` y `src/components/publico/FirmarContrato.jsx` |
| Pruebas | `qa/casos/contratos-firma.test.mjs` (base desechable) |

Para otro tipo de documento se reutilizan las tablas `firma_*` (columna `tipo`), el PDF, los códigos y la página de firma; cambia el servicio que junta los datos.

Sin la migración la pantalla lo dice y el resto del sistema sigue igual.
