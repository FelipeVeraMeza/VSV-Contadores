# Reunión 25-09-2026 · Una carilla

Cifras medidas contra la base el 25-09-2026.

---

## Se destrabó

| | |
|---|---|
| Plan de cuentas | de **1** a **232** empresas · 289 cuentas compartidas |
| Doble conteo en el balance | cerrado · probado hoy: la base rechaza el código repetido |

---

## Hay que decidir — el corazón de la reunión

| # | Quién | La pregunta | Qué cambia |
|---|---|---|---|
| 1 | **Victor** | 1.172 asientos: ¿año y medio, solo 2026, o desde un corte? | 351 de 2025 + 821 de 2026 · solo 2026 corta **~70%** |
| 2 | **Mati** | ¿Los datos van impresos en la factura? | **Sí** → programar el robot del SII (1 trabajo) · **No** → cierra 3 tareas hoy |
| 3 | **Equipo** | ¿Se usan los pagos parciales? | 0 abonos · 0 de 1.085 cobros con medio de pago |
| 4 | **Equipo** | ¿Temario de reuniones, o alcanza el link de video? | |

**El más importante (lo marcó Victor):** 12 facturas de MR PASTA de julio por
**$3.572.015** que el SII registró después. El crédito fiscal se declara en el
mes equivocado. Código corregido; falta re-extraer.
→ **3 corridas, no 2:** MR PASTA agosto · MR PASTA septiembre · **A&L agosto**.

---

## Bloqueado por accesos · ninguna es programación

| Qué | Quién | Desbloquea |
|---|---|---|
| Escanear el QR de WhatsApp | Felipe | todo el módulo (sesión caída desde el 22-07) |
| 3 variables IMAP en Railway | Felipe | correo entrante (`correo_recibido` en 0) |
| Backup de Supabase + OK | Felipe | una migración ya verificada |

Correo de **salida** sí funciona: **672 enviados · 27 campañas · 0 fallidos**.

---

## El tablero

```
completadas 318 · pendientes 352 · en proceso 4 · en revisión 2 · canceladas 11
```

Las pendientes **subieron**, no bajaron: varias "en revisión" no las había
revisado nadie. Información mejor, no peor.

Y dos pruebas automáticas **no podían fallar** — una no verificaba nada, la otra
buscaba un estado inexistente. Corregidas y rotas a propósito para comprobarlo.

---

## La fecha del 30

Cuatro frentes, **40+ tareas** debajo. Propuesta: el 30 es **fecha de revisión**,
no promesa de cierre. Lo que falta depende de decisiones y accesos, no de tiempo
de programación.

```
✅ correo masivo    🔒 WhatsApp (QR)      🔒 correo entrante (IMAP)
🧠 plantillas       🧠 reuniones          🔒 documentación
```

---

## Sale de la reunión

**Decisiones:** Victor (asientos) · Mati (factura impresa) · Equipo (pagos
parciales, temario).
**Acciones de Felipe:** QR · 3 variables IMAP · 3 extracciones del SII · backup.

*Anotado, fuera de agenda: 14 credenciales expuestas en el historial de git,
riesgo aceptado a conciencia el 10-09. Sigue siendo una decisión, no un olvido.*
