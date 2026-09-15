# CONTA · Auditoría de la extracción de datos

**Fecha:** 14 de septiembre de 2026 · medido contra la base y el código, no
contra el tablero.
**Pedida por:** Felipe — *«debemos mejorar contabilidad en el tema de la
extracción de datos y eso no está ahí… hacer una auditoría y ver en qué está
fallando, eso es prioridad»*.

Tenía razón en las dos cosas: es prioridad, y no estaba en el tablero como lo
que es.

---

## 1. El resumen, en una línea

**La contabilidad no está atrasada: no está empezada.** La cadena tiene tres
eslabones y los tres están cortados, cada uno por su propio motivo.

```
   EXTRAER del SII  →  IMPUTAR a un plan  →  CONTABILIZAR
        0 docs            1 de 102            0 comprobantes
```

---

## 2. Primer eslabón · la extracción trajo cero

Las tablas donde vive la contabilidad **de cada cliente**:

| Tabla | Filas |
|---|---|
| `documentos_emitidos_empresa` | **0** |
| `documentos_recibidos_empresa` | **0** |
| carpeta `src/components/contabilidad/scripts/datos_sii/` | **vacía** |

De **102 empresas en cartera, ninguna tiene un solo documento extraído.**

### El malentendido que hay que sacar del medio primero

La suite de QA imprime *«documentos esperando contabilizar: 1294 ventas, 54
compras»*, y eso hace creer que hay material esperando. **No es material de los
clientes.**

`documentos_emitidos` (1.294 filas, 188 empresas) es el **libro de ventas de la
propia firma**: las facturas que Simple Pyme le emite a sus clientes todos los
meses. Se comprueba mirando las filas: los folios más nuevos son el 1483 al
1486, exactamente los mismos cobros que aparecieron sin organización esta
semana.

| | |
|---|---|
| `documentos_emitidos` | 1.294 · **facturas que emite la firma** |
| `documentos_recibidos` | 54, de **una sola** empresa · compras de la firma |
| Rango | 28-11-2025 → 11-09-2026, ~100 por mes |

Ese ritmo —un documento por cliente por mes— es la facturación mensual, no la
actividad comercial de 188 empresas.

**Por qué importa la distinción:** mientras ese número se lea como «hay 1.294
documentos para contabilizar», el módulo parece atrasado. Leído bien, el módulo
está vacío. Son dos problemas distintos y se arreglan distinto.

---

## 3. Por qué la extracción no trae nada

El robot **existe y funciona**. No está roto: está mal dimensionado.

### Es de a una empresa, a mano, y se pisa a sí mismo

```
POST /api/sincronizar-sii  (con empresaId)
        ↓
  ejecutarRobotSII()  → entra al SII de ESA empresa
        ↓
  escribe  scripts/datos_sii/reporte_completo_sii.json   ← RUTA FIJA
        ↓
  cargarJSONaBD(empresaId)  → lo sube a la base
```

El archivo intermedio tiene **nombre fijo**: cada corrida pisa la anterior. El
flujo completo es «apretar un botón, esperar, repetir». **Con 102 empresas eso
no se hace nunca**, y por eso está en cero.

No hay modo lote. La ruta acepta `empresaId` y trabaja sobre una.

### Y antes de correrlo, faltan los insumos

Al SII se entra con el **RUT del representante legal**, no con el de la empresa.

| De 102 empresas en cartera | Tienen | Faltan |
|---|---|---|
| Clave del SII | 82 | **20** |
| RUT del SII | 77 | **25** |
| RUT del representante | 74 | **28** |
| **Listas para que el robot entre** | **71** | **31** |

**31 empresas no se pueden extraer aunque el lote existiera.** Completar eso es
trabajo de oficina, no de programación, y es lo primero de la fila.

### Un antecedente que ya está anotado en el código

Dos fallas anteriores de esta misma ruta, ya corregidas, que conviene recordar
porque explican por qué nadie notó el vacío:

- La sesión se buscaba dentro del cuerpo del POST y ninguno de los tres botones
  la mandaba: **la sincronización devolvía 403 siempre**, incluso a un
  administrador. Nunca funcionó hasta que se corrigió.
- Una extracción que no traía nada respondía *«Datos extraídos y guardados con
  éxito»*, igual que una de doscientos documentos. Le pasó a A&L SOLUCIONES el
  27-08-2026: visto verde, cero compras, y sin forma de saber si el SII no
  tenía nada o si el robot se había roto en silencio.

---

## 4. Segundo eslabón · el plan de cuentas

| | |
|---|---|
| Cuentas cargadas | 289 |
| Empresas con plan | **1 de 102** |

Sin plan de cuentas no hay dónde imputar. **Aunque mañana llegaran los
documentos de las 71 empresas listas, no se podrían contabilizar.**

Esto ya estaba identificado como CONTA-02 y sigue siendo el cuello de botella
real del módulo — más que CONTA-01, que hoy es una decisión pendiente y no un
trabajo pendiente.

---

## 5. Tercer eslabón · la contabilización

`comprobantes` = **0 filas**.

No es una pérdida: los 1.211 asientos se borraron a propósito el 25-08 al
decidir rehacer la contabilización. El respaldo bueno existe y está en
`src/DatabaseThings/respaldos/reset_contabilizados_2026-08-25T…json`, con 1.211
comprobantes, 3.631 líneas y debe/haber cuadrado exacto ($65.503.332).

La pregunta sigue siendo de negocio y sin responder:

> ¿Se reinsertan los 1.211 asientos, o se rehace la contabilización?

No son compatibles: hacer las dos cosas duplica los asientos.

---

## 6. El orden en que se destraba

Cada paso necesita el anterior. Saltárselos no acelera nada.

| # | Qué | Quién | Por qué va ahí |
|---|---|---|---|
| 1 | Completar credenciales y RUT de representante de las **31** que faltan | oficina | Sin esto no hay extracción posible, y no es programación |
| 2 | **Extracción en lote** para las **71** que ya están listas | desarrollo | Hoy es de a una y el archivo intermedio se pisa |
| 3 | Plan de cuentas para las **101** que no tienen | oficina + desarrollo | Sin plan no hay dónde imputar lo extraído |
| 4 | Decidir CONTA-01 (reinsertar vs. rehacer) | Víctor | Bloquea contabilizar, y es decisión, no trabajo |

**El paso 2 es el único puramente programable**, y es el que más rinde: desbloquea
71 empresas de una vez.

---

## 7. Lo que NO se hizo, y por qué está dicho

- **No se tocó ningún dato.** Esto es una medición, no una corrección.
- **No se construyó el lote.** Es trabajo real y necesita decidirse antes:
  ¿todas las empresas de una corrida o por tandas? ¿Qué rango de meses? ¿Qué
  pasa cuando una falla a mitad de camino — se sigue o se corta? Construirlo
  suponiendo respuestas es rehacerlo después.
- **No se juzgó si conviene seguir con robot de navegador o ir a la API del
  SII.** Es una decisión de arquitectura y necesita su propio análisis.

---

## 8. Cómo se midió

Todo lo de este documento sale de consultas a la base de producción y de leer
el código, el 14-09-2026:

- Conteos de `documentos_emitidos_empresa`, `documentos_recibidos_empresa`,
  `documentos_emitidos`, `documentos_recibidos`, `comprobantes`, `plan_cuentas`
- Cobertura de credenciales cruzando `empresa` con `empresa_credenciales` y
  `empresa_representante`, filtrando por `activo AND en_cartera`
- Muestreo de filas reales de `documentos_emitidos` para confirmar de quién es
  ese libro
- Lectura de `src/server.js` (ruta `/api/sincronizar-sii`) y de
  `src/components/contabilidad/scripts/subir_documentos_db.mjs`
