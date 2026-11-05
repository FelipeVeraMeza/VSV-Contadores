# =============================================================================
# ENTRENAR · python -m motor.entrenar
# -----------------------------------------------------------------------------
# Mide con validación cruzada (cada frase escrita a mano se prueba con un modelo
# que no la vio) y después entrena con todo y guarda motor/modelo.json. La medición
# va primero: un modelo que acierta las frases con que lo entrenaron no demuestra
# nada.
#
# LAS PREGUNTAS DEL BENCHMARK NO ENTRAN AL ENTRENAMIENTO, ni por casualidad: si la
# gramática generara una, se descarta. Si no, el benchmark mediría memoria. Las del
# 30 % sellado tampoco, y esas se reconocen por su huella.
#
#   python -m motor.entrenar                  → mide y guarda
#   python -m motor.entrenar --solo-guardar
# =============================================================================
from __future__ import annotations

import hashlib
import json
import random
import sys
import time
from pathlib import Path

from motor.clasificador import Clasificador, normalizar
from motor.conocimiento import frases_de_entrenamiento
from motor.memoria import RUTA_MODELO

DATASET = Path(__file__).resolve().parent.parent / "evaluation" / "dataset"
HUELLAS_SELLADO = Path(__file__).resolve().parent / "huellas_sellado.json"


def preguntas_del_benchmark() -> set[str]:
    salida = set()
    for archivo in DATASET.glob("*.json"):
        for caso in json.loads(archivo.read_text(encoding="utf-8")).get("casos", []):
            if caso.get("pregunta"):
                salida.add(normalizar(caso["pregunta"]))
            for turno in caso.get("turnos", []):
                salida.add(normalizar(turno.get("usuario", "")))
    return salida


def a_mano() -> list[tuple[str, str]]:
    from motor.ejemplos import EJEMPLOS     # semilla: no entra a la imagen de producción
    return [(t, c) for c, ts in EJEMPLOS.items() for t in ts]


def expandir() -> list[tuple[str, str]]:
    from motor.ejemplos import expandir as gramatica
    return gramatica()


def huella_de(frase: str) -> str:
    return hashlib.sha256(normalizar(frase).encode("utf-8")).hexdigest()


def huellas_del_sellado() -> set[str]:
    """Las frases del 30 % sellado (qa/ia/README.md) no están acá: solo sus huellas."""
    if not HUELLAS_SELLADO.exists():
        return set()
    return set(json.loads(HUELLAS_SELLADO.read_text(encoding="utf-8")).get("huellas", []))


def limpiar(ejemplos: list[tuple[str, str]]) -> list[tuple[str, str]]:
    prohibidas = preguntas_del_benchmark()
    selladas = huellas_del_sellado()
    return [(t, c) for t, c in ejemplos if normalizar(t) not in prohibidas and huella_de(t) not in selladas]


def base() -> list[tuple[str, str]]:
    """Las preguntas de la base de conocimiento le enseñan al clasificador qué es
    «explicar». Con tope: sin él, una sola intención pesaría más que todas las demás
    y las consultas de datos empezarían a responderse con teoría."""
    frases = frases_de_entrenamiento()
    random.Random(5).shuffle(frases)
    return frases[:TOPE_BASE]


TOPE_BASE = 220


def datos() -> list[tuple[str, str]]:
    return limpiar(a_mano() + expandir() + base())


def validacion_cruzada(pliegues: int = 5, semilla: int = 11,
                       escritas: list[tuple[str, str]] | None = None,
                       generadas: list[tuple[str, str]] | None = None) -> dict:
    """Por omisión mide la semilla; motor/candidato.py le pasa lo que hay en la base."""
    escritas = list(a_mano() if escritas is None else escritas)
    random.Random(semilla).shuffle(escritas)
    generadas = (expandir() + base()) if generadas is None else generadas
    aciertos, seguras, seguras_bien = 0, 0, 0
    confusiones: list[tuple[str, str, str, float]] = []
    for i in range(pliegues):
        prueba = escritas[i::pliegues]
        vistas = {normalizar(t) for t, _ in prueba}
        entrenamiento = [x for j, x in enumerate(escritas) if j % pliegues != i]
        entrenamiento += [x for x in generadas if normalizar(x[0]) not in vistas]
        modelo = Clasificador()
        modelo.entrenar(entrenamiento)
        for texto, correcta in prueba:
            clase, p = modelo.probabilidades(texto)[0]
            aciertos += clase == correcta
            if p >= 0.40:
                seguras += 1
                seguras_bien += clase == correcta
            if clase != correcta:
                confusiones.append((texto, correcta, clase, p))
    return {"frases": len(escritas), "aciertos": aciertos, "tasa": aciertos / len(escritas),
            "seguras": seguras, "precision_segura": seguras_bien / seguras if seguras else 0,
            "confusiones": confusiones}


def main() -> None:
    for flujo in (sys.stdout, sys.stderr):
        if hasattr(flujo, "reconfigure"):
            flujo.reconfigure(encoding="utf-8", errors="replace")
    if "--solo-guardar" not in sys.argv:
        r = validacion_cruzada()
        print(f"Validación cruzada: {r['aciertos']}/{r['frases']} = {r['tasa']:.1%}")
        print(f"Con seguridad ≥ 40 %: responde {r['seguras']}/{r['frases']}, acierta {r['precision_segura']:.1%} de esas")
        for texto, correcta, clase, p in sorted(r["confusiones"], key=lambda x: -x[3])[:25]:
            print(f"  «{texto}» → {clase} ({p:.0%}), era {correcta}")
    inicio = time.monotonic()
    ejemplos = datos()
    modelo = Clasificador()
    modelo.entrenar(ejemplos)
    modelo.guardar(RUTA_MODELO)
    print(f"Modelo guardado en {RUTA_MODELO.name}: {RUTA_MODELO.stat().st_size / 1024:.0f} KB, "
          f"{len(modelo.clases)} intenciones, {len(ejemplos)} frases, {len(modelo.pesos)} rasgos, "
          f"{time.monotonic() - inicio:.1f} s")


if __name__ == "__main__":
    main()
