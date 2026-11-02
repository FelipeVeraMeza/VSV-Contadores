# =============================================================================
# LO QUE PASÓ EN PRODUCCIÓN EL 02-11-2026 · que no vuelva a pasar
# -----------------------------------------------------------------------------
# Después del resumen del día, «¿Cuál es el listado de empresas que me deben?»
# respondió «El asistente no está respondiendo»: la pregunta necesitaba más
# cuota de la que dejaba el resumen en el minuto (Groq gratis: 8.000 tokens).
#
#   python tests/test_produccion.py
# =============================================================================
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
for _f in (sys.stdout, sys.stderr):
    if hasattr(_f, "reconfigure"):
        _f.reconfigure(encoding="utf-8", errors="replace")

from core.orchestrator import Orquestador  # noqa: E402
from core.prompts import prompt_redaccion, prompt_sistema  # noqa: E402
from memory.conversation import Memoria  # noqa: E402
from models import provider  # noqa: E402
from models.provider import Respuesta  # noqa: E402
from tools.cliente import ResultadoHerramienta  # noqa: E402

fallos: list[str] = []
pruebas = 0


def revisar(descripcion: str, condicion: bool, detalle: str = "") -> None:
    global pruebas
    pruebas += 1
    print(f"  {'ok  ' if condicion else 'FALLA'} {descripcion}" + (f"\n        {detalle}" if detalle and not condicion else ""))
    if not condicion:
        fallos.append(descripcion)


LIMITE = provider.LIMITE_TOKENS_POR_MINUTO * provider.MARGEN
DATOS = {"empresas": [{"razonSocial": f"EMPRESA {i} SPA", "monto": 53100 * i, "vencida": True} for i in range(20)],
         "total": 1062008}

print("\n· la pregunta completa cabe en el minuto")
completo = prompt_sistema(acciones=True, aprendizaje=True)
liviano = prompt_redaccion(usuario="Administrador master")
pregunta = [{"role": "user", "content": "¿Cuál es el listado de empresas que me deben?"}]
t1 = provider._estimar_tokens(completo, pregunta, 512)
from core.resumir import resumir_para_modelo  # noqa: E402
t2 = provider._estimar_tokens(liviano, pregunta + [{"role": "user", "content": resumir_para_modelo(DATOS)}], 512)
revisar("el prompt de redacción pesa menos de la mitad", provider._estimar_tokens(liviano, [], 0)
        < provider._estimar_tokens(completo, [], 0) / 2)
revisar(f"decidir + redactar caben en la cuota ({t1} + {t2} ≤ {int(LIMITE)})", t1 + t2 <= LIMITE, f"{t1 + t2}")
revisar("la redacción conserva las reglas del negocio y lo que no se inventa",
        "FACTURAR ≠ COBRAR" in liviano and "NUNCA inventes" in liviano and "CONTEXTO DE ESTA" in liviano)
revisar("y no lleva el catálogo de herramientas", "HERRAMIENTAS DISPONIBLES" not in liviano)


class Api:
    def __init__(self, datos):
        self.datos = datos

    def ejecutar(self, nombre, parametros):
        return ResultadoHerramienta(ok=True, datos=self.datos)


def modelo(*respuestas):
    cola = list(respuestas)

    def falso(**kw):
        falso.sistemas.append(kw["sistema"])
        return Respuesta(texto=cola.pop(0) if cola else "ok", ms=1, modelo="f")
    falso.sistemas = []
    return falso


original = provider.generar
try:
    print("\n· qué prompt usa cada llamada")
    provider.generar = modelo('{"herramienta": "consultar_deudas", "parametros": {}}', "Te deben $1.062.008.")
    Orquestador(modelo="f", cliente=Api(DATOS), memoria=Memoria()).responder("¿Quién me debe?")
    revisar("la primera (decidir) lleva el catálogo", "HERRAMIENTAS DISPONIBLES" in provider.generar.sistemas[0])
    revisar("la segunda (redactar, con datos) va liviana", "HERRAMIENTAS DISPONIBLES" not in provider.generar.sistemas[1])

    provider.generar = modelo('{"herramienta": "buscar_empresa", "parametros": {"q": "telex"}}',
                              '{"herramienta": "consultar_personas", "parametros": {"q": "telex"}}', "No la encontré.")
    Orquestador(modelo="f", cliente=Api({"empresas": []}), memoria=Memoria()).responder("¿TELEX está al día?")
    revisar("si la búsqueda vino VACÍA, la siguiente lleva el catálogo (puede probar otra herramienta)",
            "HERRAMIENTAS DISPONIBLES" in provider.generar.sistemas[1])

    print("\n· el mensaje cuando falla")

    def cuota(**kw):
        raise RuntimeError("Groq: la cuota de 8000 tokens/minuto sigue llena tras esperar 90s.")
    provider.generar = cuota
    r = Orquestador(modelo="f", cliente=Api(DATOS), memoria=Memoria()).responder("¿Quién me debe?")
    revisar("cuota llena → dice que espere unos segundos, no que está caído", r.texto == Orquestador.ERROR_CUOTA, r.texto)

    def limite_429(**kw):
        raise RuntimeError("Groq: se alcanzó el límite de uso. {...}")
    provider.generar = limite_429
    r = Orquestador(modelo="f", cliente=Api(DATOS), memoria=Memoria()).responder("hola")
    revisar("429 de Groq → mismo mensaje de cuota", r.texto == Orquestador.ERROR_CUOTA)

    def caido(**kw):
        raise ConnectionError("conexión rechazada")
    provider.generar = caido
    r = Orquestador(modelo="f", cliente=Api(DATOS), memoria=Memoria()).responder("hola")
    revisar("caído de verdad → el mensaje de siempre", r.texto == Orquestador.ERROR_MODELO)
finally:
    provider.generar = original

print("\n· el resumen rotula de quién es cada cifra")
from core import resumen  # noqa: E402
from datetime import date  # noqa: E402
etiquetas = " ".join(e for e, _, _ in resumen.consultas_del_dia(date(2026, 11, 2)))
revisar("las tareas del usuario dicen que son suyas", "solo las suyas" in etiquetas)
revisar("el panorama dice que es del equipo completo", "TODO EL EQUIPO" in etiquetas)

print(f"\n{pruebas - len(fallos)}/{pruebas} pruebas pasaron")
sys.exit(1 if fallos else 0)
