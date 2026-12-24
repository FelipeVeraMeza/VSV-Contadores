# Correo: manual de uso

Para quienes escriben a clientes desde Octopus. Está en **Comunicaciones › Correo**
y requiere el rol Administrador. Revisado el 24-12-2026.

## Antes del primer envío

1. Abre **Redactar** y presiona **Mi correo y firma**.
2. Completa el nombre que ven los clientes, tu correo de salida (tiene que ser
   `@vsvconsultores.com`), el correo donde quieres recibir las respuestas y tu
   firma.
3. Envíate una prueba.

Si no lo haces, tus correos salen con la dirección por omisión de la oficina.

## Enviar un correo

1. **Elige a quién**, en el panel de la derecha:
   - **Cartera**: busca y marca clientes. También puedes marcar a quienes tienen
     facturas vencidas.
   - **Contactos**: sube un Excel o CSV, o escribe los correos, uno por línea.
   - **Casos** (botón verde de arriba): eliges una situación (por ejemplo, «Una factura
     vencida») y quedan marcados los clientes y puesto el texto. No envía nada.
2. **Escribe** el asunto y el texto, o parte de una plantilla. Puedes agregar
   archivos: hasta 7 MB en total, los mismos para todos.
   - **Imagen dentro del correo** (un saludo, un afiche): botón **Imagen** sobre el
     texto. También puedes pegarla o arrastrarla. PNG o JPG, hasta 10; se achica sola.
     Acompáñala con una línea de texto: un correo que es solo una imagen cae más
     fácil en spam.
3. **Revisa cómo queda** con cada cliente en **Vista previa**. Lee los avisos antes de seguir: datos en
   blanco o en cero, datos que no existen y correos repetidos.
4. Escribe tu dirección en **Prueba a** y presiona **Probar**. Sale un solo correo.
5. Presiona **Enviar**. Tienes 30 segundos para **Deshacer**.

El envío sigue aunque cierres la página. Al terminar, el resultado llega a la
campana.

### Datos que se completan solos

Se escriben entre llaves y cada cliente recibe el suyo: `{{empresa}}`, `{{nombre}}`,
`{{plan}}`, `{{factura}}`, `{{saldo}}`, `{{vencimiento}}`, `{{enlace_pago}}` y otros
que aparecen como botones bajo el texto.

Si el dato puede faltar, agrega qué decir en ese caso: `{{giro|sin giro}}`. Hoy 75 de
128 clientes no tienen el giro en su ficha.

### Más opciones

| Opción | Para qué sirve |
|---|---|
| Enviar el | Programa el envío, hasta 30 días adelante |
| Es una oferta | No le llega a quien pidió no recibir ofertas. **Márcala siempre que ofrezcas un servicio** |
| Agregar el botón «Me interesa» | El cliente avisa con un clic |
| Enviar a la hora en que cada cliente suele abrir | Reparte la salida según cada cliente |
| Probar un segundo asunto | La mitad recibe un asunto y la otra mitad, el otro |

### Detener o cancelar

- **Si está saliendo:** botón **Detener**. Corta lo que falta; lo ya enviado no
  vuelve.
- **Si está programado:** Enviados › **Por campaña**, elige el envío y presiona
  **Cancelar**.

## Saber si llegó

En **Enviados**, busca al cliente. Verás el correo exacto que se le envió y su estado.
**Constancia** abre una hoja para imprimir o guardar en PDF.

- **Rebotó**: la dirección no existe o no recibe correos. Corrígela en la ficha
  del cliente antes de volver a escribirle.
- **Fallido**: no salió. Hay que elegirlo otra vez; todavía no existe un botón para
  reenviar solo los fallidos.

## Carpetas

| Carpeta | Qué tiene |
|---|---|
| Enviados | Todo lo que salió, por cliente o por campaña |
| Recibidos | Respuestas de los clientes. **Estará vacía hasta conectar la casilla** |
| Destacados, De clientes, Archivados | Lo mismo que Recibidos, separado |
| Automático | Correos y avisos que el sistema hace solo |

En **Automático** hay cuatro pestañas:

- **Automatizaciones**: enciendes o apagas cada una. Las que escriben a clientes
  conviene probarlas de a una.
- **Resultados**: próximos envíos, pagos recibidos después de un recordatorio y
  direcciones por revisar.
- **Por aprobar**: envíos que esperan a otro administrador, si está encendida la
  «Segunda aprobación». Nadie aprueba el suyo.
- **Plantillas anteriores**: recupera la versión previa de una plantilla editada.

## Plantillas

Guarda lo que escribiste para usarlo después. Son tuyas hasta que marcas **Compartir
con el equipo**. Al guardar con el mismo nombre se actualiza; con otro nombre se crea
una nueva.

**Navidad** ya viene con el sistema, con su imagen. En **Casos › Feliz Navidad** quedan
además marcados todos los clientes.

## Si algo no funciona

| Qué ves | Qué hacer |
|---|---|
| «Ya hay un envío en curso» | Espera a que termine: sale uno a la vez |
| Avisa que ya enviaste lo mismo | Míralo en Enviados antes de repetirlo |
| «Estos datos no existen» | Hay una marca mal escrita; bórrala y usa los botones |
| «Probar» y «Enviar» están apagados | Al lado dice qué falta: a quién, el asunto o el texto |
| «Se quitó una imagen» | Venía de otra página y no le llegaría al cliente. Guárdala en tu equipo y agrégala con el botón **Imagen** |
| Un adjunto no entra | Pesa más de 7 MB: comprímelo o envía un enlace |
| Un cliente dice que no le llegó | Busca su correo en Enviados y revisa el estado |

El cliente no puede darse de baja por su cuenta: ningún correo lleva ese enlace. Los
marcados **Es una oferta** (o con el botón «Me interesa») terminan con «Si no te interesan
estas ofertas, responde este correo», porque la ley exige una dirección donde pedirlo. Si
alguien lo pide, no lo elijas en las próximas ofertas. A quien ya se había dado de baja
antes del 24-12-2026 no se le escribe desde este módulo.

Detalle técnico y pendientes: [correos-requerimientos.md](correos-requerimientos.md).
