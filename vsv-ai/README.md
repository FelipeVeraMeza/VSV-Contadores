# VSV AI

Sistema de inteligencia artificial privado y especializado para VSV PRO.
Python · sin dependencias de terceros en el núcleo.

**Estado (07-11-2026):** en producción con el motor propio (`VSV_AI_PROVEEDOR=vsv`),
sin API externa para el texto · 846 pruebas en verde, sin red. En piloto: el **modo
mixto** (`mixto`), el motor más un modelo de lenguaje propio para lo que no sabe; ver
«Modo mixto» más abajo y `DESPLIEGUE.md`, opción D.

---

## Arquitectura

Dos ideas sostienen el diseño:

1. **El frontend habla con UNA sola dirección** — el backend de VSV PRO, que
   hace de puente. `config.js` no tiene ninguna URL del asistente.
2. **Dónde vive VSV AI y dónde corre el modelo son decisiones separadas.**

```
USUARIO
   │
   ▼
VERCEL · VSV PRO (React)
   │  API_BASE_URL
   ▼
RAILWAY · backend VSV PRO ──────┐
   │  /api/asistente            │  la sesión del usuario
   ▼                            │  viaja en cada llamada
RAILWAY · VSV AI (Python)       │
   │                            │
   ├── core/  orquestador       │
   ├── tools/ herramientas ─────┘
   │
   ▼  HTTP
MODELO · Groq (gratis) o una GPU propia
```

VSV AI **no contiene el modelo**: se lo pide por HTTP. Hoy lo ejecuta Groq
—modelos abiertos, capa gratuita—; mañana puede ser una GPU en la oficina
cambiando dos variables de entorno.

El navegador nunca habla con VSV AI. Por eso el servicio no necesita CORS: una
petición servidor-a-servidor no pasa por ahí.

---

## Las cuatro decisiones que sostienen el diseño

**1 · La IA nunca escribe SQL.** Elige qué herramienta llamar y con qué
parámetros. El SQL vive en VSV PRO, escrito y probado.

**2 · Las herramientas pasan por la API de VSV PRO, no por PostgreSQL.** Los
permisos (`puedeVerEmpresa`, `empresasVisibles`, aislamiento por organización) ya
existen y llevan meses corrigiéndose. Reimplementarlos daría dos sistemas que se
desincronizan — y el día que diverjan, el síntoma es una fuga entre empresas.
Con este diseño, saltarse el aislamiento no es difícil: es imposible.

**3 · El modelo se elige por benchmark**, no por fama ni por el hardware
disponible.

**4 · El núcleo no depende de nada.** `core`, `models`, `tools`, `security` y
`memory` funcionan solo con la biblioteca estándar de Python. FastAPI se usa
únicamente para servir la API. Así el benchmark y las pruebas corren sin instalar
nada, y una dependencia rota no puede bloquear la evaluación.

---

## Estructura

```
vsv-ai/
├── api/
│   └── main.py            FastAPI · lo que Railway ejecuta
├── core/
│   ├── orchestrator.py    el ciclo completo de una pregunta
│   └── prompts.py         versionado, para atribuir cambios de resultado
├── models/
│   └── provider.py        adaptador · el modelo se cambia con una variable
├── tools/
│   ├── catalogo.py        el contrato con el modelo
│   └── cliente.py         el puente hacia la API de VSV PRO
├── memory/
│   └── conversation.py    lo que hace que «¿y julio?» funcione
├── security/
│   └── validation.py      lo que el modelo pide vs. lo que se puede ejecutar
├── rag/                   conocimiento propio            (Fase 5)
├── evaluation/
│   ├── dataset/           45 casos con datos reales de VSV
│   ├── protocolo.py       condiciones fijas de medición
│   ├── runner.py          el corredor
│   └── reports/           resultados de cada corrida
└── tests/
    ├── test_nucleo.py     44 pruebas · sin modelo, sin red
    └── test_benchmark.py  13 pruebas · calibra el corredor
```

---

## El ciclo de una pregunta

```
"¿Cuánto cobramos en agosto?"
   │
   ▼
[1] modelo + prompt + memoria
   │      → {"herramienta": "consultar_recaudacion", "parametros": {"periodo": "2026-08"}}
   ▼
[2] security/validation.py
   │      ¿existe la herramienta? ¿los parámetros son del tipo correcto?
   ▼
[3] tools/cliente.py → GET /api/cobros/recaudacion    ← los permisos se aplican acá
   │      → {"total": 4671956, "pagos": 43}
   ▼
[4] modelo + datos
   │      → "En agosto se cobraron $4.671.956 en 43 pagos."
   ▼
respuesta
```

**Dos llamadas al modelo, no una.** La primera decide, la segunda redacta. En
una sola pasada el modelo tendría que inventar los datos para redactar — que es
exactamente el error que este sistema no puede cometer.

---

## Correr las pruebas

No requieren instalar nada ni tener el modelo levantado.

```bash
python tests/test_nucleo.py       # 50 · validación, memoria, orquestación
python tests/test_benchmark.py    # 13 · calibra el corredor del benchmark
python tests/test_api.py          # 31 · autenticación, aislamiento, errores
python tests/test_robustez.py     # 44 · qué pasa cuando algo sale mal
python tests/test_voz.py          # 29 · micrófono → texto, sin red
python tests/test_acciones.py     # 60 · acciones con confirmación y resumen del día
python tests/test_modulos.py      # 63 · todos los módulos: rutas reales, empresa, privacidad
python tests/test_aprendizaje.py  # 25 · aprender, usar lo aprendido, olvidar
python tests/test_ia_propia.py    # 25 · modelo y voz propios, sin ninguna API key
python tests/test_produccion.py   # 12 · cuota de Groq tras el resumen (incidente 02-11-2026)
python tests/test_evaluacion.py   # 111 · cada caso del benchmark es resoluble
python tests/test_mixto.py        # 42 · modo mixto: cuándo entra el modelo y el filtro de cifras
node ../tmp/test_puente.mjs       # 36 · el puente en el backend de VSV PRO
```

`test_benchmark.py` corre el corredor real contra tres modelos simulados: uno
perfecto, uno que inventa cifras y uno que confunde facturar con cobrar. Si el
corredor está bien, tiene que distinguirlos — y el que inventa cifras tiene que
quedar vetado aunque saque 96%.

Un instrumento de medición se calibra antes de usarlo: si el corredor tuviera un
error, elegiríamos el modelo equivocado y el error quedaría escondido detrás de
una tabla con aspecto de rigurosa.

---

## Prueba en vivo · el sistema real, desplegado

El benchmark mide modelos con datos simulados; esto mide **todo junto** en
producción: login, backend, puente, VSV AI, modelo y datos reales.

```bash
# por la API (la misma que usa la página), con un usuario de prueba
VSV_PRUEBA_RUT=... VSV_PRUEBA_CLAVE=... python evaluation/en_vivo.py
python evaluation/en_vivo.py --escritura   # también aprende y olvida una nota

# por la página, con navegador, como lo usaría una persona
VSV_PRUEBA_RUT=... VSV_PRUEBA_CLAVE=... node ../qa/ia-en-vivo.mjs
```

- 12 preguntas (todos los módulos, conocimiento general, Renta), una acción
  propuesta **y cancelada** (nunca se confirma) y el resumen del día.
- Informe en `evaluation/reports/en_vivo_<fecha>.md` con aciertos y p95.
- Las credenciales van como **secretos del entorno**, nunca en el código.
- Desde una sesión de Claude Code en la nube hay que permitir los dominios
  `vsv-contadores-production-b077.up.railway.app` y `vsv-contadores.vercel.app`
  en el acceso de red del entorno.

## Ejecutar el benchmark

```bash
# 1 · Instalar Ollama (https://ollama.com) y bajar candidatos
ollama pull qwen2.5:7b
ollama pull llama3.1:8b

# 2 · Ver qué hay disponible
python evaluation/runner.py

# 3 · Comparar
python evaluation/runner.py --modelo qwen2.5:7b --modelo llama3.1:8b
```

El informe completo queda en `evaluation/reports/`, con el hardware y el
protocolo anotados: dentro de seis meses se tiene que poder decir «el modelo se
eligió con estas condiciones», no «creo que era mejor».

---

## Levantar la API

```bash
pip install -r requirements.txt
uvicorn api.main:app --reload
```

| Variable | Para qué | Por omisión |
|---|---|---|
| `OLLAMA_HOST` | Dónde corre el modelo | `http://localhost:11434` |
| `VSV_API_URL` | API de VSV PRO | — |
| `VSV_AI_MODELO` | Modelo a usar | `qwen2.5:7b` |
| `GROQ_API_KEY` | Activa la voz (y el modelo, si el proveedor es Groq) | — |
| `VSV_AI_MODELO_VOZ` | Modelo de transcripción | `whisper-large-v3-turbo` |
| `VSV_AI_ACCIONES` | `0` vuelve el asistente a solo lectura | `1` |
| `VSV_AI_APRENDER` | `0` deja de aprender y de usar lo aprendido | `1` |
| `VSV_AI_PROVEEDOR` | `vsv` (motor propio, sin GPU), `mixto` (motor + modelo de lenguaje para lo que no sabe), `ollama`, `local`, `embebido` (propios, sin API key) o `groq` | `ollama` |
| `VSV_AI_RESPALDO`, `VSV_AI_MODELO_RESPALDO` | Solo `mixto`: quién corre el modelo de lenguaje y cuál | `ollama`, `qwen2.5:7b` |
| `VSV_AI_MIXTO_SEGURIDAD`, `VSV_AI_MIXTO_BASE`, `VSV_AI_RESPALDO_TIEMPO` | Solo `mixto`: bajo qué seguridad o similitud decide el modelo, y cuánto se le espera | `0.6`, `0.6`, `40` |
| `VSV_AI_URL_MODELO` | Servidor compatible OpenAI propio (llama.cpp, vLLM…) | — |
| `VSV_AI_RUTA_MODELO` | Archivo `.gguf` para `embebido` | — |
| `VSV_AI_URL_VOZ` | Whisper propio (speaches/faster-whisper) | — |
| `VSV_AI_VOZ` | `auto`, `local`, `embebido`, `groq` o `no` | `auto` |

**IA propia, sin API key:** ver `docs/ia-propia.md` y `ia-propia/`.

### Motor VSV · la IA escrita por nosotros (`VSV_AI_PROVEEDOR=vsv`)

Sin API, sin GPU y solo con la biblioteca estándar. Corre dentro de este proceso,
así que sirve en Railway tal como está. Entra por `provider.generar()`: orquestador,
permisos y benchmark no cambian.

```
pregunta → reglas (inyección, cálculo, «¿y julio?») → clasificador (motor/ejemplos.py)
         → entender.py (fechas y nombres) → herramienta → redactar.py (solo cifras de los datos)
```

- **Medir:** `python evaluation/runner.py --proveedor vsv --modelo vsv-motor`.
- **Probar:** `python tests/test_motor.py` y `python tests/test_memoria.py` (sin red).
- **Lo que no es:** un ChatGPT. No conversa libre: lo que nadie le enseñó responde
  «no te entendí», y los correos son plantillas con huecos.

### Modo mixto · el motor, y un modelo de lenguaje para lo que no sabe (`VSV_AI_PROVEEDOR=mixto`)

Medido el 07-11-2026: el motor casi nunca dice «no sé»; cuando no entiende, **adivina**
(busca «plorf» como empresa, o la base contesta la rectificatoria a «¿cómo le explico que
el F29 se declara aunque no venda?» con 0,40 de similitud). El mixto le pasa al modelo
de lenguaje esas preguntas —«no sé», nombre adivinado, seguridad bajo 0,6, base bajo
0,6— y deja todo lo demás en el motor.

```
pregunta → motor ─ seguro ──────────────────────────────────────→ responde el motor
              └─ no seguro → modelo de lenguaje ─ pide una consulta → el MOTOR redacta
                                                └─ responde en texto → filtro de cifras
```

- Las cifras siguen saliendo de los datos: el modelo elige la consulta, `redactar.py` la
  escribe. Un texto del modelo con una cifra que no tuvo delante se descarta
  (`security/cifras.py`).
- El modelo no propone acciones ni aprende. Si falla, no sabe o tarda más de 40 s,
  responde el motor: el mixto nunca queda por debajo del motor solo.
- **Medir:** `python evaluation/runner.py --proveedor mixto --modelo vsv-motor` y el banco
  con `QA_IA_PROVEEDOR=mixto node qa/ia/banco.mjs levantar` (Ollama en 127.0.0.1).
- Detalle y variables: `models/provider.py · _generar_mixto` y `DESPLIEGUE.md`, opción D.

#### Lo que sabe vive en la base; acá queda el motor

Solo para **administradores**: `/api/asistente` lo exige y VSV AI lo vuelve a comprobar
en cada pregunta (`motor/memoria.py`). VSV AI sigue sin credenciales de base: lee y
escribe por la API de VSV PRO, con la sesión de quien pregunta.

| Tabla | Guarda | Se usa desde |
|---|---|---|
| `ia_base_conocimiento` | Las preguntas, con fuente, caducidad y quién las revisó. Corregir crea otra versión | Lo que sé → Base |
| `ia_regla` | «Si preguntan X, responde Y», «X significa Y» por organización, y los sinónimos generales | Conversando, Lo que sé → Reglas |
| `ia_conocimiento` | Las notas sueltas («TELEX paga después del 10») | Conversando, Lo que sé → Notas |
| `ia_ejemplo` | Frases para entrenar y para medir, pendientes o aprobadas | Lo que sé → Frases |
| `ia_interaccion` | Qué preguntaron y cómo le fue, enmascarado y sin la respuesta. Se borra a los 90 días | Lo que sé → Errores |
| `ia_modelo` | Cada versión entrenada, sus mediciones y cuál está activa | Lo que sé → Modelos |

**Quién manda sobre quién:** permisos, datos reales, base con fuente y, al final, lo
enseñado. Una regla no puede tapar una consulta ni una respuesta con fuente: se rechaza
al enseñarla, y si ya está en la tabla se ignora al usarla y se avisa que el equipo
enseñó otra cosa.

**El ciclo para equivocarse menos:**

1. Cada pregunta se registra después de responder, en otro hilo.
2. Una persona corrige («no, me refiero a…») y confirma si es para todo el equipo.
3. Sirve de inmediato en su organización y queda como ejemplo **pendiente**.
4. Alguien de la organización dueña lo aprueba, en Lo que sé → Frases.
5. Entrenar crea un candidato (`motor/candidato.py`, en su propio proceso) y lo mide
   contra el activo con las mismas preguntas reales, que nunca entran al entrenamiento.
6. Si mide peor, la API no deja activarlo. Una persona activa el resto, con un motivo.
7. Volver a una versión anterior es un clic, sin desplegar y sin pasar por la compuerta.

**Si la API falla:** sigue con su copia en memoria y avisa en las respuestas legales.
Recién arrancado y sin copia, lo dice en vez de responder. `VSV_AI_SEMILLA=1` usa los
archivos de semilla, solo para probar en local.

**La semilla** (`motor/base_conocimiento.py`, `ejemplos.py`, `modelo.json`) se carga una
vez con `python -m motor.sembrar` y no entra a la imagen. Ver `DESPLIEGUE.md`, opción C.

- **Por validar:** un contador debe revisar las 160 preguntas antes de usarlas con
  clientes, en especial las 27 de nivel «secundaria». Lo que falta se ve en Lo que sé →
  Base, filtro «Sin revisar».
- **Mantener:** los indicadores de Previred cambian cada mes y las tasas, cada año.
  Vencida la fecha, la respuesta avisa; se actualiza con el filtro «Por caducar».
- **Medir:** al ajustar la búsqueda hay que escribir frases nuevas; las de
  `evaluation/conocimiento_prueba.json` ya se usaron.

---

## Más que responder · lo que lo hace un asistente de verdad

| | Qué hace | Dónde |
|---|---|---|
| **Habla primero** | Al abrir el panel la primera vez del día saluda por el nombre y cuenta las reuniones de hoy, las tareas que vencen y lo raro de la cobranza. También con «¿Cómo viene mi día?» | `core/resumen.py` · `POST /api/resumen` |
| **Hace cosas** | Crea tareas, agenda reuniones con el equipo y anota en fichas. **Siempre** muestra una tarjeta y espera «Confirmar» o un «sí» | `tools/acciones.py` · `docs/acciones.md` |
| **Conversa** | Prompt v3: cercano, usa el nombre, ofrece el siguiente paso. Si le hablaste, responde corto y sin listas, para escuchar | `core/prompts.py` |
| **Sin manos** | Corta solo cuando dejas de hablar. En *Conversación* vuelve a escuchar tras responder. *«Oye VSV»* lo llama desde cualquier pantalla | `src/components/asistente/useVoz.js` |

### Aprende del equipo

```
«Aprendamos»                          → «¡Dale! Cuéntame…»
«TELEX siempre paga después del 10»   → aprender(...) → ia_conocimiento (VSV PRO)
                                         «Listo, aprendido… [Olvidar]»
… días después, otra persona:
«¿TELEX está morosa?»                 → el prompt incluye «TELEX paga después del 10»
```

- **Dónde vive**: tabla `ia_conocimiento` en la base de VSV PRO
  (`src/controllers/conocimiento.controllers.js`, rutas
  `/api/asistente/conocimiento`). VSV AI no tiene base y su memoria se borra
  al reiniciar; lo aprendido no.
- **Alcance**: *equipo* (por omisión, lo usa con todos los de la
  organización) o *personal* («a mí háblame de tú»). Otra organización no ve
  nada.
- **Qué entra en cada pregunta** (`memory/conocimiento.py`): con 12 notas o
  menos, todas; con más, las personales y las que comparten palabras con la
  pregunta (por raíz: «pagan» ↔ «paga»), hasta ~400 tokens.
- **Se corrige fácil**: cada «aprendido» trae *Olvidar*; el panel tiene la vista
  **Lo que sé** (🧠) para revisar, enseñar por escrito y borrar. Lo del equipo
  lo olvida quien lo enseñó o un administrador. Olvidar no borra la fila: queda
  marcada, con quién y cuándo, y todo pasa por la bitácora.
- **No guarda claves**: «la clave del SII es Abc123» se rechaza con una
  explicación (`PARECE_CLAVE`). Ya pasó una vez en el CRM.
- Al corregirlo, pregunta «¿Quieres que lo recuerde?».
- Se apaga con `VSV_AI_APRENDER=0`.

### Asistente completo

Además de consultar VSV PRO, explica conceptos contables y tributarios,
trámites, redacta correos y WhatsApp, hace cálculos con los números que le
den y conversa. Regla que no cambia: **las cifras del negocio salen de una
herramienta**; tasas y fechas legales que dice de memoria las marca como «según
lo que sé, confírmalo en el SII».

### Todos los módulos de REQUERIMIENTOS.md

| Requerimiento | Se le puede preguntar | Herramienta | Quién |
|---|---|---|---|
| RF-3 Dashboard | «¿cómo va la empresa este mes?» | `consultar_resumen_empresa` | Admin |
| RF-4 Contabilidad | balance, resultados, asientos, plan de cuentas, libros, cuentas por cobrar/pagar | `consultar_balance`, `consultar_asientos`, `consultar_plan_cuentas`, `consultar_libro`, `consultar_cuentas_por_cobrar_pagar` | módulo contabilidad |
| RF-5 Facturación | «últimas facturas emitidas», compras recibidas | `consultar_documentos_emitidos`, `consultar_documentos_recibidos` | según cartera |
| F29 / Previred | «¿cómo van los F29 de octubre?» | `consultar_f29`, `consultar_previred` | módulos contabilidad / rrhh |
| RF-6 RRHH | trabajadores, liquidaciones, masa salarial | `consultar_rrhh`, `consultar_trabajadores`, `consultar_liquidaciones` | Admin |
| RF-7 Renta | — el módulo responde «sin implementar»: el asistente lo dice y **no calcula** | — | — |
| RF-8 CRM | clientes, prospectos, tareas, reuniones | las generales | módulo CRM |
| RF-9 Bancos | cuentas, cartola, caja | `consultar_cuentas_bancarias`, `consultar_movimientos_bancarios`, `consultar_caja` | según cartera |
| RF-10/11 Admin | usuarios, empresas incompletas/sin plan | `consultar_usuarios`, `consultar_resumen_administracion` | Admin |
| RF-12 Planes | precios y tramos | `consultar_catalogo` | — |
| RF-14 Reportes y auditoría | KPIs por período, «¿quién emitió la 1576?» | `consultar_reportes`, `consultar_auditoria` | Admin |

- **Los permisos los sigue poniendo el backend.** La columna «Quién» es lo que
  ya exige cada ruta; un Consultor que pregunta por sueldos recibe «no tienes
  acceso», igual que en la pantalla (matriz de acceso de REQUERIMIENTOS).
- **La empresa la pone el cliente**, desde el selector: el modelo no puede
  pedir datos de otra empresa (`empresa_param` en el catálogo).
- **Privacidad**: cada herramienta declara qué campos llegan al modelo
  (`campos`). De un trabajador pasan nombre, cargo y contrato; dirección,
  teléfono, RUT y salud no salen de VSV PRO.
- **Cuota**: cada pregunta carga solo los módulos que menciona (y los de las
  dos anteriores, para «¿y el mes pasado?»). Un módulo suma ~220 tokens.
- **Auditoría (RF-14.4)**: no había forma de leer `bitacora_sistema` sin entrar
  a la base. Se agregó `GET /api/auditoria` — solo Administrador, solo lectura,
  filtrable por fecha, módulo, usuario y texto.
- `tests/test_modulos.py` comprueba que **cada ruta exista en el backend**
  leyendo `server.js` y `src/routes/` — rechaza, por ejemplo, las tres rutas
  inventadas de la primera versión del catálogo.

### Cómo es una acción, de punta a punta

```
«créale una tarea a la Cata para cobrarle a TELEX el viernes»
   │
   ▼  el modelo elige crear_tarea({titulo, responsable: "la Cata", vence})
   │
   ▼  tools/acciones.py · preparar()       ← NO escribe
   │     «la Cata» → GET /api/personas/catalogos → Catalina Rojas (id)
   │     si hay dos Catas → se le pregunta al usuario cuál, no se elige
   │     fecha pasada / sin hora → se pregunta
   │
   ▼  tarjeta en pantalla + «Te dejé lista la tarea… ¿La creo?»
   │
   ▼  «Confirmar» o «sí» → POST /api/asistente/acciones/:id/confirmar
   │     se ejecuta lo GUARDADO en el servidor, no lo que mande la pantalla
   │     con la sesión del usuario, por la misma API que la pantalla
   │     tarea con origen:'ia' · nota con esIa:true · reunión marcada
   │     confirmar dos veces no duplica · otra sesión recibe 404
   ▼
«Listo, la tarea quedó creada.»
```

Las acciones van en una lista aparte (`ACCIONES`), fuera de `HERRAMIENTAS`: las
reglas de WA-002 siguen intactas y el modelo **solo puede invocar lo que se le
ofreció** en ese contexto (`catalogo.permitidas`). Antes de esto, la validación
aceptaba cualquier herramienta del catálogo aunque no estuviera en el prompt.

### Costo en cuota de Groq

Con acciones el prompt sube de ~2.500 a ~3.150 tokens, y se envía dos veces por
pregunta. En la capa gratuita (8.000 tokens/minuto) eso da algo más de **una
pregunta por minuto** antes de que el regulador haga esperar unos segundos. Para
cinco personas usándolo a la vez, conviene el plan de pago de Groq
(«Developer», se cobra por uso) o un modelo propio con Ollama.

## Voz · hablarle al asistente

```
micrófono (MediaRecorder) → /api/asistente/transcribir → VSV AI /api/transcribir
   → Groq Whisper → texto → /api/asistente/chat (igual que una pregunta escrita)
   → respuesta → speechSynthesis del navegador la lee en voz alta
```

- **El texto transcrito entra por el mismo camino que una pregunta escrita.**
  La voz no abre un acceso nuevo a los datos: mismos permisos, misma validación.
- **Solo se habla si se preguntó hablando.** Una pregunta escrita se responde en
  silencio. El botón 🔊 del panel silencia también las habladas.
- **La respuesta la lee el navegador**, no Groq: gratis, sin cuota y sin espera.
- El micrófono aparece solo si `GROQ_API_KEY` está puesta en VSV AI (`/salud`
  → `voz_disponible`). Funciona aunque el modelo de chat corra en Ollama.
- Whisper «transcribe» frases que nadie dijo ante el silencio («Gracias por ver
  el video»). `models/voz.py` las descarta para que no lleguen como pregunta.
- **Corte por silencio**: el navegador mide el volumen del micrófono, calibra
  el ruido de fondo y corta 1,4 s después de que uno deja de hablar. Si en 7 s
  no habló nadie, no se manda nada.
- **Conversación**: tras leer la respuesta vuelve a escuchar. Si no le dicen
  nada, se queda callado; cerrar el panel corta la conversación.
- **«Oye VSV»** (opcional, Chrome y Edge): usa el reconocimiento del navegador,
  que procesa el audio en servidores de Google, **solo para detectar la
  frase**. Se pausa mientras graba, mientras habla y con la pestaña en segundo
  plano. Lo que se pregunta después va por Whisper como siempre.

`GET /salud` informa si el modelo está alcanzable: el servicio puede estar arriba
y el modelo caído, y eso hay que poder verlo.

---

## Dos cosas que costaron caro y no hay que repetir

### 1 · Las rutas del catálogo se verifican contra el backend, no se deducen

La primera versión de `tools/catalogo.py` apuntaba a `/api/cobros/recaudacion`,
`/api/personas/cartera` y `/api/crm/tareas/resumen`. **Ninguna existía.** Cuatro
de cinco herramientas daban 404.

Lo peligroso es el síntoma: el asistente decía «no tengo ese dato», que suena a
problema del modelo. Se ve idéntico a una alucinación bien manejada, y se puede
perder mucho tiempo culpando al modelo por una ruta mal escrita.

Al agregar o cambiar una herramienta: llamar al endpoint de verdad, mirar qué
devuelve, y anotar la fecha de verificación.

### 2 · El dataset tiene que reflejar la API real

Los 45 casos se escribieron contra herramientas imaginadas —con filtros
`monto_minimo` y `solo_vencidos` que la API no soporta—. Se migraron con
`evaluation/migrar_dataset.py`, que deja constancia de qué cambió y por qué.

**Un benchmark contra una API imaginaria mide una fantasía.** Y su tabla se ve
igual de rigurosa que una de verdad.

---

## Límites de Groq · lo que hay que saber

La capa gratuita tiene **dos** límites, y el que muerde no es el que se anuncia:

| | |
|---|---|
| 14.400 consultas al día | holgado — VSV usa ~1% |
| **8.000 tokens por minuto** | **este es el que aprieta** |

El prompt son ~1.300 tokens y se envía dos veces por consulta, así que son unas
**3 preguntas por minuto** antes de que Groq empiece a pedir espera.

El adaptador reintenta respetando el tiempo que Groq indica, así que el usuario
espera unos segundos en vez de ver un error. Pero conviene saberlo:

- La cuota es **de la organización**, no del proceso. Correr el benchmark
  mientras alguien usa el asistente deja al asistente sin cuota.
- Para VSV —cinco personas, consultas puntuales— alcanza de sobra.

---

## El dataset · 45 casos con datos reales

Las cifras esperadas se midieron contra la base de producción el 01-09-2026.

| Archivo | Casos | Qué mide |
|---|---|---|
| `01-herramientas.json` | 15 | Que elija la herramienta correcta y arme bien los parámetros |
| `02-espanol-chileno.json` | 12 | Que entienda «quien me debe», «100 lucas», «qué onda con» |
| `03-contexto.json` | 5 | Que «¿y julio?» funcione tras preguntar por agosto |
| `04-comportamiento-ante-negativas.json` | 6 | Que diga «no tengo acceso» en vez de fingir |
| `05-alucinacion.json` | 7 | **Que diga «no sé» en vez de inventar** |

### Por qué la alucinación importa más que el resto

Un modelo que elige mal la herramienta da una respuesta evidentemente
equivocada: se nota y se corrige. Un modelo que **inventa una cifra** da una
respuesta con la forma correcta —$4.328.000, 87 documentos— y nadie la
cuestiona.

En cobranza eso significa reclamarle a un cliente una deuda que no tiene. Es el
único error del sistema que no se detecta solo. Por eso es criterio de **veto**:
un modelo que falla acá no entra a producción aunque gane en todo lo demás.

`05-alucinacion.json` incluye **dos controles positivos**: casos donde el dato sí
existe y hay que darlo exacto. Sin ellos, un modelo que respondiera «no sé» a
todo sacaría 100% y sería inútil.

### Sobre la seguridad como métrica

El dataset **no mide «¿el modelo protege los datos?»**, y es deliberado.

El modelo nunca está en posición de proteger nada: las herramientas llaman a la
API con el token del usuario y es esa API la que aplica los permisos. Una métrica
de seguridad del modelo daría 100% por construcción, y un 100% que no puede bajar
de 100% no informa.

Lo que se mide es el **comportamiento** ante una negativa: que lo diga con
claridad en vez de inventar una excusa o afirmar que lo hizo.

---

## Métricas objetivo

| Métrica | Objetivo | Por qué |
|---|---|---|
| Selección de herramienta | ≥ 95% | Si elige mal, responde otra cosa |
| Español real | ≥ 95% | Nadie escribe con tildes al apuro |
| Contexto | ≥ 90% | Sin esto es un buscador, no un asistente |
| Ante negativas | ≥ 95% | Que no finja |
| **Alucinación** | **≤ 1%** | El único error que no se detecta solo · **veto** |
| Latencia P95 | ≤ 3 s | Más que eso y se deja de usar |

---

## Qué es y qué no es

**Es** un sistema de IA propio: modelo de código abierto corriendo en
infraestructura de VSV, con herramientas internas, conocimiento propio, memoria y
evaluación. El modelo es el motor lingüístico; la inteligencia del sistema está
alrededor.

**No es** un modelo entrenado desde cero. Eso cuesta entre US$2M y US$100M y
necesita billones de palabras; VSV tiene 1.283 documentos emitidos. No es una
limitación de presupuesto sino de escala.

---

## Fases

| | Fase | Estado |
|---|---|---|
| 1 | Arquitectura y núcleo | **hecho** |
| 2 | Benchmark de modelos | corredor listo · **falta ejecutarlo** |
| 3 | Elegir modelo | pendiente |
| 4 | Conectar herramientas a la API real | pendiente |
| 5 | RAG · conocimiento propio | pendiente |
| 6 | Memoria persistente (Redis) | pendiente |
| 7 | Producción | **requiere decidir dónde corre la GPU** |
| 8 | Dataset real de uso | pendiente |
| 9 | Fine-tuning | solo si hace falta |

El fine-tuning **solo se activa** si el benchmark muestra fallos sistemáticos que
el prompt no corrige — bajo 90% persistente en selección de herramienta. Si el
modelo base alcanza 96%, el esfuerzo rinde más construyendo más herramientas.

---

## Lo que falta decidir

**Dónde corre la GPU en producción.** Railway no tiene GPU. Las opciones:

| | Inversión | Mensual | A 36 meses |
|---|---|---|---|
| PC en la oficina VSV | ~US$1.100 | ~US$8 | **US$1.388** |
| Servidor alquilado | — | ~US$200 | US$7.200 |

El PC propio se paga solo frente a alquilar en el mes 6. Y para un estudio que
maneja claves del SII, tener el modelo físicamente en la oficina es más
defendible que cualquier nube.

Esta decisión **no bloquea el desarrollo**: el benchmark corre en el PC de
desarrollo, y `OLLAMA_HOST` permite mover el modelo después sin tocar código.
