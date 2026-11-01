# =============================================================================
# MEMORIA CONVERSACIONAL
# -----------------------------------------------------------------------------
# Sin esto, VSV AI sería un buscador con lenguaje natural. La diferencia entre
# un buscador y un asistente es exactamente esta:
#
#   — ¿Cuánto cobramos en agosto?
#   — $4.671.956
#   — ¿Y julio?              ← sin memoria, esta pregunta no significa nada
#
# QUÉ SE GUARDA Y QUÉ NO
# Se guardan los turnos y los DATOS que devolvieron las herramientas. Los datos
# importan tanto como el texto: «¿entonces subimos?» se responde comparando dos
# cifras que ya se consultaron, sin volver a llamar a la herramienta.
#
# LÍMITE DE TURNOS
# Toda conversación se recorta a los últimos N turnos. No es una optimización de
# memoria: el prompt del sistema ya son ~5.000 caracteres, y un contexto que
# crece sin fin hace que el modelo empiece a ignorar las reglas del principio.
# =============================================================================
from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Any
from core.resumir import resumir_para_modelo

TURNOS_MAXIMOS = 12       # 6 intercambios; suficiente para un hilo de trabajo.
DATOS_MAXIMOS = 4         # resultados de herramienta que se recuerdan


@dataclass
class Turno:
    rol: str              # 'user' | 'assistant'
    contenido: str
    momento: float = field(default_factory=time.time)


@dataclass
class DatoConsultado:
    """Lo que devolvió una herramienta, para poder comparar sin volver a llamar."""
    herramienta: str
    parametros: dict[str, Any]
    resultado: Any
    momento: float = field(default_factory=time.time)


class Conversacion:
    def __init__(self, id_conversacion: str, usuario: str | None = None):
        self.id = id_conversacion
        self.usuario = usuario
        self.turnos: list[Turno] = []
        self.datos: list[DatoConsultado] = []

    # ── Turnos ───────────────────────────────────────────────────────────────
    def agregar(self, rol: str, contenido: str) -> None:
        self.turnos.append(Turno(rol, contenido))
        if len(self.turnos) > TURNOS_MAXIMOS:
            self.turnos = self.turnos[-TURNOS_MAXIMOS:]

    def mensajes(self) -> list[dict]:
        """Los turnos en el formato que espera el modelo."""
        return [{"role": t.rol, "content": t.contenido} for t in self.turnos]

    # ── Datos de herramientas ────────────────────────────────────────────────
    def recordar_dato(self, herramienta: str, parametros: dict, resultado: Any) -> None:
        # Se guarda YA RESUMIDO, no entero. La memoria se inyecta en el prompt de
        # cada turno siguiente, así que un resultado grande no pesa una vez: pesa
        # en todos los turnos que vengan después.
        #
        # Medido el 04-09-2026: con los resultados completos, la tercera pregunta
        # de una conversación ya iba en 50.416 tokens contra un límite de 7.000.
        self.datos.append(
            DatoConsultado(herramienta, parametros, resumir_para_modelo(resultado))
        )
        if len(self.datos) > DATOS_MAXIMOS:
            self.datos = self.datos[-DATOS_MAXIMOS:]

    def contexto_de_datos(self) -> str:
        """Resumen de lo ya consultado, para inyectar en el prompt.

        Se entrega como texto y no como otro turno para que el modelo lo lea
        como referencia y no como algo que él mismo dijo."""
        if not self.datos:
            return ""
        lineas = []
        for d in self.datos:
            params = ", ".join(f"{k}={v}" for k, v in d.parametros.items()) or "sin filtros"
            lineas.append(f"· {d.herramienta}({params}) → {d.resultado}")
        return (
            "DATOS YA CONSULTADOS EN ESTA CONVERSACIÓN\n"
            "Puedes usarlos para comparar o responder sin llamar de nuevo a la "
            "herramienta:\n" + "\n".join(lineas)
        )

    def __len__(self) -> int:
        return len(self.turnos)


# CADUCIDAD (01-11-2026) · antes nada se borraba: cada pestaña abierta dejaba
# su conversación en memoria para siempre, y el proceso crecía sin techo hasta
# que Railway lo reiniciaba —llevándose de paso las conversaciones vivas—.
INACTIVIDAD_MAXIMA_S = 12 * 60 * 60   # una jornada
CONVERSACIONES_MAXIMAS = 500          # si se llega, se van las más antiguas


class Memoria:
    """Almacén en proceso. Para producción va a Redis o Postgres — el contrato
    de esta clase es lo que hay que respetar, no su implementación."""

    def __init__(self, inactividad_s: float = INACTIVIDAD_MAXIMA_S,
                 maximo: int = CONVERSACIONES_MAXIMAS):
        self._conversaciones: dict[str, Conversacion] = {}
        self._uso: dict[str, float] = {}
        self.inactividad_s = inactividad_s
        self.maximo = maximo

    def _limpiar(self, ahora: float) -> None:
        for k in [k for k, t in self._uso.items() if ahora - t > self.inactividad_s]:
            self.olvidar(k)
        if len(self._conversaciones) > self.maximo:
            for k, _ in sorted(self._uso.items(), key=lambda x: x[1])[: len(self._conversaciones) - self.maximo]:
                self.olvidar(k)

    def obtener(self, id_conversacion: str, usuario: str | None = None) -> Conversacion:
        ahora = time.time()
        if id_conversacion not in self._conversaciones:
            self._conversaciones[id_conversacion] = Conversacion(id_conversacion, usuario)
        self._uso[id_conversacion] = ahora
        conversacion = self._conversaciones[id_conversacion]
        self._limpiar(ahora)   # después de agregar: el tope se respeta exacto
        return conversacion

    def __len__(self) -> int:
        return len(self._conversaciones)

    def __bool__(self) -> bool:
        # Sin esto, una Memoria VACÍA vale False y `memoria or Memoria()` la
        # reemplaza por otra: las conversaciones se guardaban donde nadie las
        # volvía a leer. Una memoria existe aunque esté vacía.
        return True

    def olvidar(self, id_conversacion: str) -> None:
        self._conversaciones.pop(id_conversacion, None)
        self._uso.pop(id_conversacion, None)
