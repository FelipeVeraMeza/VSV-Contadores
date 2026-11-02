# =============================================================================
# ADAPTADOR DE MODELO · el punto que hace intercambiable todo lo demás
# -----------------------------------------------------------------------------
# Todo el sistema llama a `generar(...)`. Qué modelo hay detrás lo decide una
# variable de entorno. Eso permite tres cosas que de otro modo serían reescribir
# el proyecto:
#
#   · ejecutar el benchmark sobre varios candidatos sin tocar nada más
#   · cambiar de modelo cuando salga uno mejor
#   · mover el modelo a un servidor con GPU cambiando solo OLLAMA_HOST
#
# Ese último punto es el que sostiene la arquitectura acordada: VSV AI corre en
# Railway, el modelo corre donde haya GPU, y se hablan por HTTP. El servicio no
# sabe ni le importa si el modelo está en la misma máquina o en otra ciudad.
#
# NO se elige el modelo acá. Se elige con el benchmark (evaluation/), que es el
# punto del proyecto: la decisión sale de una tabla comparativa, no de la fama
# de un modelo ni del hardware que había a mano.
# =============================================================================
from __future__ import annotations

import json
import os
import re
import time
import threading
import urllib.error
import urllib.request
from collections import deque
from dataclasses import dataclass

TIEMPO_LIMITE_S = 180  # Un modelo cargando en frío puede tardar bastante.


@dataclass
class Respuesta:
    """Forma única de salida, venga del proveedor que venga."""
    texto: str
    ms: int
    tokens_entrada: int | None = None
    tokens_salida: int | None = None
    modelo: str = ""


def _host_ollama(host: str | None = None) -> str:
    return (host or os.environ.get("OLLAMA_HOST") or "http://localhost:11434").rstrip("/")


def _post_json(url: str, cuerpo: dict, tiempo_limite: int = TIEMPO_LIMITE_S) -> dict:
    datos = json.dumps(cuerpo).encode("utf-8")
    peticion = urllib.request.Request(
        url, data=datos, headers={"Content-Type": "application/json"}, method="POST"
    )
    with urllib.request.urlopen(peticion, timeout=tiempo_limite) as r:
        return json.loads(r.read().decode("utf-8"))


def _generar_ollama(*, sistema: str, mensajes: list[dict], modelo: str,
                    temperatura: float = 0.1, max_tokens: int = 512,
                    host: str | None = None) -> Respuesta:
    """Se habla con la API HTTP y no con una librería: así el modelo puede correr
    en otra máquina —un servidor con GPU— cambiando solo la URL."""
    inicio = time.monotonic()
    datos = _post_json(
        f"{_host_ollama(host)}/api/chat",
        {
            "model": modelo,
            "messages": [{"role": "system", "content": sistema}, *mensajes],
            "stream": False,
            "options": {
                # Temperatura baja a propósito: acá no se quiere creatividad, se
                # quiere que elija SIEMPRE la misma herramienta para la misma
                # pregunta. Un asistente que un día elige una cosa y al otro día
                # otra no es confiable, y el benchmark dejaría de ser
                # reproducible.
                "temperature": temperatura,
                "num_predict": max_tokens,
                # CONTEXTO · sin esto Ollama usa su valor por omisión (2.048 o
                # 4.096 tokens según la versión) y CORTA EN SILENCIO el prompt de
                # VSV AI (~4.000 tokens): se pierden las reglas del principio y
                # el modelo responde cualquier cosa sin dar error.
                "num_ctx": int(os.environ.get("VSV_AI_CONTEXTO", "8192")),
            },
        },
    )
    return Respuesta(
        texto=(datos.get("message") or {}).get("content", ""),
        ms=int((time.monotonic() - inicio) * 1000),
        tokens_entrada=datos.get("prompt_eval_count"),
        tokens_salida=datos.get("eval_count"),
        modelo=modelo,
    )


# ---------------------------------------------------------------------------
# GROQ · los mismos modelos abiertos, en la máquina de otro
# ---------------------------------------------------------------------------
# Groq no tiene modelo propio: ejecuta Llama, Qwen y Mistral —los mismos que se
# descargan con `ollama pull`— en su hardware. Eso es lo que lo distingue de
# usar un modelo cerrado:
#
#   · el modelo es abierto y el día que haya GPU propia, corre igual
#   · cambiar de proveedor es cambiar una variable, no reescribir el sistema
#   · no hay nada que quede atado a Groq
#
# La capa gratuita da 14.400 consultas al día. VSV, con cinco personas
# preguntando unas veinte veces cada una, usa alrededor del 1%.
#
# ⚠️ LO QUE SÍ CAMBIA: los datos salen de la infraestructura de VSV. Mientras se
# use un proveedor externo hay que seudonimizar los nombres de empresa antes de
# enviarlos —para eso existe tools/anonimizar.py—. Con el modelo corriendo en
# casa esa capa se desactiva.
GROQ_REINTENTOS = 4
ESPERA_MAXIMA_S = 30.0


# ---------------------------------------------------------------------------
# REGULADOR DE CUOTA · esperar ANTES de chocar, no reintentar después
# ---------------------------------------------------------------------------
# La capa gratuita de Groq limita TOKENS POR MINUTO (8.000), y ese es el límite
# que muerde: el de 14.400 consultas al día sobra. Con el prompt v2 (~2.400
# tokens de entrada) y dos llamadas por pregunta, la cuota de un minuto entero
# alcanza para menos de dos preguntas.
#
# POR QUÉ NO BASTA CON REINTENTAR
# El reintento de más abajo es reactivo: manda, recibe 429, espera lo que Groq
# indique y vuelve a mandar. Funciona para un pico ocasional de dos personas
# preguntando a la vez. NO funciona para una carga sostenida —el benchmark—:
# cada intento vuelve a pedir el mismo gasto contra una cuota que sigue llena,
# los cuatro reintentos se agotan y el caso se registra como fallo del MODELO.
#
# Fue exactamente lo que pasó el 02-09-2026: el informe le puso 2,2% de acierto
# a qwen/qwen3.8-27b. El modelo estaba bien —responde el JSON correcto en 594 ms
# cuando tiene cuota—; lo que falló fue el instrumento. Un benchmark que castiga
# al modelo por un límite del proveedor mide la cuota, no el modelo.
#
# CÓMO FUNCIONA
# Se lleva el gasto real de los últimos 60 segundos. Antes de mandar se RESERVA
# lo que la petición va a costar; si no cabe, se espera a que la ventana corra
# lo suficiente. Al volver la respuesta, la reserva se corrige con el gasto
# real —que suele ser bastante menor, porque se reserva el máximo de salida y
# el modelo casi siempre contesta con menos—.
LIMITE_TOKENS_POR_MINUTO = int(os.environ.get("GROQ_TOKENS_POR_MINUTO", "8000"))
VENTANA_S = 60.0

# No se apura el límite hasta el borde: el contador de Groq y el de acá no
# arrancan en el mismo instante, y sin margen se pierde la carrera por poco.
MARGEN = 0.90

# Cuánto se admite esperar por una sola petición. Más que esto y algo está mal
# —otro proceso comiéndose la cuota—; conviene fallar diciéndolo.
ESPERA_MAXIMA_CUOTA_S = 90.0

# El prompt es español con tildes: medido contra el uso real que informa Groq
# dan ~3,5 caracteres por token. Se redondea a la baja para no subestimar.
CARACTERES_POR_TOKEN = 3.5

_gasto: "deque[list]" = deque()   # [momento, tokens] · mutable para corregirlo
_candado = threading.Lock()


def _purgar(ahora: float) -> None:
    while _gasto and ahora - _gasto[0][0] >= VENTANA_S:
        _gasto.popleft()


def _estimar_tokens(sistema: str, mensajes: list[dict], max_tokens: int) -> int:
    """Lo que la petición va a costar. Groq cuenta el prompt MÁS el máximo de
    salida pedido —su propio mensaje de error dice «Used 7209, Requested 1508»—,
    así que se reserva igual."""
    caracteres = len(sistema) + sum(len(str(m.get("content", ""))) for m in mensajes)
    return int(caracteres / CARACTERES_POR_TOKEN) + max_tokens


def _reservar_cuota(tokens: int) -> list:
    """Espera hasta que quepan `tokens` en la ventana y anota la reserva."""
    if LIMITE_TOKENS_POR_MINUTO <= 0:
        return [time.monotonic(), 0]        # regulador desactivado

    limite = LIMITE_TOKENS_POR_MINUTO * MARGEN
    espera_total = 0.0

    while True:
        with _candado:
            ahora = time.monotonic()
            _purgar(ahora)
            usado = sum(g[1] for g in _gasto)

            # Una sola petición más grande que el límite no cabe nunca. Se deja
            # pasar con la ventana vacía: que la rechace Groq diciendo por qué,
            # en vez de esperar para siempre acá.
            if usado + tokens <= limite or not _gasto:
                reserva = [ahora, tokens]
                _gasto.append(reserva)
                return reserva

            # Cuánto falta para que el gasto más viejo salga de la ventana.
            espera = max(0.05, VENTANA_S - (ahora - _gasto[0][0]) + 0.05)

        if espera_total + espera > ESPERA_MAXIMA_CUOTA_S:
            raise RuntimeError(
                f"Groq: la cuota de {LIMITE_TOKENS_POR_MINUTO} tokens/minuto sigue "
                f"llena tras esperar {int(espera_total)}s. ¿Hay otro proceso usando "
                f"la misma clave?"
            )
        time.sleep(espera)
        espera_total += espera


def _corregir_reserva(reserva: list, tokens_reales: int) -> None:
    """La reserva era el peor caso; el gasto real casi siempre es menor. Sin
    esta corrección se desperdiciaría la mayor parte de la cuota."""
    if tokens_reales > 0:
        with _candado:
            reserva[1] = tokens_reales


def cuota_disponible() -> int:
    """Tokens libres en la ventana. Sirve para informar, no para decidir."""
    with _candado:
        _purgar(time.monotonic())
        return max(0, int(LIMITE_TOKENS_POR_MINUTO * MARGEN) - sum(g[1] for g in _gasto))


def _espera_sugerida(cuerpo: str, cabeceras) -> float:
    """Cuánto esperar tras un 429.

    Groq dice el tiempo exacto en el mensaje («try again in 1.5675s») y también
    en la cabecera `retry-after`. Se usa ese dato en vez de una espera fija:
    esperar de más desperdicia tiempo y esperar de menos vuelve a fallar.
    """
    coincidencia = re.search(r"try again in ([\d.]+)s", cuerpo)
    if coincidencia:
        try:
            return min(float(coincidencia.group(1)) + 0.3, ESPERA_MAXIMA_S)
        except ValueError:
            pass
    try:
        return min(float(cabeceras.get("retry-after") or 0) or 2.0, ESPERA_MAXIMA_S)
    except (TypeError, ValueError):
        return 2.0


def _generar_groq(*, sistema: str, mensajes: list[dict], modelo: str,
                  temperatura: float = 0.1, max_tokens: int = 512) -> Respuesta:
    clave = os.environ.get("GROQ_API_KEY")
    if not clave:
        raise RuntimeError("Falta GROQ_API_KEY.")

    # Se pide cuota ANTES de arrancar el cronómetro. Si se midiera desde antes,
    # la espera del regulador se contaría como latencia del modelo y el P95
    # —una de las métricas objetivo— mediría la cuota de Groq en vez del modelo.
    reserva = _reservar_cuota(_estimar_tokens(sistema, mensajes, max_tokens))

    inicio = time.monotonic()
    datos = json.dumps({
        "model": modelo,
        "messages": [{"role": "system", "content": sistema}, *mensajes],
        "temperature": temperatura,
        "max_tokens": max_tokens,
        "stream": False,
    }).encode("utf-8")

    def construir():
        return urllib.request.Request(
            "https://api.groq.com/openai/v1/chat/completions",
            data=datos,
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {clave}",
                # Sin User-Agent, urllib manda "Python-urllib/3.x" y Cloudflare
                # responde 403 código 1010 antes de que la petición llegue a
                # Groq. El síntoma parece un problema de clave y no lo es.
                "User-Agent": "vsv-ai/0.1",
                "Accept": "application/json",
            },
            method="POST",
        )

    # La capa gratuita limita TOKENS POR MINUTO (8.000), no solo consultas al
    # día. Un pico de uso lo agota en segundos, pero Groq dice exactamente
    # cuánto esperar —normalmente 1 a 10 s— y después atiende con normalidad.
    #
    # Sin este reintento, dos personas preguntando a la vez verían un error
    # cuando lo único que hacía falta era esperar un segundo.
    for intento in range(GROQ_REINTENTOS):
        try:
            with urllib.request.urlopen(construir(), timeout=TIEMPO_LIMITE_S) as r:
                respuesta = json.loads(r.read().decode("utf-8"))
            break
        except urllib.error.HTTPError as e:
            cuerpo = e.read().decode("utf-8", errors="replace")
            if e.code == 429 and intento < GROQ_REINTENTOS - 1:
                time.sleep(_espera_sugerida(cuerpo, e.headers))
                continue
            if e.code == 429:
                raise RuntimeError(
                    f"Groq: se alcanzó el límite de uso. {cuerpo[:200]}"
                ) from e
            if e.code == 401:
                raise RuntimeError("Groq: la clave no es válida.") from e
            raise RuntimeError(f"Groq respondió {e.code}: {cuerpo[:300]}") from e

    eleccion = (respuesta.get("choices") or [{}])[0]
    uso = respuesta.get("usage") or {}

    # La reserva era el peor caso (máximo de salida). El gasto real suele ser
    # mucho menor —18 tokens de salida contra 512 reservados en una llamada de
    # herramienta— y devolver esa diferencia a la ventana casi triplica cuántas
    # preguntas caben en un minuto.
    _corregir_reserva(reserva, uso.get("total_tokens") or 0)

    return Respuesta(
        texto=(eleccion.get("message") or {}).get("content", ""),
        ms=int((time.monotonic() - inicio) * 1000),
        tokens_entrada=uso.get("prompt_tokens"),
        tokens_salida=uso.get("completion_tokens"),
        modelo=modelo,
    )


# ---------------------------------------------------------------------------
# IA PROPIA · sin API key de nadie (01-11-2026)
# ---------------------------------------------------------------------------
# Tres formas de tener el modelo en casa. Ninguna necesita clave ni manda datos
# fuera de la infraestructura de VSV:
#
#   ollama    → un servidor Ollama (ya existía). El más fácil de operar.
#   local     → CUALQUIER servidor compatible con la API de OpenAI corriendo
#               en casa: llama.cpp (llama-server), vLLM, LM Studio, LocalAI,
#               o el propio Ollama en /v1. Se apunta con VSV_AI_URL_MODELO.
#   embebido  → el modelo DENTRO de este proceso, con llama-cpp-python y un
#               archivo .gguf (VSV_AI_RUTA_MODELO). Sin servidor aparte: es la
#               opción «todo en el sistema». Pide más RAM al contenedor.
#
# Groq queda como opción, no como requisito.
def _url_local() -> str:
    return (os.environ.get("VSV_AI_URL_MODELO") or "http://localhost:8080/v1").rstrip("/")


def _generar_local(*, sistema: str, mensajes: list[dict], modelo: str,
                   temperatura: float = 0.1, max_tokens: int = 512) -> Respuesta:
    inicio = time.monotonic()
    cabeceras = {"Content-Type": "application/json", "User-Agent": "vsv-ai/0.1"}
    # Algunos servidores (vLLM, LocalAI) se pueden proteger con una clave
    # PROPIA. Es opcional y es de VSV, no de un proveedor externo.
    if os.environ.get("VSV_AI_CLAVE_MODELO"):
        cabeceras["Authorization"] = f"Bearer {os.environ['VSV_AI_CLAVE_MODELO']}"
    peticion = urllib.request.Request(
        f"{_url_local()}/chat/completions",
        data=json.dumps({
            "model": modelo,
            "messages": [{"role": "system", "content": sistema}, *mensajes],
            "temperature": temperatura,
            "max_tokens": max_tokens,
            "stream": False,
        }).encode("utf-8"),
        headers=cabeceras, method="POST",
    )
    with urllib.request.urlopen(peticion, timeout=TIEMPO_LIMITE_S) as r:
        datos = json.loads(r.read().decode("utf-8"))
    uso = datos.get("usage") or {}
    return Respuesta(
        texto=((datos.get("choices") or [{}])[0].get("message") or {}).get("content", ""),
        ms=int((time.monotonic() - inicio) * 1000),
        tokens_entrada=uso.get("prompt_tokens"), tokens_salida=uso.get("completion_tokens"),
        modelo=modelo,
    )


_EMBEBIDO: dict = {}
_EMBEBIDO_CANDADO = threading.Lock()


def _modelo_embebido():
    """Se carga UNA vez por proceso: cargar un .gguf de 4 GB en cada pregunta
    sería inutilizable. El candado evita que dos preguntas simultáneas al
    arrancar lo carguen dos veces y dupliquen la RAM."""
    with _EMBEBIDO_CANDADO:
        if "llm" not in _EMBEBIDO:
            ruta = os.environ.get("VSV_AI_RUTA_MODELO")
            if not ruta or not os.path.exists(ruta):
                raise RuntimeError("Falta el archivo del modelo (VSV_AI_RUTA_MODELO).")
            from llama_cpp import Llama  # opcional: solo si se usa «embebido»
            _EMBEBIDO["llm"] = Llama(
                model_path=ruta,
                n_ctx=int(os.environ.get("VSV_AI_CONTEXTO", "8192")),
                n_threads=int(os.environ.get("VSV_AI_HILOS", str(os.cpu_count() or 4))),
                verbose=False,
            )
        return _EMBEBIDO["llm"]


def _generar_embebido(*, sistema: str, mensajes: list[dict], modelo: str,
                      temperatura: float = 0.1, max_tokens: int = 512) -> Respuesta:
    inicio = time.monotonic()
    llm = _modelo_embebido()
    # Una pregunta a la vez sobre el mismo modelo: llama.cpp no es reentrante.
    with _EMBEBIDO_CANDADO:
        datos = llm.create_chat_completion(
            messages=[{"role": "system", "content": sistema}, *mensajes],
            temperature=temperatura, max_tokens=max_tokens,
        )
    uso = datos.get("usage") or {}
    return Respuesta(
        texto=((datos.get("choices") or [{}])[0].get("message") or {}).get("content", ""),
        ms=int((time.monotonic() - inicio) * 1000),
        tokens_entrada=uso.get("prompt_tokens"), tokens_salida=uso.get("completion_tokens"),
        modelo=modelo or os.path.basename(os.environ.get("VSV_AI_RUTA_MODELO", "")),
    )


def embebido_instalado() -> bool:
    try:
        import importlib.util
        return importlib.util.find_spec("llama_cpp") is not None
    except Exception:
        return False


PROVEEDORES = {"ollama", "groq", "local", "embebido"}
PROPIOS = {"ollama", "local", "embebido"}   # sin API key de terceros


# ---------------------------------------------------------------------------
# RESPALDO · el modelo propio se apaga y el asistente sigue (02-11-2026)
# ---------------------------------------------------------------------------
# Para la transición a la IA propia: si el modelo de la oficina no responde (el
# PC se apagó, se cortó internet), la pregunta se reintenta en Groq.
#   VSV_AI_RESPALDO=groq   VSV_AI_MODELO_RESPALDO=<modelo de Groq>
# Solo se usa ante fallas de CONEXIÓN o del servidor propio, nunca para
# esquivar un error de la petición. Sin estas variables no hay respaldo: el
# modelo propio es el único y ningún dato sale de VSV.
def _respaldo() -> tuple[str, str] | None:
    proveedor = os.environ.get("VSV_AI_RESPALDO", "").strip()
    modelo = os.environ.get("VSV_AI_MODELO_RESPALDO", "").strip()
    if proveedor in PROVEEDORES and modelo:
        return proveedor, modelo
    return None


def generar(*, modelo: str, sistema: str, mensajes: list[dict],
            proveedor: str = "ollama", temperatura: float = 0.1,
            max_tokens: int = 512, host: str | None = None) -> Respuesta:
    respaldo = _respaldo()
    try:
        return _generar_directo(modelo=modelo, sistema=sistema, mensajes=mensajes, proveedor=proveedor,
                                temperatura=temperatura, max_tokens=max_tokens, host=host)
    except (urllib.error.URLError, OSError, TimeoutError, ConnectionError) as e:
        # Un 4xx es un problema de la PETICIÓN: en el respaldo fallaría igual y
        # escondería el error real. Solo conexión caída o 5xx van al respaldo.
        es_4xx = isinstance(e, urllib.error.HTTPError) and e.code < 500
        if not respaldo or respaldo[0] == proveedor or es_4xx:
            raise
        import logging
        logging.getLogger("vsv-ai.modelo").warning(
            "El modelo propio (%s) no respondió (%s: %s). Se usa el respaldo %s/%s.",
            proveedor, type(e).__name__, e, *respaldo)
        r = _generar_directo(modelo=respaldo[1], sistema=sistema, mensajes=mensajes,
                             proveedor=respaldo[0], temperatura=temperatura, max_tokens=max_tokens)
        r.modelo = f"{r.modelo} (respaldo)"
        return r


def _generar_directo(*, modelo: str, sistema: str, mensajes: list[dict],
                     proveedor: str = "ollama", temperatura: float = 0.1,
                     max_tokens: int = 512, host: str | None = None) -> Respuesta:
    """Punto único de entrada.

    temperatura y max_tokens vienen del protocolo del benchmark: TODOS los
    modelos tienen que recibir las mismas condiciones o la comparación no vale.
    """
    # En «embebido» el modelo ES el archivo .gguf: el nombre es opcional.
    if not modelo and proveedor != "embebido":
        raise ValueError("Falta indicar el modelo.")
    if proveedor not in PROVEEDORES:
        raise ValueError(
            f"Proveedor '{proveedor}' desconocido. Disponibles: {', '.join(sorted(PROVEEDORES))}."
        )
    if proveedor == "groq":
        return _generar_groq(sistema=sistema, mensajes=mensajes, modelo=modelo,
                             temperatura=temperatura, max_tokens=max_tokens)
    if proveedor == "local":
        return _generar_local(sistema=sistema, mensajes=mensajes, modelo=modelo,
                              temperatura=temperatura, max_tokens=max_tokens)
    if proveedor == "embebido":
        return _generar_embebido(sistema=sistema, mensajes=mensajes, modelo=modelo,
                                 temperatura=temperatura, max_tokens=max_tokens)
    return _generar_ollama(sistema=sistema, mensajes=mensajes, modelo=modelo,
                           temperatura=temperatura, max_tokens=max_tokens, host=host)


def modelos_groq() -> list[str]:
    """Qué modelos ofrece Groq ahora mismo.

    El catálogo cambia: un modelo que funcionaba puede desaparecer y entonces
    TODAS las consultas dan 404 sin decir por qué. Esto permite que /salud lo
    detecte antes de que alguien pregunte.
    """
    clave = os.environ.get("GROQ_API_KEY")
    if not clave:
        return []
    try:
        peticion = urllib.request.Request(
            "https://api.groq.com/openai/v1/models",
            headers={"Authorization": f"Bearer {clave}", "User-Agent": "vsv-ai/0.1"},
        )
        with urllib.request.urlopen(peticion, timeout=10) as r:
            datos = json.loads(r.read().decode("utf-8"))
        return sorted(m["id"] for m in datos.get("data", []) if m.get("id"))
    except (urllib.error.URLError, OSError, json.JSONDecodeError, KeyError):
        return []


def modelos_disponibles(host: str | None = None) -> list[dict]:
    """Qué modelos hay en el Ollama al que se esté apuntando."""
    try:
        with urllib.request.urlopen(f"{_host_ollama(host)}/api/tags", timeout=10) as r:
            datos = json.loads(r.read().decode("utf-8"))
    except (urllib.error.URLError, OSError, json.JSONDecodeError):
        return []  # Ollama no está corriendo: el corredor lo informa con claridad.
    return [
        {
            "nombre": m.get("name"),
            "gb": round((m.get("size") or 0) / 1e9, 1),
            "familia": (m.get("details") or {}).get("family"),
            "parametros": (m.get("details") or {}).get("parameter_size"),
        }
        for m in datos.get("models", [])
    ]


def esta_disponible(host: str | None = None, proveedor: str | None = None) -> bool:
    """Si se puede generar ahora mismo.

    Con Groq basta con tener la clave: comprobarlo con una llamada real gastaría
    cuota del límite diario cada vez que alguien abre el panel.
    """
    proveedor = proveedor or os.environ.get("VSV_AI_PROVEEDOR", "ollama")
    if proveedor != "groq" and _respaldo() and not _esta_disponible_solo(host, proveedor):
        return esta_disponible(proveedor=_respaldo()[0])
    return _esta_disponible_solo(host, proveedor)


def _esta_disponible_solo(host: str | None, proveedor: str) -> bool:
    if proveedor == "groq":
        return bool(os.environ.get("GROQ_API_KEY"))
    if proveedor == "embebido":
        ruta = os.environ.get("VSV_AI_RUTA_MODELO")
        return bool(ruta and os.path.exists(ruta) and embebido_instalado())
    if proveedor == "local":
        try:
            with urllib.request.urlopen(f"{_url_local()}/models", timeout=5) as r:
                return r.status == 200
        except (urllib.error.URLError, OSError):
            return False
    try:
        with urllib.request.urlopen(f"{_host_ollama(host)}/api/tags", timeout=5) as r:
            return r.status == 200
    except (urllib.error.URLError, OSError):
        return False
