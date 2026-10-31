# Plan · Pagos por Flow, transferencias y conciliación con visto bueno

> 06-10-2026 · Jefe de proyecto y QA: Claude (a pedido de Felipe).
> Estado vivo del proyecto. Se cierra cuando los casos de la sección 7
> estén en ✔ y los criterios de la sección 9 se cumplan.

## 1 · Objetivo

**Que cada pago quede ligado a su factura sin revisar transferencia por
transferencia.** El sistema identifica a qué factura corresponde cada pago y lo
propone. Una persona da el visto bueno, y recién ahí la factura queda pagada.
Nada se marca pagado solo.

Alcance:

| Punto | Qué entrega |
|---|---|
| A · Flow | Enlace de pago personalizado por factura (monto exacto, sin escribirlo) y aviso automático de Flow cuando se paga |
| B · Correo masivo | `{{enlace_pago}}` con el enlace personalizado de cada cliente; datos de transferencia correctos; fecha de pago que no quede fija |
| C · Bot WhatsApp | Cierre de Mati con enlace personalizado de Flow (monto calculado por el servidor) o datos de transferencia |
| D · Identificación y visto bueno | Bandeja «Pagos por aprobar»: cada pago con la factura propuesta, el motivo y la confianza; aprobar uno a uno o en bloque |
| E · Módulo de banco | Cartola que sí se carga, movimientos con estado, depósitos de Flow explicados, transferencias con factura propuesta |

## 2 · Línea base medida (06-10-2026)

| Dato | Valor | Qué significa |
|---|---|---|
| Pagos por Flow, últimos 60 días | 38 pagados, $3.032.435 | Flow ya es el canal principal de pago con tarjeta |
| Comisión de Flow en esos 60 días | $90.877 (3,0 %) | Lo que llega al banco es el neto: $2.924.293 |
| Medios dentro de Flow | Webpay 25, Mach 7, Khipu 6 | Khipu es transferencia bancaria pagada a través de Flow |
| Fechas de depósito distintas | 18 | Flow junta varios pagos en un solo abono al BCI |
| Pagos de Flow cuyo correo es de un cliente conocido | **31 de 38 (82 %)**, 25 de una sola empresa | El correo de quien paga identifica a casi todos |
| Pagos sin ninguna pista (correo y monto desconocidos) | 3 de 38 | Estos siempre necesitan revisión a mano |
| Facturas pendientes | 53, por $2.958.222 | |
| Montos distintos entre esas 53 | **13** ($11.900 × 13, $35.700 × 12, $59.500 × 8…) | **Por monto solo no se puede saber de quién es una transferencia** |
| Abonos en la cartola | 421, todos «Abono Cuenta BCI» o «Transf. de fondos» | **El banco no dice quién pagó** |
| Última cartola cargada | 29-05-2026 | El botón «Subir Excel» mandaba la cartola sin sesión y el servidor la rechazaba |
| Plantillas de cobranza | «Recordatorio de pago» y «Factura impaga» | Datos BCI correctos; enlace de Flow genérico; «hasta el 5 de Octubre» escrito fijo |

## 3 · Decisiones

| # | Decisión | Opciones | Recomendado | Estado |
|---|---|---|---|---|
| D1 | ¿Se marca pagada una factura sin intervención? | a) automático · b) **propuesta + visto bueno** | b, pedido de Felipe | ✔ decidido |
| D2 | Pagos con enlace personalizado (la orden dice la factura) | a) aprobar uno a uno · b) **aprobar en bloque los «exactos»** | b: un clic para todos los exactos | Propuesto |
| D3 | ¿Quién da el visto bueno? | Matías · Víctor · cualquiera con Facturación | Cualquiera con el módulo Facturación, y queda registrado quién | Propuesto |
| D4 | Transferencias: ¿cómo identificarlas? | a) solo monto · b) **monto + cliente que avisó/mandó comprobante + N° de factura en el comentario** | b. Además, pedir en el correo «indica el N° de factura en el comentario de la transferencia» | Propuesto |
| D5 | Monto del enlace en el bot | a) lo que dijo la IA · b) **calculado por el servidor con el tarifario** | b: la IA elige los servicios, el servidor pone los precios | Propuesto |
| D6 | Correo del pagador en el bot (Flow lo exige) | a) correo de la oficina · b) **pedírselo al cliente** | b: así el comprobante de Flow le llega a él | Propuesto |
| D7 | Vigencia del enlace personalizado | 1 día · 7 días · 30 días | 15 días para cobranza; 3 días en WhatsApp | Propuesto |
| D8 | Pago parcial o mayor al saldo | a) rechazar · b) **abono parcial + aviso de diferencia** | b | Propuesto |
| D9 | Pagos viejos del botón genérico (sin factura) | a) ignorar · b) **traerlos de Flow e identificarlos por correo y monto** | b: los 31 con correo conocido salen identificados | Propuesto |
| D10 | Claves de Flow | Mantener · regenerar | Regenerar al terminar: aparecieron en una conversación | Pendiente de Felipe |
| D11 | Flow caído en medio de una campaña de cobranza | a) detener la campaña · b) **enviar ese correo sin enlace (con los datos de transferencia) y avisar** | b: el correo de cobro sigue siendo útil sin el enlace | Propuesto |

## 4 · Cómo funciona (flujo)

```
         ┌────────────── Fuentes de pago ──────────────┐
  Enlace personalizado      Botón genérico / Khipu      Transferencia directa
  (correo, WhatsApp,        (pagos que entran a Flow     (abono en la cartola
   cobro del mes)            sin factura)                 del BCI)
         │                          │                           │
         ▼                          ▼                           ▼
  pago_flow (orden →        pago_flow (origen             movimientos_bancarios
  factura conocida)          «historico»)                 (estado PENDIENTE)
         └──────────────┬───────────┘                           │
                        ▼                                       ▼
              MOTOR DE IDENTIFICACIÓN: propone factura(s), confianza y motivo
                        │
                        ▼
              Bandeja «Pagos por aprobar»  ──►  Visto bueno (uno o en bloque)
                        │
                        ▼
      conciliacion_pago (quién aprobó) → factura PAGADA o abono parcial
                        │
                        ▼
  Depósito de Flow en el BCI = suma de los netos de su fecha → «explicado»,
  no se propone como transferencia
```

**Confianza de la propuesta:**

| Nivel | Cuándo | Se aprueba en bloque |
|---|---|---|
| Exacta | La orden de Flow nombra la factura y el monto calza con el saldo | Sí |
| Alta | Correo o RUT del pagador de UNA empresa, y esa empresa tiene UNA factura con ese saldo (o la suma de varias calza) | Sí, después de mirar la lista |
| Media | Empresa identificada pero con varias facturas posibles, o monto distinto del saldo | No, se elige |
| Baja | Solo coincide el monto, con varias empresas posibles | No |
| Sin propuesta | Nada calza | No: se asigna a mano o se descarta |

## 5 · Fases

| Fase | Entregable | Estado |
|---|---|---|
| 0 | Claves de Flow validadas (producción), base de datos (`pago_flow`, `conciliacion_pago`, columnas de revisión) | ✔ hecho 06-10 |
| 1 | Servicio Flow: firmar, crear pago, consultar, traer pagos por fecha; aviso (`/api/flow/confirmacion`) y retorno (`/api/flow/retorno` + página `/pago`) | ✔ hecho 06-10 (`src/services/flow/`, `flow.routes.js`) |
| 2 | Motor de identificación (función pura, con los casos D como pruebas) | ✔ hecho 06-10 (`src/services/conciliacion/motor.js`, 31 pruebas) |
| 3 | Bandeja «Pagos por aprobar» y visto bueno (individual y en bloque), con deshacer | ✔ hecho 06-10 (Bancos → Pagos por aprobar; 18 pruebas contra la base) |
| 4 | Enlace personalizado por cobro: botón en Cobro del Mes y `{{enlace_pago}}` en el correo masivo | ✔ hecho 06-10 |
| 5 | Bot WhatsApp: tarifario en servidor, correo del cliente, enlace personalizado, aviso de pago recibido | ✔ hecho 06-10 (`tarifario.js`; probado contra Gemini) |
| 6 | Módulo de banco: arreglar la carga, estados, depósitos de Flow, transferencias propuestas | ✔ hecho 06-10 |
| 7 | Plantillas: `{{enlace_pago}}`, `{{vencimiento}}` en vez de «5 de Octubre», pedir N° de factura en la transferencia | ✔ aplicado 06-10 (con ROLLBACK) |
| 8 | QA: casos, prueba de punta a punta con un pago real chico, documentación | ◐ automatizado lo posible; falta la prueba real en producción (sección 9) |
| F | Mes de pago: vence el día 5 del mes elegido, en manual, masiva, exenta y lote del Cobro del Mes | ✔ hecho 06-10 (50 casos) |
| H | Cobro de Flow (API directa, sin vencimiento) por el saldo de la factura en el correo de la factura (manual, masiva, lote del Cobro del Mes, reenvíos), en el recordatorio (botón y automático) y en la cobranza masiva: pago «exacta» | ✔ hecho 31-10 (`docs/enlace-pago-factura.md`, 22 pruebas) |
| G | Datos del cliente desde el SII con la clave de la empresa: botón en la ficha y automático al crear | ✔ hecho 06-10 (50 casos + lectura real de RYG SPA) |

### Lo que la bandeja muestra con los datos reales (06-10-2026)

De los 38 pagos de Flow de los últimos 60 días: **16 «ya registrados»** (se ligan
con un clic a la factura que ya figuraba pagada), 11 «media», 4 «baja» y 7 sin
propuesta. Los 421 abonos viejos de la cartola (febrero a mayo) quedan fuera de
la vista, contados aparte, con un botón para archivarlos como históricos.

## 6 · Riesgos

| Riesgo | Impacto | Mitigación |
|---|---|---|
| Aprobar un pago en la factura equivocada | Se deja de cobrar al que debe | Visto bueno con motivo visible; «deshacer» que reabre la factura; registro de quién aprobó |
| Flow avisa dos veces el mismo pago | Doble registro | `aplicado_at` + orden única; el aviso solo actualiza estado |
| Aviso falso a `/api/flow/confirmacion` | Marcar pagos que no existen | El aviso solo trae un token: el estado siempre se consulta a Flow con nuestra firma |
| La IA cotiza mal y el enlace cobra de más o de menos | Cliente molesto | El monto lo pone el servidor desde el tarifario (D5) |
| Claves de Flow expuestas | Uso indebido de la cuenta | Variables de Railway, nunca en el repo; regenerarlas (D10) |
| Cartola sin cargar | Transferencias invisibles | Arreglo de la carga + aviso «última cartola hace N días» |
| Monto repetido en muchas facturas | Propuesta equivocada | Por monto solo, confianza «baja» y nunca en bloque |
| Las pruebas en producción cobran de verdad | Pagos de prueba reales | Probar con un monto mínimo y anular; Flow no reconoce estas claves en el sandbox |

## 7 · Casos (50 por punto)

Tipo: **F** = a favor (lo que tiene que funcionar) · **C** = en contra (lo que
no debe pasar o debe manejarse). Estado: ✔ probado · ◐ hecho sin prueba ·
☐ pendiente.

### A · Flow: enlace personalizado y confirmación

| # | Tipo | Caso | Resultado esperado | Estado |
|---|---|---|---|---|
| A01 | F | Crear enlace para una factura de $59.500 | Enlace con monto $59.500 y asunto con folio y período | ☐ |
| A02 | F | El cliente paga con Webpay | Flow avisa, el pago queda «pagado / por revisar» con comisión, neto y fecha de depósito | ☐ |
| A03 | F | El cliente paga con Mach | Igual que A02, medio «Mach» | ☐ |
| A04 | F | El cliente paga con Khipu | Igual que A02, medio «Khipu» (es transferencia vía Flow) | ☐ |
| A05 | F | Vuelve del pago a la página | Ve «Pago recibido» con monto y asunto | ☐ |
| A06 | F | Paga y cierra el navegador sin volver | El aviso a `/confirmacion` registra el pago igual | ☐ |
| A07 | F | Se pide dos veces el enlace de la misma factura sin pagar | Se reutiliza el pendiente vigente, no se crea otro | ☐ |
| A08 | F | La factura tiene nota de crédito parcial | El enlace cobra el saldo real, no el total original | ☐ |
| A09 | F | Factura exenta (34) | El monto va sin IVA | ☐ |
| A10 | F | La factura tiene un abono previo | El enlace cobra solo lo que falta | ☐ |
| A11 | F | Consultar el estado de un pago desde el sistema | Muestra el estado de Flow al día | ☐ |
| A12 | F | Traer pagos de Flow de un rango de fechas | Se agregan los que faltan, sin duplicar | ☐ |
| A13 | F | Pago del botón genérico con correo de un cliente | Entra como «historico» con la empresa sugerida | ☐ |
| A14 | F | Firma de la petición | Ordenada por nombre y HMAC-SHA256 con la clave secreta | ✔ |
| A15 | F | Claves de producción | Flow las acepta | ✔ |
| A16 | F | El enlace incluye el folio en el asunto | El cliente ve «Factura N° 1234 · agosto 2026» en Flow | ☐ |
| A17 | F | El correo del pagador se guarda | Sirve para identificar sus próximos pagos | ☐ |
| A18 | F | Fecha de depósito informada por Flow | Queda en el pago para cruzar con el banco | ☐ |
| A19 | F | El pago rechazado y luego reintentado con éxito | Queda pagado una sola vez | ☐ |
| A20 | F | Enlace vencido | Si el cliente lo abre, Flow avisa vencido; se puede crear uno nuevo | ☐ |
| A21 | F | Se anula una factura con enlace pendiente | El enlace pendiente queda marcado como no vigente | ☐ |
| A22 | F | Registro de quién creó el enlace | Queda el usuario o «WhatsApp» | ☐ |
| A23 | F | Monto mínimo de Flow | Un monto bajo el mínimo se rechaza con mensaje claro | ☐ |
| A24 | F | Página de retorno sin sesión | Funciona: el cliente no tiene cuenta en el sistema | ☐ |
| A25 | F | Varias facturas de la misma empresa | Se puede crear un enlace por factura o uno por el total | ☐ |
| A26 | C | Aviso a `/confirmacion` con un token inventado | Flow responde «no existe» y no se registra nada | ☐ |
| A27 | C | Aviso repetido del mismo pago | Se actualiza, no se duplica ni se avisa dos veces | ☐ |
| A28 | C | Flow caído al crear el enlace | Mensaje claro, sin enlace a medias guardado como válido | ☐ |
| A29 | C | Flow caído al recibir el aviso | Se responde error a Flow para que reintente | ☐ |
| A30 | C | Clave secreta incorrecta | Error claro en el log, sin exponer la clave | ☐ |
| A31 | C | Faltan las variables FLOW_* en Railway | El resto del sistema arranca; crear enlace dice «Flow no configurado» | ☐ |
| A32 | C | Factura ya pagada | No deja crear enlace | ☐ |
| A33 | C | Factura POR_EMITIR (sin folio) | No deja crear enlace | ☐ |
| A34 | C | Monto cero o negativo | Se rechaza antes de llamar a Flow | ☐ |
| A35 | C | Correo del cliente inválido | Se pide uno válido; no se llama a Flow | ☐ |
| A36 | C | Un usuario de otra organización pide el enlace de nuestra factura | 404 | ☐ |
| A37 | C | Cliente paga dos veces el mismo enlace | Imposible en Flow; si llegan dos pagos distintos para la factura, el segundo queda como saldo a favor por revisar | ☐ |
| A38 | C | Pago con monto distinto al del enlace | No puede pasar con enlace personalizado; si pasa, se marca para revisión | ☐ |
| A39 | C | Pago anulado por Flow | Queda «anulado», no se propone para ninguna factura | ☐ |
| A40 | C | Pago rechazado | Queda «rechazado», no se propone | ☐ |
| A41 | C | Reembolso hecho en Flow | Se refleja y la factura vuelve a pendiente si ya se había aprobado | ☐ |
| A42 | C | La página de retorno recibe un token ajeno | Solo muestra el estado general, sin datos de otro cliente | ☐ |
| A43 | C | Alguien llama la API de enlaces sin sesión | 401 | ☐ |
| A44 | C | Traer pagos con un rango enorme | Se limita a 92 días por vez | ☐ |
| A45 | C | Flow responde con formato inesperado | Se registra y no rompe el resto | ☐ |
| A46 | C | Dos personas piden el enlace a la vez | Un solo pendiente | ☐ |
| A47 | C | Se borra la empresa con pagos registrados | Los pagos quedan, sin empresa | ☐ |
| A48 | C | Hora del pago | Se guarda en hora de Chile, sin correrse de día | ☐ |
| A49 | C | El asunto con caracteres raros (Ñ, &) | Se envía bien a Flow | ☐ |
| A50 | C | Pago en el sandbox con claves de producción | No se usa sandbox: estas claves solo funcionan en producción | ✔ |

### B · Correo masivo de cobranza

| # | Tipo | Caso | Resultado esperado | Estado |
|---|---|---|---|---|
| B01 | F | Plantilla con `{{enlace_pago}}` a un cliente que debe | Cada correo lleva su enlace con su saldo | ☐ |
| B02 | F | Vista previa | Muestra «(enlace personalizado: se crea al enviar)» y no crea pagos | ☐ |
| B03 | F | Envío de prueba | Crea un enlace real del primer cliente y lo muestra | ☐ |
| B04 | F | Cliente con dos facturas impagas | El enlace cobra la más antigua, como el resto de las marcas | ☐ |
| B05 | F | `{{vencimiento}}` en vez de «5 de Octubre» | Cada correo dice la fecha real de su factura | ☐ |
| B06 | F | Datos de transferencia en la plantilla | BCI, cuenta corriente 70809538, RUT 78.306.207-0, correo de Matías | ✔ revisado |
| B07 | F | Texto pide el N° de factura en el comentario de la transferencia | Ayuda a identificarla (D4) | ☐ |
| B08 | F | Reenviar la campaña días después | Reutiliza el enlace vigente de cada factura | ☐ |
| B09 | F | El cliente pagó entre el envío y el clic | Flow informa el estado; no se cobra dos veces la misma orden | ☐ |
| B10 | F | Plantilla «Factura impaga · servicio suspendido» | Usa `{{enlace_pago}}` y `{{saldo}}` | ☐ |
| B11 | F | Plantilla «Recordatorio de pago» | Usa `{{enlace_pago}}` y `{{vencimiento}}` | ☐ |
| B12 | F | Correo en HTML con formato | El enlace sale como botón o texto enlazado | ☐ |
| B13 | F | Correo en texto plano | El enlace sale completo y clicable | ☐ |
| B14 | F | Marca disponible en la lista de datos insertables | «Enlace de pago (Flow)» aparece con su ejemplo | ☐ |
| B15 | F | Registro del envío | Guarda el texto con el enlace real enviado | ☐ |
| B16 | F | Se pagó por el enlace del correo | El pago llega a la bandeja con confianza «exacta» | ☐ |
| B17 | F | Correo con varios destinatarios de la misma empresa | Todos reciben el mismo enlace | ☐ |
| B18 | F | Cliente exento de IVA | El enlace no suma IVA | ☐ |
| B19 | F | Cliente con nota de crédito | El enlace cobra el saldo | ☐ |
| B20 | F | Límite diario de correos | No cambia: el enlace no gasta cuota | ☐ |
| B21 | F | Planilla Excel en vez de CRM | `{{enlace_pago}}` no aplica a filas sin factura del sistema y la previa lo avisa | ☐ |
| B22 | F | Copia oculta a la casilla de archivo | Lleva el enlace igual | ☐ |
| B23 | F | Cliente dado de baja de correos | No recibe, no se crea enlace | ☐ |
| B24 | F | Asunto con `{{factura}}` | Sigue funcionando | ☐ |
| B25 | F | Historial de campañas | Muestra cuántos enlaces se crearon | ☐ |
| B26 | C | Cliente sin factura impaga y plantilla con `{{enlace_pago}}` | Marca vacía y aviso en la previa, como `{{saldo}}` | ☐ |
| B27 | C | Flow caído durante la campaña | Ese correo sale sin enlace y con aviso, o se detiene: decisión D11 | ☐ |
| B28 | C | Campaña de 100 clientes | Los enlaces se crean de a uno sin saturar a Flow | ☐ |
| B29 | C | Doble clic en Enviar | El candado actual impide la doble campaña y los enlaces repetidos | ☐ |
| B30 | C | Marca mal escrita `{{enlace_de_pago}}` | Bloquea el envío, como hoy | ☐ |
| B31 | C | Factura anulada después de crear el enlace | El enlace pendiente se invalida | ☐ |
| B32 | C | Enlace genérico viejo en una plantilla | La revisión lo detecta y sugiere `{{enlace_pago}}` | ☐ |
| B33 | C | Datos de transferencia cambiados por error en una plantilla | Prueba que compara con los datos oficiales | ☐ |
| B34 | C | «hasta el 5 de Octubre» en noviembre | Reemplazado por `{{vencimiento}}` | ☐ |
| B35 | C | Factura sin fecha de vencimiento | `{{vencimiento}}` vacío y aviso | ☐ |
| B36 | C | Cliente sin correo válido | No se crea enlace (Flow exige correo) | ☐ |
| B37 | C | Correo con varias direcciones separadas por ; | Se usa la primera válida para Flow | ☐ |
| B38 | C | Saldo bajo el mínimo de Flow | Correo sin enlace y aviso | ☐ |
| B39 | C | Un HTML malicioso en el nombre del cliente | Se escapa, como hoy | ☐ |
| B40 | C | Enlace con caracteres especiales | Se inserta sin romper el HTML | ☐ |
| B41 | C | Vista previa repetida 10 veces | No crea pagos en Flow | ☐ |
| B42 | C | Campaña detenida a la mitad | Los enlaces creados quedan pendientes, válidos | ☐ |
| B43 | C | El correo rebota | El enlace queda creado; no afecta | ☐ |
| B44 | C | Factura con abono parcial después del correo | El enlace del correo cobra el saldo de ese momento; el exceso queda como saldo a favor por revisar | ☐ |
| B45 | C | Dos campañas el mismo día al mismo cliente | Mismo enlace vigente | ☐ |
| B46 | C | Organización distinta | Nunca crea enlaces para facturas ajenas | ☐ |
| B47 | C | Plantilla vieja sin la marca | Sigue funcionando igual que hoy | ☐ |
| B48 | C | Usuario sin módulo Facturación envía cobranza | Igual que hoy: lo decide el módulo CRM | ☐ |
| B49 | C | La firma con imagen | Sin cambios | ☐ |
| B50 | C | Clave de Flow inválida al enviar | La campaña avisa antes de empezar | ☐ |

### C · Bot de WhatsApp: cierre y pago

| # | Tipo | Caso | Resultado esperado | Estado |
|---|---|---|---|---|
| C01 | F | Contrata y elige débito | Pide su correo, luego envía su enlace personalizado con el monto exacto | ☐ |
| C02 | F | Contrata y elige crédito | Igual que C01 | ☐ |
| C03 | F | Contrata y elige transferencia | Envía datos BCI con el monto a transferir | ✔ |
| C04 | F | Ya dio su correo antes | No lo vuelve a pedir | ☐ |
| C05 | F | Creación de empresa + paquete oficina y patente | Monto $238.000 calculado por el servidor | ☐ |
| C06 | F | Solo oficina virtual | $83.300 | ☐ |
| C07 | F | Contabilidad Go tramo 2 | $47.600 primer mes | ☐ |
| C08 | F | RRHH × 3 trabajadores | $35.700 | ☐ |
| C09 | F | Firmas de escritura × 2 | $1.000, sin IVA | ☐ |
| C10 | F | Paga por el enlace | El cliente recibe «Recibimos tu pago» y el equipo una tarea | ☐ |
| C11 | F | Pago llega a la bandeja | Con la conversación y la persona ligadas | ☐ |
| C12 | F | Manda foto del comprobante de transferencia | «Recibido, verificamos» + tarea de verificar | ✔ |
| C13 | F | Dice «ya transferí» sin foto | Le pide el comprobante | ✔ |
| C14 | F | No quiere contratar | Prospecto inactivo con historial | ✔ |
| C15 | F | «Lo voy a pensar» | No pasa a inactivo; queda con seguimiento | ✔ |
| C16 | F | No responde después del precio | Seguimiento al día hábil siguiente | ✔ |
| C17 | F | Pregunta «¿cómo se paga?» antes de decidir | Explica débito, crédito y transferencia sin mandar datos | ✔ |
| C18 | F | Cambia de medio (pidió transferencia, ahora tarjeta) | Envía el enlace también | ☐ |
| C19 | F | El enlace se mandó y pide «mándamelo de nuevo» | Reenvía el mismo vigente | ☐ |
| C20 | F | El resumen del pago | El mensaje dice qué incluye el monto | ☐ |
| C21 | F | El pago por WhatsApp sin factura emitida | Queda aprobado como «pago de venta nueva» y crea la tarea de facturar | ☐ |
| C22 | F | Medio de pago en la ficha | Queda anotado | ✔ |
| C23 | F | Venta cruzada de contabilidad al pagar una creación | Una vez | ✔ |
| C24 | F | Monto con descuento autorizado | No existe: el bot no da descuentos | ✔ |
| C25 | F | El cliente pregunta si el pago llegó | Responde con el estado real del enlace | ☐ |
| C26 | C | La IA marca el pago sin que el cliente elija medio | No se envía nada | ✔ |
| C27 | C | La IA escribe la cuenta o el enlace por su cuenta | Prohibido; los manda el sistema | ✔ |
| C28 | C | Servicio sin precio fijo (web, auditoría «desde») | No hay enlace automático: lo cotiza el equipo | ☐ |
| C29 | C | La IA elige servicios que el cliente no pidió | El mensaje muestra el detalle; el cliente puede corregir antes de pagar | ☐ |
| C30 | C | Correo inválido del cliente | Lo vuelve a pedir | ☐ |
| C31 | C | Flow caído al crear el enlace | Ofrece transferencia y avisa al equipo | ☐ |
| C32 | C | Pide el enlace dos veces en un minuto | Un solo enlace | ☐ |
| C33 | C | Cliente que ya es cliente pide pagar su mensualidad | Enlace de su factura impaga, no una venta nueva | ☐ |
| C34 | C | Cliente manda una clave en vez del comprobante | No la guarda ni la repite | ✔ |
| C35 | C | Foto que no es comprobante después de los datos de pago | Igual crea «verificar»; la persona descarta | ✔ |
| C36 | C | Monto bajo el mínimo de Flow (solo firmas) | Ofrece transferencia | ☐ |
| C37 | C | Contrata algo para lo que el representante no es apto | No se llega al pago | ✔ |
| C38 | C | Domicilio no compatible sin solución | No se llega al pago | ✔ |
| C39 | C | El cliente paga pero la IA está apagada en el chat | El aviso de pago igual crea la tarea; no se manda mensaje automático | ☐ |
| C40 | C | Pago rechazado por el banco | No se le dice «recibido»; se le ofrece reintentar | ☐ |
| C41 | C | Dos ventas distintas en el mismo chat | Cada una con su orden | ☐ |
| C42 | C | Mensaje de «pago recibido» duplicado | Uno solo | ☐ |
| C43 | C | El número no está en el CRM | El pago se liga a la conversación y se crea la persona | ☐ |
| C44 | C | Dice «débito o transferencia, da igual» | Le pide elegir uno | ✔ |
| C45 | C | Medio que no existe («efectivo») | Le explica los medios disponibles | ✔ |
| C46 | C | Pide factura a nombre de otra empresa | Se anota en la ficha para el ejecutivo | ☐ |
| C47 | C | Pago parcial («pago la mitad ahora») | No hay enlace parcial automático: lo ve el equipo | ☐ |
| C48 | C | Mensaje de pago en un chat con IA pausada en el número | No se envía; tarea igual | ☐ |
| C49 | C | El cliente responde con el enlace de otro cliente | Se ignora; cada enlace es de su orden | ☐ |
| C50 | C | La IA dice «quedó pagado» sin aviso de Flow | Prohibido; solo el sistema confirma | ✔ |

### D · Identificación de pagos y visto bueno

| # | Tipo | Caso | Resultado esperado | Estado |
|---|---|---|---|---|
| D01 | F | Pago de Flow con orden de una factura y monto igual al saldo | Propuesta «exacta» a esa factura | ☐ |
| D02 | F | Pago del botón genérico, correo de una sola empresa, una factura con ese saldo | «Alta» a esa factura | ☐ |
| D03 | F | Correo de una empresa con dos facturas y el pago = suma de ambas | «Alta» a las dos | ☐ |
| D04 | F | Correo de una empresa con tres facturas y el pago = la más antigua | «Alta» a la más antigua | ☐ |
| D05 | F | Correo de una empresa, pago = una factura que no es la más antigua | «Media», con las opciones | ☐ |
| D06 | F | Transferencia con monto único entre las pendientes | «Media» (sin saber quién pagó) | ☐ |
| D07 | F | Transferencia con monto de 13 facturas posibles | «Baja», lista de candidatas, nunca en bloque | ☐ |
| D08 | F | Transferencia y ese día el cliente mandó comprobante por WhatsApp | «Alta» a la factura de ese cliente | ☐ |
| D09 | F | Comentario de la transferencia trae el N° de factura | «Alta» a ese folio | ☐ |
| D10 | F | Aprobar una propuesta | Factura PAGADA, medio y fecha del pago, quién aprobó | ☐ |
| D11 | F | Aprobar en bloque todas las «exactas» | Un clic, resumen de cuántas y cuánto | ☐ |
| D12 | F | Elegir otra factura que la propuesta | Se aplica a la elegida (vía «manual») | ☐ |
| D13 | F | Descartar un pago (no es de un cliente) | Sale de la bandeja con nota | ☐ |
| D14 | F | Deshacer una aprobación | La factura vuelve a pendiente y el pago a la bandeja | ☐ |
| D15 | F | Pago menor al saldo | Abono parcial; la factura sigue pendiente por la diferencia | ☐ |
| D16 | F | Pago mayor al saldo | Se aplica el saldo y la diferencia queda como «saldo a favor por revisar» | ☐ |
| D17 | F | Una transferencia paga dos meses | Se aplica a las dos facturas | ☐ |
| D18 | F | Filtro de la bandeja por confianza | Se ven solo las que piden decisión | ☐ |
| D19 | F | Motivo visible | «Correo pagos@x.cl es de EMPRESA X; saldo $59.500 = pago» | ☐ |
| D20 | F | Historial de aprobaciones | Quién, cuándo, qué factura | ☐ |
| D21 | F | Pago de venta nueva por WhatsApp (sin factura) | Se aprueba como «pago verificado» y crea la tarea de facturar | ☐ |
| D22 | F | Factura anulada con NC | No se propone | ☐ |
| D23 | F | El correo del pagador es de un contacto de la empresa | Se reconoce (contactos y personas, no solo el correo de la empresa) | ☐ |
| D24 | F | Pago y factura de distinto mes | Se propone igual; el período se muestra | ☐ |
| D25 | F | Totales de la bandeja | Cuánto hay por aprobar y cuánto se aprobó hoy | ☐ |
| D26 | C | Dos pagos iguales del mismo cliente el mismo día | No se aplican los dos a la misma factura | ☐ |
| D27 | C | Aprobar un pago ya aprobado | No hace nada (idempotente) | ☐ |
| D28 | C | Dos personas aprueban el mismo pago a la vez | Uno gana, el otro ve «ya aprobado» | ☐ |
| D29 | C | Aprobar contra una factura ya pagada | Rechazado | ☐ |
| D30 | C | Aprobar contra una factura de otra organización | 404 | ☐ |
| D31 | C | Correo del pagador compartido por dos empresas (contador común) | No es «alta»: «media» con las dos | ☐ |
| D32 | C | Correo gratuito genérico (gmail de un familiar) | Sin empresa: cae a monto | ☐ |
| D33 | C | Pago de Flow rechazado o anulado | No aparece en la bandeja | ☐ |
| D34 | C | Depósito de Flow en el banco | No se propone como transferencia (es la suma de pagos ya registrados) | ☐ |
| D35 | C | Monto con decimales o redondeo de IVA ($59.499 vs $59.500) | Tolerancia de $1 | ☐ |
| D36 | C | Saldo cambió después de la propuesta (NC nueva) | Al aprobar se recalcula y avisa | ☐ |
| D37 | C | Aprobar en bloque con una «media» seleccionada | El bloque solo toma exactas y altas | ☐ |
| D38 | C | Usuario sin módulo Facturación | No ve la bandeja | ☐ |
| D39 | C | Deshacer después de facturar la venta nueva | Se avisa que ya hay factura | ☐ |
| D40 | C | Pago de un cliente que ya no es cliente | Se propone igual a su factura impaga | ☐ |
| D41 | C | Factura POR_EMITIR | No se propone (sin folio no hay cobro emitido) | ☐ |
| D42 | C | Cobro con abonos registrados a mano | El saldo los descuenta | ☐ |
| D43 | C | Pago antiguo (antes de la factura) | Confianza baja: un pago no paga una factura emitida después, salvo anticipo | ☐ |
| D44 | C | 200 pagos en la bandeja | Paginado y rápido | ☐ |
| D45 | C | El motor encuentra 50 combinaciones de facturas | Límite de búsqueda; propone las 3 mejores | ☐ |
| D46 | C | Persona del CRM con correo sin empresa | No inventa empresa | ☐ |
| D47 | C | Transferencia de un cargo (no abono) | Nunca se propone | ☐ |
| D48 | C | Movimiento ya conciliado a mano antes | No se vuelve a proponer | ☐ |
| D49 | C | Aprobación sin nombre de usuario | Siempre se guarda quién | ☐ |
| D50 | C | Reembolso de un pago aprobado | La factura vuelve a pendiente con aviso | ☐ |

### E · Módulo de banco

| # | Tipo | Caso | Resultado esperado | Estado |
|---|---|---|---|---|
| E01 | F | Subir la cartola en Excel | Se guarda (hoy falla por no mandar la sesión) | ☐ |
| E02 | F | Subir la misma cartola dos veces | Los repetidos se descartan | ✔ existente |
| E03 | F | Aviso «última cartola hace N días» | Visible arriba | ☐ |
| E04 | F | Filtro por estado (pendiente, conciliado, ignorado) | Funciona | ☐ |
| E05 | F | Filtro solo abonos / solo cargos | Funciona | ☐ |
| E06 | F | Buscar por monto | Encuentra el movimiento | ☐ |
| E07 | F | Totales del mes (abonos, cargos, por conciliar) | Visibles | ☐ |
| E08 | F | Abono que es depósito de Flow | Se marca «Depósito Flow» con los pagos que trae | ☐ |
| E09 | F | Abono que es transferencia de un cliente | Muestra la factura propuesta | ☐ |
| E10 | F | Conciliar un abono con una factura | Visto bueno, igual que en D | ☐ |
| E11 | F | Ignorar un abono (aporte de socio, devolución) | Queda IGNORADO con nota | ☐ |
| E12 | F | Deshacer | Vuelve a PENDIENTE | ☐ |
| E13 | F | Conciliar un abono con dos facturas | Se reparte | ☐ |
| E14 | F | Ver quién concilió | Nombre y fecha | ☐ |
| E15 | F | Robot del banco (conectar) | Sigue funcionando como hoy | ◐ |
| E16 | F | Movimientos de otra empresa cliente | Sin cambios: solo la empresa propia concilia cobros | ☐ |
| E17 | F | Exportar la conciliación del mes | Excel con movimiento, factura, quién | ☐ |
| E18 | F | Cargos (comisiones, impuestos) | Se listan, sin proponer facturas | ☐ |
| E19 | F | Depósito de Flow que trae 5 pagos | Muestra los 5 con su cliente y factura | ☐ |
| E20 | F | Diferencia entre depósito y suma de netos | Se muestra la diferencia | ☐ |
| E21 | F | Pantalla en celular | Usable | ☐ |
| E22 | F | Orden por fecha, el más nuevo arriba | Sí | ☐ |
| E23 | F | Glosa «Deposito Cheque» | Se trata como abono normal | ☐ |
| E24 | F | Saldo del banco | Se muestra el último saldo | ☐ |
| E25 | F | Selector de mes | Se mantiene | ✔ existente |
| E26 | C | Cartola con fechas inválidas | Se rechaza con filas indicadas (existente) | ✔ existente |
| E27 | C | Cartola con montos negativos en abono | Se rechaza (existente) | ✔ existente |
| E28 | C | Usuario sin acceso a la empresa | 403 (existente) | ✔ existente |
| E29 | C | Subir sin elegir empresa | Mensaje claro (existente) | ✔ existente |
| E30 | C | Cartola de 20.001 filas | Se rechaza (existente) | ✔ existente |
| E31 | C | Abono de Flow sin pagos registrados ese día | Se ofrece traer pagos de Flow de esa fecha | ☐ |
| E32 | C | Depósito de Flow que no calza con ninguna fecha | Queda pendiente con aviso | ☐ |
| E33 | C | Conciliar un cargo con una factura | No permitido | ☐ |
| E34 | C | Conciliar un abono por más que su monto | No permitido | ☐ |
| E35 | C | Borrar un movimiento conciliado | No hay borrado desde la pantalla | ☐ |
| E36 | C | Movimiento conciliado y luego la factura anulada | Aviso de conciliación huérfana | ☐ |
| E37 | C | Dos cartolas que se solapan | Anti-duplicados (existente) | ✔ existente |
| E38 | C | Mismo monto y fecha, dos transferencias distintas | Las dos se guardan (difiere el saldo) | ✔ existente |
| E39 | C | El robot falla | Mensaje sin datos de la sesión bancaria (existente) | ✔ existente |
| E40 | C | 600 movimientos en un mes | La pantalla sigue rápida | ☐ |
| E41 | C | Cliente (no equipo) entra a Bancos | Solo su empresa; nunca la conciliación de la oficina | ☐ |
| E42 | C | Aprobar desde Bancos y desde la bandeja a la vez | Uno gana | ☐ |
| E43 | C | Movimiento sin descripción | Se muestra «Sin detalle» | ✔ existente |
| E44 | C | Montos con punto de miles en el Excel | Se leen bien | ◐ |
| E45 | C | Cartola de otro banco | Se acepta como BCI hoy; queda anotado | ◐ |
| E46 | C | Estado distinto a los tres permitidos | La base lo impide (restricción nueva) | ✔ |
| E47 | C | Movimiento de la empresa propia visto desde otra organización | 403 | ☐ |
| E48 | C | Conciliar sin sesión | 401 | ☐ |
| E49 | C | Deshacer una conciliación de otro usuario | Permitido con registro | ☐ |
| E50 | C | Reportes viejos de la cartola | Sin cambios | ✔ existente |

## 8 · Estado de QA (06-10-2026)

| Punto | Pruebas automáticas | Archivo | Resultado |
|---|---|---|---|
| A · Flow | firma y claves contra la cuenta real; aviso repetido (A27) | `conciliacion-servicio.test.mjs` | ✔ |
| B · Correo masivo | reemplazo del enlace en texto y HTML; planilla con `{{enlace_pago}}` se bloquea (B21); plantillas corregidas | manual + script de plantillas | ✔ |
| C · Bot | tarifario (C05–C09, C28), cierre, marcas, datos de pago exactos | `whatsapp-traspaso.test.mjs` (52) | ✔ |
| D · Identificación | motor (31) y servicio contra la base (18): aprobar, deshacer, parcial, excedente, bloque, ya registrados | `conciliacion-motor`, `conciliacion-servicio` | ✔ |
| E · Banco | depósito de Flow detectado y deshecho, transferencia aprobada, ignorar con motivo | `conciliacion-servicio.test.mjs` | ✔ |
| F · Mes de pago | 50 casos de la regla + 5 contra la base | `mes-de-pago`, `cobro-de-factura` | ✔ |
| G · Datos del SII | 50 casos de limpieza y propuesta + lectura real (RYG SPA, 28,6 s) | `datos-sii.test.mjs` | ✔ |
| H · Cuentas bancarias | 50 casos de cartola (orden real, cuadratura, duplicados, Excel de cualquier banco) + 14 contra la base | `cuentas-bancarias.test.mjs` (64) | ✔ |

Revisión visual (vite preview + Puppeteer, API simulada con la bandeja real):
escritorio, celular, modal «Elegir» y página `/pago`, sin desborde horizontal.

Suite completa: 1.311 pruebas. Los fallos son de las pruebas que necesitan el
backend encendido (`ECONNREFUSED`) más tres que ya fallaban antes de esta
jornada: `claves-sii` (regla sobre `companies.controllers.js`, no tocado),
`cobro-del-mes` (busca `emitirLotePuppeteer(facturas)`, que ya tenía otro
argumento) e `impagas-vencidas` (la factura 1484 ya venció: depende de la fecha).

**Pendiente en producción (no se puede probar sin desplegar):**
1. Variables en Railway: `FLOW_API_KEY`, `FLOW_SECRET_KEY`, `FLOW_API_URL`; opcionales
   `PUBLIC_API_URL` (si cambia el dominio del backend) y `FLOW_ORGANIZACION_ID`
   (para que los pagos del botón genérico avisados por Flow entren a la organización).
2. Un pago real chico de punta a punta (A02–A06): enlace → pago → aviso → bandeja →
   visto bueno → factura pagada.
3. Traer las cartolas desde junio: en Bancos → Cuentas y movimientos → «Conectar» en la
   cuenta BCI (queda guardada) baja junio a octubre de una vez; o subir los Excel.
4. Regenerar las claves de Flow (D10).

## 8 bis · Bancos para el contador (07-10-2026)

Pedido: «la cartola del banco seleccionado (BCI) pero puedo agregar cualquier
otra; el registro debe quedar abierto y guardado; la información bien mostrada,
como la quiere ver un contador».

- **Cuentas** (`cuenta_bancaria`, migración `2026-10-07_cuentas_bancarias.sql`):
  una empresa tiene BCI y cualquier otro banco. Cada movimiento apunta a su
  cuenta (`cuenta_id`); los 555 que había quedaron en la cuenta BCI de la oficina.
- **Conexión guardada**: RUT y clave de la banca en línea cifrados (misma llave
  que las claves del SII). «Actualizar» no vuelve a pedirlos; se pueden cambiar u
  olvidar. Nunca vuelven al navegador: solo el RUT enmascarado.
- **Robot BCI**: corría con ventana (`headless: false`), imposible en Railway;
  ahora oculto en producción. Bajaba solo el mes actual; ahora baja los meses
  que faltan desde la última cartola (tope 12). Si el banco rechaza la clave lo
  dice, en vez de un 500.
- **Otros bancos**: «Subir cartola» lee el Excel de BCI, Santander, Chile,
  Estado, Itaú, Scotiabank u otro (sinónimos de columnas, monto con signo,
  fechas en cualquier formato) y muestra lo leído antes de guardar.
- **Vista del contador** por cuenta y mes: saldo inicial, abonos, cargos, saldo
  final, **cuadratura** (inicial + abonos − cargos = final), en qué fila se corta
  la cadena de saldos (falta un movimiento), abonos por conciliar y **Excel**
  (hojas Resumen y Movimientos). El orden del mismo día se reconstruye
  encadenando saldos (`src/lib/cartola.js`).
- La cuenta elegida y la pestaña quedan recordadas en el navegador.

**Hallazgo:** abril-2026 está cargado **dos veces** (115 movimientos: Excel en
MAYÚSCULAS el 10-05 + robot el 11-05). El anti-duplicados distinguía mayúsculas;
ya no. Con los duplicados fuera, febrero a mayo cuadran al peso. La pantalla los
marca y no los suma. Borrarlos de la base queda a decisión de Felipe:
`src/DatabaseThings/pendientes/2026-10-07_cartola_duplicados_abril.sql` (respalda
antes de borrar y trae cómo deshacer).

## 9 · Criterios de terminado

1. Los 250 casos en ✔. Los que no se puedan automatizar se prueban a mano y se anota cómo.
2. Un pago real chico (monto mínimo) hecho de punta a punta: enlace → pago → aviso → bandeja → visto bueno → factura pagada → depósito de Flow explicado en el banco.
3. La bandeja muestra hoy los pagos de Flow de los últimos 60 días con su propuesta, y **al menos 25 de los 38 salen en «alta» o «exacta»**.
4. Ninguna factura cambia de estado sin un visto bueno registrado.
5. Documentación al día y claves de Flow regeneradas (D10).
