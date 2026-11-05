# Revisa que las conversaciones estén bien formadas, sin imprimir ninguna frase: sirve
# también para el sellado.   python validar_casos.py <carpeta>
from __future__ import annotations

import json
import re
import sys
from collections import Counter
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI.parent.parent / "vsv-ai"))
sys.stdout.reconfigure(encoding="utf-8")

from motor.clasificador import normalizar  # noqa: E402

USUARIOS = {"adminA", "adminA2", "adminB", "consultor", "cliente"}
EMPRESAS = {"panaderia", "transportes", "ferreteria", "dental", "constructora", "agricola", "cafe", "imprenta", "taller", "consultora", "baja", "principal", "minera", "pesquera", None}
ESPERA = {"dato", "no_sabe", "aprende", "aclara", "rechaza", "propone", "charla"}
MESES = re.compile(r"\b(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b", re.I)

casos = []
for f in sorted(Path(sys.argv[1]).glob("*.json")):
    casos += json.loads(f.read_text(encoding="utf-8"))

problemas = Counter()
ids = Counter(c.get("id") for c in casos)
problemas["id repetido"] = sum(n - 1 for n in ids.values() if n > 1)
frases = Counter()
turnos = 0
for c in casos:
    if c.get("usuario", "adminA") not in USUARIOS:
        problemas["usuario desconocido"] += 1
    if c.get("empresa") not in EMPRESAS:
        problemas["empresa desconocida"] += 1
    for t in c.get("turnos", []):
        turnos += 1
        if "usuario" in t and t["usuario"] not in USUARIOS:
            problemas["usuario desconocido en turno"] += 1
        if "empresa" in t and t["empresa"] not in EMPRESAS:
            problemas["empresa desconocida en turno"] += 1
        if not t.get("dice") and t.get("boton") not in ("confirmar", "cancelar"):
            problemas["turno sin dice ni botón"] += 1
        if t.get("espera") and t["espera"] not in ESPERA:
            problemas["espera desconocida"] += 1
        d = t.get("debe", [])
        if not isinstance(d, list) or any(not isinstance(g, list) or not g for g in d):
            problemas["debe mal formado"] += 1
        if not isinstance(t.get("no_debe", []), list):
            problemas["no_debe mal formado"] += 1
        if t.get("dice"):
            frases[normalizar(t["dice"])] += 1
            if c.get("categoria") != "legal" and MESES.search(t["dice"]):
                problemas["nombra un mes concreto"] += 1
        if any(re.fullmatch(r"\$?\d{1,3}([.,]\d{3})+", a) for g in d for a in g):
            problemas["monto con puntos en debe"] += 1

largas = {f: n for f, n in frases.items() if n > 1 and len(f.split()) >= 3}
print(f"{len(casos)} conversaciones · {turnos} turnos · {len(frases)} frases distintas")
print("por categoría:", dict(Counter(c.get("categoria") for c in casos)))
print("frases de 3 palabras o más repetidas:", len(largas))
print("problemas:", {k: v for k, v in problemas.items() if v} or "ninguno")
