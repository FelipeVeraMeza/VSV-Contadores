# =============================================================================
# TODOS LOS MÓDULOS · que la IA cubra REQUERIMIENTOS.md sin inventar ni filtrar
# -----------------------------------------------------------------------------
#   · cada herramienta apunta a una ruta QUE EXISTE en el backend (se lee
#     server.js y src/routes/*.js: la lección del README, «las rutas se
#     verifican, no se deducen», hecha prueba)
#   · la empresa la pone el cliente, nunca el modelo
#   · al modelo no le llegan datos personales que no pidió (dirección, RUT…)
#   · cada pregunta carga solo los módulos que toca, y los recuerda 3 turnos
#
#   python tests/test_modulos.py
# =============================================================================
from __future__ import annotations

import re
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))
for _f in (sys.stdout, sys.stderr):
    if hasattr(_f, "reconfigure"):
        _f.reconfigure(encoding="utf-8", errors="replace")

from core.orchestrator import Orquestador  # noqa: E402
from core.prompts import prompt_sistema  # noqa: E402
from memory.conversation import Memoria  # noqa: E402
from models import provider  # noqa: E402
from models.provider import Respuesta  # noqa: E402
from tools import catalogo  # noqa: E402
from tools.cliente import ClienteVsvPro, ResultadoHerramienta, depurar  # noqa: E402

fallos: list[str] = []
pruebas = 0


def revisar(descripcion: str, condicion: bool, detalle: str = "") -> None:
    global pruebas
    pruebas += 1
    print(f"  {'ok  ' if condicion else 'FALLA'} {descripcion}" + (f"\n        {detalle}" if detalle and not condicion else ""))
    if not condicion:
        fallos.append(descripcion)


DE_MODULO = [h for h in catalogo.HERRAMIENTAS if h.modulo != "general"]

# ═════════════════════════════════════════════════════════════════════════════
print("\n· las rutas existen en el backend")
SRC = RAIZ.parent / "src"
server = (SRC / "server.js").read_text(encoding="utf-8")
importados = dict(re.findall(r'import (\w+) from ["\']\./routes/([\w.]+\.js)["\']', server))
montajes = re.findall(r"app\.use\(\s*['\"](/api/[\w/-]+)['\"][^;]*?(\w+Routes)\s*\)", server)


def ruta_existe(endpoint: str) -> bool:
    metodo, ruta = endpoint.split(" ", 1)
    for prefijo, variable in montajes:
        if ruta == prefijo or ruta.startswith(prefijo + "/"):
            resto = ruta[len(prefijo):] or "/"
            archivo = SRC / "routes" / importados.get(variable, "?")
            if not archivo.exists():
                continue
            texto = archivo.read_text(encoding="utf-8")
            patron = r"\.%s\(\s*['\"]%s['\"]" % (metodo.lower(), re.escape(resto))
            if re.search(patron, texto):
                return True
    return False


revisar("se leyeron los montajes de server.js", len(montajes) > 20, str(len(montajes)))
for h in DE_MODULO + [catalogo.POR_NOMBRE["consultar_reuniones"]]:
    revisar(f"{h.nombre} → {h.endpoint} existe", ruta_existe(h.endpoint))
revisar("todas las de módulo son de LECTURA (GET y escribe=False)",
        all(h.endpoint.startswith("GET ") and not h.escribe for h in DE_MODULO))

# ═════════════════════════════════════════════════════════════════════════════
print("\n· cobertura de REQUERIMIENTOS.md")
cubre = {
    "RF-3 dashboard": "consultar_resumen_empresa", "RF-4.1 plan de cuentas": "consultar_plan_cuentas",
    "RF-4.2 comprobantes": "consultar_asientos", "RF-4.4/4.6 balance y resultados": "consultar_balance",
    "RF-5.5 historial DTE": "consultar_documentos_emitidos", "RF-6.2 empleados": "consultar_trabajadores",
    "RF-6.5 liquidaciones": "consultar_liquidaciones", "RF-8 CRM": "consultar_personas",
    "RF-9 bancos": "consultar_movimientos_bancarios", "RF-10.1 usuarios": "consultar_usuarios",
    "RF-11.1 empresas": "consultar_resumen_administracion", "RF-12 planes": "consultar_catalogo",
    "RF-14.1 reportes por período": "consultar_reportes", "RF-14.4 auditoría": "consultar_auditoria",
}
for rf, nombre in cubre.items():
    revisar(f"{rf} → {nombre}", nombre in catalogo.POR_NOMBRE)
revisar("RF-7 renta: el prompt dice que el módulo no tiene datos (no inventa)",
        "OPERACIÓN RENTA todavía no tiene datos" in prompt_sistema())

# ═════════════════════════════════════════════════════════════════════════════
print("\n· el enrutador de módulos")
casos = {
    "¿cuánto pagamos de sueldos este mes?": {"rrhh"},
    "muéstrame el balance de septiembre": {"contabilidad"},
    "¿cómo van los F29 de octubre?": {"tributario"},
    "movimientos del banco de ayer": {"bancos"},
    "¿quién eliminó la empresa TELEX?": {"admin"},
    "últimas facturas emitidas": {"facturacion"},
}
for pregunta, esperado in casos.items():
    revisar(f"«{pregunta}» activa {sorted(esperado)}", esperado <= catalogo.modulos_de(pregunta),
            str(catalogo.modulos_de(pregunta)))
revisar("«¿quién me debe?» sigue en las generales (sin módulos)", catalogo.modulos_de("¿quién me debe?") == set())
revisar("«hola» no carga nada", catalogo.modulos_de("hola") == set())
revisar("por omisión el prompt NO describe las de módulo",
        all(h.nombre not in prompt_sistema() for h in DE_MODULO))
revisar("permitidas() sin módulos no acepta consultar_liquidaciones",
        "consultar_liquidaciones" not in catalogo.permitidas())

# ═════════════════════════════════════════════════════════════════════════════
print("\n· la empresa la pone el cliente")


class Captura(ClienteVsvPro):
    def pedir(self, metodo, ruta, *, params=None, cuerpo=None):
        self.ultima = (metodo, ruta, dict(params or {}))
        return ResultadoHerramienta(ok=True, datos=getattr(self, "respuesta", {"ok": True}))


c = Captura(base_url="https://x.test/api", sesion="s", empresa_id="EMP-ACTIVA")
c.ejecutar("consultar_balance", {"anio": "2026", "empresaId": "OTRA-EMPRESA"})
revisar("usa la empresa del selector", c.ultima[2].get("empresaId") == "EMP-ACTIVA")
revisar("aunque el modelo mande otra, se ignora", "OTRA-EMPRESA" not in str(c.ultima))
c.ejecutar("consultar_documentos_emitidos", {})
revisar("respeta el nombre del parámetro de cada ruta (empresa_id)", c.ultima[2].get("empresa_id") == "EMP-ACTIVA")

sin = Captura(base_url="https://x.test/api", sesion="s", empresa_id=None)
sin.ultima = None
r = sin.ejecutar("consultar_trabajadores", {})
revisar("sin empresa seleccionada no llama y pide elegirla",
        sin.ultima is None and not r.ok and "selector" in r.error)
r = sin.ejecutar("consultar_f29", {"periodo": "2026-10"})
revisar("las de cartera (F29) no necesitan empresa", r.ok and sin.ultima[2] == {"periodo": "2026-10"})

c.ejecutar("consultar_libro", {"libro": "ventas", "desde": "2026-10-01"})
revisar("el parámetro de ruta va en la ruta", c.ultima[1] == "/api/reporteria/libro/ventas"
        and "libro" not in c.ultima[2])
r = c.ejecutar("consultar_libro", {})
revisar("sin el parámetro de ruta, no llama", not r.ok and "libro" in r.error)

# ═════════════════════════════════════════════════════════════════════════════
print("\n· privacidad: solo los campos declarados")
# La forma real de /api/rrhh/trabajadores, vista el 04-11-2026.
c.respuesta = [{"nombre": "Ana Soto", "cargo": "Contadora",
                "direccion": "Calle Falsa 123", "telefono": "+569", "rut_encrypted": "x",
                "salud_id": 3, "estado": "activo"}]
r = c.ejecutar("consultar_trabajadores", {})
fila = r.datos[0]
revisar("pasa nombre y cargo", fila.get("nombre") == "Ana Soto" and fila.get("cargo") == "Contadora")
revisar("NO pasa dirección, teléfono, RUT ni salud",
        not ({"direccion", "telefono", "rut_encrypted", "salud_id"} & set(fila)), str(fila))
c.respuesta = {"ok": True, "libroMayor": [{"a": 1}] * 300, "totales": {"utilidad": 10}}
r = c.ejecutar("consultar_balance", {})
revisar("el balance descarta el libro mayor entero", "libroMayor" not in r.datos and r.datos["totales"])
revisar("«descripcion>glosa» renombra (resumir.py descarta «descripcion»)",
        depurar([{"descripcion": "Pago TELEX", "cargo": 1}], ("descripcion>glosa", "cargo")) ==
        [{"glosa": "Pago TELEX", "cargo": 1}])

# ═════════════════════════════════════════════════════════════════════════════
print("\n· el orquestador carga y recuerda módulos")


def modelo(*respuestas):
    cola = list(respuestas)

    def falso(**kw):
        falso.sistemas.append(kw["sistema"])
        return Respuesta(texto=cola.pop(0) if cola else "ok", ms=1, modelo="f")
    falso.sistemas = []
    return falso


original = provider.generar
try:
    provider.generar = modelo("Respuesta.")
    cli = Captura(base_url="https://x.test/api", sesion="s", empresa_id="E")
    o = Orquestador(modelo="f", cliente=cli, memoria=Memoria())
    o.responder("¿cuánto pagamos de sueldos en octubre?", id_conversacion="h")
    revisar("pregunta de sueldos → el prompt describe consultar_liquidaciones",
            "consultar_liquidaciones" in provider.generar.sistemas[0])
    revisar("y no describe contabilidad", "consultar_balance" not in provider.generar.sistemas[0])

    provider.generar = modelo('{"herramienta": "consultar_liquidaciones", "parametros": {"periodo": "2026-09"}}',
                              "En septiembre fueron $3.200.000.")
    o.responder("¿y en septiembre?", id_conversacion="h")
    revisar("«¿y en septiembre?» sigue teniendo RRHH (memoria de módulos)",
            cli.ultima[1] == "/api/rrhh/liquidaciones" and cli.ultima[2]["periodo"] == "2026-09")

    provider.generar = modelo('{"herramienta": "consultar_auditoria", "parametros": {}}', "No puedo.")
    cli.ultima = None
    Orquestador(modelo="f", cliente=cli, memoria=Memoria()).responder("hola, ¿qué tal?")
    revisar("sin el módulo activo, una herramienta de módulo se rechaza", cli.ultima is None)
finally:
    provider.generar = original

print(f"\n{pruebas - len(fallos)}/{pruebas} pruebas pasaron")
sys.exit(1 if fallos else 0)
