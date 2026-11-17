# =============================================================================
# API DE VSV AI · FastAPI
# -----------------------------------------------------------------------------
# Este servicio es lo que Railway ejecuta. NO contiene el modelo: se lo pide por
# HTTP a donde sea que esté corriendo (OLLAMA_HOST). Esa separación es la que
# permite mover el modelo a un servidor con GPU sin tocar una línea de acá.
#
#     Vercel  →  Railway (VSV PRO)  →  Railway (VSV AI)  →  GPU (modelo)
#                                       este archivo
#
# LA SESIÓN NO SE GUARDA. Llega en cada petición y se reenvía a VSV PRO, que la
# valida contra la tabla `sessions`. VSV AI no tiene credenciales propias ni una
# sesión de servicio: si el usuario no puede ver algo, el asistente tampoco.
#
# ⚠️ CABECERAS: VSV PRO usa `x-session-id` y `x-company-id`, NO
# `Authorization: Bearer` (ver src/middleware/auth.js). Cambiar esto rompe todas
# las consultas con 401.
# =============================================================================
from __future__ import annotations

import hmac
import json
import logging
import os
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from pathlib import Path

from core.orchestrator import Orquestador
from core.resumen import armar_resumen
from tools.acciones import Propuestas
from memory.conversation import Memoria
from models import provider, voz
from tools.cliente import ClienteVsvPro

try:
    from fastapi import Depends, FastAPI, Header, HTTPException, Request
    from fastapi.middleware.cors import CORSMiddleware
    from fastapi.responses import JSONResponse
    from pydantic import BaseModel, Field
except ImportError as e:  # pragma: no cover
    raise SystemExit("Falta FastAPI. Instalar con:  pip install -r requirements.txt") from e


logging.basicConfig(
    level=os.environ.get("LOG_LEVEL", "INFO"),
    format="%(asctime)s  %(levelname)-7s %(message)s",
)
log = logging.getLogger("vsv-ai")

PROVEEDOR = os.environ.get("VSV_AI_PROVEEDOR", "ollama")
# El modelo por omisión depende del proveedor: los nombres no son los mismos.
#
# ⚠️ EL CATÁLOGO DE GROQ CAMBIA. `llama-3.3-70b-versatile` estaba acá y para el
# 02-09-2026 ya no existía: cualquier consulta habría dado 404 con un mensaje
# que no dice que el modelo fue retirado. Si el asistente empieza a fallar de
# golpe sin haber tocado nada, comprobar primero qué modelos hay:
#   curl -H "Authorization: Bearer $GROQ_API_KEY" https://api.groq.com/openai/v1/models
MODELO = os.environ.get(
    "VSV_AI_MODELO",
    "qwen/qwen3.8-27b" if PROVEEDOR == "groq"
    else "vsv-motor" if PROVEEDOR in ("vsv", "mixto")
    else os.path.basename(os.environ.get("VSV_AI_RUTA_MODELO", "")) if PROVEEDOR == "embebido"
    else "qwen2.5:7b",
)
VSV_API_URL = os.environ.get("VSV_API_URL", "")

# CORS · normalmente vacío, y es lo correcto.
#
# El navegador NO habla con este servicio: habla con el backend de VSV PRO, que
# reenvía acá (src/controllers/asistente.controllers.js). Una petición
# servidor-a-servidor no pasa por CORS, así que no hay ningún origen que
# permitir.
#
# La variable existe por si alguna vez se quiere apuntar el frontend
# directamente —para depurar en local, por ejemplo—. Dejarla vacía en
# producción es más seguro: ninguna página web puede llamar a este servicio.
ORIGENES = [
    o.strip() for o in os.environ.get("ORIGENES_PERMITIDOS", "").split(",") if o.strip()
]

app = FastAPI(
    title="VSV AI",
    description="Asistente interno de VSV PRO",
    version="0.1.0",
    docs_url=None if os.environ.get("RAILWAY_ENVIRONMENT") == "production" else "/docs",
    # Sin esto, /openapi.json y /redoc seguían abiertos y sin sesión listaban todas las rutas.
    openapi_url=None if os.environ.get("RAILWAY_ENVIRONMENT") == "production" else "/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ORIGENES,
    allow_credentials=True,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    # Las mismas que usa VSV PRO. Si acá faltara x-session-id, el navegador
    # bloquearía la petición en el preflight y el síntoma sería un error de CORS
    # que no dice nada sobre la causa.
    allow_headers=["Content-Type", "x-session-id", "x-company-id"],
)

# En proceso por ahora. Para producción va a Redis: con más de una instancia en
# Railway, dos peticiones de la misma conversación pueden caer en instancias
# distintas y la memoria se perdería a medias — que es peor que no tenerla.
memoria = Memoria()
# Las acciones que esperan confirmación. Mismo criterio que la memoria: en
# proceso, con un solo worker (ver Dockerfile).
propuestas = Propuestas()

# ACCIONES CON CONFIRMACIÓN · encendidas por omisión. Toda acción pasa por una
# tarjeta que la persona confirma; con VSV_AI_ACCIONES=0 el asistente vuelve a
# ser de solo lectura sin desplegar código.
ACCIONES = os.environ.get("VSV_AI_ACCIONES", "1") not in ("0", "false", "no")
# APRENDIZAJE · lo que el equipo le enseña («aprendamos…»). Se apaga con
# VSV_AI_APRENDER=0 (deja de leer y de guardar; lo guardado sigue en VSV PRO).
APRENDER = os.environ.get("VSV_AI_APRENDER", "1") not in ("0", "false", "no")


# ─────────────────────────────────────────────────────────────────────────────
class PeticionChat(BaseModel):
    mensaje: str = Field(..., min_length=1, max_length=2000)
    # 128: el puente antepone el id de usuario (uuid) al id de la pantalla.
    conversacion_id: str = Field(default="default", max_length=128)
    # «voz»: la respuesta se va a escuchar — más corta y sin viñetas.
    modo: str = Field(default="texto", pattern="^(texto|voz)$")
    # El nombre lo pone el backend de VSV PRO desde la sesión, no la pantalla.
    usuario: str | None = Field(default=None, max_length=120)


class PeticionResumen(BaseModel):
    conversacion_id: str = Field(default="default", max_length=128)
    modo: str = Field(default="texto", pattern="^(texto|voz)$")
    usuario: str | None = Field(default=None, max_length=120)


class RespuestaChat(BaseModel):
    respuesta: str
    herramienta: str | None = None
    ms: int
    modelo: str
    # Una acción armada esperando confirmación: la pantalla dibuja la tarjeta.
    propuesta: dict | None = None
    # Algo que acaba de aprender: la pantalla lo muestra con «Olvidar».
    aprendizaje: dict | None = None


class PeticionTranscribir(BaseModel):
    # El tope en base64 es ~4/3 del de bytes; el detalle fino lo valida voz.py.
    audio_base64: str = Field(..., min_length=1, max_length=voz.MAX_BYTES * 4 // 3 + 200)
    formato: str = Field(..., max_length=80)


class RespuestaTranscribir(BaseModel):
    texto: str
    ms: int
    modelo: str


class Sesion:
    """La sesión del usuario tal como la maneja VSV PRO."""

    def __init__(self, session_id: str, empresa_id: str | None):
        self.session_id = session_id
        self.empresa_id = empresa_id


# Prueba que la petición viene del backend de VSV PRO, que ya validó la sesión y que
# quien pregunta es administrador. Sin esto, cualquiera que llegara a esta URL podía
# preguntar con una sesión inventada. Sin la variable no se exige (desarrollo local) y
# /salud lo dice: en producción tiene que estar en los dos servicios.
CLAVE_INTERNA = os.environ.get("VSV_AI_CLAVE_INTERNA", "")
if not CLAVE_INTERNA:
    log.warning("VSV_AI_CLAVE_INTERNA no está configurada: cualquiera que llegue a este servicio puede usarlo.")


def _sesion(
    x_session_id: str | None = Header(default=None, alias="x-session-id"),
    x_company_id: str | None = Header(default=None, alias="x-company-id"),
    x_vsv_ai_clave: str | None = Header(default=None, alias="x-vsv-ai-clave"),
) -> Sesion:
    if CLAVE_INTERNA and not hmac.compare_digest((x_vsv_ai_clave or "").encode(), CLAVE_INTERNA.encode()):
        raise HTTPException(403, "Este servicio solo atiende al backend de VSV PRO.")
    if not x_session_id:
        raise HTTPException(401, "Falta la sesión de VSV PRO.")
    return Sesion(x_session_id, x_company_id)


def _comprobar_administrador(sesion: Sesion) -> None:
    """La misma pregunta que hace el chat con el motor propio: /ia/estado exige sesión y
    Administrador. La clave interna no reemplaza esto: dice quién llama, no quién pregunta.
    Si la API no contesta no se deja pasar: no se sabe quién es."""
    r = ClienteVsvPro(sesion=sesion.session_id, empresa_id=sesion.empresa_id).pedir("GET", "/api/asistente/ia/estado")
    if r.sin_acceso:
        raise HTTPException(403, "VSV AI es solo para administradores.")
    if not r.ok:
        raise HTTPException(503, "No pude comprobar tu sesión. Inténtalo de nuevo en un rato.")


def _administrador(sesion: Sesion = Depends(_sesion)) -> Sesion:
    _comprobar_administrador(sesion)
    return sesion


# ─────────────────────────────────────────────────────────────────────────────
@app.middleware("http")
async def registrar(request: Request, call_next):
    """Un identificador por petición: sin esto, un dato equivocado no se puede
    rastrear hasta su origen entre los registros."""
    id_peticion = uuid.uuid4().hex[:8]
    inicio = time.monotonic()
    respuesta = await call_next(request)
    ms = int((time.monotonic() - inicio) * 1000)
    log.info("%s %s %s → %s (%d ms)", id_peticion, request.method,
             request.url.path, respuesta.status_code, ms)
    respuesta.headers["x-request-id"] = id_peticion
    return respuesta


@app.exception_handler(Exception)
async def error_no_previsto(request: Request, exc: Exception):
    """Nunca se filtra la excepción al cliente: puede traer la URL interna de la
    API o parte de una consulta. Se registra completa y se responde algo neutro."""
    log.exception("Error no previsto en %s", request.url.path)
    return JSONResponse(status_code=500, content={"detail": "Error interno del asistente."})


# ─────────────────────────────────────────────────────────────────────────────
@app.get("/salud")
def salud(verificar_modelo: bool = False):
    """Healthcheck de Railway.

    Devuelve 200 aunque el modelo esté caído: si devolviera error, Railway
    reiniciaría el servicio en un bucle sin arreglar nada — el modelo vive en
    otra máquina. El estado del modelo se informa en el cuerpo.

    `?verificar_modelo=1` comprueba además que el modelo configurado siga
    existiendo en el proveedor. No se hace siempre porque es una llamada de red
    en cada healthcheck, y Railway los hace seguido.
    """
    disponible = provider.esta_disponible(proveedor=PROVEEDOR)
    respuesta = {
        "servicio": "ok",
        "modelo_alcanzable": disponible,
        "modelo": MODELO,
        "proveedor": PROVEEDOR,
        "api_vsv_configurada": bool(VSV_API_URL),
        # La voz va por Groq aunque el modelo de chat corra en Ollama: basta
        # con que exista la clave.
        "voz_disponible": voz.esta_disponible(),
        "voz_proveedor": voz.proveedor_voz(),
        # ¿Todo corre en casa? Sin API key de terceros ni datos que salgan.
        "ia_propia": (PROVEEDOR in provider.PROPIOS or (PROVEEDOR == "mixto" and provider.mixto_es_propio()))
                     and voz.proveedor_voz() in (None, "local", "embebido"),
        "acciones": ACCIONES,
        "aprendizaje": APRENDER,
        "clave_interna": bool(CLAVE_INTERNA),
        "registra_preguntas": os.environ.get("VSV_AI_NO_REGISTRAR") != "1",
        # Railway la pone sola: dice qué commit está corriendo, sin necesitar una sesión.
        "version": os.environ.get("RAILWAY_GIT_COMMIT_SHA", "")[:7],
        "modelos": ([m["nombre"] for m in provider.modelos_disponibles()]
                    if disponible and PROVEEDOR == "ollama" else []),
    }

    # Con Ollama sale gratis comprobar que el modelo configurado esté bajado:
    # si no, cada pregunta daría un 404 que parece «el asistente no responde».
    if PROVEEDOR == "ollama" and disponible:
        bajados = respuesta["modelos"]
        respuesta["modelo_existe"] = any(m == MODELO or m.split(":")[0] == MODELO for m in bajados)
        if not respuesta["modelo_existe"]:
            log.warning("El modelo %s no está en Ollama. Hay: %s. Correr: ollama pull %s",
                        MODELO, ", ".join(bajados) or "ninguno", MODELO)
    if PROVEEDOR == "mixto":
        # El motor responde siempre; esto dice si detrás hay un modelo de lenguaje
        # para lo que el motor no sabe. Sin él, el asistente funciona como «vsv».
        quien, cual, umbral = provider.config_respaldo()
        respuesta["respaldo"] = {
            "proveedor": quien, "modelo": cual, "segunda_opinion_bajo": umbral or None,
            "alcanzable": provider.esta_disponible(proveedor=quien) if quien != "groq" else bool(os.environ.get("GROQ_API_KEY")),
        }
    respuesta["conversaciones_en_memoria"] = len(memoria)

    if verificar_modelo and PROVEEDOR == "groq":
        catalogo = provider.modelos_groq()
        if catalogo:
            respuesta["modelo_existe"] = MODELO in catalogo
            respuesta["modelos"] = catalogo
            if MODELO not in catalogo:
                # El aviso importa: sin él, el síntoma es un 404 por consulta
                # que parece un problema de red o de clave.
                log.warning("El modelo %s ya no está en Groq. Disponibles: %s",
                            MODELO, ", ".join(catalogo[:6]))

    return respuesta


@app.post("/api/chat", response_model=RespuestaChat)
def chat(peticion: PeticionChat, sesion: Sesion = Depends(_sesion)):
    if not VSV_API_URL:
        raise HTTPException(503, "El asistente no está configurado (falta VSV_API_URL).")
    if not provider.esta_disponible(proveedor=PROVEEDOR):
        # 503 y no 500: es temporal y el frontend puede decir «vuelve a intentar».
        raise HTTPException(503, "El asistente no está disponible en este momento.")
    # El motor propio ya lo pregunta en cada mensaje (motor/memoria.py). Con otro
    # proveedor nadie lo haría, y una sesión de no administrador llegaría al modelo.
    if PROVEEDOR not in ("vsv", "mixto"):
        _comprobar_administrador(sesion)

    orquestador = Orquestador(
        modelo=MODELO,
        proveedor=PROVEEDOR,
        cliente=ClienteVsvPro(sesion=sesion.session_id, empresa_id=sesion.empresa_id),
        memoria=memoria,
        acciones=ACCIONES,
        propuestas=propuestas,
        sesion=sesion.session_id,
        usuario=peticion.usuario,
        modo=peticion.modo,
        aprendizaje=APRENDER,
    )
    # La conversación se guarda por usuario: si se indexara solo por
    # conversacion_id, dos usuarios con el id "default" compartirían el hilo —y
    # con él, los datos ya consultados.
    id_hilo = f"{sesion.session_id}:{peticion.conversacion_id}"
    resultado = orquestador.responder(peticion.mensaje, id_conversacion=id_hilo)

    return RespuestaChat(
        respuesta=resultado.texto,
        herramienta=resultado.traza.herramienta,
        ms=resultado.traza.ms_modelo + resultado.traza.ms_herramienta,
        modelo=resultado.traza.respaldo or MODELO,
        propuesta=resultado.propuesta.publica() if resultado.propuesta else None,
        aprendizaje=resultado.aprendizaje,
    )


# ─────────────────────────────────────────────────────────────────────────────
# ENTRENAR · un candidato con lo aprobado en la base
# ─────────────────────────────────────────────────────────────────────────────
# Solo guarda un candidato con sus mediciones: activarlo es otro paso, de una persona,
# y lo controla la API de VSV PRO. Corre en otro proceso y de a uno: un entrenamiento
# ocupa un núcleo cerca de un minuto y el servicio tiene un solo worker.
_entrenando = threading.Lock()
TIEMPO_LIMITE_ENTRENAR_S = 140


@app.post("/api/entrenar")
def entrenar(sesion: Sesion = Depends(_administrador)):
    if not _entrenando.acquire(blocking=False):
        raise HTTPException(400, "Ya hay un entrenamiento en curso. Espera a que termine.")
    try:
        cliente = ClienteVsvPro(sesion=sesion.session_id, empresa_id=sesion.empresa_id)

        def leer(ruta: str) -> dict:
            r = cliente.pedir("GET", ruta)
            if r.sin_acceso:
                raise HTTPException(400, "Esto lo administra la organización dueña de VSV.")
            if not r.ok or not isinstance(r.datos, dict):
                raise HTTPException(503, "No pude leer la memoria del asistente.")
            return r.datos

        estado = leer("/api/asistente/ia/estado")
        entrada = {"ejemplos": leer("/api/asistente/ia/ejemplos/entrenamiento").get("ejemplos", []),
                   "base": leer("/api/asistente/ia/base"), "activo": None}
        if not entrada["ejemplos"]:
            raise HTTPException(400, "No hay frases aprobadas con qué entrenar.")
        if estado.get("modelo"):
            activo = leer(f"/api/asistente/ia/modelos/{estado['modelo']['id']}/artefacto")
            entrada["activo"] = {"artefacto": activo["artefacto"], "sha256": activo["sha256"], "version": activo.get("version")}

        with tempfile.TemporaryDirectory() as carpeta:
            ida, vuelta = Path(carpeta) / "entrada.json", Path(carpeta) / "salida.json"
            ida.write_text(json.dumps(entrada, ensure_ascii=False), encoding="utf-8")
            try:
                proceso = subprocess.run(
                    [sys.executable, "-m", "motor.candidato", str(ida), str(vuelta)],
                    cwd=str(Path(__file__).resolve().parent.parent), capture_output=True, text=True,
                    timeout=TIEMPO_LIMITE_ENTRENAR_S)
            except subprocess.TimeoutExpired:
                raise HTTPException(503, "El entrenamiento demoró demasiado.")
            if proceso.returncode != 0:
                log.error("Falló el entrenamiento: %s", (proceso.stderr or "")[-800:])
                raise HTTPException(503, "El entrenamiento falló. Quedó en los registros de VSV AI.")
            candidato = json.loads(vuelta.read_text(encoding="utf-8"))

        r = cliente.pedir("POST", "/api/asistente/ia/modelos", cuerpo=candidato)
        if not r.ok:
            raise HTTPException(503, "Entrené el modelo, pero no pude guardarlo.")
        return r.datos
    finally:
        _entrenando.release()


# ─────────────────────────────────────────────────────────────────────────────
# ACCIONES · confirmar o cancelar lo que el asistente dejó armado
# ─────────────────────────────────────────────────────────────────────────────
def _tras_la_accion(propuesta) -> None:
    """El resultado entra a la conversación: «¿a qué hora quedó?» después de
    confirmar tiene que saber de qué reunión se habla."""
    if propuesta.hilo and propuesta.resultado:
        memoria.obtener(propuesta.hilo).agregar("assistant", propuesta.resultado)


@app.post("/api/acciones/{id_propuesta}/confirmar")
def confirmar(id_propuesta: str, sesion: Sesion = Depends(_administrador)):
    estaba = propuestas.obtener(id_propuesta, sesion.session_id)
    ya_resuelta = estaba is not None and estaba.estado != "pendiente"
    p = propuestas.confirmar(
        id_propuesta, sesion.session_id,
        ClienteVsvPro(sesion=sesion.session_id, empresa_id=sesion.empresa_id),
    )
    if p is None:
        # Vencida, de otra sesión o inexistente: las tres se ven igual.
        raise HTTPException(404, "Esa acción ya no está disponible. Pídemela de nuevo.")
    if not ya_resuelta:
        log.info("Acción %s %s → %s", p.accion, p.id[:8], p.estado)
        _tras_la_accion(p)
    return {"propuesta": p.publica(), "respuesta": p.resultado}


@app.post("/api/acciones/{id_propuesta}/cancelar")
def cancelar(id_propuesta: str, sesion: Sesion = Depends(_administrador)):
    estaba = propuestas.obtener(id_propuesta, sesion.session_id)
    ya_resuelta = estaba is not None and estaba.estado != "pendiente"
    p = propuestas.cancelar(id_propuesta, sesion.session_id)
    if p is None:
        raise HTTPException(404, "Esa acción ya no está disponible.")
    if not ya_resuelta:
        _tras_la_accion(p)
    return {"propuesta": p.publica(), "respuesta": p.resultado}


# ─────────────────────────────────────────────────────────────────────────────
# RESUMEN DEL DÍA · el asistente habla primero
# ─────────────────────────────────────────────────────────────────────────────
@app.post("/api/resumen")
def resumen(peticion: PeticionResumen, sesion: Sesion = Depends(_administrador)):
    if not VSV_API_URL:
        raise HTTPException(503, "El asistente no está configurado (falta VSV_API_URL).")
    if not provider.esta_disponible(proveedor=PROVEEDOR):
        raise HTTPException(503, "El asistente no está disponible en este momento.")
    r = armar_resumen(
        cliente=ClienteVsvPro(sesion=sesion.session_id, empresa_id=sesion.empresa_id),
        modelo=MODELO, proveedor=PROVEEDOR, memoria=memoria,
        id_conversacion=f"{sesion.session_id}:{peticion.conversacion_id}",
        usuario=peticion.usuario, modo=peticion.modo, acciones=ACCIONES,
    )
    return {"respuesta": r.texto, "ms": r.ms, "secciones": r.secciones, "modelo": MODELO}


@app.post("/api/transcribir", response_model=RespuestaTranscribir)
def transcribir(peticion: PeticionTranscribir, sesion: Sesion = Depends(_administrador)):
    """Audio del micrófono → texto. La sesión se valida contra la API ANTES de mandar
    el audio a un tercero: con una inventada, cualquiera gastaría la cuota de Groq."""
    try:
        resultado = voz.transcribir(peticion.audio_base64, peticion.formato)
    except voz.ErrorVoz as e:
        raise HTTPException(e.status, str(e))
    return RespuestaTranscribir(texto=resultado.texto, ms=resultado.ms,
                                modelo=resultado.modelo)


@app.delete("/api/chat/{conversacion_id}")
def olvidar(conversacion_id: str, sesion: Sesion = Depends(_administrador)):
    memoria.olvidar(f"{sesion.session_id}:{conversacion_id}")
    return {"ok": True}
