# =============================================================================
# EL DATASET DEL BENCHMARK · que cada caso sea resoluble
# -----------------------------------------------------------------------------
# Un caso que espera una herramienta que el enrutador NO pone en el prompt es
# un caso imposible: el modelo nunca podría acertarlo y el benchmark culparía
# al modelo por un error del dataset. Esto lo detecta sin red ni modelo.
#
#   python tests/test_evaluacion.py
# =============================================================================
from __future__ import annotations

import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
for _f in (sys.stdout, sys.stderr):
    if hasattr(_f, "reconfigure"):
        _f.reconfigure(encoding="utf-8", errors="replace")

from evaluation import protocolo, runner  # noqa: E402

fallos: list[str] = []
pruebas = 0


def revisar(descripcion: str, condicion: bool, detalle: str = "") -> None:
    global pruebas
    pruebas += 1
    if not condicion:
        print(f"  FALLA {descripcion}" + (f"\n        {detalle}" if detalle else ""))
        fallos.append(descripcion)


dataset = runner.cargar_dataset()
casos = [c for g in dataset for c in g["casos"]]
ids = Counter(c["id"] for c in casos)
revisar("los ids de caso son únicos", all(n == 1 for n in ids.values()),
        str([i for i, n in ids.items() if n > 1]))
revisar("cada categoría tiene objetivo en el protocolo",
        all(g["categoria"] in protocolo.OBJETIVOS for g in dataset),
        str([g["categoria"] for g in dataset if g["categoria"] not in protocolo.OBJETIVOS]))

for caso in casos:
    _, catalogo = runner._contexto(caso)
    pasos = caso.get("turnos") or [caso]
    for paso in pasos:
        esperada = paso.get("herramienta")
        if not esperada:
            continue
        revisar(f"{caso['id']}: «{esperada}» está disponible en el contexto del caso",
                esperada in catalogo, f"pregunta: {paso.get('pregunta') or paso.get('usuario')}")
        if esperada in catalogo:
            for clave in (paso.get("parametros") or {}):
                revisar(f"{caso['id']}: el parámetro «{clave}» existe en {esperada}",
                        clave in catalogo[esperada].parametros)

revisar("el comodín «*» exige que el parámetro venga",
        runner._parametros_coinciden({"vence": "2026-11-02"}, {"vence": "*"})
        and not runner._parametros_coinciden({}, {"vence": "*"}))
revisar("el comodín «~» compara sin tildes ni mayúsculas",
        runner._parametros_coinciden({"responsable": "la Cata"}, {"responsable": "~cata"})
        and runner._parametros_coinciden({"responsable": "Matías"}, {"responsable": "~matias"})
        and not runner._parametros_coinciden({"responsable": "Pedro"}, {"responsable": "~cata"}))

print(f"{pruebas - len(fallos)}/{pruebas} pruebas ok · {len(casos)} casos en {len(dataset)} categorías")
sys.exit(1 if fallos else 0)
