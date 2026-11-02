# =============================================================================
# IA PROPIA · que VSV AI funcione SIN ninguna API key de terceros
# -----------------------------------------------------------------------------
# Se levanta acá un servidor HTTP que imita a llama.cpp/vLLM (API de OpenAI) y
# a un Whisper propio (speaches/faster-whisper-server). No es el modelo real
# —ese no cabe en una prueba—, pero sí es el CONTRATO real: las mismas rutas,
# los mismos cuerpos y sin cabecera Authorization.
#
#   · el orquestador completo responde con el proveedor «local»
#   · la voz transcribe con el Whisper propio
#   · nada sale hacia api.groq.com
#   · «embebido» funciona con llama-cpp-python y faster-whisper en proceso
#
#   python tests/test_ia_propia.py
# =============================================================================
from __future__ import annotations

import base64
import json
import os
import sys
import threading
import types
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
for _f in (sys.stdout, sys.stderr):
    if hasattr(_f, "reconfigure"):
        _f.reconfigure(encoding="utf-8", errors="replace")

for v in ("GROQ_API_KEY", "VSV_AI_VOZ", "HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
    os.environ.pop(v, None)
os.environ["NO_PROXY"] = os.environ["no_proxy"] = "127.0.0.1,localhost"

from core.orchestrator import Orquestador  # noqa: E402
from memory.conversation import Memoria  # noqa: E402
from models import provider, voz  # noqa: E402
from tools.cliente import ResultadoHerramienta  # noqa: E402

fallos: list[str] = []
pruebas = 0


def revisar(descripcion: str, condicion: bool, detalle: str = "") -> None:
    global pruebas
    pruebas += 1
    print(f"  {'ok  ' if condicion else 'FALLA'} {descripcion}" + (f"\n        {detalle}" if detalle and not condicion else ""))
    if not condicion:
        fallos.append(descripcion)


PEDIDOS: list[dict] = []
RESPUESTAS = []


class Servidor(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _json(self, datos, codigo=200):
        cuerpo = json.dumps(datos).encode()
        self.send_response(codigo)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(cuerpo)))
        self.end_headers()
        self.wfile.write(cuerpo)

    def do_GET(self):
        PEDIDOS.append({"ruta": self.path, "auth": self.headers.get("Authorization")})
        if self.path == "/v1/models":
            return self._json({"data": [{"id": "qwen2.5-7b-instruct-q4_k_m.gguf"}]})
        self._json({}, 404)

    def do_POST(self):
        largo = int(self.headers.get("Content-Length", 0))
        cuerpo = self.rfile.read(largo)
        PEDIDOS.append({"ruta": self.path, "auth": self.headers.get("Authorization"),
                        "tipo": self.headers.get("Content-Type"), "cuerpo": cuerpo})
        if self.path == "/v1/chat/completions":
            texto = RESPUESTAS.pop(0) if RESPUESTAS else "Hola, soy VSV AI corriendo en casa."
            return self._json({"choices": [{"message": {"role": "assistant", "content": texto}}],
                               "usage": {"prompt_tokens": 1200, "completion_tokens": 20}})
        if self.path == "/v1/audio/transcriptions":
            return self._json({"text": " ¿Quién me debe? "})
        self._json({}, 404)


srv = ThreadingHTTPServer(("127.0.0.1", 0), Servidor)
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f"http://127.0.0.1:{srv.server_port}/v1"

# ═════════════════════════════════════════════════════════════════════════════
print("\n· modelo propio (proveedor «local»)")
os.environ["VSV_AI_URL_MODELO"] = BASE
revisar("«local» está entre los proveedores propios", "local" in provider.PROPIOS and "groq" not in provider.PROPIOS)
revisar("se reporta disponible si el servidor responde /models", provider.esta_disponible(proveedor="local"))


class ApiDatos:
    def ejecutar(self, nombre, parametros):
        return ResultadoHerramienta(ok=True, datos={"vencidos": 5, "montoVencido": 1240000})


RESPUESTAS[:] = ['{"herramienta": "consultar_deudas", "parametros": {}}',
                 "Te deben $1.240.000 en 5 facturas vencidas."]
PEDIDOS.clear()
r = Orquestador(modelo="qwen2.5-7b", proveedor="local", cliente=ApiDatos(), memoria=Memoria()).responder("¿quién me debe?")
revisar("el ciclo completo (decidir → herramienta → redactar) funciona", r.texto == "Te deben $1.240.000 en 5 facturas vencidas.", r.texto)
revisar("hizo las dos llamadas al modelo propio", sum(p["ruta"] == "/v1/chat/completions" for p in PEDIDOS) == 2)
revisar("SIN cabecera Authorization (no hay API key)", all(p["auth"] is None for p in PEDIDOS))
pedido = json.loads(PEDIDOS[0]["cuerpo"])
revisar("manda el prompt del sistema y la temperatura baja",
        pedido["messages"][0]["role"] == "system" and pedido["temperature"] <= 0.2)
os.environ["VSV_AI_CLAVE_MODELO"] = "clave-del-propio-servidor"
PEDIDOS.clear()
provider.generar(modelo="m", proveedor="local", sistema="s", mensajes=[{"role": "user", "content": "x"}])
revisar("si el servidor propio se protege con clave, se manda", PEDIDOS[0]["auth"] == "Bearer clave-del-propio-servidor")
del os.environ["VSV_AI_CLAVE_MODELO"]
os.environ["VSV_AI_URL_MODELO"] = "http://127.0.0.1:1/v1"
revisar("con el servidor apagado se reporta NO disponible", not provider.esta_disponible(proveedor="local"))
os.environ["VSV_AI_URL_MODELO"] = BASE

# ═════════════════════════════════════════════════════════════════════════════
print("\n· voz propia (Whisper en casa)")
revisar("sin nada configurado, la voz está apagada", voz.proveedor_voz() is None and not voz.esta_disponible())
os.environ["VSV_AI_URL_VOZ"] = BASE
revisar("con VSV_AI_URL_VOZ se usa el Whisper propio", voz.proveedor_voz() == "local")
os.environ["GROQ_API_KEY"] = "gsk-existe-pero-no-se-usa"
revisar("aunque exista clave de Groq, «auto» prefiere lo propio", voz.proveedor_voz() == "local")
del os.environ["GROQ_API_KEY"]
PEDIDOS.clear()
audio = base64.b64encode(b"\x1aE\xdf\xa3" + b"\x00" * 4000).decode()
t = voz.transcribir(audio, "audio/webm;codecs=opus")
revisar("transcribe con el servidor propio", t.texto == "¿Quién me debe?", t.texto)
revisar("multipart correcto y sin Authorization",
        PEDIDOS[0]["ruta"] == "/v1/audio/transcriptions" and PEDIDOS[0]["tipo"].startswith("multipart/form-data")
        and PEDIDOS[0]["auth"] is None)
revisar("en español y con el vocabulario contable", b'name="language"\r\n\r\nes' in PEDIDOS[0]["cuerpo"]
        and b"Previred" in PEDIDOS[0]["cuerpo"])
os.environ["VSV_AI_VOZ"] = "groq"
revisar("si se pide groq sin clave, no hay voz (no cae en silencio a otro)", voz.proveedor_voz() is None)
del os.environ["VSV_AI_VOZ"]

# ═════════════════════════════════════════════════════════════════════════════
print("\n· todo dentro del proceso («embebido»)")


class LlamaFalso:
    cargas = 0

    def __init__(self, model_path, **kw):
        LlamaFalso.cargas += 1
        self.ruta = model_path

    def create_chat_completion(self, messages, temperature, max_tokens):
        return {"choices": [{"message": {"content": f"Respuesta local ({len(messages)} mensajes)"}}],
                "usage": {"prompt_tokens": 10, "completion_tokens": 3}}


sys.modules["llama_cpp"] = types.SimpleNamespace(Llama=LlamaFalso, __spec__=types.SimpleNamespace())
import importlib.util as _iu  # noqa: E402
_original_find = _iu.find_spec
_iu.find_spec = lambda n, *a, **k: object() if n in ("llama_cpp", "faster_whisper") else _original_find(n, *a, **k)
ruta = Path("/tmp/modelo-de-prueba.gguf")
ruta.write_bytes(b"GGUF")
os.environ["VSV_AI_RUTA_MODELO"] = str(ruta)
revisar("embebido disponible con el archivo y la librería", provider.esta_disponible(proveedor="embebido"))
a = provider.generar(modelo="", proveedor="embebido", sistema="s", mensajes=[{"role": "user", "content": "hola"}])
b = provider.generar(modelo="", proveedor="embebido", sistema="s", mensajes=[{"role": "user", "content": "otra"}])
revisar("genera dentro del proceso", a.texto.startswith("Respuesta local"))
revisar("el modelo se carga UNA vez, no en cada pregunta", LlamaFalso.cargas == 1)
revisar("informa el archivo como modelo", a.modelo == "modelo-de-prueba.gguf")
os.environ["VSV_AI_RUTA_MODELO"] = "/no/existe.gguf"
revisar("sin archivo, embebido NO se reporta disponible", not provider.esta_disponible(proveedor="embebido"))


class SegmentoFalso:
    text = " ¿Cuánto cobramos en agosto?"


class WhisperFalso:
    def __init__(self, *a, **k):
        pass

    def transcribe(self, ruta, **k):
        assert k["language"] == "es" and "Previred" in k["initial_prompt"]
        return [SegmentoFalso()], None


sys.modules["faster_whisper"] = types.SimpleNamespace(WhisperModel=WhisperFalso)
del os.environ["VSV_AI_URL_VOZ"]
os.environ["VSV_AI_VOZ"] = "embebido"
revisar("voz embebida seleccionable", voz.proveedor_voz() == "embebido")
t = voz.transcribir(audio, "audio/webm")
revisar("transcribe dentro del proceso", t.texto == "¿Cuánto cobramos en agosto?" and "faster-whisper" in t.modelo, t.texto)

# ═════════════════════════════════════════════════════════════════════════════
print("\n· /salud lo dice")
try:
    from fastapi.testclient import TestClient
except ImportError:
    print("  (sin FastAPI)")
else:
    os.environ["VSV_AI_URL_VOZ"] = BASE
    os.environ.pop("VSV_AI_VOZ", None)
    from api import main as api_main
    api_main.PROVEEDOR = "local"
    datos = TestClient(api_main.app).get("/salud").json()
    revisar("/salud informa ia_propia = true con modelo y voz en casa", datos.get("ia_propia") is True, str(datos))
    revisar("y qué voz usa", datos.get("voz_proveedor") == "local")

# ═════════════════════════════════════════════════════════════════════════════
print("\n· prompt reutilizable por el modelo propio")
from datetime import date  # noqa: E402
from core.prompts import prompt_sistema  # noqa: E402
p1 = prompt_sistema(date(2026, 11, 1), acciones=True, aprendizaje=True, usuario="Felipe")
p2 = prompt_sistema(date(2026, 11, 2), acciones=True, aprendizaje=True, usuario="Cata")
comun = len(os.path.commonprefix([p1, p2]))
revisar("lo variable (fecha, hora, usuario) va al final: ≥ 95 % del prompt es prefijo común",
        comun / len(p1) >= 0.95, f"{comun / len(p1):.0%}")

# ═════════════════════════════════════════════════════════════════════════════
print("\n· transición: respaldo y contexto de Ollama")
import urllib.error  # noqa: E402

capturado = {}


def ollama_falso(url, cuerpo, tiempo_limite=0):
    capturado["opciones"] = cuerpo.get("options")
    return {"message": {"content": "ok"}}


_post = provider._post_json
provider._post_json = ollama_falso
try:
    provider.generar(modelo="qwen2.5:7b", proveedor="ollama", sistema="s", mensajes=[])
    revisar("Ollama recibe num_ctx 8192 (si no, corta el prompt en silencio)",
            capturado["opciones"].get("num_ctx") == 8192)
finally:
    provider._post_json = _post

llamadas = []
_directo = provider._generar_directo


def directo_falso(**kw):
    llamadas.append(kw["proveedor"])
    if kw["proveedor"] == "local":
        raise urllib.error.URLError("el PC de la oficina está apagado")
    return provider.Respuesta(texto="desde el respaldo", ms=1, modelo=kw["modelo"])


provider._generar_directo = directo_falso
try:
    os.environ.pop("VSV_AI_RESPALDO", None)
    try:
        provider.generar(modelo="m", proveedor="local", sistema="s", mensajes=[])
        sin = False
    except urllib.error.URLError:
        sin = True
    revisar("sin VSV_AI_RESPALDO, el modelo propio caído es un error (ningún dato sale)", sin)

    os.environ["VSV_AI_RESPALDO"], os.environ["VSV_AI_MODELO_RESPALDO"] = "groq", "modelo-groq"
    llamadas.clear()
    r = provider.generar(modelo="m", proveedor="local", sistema="s", mensajes=[])
    revisar("con respaldo, el PC apagado no deja al equipo sin asistente",
            r.texto == "desde el respaldo" and llamadas == ["local", "groq"] and "(respaldo)" in r.modelo)

    def peticion_mala(**kw):
        llamadas.append(kw["proveedor"])
        raise urllib.error.HTTPError("u", 400, "mala", {}, None)
    provider._generar_directo = peticion_mala
    llamadas.clear()
    try:
        provider.generar(modelo="m", proveedor="local", sistema="s", mensajes=[])
    except urllib.error.HTTPError:
        pass
    revisar("un 400 (petición mal hecha) NO va al respaldo: se vería el error real", llamadas == ["local"])
finally:
    provider._generar_directo = _directo
    os.environ.pop("VSV_AI_RESPALDO", None)
    os.environ.pop("VSV_AI_MODELO_RESPALDO", None)

caddy = (Path(__file__).resolve().parent.parent / "ia-propia" / "Caddyfile").read_text()
revisar("la puerta exige la clave ANTES de enrutar (todo dentro de `route`)",
        caddy.index("route {") < caddy.index('respond @sin_clave') < caddy.index("handle /v1/audio/*"))
compose = (Path(__file__).resolve().parent.parent / "ia-propia" / "docker-compose.yml").read_text()
revisar("el compose fija el contexto de Ollama en 8192", 'OLLAMA_CONTEXT_LENGTH: "8192"' in compose)
revisar("la puerta solo escucha en la propia máquina (afuera, por el túnel)", '"127.0.0.1:8080:8080"' in compose)

srv.shutdown()
print(f"\n{pruebas - len(fallos)}/{pruebas} pruebas pasaron")
sys.exit(1 if fallos else 0)
