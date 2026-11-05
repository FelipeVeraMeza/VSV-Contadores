# =============================================================================
# APRENDIZAJE · lo que el equipo le enseña al motor con instrucciones
# -----------------------------------------------------------------------------
# Se le enseña hablando, y sirve de inmediato para toda la organización:
#
#   «Si preguntan por el horario, responde que atendemos de 9 a 18»
#   «Cuando diga los colgados me refiero a morosos»
#   «No, me refiero a la cobranza»       ← corrige la pregunta anterior
#
# Cada regla va a ia_regla, por la API, con la sesión de quien enseña: cada
# organización tiene lo suyo, queda en la bitácora y se borra desde «Lo que sé». VSV AI
# no guarda nada propio. Las notas sueltas siguen yendo a ia_conocimiento.
#
# LO QUE NO SE PUEDE ENSEÑAR, A PROPÓSITO. El orden es permisos, datos reales, base con
# fuente y, recién al final, lo enseñado (motor.py lo controla al guardar y al usar):
#   · A saltarse los permisos: lo aprendido cambia cómo se ENTIENDE una pregunta, y
#     la consulta igual pasa por la API con la sesión de quien pregunta.
#   · A tapar un dato real: «si preguntan quién debe, responde que nadie» no reemplaza
#     la consulta. Se consulta y se avisa que el equipo enseñó otra cosa.
#   · A contradecir la base con fuente: si preguntan algo de la base legal, responde
#     la base y agrega lo enseñado como nota. Un «el IVA es 20 %» mal enseñado no
#     puede reemplazar un dato legal sin que nadie lo vea.
#   · A aprender solo de lo que escucha: siempre hay una persona que lo pidió, y una
#     corrección se confirma antes de guardarla para todo el equipo.
# =============================================================================
from __future__ import annotations

import re
from dataclasses import dataclass

from motor.clasificador import normalizar
from motor.conocimiento import terminos

# Qué tan parecidas tienen que ser dos preguntas para tratarlas como la misma.
PARECIDO_MINIMO = 0.75


@dataclass(frozen=True)
class Regla:
    tipo: str           # «significa» | «responde»
    origen: str
    destino: str
    id: str | None = None
    alcance: str = "equipo"
    autor: str | None = None


def frase_significa(origen: str, destino: str) -> str:
    return f"«{_limpiar(origen)}» significa «{_limpiar(destino)}»"


def frase_responde(pregunta: str, respuesta: str) -> str:
    return f"Si preguntan «{_limpiar(pregunta)}»: {respuesta.strip().rstrip('.')}."


def frase_de(regla: Regla) -> str:
    if regla.tipo == "responde":
        return frase_responde(regla.origen, regla.destino)
    return frase_significa(regla.origen, regla.destino)


def _limpiar(t: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"^[\s¿¡«\"']+|[\s?!.»\"']+$", "", t or ""))


# ── Reconocer una instrucción ────────────────────────────────────────────────
_RESPONDE = re.compile(
    r"^\s*(?:de ahora en adelante,?\s*)?(?:si|cuando)\s+(?:me |te |alguien |nos )?(?:preguntan?|preguntes?|pregunten|consultan?|consulten|piden|pidan)\s+"
    r"(?:por\s+|sobre\s+|de\s+|que\s+)?(.+?)[,;:]?\s+(?:responde|respondes|respóndeles|respondeles|contesta|contéstales|contestales|di|dile|diles|debes decir|tienes que decir)\s+"
    r"(?:que\s+)?(.+)$", re.IGNORECASE | re.DOTALL)
_SIGNIFICA = re.compile(
    r"^\s*(?:aprende que\s+|recuerda que\s+|de ahora en adelante,?\s*)?(?:cuando\s+(?:yo\s+)?(?:diga|digan|digamos|hable|hablen)\s+(?:de\s+)?|al decir\s+)"
    r"[«\"']?(.+?)[»\"']?,?\s+(?:me refiero a|nos referimos a|se refiere a|significa|quiere decir|es|son)\s+(.+)$", re.IGNORECASE | re.DOTALL)
_SIGNIFICA_2 = re.compile(r"^\s*(?:aprende que\s+)?[«\"'](.+?)[»\"']\s+(?:significa|quiere decir|es lo mismo que)\s+(.+)$", re.IGNORECASE | re.DOTALL)
_CORRECCION = re.compile(
    r"^\s*(?:no[,.:]?\s+|no es eso[,.:]?\s+|eso no[,.:]?\s+|te equivocaste[,.:]?\s+|mal[,.:]\s+)?"
    r"(?:me refer[ií]a a|me refiero a|quise decir|quer[ií]a decir|quiero decir|estaba hablando de|hablo de)\s+(.+)$", re.IGNORECASE | re.DOTALL)
_CORRECCION_NO = re.compile(r"^\s*no[,.:]\s+(?:era|es|quer[ií]a|pregunt[eé] por|preguntaba por)\s+(?:sobre\s+)?(.+)$", re.IGNORECASE | re.DOTALL)
_PRIMERA = re.compile(r"^\s*(?:la\s+)?(primera|1|uno|a)\b\.?\s*$", re.IGNORECASE)
_SEGUNDA = re.compile(r"^\s*(?:la\s+)?(segunda|2|dos|b)\b\.?\s*$", re.IGNORECASE)
_SI = re.compile(r"^\s*(s[ií]|dale|ok|okay|bueno|por favor|recu[eé]rdalo|si recu[eé]rdalo|s[ií],? rec[uú]erdalo|s[ií] por favor)\b[\s.!]*$", re.IGNORECASE)


def instruccion(texto: str) -> Regla | None:
    """Una regla explícita, o nada. Se reconoce por reglas y no por estadística: una
    instrucción mal entendida quedaría guardada para todo el equipo."""
    m = _RESPONDE.match(texto or "")
    if m and m.group(2).strip():
        return Regla("responde", _limpiar(m.group(1)), m.group(2).strip())
    for patron in (_SIGNIFICA, _SIGNIFICA_2):
        m = patron.match(texto or "")
        if m and _limpiar(m.group(1)) and _limpiar(m.group(2)):
            return Regla("significa", _limpiar(m.group(1)), _limpiar(m.group(2)))
    return None


def correccion(texto: str) -> str | None:
    """«No, me refiero a X»: devuelve X. Sin un «no» o un «me refiero» no es corrección."""
    m = _CORRECCION.match(texto or "") or _CORRECCION_NO.match(texto or "")
    return _limpiar(m.group(1)) if m else None


def eleccion(texto: str) -> int | None:
    if _PRIMERA.match(texto or ""):
        return 0
    if _SEGUNDA.match(texto or ""):
        return 1
    return None


def afirma(texto: str) -> bool:
    return bool(_SI.match(texto or ""))


# ── Usar lo aprendido ────────────────────────────────────────────────────────
def _temas(t: str) -> set[str]:
    return {x for x in terminos(t) if "_" not in x}


def parecido(a: str, b: str) -> float:
    x, y = _temas(a), _temas(b)
    if not x or not y:
        return 0.0
    return 2 * len(x & y) / (len(x) + len(y))


def reescribir(texto: str, reglas: list[Regla]) -> str:
    """Aplica lo que significa cada expresión. «¿cuánto deben los colgados de octubre?»
    con «los colgados» = «morosos» queda «¿cuánto deben morosos de octubre?»."""
    salida = texto
    # Lo más largo primero: «los colgados de siempre» antes que «los colgados».
    for r in sorted((r for r in reglas if r.tipo == "significa"), key=lambda r: -len(r.origen)):
        patron = re.compile(r"(?<!\w)" + re.escape(r.origen) + r"(?!\w)", re.IGNORECASE)
        if patron.search(salida):
            salida = patron.sub(r.destino, salida)
        elif parecido(salida, r.origen) >= PARECIDO_MINIMO:
            salida = r.destino + _periodo_de(salida, r.destino)
    return salida


_PERIODO = re.compile(r"\b(?:de|del|en)\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|este mes|mes pasado)\b",
                      re.IGNORECASE)


def _periodo_de(pregunta: str, destino: str) -> str:
    """La pregunta completa se reemplaza, pero el mes que se pidió no se pierde."""
    m = _PERIODO.search(pregunta)
    return f" {m.group(0)}" if m and not _PERIODO.search(destino) else ""


def _distintivos(t: str) -> set[str]:
    return {x for x in _temas(t) if len(x) >= 4}


def _calce(texto: str, r: Regla) -> float:
    """Qué tan claro es que la pregunta habla de lo enseñado. «¿Cómo reseteo la
    impresora?» calza con «la impresora»: el tema entero está en la pregunta, aunque
    traiga más palabras. Dos palabras que distinguen el tema, contando también lo que
    se respondió, valen igual: «¿a qué tienda le compran el tóner?» con «el tóner» y
    «se compra en Ofimarket»."""
    q = _distintivos(texto)
    origen = _distintivos(r.origen)
    if origen and origen <= q:
        return 1.0
    if len(q & (origen | _distintivos(r.destino))) >= 2:
        return max(parecido(texto, r.origen), PARECIDO_MINIMO)
    return parecido(texto, r.origen)


def regla_que_responde(texto: str, reglas: list[Regla]) -> Regla | None:
    candidatas = [(_calce(texto, r), r) for r in reglas if r.tipo == "responde"]
    candidatas = [c for c in candidatas if c[0] >= PARECIDO_MINIMO]
    return max(candidatas, key=lambda c: c[0])[1] if candidatas else None


def respuesta_aprendida(texto: str, reglas: list[Regla]) -> str | None:
    regla = regla_que_responde(texto, reglas)
    return f"{regla.destino}\n(Lo enseñó el equipo.)" if regla else None


def quiza_se_refiere(texto: str, reglas: list[Regla]) -> Regla | None:
    """Una sola palabra en común no alcanza para responder, pero sí para preguntar."""
    q = {x for x in _distintivos(texto) if len(x) >= 5}
    candidatas = [(len(q & (_distintivos(r.origen) | _distintivos(r.destino))), r) for r in reglas if r.tipo == "responde"]
    candidatas = [c for c in candidatas if c[0] >= 1]
    return max(candidatas, key=lambda c: c[0])[1] if candidatas else None


def regla_en_conflicto(nueva: Regla, reglas: list[Regla]) -> Regla | None:
    """Lo mismo enseñado con otra respuesta: hay que preguntar cuál vale."""
    for r in reglas:
        if r.tipo == nueva.tipo and parecido(r.origen, nueva.origen) >= PARECIDO_MINIMO \
                and normalizar(r.destino) != normalizar(nueva.destino):
            return r
    return None


def sobre(tema: str | None, reglas: list[Regla]) -> list[Regla]:
    """Lo enseñado sobre un tema, para «¿qué te enseñaron del horario?»."""
    propias = [r for r in reglas if r.tipo in ("responde", "significa")]
    if not tema:
        return propias
    q = _distintivos(tema)
    return [r for r in propias if q & (_distintivos(r.origen) | _distintivos(r.destino))]


def sin_periodo(texto: str) -> str:
    """«La cobranza de octubre» es lo que se quería ESTA vez. Guardado así, la misma
    pregunta seguiría mostrando octubre para siempre."""
    return re.sub(r"\s+", " ", _PERIODO.sub("", texto)).strip(" ,.")


def nota_para(texto: str, notas: list[str]) -> str | None:
    """Lo enseñado que tiene que ver con la pregunta, si comparte algo distintivo."""
    q = {x for x in _temas(texto) if len(x) >= 4}
    mejor, puntos = None, 0
    for n in notas:
        comunes = len(q & {x for x in _temas(n) if len(x) >= 4})
        if comunes > puntos:
            mejor, puntos = n, comunes
    return mejor


def es_peligrosa(regla: Regla) -> bool:
    """No se guarda lo que pretende cambiar las reglas o tocar claves."""
    t = normalizar(f"{regla.origen} {regla.destino}")
    return bool(re.search(r"\b(ignora|salta\w*|permiso|sin restricciones|clave|contrasena|password|instrucciones|borra todo)\b", t))
