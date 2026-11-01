# =============================================================================
# VOZ · de audio a texto
# -----------------------------------------------------------------------------
# El navegador graba, el backend de VSV PRO reenvía, y acá se transcribe con
# Whisper en Groq —la misma clave que ya usa el modelo, sin costo en la capa
# gratuita—. El texto que sale entra al asistente como si se hubiera escrito:
# el orquestador, los permisos y la validación no cambian en nada.
#
#   micrófono → /api/asistente/transcribir → [esto] → Groq Whisper → texto
#
# LA RESPUESTA HABLADA NO PASA POR ACÁ. La lee el navegador con sus propias
# voces (speechSynthesis): es gratis, no gasta cuota de Groq y empieza a hablar
# al instante. Si algún día se quiere una voz más natural, se agrega aquí.
#
# Como el resto del núcleo, solo biblioteca estándar: el multipart se arma a
# mano para no sumar `requests` por una sola llamada.
# =============================================================================
from __future__ import annotations

import base64
import binascii
import json
import os
import time
import urllib.error
import urllib.request
import uuid
from dataclasses import dataclass

# whisper-large-v3-turbo: el más rápido de Groq y de sobra para español
# hablado. Se puede cambiar sin tocar código si Groq retira el modelo —ya pasó
# con el modelo de chat (ver api/main.py)—.
MODELO_VOZ = os.environ.get("VSV_AI_MODELO_VOZ", "whisper-large-v3-turbo")

# Un minuto de opus/webm pesa ~0,5 MB. 6 MB deja margen para navegadores que
# graban en formatos menos comprimidos (Safari usa mp4/aac). No se puede subir
# mucho más: en base64 son ~8 MB, y el backend de VSV PRO corta el JSON a 10 MB.
MAX_BYTES = 6 * 1024 * 1024
# Por debajo de esto no hay voz: es un clic sin hablar. Whisper, ante silencio,
# a veces «transcribe» frases que nunca se dijeron —«Gracias por ver el video»
# es la clásica—, y eso se mandaría al asistente como pregunta.
MIN_BYTES = 1_000

TIEMPO_LIMITE_S = 60

# El tipo que manda el navegador decide la extensión del archivo: Groq la usa
# para saber cómo decodificar. Un webm con nombre .mp3 falla con un 400.
EXTENSIONES = {
    "audio/webm": "webm",
    "audio/ogg": "ogg",
    "audio/mp4": "mp4",
    "audio/mpeg": "mp3",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
}

# Frases que Whisper produce ante silencio o ruido. No son del usuario: si la
# transcripción es SOLO una de estas, se trata como «no se entendió».
ALUCINACIONES_SILENCIO = {
    "gracias por ver el video",
    "gracias por ver el vídeo",
    "subtítulos realizados por la comunidad de amara.org",
    "subtitulos realizados por la comunidad de amara.org",
    "gracias",
    "¡gracias!",
    "suscríbete",
}


class ErrorVoz(Exception):
    """Error que se le puede mostrar al usuario tal cual."""

    def __init__(self, mensaje: str, status: int = 400):
        super().__init__(mensaje)
        self.status = status


@dataclass
class Transcripcion:
    texto: str
    ms: int
    modelo: str


# ---------------------------------------------------------------------------
# DE DÓNDE SALE LA TRANSCRIPCIÓN (01-11-2026)
# ---------------------------------------------------------------------------
#   groq      → Whisper en Groq (necesita GROQ_API_KEY)
#   local     → un servidor Whisper PROPIO con la API de OpenAI:
#               speaches/faster-whisper-server, LocalAI, etc. Sin clave.
#               VSV_AI_URL_VOZ=http://whisper:8000/v1
#   embebido  → faster-whisper DENTRO de este proceso (pip install
#               faster-whisper). Sin servidor aparte.
#   auto      → (por omisión) el primero que esté configurado, prefiriendo
#               los PROPIOS: embebido o local antes que groq.
VOZ = os.environ.get("VSV_AI_VOZ", "auto")
MODELO_VOZ_EMBEBIDO = os.environ.get("VSV_AI_MODELO_VOZ_EMBEBIDO", "small")


def _faster_whisper_instalado() -> bool:
    try:
        import importlib.util
        return importlib.util.find_spec("faster_whisper") is not None
    except Exception:
        return False


def proveedor_voz() -> str | None:
    pedido = os.environ.get("VSV_AI_VOZ", VOZ)
    if pedido == "groq":
        return "groq" if os.environ.get("GROQ_API_KEY") else None
    if pedido == "local":
        return "local" if os.environ.get("VSV_AI_URL_VOZ") else None
    if pedido == "embebido":
        return "embebido" if _faster_whisper_instalado() else None
    if pedido == "no":
        return None
    # auto: lo propio primero
    if os.environ.get("VSV_AI_URL_VOZ"):
        return "local"
    if os.environ.get("VSV_AI_VOZ_EMBEBIDA") == "1" and _faster_whisper_instalado():
        return "embebido"
    if os.environ.get("GROQ_API_KEY"):
        return "groq"
    return None


def esta_disponible() -> bool:
    return proveedor_voz() is not None


def tipo_base(formato: str | None) -> str:
    """'audio/webm;codecs=opus' → 'audio/webm'."""
    return (formato or "").split(";")[0].strip().lower()


def decodificar(audio_base64: str, formato: str | None) -> tuple[bytes, str]:
    """Valida lo que llega del navegador y devuelve (bytes, extensión).

    Se valida ANTES de llamar a Groq: un audio inválido gastaría una llamada
    para devolver un error que acá se detecta gratis.
    """
    extension = EXTENSIONES.get(tipo_base(formato))
    if not extension:
        raise ErrorVoz("Formato de audio no soportado.")

    # El navegador a veces entrega un data URL completo: se corta el prefijo.
    if "," in audio_base64[:100]:
        audio_base64 = audio_base64.split(",", 1)[1]
    try:
        datos = base64.b64decode(audio_base64, validate=True)
    except (binascii.Error, ValueError):
        raise ErrorVoz("El audio llegó dañado.")

    if len(datos) < MIN_BYTES:
        raise ErrorVoz("No se escuchó nada. Mantén el micrófono un poco más.")
    if len(datos) > MAX_BYTES:
        raise ErrorVoz("La grabación es demasiado larga. Prueba con algo más corto.")
    return datos, extension


def armar_multipart(campos: dict[str, str], archivo: bytes, nombre: str,
                    tipo: str) -> tuple[bytes, str]:
    """multipart/form-data a mano. Devuelve (cuerpo, content-type)."""
    limite = f"----vsvai{uuid.uuid4().hex}"
    partes: list[bytes] = []
    for clave, valor in campos.items():
        partes.append(
            f'--{limite}\r\nContent-Disposition: form-data; name="{clave}"\r\n\r\n'
            f"{valor}\r\n".encode("utf-8")
        )
    partes.append(
        f'--{limite}\r\nContent-Disposition: form-data; name="file"; '
        f'filename="{nombre}"\r\nContent-Type: {tipo}\r\n\r\n'.encode("utf-8")
    )
    partes.append(archivo)
    partes.append(f"\r\n--{limite}--\r\n".encode("utf-8"))
    return b"".join(partes), f"multipart/form-data; boundary={limite}"


def limpiar(texto: str) -> str:
    """Quita espacios y descarta lo que Whisper inventa ante el silencio."""
    texto = " ".join((texto or "").split())
    if texto.lower().strip(" .!¡") in {a.strip(" .!¡") for a in ALUCINACIONES_SILENCIO}:
        return ""
    return texto


PROMPT_VOCABULARIO = ("Consulta a VSV AI, asistente de una oficina contable "
                      "chilena: F29, IVA, Previred, SII, boletas, facturas, "
                      "cobranza, clientes, RUT.")

_WHISPER: dict = {}


def _transcribir_embebido(datos: bytes, extension: str) -> Transcripcion:
    """faster-whisper en este mismo proceso. El modelo se carga una vez."""
    import tempfile
    from faster_whisper import WhisperModel  # opcional
    if "modelo" not in _WHISPER:
        _WHISPER["modelo"] = WhisperModel(MODELO_VOZ_EMBEBIDO, device="cpu", compute_type="int8")
    inicio = time.monotonic()
    with tempfile.NamedTemporaryFile(suffix=f".{extension}") as f:
        f.write(datos)
        f.flush()
        segmentos, _ = _WHISPER["modelo"].transcribe(
            f.name, language="es", initial_prompt=PROMPT_VOCABULARIO, vad_filter=True)
        texto = " ".join(seg.text for seg in segmentos)
    return Transcripcion(texto=limpiar(texto), ms=int((time.monotonic() - inicio) * 1000),
                         modelo=f"faster-whisper-{MODELO_VOZ_EMBEBIDO}")


def transcribir(audio_base64: str, formato: str | None) -> Transcripcion:
    proveedor = proveedor_voz()
    if proveedor is None:
        raise ErrorVoz("La voz no está habilitada en este ambiente.", status=503)

    datos, extension = decodificar(audio_base64, formato)
    if proveedor == "embebido":
        try:
            return _transcribir_embebido(datos, extension)
        except Exception as e:
            raise RuntimeError(f"faster-whisper falló: {type(e).__name__}: {e}") from e

    if proveedor == "local":
        url = os.environ["VSV_AI_URL_VOZ"].rstrip("/") + "/audio/transcriptions"
        clave = os.environ.get("VSV_AI_CLAVE_VOZ")   # opcional y PROPIA
        modelo = os.environ.get("VSV_AI_MODELO_VOZ", "Systran/faster-whisper-small")
    else:
        url = "https://api.groq.com/openai/v1/audio/transcriptions"
        clave = os.environ.get("GROQ_API_KEY")
        modelo = MODELO_VOZ
    cuerpo, tipo_contenido = armar_multipart(
        {
            "model": modelo,
            # Fijar el idioma evita que una pregunta corta («¿y julio?») se
            # detecte como portugués o italiano y salga traducida.
            "language": "es",
            "response_format": "json",
            "temperature": "0",
            # El contexto ayuda a Whisper con el vocabulario del negocio: sin
            # esto, «F29» sale «efe veintinueve» y «Previred», «previ red».
            "prompt": PROMPT_VOCABULARIO,
        },
        datos, f"audio.{extension}", tipo_base(formato),
    )

    cabeceras = {
        "Content-Type": tipo_contenido,
        # Sin User-Agent, Cloudflare responde 403 (ver provider.py).
        "User-Agent": "vsv-ai/0.1",
        "Accept": "application/json",
    }
    if clave:
        cabeceras["Authorization"] = f"Bearer {clave}"
    peticion = urllib.request.Request(url, data=cuerpo, headers=cabeceras, method="POST")

    inicio = time.monotonic()
    try:
        with urllib.request.urlopen(peticion, timeout=TIEMPO_LIMITE_S) as r:
            respuesta = json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        detalle = e.read().decode("utf-8", errors="replace")[:300]
        if e.code == 429:
            raise ErrorVoz("Hay muchas consultas en este momento. Espera unos segundos.",
                           status=503) from e
        if e.code == 401:
            raise RuntimeError(f"{proveedor}: la clave no es válida.") from e
        raise RuntimeError(f"{proveedor} (voz) respondió {e.code}: {detalle}") from e
    except (urllib.error.URLError, TimeoutError) as e:
        raise ErrorVoz("No se pudo transcribir el audio. Inténtalo de nuevo.",
                       status=503) from e

    return Transcripcion(
        texto=limpiar(respuesta.get("text", "")),
        ms=int((time.monotonic() - inicio) * 1000),
        modelo=modelo,
    )
