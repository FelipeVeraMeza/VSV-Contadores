# =============================================================================
# CANDIDATO · entrena con lo aprobado en la base y lo mide contra el modelo activo
# -----------------------------------------------------------------------------
#   python -m motor.candidato entrada.json salida.json
#
# Corre en su propio proceso: entrenar en Python puro ocupa un núcleo cerca de un
# minuto, y dentro del servicio dejaría al asistente sin responder mientras tanto.
#
# TRES MEDICIONES, y la compuerta de la API decide con las dos primeras:
#   · medicion      → frases reales con uso='medir'. Nunca entran al entrenamiento.
#   · benchmark     → los 91 casos, con el candidato y con el activo.
#   · validacion    → validación cruzada sobre lo escrito a mano. Solo para mirar.
# =============================================================================
from __future__ import annotations

import base64
import contextlib
import hashlib
import io
import json
import sys
from pathlib import Path

from motor import entrenar, memoria
from motor.clasificador import Clasificador, normalizar
from motor.conocimiento import Base
from motor.motor import UMBRAL

GENERADAS = ("gramatica", "base")


def medir(modelo: Clasificador, frases: list[dict]) -> dict:
    """Bien es que entienda; si no está seguro y dice que no entendió, no suma pero
    tampoco se cuenta como error: eso es lo que hace distinto a un modelo prudente."""
    bien = mal = 0
    fallas = []
    for f in frases:
        clase, p = modelo.probabilidades(f["frase"])[0]
        if p < UMBRAL:
            continue
        if clase == f["intencion"]:
            bien += 1
        else:
            mal += 1
            fallas.append({"frase": f["frase"], "dijo": clase, "era": f["intencion"]})
    total = len(frases)
    return {"total": total, "bien": bien, "mal": mal, "tasa": bien / total if total else 0.0, "fallas": fallas[:15]}


def benchmark(modelo: Clasificador, base: Base) -> dict:
    from evaluation import runner
    runner.PROVEEDOR = "vsv"
    with memoria.usando(memoria.MemoriaMotor(base=base, clasificador=modelo)), contextlib.redirect_stdout(io.StringIO()):
        r = runner.correr_modelo("vsv-motor", runner.cargar_dataset(), None, repeticiones=1)
    return {"total": r["acierto_total"], "aciertos": r["aciertos"], "casos": r["casos"], "vetado": r["vetado"]}


def correr(entrada: dict) -> dict:
    ejemplos = entrada["ejemplos"]
    base = Base.desde_api(entrada["base"])
    para_medir = [e for e in ejemplos if e["uso"] == "medir"]
    medidas = {normalizar(e["frase"]) for e in para_medir}
    # Lo que se usa para medir no entra, aunque también esté aprobado para entrenar.
    para_entrenar = [e for e in ejemplos if e["uso"] == "entrenar" and normalizar(e["frase"]) not in medidas]

    escritas = entrenar.limpiar([(e["frase"], e["intencion"]) for e in para_entrenar if e["origen"] not in GENERADAS])
    generadas = entrenar.limpiar([(e["frase"], e["intencion"]) for e in para_entrenar if e["origen"] in GENERADAS])

    cruzada = entrenar.validacion_cruzada(escritas=escritas, generadas=generadas)
    modelo = Clasificador()
    modelo.entrenar(escritas + generadas)
    crudo = modelo.a_bytes()
    # Se vuelve a leer para medir lo que de verdad se va a guardar: la poda cambia pesos.
    candidato = Clasificador.desde_bytes(crudo)

    medicion = medir(candidato, para_medir)
    bench = benchmark(candidato, base)
    metricas = {
        "validacion": {"frases": cruzada["frases"], "tasa": cruzada["tasa"], "precisionSegura": cruzada["precision_segura"]},
        "medicion": {"total": medicion["total"], "bien": medicion["bien"], "mal": medicion["mal"],
                     "tasa": medicion["tasa"], "fallas": medicion["fallas"]},
        "benchmark": {"total": bench["total"], "aciertos": bench["aciertos"], "casos": bench["casos"], "vetado": bench["vetado"]},
    }
    if entrada.get("activo"):
        activo = Clasificador.desde_bytes(base64.b64decode(entrada["activo"]["artefacto"]))
        metricas["activoSha"] = entrada["activo"]["sha256"]
        metricas["activoVersion"] = entrada["activo"]["version"]
        metricas["medicion"]["tasaActivo"] = medir(activo, para_medir)["tasa"]
        metricas["benchmark"]["totalActivo"] = benchmark(activo, base)["total"]
    return {
        "artefacto": base64.b64encode(crudo).decode("ascii"),
        "sha256": hashlib.sha256(crudo).hexdigest(),
        "frases": len(escritas) + len(generadas),
        "clases": len(modelo.clases),
        "metricas": metricas,
    }


def main() -> None:
    entrada, salida = Path(sys.argv[1]), Path(sys.argv[2])
    salida.write_text(json.dumps(correr(json.loads(entrada.read_text(encoding="utf-8")))), encoding="utf-8")


if __name__ == "__main__":
    main()
