# Declaraciones · IVA (F29) y Previred

Módulo creado el 20-10-2026. Reemplaza la planilla del F29 y los scripts que mandaban los avisos con los montos escritos a mano. Está en el menú **Declaraciones**: *IVA · F29* (con el permiso de Contabilidad) y *Previred* (con el permiso de Recursos Humanos).

## Cómo se trabaja un mes de F29

Cada mañana el sistema crea, para cada cliente activo con F29, la declaración del mes que toca (el anterior al actual). También se puede crear a mano con **Generar**.

| Estado | Qué significa | Qué hacer |
| --- | --- | --- |
| Pendiente | Recién creada, sin cifras | Extraer del SII, recalcular o ingresar las cifras |
| Datos listos | Ya tiene cifras | Revisar alertas y guardar la declaración en el SII |
| Guardado | Guardada en el SII | Avisar al cliente («disponible para pago»). Si no tiene impuesto: avisar «declarado» y queda cerrada |
| Notificado | El cliente recibió el aviso | Cuando pague, marcar declarado con la fecha de pago |
| Vencido | Pasó el vencimiento sin pago | El sistema lo marca solo y avisa al responsable |
| Declarado | Pagada o presentada | Nada |
| No declarar | Excluida este mes (con motivo) | Nada |

Volver a un estado anterior siempre pide motivo y queda en el historial.

## De dónde sale cada cifra

Cada cifra muestra su origen al lado: **SII**, **Remuneraciones**, **Ficha**, **Mes anterior** o **A mano**.

- **Compras y ventas**: del robot del SII, que entra con las claves de **ese** cliente (representante legal + clave SII de su ficha) y agrupa por período tributario, no por fecha de emisión. Solo administradores pueden lanzar la extracción.
- **Impuesto único**: de las liquidaciones aprobadas en Remuneraciones.
- **Remanente**: el que dejó el F29 del mes anterior, reajustado por la UTM.
- **Tasa de PPM**: de la ficha tributaria del cliente (sugerida por el SII o indicada por el cliente, con fecha desde).
- **Honorarios recibidos**: por ahora a mano.

Reemplazar un dato que vino del sistema pide motivo. Recalcular nunca pisa lo ajustado a mano.

## Avisos al cliente

Los avisos salen con tu remitente y tu firma, quedan en **Comunicaciones › Enviados** y respetan la cuota diaria del correo. Siempre conviene mandar primero una **prueba** a tu propio correo: la prueba no cambia ningún estado.

## Previred

Cada mañana se crea la planilla del mes para los clientes con trabajadores en Remuneraciones o marcados con Previred en su ficha.

1. **Cargar liquidaciones**: trae a los trabajadores con liquidación aprobada. Para quien lleva sueldos fuera, agrégalos a mano o con la **plantilla Excel**.
2. **Validar**: revisa RUT, AFP, salud, días, topes y movimientos. Con errores no se puede seguir.
3. **Descargar archivo** y cargarlo en Previred, o usar la **vista para carga manual**.
4. **Marcar cargada**, **avisar al cliente**, y al pagar **marcar pagada**. Si no paga a tiempo, **declarar sin pago (DNP)**.

La clave de Previred es de cada cliente. Se registra en la planilla («Acceso a Previred del cliente»); ver la clave queda anotado en la bitácora.

> ⚠️ El archivo de carga masiva todavía no se probó contra Previred. Antes del primer uso real hay que contrastarlo con el instructivo vigente y hacer una carga de prueba con un cliente. Mientras tanto, usar la vista para carga manual.

## Lo que falta (fases siguientes)

- Leer la propuesta de F29 del SII y consultar si el cliente pagó.
- Robot de boletas de honorarios recibidas.
- Aviso por WhatsApp y recordatorios automáticos al cliente.
- Validar el archivo de Previred contra una carga real.
