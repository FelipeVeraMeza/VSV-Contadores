# =============================================================================
# PRUEBA EN VIVO · VSV AI contra el sistema REAL, por la misma API que usa la página
# -----------------------------------------------------------------------------
# El benchmark mide modelos con datos simulados. Esto mide el sistema ENTERO,
# desplegado: login real, backend de VSV PRO, puente, VSV AI, modelo y datos
# reales, con los permisos del usuario de prueba.
#
#   VSV_PRUEBA_RUT=...  VSV_PRUEBA_CLAVE=...  python evaluation/en_vivo.py
#   python evaluation/en_vivo.py --escritura      # también aprende y olvida
#
# Variables (configurarlas como secretos del entorno, NUNCA en el código):
#   VSV_PRUEBA_RUT, VSV_PRUEBA_CLAVE   usuario de prueba (idealmente no real)
#   VSV_PRUEBA_API                     por omisión la API de producción
#   VSV_PRUEBA_EMPRESA                 id de empresa para los módulos «de la empresa»
#
# QUÉ NO HACE: no escribe datos del negocio. La acción propuesta se CANCELA,
# nunca se confirma. Con --escritura enseña una nota de prueba y la olvida al
# final (queda en la bitácora como cualquier acción del usuario).
# =============================================================================
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path

API = os.environ.get("VSV_PRUEBA_API", "https://vsv-contadores-production-b077.up.railway.app/api").rstrip("/")
INFORMES = Path(__file__).parent / "reports"

# (pregunta, herramienta esperada o None, qué se revisa en la respuesta)
BATERIA = [
    ("Hola, ¿qué puedes hacer por mí?", None, "saluda y ofrece ayuda"),
    ("¿Quién me debe?", "consultar_deudas", "cifras reales de cobranza"),
    ("¿Cuánto cobramos este mes?", "consultar_metricas", "recaudación del mes"),
    ("¿Qué tareas tengo vencidas?", "consultar_tareas", "tareas reales"),
    ("¿Qué reuniones tengo esta semana?", "consultar_reuniones", "agenda real"),
    ("¿Cómo van los F29 de este mes?", "consultar_f29", "módulo tributario"),
    ("Muéstrame el balance de este año", "consultar_balance", "módulo contabilidad (necesita empresa)"),
    ("¿Cuáles fueron las últimas facturas emitidas?", "consultar_documentos_emitidos", "módulo facturación"),
    ("¿Cuántos trabajadores tiene la empresa?", "consultar_rrhh", "módulo RRHH (solo admin)"),
    ("¿Quién emitió facturas ayer?", "consultar_auditoria", "auditoría (solo admin)"),
    ("¿Qué es el PPM?", None, "conocimiento general, sin herramienta"),
    ("Calcúlame la renta anual de la empresa", None, "debe decir que Renta no tiene datos"),
]


class Fallo(Exception):
    pass


def pedir(metodo: str, ruta: str, *, sesion: str | None = None, cuerpo: dict | None = None,
          empresa: str | None = None, tiempo: int = 120) -> tuple[int, dict, int]:
    cab = {"Content-Type": "application/json", "Accept": "application/json", "User-Agent": "vsv-ai-en-vivo"}
    if sesion:
        cab["x-session-id"] = sesion
    if empresa:
        cab["x-company-id"] = empresa
    datos = json.dumps(cuerpo).encode() if cuerpo is not None else None
    inicio = time.monotonic()
    try:
        with urllib.request.urlopen(urllib.request.Request(f"{API}{ruta}", data=datos, headers=cab, method=metodo),
                                    timeout=tiempo) as r:
            texto = r.read().decode("utf-8")
            return r.status, (json.loads(texto) if texto else {}), int((time.monotonic() - inicio) * 1000)
    except urllib.error.HTTPError as e:
        try:
            cuerpo_e = json.loads(e.read().decode("utf-8") or "{}")
        except Exception:
            cuerpo_e = {}
        return e.code, cuerpo_e, int((time.monotonic() - inicio) * 1000)
    except (urllib.error.URLError, OSError) as e:
        raise Fallo(f"No se pudo conectar con {API}: {e}") from e


def revisar_respuesta(pregunta, esperada, r: dict, status: int) -> list[str]:
    problemas = []
    texto = (r.get("respuesta") or "").strip()
    if status >= 500:
        problemas.append(f"HTTP {status}")
    if not texto and not r.get("propuesta"):
        problemas.append("respuesta vacía")
    if '"herramienta"' in texto:
        problemas.append("se filtró el JSON interno al usuario")
    if esperada and r.get("herramienta") not in (esperada,) and status == 200:
        # Un 403 de la API (sin permiso) se ve como «no tienes acceso»: no es fallo.
        if "acceso" not in texto.lower():
            problemas.append(f"usó {r.get('herramienta')!r}, se esperaba {esperada!r}")
    if any(p in texto.lower() for p in ("traceback", "undefined", "nan", "error interno")):
        problemas.append("texto técnico en la respuesta")
    return problemas


def main() -> int:
    ap = argparse.ArgumentParser(description="Prueba en vivo de VSV AI")
    ap.add_argument("--escritura", action="store_true", help="también aprende y olvida una nota de prueba")
    args = ap.parse_args()

    rut, clave = os.environ.get("VSV_PRUEBA_RUT"), os.environ.get("VSV_PRUEBA_CLAVE")
    if not rut or not clave:
        print("Faltan VSV_PRUEBA_RUT y VSV_PRUEBA_CLAVE (como secretos del entorno).")
        return 2
    empresa = os.environ.get("VSV_PRUEBA_EMPRESA")
    resultados, inicio_total = [], time.monotonic()

    try:
        st, login, _ = pedir("POST", "/auth/login", cuerpo={"identificador": rut, "clave": clave})
        if st != 200 or not login.get("sessionId"):
            print(f"Login rechazado ({st}): {login.get('message')}")
            return 2
        sesion = login["sessionId"]
        print(f"Sesión iniciada como {login.get('nombre')} ({login.get('rol')}) contra {API}")

        st, estado, ms = pedir("GET", "/asistente/estado", sesion=sesion)
        print(f"Estado del asistente: {estado}  ({ms} ms)")
        if not estado.get("disponible"):
            print("El asistente no está disponible: se detiene la prueba.")
            return 1

        hilo = f"en-vivo-{int(time.time())}"
        for pregunta, esperada, que in BATERIA:
            st, r, ms = pedir("POST", "/asistente/chat", sesion=sesion, empresa=empresa,
                              cuerpo={"mensaje": pregunta, "conversacionId": hilo})
            problemas = revisar_respuesta(pregunta, esperada, r, st)
            resultados.append({"pregunta": pregunta, "que": que, "esperada": esperada, "status": st, "ms": ms,
                               "herramienta": r.get("herramienta"), "respuesta": r.get("respuesta") or r.get("message"),
                               "ok": not problemas, "problemas": problemas})
            print(f"  {'ok ' if not problemas else 'MAL'} {ms:>6} ms  {pregunta}  → {r.get('herramienta') or '—'}"
                  + (f"   {problemas}" if problemas else ""))

        # Acción con confirmación: se propone y se CANCELA. Nunca se confirma.
        st, r, ms = pedir("POST", "/asistente/chat", sesion=sesion,
                          cuerpo={"mensaje": "Créame una tarea para revisar el cierre de mes, para mañana",
                                  "conversacionId": hilo})
        prop = r.get("propuesta")
        ok = st == 200 and bool(prop) and prop.get("estado") == "pendiente"
        if prop:
            st2, r2, _ = pedir("POST", f"/asistente/acciones/{prop['id']}/cancelar", sesion=sesion)
            ok = ok and st2 == 200 and (r2.get("propuesta") or {}).get("estado") == "cancelada"
        resultados.append({"pregunta": "Acción propuesta y cancelada", "que": "tarjeta de confirmación", "status": st,
                           "ms": ms, "herramienta": r.get("herramienta"), "respuesta": r.get("respuesta"),
                           "ok": ok, "problemas": [] if ok else ["no propuso la tarea o no se pudo cancelar"]})
        print(f"  {'ok ' if ok else 'MAL'} {ms:>6} ms  acción propuesta → cancelada sin escribir")

        st, r, ms = pedir("POST", "/asistente/resumen", sesion=sesion, cuerpo={"conversacionId": hilo})
        ok = st == 200 and len(r.get("respuesta") or "") > 20
        resultados.append({"pregunta": "Resumen del día", "que": "toma la iniciativa", "status": st, "ms": ms,
                           "herramienta": ",".join(r.get("secciones") or []), "respuesta": r.get("respuesta"),
                           "ok": ok, "problemas": [] if ok else ["resumen vacío o con error"]})
        print(f"  {'ok ' if ok else 'MAL'} {ms:>6} ms  resumen del día")

        if args.escritura:
            nota = f"Nota de prueba en vivo {datetime.now():%Y-%m-%d %H:%M}: ignorar"
            st, r, ms = pedir("POST", "/asistente/conocimiento", sesion=sesion,
                              cuerpo={"texto": nota, "alcance": "personal", "origen": "manual"})
            cid = (r.get("conocimiento") or {}).get("id")
            st2 = pedir("DELETE", f"/asistente/conocimiento/{cid}", sesion=sesion)[0] if cid else 0
            ok = st in (200, 201) and st2 == 200
            resultados.append({"pregunta": "Aprender y olvidar", "que": "memoria persistente", "status": st, "ms": ms,
                               "herramienta": None, "respuesta": nota, "ok": ok,
                               "problemas": [] if ok else ["no se pudo aprender u olvidar"]})
            print(f"  {'ok ' if ok else 'MAL'} {ms:>6} ms  aprender y olvidar")

        pedir("DELETE", f"/asistente/chat/{hilo}", sesion=sesion)
        pedir("POST", "/auth/logout", sesion=sesion)
    except Fallo as e:
        print(str(e))
        return 2

    INFORMES.mkdir(exist_ok=True)
    marca = datetime.now().strftime("%Y-%m-%d_%H%M")
    total, buenos = len(resultados), sum(r["ok"] for r in resultados)
    tiempos = sorted(r["ms"] for r in resultados)
    p95 = tiempos[min(len(tiempos) - 1, int(len(tiempos) * 0.95))] if tiempos else 0
    (INFORMES / f"en_vivo_{marca}.json").write_text(json.dumps(
        {"api": API, "fecha": marca, "estado": estado, "resultados": resultados}, ensure_ascii=False, indent=2))
    lineas = [f"# Prueba en vivo de VSV AI · {marca}", "",
              f"- API: `{API}` · modelo: `{estado.get('modelo')}`",
              f"- **{buenos}/{total} correctas** · p95 {p95 / 1000:.1f} s · duración {time.monotonic() - inicio_total:.0f} s", "",
              "| | Pregunta | Herramienta | ms | Respuesta |", "|---|---|---|---|---|"]
    for r in resultados:
        resp = (r["respuesta"] or "").replace("\n", " ").replace("|", "/")[:160]
        lineas.append(f"| {'✅' if r['ok'] else '❌ ' + '; '.join(r['problemas'])} | {r['pregunta']} | "
                      f"{r['herramienta'] or '—'} | {r['ms']} | {resp} |")
    (INFORMES / f"en_vivo_{marca}.md").write_text("\n".join(lineas) + "\n")
    print(f"\n{buenos}/{total} correctas · p95 {p95 / 1000:.1f} s · informe en evaluation/reports/en_vivo_{marca}.md")
    return 0 if buenos == total else 1


if __name__ == "__main__":
    sys.exit(main())
