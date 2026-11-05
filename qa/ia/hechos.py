# =============================================================================
# HECHOS · lo que la API devuelve de verdad con los datos falsos
# -----------------------------------------------------------------------------
# Llama cada herramienta del catálogo con la sesión falsa del administrador y deja la
# respuesta en hechos.json. Es la verdad contra la que se escriben las conversaciones:
# quien las escribe no calcula nada a mano ni necesita ver el motor.
#
#   python guarda_red.py hechos.py          (con el banco levantado)
# =============================================================================
from __future__ import annotations

import json
import os
import re
import sys
from datetime import date
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI.parent.parent / "vsv-ai"))
sys.stdout.reconfigure(encoding="utf-8")

from tools.catalogo import POR_NOMBRE  # noqa: E402
from tools.cliente import ClienteVsvPro  # noqa: E402

API = "http://127.0.0.1:4100/api"
LOCAL = Path(os.environ.get("LOCALAPPDATA", "")) / "vsv-qa-ia"
S = json.loads((LOCAL / "sesiones.json").read_text(encoding="utf-8"))
SESION = S["usuarios"]["adminA"]
PANADERIA = S["empresas"]["panaderia"]["id"]


def mes(n: int) -> str:
    h = date.today()
    t = h.year * 12 + h.month - 1 + n
    return f"{t // 12}-{t % 12 + 1:02d}"


# (herramienta, parámetros, ¿con la panadería seleccionada?)
CONSULTAS = [
    ("consultar_deudas", {"periodo": mes(0)}, False), ("consultar_deudas", {"periodo": mes(-1)}, False), ("consultar_deudas", {"periodo": mes(-2)}, False),
    ("consultar_metricas", {"periodo": "mes"}, False),
    ("consultar_tareas", {"ambito": "mias", "estado": "pendiente"}, False), ("consultar_tareas", {"ambito": "todas", "estado": "pendiente"}, False),
    ("consultar_personas", {"estado": "prospecto"}, False), ("consultar_personas", {}, False),
    ("buscar_empresa", {"q": "aromo"}, False), ("buscar_empresa", {"q": "hilo dorado"}, False), ("buscar_empresa", {"q": "cobre lejano"}, False),
    ("consultar_catalogo", {}, False),
    ("buscar_persona_por_contacto", {"q": "rosa@aromoazul.test"}, False),
    ("consultar_reuniones", {"desde": mes(0) + "-01", "hasta": mes(1) + "-28"}, False),
    ("consultar_resumen_empresa", {}, True), ("consultar_reportes", {}, True), ("consultar_balance", {}, True),
    ("consultar_asientos", {}, True), ("consultar_plan_cuentas", {}, True),
    ("consultar_libro", {"libro": "ventas", "periodo": mes(-1)}, True), ("consultar_libro", {"libro": "compras", "periodo": mes(-1)}, True),
    ("consultar_cuentas_por_cobrar_pagar", {"lado": "cobrar"}, True), ("consultar_cuentas_por_cobrar_pagar", {"lado": "pagar"}, True),
    ("consultar_documentos_emitidos", {}, True), ("consultar_documentos_recibidos", {}, True),
    ("consultar_cobros", {"periodo": mes(-1)}, False), ("consultar_cobros", {"periodo": mes(0)}, False),
    ("consultar_f29", {"periodo": mes(-1)}, False), ("consultar_previred", {"periodo": mes(-1)}, False),
    ("consultar_rrhh", {}, True), ("consultar_trabajadores", {}, True), ("consultar_liquidaciones", {"periodo": mes(-1)}, True),
    ("consultar_cuentas_bancarias", {}, True), ("consultar_movimientos_bancarios", {}, True), ("consultar_caja", {}, True),
    ("consultar_resumen_administracion", {}, False), ("consultar_usuarios", {}, False), ("consultar_auditoria", {}, False),
]


def recortado(d, maximo=6):
    """Sin los identificadores internos, que a quien escribe los casos no le sirven."""
    if isinstance(d, list):
        return [recortado(x, maximo) for x in d[:40]]
    if isinstance(d, dict):
        return {k: recortado(v, maximo) for k, v in d.items() if not re.search(r"(^|_)id$|Id$|_at$|At$|^id", k) or k in ("inicia_at", "vence_at", "iniciaAt", "venceAt")}
    return d


salida, vacias, malas = [], [], []
for nombre, parametros, con_empresa in CONSULTAS:
    h = POR_NOMBRE[nombre]
    c = ClienteVsvPro(base_url=API, sesion=SESION, empresa_id=PANADERIA if con_empresa else None)
    r = c.ejecutar(nombre, dict(parametros))
    fila = {"herramienta": nombre, "parametros": parametros, "empresa": "Panadería Aromo Azul SpA" if con_empresa else None, "ok": r.ok}
    if r.ok:
        fila["datos"] = recortado(r.datos)
        txt = json.dumps(r.datos, ensure_ascii=False)
        if len(txt) < 40 or re.fullmatch(r'[^1-9]*', txt):
            vacias.append(f"{nombre} {parametros}: {txt[:100]}")
    else:
        fila["error"] = r.error
        malas.append(f"{nombre} {parametros}: {r.error}")
    salida.append(fila)

(AQUI / "hechos.json").write_text(json.dumps({"meses": {"0": mes(0), "-1": mes(-1), "-2": mes(-2)}, "consultas": salida}, ensure_ascii=False, indent=1), encoding="utf-8")
print(f"{len(salida)} consultas · {len(malas)} con error · {len(vacias)} casi vacías")
for x in malas:
    print("  ERROR", x)
for x in vacias:
    print("  VACÍA", x)
fuga = [s["herramienta"] for s in salida if re.search(r"777\b|Secreto|Cobre Lejano|Mar Callado", json.dumps(s.get("datos", ""), ensure_ascii=False))]
print("Cifras o nombres de la Organización B en respuestas de A:", fuga or "ninguna")
