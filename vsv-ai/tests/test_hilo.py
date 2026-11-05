# =============================================================================
# EL HILO DE LA CONVERSACIÓN · con el orquestador real y datos simulados
# -----------------------------------------------------------------------------
# Lo que importa: que «¿cuánto debe?» después de buscar una empresa hable de esa
# empresa, que cambiar de tema conserve el mes, y que una pregunta no sea una orden.
# Pasa por el orquestador porque el motor lee el hilo de los mensajes que este guarda.
#
#   python tests/test_hilo.py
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


TAREAS = [
    {"titulo": "Revisar balance", "responsableNombre": "Matías Soto", "estado": "pendiente", "prioridad": "media", "venceAt": "2026-11-20T21:00:00.000Z"},
    {"titulo": "Llamar por la deuda", "responsableNombre": "Matías Soto", "estado": "pendiente", "prioridad": "critica", "venceAt": "2026-11-25T21:00:00.000Z"},
    {"titulo": "Enviar F29", "responsableNombre": "Catalina Rojas", "estado": "pendiente", "prioridad": "alta", "venceAt": "2026-11-10T21:00:00.000Z"},
]
COBROS = [
    {"razonSocial": "Panadería Aromo Azul SpA", "montoEsperado": 90000, "montoBruto": 107100, "falta": 107100, "estado": "PENDIENTE_PAGO", "vencido": True, "fechaVencimiento": "2026-10-20T03:00:00.000Z", "folio": "1"},
    {"razonSocial": "Otra Empresa SpA", "montoEsperado": 500000, "montoBruto": 595000, "falta": 595000, "estado": "PENDIENTE_PAGO", "vencido": True, "fechaVencimiento": "2026-10-20T03:00:00.000Z", "folio": "2"},
]
LIQ = [
    {"empleado": "Julia Harina", "cargo": "Maestra", "periodo": "2026-10-01T03:00:00.000Z", "estado": "pagada", "liquido": 770000},
    {"empleado": "Pedro Masa", "cargo": "Ayudante", "periodo": "2026-10-01T03:00:00.000Z", "estado": "pagada", "liquido": 530000},
]


class Api:
    sesion = "s"

    def __init__(self):
        self.llamadas = []

    def pedir(self, metodo, ruta, *, params=None, cuerpo=None):
        return ResultadoHerramienta(ok=True, datos={"conocimientos": []})

    def ejecutar(self, nombre, p):
        self.llamadas.append((nombre, dict(p)))
        datos = {
            "buscar_empresa": {"empresas": [{"razonSocial": "Panadería Aromo Azul SpA", "activo": True}]},
            "consultar_tareas": {"tareas": TAREAS, "_total": 3},
            "consultar_cobros": {"cobros": COBROS, "_total": 2},
            "consultar_deudas": {"total": 10, "vencidos": 4, "montoVencido": 500000, "faltaVencida": 595000, "porEmitir": 3, "pendientePago": 4, "pagada": 3},
            "consultar_f29": {"periodo": p.get("periodo"), "declaraciones": [{"razon_social": "X", "estado": "declarado", "total_pagar": "100"}]},
            "consultar_previred": {"periodo": p.get("periodo"), "planillas": [{"razon_social": "X", "estado": "pendiente", "total_pagar": "200"}]},
            "consultar_liquidaciones": LIQ,
        }.get(nombre, {"ok": True})
        return ResultadoHerramienta(ok=True, datos=datos)


def hilo(*turnos):
    api = Api()
    o = Orquestador(modelo="vsv-motor", proveedor="vsv", cliente=api, memoria=Memoria(), aprendizaje=True, acciones=True, propuestas=Propuestas(), sesion="s")
    # El benchmark corre sin `pedir`; acá se usa _ciclo para no depender de la memoria de la base.
    salidas = [o._ciclo(t, id_conversacion="h").texto for t in turnos]
    return salidas, api.llamadas


print("\n· la empresa implícita")
s, ll = hilo("busca la empresa Aromo", "¿cuánto debe?")
revisar("consulta los cobros, y responde por ESA empresa", "Aromo" in s[1] and "107.100" in s[1], s[1])
revisar("no da la cifra de toda la cartera", "595.000" not in s[1] and "Vencido: 4" not in s[1], s[1])
s, _ = hilo("busca la empresa Aromo", "¿está al día?")
revisar("«¿está al día?» también", "Aromo" in s[1], s[1])
s, ll = hilo("¿cuánto nos deben?")
revisar("sin empresa antes, sigue siendo toda la cartera", "595.000" in s[0], s[0])
s, _ = hilo("busca la empresa Aromo", "¿quién nos debe?")
revisar("pedir la lista no se queda con la empresa", "Otra Empresa" in s[1], s[1])

print("\n· cambiar de tema conserva el mes")
s, ll = hilo("F29 de octubre", "¿y el Previred?")
revisar("va a Previred", ll[-1][0] == "consultar_previred", str(ll))
revisar("del mismo mes", ll[-1][1].get("periodo", "").endswith("-10"), str(ll))
s, ll = hilo("F29 de septiembre", "¿y en octubre?")
revisar("«¿y en octubre?» sigue en el F29, con el mes nuevo", ll[-1][0] == "consultar_f29" and ll[-1][1]["periodo"].endswith("-10"), str(ll))

print("\n· de otra persona, con los mismos filtros")
s, ll = hilo("liquidaciones de octubre", "y pedro")
revisar("misma consulta, mismo mes", ll[-1][0] == "consultar_liquidaciones" and ll[-1][1].get("periodo", "").endswith("-10"), str(ll))
revisar("solo de esa persona", "Pedro" in s[1] and "Julia" not in s[1], s[1])

print("\n· sobre lo recién mostrado")
s, ll = hilo("qué tareas tengo", "¿y la segunda?")
revisar("la segunda fila, sin consultar de nuevo", "Llamar por la deuda" in s[1] and len(ll) == 1, s[1])
s, ll = hilo("qué tareas tengo", "¿cuál es la más urgente?")
revisar("la más urgente es la de mayor prioridad", "Llamar por la deuda" in s[1] and len(ll) == 1, s[1])
s, _ = hilo("qué tareas tengo", "cuál vence primero")
revisar("la que vence primero es otra", "Enviar F29" in s[1], s[1])
s, _ = hilo("qué tareas tengo", "la décima")
revisar("sin lista suficiente no inventa", "Revisar balance" not in s[1], s[1])

print("\n· la corrección también responde")
s, ll = hilo("¿cuánto es la plata esa?", "no, me refiero a las tareas pendientes")
revisar("consulta lo que se quiso decir", ll and ll[-1][0] == "consultar_tareas", str(ll))
revisar("responde", "Revisar balance" in s[1], s[1])
revisar("y ofrece recordarlo, sin guardar", "¿Lo guardo para todo el equipo?" in s[1], s[1])

print("\n· una pregunta no es una orden")
s, ll = hilo("¿A qué hora abre la oficina?")
revisar("no propone una tarea", "Falta" not in s[0] and "tarea" not in s[0].lower(), s[0])
s, _ = hilo("créame una tarea para revisar el balance mañana")
revisar("una orden sigue siendo una orden", "balance" in s[0].lower(), s[0])

print("\n· dos preguntas en una")
s, _ = hilo("¿qué tareas tengo? ¿y cuánto nos deben?")
revisar("avisa la que dejó afuera", "También preguntaste" in s[0] and "deben" in s[0], s[0])
s, _ = hilo("qué tareas tengo y cuánto nos deben")
revisar("también sin signos", "También preguntaste" in s[0], s[0])
s, _ = hilo("¿qué tareas tengo?")
revisar("con una sola, no avisa nada", "También preguntaste" not in s[0], s[0])

print("\n· no pide guardar lo que sigue la conversación")
s, _ = hilo("no, a los de envases")
revisar("una corrección suelta no se ofrece para enseñar", "Qué debería responder" not in s[0], s[0])
s, _ = hilo("cuál será el permiso secreto de la bodega")
revisar("lo que habla de permisos o claves no se ofrece ni se repite", "Qué debería responder" not in s[0] and "bodega" not in s[0], s[0])

print(f"\n{pruebas - len(fallos)}/{pruebas} pruebas pasaron")
sys.exit(1 if fallos else 0)
