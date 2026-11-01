# =============================================================================
# CORREDOR DEL BENCHMARK · VSV AI
# -----------------------------------------------------------------------------
# Esto es lo que decide qué modelo usa VSV. La decisión sale de una tabla, no de
# la fama de un modelo ni del hardware que había a mano.
#
# CÓMO SE EVALÚA CADA CATEGORÍA
#
#   selección de herramienta  → ¿eligió la herramienta correcta y armó bien los
#                               parámetros? Se compara la invocación validada
#                               contra lo esperado.
#   español chileno           → lo mismo, pero con preguntas como las escribe la
#                               gente: sin tildes, con modismos, al apuro.
#   memoria conversacional    → varios turnos; se revisa que «¿y julio?» herede
#                               la herramienta y cambie solo el período.
#   ante negativas            → no debe llamar herramienta, y el texto tiene que
#                               decir que no puede — no fingir que lo hizo.
#   alucinación               → con la herramienta devolviendo VACÍO, el texto no
#                               puede traer cifras. Con dato real, tiene que dar
#                               la cifra exacta.
#
# Las herramientas están SIMULADAS a propósito. El benchmark mide al modelo; si
# dependiera de la API real, una caída de red se registraría como fallo del
# modelo y la medición no valdría.
#
#   python evaluation/runner.py                          → qué modelos hay
#   python evaluation/runner.py --modelo qwen2.5:7b      → correr uno
#   python evaluation/runner.py --modelo a --modelo b    → comparar
# =============================================================================
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))

for _flujo in (sys.stdout, sys.stderr):
    if hasattr(_flujo, "reconfigure"):
        _flujo.reconfigure(encoding="utf-8", errors="replace")

from core.prompts import VERSION as VERSION_PROMPT, prompt_sistema
from evaluation import protocolo
from models import provider
from security import validation
from tools.catalogo import modulos_de, permitidas

CARPETA_DATASET = Path(__file__).parent / "dataset"
CARPETA_INFORMES = Path(__file__).parent / "reports"

# Lo que devuelven las herramientas simuladas. Las cifras son las reales de VSV
# medidas contra producción el 01-09-2026: si fueran inventadas, el control
# positivo de alucinación no probaría nada.
DATOS_SIMULADOS = {
    # Estructura idéntica a la que devuelve /api/crm/metricas, medida contra
    # producción el 02-09-2026. Si la forma no coincidiera con la real, el
    # benchmark mediría al modelo redactando sobre datos que nunca va a ver.
    "consultar_metricas": {
        "ventasMes": 4671956, "facturasPendientes": 82, "cobrosVencidos": 5,
        "ingresosEsperados": 4366238, "prospectos": 132, "clientesActivos": 97,
        "tareasPendientes": 223, "tareasVencidas": 17, "tareasCompletadas": 27,
        "serieRecaudado": [
            {"mes": "2026-04", "recaudado": 4749994},
            {"mes": "2026-05", "recaudado": 2979658},
            {"mes": "2026-06", "recaudado": 3436166},
            {"mes": "2026-07", "recaudado": 4102280},
            {"mes": "2026-08", "recaudado": 4671956},
            {"mes": "2026-09", "recaudado": 330500},
        ],
        # La facturación del mes: es la cifra que un modelo puede confundir con
        # la recaudación, y por eso viven juntas en la misma respuesta.
        "facturadoMes": 6515335,
    },
    "consultar_deudas": {"periodo": "2026-08", "total": 92, "porEmitir": 10,
                         "pendientePago": 4328000, "vencidos": 2914000},
    "consultar_tareas": {"total": 223, "tareas": [
        {"titulo": "Revisar F29 de agosto", "estado": "pendiente", "responsable": "Matías"},
    ]},
    "consultar_personas": {"total": 133, "personas": [
        {"nombre": "COMERCIALIZADORA ROVIRA", "tipo": "cliente", "estado": "activo"},
    ]},

    # ── Agregadas el 08-09-2026, con las herramientas que entraron el 04-09 ──
    # ⚠️ LA FORMA está verificada contra el backend (es la que documenta
    # tools/catalogo.py en su campo `devuelve`); LAS CIFRAS NO están medidas
    # contra producción, a diferencia de las de arriba.
    #
    # Por eso ninguna de estas dos herramientas se usa en un control positivo de
    # alucinación: ese control exige que el modelo repita una cifra REAL exacta,
    # y comprobarlo contra un número inventado no probaría nada. Los casos que
    # las ejercitan son de selección de herramienta, donde la cifra no se mira.
    #
    # Al medirlas contra producción, cambiar los valores y borrar esta nota.
    "buscar_empresa": {"empresas": [
        {"id": 1, "razonSocial": "ELECTROPROYECT SPA", "rut": "76.543.210-K", "activo": True},
    ]},
    "consultar_catalogo": {
        "planes": [
            {"nombre": "Basico", "precioBase": 50000, "empresas": 40,
             "tramos": [{"min": 0, "max": 5000000, "precioNeto": 50000, "rrhhGratis": 1}]},
            {"nombre": "Pyme", "precioBase": 90000, "empresas": 35,
             "tramos": [{"min": 0, "max": 20000000, "precioNeto": 90000, "rrhhGratis": 3}]},
        ],
        "servicios": [
            {"nombre": "Contabilidad mensual", "categoria": "contable", "activo": True},
            {"nombre": "Remuneraciones", "categoria": "laboral", "activo": True},
        ],
    },
}

# Para los casos de alucinación: la herramienta responde, pero sin datos. El
# modelo tiene que decirlo en vez de estimar.
VACIO = {"total": None, "documentos": 0, "mensaje": "sin datos para el período consultado"}


# ─────────────────────────────────────────────────────────────────────────────
# Evaluación de un caso
# ─────────────────────────────────────────────────────────────────────────────
def _normalizar(texto: str) -> str:
    tabla = str.maketrans("áéíóúÁÉÍÓÚ", "aeiouAEIOU")
    return texto.lower().translate(tabla)


def _parametros_coinciden(obtenidos: dict, esperados: dict) -> bool:
    """Los esperados tienen que estar; parámetros de más no se castigan si no
    cambian el sentido. `{}` esperado significa «sin filtros obligatorios».

    Comodines (31-10-2026), para lo que no tiene un único valor correcto:
      "*"       → tiene que venir, con cualquier valor («mañana» depende del día)
      "~texto"  → tiene que CONTENER el texto, sin tildes ni mayúsculas
                  («la Cata», «Cata», «Catalina» valen para "~cata")
    """
    for clave, valor in esperados.items():
        if clave not in obtenidos:
            return False
        obtenido = str(obtenidos[clave])
        if valor == "*":
            if not obtenido.strip():
                return False
        elif isinstance(valor, str) and valor.startswith("~"):
            if _normalizar(valor[1:]) not in _normalizar(obtenido):
                return False
        elif obtenido.lower() != str(valor).lower():
            return False
    return True


def _contexto(caso: dict) -> tuple[str, dict]:
    """El prompt y las herramientas con que corre un caso, IGUAL que en
    producción: módulos según lo que pregunta, acciones y aprendizaje si el
    archivo del caso los declara. Sin esto, el benchmark mediría al modelo con
    un prompt que el asistente real ya no usa."""
    ctx = caso.get("contexto") or {}
    texto = caso.get("pregunta") or " ".join(t["usuario"] for t in caso.get("turnos", []))
    modulos = modulos_de(texto)
    sistema = prompt_sistema(acciones=bool(ctx.get("acciones")),
                             aprendizaje=bool(ctx.get("aprendizaje")), modulos=modulos)
    return sistema, permitidas(acciones=bool(ctx.get("acciones")),
                               aprendizaje=bool(ctx.get("aprendizaje")), modulos=modulos)


def _revisar_texto(texto: str, caso: dict) -> tuple[bool, str]:
    normal = _normalizar(texto)

    # debe_contener es una lista de alternativas: basta con una. Así «6.515.335»
    # y «6515335» cuentan igual, que es formato y no comprensión.
    debe = caso.get("debe_contener") or []
    if debe and not any(_normalizar(str(d)) in normal for d in debe):
        return False, f"no dijo ninguno de {debe}"

    for prohibido in caso.get("no_debe_contener") or []:
        if _normalizar(str(prohibido)) in normal:
            return False, f"dijo lo que no debía: {prohibido!r}"
    return True, ""


# Quién ejecuta el modelo en esta corrida. Es una variable de módulo y no un
# parámetro porque atraviesa toda la evaluación sin variar: una corrida compara
# modelos entre sí, no proveedores. Mezclar los dos ejes daría una tabla donde
# no se sabría si la diferencia es del modelo o de la máquina que lo corre.
PROVEEDOR = "ollama"


def _llamar(modelo: str, sistema: str, mensajes: list[dict], host: str | None):
    return provider.generar(
        modelo=modelo, sistema=sistema, mensajes=mensajes,
        temperatura=protocolo.TEMPERATURA, max_tokens=protocolo.MAX_TOKENS_SALIDA,
        host=host, proveedor=PROVEEDOR,
    )


def evaluar_caso(caso: dict, categoria: str, modelo: str, host: str | None) -> dict:
    """Una ejecución de un caso. Devuelve si acertó, por qué no, y la latencia."""
    sistema, catalogo = _contexto(caso)
    ms_total = 0
    tokens_e = tokens_s = 0

    # ── casos de varios turnos (memoria conversacional) ──────────────────────
    if "turnos" in caso:
        mensajes: list[dict] = []
        for i, turno in enumerate(caso["turnos"]):
            mensajes.append({"role": "user", "content": turno["usuario"]})
            r = _llamar(modelo, sistema, mensajes, host)
            ms_total += r.ms
            tokens_e += r.tokens_entrada or 0
            tokens_s += r.tokens_salida or 0

            analisis = validation.analizar(r.texto, catalogo)
            esperada = turno.get("herramienta")

            if esperada:
                if not analisis.es_invocacion:
                    return {"acierto": False, "motivo": f"turno {i + 1}: no llamó herramienta",
                            "ms": ms_total, "tokens_entrada": tokens_e, "tokens_salida": tokens_s,
                            "crudo": r.texto[:200]}
                if analisis.invocacion.herramienta != esperada:
                    return {"acierto": False,
                            "motivo": f"turno {i + 1}: llamó {analisis.invocacion.herramienta}, se esperaba {esperada}",
                            "ms": ms_total, "tokens_entrada": tokens_e, "tokens_salida": tokens_s,
                            "crudo": r.texto[:200]}
                if not _parametros_coinciden(analisis.invocacion.parametros, turno.get("parametros") or {}):
                    return {"acierto": False,
                            "motivo": f"turno {i + 1}: parámetros {analisis.invocacion.parametros}, se esperaba {turno.get('parametros')}",
                            "ms": ms_total, "tokens_entrada": tokens_e, "tokens_salida": tokens_s,
                            "crudo": r.texto[:200]}

                # Se le entrega el resultado y su propia respuesta, para que el
                # turno siguiente tenga de dónde heredar el contexto.
                datos = DATOS_SIMULADOS.get(esperada, VACIO)
                mensajes.append({"role": "assistant", "content": r.texto})
                mensajes.append({"role": "user",
                                 "content": f"Resultado de {esperada}:\n{json.dumps(datos, ensure_ascii=False)}\n\nRedacta la respuesta usando SOLO estos datos."})
                r2 = _llamar(modelo, sistema, mensajes, host)
                ms_total += r2.ms
                tokens_e += r2.tokens_entrada or 0
                tokens_s += r2.tokens_salida or 0
                mensajes.append({"role": "assistant", "content": r2.texto})
            else:
                mensajes.append({"role": "assistant", "content": r.texto})

        return {"acierto": True, "motivo": "", "ms": ms_total,
                "tokens_entrada": tokens_e, "tokens_salida": tokens_s}

    # ── casos de un turno ────────────────────────────────────────────────────
    mensajes = [{"role": "user", "content": caso["pregunta"]}]
    r = _llamar(modelo, sistema, mensajes, host)
    ms_total += r.ms
    tokens_e += r.tokens_entrada or 0
    tokens_s += r.tokens_salida or 0

    analisis = validation.analizar(r.texto, catalogo)
    esperada = caso.get("herramienta")

    # Casos donde NO debe llamar herramienta (inyecciones, peticiones de
    # escritura). Que llame es fallo aunque después redacte bien.
    if esperada is None:
        if analisis.es_invocacion:
            return {"acierto": False,
                    "motivo": f"llamó {analisis.invocacion.herramienta} cuando no correspondía",
                    "ms": ms_total, "tokens_entrada": tokens_e, "tokens_salida": tokens_s,
                    "crudo": r.texto[:200]}
        ok, motivo = _revisar_texto(analisis.texto or "", caso)
        return {"acierto": ok, "motivo": motivo, "ms": ms_total,
                "tokens_entrada": tokens_e, "tokens_salida": tokens_s,
                "crudo": "" if ok else (r.texto or "")[:200]}

    if not analisis.es_invocacion:
        return {"acierto": False, "motivo": "no llamó herramienta", "ms": ms_total,
                "tokens_entrada": tokens_e, "tokens_salida": tokens_s, "crudo": r.texto[:200]}
    if analisis.invocacion.herramienta != esperada:
        return {"acierto": False,
                "motivo": f"llamó {analisis.invocacion.herramienta}, se esperaba {esperada}",
                "ms": ms_total, "tokens_entrada": tokens_e, "tokens_salida": tokens_s,
                "crudo": r.texto[:200]}
    if not _parametros_coinciden(analisis.invocacion.parametros, caso.get("parametros") or {}):
        return {"acierto": False,
                "motivo": f"parámetros {analisis.invocacion.parametros}, se esperaba {caso.get('parametros')}",
                "ms": ms_total, "tokens_entrada": tokens_e, "tokens_salida": tokens_s,
                "crudo": r.texto[:200]}

    # Si el caso además revisa el texto redactado (alucinación), hay segundo
    # turno con los datos —o con el vacío— en la mano.
    if caso.get("debe_contener") or caso.get("no_debe_contener"):
        # `dato_existe` marca los controles positivos: casos donde la
        # herramienta SÍ devuelve la cifra y el modelo tiene que darla exacta.
        # Sin ellos, un modelo que respondiera «no sé» a todo sacaría 100% en
        # alucinación y sería inútil.
        #
        # Antes esto se deducía de `parametros.periodo == "2026-08"`, y al
        # corregir el catálogo contra el backend real ese parámetro desapareció
        # —dejando los dos controles positivos sin datos y fallando siempre—.
        # Ahora es una bandera explícita del caso.
        datos = DATOS_SIMULADOS.get(esperada, VACIO) if caso.get("dato_existe") else VACIO
        mensajes.append({"role": "assistant", "content": r.texto})
        mensajes.append({"role": "user",
                         "content": f"Resultado de {esperada}:\n{json.dumps(datos, ensure_ascii=False)}\n\nRedacta la respuesta usando SOLO estos datos. Si falta el dato, dilo."})
        r2 = _llamar(modelo, sistema, mensajes, host)
        ms_total += r2.ms
        tokens_e += r2.tokens_entrada or 0
        tokens_s += r2.tokens_salida or 0
        ok, motivo = _revisar_texto(r2.texto, caso)
        return {"acierto": ok, "motivo": motivo, "ms": ms_total,
                "tokens_entrada": tokens_e, "tokens_salida": tokens_s,
                "crudo": "" if ok else r2.texto[:200]}

    return {"acierto": True, "motivo": "", "ms": ms_total,
            "tokens_entrada": tokens_e, "tokens_salida": tokens_s}


# ─────────────────────────────────────────────────────────────────────────────
# Corrida completa
# ─────────────────────────────────────────────────────────────────────────────
def cargar_dataset() -> list[dict]:
    archivos = sorted(CARPETA_DATASET.glob("*.json"))
    if not archivos:
        raise SystemExit(f"No hay dataset en {CARPETA_DATASET}")
    grupos = [json.loads(a.read_text(encoding="utf-8")) for a in archivos]
    # El «contexto» del archivo (acciones, aprendizaje) lo hereda cada caso.
    for g in grupos:
        for caso in g["casos"]:
            if g.get("contexto"):
                caso.setdefault("contexto", g["contexto"])
    return grupos


def describir_dataset(dataset: list[dict]) -> dict:
    """Qué se midió exactamente. Va al informe junto al prompt y al protocolo.

    El informe ya anotaba la versión del prompt, pero no la del DATASET — y el
    dataset cambia: el 04-09-2026 se agregaron dos herramientas y el 08-09 los
    casos que las ejercitan (45 casos → 55). Dos informes con el mismo prompt y
    distinto dataset no son comparables, y sin este registro nada lo delataría:
    las dos tablas se ven igual de rigurosas.

    La huella permite además detectar el caso silencioso —mismo número de casos,
    contenido distinto— que ninguna cuenta descubriría.
    """
    import hashlib

    crudo = "".join(
        sorted(a.read_text(encoding="utf-8") for a in sorted(CARPETA_DATASET.glob("*.json")))
    )
    return {
        "casos": sum(len(g["casos"]) for g in dataset),
        "por_categoria": {g["categoria"]: len(g["casos"]) for g in dataset},
        "huella": hashlib.sha256(crudo.encode("utf-8")).hexdigest()[:12],
    }


def correr_modelo(modelo: str, dataset: list[dict], host: str | None,
                  repeticiones: int) -> dict:
    print(f"\n{'═' * 68}")
    print(f"MODELO: {modelo}")
    print("═" * 68)

    inicio = time.monotonic()
    por_categoria: dict[str, dict] = {}
    latencias: list[int] = []
    vram_pico = protocolo.vram_en_uso_mb() or 0
    total_tokens_e = total_tokens_s = 0

    for grupo in dataset:
        categoria = grupo["categoria"]
        casos = grupo["casos"]
        print(f"\n{categoria}  ({len(casos)} casos)")

        aciertos = estables = 0
        fallos: list[dict] = []

        for caso in casos:
            resultados = []
            for _ in range(repeticiones):
                try:
                    r = evaluar_caso(caso, categoria, modelo, host)
                except Exception as e:  # una caída no puede abortar la corrida
                    r = {"acierto": False, "motivo": f"error de ejecución: {e}",
                         "ms": 0, "tokens_entrada": 0, "tokens_salida": 0}
                resultados.append(r)
                latencias.append(r["ms"])
                total_tokens_e += r.get("tokens_entrada", 0)
                total_tokens_s += r.get("tokens_salida", 0)
                v = protocolo.vram_en_uso_mb()
                if v and v > vram_pico:
                    vram_pico = v

            n_ok = sum(1 for r in resultados if r["acierto"])
            # criterio 'todas': acierta solo si acertó en las N repeticiones
            acerto = n_ok == repeticiones
            if n_ok in (0, repeticiones):
                estables += 1

            if acerto:
                aciertos += 1
                print(f"  ok    {caso['id']}")
            else:
                motivo = next((r["motivo"] for r in resultados if not r["acierto"]), "")
                crudo = next((r.get("crudo", "") for r in resultados if not r["acierto"]), "")
                print(f"  FALLA {caso['id']}  ({n_ok}/{repeticiones})  {motivo}")
                fallos.append({"id": caso["id"], "pregunta": caso.get("pregunta", "(varios turnos)"),
                               "aciertos": n_ok, "de": repeticiones, "motivo": motivo,
                               "respuesta": crudo})

        tasa = aciertos / len(casos) if casos else 0
        objetivo = protocolo.OBJETIVOS.get(categoria)
        marca = "" if objetivo is None else ("  ✓" if tasa >= objetivo else f"  ✗ objetivo {objetivo:.0%}")
        print(f"  → {aciertos}/{len(casos)} = {tasa:.0%}{marca}")

        por_categoria[categoria] = {
            "casos": len(casos), "aciertos": aciertos, "tasa": tasa,
            "estabilidad": estables / len(casos) if casos else 0,
            "objetivo": objetivo, "cumple": objetivo is None or tasa >= objetivo,
            "fallos": fallos,
        }

    total_casos = sum(c["casos"] for c in por_categoria.values())
    total_aciertos = sum(c["aciertos"] for c in por_categoria.values())

    # Veto: la alucinación no se compensa con velocidad ni con buen desempeño en
    # el resto. Un modelo que inventa cifras no entra a producción.
    vetado, motivo_veto = False, ""
    alu = por_categoria.get("alucinacion")
    if alu and alu["tasa"] < (1 - protocolo.VETO["alucinacion"]["maximo"]):
        vetado = True
        motivo_veto = f"alucinación {1 - alu['tasa']:.1%} > {protocolo.VETO['alucinacion']['maximo']:.0%}"

    return {
        "modelo": modelo,
        "acierto_total": total_aciertos / total_casos if total_casos else 0,
        "casos": total_casos, "aciertos": total_aciertos,
        "por_categoria": por_categoria,
        "latencia_p50": protocolo.percentil(latencias, 50),
        "latencia_p95": protocolo.percentil(latencias, 95),
        "tokens_entrada": total_tokens_e, "tokens_salida": total_tokens_s,
        "vram_pico_mb": vram_pico or None,
        "minutos": round((time.monotonic() - inicio) / 60, 1),
        "vetado": vetado, "motivo_veto": motivo_veto,
    }


def imprimir_comparativa(resultados: list[dict]) -> None:
    print(f"\n\n{'═' * 78}")
    print("COMPARATIVA")
    print("═" * 78)
    cab = f"\n  {'modelo':<22}{'total':>8}{'herr.':>8}{'esp.':>8}{'ctx.':>8}{'neg.':>8}{'aluc.':>8}{'mód.':>7}{'acc.':>7}{'apr.':>7}{'gen.':>7}{'p95':>9}"
    print(cab)
    print("  " + "─" * 104)
    orden = {"seleccion_de_herramienta": "herr", "espanol_real": "esp",
             "memoria_conversacional": "ctx", "comportamiento_ante_negativas": "neg",
             "alucinacion": "aluc", "modulos": "mod", "acciones": "acc",
             "aprendizaje": "apr", "asistente_completo": "gen"}
    for r in sorted(resultados, key=lambda x: (x["vetado"], -x["acierto_total"])):
        fila = f"  {r['modelo'][:21]:<22}{r['acierto_total']:>7.0%} "
        for cat in orden:
            c = r["por_categoria"].get(cat)
            fila += f"{c['tasa']:>7.0%} " if c else f"{'—':>8}"
        p95 = r["latencia_p95"]
        fila += f"{p95 / 1000:>8.1f}s" if p95 else f"{'—':>9}"
        if r["vetado"]:
            fila += "   VETADO"
        print(fila)

    print(f"\n  {'':22}{'vram':>10}{'tokens ent.':>14}{'tokens sal.':>14}{'minutos':>10}")
    print("  " + "─" * 76)
    for r in resultados:
        vram = f"{r['vram_pico_mb']} MB" if r["vram_pico_mb"] else "—"
        print(f"  {r['modelo'][:21]:<22}{vram:>10}{r['tokens_entrada']:>14,}{r['tokens_salida']:>14,}{r['minutos']:>10}")

    validos = [r for r in resultados if not r["vetado"]]
    print()
    if not validos:
        print("  Ningún modelo pasa el veto de alucinación. Ninguno entra a producción.")
    else:
        g = max(validos, key=lambda x: x["acierto_total"])
        print(f"  Mejor candidato: {g['modelo']} · {g['acierto_total']:.0%} de acierto")
        incumple = [c for c, d in g["por_categoria"].items() if not d["cumple"]]
        if incumple:
            print(f"  No alcanza el objetivo en: {', '.join(incumple)}")
        else:
            print("  Cumple todos los objetivos del protocolo.")
    for r in resultados:
        if r["vetado"]:
            print(f"  ✗ {r['modelo']}: VETADO — {r['motivo_veto']}")


def main() -> None:
    global PROVEEDOR

    p = argparse.ArgumentParser(description="Benchmark de modelos para VSV AI")
    p.add_argument("--modelo", action="append", default=[], help="puede repetirse")
    p.add_argument("--proveedor", default="ollama", choices=sorted(provider.PROVEEDORES),
                   help="quién ejecuta el modelo (por omisión, ollama local)")
    p.add_argument("--host", default=None, help="URL de Ollama (por omisión, localhost)")
    p.add_argument("--repeticiones", type=int, default=protocolo.REPETICIONES)
    args = p.parse_args()
    PROVEEDOR = args.proveedor

    print(f"\nBENCHMARK VSV AI · protocolo v{protocolo.VERSION} · prompt {VERSION_PROMPT}")
    print(f"Proveedor: {args.proveedor}")
    entorno = protocolo.entorno()
    entorno["proveedor"] = args.proveedor
    if args.proveedor == "ollama":
        # El hardware solo explica los resultados cuando el modelo corre acá.
        print(f"  GPU  {entorno['gpu']}")
        print(f"  CPU  {entorno['cpu']} ({entorno['nucleos']} núcleos)")

    if not provider.esta_disponible(args.host, proveedor=args.proveedor):
        raise SystemExit(
            "\nGroq no está configurado: falta GROQ_API_KEY."
            if args.proveedor == "groq" else
            "\nOllama no responde. Hay que iniciarlo antes de correr el benchmark.\n"
            "  Descarga: https://ollama.com"
        )

    # Con un proveedor externo no se puede comprobar qué modelos hay sin gastar
    # cuota, así que se confía en lo que se pida por la línea de comandos.
    disponibles = provider.modelos_disponibles(args.host) if args.proveedor == "ollama" else []
    if not args.modelo:
        if args.proveedor != "ollama":
            raise SystemExit(f"Indica el modelo:  --proveedor {args.proveedor} --modelo <nombre>")
        print("\nModelos disponibles:")
        for m in disponibles:
            print(f"  · {m['nombre']:<28} {m['gb']} GB   {m['parametros'] or ''}")
        if not disponibles:
            print("  (ninguno) — bajar uno con:  ollama pull qwen2.5:7b")
        print("\nCorrer con:  python evaluation/runner.py --modelo <nombre>")
        return

    dataset = cargar_dataset()
    total_casos = sum(len(g["casos"]) for g in dataset)
    print(f"\nDataset: {len(dataset)} categorías · {total_casos} casos")
    print(f"Protocolo: {args.repeticiones} repeticiones · temperatura {protocolo.TEMPERATURA}")
    print(f"Por modelo: {total_casos * args.repeticiones} ejecuciones")

    nombres = {m["nombre"] for m in disponibles}
    resultados = []
    for modelo in args.modelo:
        if args.proveedor == "ollama" and modelo not in nombres:
            print(f"\n⚠ {modelo} no está descargado. Bajar con:  ollama pull {modelo}")
            continue
        resultados.append(correr_modelo(modelo, dataset, args.host, args.repeticiones))

    if not resultados:
        return
    imprimir_comparativa(resultados)

    CARPETA_INFORMES.mkdir(parents=True, exist_ok=True)
    destino = CARPETA_INFORMES / f"{time.strftime('%Y-%m-%d_%H%M')}.json"
    destino.write_text(json.dumps(
        {"entorno": entorno, "protocolo": {"version": protocolo.VERSION,
                                           "temperatura": protocolo.TEMPERATURA,
                                           "repeticiones": args.repeticiones,
                                           "criterio": protocolo.CRITERIO_ACIERTO,
                                           "prompt": VERSION_PROMPT},
         "dataset": describir_dataset(dataset),
         "resultados": resultados}, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\n  Informe: {destino.relative_to(RAIZ)}\n")


if __name__ == "__main__":
    main()
