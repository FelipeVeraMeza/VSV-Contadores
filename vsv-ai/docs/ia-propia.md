# IA propia · VSV AI sin API key de nadie

> Evaluación y guía de puesta en marcha · 01-11-2026

## La pregunta

¿Se puede tener VSV AI **dentro de la infraestructura de VSV**, sin depender de
una API key de un proveedor externo (Groq, OpenAI…)?

**Sí, y el código ya está listo.** Lo que falta es una decisión: **en qué
máquina corre el modelo.** Ese es el costo real de la IA propia, no el software.

## Qué necesita una IA propia

| Pieza | Qué es | Hoy (con Groq) | Propia |
|---|---|---|---|
| **Modelo de lenguaje** | El «cerebro» que entiende y redacta | Groq (API key) | Qwen 2.5 abierto en Ollama, llama.cpp o embebido |
| **Voz → texto** | Transcribir lo que se dicta | Whisper en Groq (API key) | faster-whisper propio |
| **Texto → voz** | Leer la respuesta en voz alta | Navegador (ya es propio) | Navegador |
| **Conocimiento y memoria** | Lo aprendido, conversaciones | Base de VSV PRO (ya es propio) | Igual |
| **Herramientas y permisos** | Consultar datos con la sesión del usuario | VSV PRO (ya es propio) | Igual |

Solo **dos piezas** dependen hoy de un tercero, y las dos tienen reemplazo abierto.

## Las tres formas de tenerla en casa

| | **A · Ollama** (recomendada) | **B · Servidor compatible** | **C · Embebido** |
|---|---|---|---|
| Qué es | Un servicio que corre modelos | llama.cpp, vLLM, LM Studio, LocalAI | El modelo dentro del contenedor de VSV AI |
| Variable | `VSV_AI_PROVEEDOR=ollama` | `VSV_AI_PROVEEDOR=local` + `VSV_AI_URL_MODELO` | `VSV_AI_PROVEEDOR=embebido` + `VSV_AI_RUTA_MODELO` |
| Voz | `VSV_AI_URL_VOZ` (speaches) | `VSV_AI_URL_VOZ` | `VSV_AI_VOZ=embebido` (faster-whisper) |
| Operar | Muy fácil: `ollama pull` cambia el modelo | Media | Fácil, pero un solo proceso hace todo |
| GPU | Sí, automática | Sí | Solo CPU en esta imagen |
| Varias preguntas a la vez | Sí | Sí (vLLM, el mejor) | Una a la vez |
| Archivo | `ia-propia/docker-compose.yml` | — | `ia-propia/Dockerfile.embebido` |

Las tres están implementadas y probadas (`tests/test_ia_propia.py`, 25 pruebas
con servidores locales que imitan el contrato real, sin ninguna clave).

## Dónde corre: la decisión que importa

> ⚠️ Las cifras de velocidad y precio de esta tabla son **referenciales**: se
> confirman midiendo con `evaluation/runner.py` en la máquina real y cotizando.

| Opción | Hardware | Velocidad esperada | Costo referencial | Comentario |
|---|---|---|---|---|
| **PC de oficina con GPU** | GPU NVIDIA de 12–16 GB (p. ej. RTX 4060 Ti 16 GB / 3060 12 GB), 32 GB RAM | Respuesta en pocos segundos con un 7B | Compra única de un PC de escritorio con GPU | **Recomendada.** Los datos no salen de la oficina. Necesita UPS y acceso remoto seguro |
| Servidor con GPU en la nube | GPU alquilada 24/7 | Similar | Mensual alto para 5 personas | Solo si no se puede tener equipo propio |
| Solo CPU (servidor actual o VPS) | 8+ núcleos, 16 GB RAM, modelo 3B | Lenta: decenas de segundos | Bajo | Sirve para probar; no para el día a día con un prompt de ~3.700 tokens |
| Railway (donde está hoy VSV AI) | Sin GPU | Muy lenta para 7B | — | No recomendado para el modelo; sí para VSV AI |

### Por qué importa la GPU

VSV AI envía un prompt grande (reglas del negocio, herramientas, lo
aprendido). Un modelo en CPU lee ese prompt lento. Dos cosas lo mitigan, y ya
están hechas:

1. **Lo variable va al final del prompt** (fecha, hora, usuario): el 98 % del
   texto es igual entre preguntas y el servidor reutiliza ese cálculo.
2. **Sin límite de tokens por minuto**: con modelo propio desaparece la espera
   de la capa gratuita de Groq.

## Qué modelo

No se elige por fama: **se elige con el benchmark** que ya existe
(`evaluation/runner.py`, 45 casos reales, veta al que inventa cifras).

Candidatos abiertos para empezar (licencias permisivas, buen español):

| Modelo | Tamaño | Para |
|---|---|---|
| `qwen2.5:7b` | ~4,7 GB | Punto de partida en GPU de 8 GB+ |
| `qwen2.5:14b` | ~9 GB | Si la GPU tiene 16 GB: mejor razonamiento |
| `llama3.1:8b` | ~4,9 GB | Alternativa para comparar |
| `qwen2.5:3b` | ~1,9 GB | Solo CPU o pruebas |

```bash
ollama pull qwen2.5:7b && ollama pull llama3.1:8b
python evaluation/runner.py --modelo qwen2.5:7b --modelo llama3.1:8b
```

## Ponerlo en marcha (opción A)

```bash
cd vsv-ai/ia-propia
VSV_API_URL=https://<backend-vsv-pro>/api docker compose up -d
# con GPU:
VSV_API_URL=... docker compose -f docker-compose.yml -f docker-compose.gpu.yml up -d
curl http://localhost:8000/salud      # → "ia_propia": true
```

Y en el backend de VSV PRO: `VSV_AI_URL=http://<esa-máquina>:8000`.

`/salud` informa `"ia_propia": true` cuando el modelo **y** la voz corren en
casa. Con eso se puede borrar `GROQ_API_KEY`.

## Lo que se gana y lo que cuesta

| Se gana | Cuesta |
|---|---|
| Ningún dato del negocio sale a un proveedor de IA | Comprar y mantener una máquina con GPU |
| Sin API key que pueda vencer, cambiar de precio o ser retirada | Alguien responsable de actualizarla y respaldarla |
| Sin límite de preguntas por minuto | Elegir el modelo con el benchmark (medio día) |
| El modelo no cambia sin que VSV lo decida | Si la máquina se apaga, no hay asistente (el resto de VSV PRO sigue) |

## Lo que no se pudo probar en esta sesión

La red de esta sesión bloquea la descarga de modelos (ollama.com, huggingface.co).
Por eso las pruebas usan servidores locales que **imitan el contrato** de
llama.cpp/Ollama y de Whisper, no un modelo real. Antes de producción:

1. Levantar `docker compose` en la máquina elegida.
2. Correr el benchmark con 2–3 modelos y elegir.
3. Medir la latencia real de una pregunta con herramienta (objetivo: < 10 s p95, RNF-084).
