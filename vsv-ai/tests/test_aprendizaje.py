# =============================================================================
# APRENDIZAJE · «aprendamos», «recuerda que…», «olvida lo de…»
# -----------------------------------------------------------------------------
#   · lo que se enseña se guarda en VSV PRO (no en la memoria del proceso)
#   · y en la pregunta siguiente —o en otra conversación— el modelo lo recibe
#   · se eligen las notas RELACIONADAS, no las 500
#   · olvidar pide aclarar si hay dudas y respeta al autor
#   · el asistente completo: puede explicar y redactar sin herramienta
#
#   python tests/test_aprendizaje.py
# =============================================================================
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
for _f in (sys.stdout, sys.stderr):
    if hasattr(_f, "reconfigure"):
        _f.reconfigure(encoding="utf-8", errors="replace")

from core.orchestrator import Orquestador  # noqa: E402
from core.prompts import prompt_sistema  # noqa: E402
from memory import conocimiento  # noqa: E402
from memory.conversation import Memoria  # noqa: E402
from models import provider  # noqa: E402
from models.provider import Respuesta  # noqa: E402
from tools.catalogo import permitidas  # noqa: E402
from tools.cliente import ResultadoHerramienta  # noqa: E402

fallos: list[str] = []
pruebas = 0


def revisar(descripcion: str, condicion: bool, detalle: str = "") -> None:
    global pruebas
    pruebas += 1
    print(f"  {'ok  ' if condicion else 'FALLA'} {descripcion}" + (f"\n        {detalle}" if detalle and not condicion else ""))
    if not condicion:
        fallos.append(descripcion)


class VsvProFalso:
    """Imita /api/asistente/conocimiento: guarda en una lista COMPARTIDA, como
    la base de datos. Dos «sesiones» distintas ven lo mismo del equipo."""
    base: list[dict] = []

    def __init__(self, usuario="u1", nombre="Felipe", admin=False):
        self.usuario, self.nombre, self.admin = usuario, nombre, admin

    def pedir(self, metodo, ruta, *, params=None, cuerpo=None):
        if metodo == "GET" and ruta == "/api/asistente/conocimiento":
            visibles = [n for n in self.base if n["activo"] and (n["alcance"] == "equipo" or n["usuario"] == self.usuario)]
            return ResultadoHerramienta(ok=True, datos={"conocimientos": visibles})
        if metodo == "POST":
            if "clave" in cuerpo["texto"].lower() and any(c.isdigit() for c in cuerpo["texto"]):
                return ResultadoHerramienta(ok=False, error="No guardo claves ni contraseñas.")
            for n in self.base:
                if n["activo"] and n["texto"].lower() == cuerpo["texto"].lower():
                    return ResultadoHerramienta(ok=True, datos={"repetido": True, "conocimiento": n})
            n = {"id": f"id-{len(self.base)}", "texto": cuerpo["texto"], "alcance": cuerpo["alcance"],
                 "autor": self.nombre, "usuario": self.usuario, "activo": True}
            self.base.append(n)
            return ResultadoHerramienta(ok=True, datos={"conocimiento": n})
        if metodo == "DELETE":
            n = next(x for x in self.base if ruta.endswith(x["id"]))
            if n["usuario"] != self.usuario and not self.admin:
                return ResultadoHerramienta(ok=False, sin_acceso=True, error="sin acceso")
            n["activo"] = False
            return ResultadoHerramienta(ok=True, datos={"olvidado": n})
        return ResultadoHerramienta(ok=False, error="?")

    def ejecutar(self, nombre, parametros):
        return ResultadoHerramienta(ok=True, datos={"total": 3})


def modelo(*respuestas):
    cola = list(respuestas)

    def falso(**kw):
        falso.sistemas.append(kw["sistema"])
        falso.mensajes.append(kw["mensajes"])
        return Respuesta(texto=cola.pop(0) if cola else "ok", ms=1, modelo="f")
    falso.sistemas, falso.mensajes = [], []
    return falso


def orq(cliente, memoria=None):
    return Orquestador(modelo="f", cliente=cliente, memoria=memoria or Memoria(), aprendizaje=True,
                       usuario="Felipe Vera")


original = provider.generar
try:
    # ═════════════════════════════════════════════════════════════════════════
    print("\n· aprender")
    felipe = VsvProFalso()
    provider.generar = modelo('{"herramienta": "aprender", "parametros": {"texto": '
                              '"TELEX paga después del día 10; no marcarla morosa antes", "alcance": "equipo"}}')
    r = orq(felipe).responder("aprende que TELEX siempre paga después del 10, no la marquen morosa")
    revisar("se guarda en VSV PRO", len(VsvProFalso.base) == 1 and VsvProFalso.base[0]["alcance"] == "equipo")
    revisar("responde que lo aprendió, para todo el equipo",
            "aprendido" in r.texto.lower() and "equipo" in r.texto, r.texto)
    revisar("y devuelve lo aprendido para el botón «Olvidar»", r.aprendizaje and r.aprendizaje["id"] == "id-0")

    provider.generar = modelo('{"herramienta": "aprender", "parametros": {"texto": '
                              '"TELEX paga después del día 10; no marcarla morosa antes"}}')
    r = orq(felipe).responder("acuérdate: TELEX paga después del 10")
    revisar("enseñar lo mismo otra vez no lo duplica", len(VsvProFalso.base) == 1 and "ya lo sabía" in r.texto.lower())

    provider.generar = modelo('{"herramienta": "aprender", "parametros": {"texto": "La clave del SII de TELEX es Abc123"}}')
    r = orq(felipe).responder("aprende la clave del SII de TELEX: Abc123")
    revisar("una clave NO se guarda y se explica por qué",
            len(VsvProFalso.base) == 1 and "clave" in r.texto.lower(), r.texto)

    # ═════════════════════════════════════════════════════════════════════════
    print("\n· usarlo después")
    cata = VsvProFalso(usuario="u2", nombre="Cata")
    provider.generar = modelo("TELEX todavía está en plazo: paga después del 10.")
    orq(cata).responder("¿TELEX está morosa?")      # OTRA persona, OTRA conversación
    revisar("otra persona, en otra conversación, recibe lo aprendido en el prompt",
            "TELEX paga después del día 10" in provider.generar.sistemas[0])
    revisar("con el encabezado que le dice que es regla del negocio",
            "LO QUE EL EQUIPO TE ENSEÑÓ" in provider.generar.sistemas[0])

    provider.generar = modelo('{"herramienta": "aprender", "parametros": {"texto": "Háblame de tú y sin rodeos", "alcance": "personal"}}')
    orq(felipe).responder("a mí háblame de tú y sin rodeos")
    provider.generar = modelo("ok")
    orq(cata).responder("hola")
    revisar("lo PERSONAL de Felipe no le llega a Cata", "Háblame de tú" not in provider.generar.sistemas[0])
    provider.generar = modelo("ok")
    orq(felipe).responder("hola")
    revisar("pero a Felipe sí", "Háblame de tú" in provider.generar.sistemas[0])

    # ═════════════════════════════════════════════════════════════════════════
    print("\n· elegir lo relacionado")
    muchas = [{"id": str(i), "texto": f"Nota de relleno número {i} sobre asuntos varios", "alcance": "equipo"}
              for i in range(40)]
    muchas.append({"id": "telex", "texto": "TELEX paga después del día 10", "alcance": "equipo"})
    muchas.append({"id": "yo", "texto": "Prefiero montos sin decimales", "alcance": "personal"})
    elegidas = conocimiento.relevantes(muchas, "¿la empresa TELEX ya pagó?")
    ids = [n["id"] for n in elegidas]
    revisar("con 42 notas, la de TELEX entra", "telex" in ids)
    revisar("las preferencias personales entran siempre", "yo" in ids)
    revisar("y no se mandan las 42", len(elegidas) <= conocimiento.MAXIMO, str(len(elegidas)))
    revisar("«pagan» encuentra «paga» (prefijos)",
            conocimiento.puntaje({"texto": "TELEX paga tarde"}, conocimiento.palabras("cuándo pagan")) > 0)
    revisar("con pocas notas van todas", len(conocimiento.relevantes(muchas[:5], "hola")) == 5)
    larga = [{"id": str(i), "texto": "x" * 500, "alcance": "equipo"} for i in range(5)]
    revisar("hay un tope de caracteres (cuota de Groq)",
            sum(len(n["texto"]) for n in conocimiento.relevantes(larga, "x")) <= conocimiento.TOPE_CARACTERES)

    class Caido:
        def pedir(self, *a, **k):
            raise ConnectionError("VSV PRO caído")

        def ejecutar(self, *a):
            return ResultadoHerramienta(ok=True, datos={})
    provider.generar = modelo("Hola, ¿en qué te ayudo?")
    r = orq(Caido()).responder("hola")
    revisar("si no se puede leer lo aprendido, igual responde", r.texto.startswith("Hola"))

    # ═════════════════════════════════════════════════════════════════════════
    print("\n· olvidar")
    VsvProFalso.base.append({"id": "id-x", "texto": "TELEX tiene descuento del 10%", "alcance": "equipo",
                             "autor": "Felipe", "usuario": "u1", "activo": True})
    provider.generar = modelo('{"herramienta": "olvidar", "parametros": {"que": "TELEX"}}', "¿Cuál de las dos?")
    r = orq(felipe).responder("olvida lo de TELEX")
    revisar("si dos notas calzan, pregunta cuál (no borra)",
            all(n["activo"] for n in VsvProFalso.base if "TELEX" in n["texto"]) and "?" in r.texto)
    provider.generar = modelo('{"herramienta": "olvidar", "parametros": {"que": "descuento de TELEX"}}')
    r = orq(cata).responder("olvida lo del descuento de TELEX")
    revisar("Cata no puede hacer olvidar lo que enseñó Felipe", "Felipe" in r.texto and
            next(n for n in VsvProFalso.base if n["id"] == "id-x")["activo"], r.texto)
    provider.generar = modelo('{"herramienta": "olvidar", "parametros": {"que": "descuento de TELEX"}}')
    r = orq(felipe).responder("olvida lo del descuento de TELEX")
    revisar("Felipe sí", not next(n for n in VsvProFalso.base if n["id"] == "id-x")["activo"]
            and "ya no lo recuerdo" in r.texto.lower(), r.texto)

    # ═════════════════════════════════════════════════════════════════════════
    print("\n· «aprendamos» y asistente completo")
    p = prompt_sistema(aprendizaje=True)
    revisar("el prompt explica qué hacer con «aprendamos»", "aprendamos" in p)
    revisar("y que pregunte «¿Quieres que lo recuerde?» al ser corregido", "¿Quieres que lo recuerde?" in p)
    revisar("y que nunca guarde claves", "Nunca guardes claves" in p)
    revisar("es un asistente completo: explica y redacta con su conocimiento",
            "ERES UN ASISTENTE COMPLETO" in p and "redactar correos" in p)
    revisar("pero los datos del negocio siguen saliendo de herramientas", "NUNCA inventes una cifra DEL NEGOCIO" in p)
    revisar("sin aprendizaje no se ofrece aprender",
            "aprender" not in permitidas() and '"herramienta": "aprender"' not in prompt_sistema())
finally:
    provider.generar = original

print(f"\n{pruebas - len(fallos)}/{pruebas} pruebas pasaron")
sys.exit(1 if fallos else 0)
