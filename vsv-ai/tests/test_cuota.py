# =============================================================================
# REGULADOR DE CUOTA · calibrar el instrumento antes de usarlo
# -----------------------------------------------------------------------------
# El 02-09-2026 el benchmark le puso 2,2% de acierto a qwen/qwen3.8-27b. El
# modelo no tenia nada malo —contesta el JSON correcto en 594 ms cuando hay
# cuota—: lo que fallo fue el instrumento, que se estrello contra el limite de
# 8.000 tokens por minuto de Groq y anoto cada rechazo como error del modelo.
#
# El regulador existe para que eso no vuelva a pasar. Pero un regulador con un
# error es peor que no tenerlo: si dejara pasar de mas volveriamos al 429, y si
# frenara de mas la corrida tardaria horas de mas sin que nadie sepa por que.
# Por eso se prueba, igual que se prueba el corredor del benchmark.
#
#   python tests/test_cuota.py
# =============================================================================
from __future__ import annotations

import sys
import threading
import time
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))

for _f in (sys.stdout, sys.stderr):
    if hasattr(_f, "reconfigure"):
        _f.reconfigure(encoding="utf-8", errors="replace")

from core.prompts import prompt_sistema
from models import provider

fallos: list[str] = []
pruebas = 0


def revisar(descripcion: str, condicion: bool, detalle: str = "") -> None:
    global pruebas
    pruebas += 1
    if condicion:
        print(f"  ok   {descripcion}")
    else:
        print(f"  FALLA {descripcion}" + (f"\n        {detalle}" if detalle else ""))
        fallos.append(descripcion)


def limpiar(limite: int = 8000, ventana: float = 60.0) -> None:
    """Deja el regulador como recien arrancado."""
    provider._gasto.clear()
    provider.LIMITE_TOKENS_POR_MINUTO = limite
    provider.VENTANA_S = ventana


# =============================================================================
print("\nESTIMACION · lo que se reserva antes de mandar")
# =============================================================================

sistema = prompt_sistema()
mensajes = [{"role": "user", "content": "¿Quien me debe?"}]

sin_salida = provider._estimar_tokens(sistema, mensajes, 0)
con_salida = provider._estimar_tokens(sistema, mensajes, 512)

revisar("el maximo de salida se reserva tambien", con_salida - sin_salida == 512)

# Medido contra el uso que informa Groq el 08-09-2026: el prompt v2 (8.532
# caracteres) gasto 2.432 tokens de entrada. La estimacion tiene que quedar
# CERCA y por ARRIBA: quedarse corto devuelve el 429 que se quiere evitar.
revisar("estima el prompt real en un rango plausible", 1800 <= sin_salida <= 3500,
        f"estimo {sin_salida} tokens para {len(sistema)} caracteres")
revisar("no subestima (reserva >= caracteres/4)", sin_salida >= len(sistema) / 4,
        f"{sin_salida} < {len(sistema) / 4:.0f}")

revisar("cuenta el contenido de los mensajes, no solo el sistema",
        provider._estimar_tokens("", [{"role": "user", "content": "x" * 3500}], 0) > 900)


# =============================================================================
print("\nVENTANA · lo que cabe en un minuto")
# =============================================================================

limpiar(limite=8000)
revisar("arranca con la cuota entera libre", provider.cuota_disponible() == 7200,
        f"disponible {provider.cuota_disponible()}")

r1 = provider._reservar_cuota(2900)
revisar("una reserva descuenta de la cuota", provider.cuota_disponible() == 4300,
        f"disponible {provider.cuota_disponible()}")

# El nucleo del ahorro: se reserva el peor caso (512 de salida) y el modelo
# suele contestar con 18. Sin devolver esa diferencia, en un minuto entrarian
# 2 preguntas en vez de 3.
provider._corregir_reserva(r1, 2450)
revisar("la correccion devuelve lo no gastado", provider.cuota_disponible() == 4750,
        f"disponible {provider.cuota_disponible()}")

limpiar(limite=8000)
antes = time.monotonic()
for _ in range(2):
    provider._reservar_cuota(2900)
revisar("lo que cabe pasa sin esperar", time.monotonic() - antes < 0.2)


# =============================================================================
print("\nFRENO · lo que NO cabe espera en vez de fallar")
# =============================================================================

# Ventana corta para que la prueba dure lo que dura un cafe y no un minuto.
limpiar(limite=1000, ventana=1.0)
provider._reservar_cuota(800)          # 800 de 900 utiles: queda casi lleno

antes = time.monotonic()
provider._reservar_cuota(800)          # este NO cabe: tiene que esperar
espero = time.monotonic() - antes
revisar("espera a que corra la ventana en vez de reventar", espero >= 0.9,
        f"solo espero {espero:.2f}s")
revisar("y no espera mucho mas de lo necesario", espero < 2.0, f"espero {espero:.2f}s")

# Una peticion sola mas grande que el limite entero no cabe NUNCA. Si el
# regulador la retuviera, el proceso quedaria colgado para siempre sin decir
# por que. Se deja pasar: que la rechace Groq, que sabe explicarlo.
limpiar(limite=1000, ventana=1.0)
antes = time.monotonic()
provider._reservar_cuota(99_999)
revisar("una peticion imposible pasa en vez de colgarse", time.monotonic() - antes < 0.2)

# Si la cuota sigue llena tras esperar de mas, algo esta mal —otro proceso
# usando la misma clave— y hay que decirlo, no esperar en silencio.
limpiar(limite=1000, ventana=600.0)
provider.ESPERA_MAXIMA_CUOTA_S = 1.0
provider._reservar_cuota(800)
try:
    provider._reservar_cuota(800)
    revisar("avisa cuando la cuota no se libera", False, "no lanzo el error")
except RuntimeError as e:
    revisar("avisa cuando la cuota no se libera", "cuota" in str(e).lower())
provider.ESPERA_MAXIMA_CUOTA_S = 90.0


# =============================================================================
print("\nDESACTIVADO · con Ollama propio no hay cuota que respetar")
# =============================================================================

limpiar(limite=0)
antes = time.monotonic()
for _ in range(50):
    provider._reservar_cuota(9999)
revisar("con limite 0 no frena nada", time.monotonic() - antes < 0.2)


# =============================================================================
print("\nCONCURRENCIA · el panel y el benchmark comparten la clave")
# =============================================================================

# La cuota es de la ORGANIZACION, no del proceso. Dos hilos pidiendo a la vez no
# pueden colarse los dos por el mismo hueco: si lo hicieran, el 429 volveria
# justo cuando hay dos personas usando el asistente.
limpiar(limite=10_000, ventana=60.0)
excedido = []


def pedir():
    provider._reservar_cuota(1000)
    if sum(g[1] for g in provider._gasto) > 9000:
        excedido.append(True)


hilos = [threading.Thread(target=pedir) for _ in range(9)]
for h in hilos:
    h.start()
for h in hilos:
    h.join(timeout=10)

revisar("9 hilos no se pasan del limite", not excedido)
revisar("y todos quedaron anotados", len(provider._gasto) == 9,
        f"quedaron {len(provider._gasto)}")

limpiar()

print(f"\n{'-' * 60}")
if fallos:
    print(f"{pruebas - len(fallos)}/{pruebas} pruebas · {len(fallos)} FALLAS\n")
    for f in fallos:
        print(f"  · {f}")
    sys.exit(1)
print(f"{pruebas}/{pruebas} pruebas ok · el regulador mide y frena lo que dice\n")
