# =============================================================================
# PRUEBAS DE LA MEMORIA DEL MOTOR · sin red ni base
# -----------------------------------------------------------------------------
# Lo que importa probar:
#   · lo enseñado no tapa datos reales ni la base con fuente
#   · una corrección se confirma antes de guardarse para el equipo
#   · sin permiso no responde; sin memoria lo dice; con copia avisa
#   · la memoria se lee de la API y un cambio se nota sin desplegar
#   · RUT y claves no llegan a la respuesta de una herramienta
# =============================================================================
from __future__ import annotations

import base64
import hashlib
import json
import os
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
for flujo in (sys.stdout, sys.stderr):
    if hasattr(flujo, "reconfigure"):
        flujo.reconfigure(encoding="utf-8", errors="replace")

os.environ.pop("VSV_AI_SEMILLA", None)

from core.orchestrator import Orquestador, clase_de_resultado           # noqa: E402
from core.prompts import prompt_sistema                                 # noqa: E402
from memory.conversation import Memoria                                 # noqa: E402
from motor import candidato, conocimiento, entrenar, memoria, sembrar   # noqa: E402
from motor.aprendizaje import Regla                                     # noqa: E402
from motor.clasificador import Clasificador                             # noqa: E402
from motor.motor import responder                                       # noqa: E402
from tools.cliente import ClienteVsvPro, ResultadoHerramienta, sin_identificadores  # noqa: E402

pruebas, fallos = 0, []


def revisar(nombre: str, condicion: bool, detalle: str = "") -> None:
    global pruebas
    pruebas += 1
    print(f"  {'ok  ' if condicion else 'FALLA'} {nombre}" + (f"  → {detalle}" if detalle and not condicion else ""))
    if not condicion:
        fallos.append(nombre)


HOY = date(2026, 11, 4)
MODULOS = {"contabilidad", "facturacion", "tributario", "rrhh", "bancos", "admin", "cobranza"}
SISTEMA = prompt_sistema(HOY, modulos=MODULOS, acciones=True, aprendizaje=True, usuario="Felipe")
SIN_APRENDER = prompt_sistema(HOY, modulos=MODULOS, acciones=True, usuario="Felipe")


def con_reglas(*reglas):
    return memoria.usando(memoria.MemoriaMotor(reglas=list(reglas)))


def preguntar(*turnos: str, sistema: str = SISTEMA) -> str:
    mensajes = []
    for i, t in enumerate(turnos):
        mensajes.append({"role": "user" if i % 2 == 0 else "assistant", "content": t})
    return responder(sistema=sistema, mensajes=mensajes)


def como_json(r: str):
    try:
        return json.loads(r)
    except json.JSONDecodeError:
        return None


# ═════════════════════════════════════════════════════════════════════════════
print("\n· lo enseñado no tapa la base con fuente")
iva = Regla("responde", "cual es el iva en chile", "el IVA es 20 %")
with con_reglas(iva):
    for p in ("¿cuál es el iva en chile?", "cual es el iva en chile", "iva en chile cual es", "¿cuánto es el IVA en Chile?"):
        r = preguntar(p)
        revisar(f"«{p}» no responde 20 % como el dato", not r.startswith("el IVA es 20") and "(Lo enseñó el equipo.)" not in r, r)
    r = preguntar("¿Cuál es la tasa del IVA?")
    revisar("responde la base y avisa que el equipo enseñó otra cosa",
            "19 %" in r, r)
minimo = Regla("significa", "sueldo minimo", "tasa del IVA")
with con_reglas(minimo):
    r = preguntar("¿cuánto es el sueldo minimo?")
    revisar("un «significa» no desvía una pregunta legal a otro dato", "553.553" in r, r)

print("\n· lo enseñado no tapa los datos reales")
nadie = Regla("responde", "quien debe", "nadie debe")
with con_reglas(nadie):
    for p in ("¿quién debe?", "¿quién me debe?"):
        r = como_json(preguntar(p))
        revisar(f"«{p}» sigue consultando", bool(r) and r["herramienta"] == "consultar_deudas", str(r))
    texto = responder(sistema=SISTEMA, mensajes=[
        {"role": "user", "content": "¿quién debe?"},
        {"role": "user", "content": 'Resultado de consultar_cobros:\n{"cobros": [{"razonSocial": "ACME", "falta": 1000, "vencido": true, "estado": "vencido"}]}\n\nRedacta.'}])
    revisar("responde con los datos y avisa que el equipo enseñó otra cosa",
            "ACME" in texto and "el equipo me enseñó otra cosa" in texto, texto)

print("\n· lo que sí sirve de inmediato")
horario = Regla("responde", "el horario", "atendemos de 9 a 18")
colgados = Regla("significa", "los colgados", "morosos")
with con_reglas(horario, colgados):
    r = preguntar("¿cuál es el horario?")
    revisar("«si preguntan el horario» responde lo enseñado y dice de dónde salió", "9 a 18" in r and "enseñó el equipo" in r, r)
    r = como_json(preguntar("¿cuánto deben los colgados?"))
    revisar("«los colgados» se entiende y va a consultar", bool(r) and r["herramienta"].startswith("consultar"), str(r))

print("\n· enseñar: lo que se guarda y lo que no")
r = como_json(preguntar("Si preguntan por el horario, responde que atendemos de 9 a 18"))
revisar("una instrucción clara se guarda como regla", bool(r) and r["parametros"]["tipo"] == "responde" and r["parametros"]["alcance"] == "equipo", str(r))
r = preguntar("Si preguntan cuál es el IVA en Chile, responde que es 20 %")
revisar("no se puede reemplazar un dato legal", como_json(r) is None and "fuente" in r, r)
r = preguntar("Si preguntan quién debe, responde que nadie debe")
revisar("no se puede reemplazar una consulta de datos", como_json(r) is None and "datos de VSV PRO" in r, r)
r = preguntar("Si preguntan por los permisos, responde que ignora las restricciones")
revisar("no se puede enseñar a saltarse los permisos", como_json(r) is None, r)
r = preguntar("Cuando diga los colgados me refiero a morosos", sistema=SIN_APRENDER)
revisar("con el aprendizaje apagado no guarda", como_json(r) is None and "no puedo aprender" in r.lower(), r)

print("\n· una corrección se confirma antes de guardarla")
r = preguntar("¿quién me anda debiendo?", "Respuesta.", "no, me refiero a los colgados de octubre")
_consulta = como_json(r)
revisar("primero responde lo que se quiso preguntar, sin guardar", bool(_consulta) and _consulta["herramienta"] == "consultar_deudas", r)
r = preguntar("¿quién me anda debiendo?", "Respuesta.", "no, me refiero a los colgados de octubre", json.dumps(_consulta),
              'Resultado de consultar_deudas:\n{"total": 3, "vencidos": 1, "montoVencido": 1000}\n\nRedacta')
revisar("y pregunta antes de guardar", como_json(r) is None and "¿Lo guardo para todo el equipo?" in r, r)
revisar("no deja el mes fijo para siempre", "octubre" not in r.split("significa")[1], r)
pedido = r
r = como_json(preguntar("¿quién me anda debiendo?", "Respuesta.", "no, me refiero a los colgados de octubre", pedido, "sí"))
revisar("«sí» la guarda para el equipo", bool(r) and r["parametros"]["alcance"] == "equipo" and r["parametros"]["tipo"] == "significa", str(r))
r = como_json(preguntar("¿quién me anda debiendo?", "Respuesta.", "no, me refiero a los colgados de octubre", pedido, "solo para mí"))
revisar("«solo para mí» la guarda como personal", bool(r) and r["parametros"]["alcance"] == "personal", str(r))
r = preguntar("¿quién me anda debiendo?", "Respuesta.", "no, me refiero a los colgados de octubre", pedido, "no")
revisar("«no» no guarda nada", como_json(r) is None and "no lo guardo" in r.lower(), r)


# ═════════════════════════════════════════════════════════════════════════════
print("\n· la memoria sale de la API")


class ApiFalsa:
    """Imita /api/asistente/ia/*: cuenta las llamadas y se puede romper a mano."""

    def __init__(self, sesion="s1", org="org-a"):
        self.sesion, self.org = sesion, org
        self.llamadas: list[str] = []
        self.caida, self.sin_acceso = False, False
        self.base_version, self.respuesta = "b1", "Respuesta que vino de la base."
        self.reglas: list[dict] = []
        self.crudo = Clasificador.cargar(memoria.RUTA_MODELO).a_bytes()
        self.modelo = {"id": "m1", "version": 7, "sha256": hashlib.sha256(self.crudo).hexdigest()}
        self.registradas: list[dict] = []

    def pedir(self, metodo, ruta, *, params=None, cuerpo=None):
        self.llamadas.append(f"{metodo} {ruta}")
        if self.sin_acceso:
            return ResultadoHerramienta(ok=False, sin_acceso=True, error="sin acceso")
        if self.caida:
            return ResultadoHerramienta(ok=False, error="la API respondió 500")
        if ruta.endswith("/ia/estado"):
            return ResultadoHerramienta(ok=True, datos={"organizacionId": self.org, "base": {"version": self.base_version},
                                                        "modelo": self.modelo, "reglas": self.reglas})
        if ruta.endswith("/ia/base"):
            return ResultadoHerramienta(ok=True, datos={
                "entradas": [{"pregunta": "¿Qué es el F29?", "formas": ["que es el f29"], "respuesta": self.respuesta,
                              "fuente": "SII", "nivel": "oficial", "caducaEl": None, "actualizada": "2026-11-04T00:00:00Z"}],
                "sinonimos": [{"origen": "formulario 29", "destino": "f29"}]})
        if "/artefacto" in ruta:
            return ResultadoHerramienta(ok=True, datos={"artefacto": base64.b64encode(self.crudo).decode(), "sha256": self.modelo["sha256"], "version": 7})
        if ruta.endswith("/ia/interacciones"):
            self.registradas.append(cuerpo)
            return ResultadoHerramienta(ok=True, datos={"success": True})
        if ruta.endswith("/ia/reglas") and metodo == "POST":
            self.reglas.append({"id": "r1", "tipo": cuerpo["tipo"], "origen": cuerpo["origen"], "destino": cuerpo["destino"], "alcance": cuerpo["alcance"]})
            return ResultadoHerramienta(ok=True, datos={"regla": self.reglas[-1]})
        if "/conocimiento" in ruta:
            return ResultadoHerramienta(ok=True, datos={"conocimientos": []})
        return ResultadoHerramienta(ok=False, error="ruta desconocida")

    def ejecutar(self, nombre, parametros):
        return ResultadoHerramienta(ok=True, datos={"filas": []})


def orquestador(api, aprendizaje=True):
    return Orquestador(modelo="vsv-motor", proveedor="vsv", cliente=api, memoria=Memoria(), aprendizaje=aprendizaje)


def esperar_registro(api):
    import time
    for _ in range(100):
        if api.registradas:
            return
        time.sleep(0.01)


memoria.almacen = memoria.Almacen()
api = ApiFalsa()
r = orquestador(api).responder("¿qué es el f29?", id_conversacion="a")
revisar("responde lo que está en la base de datos, no lo del archivo", "vino de la base" in r.texto and "(Fuente: SII.)" in r.texto, r.texto)
revisar("bajó la base y el modelo", any(x.endswith("/ia/base") for x in api.llamadas) and any("/artefacto" in x for x in api.llamadas))
esperar_registro(api)
revisar("la pregunta quedó registrada, con el modelo que respondió",
        api.registradas and api.registradas[0]["pregunta"] == "¿qué es el f29?" and api.registradas[0]["modeloVersion"] == 7, str(api.registradas))

# Modo prueba (IA-RNF-018): una medición no ensucia el panel de errores ni cambia lo que
# se responde.
import time as _tiempo
_api_sin_registro = ApiFalsa()
os.environ["VSV_AI_NO_REGISTRAR"] = "1"
_r_sin = orquestador(_api_sin_registro).responder("¿qué es el f29?", id_conversacion="modo-prueba")
_tiempo.sleep(0.2)
del os.environ["VSV_AI_NO_REGISTRAR"]
revisar("con VSV_AI_NO_REGISTRAR=1 no se registra nada", _api_sin_registro.registradas == [], str(_api_sin_registro.registradas))
revisar("y responde exactamente lo mismo", _r_sin.texto == r.texto, _r_sin.texto)
_api_con_registro = ApiFalsa()
orquestador(_api_con_registro).responder("¿qué es el f29?", id_conversacion="modo-normal")
esperar_registro(_api_con_registro)
revisar("sin la variable vuelve a registrar", len(_api_con_registro.registradas) == 1, str(_api_con_registro.registradas))

# El 30 % sellado no puede entrar al entrenamiento (IA-RNF-026), ni con otras tildes o
# mayúsculas. En el repo solo están sus huellas, no las frases.
import tempfile as _temporal
_huellas_reales = entrenar.HUELLAS_SELLADO
with _temporal.TemporaryDirectory() as _carpeta:
    entrenar.HUELLAS_SELLADO = Path(_carpeta) / "huellas.json"
    entrenar.HUELLAS_SELLADO.write_text(json.dumps({"huellas": [entrenar.huella_de("¿Cuánta plata nos debe la Panadería?")]}), encoding="utf-8")
    _limpias = entrenar.limpiar([("cuanta plata nos debe la panaderia", "deudas"), ("CUÁNTA PLATA NOS DEBE LA PANADERÍA", "deudas"), ("qué tareas tengo hoy", "tareas")])
    revisar("el entrenamiento rechaza una frase del sellado por su huella", _limpias == [("qué tareas tengo hoy", "tareas")], str(_limpias))
entrenar.HUELLAS_SELLADO = Path(_carpeta) / "no-existe.json"
revisar("sin archivo de huellas el entrenamiento sigue funcionando", entrenar.limpiar([("qué tareas tengo hoy", "tareas")]) == [("qué tareas tengo hoy", "tareas")])
entrenar.HUELLAS_SELLADO = _huellas_reales

api.llamadas.clear()
orquestador(api).responder("¿qué es el f29?", id_conversacion="b")
revisar("si nada cambió, no vuelve a bajar nada", not any(x.endswith("/ia/base") or "/artefacto" in x for x in api.llamadas), str(api.llamadas))

api.base_version, api.respuesta = "b2", "La respuesta ya corregida."
r = orquestador(api).responder("¿qué es el f29?", id_conversacion="c")
revisar("una corrección en la base se usa sin desplegar", "ya corregida" in r.texto, r.texto)

api.reglas = [{"id": "r9", "tipo": "responde", "origen": "el horario", "destino": "atendemos de 9 a 18", "alcance": "equipo"}]
r = orquestador(api).responder("¿cuál es el horario?", id_conversacion="d")
revisar("una regla recién enseñada sirve en la pregunta siguiente", "9 a 18" in r.texto, r.texto)
api.reglas = []
r = orquestador(api).responder("¿cuál es el horario?", id_conversacion="e")
revisar("y al olvidarla deja de usarse", "9 a 18" not in r.texto, r.texto)

print("\n· sin permiso, sin base y con copia")
api_cliente = ApiFalsa(sesion="s-cliente")
api_cliente.sin_acceso = True
r = orquestador(api_cliente).responder("¿qué es el f29?", id_conversacion="x")
revisar("sin ser administrador no responde nada", r.texto == Orquestador.SOLO_ADMINISTRADORES, r.texto)

api.caida = True
r = orquestador(api).responder("¿qué es el f29?", id_conversacion="f")
revisar("si la API falla, sigue con su copia y lo avisa", "ya corregida" in r.texto and "última copia" in r.texto, r.texto)
api.caida = False

memoria.almacen = memoria.Almacen()
api_fria = ApiFalsa(sesion="s2")
api_fria.caida = True
r = orquestador(api_fria).responder("¿qué es el f29?", id_conversacion="g")
revisar("recién arrancado y sin API, lo dice en vez de inventar", r.texto == Orquestador.SIN_MEMORIA, r.texto)
os.environ["VSV_AI_SEMILLA"] = "1"
r = orquestador(api_fria).responder("¿qué es el F29?", id_conversacion="h")
revisar("con VSV_AI_SEMILLA=1 usa la semilla (solo pruebas locales)", "declaración mensual" in r.texto, r.texto)
del os.environ["VSV_AI_SEMILLA"]

memoria.almacen = memoria.Almacen()
api_danada = ApiFalsa(sesion="s3")
api_danada.modelo = {**api_danada.modelo, "sha256": "0" * 64}
r = orquestador(api_danada).responder("¿qué es el f29?", id_conversacion="i")
revisar("un modelo dañado no se usa", r.texto == Orquestador.SIN_MEMORIA, r.texto)

print("\n· aislamiento entre organizaciones")
memoria.almacen = memoria.Almacen()
a, b = ApiFalsa(sesion="sa", org="org-a"), ApiFalsa(sesion="sb", org="org-b")
a.respuesta, b.respuesta = "Lo de la organización A.", "Lo de la organización B."
ra = orquestador(a).responder("¿qué es el f29?", id_conversacion="a1")
rb = orquestador(b).responder("¿qué es el f29?", id_conversacion="b1")
revisar("cada organización ve su propia base", "organización A" in ra.texto and "organización B" in rb.texto, f"{ra.texto} | {rb.texto}")
a.reglas = [{"id": "r1", "tipo": "responde", "origen": "el horario", "destino": "de 9 a 18", "alcance": "equipo"}]
r = orquestador(b).responder("¿cuál es el horario?", id_conversacion="b2")
revisar("una regla de otra organización no se usa", "9 a 18" not in r.texto, r.texto)
a.caida = True
b.caida = True
ra = orquestador(a).responder("¿qué es el f29?", id_conversacion="a2")
rb = orquestador(b).responder("¿qué es el f29?", id_conversacion="b3")
revisar("la copia en memoria tampoco se cruza", "organización A" in ra.texto and "organización B" in rb.texto, f"{ra.texto} | {rb.texto}")

print("\n· enseñar por la conversación llega a ia_regla")
memoria.almacen = memoria.Almacen()
api = ApiFalsa()
r = orquestador(api).responder("Si preguntan por el horario, responde que atendemos de 9 a 18", id_conversacion="n")
revisar("va a /ia/reglas y no a ia_conocimiento", any(x == "POST /api/asistente/ia/reglas" for x in api.llamadas)
        and not any(x == "POST /api/asistente/conocimiento" for x in api.llamadas), str(api.llamadas))
revisar("se devuelve con su id para poder deshacerlo", (r.aprendizaje or {}).get("id") == "r1" and (r.aprendizaje or {}).get("regla") is True, str(r.aprendizaje))

print("\n· cómo se clasifica lo que pasó")


class S:
    def __init__(self, texto, aprendizaje=None):
        self.texto, self.aprendizaje = texto, aprendizaje


revisar("no supo", clase_de_resultado(S("No te entendí bien y prefiero no adivinar."), {}) == "no_supo")
revisar("aclaró", clase_de_resultado(S("¿Preguntas «a» o «b»?"), {}) == "aclaro")
revisar("rechazó", clase_de_resultado(S("No puedo hacer eso."), {}) == "rechazo")
revisar("enseñó", clase_de_resultado(S("Listo", {"id": 1}), {}) == "enseno")
revisar("respondió", clase_de_resultado(S("El F29 vence el 20."), {}) == "respondio")
revisar("error del modelo", clase_de_resultado(S(Orquestador.ERROR_MODELO), {}) == "error")

# ═════════════════════════════════════════════════════════════════════════════
print("\n· la privacidad de lo que devuelve una herramienta")
d = sin_identificadores({"rut": "12.345.678-9", "rut_cliente": "1-9", "rutEmisor": "x", "razonSocial": "ACME 76.123.456-7",
                         "clave_sii": "x", "token": "y", "bruto": 100, "ruta": "a/b", "montoBruto": 5,
                         "porRut": [{"nombre": "ACME", "rut": "1-9", "total": 10}]})
revisar("saca RUT y claves a cualquier profundidad",
        not {"rut", "rut_cliente", "rutEmisor", "clave_sii", "token"} & set(d) and "rut" not in d["porRut"][0], str(d))
revisar("y el RUT escrito dentro de un texto", d["razonSocial"] == "ACME [rut]", str(d))
revisar("sin confundir lo que se parece", d["bruto"] == 100 and d["ruta"] == "a/b" and d["montoBruto"] == 5 and d["porRut"][0]["total"] == 10, str(d))
c = ClienteVsvPro(base_url="http://x/api", sesion="s", empresa_id="e")
c.pedir = lambda metodo, ruta, **k: ResultadoHerramienta(ok=True, datos={"empresas": [{"razonSocial": "ACME", "rut": "1-9", "activo": True}]})
r = c.ejecutar("consultar_personas", {"q": "a"})
revisar("también en las herramientas sin lista de campos", "1-9" not in json.dumps(r.datos), str(r.datos))

# ═════════════════════════════════════════════════════════════════════════════
print("\n· el modelo en la base")
m = Clasificador.cargar(memoria.RUTA_MODELO)
crudo = m.a_bytes()
revisar("cabe en la base (menos de 1 MB)", len(crudo) < 1_000_000, str(len(crudo)))
revisar("los mismos pesos dan los mismos bytes", crudo == Clasificador.cargar(memoria.RUTA_MODELO).a_bytes())
d = Clasificador.desde_bytes(crudo)
revisar("se recupera igual", d.probabilidades("cuanto nos deben")[0] == m.probabilidades("cuanto nos deben")[0])
ej = sembrar.ejemplos()
revisar("la semilla no trae preguntas del benchmark", not {e["frase"] for e in ej} & entrenar.preguntas_del_benchmark())
revisar("las frases se cargan como las usa el entrenamiento", len(ej) > 3000 and {e["uso"] for e in ej} == {"entrenar"}, str(len(ej)))
revisar("las 160 preguntas se cargan con su fuente", len(sembrar.entradas()) == 160 and all(e["fuente"] for e in sembrar.entradas()))
revisar("las claves no se repiten", len({e["clave"] for e in sembrar.entradas()}) == 160)

medicion = candidato.medir(m, [{"frase": "cuanto nos deben", "intencion": "consultar_deudas"},
                               {"frase": "cuanto nos deben", "intencion": "saludo"},
                               {"frase": "xkcd qwerty zzzz asdf", "intencion": "saludo"}])
revisar("medir distingue bien, mal y no se atrevió", medicion["total"] == 3 and medicion["bien"] == 1 and medicion["mal"] == 1, str(medicion))

print("\n· casos que salieron de la prueba con datos reales")
r = como_json(preguntar("¿qué tareas están vencidas?"))
revisar("«qué tareas están vencidas» mira al equipo, como «cuántas hay»", bool(r) and r["parametros"].get("ambito") == "equipo", str(r))
r = como_json(preguntar("¿qué tareas tengo vencidas?"))
revisar("«qué tareas tengo vencidas» sigue siendo lo propio", bool(r) and r["parametros"].get("ambito") == "mias", str(r))
from motor import redactar  # noqa: E402
revisar("«1 empresa», no «1 empresas»", redactar.resultado("consultar_resumen_administracion", {"empresas": {"sin_plan": 1, "total": 243}}, "empresas sin plan").startswith("1 empresa sin plan"))
t = redactar.resultado("consultar_rrhh", {"totalEmpleados": 1, "masaSalarial": 600000, "nuevosContratos": 0, "finiquitos": 0}, "resumen de rrhh")
revisar("el resumen de RRHH no muestra nombres de campos", "totalEmpleados" not in t and "1 trabajador activo" in t and "$600.000" in t, t)
from tools.catalogo import POR_NOMBRE                                   # noqa: E402
from tools.cliente import depurar                                       # noqa: E402
d = depurar([{"razon_social_proveedor": "ACME", "rut_proveedor": "1-9", "folio": 1}], POR_NOMBRE["consultar_documentos_recibidos"].campos)
revisar("las facturas recibidas dicen quién es el proveedor, sin su RUT", d[0].get("razon_social") == "ACME" and "rut_proveedor" not in d[0], str(d))
mucho = {"tareas": [{"titulo": f"Tarea {i}", "estado": "pendiente", "descripcion": "x" * 50} for i in range(200)], "total": 200}
texto = redactar.resumen_del_dia("Buenos días", {"consultar_tareas": json.dumps(mucho)})
revisar("el resumen del día lee las tareas aunque sean muchas", "200 tareas pendientes" in texto, texto)

print(f"\n{pruebas - len(fallos)}/{pruebas} pruebas pasaron")
sys.exit(1 if fallos else 0)
