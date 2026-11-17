# =============================================================================
# RESUMEN DEL DÍA · el asistente habla primero
# -----------------------------------------------------------------------------
# Hasta acá VSV AI solo respondía. Esto es lo que lo hace tomar la iniciativa:
# al abrir el panel por primera vez en el día, saluda y cuenta lo importante
# —reuniones de hoy, tareas que vencen, plata por cobrar— sin que nadie pregunte.
#
#   «Buenos días, Felipe. Hoy tienes 2 reuniones, la primera a las 10:00 con
#    Carla. Te vencen 3 tareas, una ya atrasada: "F29 de TELEX". ¿Partimos por
#    esa?»
#
# CUATRO CONSULTAS FIJAS Y UNA SOLA LLAMADA AL MODELO. No se le pide al modelo
# que elija herramientas: qué mirar en un resumen es siempre lo mismo, y dejarlo
# en código ahorra dos pasadas de cuota de Groq.
#
# Las consultas pasan por el mismo cliente que el chat —la sesión del usuario—,
# así que un Consultor no ve cobros en su resumen: la API le responde 403 y esa
# sección simplemente no aparece. No se le dice «no tienes acceso» cada mañana.
#
# Los datos quedan en la memoria de la conversación: «¿cuáles son las
# atrasadas?» después del resumen se responde con lo que ya se consultó.
# =============================================================================
from __future__ import annotations

import json
import logging
import time
from dataclasses import dataclass, field
from datetime import timedelta
from typing import Any

from core.prompts import ahora_chile, prompt_redaccion
from core.resumir import resumir_para_modelo
from memory.conversation import Memoria
from models import provider

log = logging.getLogger("vsv-ai.resumen")


@dataclass
class Resumen:
    texto: str
    ms: int = 0
    secciones: list[str] = field(default_factory=list)


def saludo(hora: int) -> str:
    if 5 <= hora < 12:
        return "Buenos días"
    if 12 <= hora < 20:
        return "Buenas tardes"
    return "Buenas noches"


def consultas_del_dia(hoy) -> list[tuple[str, str, dict[str, Any]]]:
    """(etiqueta, herramienta, parámetros). El orden es el del resumen: lo que
    tiene hora primero, después lo que vence, después la plata."""
    manana = hoy + timedelta(days=1)
    return [
        # Las etiquetas dicen DE QUIÉN es cada cifra. Visto el 02-11-2026: el
        # resumen dijo «42 tareas pendientes, de las cuales 97 vencidas»,
        # mezclando las del usuario (42) con las vencidas de TODO el equipo (97).
        ("Reuniones de hoy", "consultar_reuniones",
         {"desde": hoy.isoformat(), "hasta": manana.isoformat()}),
        ("TAREAS DEL USUARIO (solo las suyas)", "consultar_tareas", {"ambito": "mias", "estado": "pendiente"}),
        ("PANORAMA DE TODO EL EQUIPO (tareasVencidas, tareasPendientes y vencenHoy son del equipo completo, "
         "no del usuario)", "consultar_metricas", {"periodo": "mes"}),
        ("Cobranza del mes (toda la cartera)", "consultar_deudas", {"periodo": f"{hoy:%Y-%m}"}),
    ]


def armar_resumen(*, cliente, modelo: str, proveedor: str, memoria: Memoria,
                  id_conversacion: str, usuario: str | None = None,
                  modo: str = "texto", acciones: bool = False) -> Resumen:
    ahora = ahora_chile()
    hoy = ahora.date()
    conversacion = memoria.obtener(id_conversacion, usuario)
    inicio = time.monotonic()

    bloques, secciones = [], []
    for etiqueta, herramienta, parametros in consultas_del_dia(hoy):
        try:
            r = cliente.ejecutar(herramienta, parametros)
        except Exception as e:  # una sección caída no tumba el resumen
            log.warning("Resumen: %s falló: %s", herramienta, e)
            continue
        if not r.ok:
            # Sin acceso o caída: la sección no va. No se anuncia cada mañana.
            continue
        conversacion.recordar_dato(herramienta, parametros, r.datos)
        # Cada bloque acotado: el resumen entero tiene que dejar cuota para la
        # pregunta que viene después (capa gratuita de Groq: 8.000 tokens/min).
        # El motor propio lee el JSON y no gasta cuota: cortado a la mitad ya no se puede
        # leer, y el resumen se saltaba las tareas sin decir nada.
        contenido = (json.dumps(r.datos, ensure_ascii=False, default=str) if proveedor in ("vsv", "mixto")
                     else resumir_para_modelo(r.datos)[:1800])
        bloques.append(f"── {etiqueta} ({herramienta}):\n{contenido}")
        secciones.append(herramienta)

    nombre = (usuario or "").split()[0] if usuario else ""
    hola = f"{saludo(ahora.hour)}{', ' + nombre if nombre else ''}"

    if not bloques:
        texto = (f"{hola}. No pude revisar tus pendientes ahora, pero aquí estoy: "
                 "pregúntame lo que necesites.")
        conversacion.agregar("assistant", texto)
        return Resumen(texto, int((time.monotonic() - inicio) * 1000))

    largo = "tres frases cortas" if modo == "voz" else "cinco frases como máximo"
    instruccion = (
        f"Es {ahora:%H:%M} y {usuario or 'el usuario'} acaba de abrir VSV PRO. "
        f"Dale el resumen del día. Empieza exactamente con «{hola}.». "
        "Después, en orden: reuniones de hoy con su hora; SUS tareas que vencen hoy "
        "o están atrasadas (nombra la más urgente); si mencionas cifras del equipo, "
        "di que son del equipo y NO las sumes ni compares con las suyas; y si hay "
        "algo de cobranza que "
        "llame la atención, dilo. Si un tema no tiene nada importante, sáltalo. "
        f"Usa {largo}, en tono cercano, sin viñetas. Termina con UNA pregunta "
        "ofreciendo ayuda concreta con lo más urgente. Usa SOLO estos datos; "
        "si algo no está, no lo menciones.\n\n" + "\n\n".join(bloques)
    )

    try:
        r = provider.generar(
            modelo=modelo, proveedor=proveedor,
            # Sin catálogo de herramientas: el resumen solo redacta.
            sistema=prompt_redaccion(usuario=usuario, modo=modo),
            mensajes=[{"role": "user", "content": instruccion}],
            temperatura=0.3, max_tokens=300,
        )
        texto = r.texto.strip()
    except Exception as e:
        log.warning("Resumen: el modelo falló: %s: %s", type(e).__name__, e)
        texto = ""

    if not texto or texto.lstrip().startswith("{"):
        # El modelo no respondió o pidió una herramienta en vez de redactar.
        texto = (f"{hola}. Ya revisé tus pendientes de hoy; pregúntame por tus "
                 "reuniones, tareas o la cobranza y te cuento.")

    # Se guarda como un turno del asistente: si después dicen «¿y la segunda
    # reunión?», el modelo sabe de qué resumen hablan.
    conversacion.agregar("assistant", texto)
    return Resumen(texto, int((time.monotonic() - inicio) * 1000), secciones)
