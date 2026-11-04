# =============================================================================
# MEMORIA · de dónde saca el motor lo que sabe
# -----------------------------------------------------------------------------
# La base de conocimiento, las reglas y el modelo entrenado viven en la base de VSV
# PRO. VSV AI no tiene credenciales: los pide por la API, con la sesión de quien
# pregunta, así que un no administrador o una sesión inventada reciben un rechazo
# antes de que el motor haga nada.
#
# EN CADA PREGUNTA se hace una sola llamada (/ia/estado), que trae las reglas al día
# y las versiones. La base y el modelo solo se vuelven a bajar si cambiaron.
#
# SI LA API FALLA
#   · Ya había una copia en memoria → se sigue con ella, avisando en las respuestas
#     legales que puede no estar al día.
#   · No hay copia (recién arrancó) → mensaje claro. No se responde con otra cosa.
#   · VSV_AI_SEMILLA=1 → usa los archivos de semilla. Es para pruebas locales.
#
# Si la base se cae del todo, el backend tampoco puede validar la sesión y la pregunta
# ni siquiera llega acá; la copia sirve para fallas parciales de la API.
# =============================================================================
from __future__ import annotations

import base64
import contextvars
import hashlib
import logging
import os
import threading
from contextlib import contextmanager
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

from motor.aprendizaje import Regla
from motor.clasificador import Clasificador
from motor.conocimiento import Base

log = logging.getLogger("vsv-ai.memoria")

RUTA_MODELO = Path(__file__).parent / "modelo.json"
AVISO_COPIA = "Ojo: no pude revisar si esto cambió y te respondo con mi última copia. "
MAX_SESIONES = 500


class SinAcceso(Exception):
    """La API rechazó la sesión: no es administrador, o la sesión no vale."""


class NoDisponible(Exception):
    """No se pudo leer la memoria y no hay copia con qué seguir."""


@dataclass
class MemoriaMotor:
    """Lo que el motor usa para responder UNA pregunta."""
    base: Base | None = None
    clasificador: Clasificador | None = None
    reglas: list[Regla] = field(default_factory=list)
    origen: str = "semilla"             # api | copia | semilla
    modelo_version: int | None = None
    aviso: str = ""
    traza: dict = field(default_factory=dict)


_actual: contextvars.ContextVar[MemoriaMotor | None] = contextvars.ContextVar("vsv_memoria", default=None)
_SIN_CONTEXTO = MemoriaMotor()


def actual() -> MemoriaMotor:
    return _actual.get() or _SIN_CONTEXTO


@contextmanager
def usando(memoria: MemoriaMotor):
    ficha = _actual.set(memoria)
    try:
        yield memoria
    finally:
        _actual.reset(ficha)


def anotar(**datos) -> None:
    """Lo que el motor entendió, para registrarlo después de responder."""
    actual().traza.update(datos)


@lru_cache(maxsize=1)
def modelo_semilla() -> Clasificador:
    return Clasificador.cargar(RUTA_MODELO)


def clasificador() -> Clasificador:
    return actual().clasificador or modelo_semilla()


def semilla_permitida() -> bool:
    return os.environ.get("VSV_AI_SEMILLA") == "1"


def regla_desde_api(r: dict) -> Regla:
    return Regla(r["tipo"], r["origen"], r["destino"], id=r.get("id"), alcance=r.get("alcance") or "equipo",
                 autor=r.get("autor"))


class Almacen:
    """Las copias en memoria de este proceso: una base por organización y un modelo."""

    def __init__(self) -> None:
        self._candado = threading.Lock()
        self._bases: dict[str, tuple[str, Base]] = {}
        self._modelo: tuple[str, int | None, Clasificador] | None = None
        self._sesiones: dict[str, tuple[str, list[Regla]]] = {}

    def preparar(self, cliente) -> MemoriaMotor:
        sesion = getattr(cliente, "sesion", None) or ""
        estado = cliente.pedir("GET", "/api/asistente/ia/estado")
        if estado.sin_acceso:
            raise SinAcceso()
        if not estado.ok or not isinstance(estado.datos, dict):
            log.warning("No pude leer el estado de la memoria: %s", estado.error)
            return self._respaldo(sesion)

        datos = estado.datos
        org = datos.get("organizacionId") or ""
        reglas = [regla_desde_api(r) for r in datos.get("reglas") or []]
        base, base_vieja = self._base_de(cliente, org, (datos.get("base") or {}).get("version"))
        modelo, modelo_viejo = self._modelo_de(cliente, datos.get("modelo"))
        if base is None or modelo is None:
            return self._respaldo(sesion)

        with self._candado:
            if len(self._sesiones) >= MAX_SESIONES and sesion not in self._sesiones:
                self._sesiones.pop(next(iter(self._sesiones)))
            self._sesiones[sesion] = (org, reglas)
        vieja = base_vieja or modelo_viejo
        return MemoriaMotor(base=base, clasificador=modelo[2], reglas=reglas, origen="copia" if vieja else "api",
                            modelo_version=modelo[1], aviso=AVISO_COPIA if vieja else "")

    def _base_de(self, cliente, org: str, version: str | None) -> tuple[Base | None, bool]:
        with self._candado:
            guardada = self._bases.get(org)
        if guardada and guardada[0] == version:
            return guardada[1], False
        r = cliente.pedir("GET", "/api/asistente/ia/base")
        if not r.ok or not isinstance(r.datos, dict):
            log.warning("No pude leer la base: %s", r.error)
            return (guardada[1], True) if guardada else (None, False)
        base = Base.desde_api(r.datos)
        with self._candado:
            self._bases[org] = (version or "", base)
        log.info("Base de conocimiento cargada: %d preguntas", len(base.entradas))
        return base, False

    def _modelo_de(self, cliente, meta: dict | None) -> tuple[tuple | None, bool]:
        with self._candado:
            guardado = self._modelo
        if not meta:
            log.warning("No hay ningún modelo activo en la base")
            return (guardado, True) if guardado else (None, False)
        if guardado and guardado[0] == meta.get("sha256"):
            return guardado, False
        r = cliente.pedir("GET", f"/api/asistente/ia/modelos/{meta['id']}/artefacto")
        if not r.ok or not isinstance(r.datos, dict):
            log.warning("No pude bajar el modelo: %s", r.error)
            return (guardado, True) if guardado else (None, False)
        crudo = base64.b64decode(r.datos.get("artefacto") or "")
        if hashlib.sha256(crudo).hexdigest() != meta.get("sha256"):
            log.error("El modelo bajado no coincide con su huella: no se usa")
            return (guardado, True) if guardado else (None, False)
        nuevo = (meta["sha256"], meta.get("version"), Clasificador.desde_bytes(crudo))
        with self._candado:
            self._modelo = nuevo
        log.info("Modelo v%s cargado", meta.get("version"))
        return nuevo, False

    def _respaldo(self, sesion: str) -> MemoriaMotor:
        with self._candado:
            conocida = self._sesiones.get(sesion)
            guardada = self._bases.get(conocida[0]) if conocida else None
            modelo = self._modelo
        if guardada and modelo:
            return MemoriaMotor(base=guardada[1], clasificador=modelo[2], reglas=conocida[1], origen="copia",
                                modelo_version=modelo[1], aviso=AVISO_COPIA)
        if semilla_permitida():
            return MemoriaMotor(origen="semilla")
        raise NoDisponible()


almacen = Almacen()
