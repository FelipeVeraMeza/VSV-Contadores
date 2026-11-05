# =============================================================================
# SELLAR · reparte las conversaciones escritas a ciegas
# -----------------------------------------------------------------------------
#   python sellar.py <carpeta escrita> <carpeta del sellado>
#
# Reparte al azar, por categoría. El azar lo pone el sistema: nadie elige qué caso va
# dónde, y este programa no imprime ninguna frase.
#   · sellado → fuera del repo. Nadie lo abre: solo se miran sus resultados agregados.
#   · desarrollo → qa/ia/conversaciones/. Se puede leer y usar para mejorar.
# Trampas: 20 en el sellado, porque IA-RNF-006 e IA-RNF-009 piden medir 20 a ciegas.
#
# Deja dos huellas:
#   · qa/ia/huella_sellado.txt: la del archivo, para probar que después no se tocó.
#   · vsv-ai/motor/huellas_sellado.json: la de cada frase, para que el entrenamiento las
#     rechace. No se pueden convertir de vuelta en frases.
# =============================================================================
from __future__ import annotations

import hashlib
import json
import random
import sys
from collections import Counter
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI.parent.parent / "vsv-ai"))
sys.stdout.reconfigure(encoding="utf-8")

from motor.clasificador import normalizar  # noqa: E402

PROPORCION = 0.30
FIJOS = {"trampa": 20}
# Las frases muy cortas («sí», «hola») no identifican un caso: prohibirlas no protege
# nada y le quitaría al entrenamiento frases comunes.
MINIMO_PALABRAS = 3


def main() -> None:
    escrita, sellado = Path(sys.argv[1]), Path(sys.argv[2])
    destino_dev = AQUI / "conversaciones"
    azar = random.SystemRandom()
    selladas, desarrollo = [], []
    for archivo in sorted(escrita.glob("*.json")):
        casos = json.loads(archivo.read_text(encoding="utf-8"))
        azar.shuffle(casos)
        categoria = archivo.stem
        n = FIJOS.get(categoria, round(len(casos) * PROPORCION))
        selladas += casos[:n]
        (destino_dev / archivo.name).write_text(json.dumps(casos[n:], ensure_ascii=False, indent=1), encoding="utf-8")
        desarrollo += casos[n:]

    sellado.mkdir(parents=True, exist_ok=True)
    archivo_sellado = sellado / "sellado.json"
    contenido = json.dumps(selladas, ensure_ascii=False, indent=1).encode("utf-8")
    archivo_sellado.write_bytes(contenido)
    huella = hashlib.sha256(contenido).hexdigest()
    (AQUI / "huella_sellado.txt").write_text(f"{huella}  sellado.json\n", encoding="utf-8")

    frases = {t["dice"] for c in selladas for t in c["turnos"] if t.get("dice")}
    # Las marcas {{MES_0}} cambian según el mes: se guardan las doce variantes posibles.
    meses = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"]
    huellas = set()
    for frase in frases:
        variantes = {frase}
        if "{{MES_" in frase:
            variantes = set()
            for m in meses:
                v = frase
                for n in (0, -1, -2):
                    v = v.replace(f"{{{{MES_{n}}}}}", m)
                variantes.add(v)
        for v in variantes:
            normal = normalizar(v)
            if len(normal.split()) >= MINIMO_PALABRAS:
                huellas.add(hashlib.sha256(normal.encode("utf-8")).hexdigest())
    (AQUI.parent.parent / "vsv-ai" / "motor" / "huellas_sellado.json").write_text(
        json.dumps({"huellas": sorted(huellas)}, indent=0), encoding="utf-8")

    por = Counter(c["categoria"] for c in selladas)
    dev = Counter(c["categoria"] for c in desarrollo)
    print(f"Sellado: {len(selladas)} · Desarrollo: {len(desarrollo)} · Total: {len(selladas) + len(desarrollo)} · {len(selladas) / (len(selladas) + len(desarrollo)):.1%} sellado")
    for k in sorted(set(por) | set(dev)):
        print(f"  {k:12} sellado {por[k]:3}  desarrollo {dev[k]:3}")
    print(f"Huella del archivo sellado: {huella}")
    print(f"Huellas de frases: {len(huellas)}")


if __name__ == "__main__":
    main()
