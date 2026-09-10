# =============================================================================
# WA-002 · LAS HERRAMIENTAS DE ESCRITURA
# -----------------------------------------------------------------------------
# Lo que se prueba acá NO es que la IA escriba bien: es QUE NO PUEDA ESCRIBIR
# DONDE NO DEBE.
#
# La regla 4 de WA-002 dice que las herramientas de escritura se habilitan
# únicamente con una conversación de WhatsApp identificada detrás. El asistente
# interno —donde cualquiera escribe cualquier cosa en un cuadro de texto— sigue
# siendo de solo lectura.
#
# Esa regla vive en una sola línea: el valor por omisión de
# `describir_herramientas(incluir_escritura=False)`. Si alguien la cambia sin
# querer, el asistente interno pasa a poder crear personas y nadie se entera
# hasta que aparezcan fichas raras. Estas pruebas existen para que se entere.
#
# EL ERROR QUE YA PASÓ (10-09-2026)
# Al agregar el parámetro se cambió la firma pero NO el cuerpo de la función:
# seguía devolviendo `HERRAMIENTAS` entero. El parámetro quedó decorativo y las
# de escritura salían en el prompt interno igual. Se vio al comprobarlo, no al
# escribirlo.
#
# Se corre con:  python tests/test_escritura.py
# =============================================================================
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

# La consola de Windows usa cp1252 y revienta con «─» o «·».
for flujo in (sys.stdout, sys.stderr):
    if hasattr(flujo, "reconfigure"):
        flujo.reconfigure(encoding="utf-8", errors="replace")

from tools.catalogo import (
    HERRAMIENTAS,
    POR_NOMBRE,
    describir_herramientas,
    solo_lectura,
)

pruebas = 0
fallos: list[str] = []


def revisar(nombre: str, condicion: bool) -> None:
    global pruebas
    pruebas += 1
    if condicion:
        print(f"  ok   {nombre}")
    else:
        print(f"  FALLA {nombre}")
        fallos.append(nombre)


# ═════════════════════════════════════════════════════════════════════════════
print("EL CATÁLOGO")
# ═════════════════════════════════════════════════════════════════════════════

ESCRITURA = {"crear_prospecto", "agregar_nota"}

revisar("existen las tres herramientas de WA-002",
        all(n in POR_NOMBRE for n in ESCRITURA | {"buscar_persona_por_contacto"}))

revisar("crear_prospecto está marcada como que escribe",
        POR_NOMBRE["crear_prospecto"].escribe is True)

revisar("agregar_nota está marcada como que escribe",
        POR_NOMBRE["agregar_nota"].escribe is True)

# Buscar es el paso PREVIO obligatorio: si escribiera, no se podría usar en el
# asistente interno y la regla «antes de crear, buscar» se quedaría sin su mitad.
revisar("buscar_persona_por_contacto NO escribe",
        POR_NOMBRE["buscar_persona_por_contacto"].escribe is False)

revisar("ninguna consulta quedó marcada como que escribe por descuido",
        all(not h.escribe for h in HERRAMIENTAS if h.nombre.startswith("consultar_")))

# El endpoint es el contrato con el backend. Un GET que escribe, o al revés,
# significa que alguien se equivocó de herramienta.
revisar("las que escriben apuntan a POST",
        all(h.endpoint.startswith("POST ") for h in HERRAMIENTAS if h.escribe))

revisar("las que no escriben apuntan a GET",
        all(h.endpoint.startswith("GET ") for h in HERRAMIENTAS if not h.escribe))


# ═════════════════════════════════════════════════════════════════════════════
print("\nLA SEPARACIÓN · lo que protege al asistente interno")
# ═════════════════════════════════════════════════════════════════════════════

sin_escritura = describir_herramientas()
con_escritura = describir_herramientas(incluir_escritura=True)

# LA PRUEBA MÁS IMPORTANTE DEL ARCHIVO.
revisar("POR OMISIÓN el prompt NO ofrece crear_prospecto",
        "crear_prospecto" not in sin_escritura)

revisar("POR OMISIÓN el prompt NO ofrece agregar_nota",
        "agregar_nota" not in sin_escritura)

revisar("pidiéndolas explícitamente sí aparecen",
        "crear_prospecto" in con_escritura and "agregar_nota" in con_escritura)

revisar("las de lectura están en los dos casos",
        "consultar_deudas" in sin_escritura and "consultar_deudas" in con_escritura)

revisar("buscar_persona_por_contacto está también sin escritura",
        "buscar_persona_por_contacto" in sin_escritura)

revisar("solo_lectura() no devuelve ninguna que escriba",
        all(not h.escribe for h in solo_lectura()))

revisar("solo_lectura() no se dejó ninguna de lectura afuera",
        len(solo_lectura()) == len([h for h in HERRAMIENTAS if not h.escribe]))


# ═════════════════════════════════════════════════════════════════════════════
print("\nEL PROMPT DEL SISTEMA")
# ═════════════════════════════════════════════════════════════════════════════

from datetime import date

from core.prompts import prompt_sistema

p = prompt_sistema(date(2026, 9, 10))

# El prompt de hoy es el del asistente interno. Mientras WhatsApp no tenga el
# suyo, NO puede ofrecer escritura.
revisar("el prompt actual NO ofrece crear_prospecto", "crear_prospecto" not in p)
revisar("el prompt actual NO ofrece agregar_nota", "agregar_nota" not in p)
revisar("el prompt sigue describiendo las de lectura", "consultar_deudas" in p)


# ═════════════════════════════════════════════════════════════════════════════
print("\nLO QUE LAS HERRAMIENTAS LE DICEN AL MODELO")
# ═════════════════════════════════════════════════════════════════════════════

# La descripción es lo único que el modelo lee para decidir. Si no dice que hay
# que buscar antes, el modelo creará fichas duplicadas: es el riesgo más
# probable de todo WA-002.
crear = POR_NOMBRE["crear_prospecto"].descripcion.lower()
revisar("crear_prospecto le exige buscar antes",
        "buscar_persona_por_contacto" in crear)

revisar("crear_prospecto le dice que no interrogue al cliente",
        "no interrogues" in crear or "no le pidas" in crear)

nota = POR_NOMBRE["agregar_nota"].descripcion.lower()
revisar("agregar_nota le dice que anote el error, no que lo corrija",
        "nunca se corrige" in nota or "no lo corrige" in nota)

revisar("crear_prospecto pide lo mínimo: nombre y teléfono",
        {"nombre", "telefono"} <= set(POR_NOMBRE["crear_prospecto"].parametros))


# ═════════════════════════════════════════════════════════════════════════════
print(f"\n{'─' * 60}")
if fallos:
    print(f"{pruebas - len(fallos)}/{pruebas} pruebas · {len(fallos)} FALLAS\n")
    for f in fallos:
        print(f"  · {f}")
    sys.exit(1)
print(f"{pruebas}/{pruebas} pruebas ok\n")
