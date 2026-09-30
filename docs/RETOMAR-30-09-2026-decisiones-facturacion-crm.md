# Retomar · decisiones pendientes de facturación y CRM (30-09-2026)

> **Cómo usar este documento:** copia el bloque «Prompt» completo y pégalo en una
> sesión nueva de Claude Code dentro de este proyecto. Está escrito para que
> Claude revise el estado real **antes** de proponer nada y te pida la decisión
> en vez de tomarla solo.

---

## Prompt

```text
Retoma las decisiones pendientes de facturación y CRM que quedaron abiertas el
30-09-2026. El detalle está en docs/RETOMAR-30-09-2026-decisiones-facturacion-crm.md
(este mismo archivo: léelo entero primero).

Cómo quiero que trabajes:
1. ANTES de proponer, verifica contra la base de producción cómo está hoy cada
   punto de la lista «Decisiones pendientes» (puede haber cambiado desde el
   30-09). Dime qué sigue abierto y qué ya se resolvió.
2. Para cada punto abierto dame: qué pasa, opciones (máximo 3), tu recomendación
   con el porqué, y qué se rompe o se arriesga con cada opción. Pregúntame y
   ESPERA mi decisión antes de tocar datos.
3. Después, la lista «Mejoras propuestas» ordenada por impacto/esfuerzo, y
   pregúntame con cuáles partir.
4. Respeta las reglas de la sección «Reglas que no se rompen».
5. Todo cambio de datos: en una transacción, con respaldo en el scratchpad y
   registro en bitacora_sistema como 'Claude (a pedido de Felipe)'.
6. Todo cambio de código: con prueba de QA que falle sin el arreglo, y build OK.
   El commit y el push los hago yo.
```

---

## Contexto (qué quedó hecho el 29 y 30-09-2026)

- **Facturación de septiembre cerrada:** 101 facturas del lote (folios 1490–1601,
  con 11 folios saltados que el SII gastó sin emitir: 1492, 1504, 1510, 1512,
  1552, 1558, 1561, 1564, 1585, 1593, 1597) + HM (1489), Symmes (1483) y
  Jesús te ama (1485). Cruzado contra la lista del SII: 0 diferencias.
- **Honorarios de septiembre:** $4.930.944 neto, 104 empresas.
- **Cierre de sesión del SII arreglado** (`src/utils/siiSesion.js`): los robots
  solo cerraban «Mi SII» y el SII bloqueaba por «máximo de sesiones».
- **Pantallas ordenadas:** Cobro del Mes, Envío de facturas y CRM usan la misma
  regla: lo que se factura va en neto y lo que se cobra va con IVA; «Por cobrar»
  (en plazo) es distinto de «Vencida»; los cobros en $0 dicen «No se factura».
- **Tramo de precio:** ahora se mide con `empresa.facturacion_total` (TOTAL
  FACTURACIÓN de la planilla = compras + ventas), cargado en 103 fichas.
- **F29 con período** (`estado_f29_periodo`, ver `src/lib/f29Periodo.js`): el 1 de
  cada mes todos pasan a «F29 {mes anterior}: pendiente». Es a propósito.
- Pruebas: `qa/casos/cobro-y-envio-ordenados.test.mjs`,
  `qa/casos/crm-cobranza-con-iva.test.mjs`, `qa/casos/sii-cierre-sesion.test.mjs`.

## Decisiones pendientes (las toma Felipe o la oficina)

1. **Tres clientes «activos» sin factura de septiembre.** ¿Se dan de baja o se
   les factura?
   - ARQUITECTURA MATÍAS IGNACIO ALFARO ACEVEDO E.I.R.L. ($50.000, última factura en junio).
   - BARBERÍA CARLOS OJEDA E.I.R.L. ($60.504).
   - TCG HUB SPA: la oficina dijo que se cobra dentro de ISIDORA TORRES ($80.000).
     ¿De baja, o activo con alguna marca de «facturado por otra empresa»?
2. **Castinox (1475, $35.700) y AWKA (1374, $59.500):** se ligaron a su cobro de
   agosto y ahora figuran VENCIDAS. ¿Pagaron? Si sí, marcarlas pagadas (con
   fecha y medio de pago que diga la oficina).
3. **Correos que faltan:** Reichel (1571) hay que reenviarlo desde «Envío de
   facturas». Inter Packing (1537) no tiene correo: pedírselo a la oficina.
   Inter Packing además quedó «Sin plan»: ¿se crea un plan RRHH?
4. **37 facturas fuera del ciclo** ($3.032.734, marzo a septiembre; aviso ámbar
   en «Envío de facturas»). Casi todas son una segunda factura del mismo mes.
   Por cada una: ¿se cobra aparte (servicio extra) o se anula con nota de
   crédito (duplicado)? Sospechosas de duplicado: MADSAL 1480 (ya tiene la 1481
   del mismo día), M.R.A. 1487/1488, Party Cars 1128/1133, Bosque y Tierra
   1239/1368.
5. **Los 11 folios saltados:** preguntarle a la oficina si hay que informarlos
   o anularlos en el SII.
6. **ROVIRA figuraba «de baja»** aunque se le facturaba (se reactivó el 30-09).
   Dar de baja un cliente en el CRM no queda en la bitácora. ¿Se agrega ese
   registro?
7. **Proyecto duplicado en Railway** («IA para Pagina Web VSV», id 2ee6) que
   despliega el mismo repositorio. ¿Se borra?
8. **Pendientes antiguos:** doble nota de crédito de Calderón y la factura 1371
   de Susana Chamorro.

## Mejoras propuestas (por prioridad)

**Alta: evitan errores de plata o de SII**
1. Si el robot no lee el folio, que lo busque en la tabla de emitidos del SII:
   si la factura está, la registra; si no está, la reintenta. Este mes pasó 11
   veces y en agosto 5. **No cambiar ningún tiempo del robot** (ver reglas).
2. Fechas del Historial en hora de Chile: muestra 30-09 en facturas del 29-09
   a la noche. A fin de mes una factura puede caer en el mes siguiente.
3. Cuota de correos (Resend: 100 al día) visible antes de emitir el lote, o
   subir de plan. El lote de septiembre fue de 101 facturas.
4. Pantalla para revisar las «facturas fuera del ciclo» con acción por fila.
5. Cargar la cartola del banco para marcar pagos solos (los movimientos llegan
   hasta mayo; por eso aparecen «¿ya pagó?» y deudas que no son).

**Media: ahorran trabajo cada mes**
6. Reintentar solos los correos «omitidos» (como Reichel) al final del lote.
7. Sincronización del Historial: si la tabla del SII no carga, decirlo en vez
   de «no hay folios nuevos»; un solo inicio de sesión para los 2 pasos.
8. Importar la planilla mensual al sistema con validación (este mes traía
   contradicciones: AM Marquez, ESMEC, TCG HUB/Isidora), y recargar
   `facturacion_total` de cada ficha con ella.
9. Recordatorio automático el día 6, solo a las vencidas, con vista previa.
10. Checklist de cierre del mes en el Resumen de Facturación.
11. En «Envío de facturas», aclarar junto a «Vencidas (0)» que cuenta solo el
    mes de servicio elegido (las vencidas de meses anteriores están en su mes).

**Baja**
12. Mensaje falso de la bitácora al cerrar el lote («0 quedaron con folio ·
    FALTAN 101»).
13. Pruebas de QA que hoy necesitan el servidor en el puerto 4000: que llamen a
    los controladores directo para poder correrlas siempre.
14. En la ficha del cliente, mostrar el F29 con su mes (la lista ya lo hace).

## Ya hecho el 30-09-2026 en la tarde (no repetir)

- Razón social = la del SII en 42 clientes, y el robot la mantiene al día en
  cada factura (solo si la leyó del SII; no toca tiempos).
- ROVIRA reactivada (estaba «de baja» con agosto y septiembre facturados).
- Dar de baja / reactivar un cliente ahora queda en la bitácora.
- Mejora 2 (Historial en hora de Chile): hecha.
- Mejora 3: aviso de cupo de correos junto al botón «Emitir» (el cupo real de
  Resend sigue siendo 100/día; subir de plan sigue pendiente).
- Mejora 7: la sincronización avisa cuando la tabla del SII no cargó (falta
  la parte de «un solo inicio de sesión»).
- Mejora 11: «Vencidas de este mes» en Envío de facturas.
- Mejora 12: la bitácora del lote cuenta bien los emitidos.
- Mejora 14: la ficha muestra el F29 con su mes.
- Los 4 robots de `src/sii_core` también cierran la sesión real del SII.
- Pruebas: `qa/casos/mejoras-30-09.test.mjs` (12) — 74 de 74 en las suites
  relacionadas.

## Reglas que no se rompen

- **No tocar los tiempos del robot** (esperas entre pestañas, 20 s entre
  facturas, lotes de 3): Felipe lo pidió explícitamente; «si no, esto se cae».
- No hacer push ni reiniciar el servidor mientras corre un lote o un envío.
- No matar procesos node ni levantar un segundo backend (reconecta WhatsApp).
- Los correos de prueba van solo a felipe.veram2001@gmail.com.
- Commit y push: siempre los hace Felipe.
- Lo que dice la oficina por WhatsApp manda sobre la planilla.
