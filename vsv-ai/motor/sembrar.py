# =============================================================================
# SEMBRAR · la carga inicial de la memoria, por la API
# -----------------------------------------------------------------------------
# Pasa a la base lo que estaba en archivos: las 160 preguntas, los sinónimos, las
# frases de entrenamiento y el modelo ya medido. Se corre una vez, DESPUÉS de aplicar
# la migración 2026-11-04_ia_memoria.sql, con la sesión de un administrador de la
# organización dueña:
#
#   set VSV_API_URL=https://.../api
#   set VSV_SESION=<la sesión, nunca escrita en un archivo>
#   python -m motor.sembrar
#
# Se puede repetir: lo que ya está no se toca, así que no pisa correcciones.
#   python -m motor.sembrar --ver    → muestra cuánto cargaría, sin llamar a nadie
# =============================================================================
from __future__ import annotations

import base64
import hashlib
import os
import sys

from motor import entrenar
from motor.base_conocimiento import FUENTES, PREGUNTAS, SINONIMOS
from motor.clasificador import Clasificador, normalizar
from motor.memoria import RUTA_MODELO

POR_TANDA = 500
# Los de validación cruzada del modelo que se carga (motor/entrenar.py, 04-11-2026).
METRICAS_INICIALES = {"validacion": {"frases": 525, "tasa": 437 / 525, "precisionSegura": 0.884},
                      "nota": "Benchmark 89/91, ya visto: no es una medición a ciegas."}


def entradas() -> list[dict]:
    salida = []
    for p in PREGUNTAS:
        nombre, url, nivel = FUENTES[p[4]]
        salida.append({"clave": normalizar(p[0])[:160], "pregunta": p[0], "formas": list(p[1]), "prueba": p[2],
                       "respuesta": p[3], "fuente": nombre, "url": url, "nivel": nivel,
                       "caduca": p[5] if len(p) > 5 else None})
    return salida


def sinonimos() -> list[dict]:
    return [{"origen": o, "destino": d, "orden": i} for i, (o, d) in enumerate(SINONIMOS)]


def ejemplos() -> list[dict]:
    """Exactamente lo que entrena motor/entrenar.py hoy, con su procedencia."""
    filas: dict[tuple[str, str], dict] = {}
    for origen, frases in (("semilla", entrenar.a_mano()), ("gramatica", entrenar.expandir()), ("base", entrenar.base())):
        for frase, intencion in entrenar.limpiar(frases):
            filas.setdefault((normalizar(frase), intencion),
                             {"frase": frase, "intencion": intencion, "uso": "entrenar", "origen": origen})
    return list(filas.values())


def modelo() -> dict:
    m = Clasificador.cargar(RUTA_MODELO)
    crudo = m.a_bytes()
    return {"artefacto": base64.b64encode(crudo).decode("ascii"), "sha256": hashlib.sha256(crudo).hexdigest(),
            "frases": len(entrenar.datos()), "clases": len(m.clases), "metricas": METRICAS_INICIALES}


def main() -> None:
    for flujo in (sys.stdout, sys.stderr):
        if hasattr(flujo, "reconfigure"):
            flujo.reconfigure(encoding="utf-8", errors="replace")
    filas = ejemplos()
    print(f"Por cargar: {len(PREGUNTAS)} preguntas, {len(SINONIMOS)} sinónimos, {len(filas)} frases y 1 modelo.")
    if "--ver" in sys.argv:
        return

    from tools.cliente import ClienteVsvPro
    sesion = os.environ.get("VSV_SESION")
    if not sesion or not os.environ.get("VSV_API_URL"):
        raise SystemExit("Faltan VSV_API_URL o VSV_SESION.")
    cliente = ClienteVsvPro(sesion=sesion)

    def enviar(cuerpo: dict) -> dict:
        r = cliente.pedir("POST", "/api/asistente/ia/semilla", cuerpo=cuerpo)
        if not r.ok:
            raise SystemExit(f"Falló la carga: {r.error}")
        return r.datos

    total = {"entradas": 0, "sinonimos": 0, "ejemplos": 0}
    total["entradas"] = enviar({"entradas": entradas()})["entradas"]
    total["sinonimos"] = enviar({"sinonimos": sinonimos()})["sinonimos"]
    for i in range(0, len(filas), POR_TANDA):
        total["ejemplos"] += enviar({"ejemplos": filas[i:i + POR_TANDA]})["ejemplos"]
    cargado = enviar({"modelo": modelo()})["modelo"]
    print(f"Cargado: {total}, modelo {'activado' if cargado else 'ya había uno'}.")


if __name__ == "__main__":
    main()
