# Enlace de pago en el correo de la factura · estudio y cambio

> 31-10-2026 · Pedido de Felipe: «que el correo de la factura se mande tal cual,
> pero que cambie el link: que sea un monto a pagar, y que el pago se pueda
> establecer en la conciliación bancaria de mejor manera».
> Sigue a `docs/plan-pagos-flow-conciliacion.md` (06-10-2026).

## 1 · El problema

El correo de cada factura emitida (facturador manual y masivo, y el reenvío desde
Correo Masivo) llevaba el **botón genérico de Flow**:
`https://www.flow.cl/btn.php?token=xe78c9…`.

| Con el botón genérico | Consecuencia |
|---|---|
| El cliente escribe el monto a mano | Paga de más, de menos o redondea |
| El pago llega a Flow **sin factura** | En «Pagos por aprobar» hay que adivinar de quién es |
| Solo se identifica por el correo del pagador | Medido el 06-10: 31 de 38 se identifican por correo; **3 sin ninguna pista**; y por monto solo es imposible (13 montos distintos en 53 facturas) |
| Confianza «media» o «baja» | No se aprueban en bloque: hay que revisarlos uno a uno |

## 2 · Lo que se hizo

**El correo sale igual, letra por letra. Solo cambia la línea del enlace.** Una
prueba (`F02`) compara el correo antes y después y exige que la única diferencia
sea esa línea.

```
🌐 Pago en línea:
https://vsv-contadores.vercel.app/pagar/PyqcHntNToqcDxorPE1ebwAiFQhCVjxy_O8DZE
```

### Cómo funciona

```
Correo de la factura N° 1650
   │  enlace propio /pagar/<código>   (no vence; el código va firmado)
   ▼
Página /pagar  ──►  servidor: ¿cómo está la factura HOY?
   │
   ├─ pendiente ─────► crea (o reutiliza) el cobro en Flow por el SALDO REAL
   │                   └─► el cliente aterriza en Flow con el monto puesto
   │                        └─► paga ─► Flow avisa ─► pago_flow.cobro_id = la factura
   │                                                  └─► Bandeja: «EXACTA» ─► aprobar en bloque
   ├─ ya pagada ─────► «Esta factura ya está pagada. No tienes que pagar nada»
   ├─ pago recibido, falta el visto bueno ─► «Ya recibimos tu pago»
   └─ no se puede (Flow caído, anulada…) ─► datos de transferencia + «indica Factura N° 1650»
```

### Por qué un enlace propio y no el de Flow directo

Un enlace de Flow tiene **monto fijo y vence** (15 días para cobranza). El correo
de la factura se queda meses en la bandeja del cliente. Si el cliente pagaba
tarde, o había una nota de crédito o un abono entremedio, el enlace de Flow
directo estaría vencido o cobraría un monto equivocado. El enlace propio se
resuelve **al abrirlo**, con el saldo de ese día.

Va al dominio del front (Vercel) y no al del backend: **si el backend se muda de
Railway** a otro servidor, los correos ya enviados siguen funcionando. Solo hay
que cambiar `config.js` y `PUBLIC_API_URL`.

### Archivos

| Archivo | Qué hace |
|---|---|
| `src/services/flow/enlaceFactura.js` | Arma y verifica el código firmado (id del cobro + HMAC). Sin tabla nueva ni migración |
| `src/services/flow/pagosFlow.js` | `pagoPublicoDeFactura`: decide el estado y crea el cobro en Flow. `enlaceDeCobro` ahora usa el correo de un contacto (primero el «pagador») si la ficha no tiene correo |
| `src/controllers/flow.controllers.js`, `src/routes/flow.routes.js` | `GET /api/flow/pagar/:codigo`, público |
| `src/components/publico/PagarFactura.jsx`, `src/routes/App.jsx` | Página pública `/pagar/:codigo` |
| `…/mensajes_facturador_masivo.mjs` | `cobroDelCorreo` (busca el cobro por folio, y por RUT si hay empate entre una 33 y una 34) y el enlace en el correo |
| `factura_manual.mjs`, `factura_masiva.mjs` | Pasan el cobro y el tipo de documento al correo |
| `src/controllers/correos.controllers.js` | `{{enlace_pago}}` del correo masivo de cobranza usa el mismo enlace estable |
| `…/recordatorio_pago.mjs` | El recordatorio (botón y automático) lleva el enlace de cada factura |
| `qa/casos/enlace-pago-factura.test.mjs` | 31 pruebas: código, correo y recordatorio idénticos salvo el enlace, cableado de todos los caminos |

## 2 bis · Todos los correos que cobran (revisado el 31-10-2026)

| Correo | Cuándo sale | Antes | Ahora |
|---|---|---|---|
| **Factura manual** | Al emitir desde «Factura manual» | Botón genérico | Enlace de esa factura (el robot pasa el cobro recién registrado) |
| **Facturador masivo** | Al cerrar cada lote | Botón genérico | Enlace de cada factura |
| **Lote del Cobro del Mes** | «Emitir» en Cobro del Mes (`emitirLotePuppeteer`, la misma función del masivo) | Botón genérico | Enlace de cada factura |
| **Reenviar correo** (uno o masivo, desde Correo Masivo) | A mano | Botón genérico | Enlace de esa factura, buscada por folio |
| **Robot por folios** (`ejecutarProcesoMasivo`, a mano por consola) | A mano | Botón genérico | Enlace de esa factura |
| **Recordatorio de pago** (botón) | A mano desde Facturación | Botón genérico | Enlace de esa factura, con el saldo del día |
| **Recordatorio automático** (días 5, 10 y 20) | Solo, a las 10:00 | Botón genérico | Ídem: usa el mismo envío que el botón |
| **Correo masivo de cobranza** con `{{enlace_pago}}` | Campañas | Enlace de Flow de 15 días | Enlace estable de la factura impaga más antigua |
| **Correo masivo con el botón genérico pegado en la plantilla** | Campañas | Botón genérico | A quien tiene factura impaga se le cambia por el de su factura |
| **Botón «copiar enlace de pago»** del Cobro del Mes | A mano | Enlace de Flow de 15 días | Enlace estable (el de Flow sigue en la respuesta como `enlaceFlow`) |

**Cómo se garantiza:** todo correo de factura pasa por una sola función,
`enviarCorreo` → `ponerEnlacePago`, en `mensajes_facturador_masivo.mjs`. Una
prueba (`W03`) falla si alguien arma ese correo por otro lado.

**Lo que no cambió, a propósito:**
- **Factura exenta manual** (`exenta_manual.mjs`): hoy **no manda correo** al
  cliente (se descarga el PDF y nada más). Si se quiere que lo mande, es un
  cambio aparte: ¿lo hacemos?
- **WhatsApp de la factura** (botón que abre WhatsApp con el PDF): el mensaje no
  lleva enlace de pago. Se puede agregar el mismo enlace (mejora M6).
- **Bot de WhatsApp** (ventas nuevas, sin factura): ya usa su propio enlace de
  Flow con el monto calculado por el servidor.
- Scripts viejos de la carpeta `revisar para envios` que **nadie llama** desde
  el sistema (`recordatorio_pago_lista`, `factura_impaga_masivo`,
  `aviso_suspension_lista`, `oficina_virtual_masivo`…): siguen con el genérico.
  Solo se usaban a mano por consola.

## 3 · Todas las variantes

| # | Caso | Qué pasa |
|---|---|---|
| V01 | Factura pendiente, el cliente abre el enlace | Va a Flow con el saldo exacto. El pago queda ligado a la factura y llega «exacta» |
| V02 | Paga **después** de que venció el enlace de Flow | El nuestro no vence: se crea un cobro nuevo en Flow |
| V03 | Abre el enlace dos veces, o el correo se reenvió | Mismo código; en Flow se reutiliza el cobro vigente (no se crean dos) |
| V04 | Nota de crédito parcial o abono previo | Cobra solo el saldo |
| V05 | Factura exenta (34) | Cobra sin IVA (el saldo ya lo sabe) |
| V06 | Ya pagada (por transferencia aprobada, a mano, etc.) | «Ya está pagada», no lo manda a Flow |
| V07 | Pagó por Flow y **falta el visto bueno** | «Ya recibimos tu pago»: no se le cobra dos veces |
| V08 | Pagó por **transferencia** y todavía no se concilia | ⚠ La página lo manda a Flow: podría pagar dos veces. Ver mejora M4 |
| V09 | Factura anulada o sin cobro pendiente | Mensaje claro, sin enlace |
| V10 | Flow caído o sin claves | Datos de transferencia, pidiendo poner «Factura N°» en el comentario |
| V11 | La empresa no tiene correo en la ficha (Flow lo exige) | Usa el correo de un contacto (primero el «pagador»). Si no hay ninguno: datos de transferencia |
| V12 | Saldo bajo el mínimo de Flow ($350) | Datos de transferencia |
| V13 | Factura emitida a un RUT sin cobro en el sistema | El correo sale con el botón genérico, como antes (se registra en el log) |
| V14 | Factura ya pagada al emitirse (oficina virtual) | El correo «PAGADA» no lleva enlace, igual que antes |
| V15 | Una 33 y una 34 con el mismo número de folio | Decide el tipo de documento, y si falta, el RUT del cliente |
| V16 | Correo masivo de cobranza con `{{enlace_pago}}` | Mismo enlace estable; ya no llama a Flow al enviar (si Flow está caído, el correo sale bien igual) |
| V17 | Alguien cambia letras del enlace para ver otra factura | La firma no calza: «enlace no válido». No se puede recorrer facturas |
| V18 | Cobro de prueba (modo prueba) | Nunca crea un cobro real en Flow |
| V19 | El antivirus del correo «abre» el enlace antes que el cliente | La página necesita JavaScript. Aunque llegara a llamar a la API, solo deja un cobro pendiente en Flow, sin efecto |
| V20 | Se muda el backend (Railway → otro servidor) | Los correos viejos siguen sirviendo: actualizar `config.js` y `PUBLIC_API_URL` |
| V21 | Se cambia `ENCRYPTION_KEY` | Los enlaces viejos dejarían de servir (igual que las claves del SII guardadas). No cambiarla. Se puede usar `ENLACE_PAGO_SECRET` aparte |
| V22 | Cliente con varias facturas impagas | Cada correo trae el enlace de su factura. Pagar todo junto con un solo enlace: ver mejora M3 |

## 4 · Cómo queda la conciliación

| Canal | Antes | Ahora |
|---|---|---|
| Flow desde el correo de la factura | Sin factura: «media» o «baja», uno a uno | **«Exacta»: un clic en «Aprobar en bloque»** |
| Flow desde la cobranza masiva | «Exacta» (enlace de 15 días) | «Exacta», con un enlace que no vence |
| Depósito de Flow en la cartola BCI | Se cruza con la suma de netos por fecha de depósito | Igual, y ahora cada pago del depósito ya tiene su factura |
| Transferencia directa al BCI | Por monto y pistas | Igual (ver M2 y M4) |

## 5 · Mejoras propuestas (no hechas: deciden Felipe y Matías)

| # | Mejora | Ganancia | Costo o riesgo | Recomendación |
|---|---|---|---|---|
| M1 | **Aprobar solas las «exactas»**: la orden nombra la factura y el monto calza con el saldo | Cero trabajo para los pagos con enlace | Cambia la regla D1 («nada se marca pagado sin visto bueno») | Sí, pero solo las exactas y con registro «aprobado por el sistema» y botón deshacer |
| M2 | Una línea en el correo: «Si transfiere, indique *Factura N° 1650* en el comentario» | Las transferencias llegan «alta» por el N° (el motor ya lo lee) | Toca el texto del correo (hoy se pidió dejarlo igual) | Sí, cuando se pueda tocar el texto |
| M3 | Enlace «pagar todo lo pendiente» por empresa | El que debe 3 meses paga de una vez y queda ligado a las 3 | Flow cobra un solo monto; la bandeja ya sabe repartirlo | Sí, para la cobranza de morosos |
| M4 | Bajar la cartola del BCI todos los días (el robot ya existe) | Cierra la ventana del caso V08 y concilia transferencias el mismo día | Sesión diaria en el banco | Sí |
| M5 | Aviso al equipo cuando entra un pago «exacta» | Se sabe al tiro quién pagó | Ninguno | Sí |
| M6 | Que el bot de WhatsApp mande este mismo enlace a los clientes que ya tienen factura | Un solo enlace por factura en todos los canales | Poco | Sí |
| M7 | Dar de baja el botón genérico de Flow | Ningún pago más sin factura | Los correos viejos lo traen; mejor dejarlo y que la bandeja los siga proponiendo | No por ahora |

Ojo con el costo: Flow cobra cerca de un **3 %** (medido: $90.877 sobre
$3.032.435 en 60 días). La transferencia directa no tiene costo, pero se concilia
peor. El correo sigue ofreciendo las dos opciones.

## 6 · Para dejarlo funcionando en producción

1. Desplegar backend (Railway) y front (Vercel). No hay migración de base.
2. Revisar en Railway: `ENCRYPTION_KEY` (ya existe), `FLOW_API_KEY`, `FLOW_SECRET_KEY`.
   Opcionales: `FRONTEND_URL` si el front tiene otro dominio, `ENLACE_PAGO_SECRET`.
3. Prueba real, sin molestar a clientes:
   - **Correo de factura:** en Correo Masivo, reenviar el correo de una factura
     pendiente a una casilla propia → abrir el enlace → Flow muestra el monto y el folio.
   - **Recordatorio:** mandar el recordatorio de UN folio (marcarlo) con la
     casilla propia como destino, o revisar el texto en «Enviados».
   - **Cobro del Mes:** «copiar enlace de pago» de una factura → pegarlo en el
     navegador → lleva a Flow.
   - (Opcional) pagar una factura chica → ver que llega «exacta» a «Pagos por aprobar».
