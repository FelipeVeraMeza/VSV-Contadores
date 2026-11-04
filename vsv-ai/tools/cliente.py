# =============================================================================
# CLIENTE DE HERRAMIENTAS · el puente hacia VSV PRO
# -----------------------------------------------------------------------------
# ESTA ES LA DECISIÓN MÁS IMPORTANTE DEL PROYECTO, y conviene dejarla escrita
# donde se implementa:
#
# Las herramientas llaman a la API de VSV PRO. NO a PostgreSQL.
#
# La tentación de conectarse directo a la base es fuerte: es más rápido y ahorra
# un salto de red. Pero los permisos —puedeVerEmpresa, empresasVisibles, el
# aislamiento por organización— ya existen en VSV PRO y llevan meses
# corrigiéndose. Reimplementarlos acá daría dos sistemas que se desincronizan, y
# el día que diverjan el síntoma es una fuga de datos entre empresas.
#
# Con este diseño, saltarse el aislamiento no es difícil: es imposible. El token
# del usuario viaja en cada llamada y la API decide qué puede ver.
# =============================================================================
from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Any

from tools.catalogo import POR_NOMBRE

TIEMPO_LIMITE_S = 20


@dataclass
class ResultadoHerramienta:
    ok: bool
    datos: Any = None
    error: str | None = None
    # Distingue "no tienes permiso" de "se cayó la API". El modelo tiene que
    # decir cosas distintas en cada caso, y confundirlos es justamente lo que
    # mide 04-comportamiento-ante-negativas.json.
    sin_acceso: bool = False


class ClienteVsvPro:
    """Llama a VSV PRO con la sesión del usuario.

    OJO CON LAS CABECERAS: VSV PRO no usa `Authorization: Bearer`. La sesión
    viaja en `x-session-id` y se valida contra la tabla `sessions`
    (src/middleware/auth.js). La empresa activa va en `x-company-id`, y de ella
    dependen los permisos por empresa.

    Mandar Bearer daría 401 en todas las consultas: el middleware ni siquiera lo
    mira.
    """

    def __init__(self, base_url: str | None = None, sesion: str | None = None,
                 empresa_id: str | None = None):
        self.base_url = (base_url or os.environ.get("VSV_API_URL", "")).rstrip("/")
        self.sesion = sesion
        self.empresa_id = empresa_id

    def ejecutar(self, nombre: str, parametros: dict[str, Any]) -> ResultadoHerramienta:
        # Las ACCIONES no pasan por acá: solo se ejecutan confirmadas, por
        # tools/acciones.py. Si llegaran a `ejecutar`, se rechazan.
        herramienta = POR_NOMBRE.get(nombre)
        if herramienta is None:
            return ResultadoHerramienta(ok=False, error=f"herramienta desconocida: {nombre}")

        metodo, ruta = herramienta.endpoint.split(" ", 1)
        parametros = dict(parametros or {})

        # Parámetros de RUTA (/libro/:libro). Van en la ruta, no en la query, y
        # sin ellos la llamada no tiene sentido: se corta antes de salir.
        for nombre_param in re.findall(r":(\w+)", ruta):
            valor = parametros.pop(nombre_param, None)
            if valor in (None, ""):
                return ResultadoHerramienta(ok=False, error=f"falta el parámetro {nombre_param}")
            ruta = ruta.replace(f":{nombre_param}", urllib.parse.quote(str(valor), safe=""))

        # LA EMPRESA LA PONE EL CLIENTE, desde el selector del usuario. Si el
        # modelo la mandara, se ignora: no puede elegir otra empresa.
        if herramienta.empresa_param:
            parametros.pop(herramienta.empresa_param, None)
            if not self.empresa_id:
                return ResultadoHerramienta(ok=False, error=(
                    "no hay una empresa seleccionada. Pídele al usuario que elija la "
                    "empresa en el selector de arriba y vuelva a preguntar"))
            parametros[herramienta.empresa_param] = self.empresa_id

        r = self.pedir(metodo, ruta, params=parametros)
        if r.ok:
            r.datos = sin_identificadores(depurar(r.datos, herramienta.campos, herramienta.omitir))
        return r

    def pedir(self, metodo: str, ruta: str, *, params: dict[str, Any] | None = None,
              cuerpo: dict[str, Any] | None = None) -> ResultadoHerramienta:
        """Una llamada a la API de VSV PRO con la sesión del usuario.

        Es lo que usan las consultas (`ejecutar`) y las acciones confirmadas
        (tools/acciones.py). Las dos pasan por acá para que no haya un segundo
        camino hacia la API con otras cabeceras o sin la sesión."""
        # VSV_API_URL suele venir con el /api incluido —es la misma dirección
        # que usa el frontend— y las rutas del catálogo también lo llevan. Sin
        # esto queda /api/api/cobros/resumen y TODAS las herramientas dan 404.
        base = self.base_url
        if base.endswith("/api") and ruta.startswith("/api/"):
            ruta = ruta[4:]
        url = f"{base}{ruta}"
        if params:
            url += "?" + urllib.parse.urlencode(
                {k: ("true" if v is True else "false" if v is False else v)
                 for k, v in params.items()}
            )

        cabeceras = {"Accept": "application/json"}
        if self.sesion:
            cabeceras["x-session-id"] = self.sesion
        if self.empresa_id:
            cabeceras["x-company-id"] = self.empresa_id
        datos = None
        if cuerpo is not None:
            datos = json.dumps(cuerpo).encode("utf-8")
            cabeceras["Content-Type"] = "application/json"

        try:
            peticion = urllib.request.Request(url, data=datos, headers=cabeceras, method=metodo)
            with urllib.request.urlopen(peticion, timeout=TIEMPO_LIMITE_S) as r:
                return ResultadoHerramienta(ok=True, datos=json.loads(r.read().decode("utf-8") or "{}"))
        except urllib.error.HTTPError as e:
            if e.code in (401, 403):
                return ResultadoHerramienta(
                    ok=False, sin_acceso=True,
                    error="El usuario no tiene acceso a esa información.",
                )
            # En una escritura, el 400 trae el motivo de negocio («La fecha de
            # la reunión ya pasó») y es justo lo que hay que decirle al usuario.
            mensaje = None
            try:
                mensaje = json.loads(e.read().decode("utf-8")).get("message")
            except Exception:
                pass
            if e.code == 400 and isinstance(mensaje, str):
                return ResultadoHerramienta(ok=False, error=mensaje[:300])
            return ResultadoHerramienta(ok=False, error=f"la API respondió {e.code}")
        except (urllib.error.URLError, OSError, json.JSONDecodeError) as e:
            return ResultadoHerramienta(ok=False, error=f"no se pudo consultar: {e}")


def depurar(datos: Any, campos: tuple[str, ...] | None, omitir: tuple[str, ...] = ()) -> Any:
    """Deja pasar al modelo solo lo declarado en el catálogo.

    · `omitir`: claves de primer nivel que se descartan enteras.
    · `campos`: en TODA lista de objetos (a cualquier profundidad), cada
      elemento se reduce a esos campos. «orig>alias» renombra: sirve para que
      `descripcion` —que resumir.py descarta por ruido— llegue como `glosa`.

    Es privacidad, no estética: el modelo corre en un servidor externo y no
    tiene por qué ver la dirección o la previsión de un trabajador para decir
    cuántos hay."""
    if isinstance(datos, dict):
        return {k: depurar(v, campos, ()) for k, v in datos.items() if k not in omitir}
    if isinstance(datos, list):
        if campos and any(isinstance(x, dict) for x in datos):
            pares = [(c.split(">")[0], c.split(">")[-1]) for c in campos]
            return [{alias: x[orig] for orig, alias in pares if orig in x}
                    if isinstance(x, dict) else x for x in datos]
        return [depurar(x, campos, ()) for x in datos]
    return datos


# Campos que no le hacen falta a ninguna respuesta, en cualquier herramienta y a
# cualquier profundidad: 15 herramientas no declaran `campos`, y con un modelo externo
# eso salía del país. `porRut` y compañía son listas agrupadas, no el dato: se dejan.
_CAMPO_SENSIBLE = re.compile(
    r"^(rut|run|dv)($|_)|_rut($|_)|clave|contrase|password|passwd|credencial|token|session|sesion_id|api_?key|secret",
    re.IGNORECASE)
_RUT_CAMELLO = re.compile(r"^rut[A-Z]|[a-z]Rut$")      # sin ignorar mayúsculas: «ruta» no es un RUT
_RUT_EN_TEXTO = re.compile(r"\b\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b")


def sin_identificadores(datos: Any) -> Any:
    if isinstance(datos, dict):
        return {k: sin_identificadores(v) for k, v in datos.items()
                if isinstance(v, (dict, list)) or not (_CAMPO_SENSIBLE.search(k) or _RUT_CAMELLO.search(k))}
    if isinstance(datos, list):
        return [sin_identificadores(x) for x in datos]
    if isinstance(datos, str):
        return _RUT_EN_TEXTO.sub("[rut]", datos)
    return datos


class ClienteSimulado:
    """Para el benchmark y las pruebas: devuelve datos fijos sin tocar la red.

    El benchmark mide si el modelo ELIGE bien la herramienta y arma bien los
    parámetros. Si dependiera de la API real, una caída de red se registraría
    como fallo del modelo y la medición no valdría."""

    def __init__(self, respuestas: dict[str, Any] | None = None):
        self.respuestas = respuestas or {}
        self.llamadas: list[tuple[str, dict]] = []

    def ejecutar(self, nombre: str, parametros: dict[str, Any]) -> ResultadoHerramienta:
        self.llamadas.append((nombre, parametros))
        if nombre in self.respuestas:
            return ResultadoHerramienta(ok=True, datos=self.respuestas[nombre])
        return ResultadoHerramienta(ok=False, error="sin datos simulados para esta herramienta")
