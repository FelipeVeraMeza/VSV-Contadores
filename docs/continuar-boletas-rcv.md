# Continuar: extracción del SII · boletas y columnas del RCV

Pegá el bloque de abajo como primer mensaje en la sesión nueva.

---

Trabajo en `C:\Users\felip\OneDrive\Documentos\VS\VSV-Contadores` (VSV Contadores,
app contable multi-tenant). Vengo de arreglar la extracción del Registro de
Compras y Ventas del SII y necesito terminar. Contexto completo:

## Qué está HECHO y ya en git (commit be52d5b, pusheado)

Las boletas electrónicas (39), boletas exentas (41) y comprobantes de pago
electrónico (48) NO se extraían. El SII no los lista documento por documento:
muestra la pantalla «RESUMEN EN REGISTRO DE VENTA», un formulario con el total
del mes. El extractor buscaba una tabla de detalle, no la encontraba y se iba en
blanco SIN AVISAR.

Se arregló en `src/lib/resumenRcv.js` (nuevo) + `sincronizador_sii.mjs` +
`subir_documentos_db.mjs` + `RegistroComprasVentas.jsx` + `server.js`. La fila
del mes se guarda con `folio = periodo tributario` (202608) y RUT vacío, y
volver a extraer el mismo mes ACTUALIZA en vez de duplicar.

**Validado contra el SII el 20-09-2026** con MR PASTA SPA (77944164-4), agosto
2026: 223 boletas por $1.917.646 y 3.993 comprobantes por $32.123.571 entraron
exactos, al peso.

## Qué está HECHO pero SIN COMMITEAR (esto es lo urgente)

Esa misma corrida real destapó un bug más viejo y más grave: el extractor leía
las columnas de la tabla de detalle por POSICIÓN FIJA, y están corridas desde la
novena:

    índice 9  = «Total Otros Impuestos»  ← el código lo guardaba como Monto Total
    índice 12 = «Monto Total»            ← el código lo guardaba como «Código I»

Daño medido en MR PASTA: 18 de 107 compras con el total mal ($921.992 quedó
guardado como $8.110; $3.570.012 de diferencia), las 2 facturas de VENTA con el
IVA guardado en el campo del neto, y las 107 compras sin razón social.

Archivos sin commitear:
  · `src/lib/columnasRcv.js` (nuevo) — encuentra cada columna por su NOMBRE, con
    coincidencia EXACTA («Monto Neto» ≠ «Monto Neto Activo Fijo», «Monto Total»
    ≠ «Total Otros Impuestos»). Sirve para compras y ventas sin conocer el orden.
  · `sincronizador_sii.mjs` — `escanearTablaDetalle` reescrita: mapea por nombre,
    saca la razón social del globito (tooltip) del RUT, y si falta una columna
    obligatoria NO GUARDA NADA y empuja un aviso que llega a la pantalla.
  · `subir_documentos_db.mjs` — usa el total real, guarda razón social, y el
    filtro «anti-fantasmas» ya no se apoya en «Codigo_I» (que era el total mal
    leído: funcionaba de casualidad).
  · `src/lib/documento.js` — al mapa `TIPO_DTE_CORTO` le faltaban 41, 46 y 48;
    por eso en pantalla salía «TIPO 48».
  · `qa/casos/boletas-resumen-sii.test.mjs` + `qa/casos/fixtures/` — 29 pruebas
    en verde. Las copias de pantalla del SII son fixtures reales (formularios de
    resumen y la tabla de 24 columnas de compras).

## LO PRIMERO QUE HAY QUE HACER

La app le habla al backend de **Railway** (`config.js` tiene la URL de producción
activa, localhost comentado). El arreglo de columnas está SOLO en disco. Si se
vuelve a extraer sin desplegarlo, se guardan otra vez los totales malos.

→ Commitear y pushear esos archivos para que Railway los tome. Pedir permiso
  antes de pushear.

## Después: volver a extraer MR PASTA y verificar

**MR PASTA quedó vacío a propósito** (borré 107 compras y 4 ventas el 20-09-2026
para poder comprobar la extracción desde cero; no había ningún asiento
contabilizado colgando). Hay respaldo en JSON, pero está en un scratchpad de
sesión: si se necesita, los datos se recuperan volviendo a extraer del SII.

Extraer MR PASTA agosto 2026 y comparar contra el portal:

| Dónde | Tiene que dar |
|---|---|
| Ventas · facturas (33) | 2 docs · neto **$38.815** · IVA **$7.374** |
| Ventas · boletas (39) | 223 · $1.917.646 · IVA $364.334 |
| Ventas · comprobantes (48) | 3.993 · $32.123.571 · IVA $6.103.475 |
| **Neto total de ventas** | **$34.080.032** |
| Compras | 107 docs **con razón social**, y el folio 5733742 en **$921.992** (antes $8.110) |

La extracción solo LEE del SII, no emite nada. El SII no tiene ambiente de
prueba, por eso las pruebas van contra copias guardadas del HTML.

## Tareas en el tablero

  · `aab9acb3-9c26-4722-89ba-ee09f639abe4` — «[CONTABILIDAD] La extracción del
    SII no trae las boletas (39) ni los comprobantes (48)». En `en_revision`,
    con el comentario de evidencia. Se cierra cuando la corrida real cuadre.
  · `839b3280-8827-4dd3-943b-a0bb94898063` — «BUG · no extrae boletas ni boletas
    voucher». Mismo síntoma, OTRA causa (mapa de tipos de
    `subir_facturas_emitidas.mjs`, arreglado el 17-09). Se valida con la MISMA
    corrida: cerrar las dos juntas.
  · FALTA CREAR: la tarea del bug de columnas del detalle (totales y razón
    social), que es lo de arriba sin commitear.

## Pendiente aparte, no bloquea

`calculo_f29.mjs` lee archivos JSON de otro robot
(`src/sii_core/sii_registro_compra_venta/`), no la base de datos. Las boletas NO
llegan al F29 todavía. Es tarea propia.

## Cómo se trabaja acá

  · Protocolo de tarea con evidencia: leer → QA → comentar en la tarea → cerrar.
    Una prueba que pasa sin el fix no vale: probar las pruebas con mutaciones y
    restaurar los archivos idénticos (verificar con md5).
  · Hallazgo fuera de alcance → tarea independiente, no ampliar el trabajo actual.
  · No matar procesos node (puede cortar una facturación al SII o un envío masivo).
  · No levantar un segundo backend; reiniciar el del 4000 solo con permiso.
  · La suite de QA corrida dos veces seguidas da fallos falsos por el limitador
    de peticiones (429).
  · Suite de este trabajo: `node --test qa/casos/boletas-resumen-sii.test.mjs`
    (no necesita backend levantado; sí base de datos y puppeteer).
