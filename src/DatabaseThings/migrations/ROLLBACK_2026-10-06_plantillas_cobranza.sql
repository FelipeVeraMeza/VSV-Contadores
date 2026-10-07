-- Devuelve las plantillas de cobranza al texto del 06-10-2026, antes de
-- aplicar_2026-10-06_plantillas_cobranza.mjs.
UPDATE correo_plantilla SET cuerpo = $plantilla$<p>Estimados {{empresa}},</p><p>Les recordamos que la factura {{factura}} correspondiente a su plan de contabilidad {{plan}}, está disponible para el pago.&nbsp; Valor a pagar {{valor_plan}} + IVA = <b>{{monto_total}}.</b></p><p>La factura puede ser pagada hasta el 5 de Octubre. Dejamos contigo los siguientes medios de pago:</p><p><br></p><p><b>TRANSFERENCIA</b></p><p>VOLLAIRE &amp; OLIVOS SIMPLE PYME LTDA</p><p>Banco BCI&nbsp;</p><p>Cuenta corriente&nbsp;</p><p>Rut 78.306.207-0</p><p>Numero de cuenta: 70809538</p><p>MATIAS.OLIVOS@VSVCONSULTORES.COM</p><p><br></p><p><b>LINK DE PAGO</b>&nbsp;</p><p>https://www.flow.cl/btn.php?token=xe78c9acb73c3eff5e917d5c932a4a2f7f971abe</p><p><br></p><p>Agradecemos no exceder la fecha de pago para así asegurar la continudad del servicio y evitar posibles suspensiones. Si ya lo realizaron, por favor hacer caso omiso de este mensaje.</p><p>Saludos,</p>$plantilla$ WHERE id = '4f026808-13b6-49bd-b2e9-781314cfd8c2';
UPDATE correo_plantilla SET cuerpo = $plantilla$Estimados {{empresa}} - {{rut}}

Junto con saludar, informamos que a la fecha aún se encuentra pendiente el pago de la factura N°{{factura}}, la cual se encuentra vencida. Si ya realizaste el pago, favor enviar comprobante de pago por este medio.

Debido a lo anterior, y conforme a nuestras condiciones de servicio, el servicio ha sido suspendido temporalmente ⚠️ Esto implica no declaración de formularios, no envío de documentación y no reuniones (si tu plan lo incluye).

Para reactivar el servicio, es necesario regularizar el pago por el siguiente monto:

Monto pendiente: {{monto_neto}} + IVA = {{monto_total}}

💳 Opciones de pago:

Transferencia bancaria:
VOLLAIRE & OLIVOS SIMPLE PYME LTDA
Banco BCI
Cuenta corriente
Rut 78.306.207-0
Número de cuenta: 70809538
MATIAS.OLIVOS@VSVCONSULTORES.COM

Pago online:
👉 [Pagar en línea](https://www.flow.cl/btn.php?token=xe78c9acb73c3eff5e917d5c932a4a2f7f971abe)

Una vez realizado el pago, agradeceremos enviar el comprobante para gestionar la reactivación a la brevedad ✅

Quedamos atentos ante cualquier consulta.$plantilla$ WHERE id = 'd32107ee-e9e0-4264-8a0d-e880469dc270';
