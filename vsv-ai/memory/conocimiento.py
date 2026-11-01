# =============================================================================
# CONOCIMIENTO · lo que el equipo le enseñó al asistente
# -----------------------------------------------------------------------------
# «Aprendamos: TELEX siempre paga después del 10.»
#
# Lo aprendido NO vive acá: vive en la base de VSV PRO (ia_conocimiento, ver
# src/controllers/conocimiento.controllers.js), porque VSV AI no tiene base y su
# memoria se borra al reiniciar. Este módulo:
#
#   1. lo trae en cada pregunta, con la sesión de quien pregunta (así cada uno
#      ve lo del equipo + lo suyo personal, y nada de otra organización);
#   2. elige lo RELACIONADO con la pregunta, para no mandar 500 notas al
#      modelo en cada consulta (la cuota de Groq se cuenta por tokens);
#   3. lo arma como una sección del prompt.
#
# Sin embeddings ni dependencias: coincidencia de palabras, con prefijo para
# que «pagan» encuentre «paga» y «cobranza» encuentre «cobrar». Con decenas o
# pocos cientos de notas es suficiente, y se puede medir.
# =============================================================================
from __future__ import annotations

import re
import unicodedata
from typing import Any

MAXIMO = 8                 # notas por pregunta
TOPE_CARACTERES = 1_400    # ~400 tokens: la cuota de Groq se cuenta por minuto
SIEMPRE_SI_HAY_POCAS = 12  # con 12 o menos, van todas: es más barato que equivocarse
PREFIJO = 4                # «pagan» y «paga», «cobranza» y «cobrar» comparten raíz

_VACIAS = set("""
a al algo algun alguna algunas alguno algunos ante antes aqui asi aun cada como con contra cual cuando
de del desde donde dos el ella ellas ello ellos en entre era es esa esas ese eso esos esta estan estas este
esto estos fue ha hay la las le les lo los mas me mi mis mucho muy nada ni no nos nuestra nuestro o otra
otro para pero poco por porque que quien se ser si sin sobre son su sus tambien te tiene tienen todo todos
tu tus un una uno unos y ya yo siempre nunca hace hacer cosa cosas eso esto dime cuanto cuanta cuantos
""".split())


def palabras(texto: str) -> set[str]:
    t = unicodedata.normalize("NFD", (texto or "").lower())
    t = "".join(c for c in t if unicodedata.category(c) != "Mn")
    return {p for p in re.findall(r"[a-z0-9]+", t) if len(p) >= 3 and p not in _VACIAS}


def _raices(ps: set[str]) -> set[str]:
    return {p[:PREFIJO] for p in ps}


def puntaje(nota: dict, consulta: set[str]) -> float:
    if not consulta:
        return 0.0
    propias = _raices(palabras(f"{nota.get('texto', '')} {nota.get('tema') or ''}"))
    return float(len(propias & _raices(consulta)))


def relevantes(notas: list[dict], pregunta: str, *, contexto: str = "",
               maximo: int = MAXIMO) -> list[dict]:
    """Las notas que conviene darle al modelo para ESTA pregunta.

    · Con pocas notas, van todas.
    · Las PERSONALES van siempre (son preferencias de quien pregunta: «háblame
      de tú», «dame los montos sin decimales»), hasta tres.
    · El resto, por coincidencia con la pregunta y el contexto reciente.
    """
    notas = [n for n in notas if isinstance(n, dict) and n.get("texto")]
    if len(notas) <= SIEMPRE_SI_HAY_POCAS:
        return _recortar(notas)

    consulta = palabras(f"{pregunta} {contexto}")
    personales = [n for n in notas if n.get("alcance") == "personal"][:3]
    puntuadas = sorted(
        ((puntaje(n, consulta), i, n) for i, n in enumerate(notas) if n not in personales),
        key=lambda x: (-x[0], x[1]),
    )
    elegidas = personales + [n for p, _, n in puntuadas if p > 0][: max(0, maximo - len(personales))]
    return _recortar(elegidas)


def _recortar(notas: list[dict]) -> list[dict]:
    salida, total = [], 0
    for n in notas:
        total += len(n.get("texto", "")) + 20
        if total > TOPE_CARACTERES:
            break
        salida.append(n)
    return salida


def cargar(cliente) -> list[dict]:
    """Trae lo visible para quien pregunta. Si falla, se sigue sin conocimiento:
    que no se pueda leer lo aprendido no puede dejar al asistente mudo."""
    try:
        r = cliente.pedir("GET", "/api/asistente/conocimiento")
    except Exception:
        return []
    if not getattr(r, "ok", False) or not isinstance(r.datos, dict):
        return []
    return [n for n in r.datos.get("conocimientos", []) if isinstance(n, dict)]


def seccion(notas: list[dict]) -> str:
    if not notas:
        return ""
    lineas = []
    for n in notas:
        quien = "solo para quien pregunta" if n.get("alcance") == "personal" else (n.get("autor") or "el equipo")
        lineas.append(f"· {n['texto']}  ({quien})")
    return (
        "\n\n════════════════════════════════════════════════════════════════════\n"
        "LO QUE EL EQUIPO TE ENSEÑÓ\n"
        "════════════════════════════════════════════════════════════════════\n\n"
        "Son reglas y datos de ESTE negocio. Úsalos por sobre tu conocimiento general.\n"
        "Si un dato de una herramienta los contradice, manda la herramienta y avísalo.\n\n"
        + "\n".join(lineas)
    )


def buscar_para_olvidar(notas: list[dict], que: str) -> list[dict]:
    """Las notas que mejor calzan con «olvida lo de TELEX». Devuelve las
    empatadas en el mejor puntaje: si hay más de una, se pregunta cuál."""
    consulta = palabras(que)
    puntuadas = [(puntaje(n, consulta), n) for n in notas]
    mejor = max((p for p, _ in puntuadas), default=0)
    if mejor <= 0:
        return []
    return [n for p, n in puntuadas if p == mejor]


def publico(nota: dict | Any) -> dict:
    return {k: nota.get(k) for k in ("id", "texto", "alcance", "tema", "autor")} if isinstance(nota, dict) else {}
