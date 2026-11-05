# =============================================================================
# PRUEBAS DE ACCESO · ninguna ruta atiende a quien no es administrador
# -----------------------------------------------------------------------------
# Se levanta la aplicación REAL con TestClient y solo se simula la respuesta de VSV
# PRO. Cada ruta se prueba con los tres casos que importan:
#   · sesión inventada: la API responde 401
#   · sesión válida de alguien que no es administrador: la API responde 403
#   · la API no contesta: no se sabe quién es, así que tampoco pasa
#
# Hallado el 04-11-2026: /api/resumen entregaba reuniones, tareas y cobranza a un no
# administrador, y /api/transcribir mandaba a Groq el audio de una sesión inventada.
#
# Sin red: si algo intentara salir de verdad, la prueba falla.
#
#   python tests/test_acceso_rutas.py
# =============================================================================
from __future__ import annotations

import base64
import os
import socket
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))
for _f in (sys.stdout, sys.stderr):
    if hasattr(_f, "reconfigure"):
        _f.reconfigure(encoding="utf-8", errors="replace")

# Se configura ANTES de importar la app: las variables se leen al importar.
os.environ["VSV_API_URL"] = "https://ejemplo-vsv.test/api"
os.environ["VSV_AI_PROVEEDOR"] = "vsv"
os.environ["VSV_AI_MODELO"] = "vsv-motor"
os.environ.pop("VSV_AI_CLAVE_INTERNA", None)
os.environ["RAILWAY_ENVIRONMENT"] = "production"

try:
    from fastapi.testclient import TestClient
except ImportError:
    raise SystemExit("Falta FastAPI.  pip install -r requirements.txt")

from api import main as api_main  # noqa: E402
from models import voz  # noqa: E402
from tools.cliente import ResultadoHerramienta  # noqa: E402

fallos: list[str] = []
pruebas = 0


def revisar(descripcion: str, condicion: bool, detalle: str = "") -> None:
    global pruebas
    pruebas += 1
    print(f"  {'ok  ' if condicion else 'FALLA'} {descripcion}" + (f"\n        {detalle}" if detalle and not condicion else ""))
    if not condicion:
        fallos.append(descripcion)


class ApiFalsa:
    """Responde lo que VSV PRO respondería a cada tipo de sesión, y anota lo que le piden."""
    llamadas: list[str] = []
    datos_entregados = {"consultar_reuniones": {"_total": 1, "reuniones": [{"titulo": "Reunión privada"}]},
                        "consultar_tareas": {"_total": 1, "tareas": [{"titulo": "Tarea interna"}]},
                        "consultar_metricas": {},
                        "consultar_deudas": {"vencidos": 3, "montoVencido": 900000}}

    def __init__(self, sesion=None, empresa_id=None, base_url=None):
        self.sesion = sesion

    def pedir(self, metodo, ruta, params=None, cuerpo=None):
        ApiFalsa.llamadas.append(ruta)
        if self.sesion == "inventada":
            return ResultadoHerramienta(ok=False, sin_acceso=True, error="401")
        if self.sesion == "no-admin" and ruta.startswith("/api/asistente"):
            return ResultadoHerramienta(ok=False, sin_acceso=True, error="403")
        if self.sesion == "api-caida":
            return ResultadoHerramienta(ok=False, error="no se pudo consultar")
        return ResultadoHerramienta(ok=True, datos={})

    def ejecutar(self, nombre, parametros):
        # Las rutas de datos responden según los permisos, no el rol de la IA: justo por
        # eso no alcanzan para cerrar el acceso.
        ApiFalsa.llamadas.append(nombre)
        return ResultadoHerramienta(ok=True, datos=self.datos_entregados.get(nombre, {}))


audio_enviado: list[str] = []


def _audio_al_tercero(audio, formato):
    audio_enviado.append(formato)
    return voz.Transcripcion("texto", 1, "x")


api_main.ClienteVsvPro = ApiFalsa
voz.transcribir = _audio_al_tercero
_socket_real = socket.socket.connect


def _sin_red(self, direccion):
    # En Windows el bucle de eventos se conecta consigo mismo por 127.0.0.1.
    if isinstance(direccion, tuple) and direccion[0] not in ("127.0.0.1", "::1"):
        raise AssertionError(f"Intentó salir a la red: {direccion}")
    return _socket_real(self, direccion)


socket.socket.connect = _sin_red
cliente = TestClient(api_main.app, raise_server_exceptions=False)
AUDIO = base64.b64encode(b"\x1aE\xdf\xa3" + b"\x00" * 4000).decode()

RUTAS = [
    ("POST", "/api/resumen", {"usuario": "Alguien"}),
    ("POST", "/api/transcribir", {"audio_base64": AUDIO, "formato": "audio/webm"}),
    ("POST", "/api/acciones/una-propuesta/confirmar", None),
    ("POST", "/api/acciones/una-propuesta/cancelar", None),
    ("DELETE", "/api/chat/un-hilo", None),
    ("POST", "/api/entrenar", None),
]


def pedir(metodo, ruta, cuerpo, sesion):
    cabeceras = {"x-session-id": sesion} if sesion else {}
    return cliente.request(metodo, ruta, json=cuerpo, headers=cabeceras)


print("\n· quién NO pasa, ruta por ruta")
for metodo, ruta, cuerpo in RUTAS:
    r = pedir(metodo, ruta, cuerpo, None)
    revisar(f"{ruta} sin sesión → 401", r.status_code == 401, f"{r.status_code}: {r.text[:120]}")
    ApiFalsa.llamadas.clear()
    r = pedir(metodo, ruta, cuerpo, "inventada")
    revisar(f"{ruta} con sesión inventada → 403", r.status_code == 403, f"{r.status_code}: {r.text[:120]}")
    r = pedir(metodo, ruta, cuerpo, "no-admin")
    revisar(f"{ruta} con no administrador → 403", r.status_code == 403, f"{r.status_code}: {r.text[:120]}")
    revisar(f"{ruta} no pidió datos ni escribió antes de rechazar",
            all(x == "/api/asistente/ia/estado" for x in ApiFalsa.llamadas), str(ApiFalsa.llamadas))

print("\n· el chat con el motor propio")
r = pedir("POST", "/api/chat", {"mensaje": "¿cuánto nos deben?"}, "no-admin")
revisar("no administrador: no responde datos", r.status_code == 200 and "solo para administradores" in r.json()["respuesta"], r.text[:200])
r = pedir("POST", "/api/chat", {"mensaje": "¿cuánto nos deben?"}, "inventada")
revisar("sesión inventada: tampoco", r.status_code == 200 and "solo para administradores" in r.json()["respuesta"], r.text[:200])

print("\n· el chat con otro proveedor")
_proveedor = api_main.PROVEEDOR
api_main.PROVEEDOR = "groq"
_disponible = api_main.provider.esta_disponible
api_main.provider.esta_disponible = lambda *a, **k: True
r = pedir("POST", "/api/chat", {"mensaje": "¿cuánto nos deben?"}, "no-admin")
revisar("con Groq también rechaza al no administrador, antes de llamar al modelo", r.status_code == 403, f"{r.status_code}: {r.text[:200]}")
r = pedir("POST", "/api/chat", {"mensaje": "¿cuánto nos deben?"}, "inventada")
revisar("con Groq también rechaza la sesión inventada", r.status_code == 403, f"{r.status_code}: {r.text[:200]}")
api_main.PROVEEDOR = _proveedor
api_main.provider.esta_disponible = _disponible

print("\n· el resumen del día no entrega nada")
ApiFalsa.llamadas.clear()
r = pedir("POST", "/api/resumen", {"usuario": "Alguien"}, "no-admin")
revisar("sin reuniones, tareas ni cobranza",
        not any(x in r.text for x in ("Reunión privada", "Tarea interna", "900000", "900.000")), r.text[:200])
revisar("ni siquiera las consultó", not any(x.startswith("consultar_") for x in ApiFalsa.llamadas), str(ApiFalsa.llamadas))

print("\n· el audio no sale a un tercero")
audio_enviado.clear()
for sesion in (None, "inventada", "no-admin", "api-caida"):
    pedir("POST", "/api/transcribir", {"audio_base64": AUDIO, "formato": "audio/webm"}, sesion)
revisar("ningún audio enviado en los cuatro casos de rechazo", audio_enviado == [], str(audio_enviado))

print("\n· si la API no contesta, nadie pasa")
for metodo, ruta, cuerpo in RUTAS:
    r = pedir(metodo, ruta, cuerpo, "api-caida")
    revisar(f"{ruta} → 503", r.status_code == 503, f"{r.status_code}: {r.text[:120]}")
    revisar(f"{ruta} no filtra el detalle", "no se pudo consultar" not in r.text, r.text[:120])

print("\n· un administrador sigue pasando")
audio_enviado.clear()
r = pedir("POST", "/api/transcribir", {"audio_base64": AUDIO, "formato": "audio/webm"}, "admin")
revisar("/api/transcribir → 200 y envía el audio", r.status_code == 200 and audio_enviado == ["audio/webm"], f"{r.status_code}: {r.text[:120]}")
r = pedir("POST", "/api/resumen", {"usuario": "Alguien"}, "admin")
revisar("/api/resumen → 200", r.status_code == 200, f"{r.status_code}: {r.text[:120]}")
r = pedir("DELETE", "/api/chat/un-hilo", None, "admin")
revisar("/api/chat/{id} DELETE → 200", r.status_code == 200, f"{r.status_code}: {r.text[:120]}")
r = pedir("POST", "/api/acciones/no-existe/confirmar", None, "admin")
revisar("confirmar una acción que no existe → 404, no 403", r.status_code == 404, f"{r.status_code}: {r.text[:120]}")
r = pedir("POST", "/api/acciones/no-existe/cancelar", None, "admin")
revisar("cancelar una acción que no existe → 404, no 403", r.status_code == 404, f"{r.status_code}: {r.text[:120]}")

print("\n· con clave interna, sin ella no se llega ni a preguntar")
api_main.CLAVE_INTERNA = "clave-de-prueba"
ApiFalsa.llamadas.clear()
for metodo, ruta, cuerpo in RUTAS:
    r = pedir(metodo, ruta, cuerpo, "admin")
    revisar(f"{ruta} sin la clave → 403", r.status_code == 403, f"{r.status_code}: {r.text[:120]}")
revisar("no se le preguntó nada a la API", ApiFalsa.llamadas == [], str(ApiFalsa.llamadas))
api_main.CLAVE_INTERNA = ""

print("\n· lo que queda abierto a propósito")
r = cliente.get("/salud")
revisar("/salud responde sin sesión, para Railway", r.status_code == 200)
revisar("y no trae datos de nadie", "conversaciones_en_memoria" in r.json() and "reuniones" not in r.text)
revisar("dice qué versión corre", "version" in r.json())

print("\n· en producción no se publica la lista de rutas")
for ruta in ("/docs", "/redoc", "/openapi.json"):
    r = cliente.get(ruta)
    revisar(f"{ruta} → 404", r.status_code == 404, f"{r.status_code}: {r.text[:120]}")

socket.socket.connect = _socket_real
print(f"\n{pruebas - len(fallos)}/{pruebas} pruebas pasaron")
sys.exit(1 if fallos else 0)
