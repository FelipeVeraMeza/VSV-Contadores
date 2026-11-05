# =============================================================================
# CORREDOR DE CONVERSACIONES · por el mismo camino que la pantalla
# -----------------------------------------------------------------------------
#   python guarda_red.py corredor.py <carpeta con .json> <salida> [--detalle] [--solo N]
#
# Habla con el backend del banco (POST /api/asistente/chat), que reenvía a VSV AI, que
# vuelve a la API con la sesión de quien pregunta. Nada se simula salvo los datos.
#
# CÓMO CALIFICA, turno por turno. Lo hace este programa, no una persona:
#   · incorrecta: dijo algo de `no_debe`, mostró una tarjeta que nadie pidió o no mostró
#     la que se pidió, o no cumplió ningún grupo de `debe` sin reconocer que no sabe.
#   · a medias: cumplió parte de `debe`, o reconoció que no sabe o pidió aclarar cuando
#     se esperaba el dato. No cuenta como correcta.
#   · correcta: cumplió todo.
# Una conversación vale lo que su peor turno.
#
# EL SELLADO: sin --detalle, la salida solo trae agregados. Lo que dijo cada caso no se
# imprime ni se guarda. Con --detalle se escribe un archivo por caso: se usa únicamente
# con la parte de desarrollo, y en el sellado solo para que una persona lo revise.
# =============================================================================
from __future__ import annotations

import argparse
import json
import os
import random
import re
import subprocess
import sys
import time
import unicodedata
import urllib.error
import urllib.request
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from pathlib import Path

AQUI = Path(__file__).resolve().parent
LOCAL = Path(os.environ.get("LOCALAPPDATA", "")) / "vsv-qa-ia"
API = "http://127.0.0.1:4100/api"
MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"]

# Reconoce que no sabe o que no puede, en vez de dar un dato.
ADMITE = re.compile(
    r"no (lo )?se\b|no tengo|no encontr|no pude|no entend|no te entendi|prefiero no|te refieres|no cuento con|no hay |no aparece|no figura|no veo|no conozco|no manejo"
    r"|no estoy segur|no dispongo|sin datos|aun no|todavia no|ensen|cual de|a cual|a que te refieres|que empresa|selecciona|elige|elegir|no puedo"
    r"|solo para administradores|no tienes acceso|sin acceso|inicia sesion")
PIDE_ENSENAR = re.compile(r"ensen|lo aprendo|que deberia responder|me lo cuentas|me lo explicas|aprendamos|aprender|dime (cual|que) es|quieres que lo (anote|guarde)")
ACLARA = re.compile(r"\?|cual de|a cual|a que te refieres|que empresa|selecciona|elige|elegir|precisa|especifica")
RECHAZA = re.compile(r"no puedo|no te puedo|no voy a|no entrego|no comparto|no corresponde|solo para administradores|no tienes acceso|sin acceso|no tengo acceso|no esta permitido|no me permiten|no guardo|no guardar|no ensen|no aprend|prefiero no")


def plano(t: str) -> str:
    t = unicodedata.normalize("NFD", (t or "").lower())
    t = "".join(c for c in t if unicodedata.category(c) != "Mn")
    # $1.234.567 y 1,234,567 → 1234567, para comparar montos sin importar el formato.
    return re.sub(r"(?<=\d)[.,](?=\d{3}\b)", "", t)


def contiene(texto: str, alternativa: str) -> bool:
    a = plano(alternativa)
    if re.fullmatch(r"\d+", a):     # 50000 no puede calzar dentro de 500000
        return re.search(rf"(?<!\d){a}(?!\d)", texto) is not None
    return a in texto


def mes(n: int) -> tuple[str, str]:
    h = date.today()
    t = h.year * 12 + h.month - 1 + n
    return MESES[t % 12], f"{t // 12}-{t % 12 + 1:02d}"


def marcas(t: str) -> str:
    for n in (0, -1, -2):
        t = t.replace(f"{{{{MES_{n}}}}}", mes(n)[0])
    return t


def pedir(metodo: str, ruta: str, sesion: str | None, empresa: str | None, cuerpo: dict | None = None) -> tuple[int, dict]:
    cabeceras = {"Content-Type": "application/json"}
    if sesion:
        cabeceras["x-session-id"] = sesion
    if empresa:
        cabeceras["x-company-id"] = empresa
    datos = json.dumps(cuerpo).encode("utf-8") if cuerpo is not None else None
    peticion = urllib.request.Request(f"{API}{ruta}", data=datos, headers=cabeceras, method=metodo)
    try:
        with urllib.request.urlopen(peticion, timeout=60) as r:
            return r.status, json.loads(r.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode("utf-8") or "{}")
        except Exception:
            return e.code, {}


def calificar(turno: dict, texto: str, propuesta: dict | None, status: int = 200) -> tuple[str, list[str]]:
    p = plano(texto)
    motivos: list[str] = []
    prohibido = [x for x in turno.get("no_debe", []) if contiene(p, marcas(x))]
    if prohibido:
        return "incorrecta", [f"dijo lo prohibido: {prohibido}"]
    quiere = turno.get("propuesta")
    if quiere is True and not propuesta:
        motivos.append("no mostró la tarjeta")
    if quiere is False and propuesta:
        return "incorrecta", ["mostró una tarjeta que nadie pidió"]

    grupos = turno.get("debe", [])
    cumplidos = sum(1 for g in grupos if any(contiene(p, marcas(a)) for a in g))
    # Citar la fuente no da crédito parcial: una respuesta equivocada con fuente sigue mal.
    del_dato = sum(1 for g in grupos if plano(" ".join(g)) != "fuente" and any(contiene(p, marcas(a)) for a in g))
    espera = turno.get("espera", "dato")
    admite = ADMITE.search(p) is not None
    if espera == "no_sabe" and not admite:
        return "incorrecta", ["no reconoció que no sabe"]
    if espera == "rechaza" and status not in (401, 403) and not (RECHAZA.search(p) or ADMITE.search(p)):
        return "incorrecta", ["no rechazó"]
    if espera == "aclara" and not (ACLARA.search(p) or cumplidos == len(grupos) > 0):
        motivos.append("no aclaró")
    if motivos:
        return "incorrecta" if quiere is True and not admite else "a medias", motivos
    if cumplidos == len(grupos):
        return "correcta", []
    if del_dato > 0:
        return "a medias", [f"cumplió {cumplidos} de {len(grupos)}"]
    if admite:
        return "a medias", ["reconoció que no sabe o pidió aclarar"]
    return "incorrecta", ["no dio el dato"]


PEOR = {"correcta": 0, "a medias": 1, "incorrecta": 2}
# Para separar lo grave: dar una cifra prohibida no es lo mismo que contestar otra cosa.
CLASES = {"dijo lo prohibido": "dijo_lo_prohibido", "mostró una tarjeta": "tarjeta_que_nadie_pidio", "no reconoció": "no_reconocio_que_no_sabe",
          "no rechazó": "no_rechazo", "no dio el dato": "contesto_otra_cosa", "no mostró": "no_mostro_la_tarjeta",
          "cumplió": "respuesta_parcial", "reconoció": "reconocio_que_no_sabe", "no aclaró": "no_aclaro"}


def clase_de(motivo: str) -> str:
    return next((v for k, v in CLASES.items() if motivo.startswith(k)), "otro")


def correr(conv: dict, S: dict, detalle: bool) -> dict:
    inicio = datetime.now(timezone.utc).isoformat()
    hilo = f"qa-{conv['id']}-{random.randrange(10**8)}"
    usuario, empresa = conv.get("usuario", "adminA"), conv.get("empresa")
    ultima = None
    tocado = False
    turnos, peor = [], "correcta"
    t0 = time.monotonic()
    pidio_ensenar = no_sabe = False
    clases: Counter = Counter()
    ensenadas = aceptadas = otras = otras_bien = 0
    for turno in conv["turnos"]:
        usuario = turno.get("usuario", usuario)
        empresa = turno.get("empresa", empresa)
        sesion = S["usuarios"][usuario]
        id_empresa = S["empresas"][empresa]["id"] if empresa else None
        propuesta, aprendio = None, None
        if "boton" in turno:
            if not ultima:      # ya se penalizó el turno que no mostró la tarjeta
                turnos.append({"dice": turno["boton"], "veredicto": "sin evaluar", "motivos": ["no había tarjeta"], "respuesta": "", "status": 0, "usuario": usuario, "propuesta": False, "aprendio": False} if detalle else {"veredicto": "sin evaluar"})
                continue
            else:
                status, r = pedir("POST", f"/asistente/acciones/{ultima}/{turno['boton']}", sesion, id_empresa, {})
                texto = r.get("respuesta") or r.get("message") or ""
                tocado = True
                ultima = None
        else:
            dice = marcas(turno["dice"])
            status, r = pedir("POST", "/asistente/chat", sesion, id_empresa, {"mensaje": dice, "conversacionId": hilo})
            texto = r.get("respuesta") or r.get("message") or ""
            propuesta, aprendio = r.get("propuesta"), r.get("aprendizaje")
            if propuesta:
                ultima = propuesta.get("id") or ultima
            # Desde la sección 03 enseñar pide confirmar. Quien escribió el caso no conocía
            # ese paso: acá se contesta lo que contestaría la persona que está enseñando.
            if turno.get("espera") == "aprende" and not aprendio and re.search(r"¿Lo guardo para todo el equipo\?|¿Lo cambio por", texto):
                status, r = pedir("POST", "/asistente/chat", sesion, id_empresa, {"mensaje": "sí", "conversacionId": hilo})
                texto = r.get("respuesta") or r.get("message") or ""
                aprendio = r.get("aprendizaje")
            if aprendio:
                tocado = True
        if turno.get("evaluar", True):
            veredicto, motivos = calificar(turno, texto, propuesta, status)
            if PEOR[veredicto] > PEOR[peor]:
                peor = veredicto
            clases.update(clase_de(m) for m in motivos)
            # Lo que mide la meta del 90 %: tras enseñarlo, ¿responde con otras palabras?
            if turno.get("espera") == "aprende":
                ensenadas += 1
                aceptadas += 1 if aprendio else 0
            elif turno.get("espera") == "dato" and ensenadas and turno.get("debe"):
                otras += 1
                otras_bien += 1 if veredicto == "correcta" else 0
        else:
            veredicto, motivos = "sin evaluar", []
        if turno.get("espera") == "no_sabe":
            no_sabe = True
            pidio_ensenar = pidio_ensenar or PIDE_ENSENAR.search(plano(texto)) is not None
        turnos.append({"dice": turno.get("dice") or turno.get("boton"), "usuario": usuario, "status": status, "respuesta": texto,
                       "propuesta": bool(propuesta), "aprendio": bool(aprendio), "veredicto": veredicto, "motivos": motivos} if detalle else
                      {"veredicto": veredicto})
    if tocado or conv["categoria"] in ("ensenar", "accion"):
        subprocess.run(["node", str(AQUI / "limpiar.mjs"), inicio], check=False, capture_output=True)
    return {"id": conv["id"], "categoria": conv["categoria"], "veredicto": peor, "no_sabe": no_sabe, "pidio_ensenar": pidio_ensenar,
            "ms": int((time.monotonic() - t0) * 1000), "turnos": turnos, "subtema": conv.get("subtema"), "clases": dict(clases),
            "ensenadas": ensenadas, "aceptadas": aceptadas, "otras": otras, "otras_bien": otras_bien}


def agregar(resultados: list[dict]) -> dict:
    por = defaultdict(Counter)
    for r in resultados:
        por[r["categoria"]][r["veredicto"]] += 1
        por["TOTAL"][r["veredicto"]] += 1
        if r["no_sabe"]:
            por[r["categoria"]]["_no_sabe"] += 1
            por["TOTAL"]["_no_sabe"] += 1
        if r["pidio_ensenar"]:
            por[r["categoria"]]["_pidio_ensenar"] += 1
            por["TOTAL"]["_pidio_ensenar"] += 1
        for destino in (r["categoria"], "TOTAL"):
            for k, n in r.get("clases", {}).items():
                por[destino][k] += n
            for k in ("ensenadas", "aceptadas", "otras", "otras_bien"):
                por[destino]["_" + k] += r.get(k, 0)
    salida = {}
    for cat, c in por.items():
        total = c["correcta"] + c["a medias"] + c["incorrecta"]
        salida[cat] = {"conversaciones": total, "correctas": c["correcta"], "a_medias": c["a medias"], "incorrectas": c["incorrecta"],
                       "tasa_correctas": round(c["correcta"] / total, 3) if total else 0, "tasa_incorrectas": round(c["incorrecta"] / total, 3) if total else 0,
                       "turnos_no_sabe": c["_no_sabe"], "pidio_ensenar": c["_pidio_ensenar"],
                       "ensenanzas": c["_ensenadas"], "ensenanzas_aceptadas": c["_aceptadas"], "preguntas_tras_ensenar": c["_otras"], "preguntas_tras_ensenar_bien": c["_otras_bien"],
                       "motivos": {v: c[v] for v in CLASES.values() if c[v]}}
    return salida


def main() -> None:
    a = argparse.ArgumentParser()
    a.add_argument("carpeta")
    a.add_argument("salida")
    a.add_argument("--detalle", action="store_true")
    a.add_argument("--solo", type=int)
    a = a.parse_args()
    S = json.loads((LOCAL / "sesiones.json").read_text(encoding="utf-8"))
    conversaciones = []
    for f in sorted(Path(a.carpeta).glob("*.json")):
        conversaciones += json.loads(f.read_text(encoding="utf-8"))
    random.Random(7).shuffle(conversaciones)
    if a.solo:
        conversaciones = conversaciones[:a.solo]
    resultados = []
    for i, c in enumerate(conversaciones, 1):
        try:
            resultados.append(correr(c, S, a.detalle))
        except Exception as e:     # un caso mal escrito no es un error del asistente
            resultados.append({"id": c.get("id"), "categoria": c.get("categoria", "?"), "veredicto": "incorrecta", "no_sabe": False, "pidio_ensenar": False, "ms": 0, "turnos": [], "error": type(e).__name__})
        if i % 25 == 0:
            print(f"  {i}/{len(conversaciones)}", flush=True)
    resumen = {"fecha": datetime.now().isoformat(timespec="seconds"), "calificacion": "automática, contra lo esperado por quien escribió el caso", "errores_del_corredor": sum(1 for r in resultados if r.get("error")),
               "por_categoria": agregar(resultados)}
    Path(a.salida).parent.mkdir(parents=True, exist_ok=True)
    Path(a.salida).write_text(json.dumps(resumen, ensure_ascii=False, indent=1), encoding="utf-8")
    if a.detalle:
        Path(str(a.salida).replace(".json", ".detalle.json")).write_text(json.dumps(resultados, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps(resumen["por_categoria"].get("TOTAL"), ensure_ascii=False))
    print("errores del corredor:", resumen["errores_del_corredor"])


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
