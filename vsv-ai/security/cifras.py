# =============================================================================
# CIFRAS RESPALDADAS · lo que dice un modelo de lenguaje no se cree, se comprueba
# -----------------------------------------------------------------------------
# En el modo mixto (models/provider.py) un modelo de lenguaje responde lo que el
# motor no entendió. Un modelo así puede escribir «$4.328.000» con toda la forma
# de un dato real sin que exista en ninguna parte: es el único error que no se
# detecta solo (README, «Por qué la alucinación importa más que el resto»).
#
# Regla: toda cifra de plata, y todo número de 4 cifras o más, tiene que aparecer
# en algo que el modelo tuvo delante —los datos consultados o lo que escribió la
# persona—. Si no, la respuesta entera se descarta y queda la del motor.
#
# LÍMITES, dichos para que nadie los suponga cubiertos:
#   · No revisa números chicos («78 facturas»): contar filas es legítimo y el
#     total muchas veces no viene escrito en los datos.
#   · No acepta sumas ni redondeos: «$5,7 millones» se rechaza aunque sea
#     correcto. Se prefiere perder una respuesta buena a dejar pasar una inventada.
#   · No sabe si la cifra está bien USADA (el monto de otra empresa, por ejemplo).
# =============================================================================
from __future__ import annotations

import re

# $1.234.567 · $ 1234 · 1.234.567 · 12345 · con decimales opcionales (,5)
_CIFRA = re.compile(
    r"(?P<plata>\$\s?)?(?P<numero>\d{1,3}(?:\.\d{3})+|\d+)(?P<decimales>,\d+)?"
    r"(?P<escala>\s*(?:millones|millón|millon|mil(?!\w)|mm\b|m\b))?",
    re.IGNORECASE,
)
_DIGITOS = re.compile(r"\d+")


def _numeros_de(fuentes: list[str]) -> set[int]:
    """Todos los números que aparecen en las fuentes, con y sin separador de miles."""
    vistos: set[int] = set()
    for fuente in fuentes:
        texto = str(fuente or "")
        for m in _CIFRA.finditer(texto):
            vistos.add(int(m.group("numero").replace(".", "")))
        for m in _DIGITOS.finditer(texto):
            vistos.add(int(m.group()))
    return vistos


def sin_respaldo(texto: str, fuentes: list[str]) -> list[str]:
    """Las cifras de `texto` que no aparecen en ninguna fuente. Vacío = se puede usar."""
    conocidos = _numeros_de(fuentes)
    faltan: list[str] = []
    for m in _CIFRA.finditer(texto or ""):
        plata = bool(m.group("plata"))
        valor = int(m.group("numero").replace(".", ""))
        if m.group("escala") and (plata or valor < 1000):
            # «$5,7 millones», «3 mil»: es un redondeo o una suma, no un dato copiado.
            faltan.append(m.group().strip())
            continue
        if not plata and valor < 1000:
            continue
        if m.group("decimales") and plata:
            faltan.append(m.group().strip())
            continue
        if valor not in conocidos:
            faltan.append(m.group().strip())
    return faltan
