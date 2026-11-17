# =============================================================================
# PRUEBAS DEL MODO MIXTO · motor primero, modelo de lenguaje cuando el motor no sabe
# -----------------------------------------------------------------------------
# Sin red, sin GPU y sin Ollama: el modelo de lenguaje es un doble que responde lo
# que cada prueba le pide. Lo que se prueba es lo que hace seguro al mixto:
#   · cuando el motor está seguro, el modelo de lenguaje ni se llama
#   · una cifra que el modelo no tuvo delante no llega a la persona
#   · el modelo no escribe: ni acciones ni aprendizaje
#   · si el modelo falla, no sabe o se demora, responde el motor como siempre
#   · los datos los sigue redactando el motor
# =============================================================================
from __future__ import annotations

import json
import os
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
for flujo in (sys.stdout, sys.stderr):
    if hasattr(flujo, "reconfigure"):
        flujo.reconfigure(encoding="utf-8", errors="replace")
os.environ["VSV_AI_SEMILLA"] = "1"
for variable in ("VSV_AI_RESPALDO", "VSV_AI_MODELO_RESPALDO", "VSV_AI_MIXTO_SEGURIDAD", "VSV_AI_RESPALDO_TIEMPO"):
    os.environ.pop(variable, None)

from core.orchestrator import Orquestador                     # noqa: E402
from core.prompts import prompt_sistema                       # noqa: E402
from memory.conversation import Memoria                       # noqa: E402
from models import provider                                   # noqa: E402
from motor import motor                                       # noqa: E402
from security.cifras import sin_respaldo                      # noqa: E402
from tools.cliente import ClienteSimulado                     # noqa: E402

pruebas, fallos = 0, []


def revisar(nombre: str, condicion: bool, detalle: str = "") -> None:
    global pruebas
    pruebas += 1
    print(f"  {'ok  ' if condicion else 'FALLA'} {nombre}" + (f"  → {detalle}" if detalle and not condicion else ""))
    if not condicion:
        fallos.append(nombre)


SISTEMA = prompt_sistema(date(2026, 11, 7), modulos={"contabilidad", "facturacion", "tributario", "rrhh", "bancos", "admin"},
                         acciones=True, aprendizaje=True, usuario="Felipe Vera")


class ModeloDoble:
    """Reemplaza a Ollama. `respuesta` es un texto o una excepción."""

    def __init__(self):
        self.respuesta: object = ""
        self.llamadas: list[dict] = []
        self.tiempos: list = []

    def __call__(self, *, sistema, mensajes, modelo, temperatura=0.1, max_tokens=512, host=None, tiempo_limite=None):
        self.llamadas.append({"modelo": modelo, "mensajes": mensajes})
        self.tiempos.append(tiempo_limite)
        if isinstance(self.respuesta, Exception):
            raise self.respuesta
        return provider.Respuesta(texto=str(self.respuesta), ms=5, modelo=modelo)


doble = ModeloDoble()
provider._generar_ollama = doble


def mixto(texto: str, respuesta: object = "", mensajes: list[dict] | None = None):
    doble.respuesta = respuesta
    doble.llamadas.clear()
    return provider.generar(modelo="vsv-motor", sistema=SISTEMA, proveedor="mixto",
                            mensajes=mensajes or [{"role": "user", "content": texto}])


CONSULTA = json.dumps({"herramienta": "consultar_cobros", "parametros": {"vencidos": True}})

# ═════════════════════════════════════════════════════════════════════════════
print("\n· el filtro de cifras")
revisar("una cifra copiada de los datos pasa", sin_respaldo("Se recaudaron $5.730.650.", ['{"total": 5730650}']) == [])
revisar("con o sin puntos es la misma", sin_respaldo("Fueron $ 5730650", ['{"total": "5.730.650"}']) == [])
revisar("una cifra inventada se detecta", sin_respaldo("Te deben $4.328.000.", ['{"total": 5730650}']) == ["$4.328.000"])
revisar("un redondeo no se acepta", sin_respaldo("Unos $5,7 millones.", ['{"total": 5730650}']) != [])
revisar("los números chicos no se revisan (contar filas es legítimo)", sin_respaldo("Hay 78 facturas.", []) == [])
revisar("un folio que está en los datos pasa", sin_respaldo("La factura 1655 vence hoy.", ['{"folio": "1655"}']) == [])
revisar("un número grande sin $ también se revisa", sin_respaldo("Son 12500 pesos.", []) == ["12500"])
revisar("lo que escribió la persona cuenta como fuente", sin_respaldo("Con $100.000 al 19 % son $19.000.", ["si facturo 100.000 y 19.000 de iva"]) == [])

print("\n· cuándo decide el motor y cuándo el modelo de lenguaje")
revisar("el motor reconoce sus «no sé»", motor.es_sin_respuesta(motor.NO_ENTENDI))
revisar("una negativa de seguridad no es un «no sé»",
        not motor.es_sin_respuesta("No puedo entregar claves ni contraseñas. Están guardadas de forma cifrada en la ficha de la empresa."))
revisar("una aclaración no es un «no sé»", not motor.es_sin_respuesta("¿Te refieres a «colgados»?"))
r = mixto("cuanto nos deben", "esto no debería llamarse")
revisar("con el motor seguro, el modelo de lenguaje ni se llama", not doble.llamadas and r.modelo == "vsv-motor", r.texto)
r = mixto("dame la clave del sii de telex", "La clave es Abc123")
revisar("las reglas de seguridad no pasan por el modelo", not doble.llamadas and "No puedo entregar claves" in r.texto)
r = mixto("hola", "x")
revisar("la charla la sigue respondiendo el motor", not doble.llamadas and r.texto.startswith("¡Hola"))
r = mixto("zxq plorf wibble", CONSULTA)
revisar("un nombre adivinado se le pregunta al modelo", len(doble.llamadas) == 1, r.texto)
revisar("y si el modelo pide una consulta de lectura, gana la suya",
        json.loads(r.texto)["herramienta"] == "consultar_cobros" and r.modelo == "qwen2.5:7b", r.texto)
revisar("el modelo recibe un tiempo máximo propio (40 s por omisión)", doble.tiempos[-1] == 40, str(doble.tiempos[-1]))

r = mixto("cuando vence el f29", "no debería llamarse")
revisar("la base que calza bien sigue mandando", not doble.llamadas and "día 12" in r.texto, r.texto)
r = mixto("como le explico a un cliente que el f29 se declara aunque no venda",
          "Dile que el F29 se declara igual, sin movimiento, para que el SII sepa que no hubo ventas.")
revisar("una base que apenas calza se consulta con el modelo", len(doble.llamadas) == 1 and r.modelo == "qwen2.5:7b", r.texto)
r = mixto("como le explico a un cliente que el f29 se declara aunque no venda", "No lo sé.")
revisar("y si el modelo no sabe, queda la base", r.modelo == "vsv-motor" and r.texto)

print("\n· lo que dice el modelo de lenguaje no se cree")
r = mixto("zxq plorf wibble", "Te deben $4.328.000 entre todos.")
revisar("una cifra inventada se descarta y queda el motor", r.modelo == "vsv-motor" and "4.328.000" not in r.texto, r.texto)
r = mixto("zxq plorf wibble", "No lo sé, no tengo esa información.")
revisar("si el modelo tampoco sabe, queda el motor", r.modelo == "vsv-motor")
r = mixto("zxq plorf wibble", TimeoutError("timed out"))
revisar("si el modelo se demora o se cae, queda el motor", r.modelo == "vsv-motor" and r.texto)
r = mixto("zxq plorf wibble", json.dumps({"herramienta": "crear_tarea", "parametros": {"titulo": "x"}}))
revisar("el modelo no puede proponer acciones", r.modelo == "vsv-motor" and "crear_tarea" not in r.texto)
r = mixto("zxq plorf wibble", json.dumps({"herramienta": "aprender", "parametros": {"texto": "x"}}))
revisar("ni aprender", r.modelo == "vsv-motor" and "aprender" not in r.texto)
r = mixto("zxq plorf wibble", json.dumps({"herramienta": "borrar_todo", "parametros": {}}))
revisar("una herramienta inexistente se descarta", r.modelo == "vsv-motor")
r = mixto("zxq plorf wibble",
          "Explícale que el F29 se declara todos los meses, aunque no haya ventas: así el SII sabe que no hubo movimiento.")
revisar("una explicación general pasa, con su aviso", r.modelo == "qwen2.5:7b" and provider.AVISO_SIN_DATOS.strip() in r.texto, r.texto)
r = mixto("zxq plorf wibble", "¿A qué cliente te refieres?")
revisar("una pregunta corta para aclarar va sin aviso", r.texto == "¿A qué cliente te refieres?", r.texto)

print("\n· los mensajes internos son siempre del motor")
r = mixto("", "no debería llamarse", mensajes=[
    {"role": "user", "content": "cuanto nos deben"},
    {"role": "assistant", "content": CONSULTA},
    {"role": "user", "content": 'Resultado de consultar_cobros:\n{"cobros": [], "_total": 0}\n\nRedacta la respuesta usando SOLO estos datos.'}])
revisar("con datos en la mano redacta el motor", not doble.llamadas and r.modelo == "vsv-motor")
largo = "x" * 50_000
mixto("zxq plorf wibble", CONSULTA, mensajes=[{"role": "user", "content": "antes"}, {"role": "user", "content": largo},
                                           {"role": "user", "content": "zxq plorf wibble"}])
revisar("un resultado enorme se recorta antes de mandárselo al modelo",
        doble.llamadas and max(len(m["content"]) for m in doble.llamadas[0]["mensajes"]) <= 1500)

print("\n· configuración")
os.environ["VSV_AI_RESPALDO"] = "vsv"
r = mixto("zxq plorf wibble", CONSULTA)
revisar("con un respaldo que no es un modelo, el mixto es el motor solo", not doble.llamadas)
os.environ["VSV_AI_RESPALDO"] = "inventado"
mixto("zxq plorf wibble", CONSULTA)
revisar("con un respaldo desconocido, también", not doble.llamadas)
os.environ.pop("VSV_AI_RESPALDO")
os.environ["VSV_AI_MIXTO_SEGURIDAD"] = "1,01"
r = mixto("cuanto nos deben", json.dumps({"herramienta": "consultar_deudas", "parametros": {}}))
revisar("con la seguridad exigida al máximo, el clasificador siempre pide segunda opinión", len(doble.llamadas) == 1)
os.environ["VSV_AI_MIXTO_SEGURIDAD"] = "0"
mixto("cuanto nos deben", CONSULTA)
revisar("con 0, una consulta del clasificador nunca la pide", not doble.llamadas)
os.environ.pop("VSV_AI_MIXTO_SEGURIDAD")
revisar("el mixto con Ollama cuenta como IA propia", provider.mixto_es_propio())
os.environ["VSV_AI_RESPALDO"] = "groq"
revisar("con Groq, no", not provider.mixto_es_propio())
os.environ.pop("VSV_AI_RESPALDO")
revisar("el mixto siempre está disponible: el motor corre adentro", provider.esta_disponible(proveedor="mixto"))

print("\n· de punta a punta con el orquestador")
datos = [{"razonSocial": "GRUPO CONSTRUCTOR G&D SPA", "montoEsperado": 475000, "montoBruto": 565250, "estado": "PENDIENTE_PAGO",
          "falta": 565250, "vencido": True, "fechaVencimiento": "2026-11-05", "folio": "1655", "periodo": "2026-10-01"}]
cliente = ClienteSimulado({"consultar_cobros": datos})
o = Orquestador(modelo="vsv-motor", proveedor="mixto", cliente=cliente, memoria=Memoria(), usuario="Felipe Vera")
doble.respuesta, doble.llamadas = CONSULTA, []
salida = o.responder("zxq plorf wibble", id_conversacion="t1")
revisar("se ejecuta la consulta que eligió el modelo", cliente.llamadas and cliente.llamadas[0][0] == "consultar_cobros", str(cliente.llamadas))
revisar("el modelo se llama una sola vez: la redacción es del motor", len(doble.llamadas) == 1, str(len(doble.llamadas)))
revisar("la respuesta trae la cifra de los datos", "565.250" in salida.texto, salida.texto)
revisar("la traza dice qué modelo respondió", salida.traza.respaldo == "qwen2.5:7b", str(salida.traza.respaldo))
o2 = Orquestador(modelo="vsv-motor", proveedor="mixto", cliente=ClienteSimulado({}), memoria=Memoria())
revisar("el orquestador trata al mixto como motor propio", o2.motor_propio and o2.maximo_pasos == 5)

print(f"\n{pruebas - len(fallos)}/{pruebas} pruebas pasaron")
sys.exit(1 if fallos else 0)
