# =============================================================================
# PRUEBAS DE VOZ · sin red, sin Groq
# -----------------------------------------------------------------------------
# Lo que se verifica:
#   · que un audio inválido se rechace ANTES de gastar una llamada a Groq
#   · que el multipart quede bien armado (Groq responde 400 si no)
#   · que lo que Whisper inventa ante el silencio no llegue como pregunta
#   · que /api/transcribir exija sesión, como el chat
#
#   python tests/test_voz.py
# =============================================================================
from __future__ import annotations

import base64
import io
import json
import os
import sys
import urllib.error
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))
for _f in (sys.stdout, sys.stderr):
    if hasattr(_f, "reconfigure"):
        _f.reconfigure(encoding="utf-8", errors="replace")

os.environ["VSV_API_URL"] = "https://ejemplo-vsv.test/api"

from models import voz  # noqa: E402

fallos: list[str] = []
pruebas = 0


def revisar(descripcion: str, condicion: bool, detalle: str = "") -> None:
    global pruebas
    pruebas += 1
    print(f"  {'ok  ' if condicion else 'FALLA'} {descripcion}" + (f"\n        {detalle}" if detalle and not condicion else ""))
    if not condicion:
        fallos.append(descripcion)


def lanza(fn, tipo=voz.ErrorVoz):
    try:
        fn()
    except tipo as e:
        return e
    return None


AUDIO = base64.b64encode(b"\x1aE\xdf\xa3" + b"\x00" * 4000).decode()

print("\n· validación del audio")
datos, ext = voz.decodificar(AUDIO, "audio/webm;codecs=opus")
revisar("webm con codecs se acepta y da extensión webm", ext == "webm" and len(datos) == 4004)
revisar("Safari (audio/mp4) se acepta", voz.decodificar(AUDIO, "audio/mp4")[1] == "mp4")
revisar("un data URL completo se acepta", voz.decodificar("data:audio/webm;base64," + AUDIO, "audio/webm")[1] == "webm")
revisar("formato desconocido se rechaza", lanza(lambda: voz.decodificar(AUDIO, "video/mp4")) is not None)
revisar("sin formato se rechaza", lanza(lambda: voz.decodificar(AUDIO, None)) is not None)
revisar("base64 dañado se rechaza", lanza(lambda: voz.decodificar("@@no-es-base64@@", "audio/webm")) is not None)
revisar("un clic sin hablar (muy corto) se rechaza",
        lanza(lambda: voz.decodificar(base64.b64encode(b"x" * 50).decode(), "audio/webm")) is not None)
grande = base64.b64encode(b"x" * (voz.MAX_BYTES + 1)).decode()
revisar("una grabación demasiado larga se rechaza", lanza(lambda: voz.decodificar(grande, "audio/webm")) is not None)
revisar("el tope en base64 cabe en el JSON de 10 MB de VSV PRO",
        voz.MAX_BYTES * 4 / 3 < 10 * 1024 * 1024)

print("\n· multipart")
cuerpo, tipo = voz.armar_multipart({"model": "m", "language": "es"}, b"AUDIO", "audio.webm", "audio/webm")
limite = tipo.split("boundary=")[1]
revisar("content-type trae el límite", tipo.startswith("multipart/form-data; boundary="))
revisar("cada campo va en su parte", b'name="model"\r\n\r\nm\r\n' in cuerpo and b'name="language"\r\n\r\nes\r\n' in cuerpo)
revisar("el archivo lleva nombre y tipo", b'name="file"; filename="audio.webm"\r\nContent-Type: audio/webm' in cuerpo)
revisar("cierra con el límite final", cuerpo.endswith(f"--{limite}--\r\n".encode()))

print("\n· limpieza de la transcripción")
revisar("espacios sobrantes se quitan", voz.limpiar("  ¿quién   me debe? ") == "¿quién me debe?")
revisar("«Gracias por ver el video.» ante silencio se descarta", voz.limpiar("Gracias por ver el video.") == "")
revisar("«¡Gracias!» sola se descarta", voz.limpiar("¡Gracias!") == "")
revisar("una pregunta que menciona gracias NO se descarta",
        voz.limpiar("Gracias, ¿y cuánto cobramos en julio?") == "Gracias, ¿y cuánto cobramos en julio?")

print("\n· llamada a Groq (simulada)")
os.environ.pop("GROQ_API_KEY", None)
e = lanza(lambda: voz.transcribir(AUDIO, "audio/webm"))
revisar("sin GROQ_API_KEY responde 503, no revienta", e is not None and e.status == 503)
revisar("sin clave la voz no se informa disponible", voz.esta_disponible() is False)

os.environ["GROQ_API_KEY"] = "clave-de-prueba"
capturada = {}


class _Resp(io.BytesIO):
    def __enter__(self): return self
    def __exit__(self, *a): return False


def _falso_urlopen(peticion, timeout=None):
    capturada["url"] = peticion.full_url
    capturada["cabeceras"] = dict(peticion.header_items())
    capturada["cuerpo"] = peticion.data
    return _Resp(json.dumps({"text": " ¿Quién me debe? "}).encode())


original = voz.urllib.request.urlopen
voz.urllib.request.urlopen = _falso_urlopen
try:
    r = voz.transcribir(AUDIO, "audio/webm;codecs=opus")
    revisar("devuelve el texto limpio", r.texto == "¿Quién me debe?")
    revisar("va al endpoint de transcripción de Groq", capturada["url"].endswith("/audio/transcriptions"))
    revisar("lleva User-Agent (Cloudflare bloquea sin él)", "User-agent" in capturada["cabeceras"])
    revisar("fija el idioma en español", b'name="language"\r\n\r\nes' in capturada["cuerpo"])
    revisar("manda el tipo sin «;codecs»", b"Content-Type: audio/webm\r\n" in capturada["cuerpo"])

    def _limite(*a, **k):
        raise urllib.error.HTTPError("u", 429, "lim", {}, io.BytesIO(b"{}"))
    voz.urllib.request.urlopen = _limite
    e = lanza(lambda: voz.transcribir(AUDIO, "audio/webm"))
    revisar("límite de Groq (429) da un mensaje legible y 503", e is not None and e.status == 503)
finally:
    voz.urllib.request.urlopen = original

print("\n· API")
try:
    from fastapi.testclient import TestClient
except ImportError:
    print("  (sin FastAPI: se omiten las pruebas de la API)")
else:
    from api import main as api_main
    from tools.cliente import ResultadoHerramienta

    # La ruta pregunta a la API si la sesión es de un administrador. Quién pasa y quién
    # no se prueba en test_acceso_rutas.py; acá solo importa lo que viene después.
    class _Admin:
        def __init__(self, sesion=None, empresa_id=None):
            pass

        def pedir(self, metodo, ruta, **_):
            return ResultadoHerramienta(ok=True, datos={})

    api_main.ClienteVsvPro = _Admin
    cliente = TestClient(api_main.app, raise_server_exceptions=False)
    cuerpo = {"audio_base64": AUDIO, "formato": "audio/webm"}

    r = cliente.post("/api/transcribir", json=cuerpo)
    revisar("sin sesión → 401", r.status_code == 401, r.text)

    voz.urllib.request.urlopen = _falso_urlopen
    try:
        r = cliente.post("/api/transcribir", json=cuerpo, headers={"x-session-id": "s"})
        revisar("con sesión → 200 y el texto", r.status_code == 200 and r.json()["texto"] == "¿Quién me debe?", r.text)
    finally:
        voz.urllib.request.urlopen = original

    r = cliente.post("/api/transcribir", json={**cuerpo, "formato": "video/x"}, headers={"x-session-id": "s"})
    revisar("formato inválido → 400 con mensaje", r.status_code == 400 and "Formato" in r.json()["detail"], r.text)

    revisar("/salud informa la voz", cliente.get("/salud").json().get("voz_disponible") is True)

print(f"\n{pruebas - len(fallos)}/{pruebas} pruebas pasaron")
sys.exit(1 if fallos else 0)
