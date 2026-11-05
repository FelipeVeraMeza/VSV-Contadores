# =============================================================================
# ENFOCAR Y BUSCAR NOMBRES · responder con la fila y la columna que se preguntó
# -----------------------------------------------------------------------------
# Lo que importa: que responda el dato pedido, que no recorte lo que no debe, y sobre
# todo que NO conteste con la fila equivocada: una palabra suelta no basta.
#
#   python tests/test_enfocar.py
# =============================================================================
from __future__ import annotations

import os
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))
for _f in (sys.stdout, sys.stderr):
    if hasattr(_f, "reconfigure"):
        _f.reconfigure(encoding="utf-8", errors="replace")

os.environ["VSV_API_URL"] = "https://ejemplo-vsv.test/api"

from core.orchestrator import Orquestador  # noqa: E402
from memory.conversation import Memoria  # noqa: E402
from motor import enfocar  # noqa: E402
from tools.acciones import Propuestas  # noqa: E402
from tools.cliente import ResultadoHerramienta  # noqa: E402

fallos: list[str] = []
pruebas = 0


def revisar(descripcion: str, condicion: bool, detalle: str = "") -> None:
    global pruebas
    pruebas += 1
    print(f"  {'ok  ' if condicion else 'FALLA'} {descripcion}" + (f"\n        {detalle}" if detalle and not condicion else ""))
    if not condicion:
        fallos.append(descripcion)


DOCS = {"ok": True, "documentos": [
    {"folio": "7003", "tipo_dte": 33, "razon_social": "Envases del Sur", "monto_neto": "150000", "monto_total": "178500"},
    {"folio": "7002", "tipo_dte": 33, "razon_social": "Gas Andino", "monto_neto": "250000", "monto_total": "297500"},
    {"folio": "7001", "tipo_dte": 33, "razon_social": "Molino Harina Fina", "monto_neto": "600000", "monto_total": "714000"},
]}
REUNIONES = {"reuniones": [
    {"titulo": "Reunión de equipo", "iniciaAt": "2026-11-05T13:00:00.000Z", "duracionMin": 30, "estado": "agendada"},
    {"titulo": "Presentación a Marta", "iniciaAt": "2026-11-06T18:30:00.000Z", "duracionMin": 45, "estado": "agendada"},
]}
COBROS = {"cobros": [
    {"razonSocial": "Ferretería Tornillo Feliz SpA", "plan": "Plan Básico", "montoEsperado": 50000, "montoBruto": 59500, "estado": "PAGADA", "folio": "5001"},
    {"razonSocial": "Constructora Roble Alto SpA", "plan": "Plan Full", "montoEsperado": 150000, "montoBruto": 178500, "estado": "POR_EMITIR", "folio": None},
]}
F29 = {"declaraciones": [
    {"razon_social": "Panadería Aromo", "estado": "declarado", "total_pagar": "285000"},
    {"razon_social": "Transportes Cóndor", "estado": "guardado", "total_pagar": "304000"},
]}

print("\n· la fila y la columna pedidas")
revisar("«qué folio tiene lo de gas andino»", "7002" in (enfocar.responder("consultar_documentos_recibidos", DOCS, "qué folio tiene lo de gas andino") or ""))
r = enfocar.responder("consultar_documentos_recibidos", DOCS, "de quién es el folio 7001") or ""
revisar("un número exacto también filtra", "Molino" in r and "Gas" not in r, r)
r = enfocar.responder("consultar_cobros", COBROS, "qué plan tiene la constructora roble") or ""
revisar("el plan de esa empresa", "Plan Full" in r and "Básico" not in r, r)
r = enfocar.responder("consultar_reuniones", REUNIONES, "cuánto dura la de marta") or ""
revisar("cuánto dura esa reunión", "45" in r and "30" not in r, r)
r = enfocar.responder("consultar_cobros", COBROS, "folio de la constructora roble") or ""
revisar("si la columna está vacía, lo dice y no inventa", "no lo tengo registrado" in r, r)

print("\n· no recorta lo que no debe")
revisar("«qué reuniones hay» no filtra por la palabra reunión", enfocar.responder("consultar_reuniones", REUNIONES, "qué reuniones tenemos en agenda") is None)
revisar("«muéstrame los documentos» tampoco", enfocar.responder("consultar_documentos_recibidos", DOCS, "muéstrame los documentos") is None)
revisar("una palabra que no calza con nadie no inventa una fila", enfocar.responder("consultar_documentos_recibidos", DOCS, "lo de la frutería naranjos") is None)
revisar("sin filas, nada", enfocar.responder("consultar_cobros", {"cobros": []}, "plan de roble") is None)
revisar("un resumen sin filas sigue su redacción normal", enfocar.responder("consultar_deudas", {"total": 3, "vencidos": 1}, "cuánto debe roble") is None)

print("\n· las sumas")
r = enfocar.responder("consultar_f29", F29, "cuánto hay por pagar en F29") or ""
revisar("el total a pagar del F29", "589.000" in r, r)


class Api:
    sesion = "s"

    def __init__(self, empresas=(), personas=()):
        self.empresas, self.personas, self.llamadas = list(empresas), list(personas), []

    def pedir(self, metodo, ruta, *, params=None, cuerpo=None):
        return ResultadoHerramienta(ok=True, datos={"conocimientos": []})

    def ejecutar(self, nombre, p):
        self.llamadas.append((nombre, dict(p)))
        # Como la API: no distingue mayúsculas, pero sí las tildes.
        q = str(p.get("q", "")).lower()
        datos = {
            "buscar_empresa": {"empresas": [e for e in self.empresas if q in e["razonSocial"].lower()]},
            "consultar_personas": {"personas": [x for x in self.personas if q in x.get("buscable", x["nombreCompleto"]).lower()]},
            "consultar_cobros": COBROS, "consultar_f29": F29,
        }.get(nombre, {"ok": True})
        return ResultadoHerramienta(ok=True, datos=datos)


def preguntar(texto, api):
    o = Orquestador(modelo="vsv-motor", proveedor="vsv", cliente=api, memoria=Memoria(), aprendizaje=True, acciones=True, propuestas=Propuestas(), sesion="s")
    return o._ciclo(texto, id_conversacion="h").texto


TOMAS = {"nombreCompleto": "Tomás Cóndor Díaz", "estado": "activo", "telefonos": ["+56911110002"], "correos": ["tomas@x.test"], "rubro": None, "necesidad": None}
print("\n· un nombre que el modelo no conoce se busca en los datos")
r = preguntar("dame el fono de tomás cóndor", Api(personas=[TOMAS]))
revisar("encuentra a la persona y da el teléfono", "+56911110002" in r, r)
r = preguntar("correo de tomás cóndor", Api(personas=[TOMAS]))
revisar("«correo de X» es su correo, no un borrador", "tomas@x.test" in r and "Asunto" not in r, r)
r = preguntar("qué plan tiene ferretería tornillo", Api(empresas=[{"razonSocial": "Ferretería Tornillo Feliz SpA", "activo": True}]))
revisar("encuentra la empresa y va a sus cobros", "Plan Básico" in r and "Full" not in r, r)
a = Api(empresas=[{"razonSocial": "Transportes Cóndor Nevado Ltda", "activo": True}], personas=[TOMAS])
preguntar("transportes cóndor ya presentó el iva de octubre", a)
revisar("busca con las tildes como se escribieron", a.llamadas[0] == ("buscar_empresa", {"q": "cóndor"}), str(a.llamadas))
revisar("y no responde con la persona que se apellida igual", not any(n == "consultar_personas" for n, _ in a.llamadas), str(a.llamadas))

print("\n· no contesta con lo equivocado")
r = preguntar("quién riega las plantas de la oficina", Api())
revisar("nadie con ese nombre: no lo sabe y pide que le enseñen", "Qué debería responder" in r, r)
a = Api(personas=[{**TOMAS, "buscable": "Tomás oficina virtual"}])
r = preguntar("quién tiene la oficina virtual contratada", a)
revisar("la palabra debe estar en el NOMBRE, no en cualquier campo", "Tomás" not in r, r)
a = Api(empresas=[{"razonSocial": "Imprenta Papel Veloz EIRL", "activo": True}])
r = preguntar("qué papeleo es ese que le dicen FIE", a)
revisar("encontrar algo parecido no alcanza si no se pide nada de eso", "Imprenta" not in r, r)
a = Api()
preguntar("¿Cuándo vence el F29?", a)
revisar("lo que está en la base no se busca como un nombre", a.llamadas == [], str(a.llamadas))

print(f"\n{pruebas - len(fallos)}/{pruebas} pruebas pasaron")
sys.exit(1 if fallos else 0)
