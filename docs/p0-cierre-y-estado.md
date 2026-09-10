# P0 · Cierre de seguridad y producción

**Cerrado el:** 10 de septiembre de 2026
**Verificado contra:** producción real, no entorno de pruebas

---

## Resultado

| Control | Estado | Evidencia |
|---|---|---|
| **SEC-001** · Repositorio privado | ✅ PASS | `api.github.com` y `raw.githubusercontent` pasaron de 200 a 404 sin autenticación |
| **SEC-006** · Auditoría del cifrado | ✅ PASS | 882 valores cifrados, **0 ilegibles**, `_hash` independientes de la llave |
| **SEC-008** · Migraciones | ✅ PASS | 11 tablas reconciliadas, aplicable e idempotente sobre base limpia |
| **SEC-009** · Código ↔ producción | ✅ PASS | Árbol limpio, sincronizado, desplegado y verificado |
| **SEC-010** · Protección localhost | ✅ PASS | 4 capas, hook probado bloqueando un commit real |
| **SEC-003** · Rotar credenciales | ⬜ pendiente | Inventario hecho: 29 expuestas, 14 a rotar |
| **SEC-007** · Re-cifrado | 🔒 bloqueado | Requiere backup verificado |

---

## Smoke test en producción · el fix de cobros

Lo que motivó separar ese commit: la versión desplegada borraba `fecha_pago` al
anular una factura por nota de crédito.

```
PROHOME SPA · folio 1341
  estado      ANULADA
  fecha_pago  2026-08-06     ← intacta
  anulado     $50.000

último cambio: hace 570 minutos
```

**El barrido automático corre cada 30 minutos en producción.** Con el código
anterior, esa fecha ya habría desaparecido en la primera pasada. Que lleve 570
minutos sin tocarse demuestra dos cosas con datos reales: el fix está desplegado
y es idempotente.

---

## Lo demás, verificado en producción con sesión real

| Funcionalidad | Comprobación |
|---|---|
| Documentación | **9 documentos**, incluidos los 3 de Máquina de venta |
| Notificaciones | `desde=30&limite=30` → 30 de **152**, `hayMas: true` |
| Agenda de reunión | La ruta responde 401 (existe, pide sesión) |
| **Caso Miguel** | Su ficha muestra **1 ticket**: «MIGUEL GINIO ALIMENTANCIÓN E.I.R.L» |

---

## Los hallazgos que aparecieron por el camino

Ninguno se buscaba. Todos salieron al verificar otra cosa.

**1. El CI estaba roto y nadie lo sabía.** Una línea del workflow tenía dos
puntos sin comillas, y el YAML entero dejaba de parsear. **GitHub no ejecutaba
ningún paso** — el QA automático llevaba tiempo apagado, sin salir en rojo.

**2. `VITE_SUPABASE_KEY` es una clave `sb_secret_`.** El prefijo `VITE_` le dice
a Vite que la incruste en el navegador. Hoy no llega, pero por casualidad: el
único archivo que la lee no lo importa nadie. Un `import` la publicaría en el
sitio. Queda una prueba vigilando el paquete compilado.

**3. Once tablas de producción no las creaba ningún `.sql` del repositorio** —
con 1.292 documentos emitidos, 555 movimientos bancarios, 289 cuentas
contables. Una base creada desde cero no servía para correr el sistema.

**4. Seis scripts temporales míos habían llegado al repositorio.** Borrados, con
regla en `.gitignore` para que no vuelvan.

**5. `cambiarEstadoCobro` también borra `fecha_pago`** — pero es acción manual,
no automática, así que puede ser deliberado. Queda como decisión de negocio.

---

## Lo que sigue

### SEC-003 · Rotación

29 claves estuvieron expuestas y siguen vigentes; **14 hay que rotar**. La guía
está en `docs/sec-003-rotacion-de-credenciales.md`, con el orden y dónde se
cambia cada una.

**El orden importa:** producción y el `.env` local usan la misma base, así que
hay que actualizar **Railway antes que local** o el sistema se cae en el
intervalo.

### SEC-007 · Re-cifrado

Bloqueado hasta backup verificado. El diseño está listo: convivencia OLD/NEW,
882 valores, los `_hash` no se tocan.

### Máquina de ventas

El camino quedó escrito en tres documentos, publicados en la página:

```
WA-001 · el conocimiento del bot     ← lo llena el equipo, no un programador
CRM-003 · prospecto → cliente        ← primera pieza YA hecha
WA-002 · que la IA escriba           ← diseño listo
```

**WA-001 bloquea todo lo demás.** El bot está construido y bien instruido; su
base de conocimiento está vacía.
