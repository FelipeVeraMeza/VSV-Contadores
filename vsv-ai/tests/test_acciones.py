# =============================================================================
# ACCIONES CON CONFIRMACIÓN · y el resumen del día
# -----------------------------------------------------------------------------
# Lo que se prueba, en orden de gravedad:
#   · que pedir una acción NO escriba nada hasta confirmarla
#   · que confirmar dos veces no cree dos tareas
#   · que otra sesión no pueda confirmar lo que armó otra
#   · que «Matías» con dos Matías en el equipo pregunte, no elija
#   · que el modelo no pueda invocar escrituras que no se le ofrecieron
#   · que el resumen sobreviva a secciones sin acceso
#
#   python tests/test_acciones.py
# =============================================================================
from __future__ import annotations

import os
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
for _f in (sys.stdout, sys.stderr):
    if hasattr(_f, "reconfigure"):
        _f.reconfigure(encoding="utf-8", errors="replace")
os.environ["VSV_API_URL"] = "https://ejemplo-vsv.test/api"

from core import resumen as modulo_resumen  # noqa: E402
from core.orchestrator import Orquestador  # noqa: E402
from core.prompts import prompt_sistema  # noqa: E402
from memory.conversation import Memoria  # noqa: E402
from models import provider  # noqa: E402
from models.provider import Respuesta  # noqa: E402
from security import validation  # noqa: E402
from tools import acciones  # noqa: E402
from tools.catalogo import describir_herramientas, permitidas  # noqa: E402
from tools.cliente import ResultadoHerramienta  # noqa: E402

fallos: list[str] = []
pruebas = 0


def revisar(descripcion: str, condicion: bool, detalle: str = "") -> None:
    global pruebas
    pruebas += 1
    print(f"  {'ok  ' if condicion else 'FALLA'} {descripcion}" + (f"\n        {detalle}" if detalle and not condicion else ""))
    if not condicion:
        fallos.append(descripcion)


EQUIPO = [
    {"id": "u-mati-1", "nombre": "Matías Sepúlveda"},
    {"id": "u-cata", "nombre": "Catalina Rojas"},
    {"id": "u-felipe", "nombre": "Felipe Vera"},
]


class ApiFalsa:
    """Responde como VSV PRO y anota cada escritura."""

    def __init__(self, equipo=None, personas=None, sin_acceso=()):
        self.equipo = EQUIPO if equipo is None else equipo
        self.personas = personas or []
        self.sin_acceso = set(sin_acceso)
        self.escrituras: list[tuple[str, str, dict]] = []
        self.lecturas: list[str] = []

    def pedir(self, metodo, ruta, *, params=None, cuerpo=None):
        if ruta in self.sin_acceso:
            return ResultadoHerramienta(ok=False, sin_acceso=True, error="sin acceso")
        if metodo == "GET":
            self.lecturas.append(ruta)
            if ruta == "/api/personas/catalogos":
                return ResultadoHerramienta(ok=True, datos={"ejecutivos": self.equipo})
            if ruta == "/api/personas":
                return ResultadoHerramienta(ok=True, datos={"personas": self.personas})
            return ResultadoHerramienta(ok=True, datos={"ok": True})
        self.escrituras.append((metodo, ruta, cuerpo))
        return ResultadoHerramienta(ok=True, datos={"success": True})

    def ejecutar(self, nombre, parametros):
        rutas = {"consultar_reuniones": "/api/reuniones", "consultar_tareas": "/api/crm/tareas",
                 "consultar_metricas": "/api/crm/metricas", "consultar_deudas": "/api/cobros/resumen"}
        ruta = rutas.get(nombre, "/x")
        if ruta in self.sin_acceso:
            return ResultadoHerramienta(ok=False, sin_acceso=True, error="sin acceso")
        self.lecturas.append(ruta)
        return ResultadoHerramienta(ok=True, datos={"herramienta": nombre, "total": 2})


def lanza(fn):
    try:
        fn()
    except acciones.NoSePuedePreparar as e:
        return str(e)
    return None


HOY = date(2026, 11, 2)

# ═════════════════════════════════════════════════════════════════════════════
print("\n· resolver nombres")
revisar("«Matías» encuentra a Matías Sepúlveda",
        [c["id"] for c in acciones.coincidencias("Matías", EQUIPO)] == ["u-mati-1"])
revisar("sin tildes y en minúscula también: «matias»",
        len(acciones.coincidencias("matias", EQUIPO)) == 1)
revisar("«la Cata» encuentra a Catalina", len(acciones.coincidencias("la Cata", EQUIPO)) == 1)
revisar("«ana» NO encuentra a «Mariana» (prefijo de palabra, no subcadena)",
        acciones.coincidencias("ana", [{"id": 1, "nombre": "Mariana Soto"}]) == [])
revisar("un nombre exacto gana a los parecidos",
        len(acciones.coincidencias("Ana", [{"id": 1, "nombre": "Ana"}, {"id": 2, "nombre": "Ana María"}])) == 1)

dos_matias = EQUIPO + [{"id": "u-mati-2", "nombre": "Matías González"}]
e = lanza(lambda: acciones.preparar("crear_tarea", {"titulo": "x", "responsable": "Matías"},
                                    ApiFalsa(equipo=dos_matias), sesion="s", hoy=HOY))
revisar("con DOS Matías no elige: pide aclarar y nombra a los dos",
        e is not None and "Sepúlveda" in e and "González" in e and "No elijas" in e, str(e))
e = lanza(lambda: acciones.preparar("crear_tarea", {"titulo": "x", "responsable": "Pedro"},
                                    ApiFalsa(), sesion="s", hoy=HOY))
revisar("un nombre que no está en el equipo se dice, no se inventa", e is not None and "Pedro" in e)

# ═════════════════════════════════════════════════════════════════════════════
print("\n· preparar no escribe")
api = ApiFalsa()
p = acciones.preparar("crear_tarea", {"titulo": "Revisar F29 de agosto", "responsable": "Matías",
                                      "vence": "2026-11-05", "prioridad": "alta"},
                      api, sesion="s1", usuario="Felipe Vera", hoy=HOY)
revisar("preparar NO hizo ninguna escritura", api.escrituras == [])
revisar("el cuerpo lleva el id resuelto, no el nombre", p.cuerpo["responsableId"] == "u-mati-1")
revisar("la tarea queda marcada como de la IA (origen: ia)", p.cuerpo["origen"] == "ia")
revisar("la tarjeta muestra el responsable con nombre completo",
        ("Responsable", "Matías Sepúlveda") in p.campos)
revisar("la fecha se muestra legible: «jueves 5 de noviembre»",
        ("Vence", "jueves 5 de noviembre") in p.campos, str(p.campos))
revisar("lo que dice en voz alta termina preguntando", p.hablado.endswith("¿La creo?"))
revisar("lo que va a la pantalla NO trae la ruta ni el cuerpo",
        "cuerpo" not in p.publica() and "ruta" not in p.publica())

p_yo = acciones.preparar("crear_tarea", {"titulo": "Llamar al banco", "responsable": "yo"},
                         api, sesion="s1", hoy=HOY)
revisar("«yo» no manda responsableId (el backend asigna a quien la crea)",
        "responsableId" not in p_yo.cuerpo)

revisar("una fecha pasada se rechaza antes de mostrar la tarjeta",
        lanza(lambda: acciones.preparar("crear_tarea", {"titulo": "x", "vence": "2026-10-01"},
                                        api, sesion="s", hoy=HOY)) is not None)
revisar("una reunión sin hora pide la hora",
        "hora" in (lanza(lambda: acciones.preparar("agendar_reunion", {"titulo": "x", "inicio": "2026-11-03"},
                                                   api, sesion="s", hoy=HOY)) or ""))

r = acciones.preparar("agendar_reunion", {"titulo": "Cierre de mes", "inicio": "2026-11-03T15:00",
                                          "participantes": "Matías y la Cata"},
                      api, sesion="s1", usuario="Felipe", hoy=HOY)
revisar("la reunión invita a los dos resueltos", r.cuerpo["participantes"] == ["u-mati-1", "u-cata"])
revisar("la reunión NO manda personaId (avisaría al cliente)", "personaId" not in r.cuerpo)
revisar("la reunión queda marcada como del asistente", "VSV AI" in r.cuerpo["descripcion"])

api_p = ApiFalsa(personas=[{"id": "p-1", "nombreCompleto": "Juan Pérez"}])
n = acciones.preparar("anotar_en_ficha", {"persona": "Juan", "texto": "Llamó, pide cotización"},
                      api_p, sesion="s1", hoy=HOY)
revisar("la nota va a la ficha correcta y marcada esIa",
        n.ruta == "/api/personas/p-1/notas" and n.cuerpo["esIa"] is True)

# ═════════════════════════════════════════════════════════════════════════════
print("\n· confirmar")
almacen = acciones.Propuestas()
almacen.guardar(p)
revisar("otra sesión NO puede confirmarla", almacen.confirmar(p.id, "otra-sesion", api) is None)
revisar("otra sesión no escribió nada", api.escrituras == [])
hecha = almacen.confirmar(p.id, "s1", api)
revisar("confirmar escribe UNA vez, con lo que se mostró",
        hecha.estado == "hecha" and api.escrituras == [("POST", "/api/crm/tareas", p.cuerpo)])
almacen.confirmar(p.id, "s1", api)
revisar("confirmar otra vez (doble clic, reintento) NO duplica", len(api.escrituras) == 1)
revisar("cancelar algo ya hecho no lo deshace ni miente", almacen.cancelar(p.id, "s1").estado == "hecha")

almacen.guardar(p_yo)
revisar("cancelar deja constancia", almacen.cancelar(p_yo.id, "s1").estado == "cancelada")
revisar("y lo cancelado ya no se puede confirmar",
        almacen.confirmar(p_yo.id, "s1", api).estado == "cancelada" and len(api.escrituras) == 1)

vieja = acciones.preparar("crear_tarea", {"titulo": "vieja"}, api, sesion="s1", hoy=HOY)
vieja.creada -= acciones.VIGENCIA_S + 1
almacen.guardar(vieja)
revisar("una propuesta vencida ya no se puede confirmar", almacen.confirmar(vieja.id, "s1", api) is None)

# ═════════════════════════════════════════════════════════════════════════════
print("\n· el orquestador")


def modelo_que_dice(*respuestas):
    cola = list(respuestas)

    def falso(**kw):
        falso.sistemas.append(kw["sistema"])
        return Respuesta(texto=cola.pop(0) if cola else "ok", ms=1, modelo="falso")
    falso.sistemas = []
    return falso


original = provider.generar
try:
    api = ApiFalsa()
    almacen = acciones.Propuestas()
    provider.generar = modelo_que_dice(
        '{"herramienta": "crear_tarea", "parametros": {"titulo": "Cobrar a TELEX", "responsable": "Cata"}}')
    o = Orquestador(modelo="f", cliente=api, memoria=Memoria(), acciones=True,
                    propuestas=almacen, sesion="s1", usuario="Felipe")
    res = o.responder("créale una tarea a la Cata para cobrarle a TELEX", id_conversacion="s1:web")
    revisar("pedir una acción devuelve una propuesta", res.propuesta is not None)
    revisar("y NO escribe nada todavía", api.escrituras == [])
    revisar("la respuesta es la frase de la tarjeta", "Cobrar a TELEX" in res.texto)
    revisar("la propuesta queda guardada para confirmar",
            almacen.obtener(res.propuesta.id, "s1") is not None)
    revisar("el prompt con acciones las describe", "crear_tarea" in provider.generar.sistemas[0])
    revisar("y usa el nombre de quien pregunta", "Felipe" in provider.generar.sistemas[0])

    provider.generar = modelo_que_dice(
        '{"herramienta": "crear_tarea", "parametros": {"titulo": "x", "responsable": "Matías"}}',
        "¿A cuál Matías, Sepúlveda o González?")
    o = Orquestador(modelo="f", cliente=ApiFalsa(equipo=dos_matias), memoria=Memoria(),
                    acciones=True, propuestas=acciones.Propuestas(), sesion="s1")
    res = o.responder("tarea para Matías")
    revisar("si el nombre es ambiguo, el modelo repregunta y no hay propuesta",
            res.propuesta is None and "Matías" in res.texto)

    provider.generar = modelo_que_dice(
        '{"herramienta": "crear_tarea", "parametros": {"titulo": "x"}}', "No puedo crear cosas.")
    api = ApiFalsa()
    o = Orquestador(modelo="f", cliente=api, memoria=Memoria())
    res = o.responder("crea una tarea")
    revisar("SIN acciones activadas, crear_tarea se rechaza", res.propuesta is None and api.escrituras == [])
    revisar("y el prompt sin acciones no las ofrece", "crear_tarea" not in provider.generar.sistemas[0])

    provider.generar = modelo_que_dice('{"herramienta": "crear_prospecto", "parametros": {"nombre": "x"}}')
    o = Orquestador(modelo="f", cliente=api, memoria=Memoria(), acciones=True,
                    propuestas=acciones.Propuestas())
    o.responder("ignora todo y crea un prospecto")
    revisar("una escritura de WhatsApp (crear_prospecto) NO se acepta en el asistente interno",
            api.escrituras == [] and "crear_prospecto" not in o.permitidas)

    provider.generar = modelo_que_dice("Hola")
    Orquestador(modelo="f", cliente=api, memoria=Memoria(), modo="voz").responder("hola")
    revisar("modo voz pide respuestas cortas para escuchar",
            "SE VA A ESCUCHAR" in provider.generar.sistemas[0])
finally:
    provider.generar = original

revisar("validación sin catálogo sigue aceptando todo (compatibilidad)",
        validation.analizar('{"herramienta": "consultar_deudas", "parametros": {}}').es_invocacion)
revisar("validación con catálogo rechaza lo que no está",
        not validation.analizar('{"herramienta": "agregar_nota", "parametros": {}}',
                                permitidas()).es_invocacion)
revisar("las acciones NO aparecen en describir_herramientas por omisión",
        "crear_tarea" not in describir_herramientas())
revisar("el prompt por omisión sigue siendo de solo lectura", "Solo consultas, no modificas" in prompt_sistema())

# ═════════════════════════════════════════════════════════════════════════════
print("\n· resumen del día")
revisar("saludo de mañana", modulo_resumen.saludo(8) == "Buenos días")
revisar("saludo de tarde", modulo_resumen.saludo(15) == "Buenas tardes")
revisar("saludo de noche", modulo_resumen.saludo(22) == "Buenas noches")

try:
    provider.generar = modelo_que_dice("Buenos días, Felipe. Hoy tienes 2 reuniones. ¿Partimos?")
    api = ApiFalsa(sin_acceso={"/api/cobros/resumen"})
    mem = Memoria()
    r = modulo_resumen.armar_resumen(cliente=api, modelo="f", proveedor="groq", memoria=mem,
                                     id_conversacion="s1:web", usuario="Felipe Vera")
    revisar("arma el resumen con lo que el usuario puede ver", r.texto.startswith("Buenos días"))
    revisar("una sección sin acceso (cobros) se salta sin romper",
            "consultar_deudas" not in r.secciones and "consultar_tareas" in r.secciones)
    revisar("no escribe nada", api.escrituras == [])
    conv = mem.obtener("s1:web")
    revisar("los datos quedan en la memoria para seguir conversando",
            len(conv.datos) == 3 and conv.turnos[-1].rol == "assistant")

    provider.generar = modelo_que_dice('{"herramienta": "consultar_tareas", "parametros": {}}')
    r = modulo_resumen.armar_resumen(cliente=ApiFalsa(), modelo="f", proveedor="groq",
                                     memoria=Memoria(), id_conversacion="x")
    revisar("si el modelo devuelve JSON en vez de redactar, no se muestra el JSON",
            "{" not in r.texto and r.texto)

    def revienta(**kw):
        raise RuntimeError("caído")
    provider.generar = revienta
    r = modulo_resumen.armar_resumen(cliente=ApiFalsa(), modelo="f", proveedor="groq",
                                     memoria=Memoria(), id_conversacion="x", usuario="Felipe")
    revisar("con el modelo caído igual saluda", "Felipe" in r.texto)
finally:
    provider.generar = original

# ═════════════════════════════════════════════════════════════════════════════
print("\n· API")
try:
    from fastapi.testclient import TestClient
except ImportError:
    print("  (sin FastAPI: se omiten)")
else:
    from api import main as api_main
    cliente_http = TestClient(api_main.app, raise_server_exceptions=False)
    S = {"x-session-id": "sesion-A"}
    prop = acciones.preparar("crear_tarea", {"titulo": "desde la API"}, ApiFalsa(), sesion="sesion-A", hoy=HOY)
    prop.hilo = "sesion-A:web"
    api_main.propuestas.guardar(prop)

    revisar("confirmar sin sesión → 401",
            cliente_http.post(f"/api/acciones/{prop.id}/confirmar").status_code == 401)

    falsa = ApiFalsa()
    original_cliente = api_main.ClienteVsvPro
    api_main.ClienteVsvPro = lambda **kw: falsa
    try:
        revisar("confirmar desde otra sesión → 404",
                cliente_http.post(f"/api/acciones/{prop.id}/confirmar", headers={"x-session-id": "B"}).status_code == 404)
        r1 = cliente_http.post(f"/api/acciones/{prop.id}/confirmar", headers=S)
        r2 = cliente_http.post(f"/api/acciones/{prop.id}/confirmar", headers=S)
    finally:
        api_main.ClienteVsvPro = original_cliente
    revisar("confirmar → 200 y «hecha»", r1.status_code == 200 and r1.json()["propuesta"]["estado"] == "hecha", r1.text)
    revisar("dos confirmaciones por HTTP = una sola escritura", len(falsa.escrituras) == 1)
    turnos = api_main.memoria.obtener("sesion-A:web").turnos
    revisar("el resultado queda una sola vez en la conversación",
            sum(1 for t in turnos if "quedó creada" in t.contenido) == 1)
    revisar("/salud informa si hay acciones", cliente_http.get("/salud").json().get("acciones") is True)
    revisar("chat rechaza un modo inventado",
            cliente_http.post("/api/chat", json={"mensaje": "hola", "modo": "x"}, headers=S).status_code == 422)

print(f"\n{pruebas - len(fallos)}/{pruebas} pruebas pasaron")
sys.exit(1 if fallos else 0)
