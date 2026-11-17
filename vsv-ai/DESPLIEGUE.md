# Desplegar VSV AI en Railway

Guía para dejar el asistente funcionando en producción.

---

## Lo que hay que entender antes de empezar

**VSV AI se despliega en Railway. El modelo se ejecuta en otro lado.**

Railway no ofrece GPU. Un modelo de 7B en CPU tarda 15-40 segundos por
respuesta, y como el ciclo hace dos llamadas al modelo —una para decidir, otra
para redactar— serían 30-80 segundos por pregunta. Eso no es un asistente lento:
es uno que nadie usa.

```
Vercel · VSV PRO
   │
   ▼
Railway · backend VSV PRO        (ya existe · hace de puente)
   │  /api/asistente
   ▼
Railway · VSV AI  ←──────────────  esto se despliega acá
   │
   ▼  el modelo, ejecutado por:
Groq (gratis)  ·  o una GPU propia
```

**El navegador nunca habla con VSV AI.** Va al backend, que reenvía. Por eso el
frontend tiene una sola dirección y VSV AI no necesita CORS.

---

## Resumen · lo que hay que hacer

Cinco pasos, unos 15 minutos:

1. Crear el servicio en Railway con **Root Directory = `vsv-ai`**
2. Ponerle 4 variables
3. Añadir **1 variable** al backend que ya existe
4. Comprobar `/salud`
5. Preguntarle algo desde VSV PRO

El frontend no se toca: no tiene ninguna dirección del asistente.

---

## 1 · Crear el servicio en Railway

En el mismo proyecto donde ya está el backend:

1. **New → GitHub Repo** → el repositorio de VSV Contadores
2. **Settings → Root Directory** → `vsv-ai`

   Este paso es obligatorio. Sin él, Railway ve el `package.json` de la raíz,
   detecta Node y despliega el backend de VSV PRO otra vez.
3. Railway toma el `Dockerfile` y el `railway.json` de esa carpeta.

---

## 2 · Variables de entorno del servicio VSV AI

**Settings → Variables**:

| Variable | Valor | Obligatoria |
|---|---|---|
| `VSV_API_URL` | `https://vsv-contadores-production-b077.up.railway.app/api` | sí |
| `VSV_AI_PROVEEDOR` | `groq` (o `ollama` con GPU propia) | sí |
| `GROQ_API_KEY` | la clave de console.groq.com | sí, con Groq |
| `VSV_AI_MODELO` | el que gane el benchmark | sí |
| `OLLAMA_HOST` | dónde corre el modelo | solo con `ollama` |
| `VSV_AI_CLAVE_INTERNA` | un secreto largo, el **mismo** que en el backend | sí |
| `RAILWAY_ENVIRONMENT` | `production` | recomendada — oculta `/docs` |
| `LOG_LEVEL` | `INFO` | no |

Sin `VSV_AI_CLAVE_INTERNA`, cualquiera que llegue a la URL del servicio puede hacerle
preguntas. `/salud` dice `"clave_interna": true` cuando está puesta.

`PORT` la inyecta Railway sola. No hay que definirla.

**`ORIGENES_PERMITIDOS` se deja vacía.** El navegador no habla con este
servicio: habla con el backend, que reenvía. Una petición servidor-a-servidor no
pasa por CORS, así que no hay ningún origen que permitir — y dejarlo vacío
significa que ninguna página web puede llamar a VSV AI.

---

## 3 · Variable en el backend de VSV PRO

En el servicio que **ya existe**, dos variables:

| Variable | Valor |
|---|---|
| `VSV_AI_URL` | `https://vsv-ai-production-XXXX.up.railway.app` |
| `VSV_AI_CLAVE_INTERNA` | el mismo secreto que en VSV AI |

Sin ella el asistente queda apagado: el panel lo avisa y deja la caja de
escritura desactivada. Así se puede desplegar el backend antes que VSV AI sin
romper nada.

**El frontend no se toca.** `config.js` no tiene ninguna dirección del
asistente: todo pasa por `API_BASE_URL`.

---

## 4 · Quién ejecuta el modelo

### Opción A · Groq · gratis, y es la recomendada para empezar

Groq ejecuta modelos **abiertos** —Qwen, Llama, GPT-OSS— en su hardware. No es
un modelo cerrado: son los mismos que se descargan con `ollama pull`.

| | |
|---|---|
| Costo | US$0, sin tarjeta |
| Límite | 14.400 consultas al día |
| Uso estimado de VSV | ~100 al día, cerca del 1% |
| Latencia | ~0,5 s |

```
VSV_AI_PROVEEDOR = groq
GROQ_API_KEY     = gsk_...
VSV_AI_MODELO    = qwen/qwen3.8-27b
```

**Lo que hay que tener claro:** los datos salen de la infraestructura de VSV.
Los RUT y las claves se quitan de toda respuesta de herramienta antes de usarla
(`tools/cliente.py · sin_identificadores`), pero **los nombres de clientes sí salen
hacia Groq**: no hay seudonimización. Con el motor propio (Opción C) no sale nada.

### Opción C · Motor VSV · la IA propia, sin API externa ni GPU

```
VSV_AI_PROVEEDOR = vsv
```

Lo que sabe vive en la base. Para pasarse a este motor, **en este orden**:

1. Aplicar `src/DatabaseThings/migrations/2026-11-04_ia_memoria.sql`. Solo agrega
   cinco tablas; `ROLLBACK_2026-11-04_ia_memoria.sql` las saca.
2. Desplegar **primero el backend y el frontend**, con `VSV_AI_CLAVE_INTERNA` puesta en
   el backend, y **después VSV AI** con la misma clave. Al revés, VSV AI rechaza al backend
   con 403: el panel se ve disponible, porque `/salud` no pide clave, y cada pregunta
   termina en «El asistente no pudo responder». Con Groq todo sigue igual: el motor no se
   usa hasta el paso 4.
3. Cargar la memoria, desde un computador con el repo y la sesión de un administrador
   de la organización dueña. No hace falta nada en la imagen; se puede repetir:

   ```
   cd vsv-ai
   python -m motor.sembrar --ver     # cuánto cargaría
   VSV_API_URL=https://.../api VSV_SESION=<sesión> python -m motor.sembrar
   ```
4. Cambiar `VSV_AI_PROVEEDOR` a `vsv` y reiniciar VSV AI. Para volver atrás, volver a
   poner `groq`: no toca la base.

La imagen no lleva la semilla (`motor/modelo.json`, `base_conocimiento.py`,
`ejemplos.py`): si la base no tiene memoria, el asistente lo dice en vez de responder.
`VSV_AI_SEMILLA=1` usa esos archivos, y es solo para probar en local.

Un modelo nuevo se entrena, se mide y se activa desde **Lo que sé → Modelos**, sin
desplegar. Los indicadores de Previred se actualizan cada mes en **Lo que sé → Base**
(filtro «Por caducar»).

### Opción D · Mixto · el motor, y un modelo de lenguaje propio para lo que no sabe

Decisión de Felipe del 07-11-2026: el motor solo quedó en 36 % a ciegas y entrenarlo
más no lo hace razonar. El mixto deja al motor decidir lo que sabe y le pasa el resto
a un modelo de lenguaje **que corre en una máquina de VSV** (Opción B). Detalle y
reglas en `models/provider.py · _generar_mixto`; pruebas en `tests/test_mixto.py`.

```
VSV_AI_PROVEEDOR       = mixto
VSV_AI_RESPALDO        = ollama          # quién corre el modelo de lenguaje
VSV_AI_MODELO_RESPALDO = qwen2.5:7b      # el que gane la medición
OLLAMA_HOST            = https://gpu.vsv.cl   # el PC de la oficina, por túnel
```

| Pasa al modelo de lenguaje | Se queda en el motor |
|---|---|
| «No sé» del motor | Reglas fijas: claves, inyección, escritura, Renta |
| Un nombre que el motor adivinó («plorf») | Charla, cálculos, enseñar y olvidar |
| Una consulta elegida con seguridad bajo 0,6 | Acciones (siempre con tarjeta) |
| Una respuesta de la base que calza bajo 0,6 | La base que calza bien; todo «Resultado de…» |

- **Las cifras las sigue poniendo el motor.** Si el modelo pide una consulta, se ejecuta
  con la sesión de la persona y la redacta `redactar.py`. Si responde en texto, toda
  cifra tiene que estar en lo que tuvo delante (`security/cifras.py`) o se descarta.
- **El modelo no escribe:** no propone acciones ni aprende.
- **Si el PC está apagado o lento**, después de `VSV_AI_RESPALDO_TIEMPO` (40 s) responde
  el motor. El asistente no se cae: vuelve a ser el de la Opción C. `/salud` lo muestra
  en `respaldo.alcanzable`.
- **Ollama no tiene clave.** Exponerlo a internet sin control es dejar el modelo para
  cualquiera: el túnel tiene que tener acceso restringido (Cloudflare Access o
  Tailscale) para que solo llegue Railway.
- **Groq como respaldo** (`VSV_AI_RESPALDO=groq`) funciona, pero manda las preguntas y
  los nombres de clientes afuera. No se usa sin decisión expresa.
- Para volver atrás: `VSV_AI_PROVEEDOR=vsv`. No toca la base.

### Opción B · GPU propia · cuando el volumen o la privacidad lo justifiquen

Ollama en una máquina con GPU, expuesta con un túnel (Cloudflare Tunnel o
Tailscale):

```
VSV_AI_PROVEEDOR = ollama
OLLAMA_HOST      = https://gpu.vsv.cl
```

| | Inversión | Mensual | A 36 meses |
|---|---|---|---|
| PC en la oficina | ~US$1.100 | ~US$8 | US$1.388 |
| Servidor alquilado | — | ~US$200 | US$7.200 |

Los datos no salen de la oficina y no hay límite de consultas. El costo es la
inversión y depender de la luz y la conexión.

**Cambiar de una a otra son dos variables de entorno.** Por eso conviene empezar
con Groq: es gratis, y si algún día hace falta la GPU, el asistente no se entera
del cambio.

---

## 5 · Verificar

```bash
curl "https://vsv-ai-production-XXXX.up.railway.app/salud?verificar_modelo=1"
```

```json
{
  "servicio": "ok",
  "modelo_alcanzable": true,
  "modelo": "qwen/qwen3.8-27b",
  "modelo_existe": true,
  "proveedor": "groq",
  "api_vsv_configurada": true
}
```

| Qué ves | Qué significa |
|---|---|
| `modelo_alcanzable: false` | falta `GROQ_API_KEY` (o `OLLAMA_HOST` no responde) |
| `modelo_existe: false` | **el modelo fue retirado del catálogo** — ver abajo |
| `api_vsv_configurada: false` | falta `VSV_API_URL` |

`?verificar_modelo=1` es opcional porque hace una llamada de red; sin él el
healthcheck responde en milisegundos, que es lo que Railway necesita.

El healthcheck devuelve 200 aunque el modelo esté caído. Es deliberado: si
devolviera error, Railway reiniciaría en bucle un servicio que está sano —el
modelo vive en otra máquina y reiniciar no lo arregla.

### El catálogo de Groq cambia

Un modelo que funcionaba puede desaparecer, y entonces **todas** las consultas
dan 404 con un mensaje que no explica la causa. Pasó el 02-09-2026 con
`llama-3.3-70b-versatile`.

Si el asistente empieza a fallar de golpe sin haber tocado nada:

```bash
curl -H "Authorization: Bearer $GROQ_API_KEY" https://api.groq.com/openai/v1/models
```

y se cambia `VSV_AI_MODELO` por uno de la lista.

---

## Problemas frecuentes

**Railway despliega el backend de Node en vez de VSV AI**
Falta el Root Directory en `vsv-ai`.

**El panel da error de CORS**
El origen de Vercel no está en `ORIGENES_PERMITIDOS`. Van separados por coma,
sin barra al final.

**Todas las consultas responden «no tienes acceso»**
`VSV_API_URL` mal escrita, o el backend de VSV PRO no acepta el origen. VSV AI
reenvía la sesión del usuario en `x-session-id`; si esa cabecera no llega, la API
responde 401.

**El asistente responde pero sin datos**
El modelo está eligiendo mal la herramienta. Es lo que mide el benchmark: correr
`evaluation/runner.py` con el modelo en uso y mirar la categoría
`seleccion_de_herramienta`.

---

## Antes de dar por cerrado

- [ ] `/salud` responde con `modelo_alcanzable: true`
- [ ] El benchmark se corrió y el modelo elegido no quedó vetado
- [ ] `ORIGENES_PERMITIDOS` tiene el dominio real de Vercel
- [ ] `RAILWAY_ENVIRONMENT=production` (oculta `/docs`)
- [ ] Una consulta real desde VSV PRO devuelve una cifra correcta
- [ ] Un usuario con permisos recortados recibe «no tienes acceso», no un dato

Esa última prueba es la que hay que hacer con una cuenta real de menor
privilegio. El aislamiento lo aplica la API de VSV PRO, pero conviene verlo
funcionando de punta a punta antes de abrirlo al equipo.
