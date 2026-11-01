# Enlace de Flow en los correos que cobran · estudio y cambio

> 31-10-2026 · Pedido de Felipe: «que el correo de la factura se mande tal cual,
> pero que cambie el link: que sea un monto a pagar, y que el pago se pueda
> establecer en la conciliación bancaria de mejor manera». Precisado después:
> **con la API de Flow directa** (sin página intermedia).
> Sigue a `docs/plan-pagos-flow-conciliacion.md` (06-10-2026).

## 1 · El problema

Los correos que cobran llevaban el **botón genérico de Flow**
(`https://www.flow.cl/btn.php?token=xe78c9…`):

| Con el botón genérico | Consecuencia |
|---|---|
| El cliente escribe el monto a mano | Paga de más, de menos o redondea |
| El pago llega a Flow **sin factura** | En «Pagos por aprobar» hay que adivinar de quién es |
| Solo se identifica por el correo del pagador | Medido el 06-10: 31 de 38 por correo; **3 sin ninguna pista**; por monto solo es imposible (13 montos distintos en 53 facturas) |
| Confianza «media» o «baja» | No se aprueban en bloque: uno a uno |

## 2 · Lo que se hizo

**El correo sale igual, letra por letra; solo cambia la línea del enlace.** Al
enviarlo, el sistema crea con la API de Flow (`payment/create`) un cobro por el
**saldo de esa factura** y pone su enlace:

```
🌐 Pago en línea:
https://www.flow.cl/app/web/pay.php?token=…
```

En Flow el cliente ve el monto fijo y el detalle «Factura N° 1650 · octubre de
2026 · EMPRESA X». No escribe nada.

- **No vence.** Flow deja la orden vigente para siempre si no se manda `timeout`
  (documentación de `payment/create`). El correo de la factura vive meses en la
  bandeja: el que paga tarde no encuentra un enlace vencido.
- **Un enlace por factura y monto.** El recordatorio y la cobranza masiva
  reutilizan el mismo cobro de Flow mientras el saldo no cambie.
- **El pago nace ligado a la factura** (`pago_flow.cobro_id`): en «Pagos por
  aprobar» sale **«exacta»** y se aprueba con «Aprobar en bloque».
- **Si Flow no responde** o la factura no tiene cobro en el sistema, el correo
  sale igual, con el botón genérico, como antes. Nunca se cae un correo por Flow.

## 3 · Todos los correos que cobran

| Correo | Cuándo sale | Antes | Ahora |
|---|---|---|---|
| **Factura manual** | Al emitir desde «Factura manual» | Genérico | Flow de esa factura (el robot pasa el cobro recién registrado) |
| **Facturador masivo** | Al cerrar cada lote | Genérico | Flow de cada factura |
| **Lote del Cobro del Mes** | «Emitir» en Cobro del Mes (`emitirLotePuppeteer`, la misma función del masivo) | Genérico | Flow de cada factura |
| **Reenviar correo** (uno o masivo) | A mano, desde Correo Masivo | Genérico | Flow de esa factura (la busca por folio) |
| **Robot por folios** (`ejecutarProcesoMasivo`) | A mano por consola | Genérico | Flow de esa factura |
| **Recordatorio de pago** (botón) | A mano desde Facturación | Genérico | Flow de esa factura, por su saldo |
| **Recordatorio automático** (días 5, 10 y 20) | Solo, a las 10:00 | Genérico | Ídem (mismo envío que el botón) |
| **Correo masivo** con `{{enlace_pago}}` | Campañas | Flow de 15 días | Flow sin vencimiento |
| **Correo masivo con el genérico pegado en la plantilla** | Campañas | Genérico | A quien tiene factura impaga, el Flow de su factura |
| **«Copiar enlace de pago»** del Cobro del Mes | A mano | Flow de 15 días | Sin cambios |

**Cómo se garantiza:** todo correo de factura sale por una sola función,
`enviarCorreo` → `ponerEnlacePago` (`mensajes_facturador_masivo.mjs`). La prueba
`W01` falla si alguien arma ese correo por otro lado.

**Lo que no se tocó:**
- **Factura exenta manual** (`exenta_manual.mjs`): hoy **no manda correo** al
  cliente. Si se quiere, es un cambio aparte.
- **WhatsApp de la factura**: el mensaje no lleva enlace de pago (se podría agregar).
- **Bot de WhatsApp** (ventas nuevas): ya crea su propio cobro de Flow.
- Scripts viejos de `revisar para envios` que el sistema no llama
  (`recordatorio_pago_lista`, `factura_impaga_masivo`, `aviso_suspension_lista`…).

### Archivos

| Archivo | Qué hace |
|---|---|
| `src/services/flow/pagosFlow.js` | `enlaceParaCorreo` (nunca lanza); `crearEnlace`/`enlaceDeCobro` con `sinVencimiento`; correo de un contacto si la ficha no tiene |
| `…/mensajes_facturador_masivo.mjs` | `ponerEnlacePago` y `cobroDelCorreo` (por folio; por RUT si una 33 y una 34 comparten número) |
| `…/recordatorio_pago.mjs` | El recordatorio con el enlace; no se le recuerda a quien ya pagó por Flow y falta aprobar |
| `factura_manual.mjs`, `factura_masiva.mjs` | Pasan el cobro y el tipo de documento al correo |
| `src/controllers/correos.controllers.js` | `{{enlace_pago}}` sin vencimiento y reemplazo del genérico pegado |
| `qa/casos/enlace-pago-factura.test.mjs` | 22 pruebas |

## 4 · Variantes

| # | Caso | Qué pasa |
|---|---|---|
| V01 | Factura pendiente, el cliente paga por el enlace | Monto exacto; el pago llega «exacta» |
| V02 | Paga meses después | El enlace no vence |
| V03 | Recordatorio o reenvío con el mismo saldo | Mismo enlace (no se crea otro cobro en Flow) |
| V04 | Nota de crédito parcial o abono antes del correo | El enlace cobra el saldo |
| V05 | Factura exenta (34) | Sin IVA |
| V06 | **Nota de crédito o abono DESPUÉS del correo** | ⚠ El enlace ya enviado sigue cobrando el monto anterior (un cobro de Flow no se puede modificar). Si lo paga, llega «media» con la diferencia a la vista. El siguiente recordatorio ya lleva un enlace con el saldo nuevo |
| V07 | **Pagó por transferencia y después abre el enlace** | ⚠ Flow lo deja pagar: el enlace no sabe de la transferencia. El pago llega a la bandeja contra una factura ya pagada, para devolverlo o dejarlo como saldo a favor. Ver M4 |
| V08 | Pagó por Flow y falta el visto bueno | No se le crea otro enlace y **no se le manda recordatorio** |
| V09 | Factura ya pagada al emitirse (oficina virtual) | Correo «PAGADA», sin enlace |
| V10 | Flow caído al enviar | El correo sale con el genérico y queda en el registro |
| V11 | La empresa no tiene correo en la ficha (Flow lo exige) | Usa el del destinatario del correo, o el de un contacto (primero el «pagador») |
| V12 | Saldo bajo el mínimo de Flow ($350) | Genérico |
| V13 | Factura a un RUT sin cobro en el sistema | Genérico, como antes |
| V14 | Una 33 y una 34 con el mismo número | Decide el tipo de documento y, si falta, el RUT |
| V15 | Cobro de prueba (modo prueba) | Nunca crea un cobro real en Flow |
| V16 | Lote de 100 facturas | 100 llamadas a Flow (una por correo), dentro del mismo envío |
| V17 | Cliente con varias facturas impagas | Cada correo con el enlace de su factura (pagar todo junto: M3) |

## 5 · Cómo queda la conciliación

| Canal | Antes | Ahora |
|---|---|---|
| Flow desde el correo de la factura o el recordatorio | Sin factura: «media»/«baja», uno a uno | **«Exacta»: un clic en «Aprobar en bloque»** |
| Flow desde la cobranza masiva | «Exacta» | «Exacta», con un enlace que no vence |
| Depósito de Flow en la cartola BCI | Se cruza con la suma de netos por fecha de depósito | Igual, y cada pago del depósito ya tiene su factura |
| Transferencia directa al BCI | Por monto y pistas | Igual (M2, M4) |

## 6 · Mejoras propuestas (deciden Felipe y Matías)

| # | Mejora | Ganancia | Costo o riesgo |
|---|---|---|---|
| M1 | Aprobar solas las «exactas» | Cero trabajo para los pagos con enlace | Cambia la regla D1 («nada pagado sin visto bueno»): solo exactas, con deshacer |
| M2 | Una línea en el correo: «si transfiere, indique *Factura N° 1650*» | Las transferencias llegan «alta» (el motor ya lee el N°) | Toca el texto (hoy se pidió dejarlo igual) |
| M3 | Enlace «pagar todo lo pendiente» por empresa | El moroso paga de una vez | Poco: la bandeja ya reparte un pago en varias facturas |
| M4 | Bajar la cartola del BCI todos los días (el robot existe) | Achica V07 y concilia transferencias el mismo día | Sesión diaria en el banco |
| M5 | Aviso al equipo cuando entra un pago «exacta» | Se sabe al tiro quién pagó | Ninguno |
| M6 | Enlace de pago en el WhatsApp de la factura | Un canal más | Poco |

Costo: Flow cobra cerca de un **3 %** (medido: $90.877 sobre $3.032.435 en 60
días). La transferencia no tiene costo pero se concilia peor; el correo sigue
ofreciendo las dos.

## 7 · Para dejarlo funcionando en producción

1. Desplegar el backend. No hay migración de base. El front no cambia.
2. En Railway: `FLOW_API_KEY`, `FLOW_SECRET_KEY` (ya están) y `PUBLIC_API_URL`
   si el backend cambia de dominio (es adonde Flow avisa los pagos).
3. Prueba real sin molestar a clientes:
   - **Factura:** en Correo Masivo, reenviar el correo de una factura pendiente a
     una casilla propia → el enlace abre Flow con el monto y el folio.
   - **Recordatorio:** mandar el de UN folio marcado a una casilla propia.
   - (Opcional) pagar una factura chica → llega «exacta» a «Pagos por aprobar».
