# =============================================================================
# ORQUESTADOR · el ciclo completo de una pregunta
# -----------------------------------------------------------------------------
#   pregunta
#      ↓
#   [1] modelo + prompt + memoria      → ¿qué herramienta hace falta?
#      ↓
#   [2] validación                     → ¿lo que pidió existe y tiene sentido?
#      ↓
#   [3] herramienta → API de VSV PRO   → los permisos se aplican acá
#      ↓
#   [4] modelo + datos                 → redacta la respuesta
#      ↓
#   respuesta
#
# POR QUÉ DOS LLAMADAS AL MODELO Y NO UNA
# La primera decide, la segunda redacta. Se podría intentar en una sola pasada,
# pero entonces el modelo tendría que inventar los datos para redactar — que es
# exactamente el error que este sistema no puede cometer.
#
# El paso [3] es el único que toca datos reales, y pasa por la API con el token
# del usuario. El modelo nunca ve nada que el usuario no pueda ver.
# =============================================================================
from __future__ import annotations

import json
import logging
from dataclasses import dataclass, field
from typing import Any, Protocol

log = logging.getLogger("vsv-ai.orquestador")

from core.prompts import VERSION as VERSION_PROMPT, prompt_redaccion, prompt_sistema
from core.resumir import resumir_para_modelo
from memory.conversation import Conversacion, Memoria
from models import provider
from security import validation
from tools import acciones as modulo_acciones
from memory import conocimiento as modulo_conocimiento
from tools.catalogo import ACCIONES_POR_NOMBRE, APRENDIZAJE_POR_NOMBRE, modulos_de, permitidas
from tools.cliente import ResultadoHerramienta

# Tope de herramientas por pregunta. Hoy ninguna pregunta del dataset necesita
# más de una; el límite existe para que un modelo confundido no entre en bucle.
MAXIMO_PASOS = 3


class Cliente(Protocol):
    def ejecutar(self, nombre: str, parametros: dict[str, Any]) -> ResultadoHerramienta: ...


@dataclass
class Traza:
    """Qué pasó adentro. Va al log y es lo que permite auditar una respuesta:
    sin esto, un dato equivocado no se puede rastrear hasta su origen."""
    herramienta: str | None = None
    parametros: dict = field(default_factory=dict)
    errores_validacion: list[str] = field(default_factory=list)
    ms_modelo: int = 0
    ms_herramienta: int = 0
    tokens_entrada: int = 0
    tokens_salida: int = 0
    version_prompt: str = VERSION_PROMPT


@dataclass
class RespuestaAsistente:
    texto: str
    traza: Traza = field(default_factory=Traza)
    # Una acción armada y SIN ejecutar, esperando que la persona confirme.
    propuesta: Any = None
    # Lo que se acaba de aprender, para mostrarlo con «Olvidar».
    aprendizaje: Any = None


def _vacio(datos) -> bool:
    """¿La consulta no trajo nada? Una lista vacía, o un objeto cuyas listas
    están todas vacías ({"empresas": []})."""
    if datos is None:
        return True
    if isinstance(datos, list):
        return len(datos) == 0
    if isinstance(datos, dict):
        listas = [v for v in datos.values() if isinstance(v, list)]
        return bool(listas) and all(len(v) == 0 for v in listas)
    return False


class Orquestador:
    def __init__(self, *, modelo: str, cliente: Cliente, memoria: Memoria | None = None,
                 host: str | None = None, temperatura: float = 0.1,
                 max_tokens: int = 512, proveedor: str = "ollama",
                 acciones: bool = False, propuestas: Any = None,
                 sesion: str = "", usuario: str | None = None, modo: str = "texto",
                 aprendizaje: bool = False):
        self.modelo = modelo
        self.cliente = cliente
        self.memoria = memoria if memoria is not None else Memoria()
        self.host = host
        self.temperatura = temperatura
        self.max_tokens = max_tokens
        self.proveedor = proveedor
        # ACCIONES · apagadas por omisión, igual que la escritura de WA-002. Se
        # encienden solo en el asistente interno, donde hay una pantalla para
        # confirmar. Sin almacén de propuestas no hay dónde dejarlas esperando,
        # así que tampoco se ofrecen.
        self.acciones = acciones and propuestas is not None
        self.propuestas = propuestas
        self.sesion = sesion
        self.usuario = usuario
        self.modo = modo
        # APRENDIZAJE · lo que el equipo le enseña, guardado en VSV PRO. Apagado
        # por omisión (benchmark, WhatsApp); el asistente interno lo enciende.
        self.aprendizaje = aprendizaje
        self.conocimiento = ""
        self.modulos: set[str] = set()
        self.permitidas = permitidas(acciones=self.acciones, aprendizaje=self.aprendizaje)

    # TODOS LOS MÓDULOS, SIN PAGAR POR TODOS EN CADA PREGUNTA. Hay ~30
    # herramientas; describirlas todas cada vez gastaría la cuota de Groq. Se
    # incluyen las de los módulos que tocaron las ÚLTIMAS TRES preguntas: así
    # «¿y el mes pasado?» después de «¿cuánto pagamos de sueldos?» sigue
    # teniendo a mano las de RRHH.
    RECUERDO_MODULOS = 3

    def _activar_modulos(self, conversacion: Conversacion, pregunta: str) -> None:
        historial = getattr(conversacion, "historial_modulos", [])
        historial = (historial + [modulos_de(pregunta)])[-self.RECUERDO_MODULOS:]
        conversacion.historial_modulos = historial
        self.modulos = set().union(*historial)
        self.permitidas = permitidas(acciones=self.acciones, modulos=self.modulos,
                                     aprendizaje=self.aprendizaje)

    def _cargar_conocimiento(self, conversacion: Conversacion, pregunta: str) -> None:
        if not self.aprendizaje or not hasattr(self.cliente, "pedir"):
            return
        recientes = " ".join(t.contenido for t in conversacion.turnos[-4:-1] if t.rol == "user")
        notas = modulo_conocimiento.relevantes(
            modulo_conocimiento.cargar(self.cliente), pregunta, contexto=recientes)
        self.conocimiento = modulo_conocimiento.seccion(notas)

    # ── aprender / olvidar ───────────────────────────────────────────────────
    def _aprender(self, parametros: dict) -> RespuestaAsistente | str:
        """Devuelve la respuesta final, o un texto para que el modelo repregunte."""
        texto = (parametros.get("texto") or "").strip()
        if not texto:
            return "No quedó claro qué hay que aprender. Pregúntaselo al usuario."
        alcance = parametros.get("alcance") if parametros.get("alcance") in ("equipo", "personal") else "equipo"
        r = self.cliente.pedir("POST", "/api/asistente/conocimiento",
                               cuerpo={"texto": texto, "alcance": alcance})
        if not r.ok:
            # 400 trae el motivo legible (una clave, demasiado largo): se dice tal cual.
            return RespuestaAsistente(r.error if r.error and not r.error.startswith("la API")
                                      else "No pude guardarlo ahora. ¿Lo intentamos de nuevo?")
        nota = (r.datos or {}).get("conocimiento") or {"texto": texto, "alcance": alcance}
        if (r.datos or {}).get("repetido"):
            frase = f"Eso ya lo sabía: «{nota['texto']}». Lo sigo teniendo en cuenta."
        else:
            para = "solo contigo" if nota.get("alcance") == "personal" else "con todo el equipo"
            frase = f"Listo, aprendido: «{nota['texto']}». Lo voy a tener en cuenta {para}."
        return RespuestaAsistente(frase, aprendizaje=modulo_conocimiento.publico(nota))

    def _olvidar(self, parametros: dict) -> RespuestaAsistente | str:
        que = (parametros.get("que") or "").strip()
        candidatas = modulo_conocimiento.buscar_para_olvidar(
            modulo_conocimiento.cargar(self.cliente), que)
        if not candidatas:
            return (f"No encontré nada aprendido sobre «{que}». Díselo al usuario y "
                    "ofrécele revisar «Lo que sé» en el panel.")
        if len(candidatas) > 1:
            lista = "; ".join(f"«{n['texto'][:80]}»" for n in candidatas[:4])
            return f"Hay varias cosas aprendidas que calzan: {lista}. Pregúntale cuál olvidar."
        nota = candidatas[0]
        r = self.cliente.pedir("DELETE", f"/api/asistente/conocimiento/{nota['id']}")
        if not r.ok and r.sin_acceso:
            quien = nota.get("autor") or "otra persona"
            return RespuestaAsistente(f"Eso me lo enseñó {quien}: solo esa persona o un "
                                      "administrador puede hacer que lo olvide.")
        if not r.ok:
            return RespuestaAsistente(r.error if r.error and not r.error.startswith("la API")
                                      else "No pude olvidarlo ahora. Puedes hacerlo desde «Lo que sé».")
        return RespuestaAsistente(f"Listo, ya no lo recuerdo: «{nota['texto']}».")

    # ── [1] decidir ──────────────────────────────────────────────────────────
    def _preguntar_al_modelo(self, conversacion: Conversacion, traza: Traza,
                             redactar: bool = False) -> str:
        # `redactar`: ya hay datos y solo falta escribir la respuesta. Va el
        # prompt liviano (sin catálogo de herramientas): menos de la mitad de
        # tokens, que es lo que hace caber dos llamadas por minuto en la capa
        # gratuita de Groq (ver core/prompts.py · prompt_redaccion).
        if redactar:
            sistema = prompt_redaccion(usuario=self.usuario, modo=self.modo,
                                       conocimiento=self.conocimiento)
        else:
            sistema = prompt_sistema(acciones=self.acciones, usuario=self.usuario, modo=self.modo,
                                     modulos=self.modulos, aprendizaje=self.aprendizaje,
                                     conocimiento=self.conocimiento)
        contexto = conversacion.contexto_de_datos()
        if contexto:
            sistema += f"\n\n════════════════════════════════════════════════════════════════════\n{contexto}"

        r = provider.generar(
            modelo=self.modelo, sistema=sistema, mensajes=conversacion.mensajes(),
            temperatura=self.temperatura, max_tokens=self.max_tokens, host=self.host,
            proveedor=self.proveedor,
        )
        traza.ms_modelo += r.ms
        traza.tokens_entrada += r.tokens_entrada or 0
        traza.tokens_salida += r.tokens_salida or 0
        return r.texto

    # El modelo corre en OTRA máquina: se puede caer, quedarse sin VRAM o tardar
    # más que el tiempo límite. Eso no es un error del asistente y el usuario
    # merece una explicación, no un 500.
    ERROR_MODELO = ("El asistente no está respondiendo en este momento. "
                    "Inténtalo de nuevo en un rato.")
    # Distinto del de arriba: no está caído, está esperando cupo. Dicho así, la
    # persona sabe que basta con esperar unos segundos (visto el 02-11-2026).
    ERROR_CUOTA = ("Recibí muchas preguntas en este minuto y llegué al límite del plan "
                   "del modelo. Pregúntame de nuevo en unos 30 segundos.")

    @staticmethod
    def _mensaje_de_error(e: Exception) -> str:
        texto = str(e).lower()
        if any(p in texto for p in ("límite", "limite", "cuota", "429", "rate limit", "tokens/minuto")):
            return Orquestador.ERROR_CUOTA
        return Orquestador.ERROR_MODELO

    # ── ciclo completo ───────────────────────────────────────────────────────
    def responder(self, pregunta: str, *, id_conversacion: str = "default",
                  usuario: str | None = None) -> RespuestaAsistente:
        conversacion = self.memoria.obtener(id_conversacion, usuario)
        conversacion.agregar("user", pregunta)
        self._activar_modulos(conversacion, pregunta)
        self._cargar_conocimiento(conversacion, pregunta)
        traza = Traza()
        redactar = False

        for _ in range(MAXIMO_PASOS):
            try:
                crudo = self._preguntar_al_modelo(conversacion, traza, redactar=redactar)
            except Exception as e:
                log.warning("El modelo %s falló: %s: %s", self.modelo, type(e).__name__, e)
                mensaje = self._mensaje_de_error(e)
                conversacion.agregar("assistant", mensaje)
                return RespuestaAsistente(mensaje, traza)

            # [2] validar
            analisis = validation.analizar(crudo, self.permitidas)
            traza.errores_validacion.extend(analisis.errores)

            if not analisis.es_invocacion:
                texto = analisis.texto or (
                    "No pude entender la consulta. ¿La puedes decir de otra forma?"
                )
                conversacion.agregar("assistant", texto)
                return RespuestaAsistente(texto, traza)

            # [3] ejecutar contra la API de VSV PRO
            invocacion = analisis.invocacion
            traza.herramienta = invocacion.herramienta
            traza.parametros = invocacion.parametros

            # [3a] APRENDER / OLVIDAR: se hace al tiro, sin tarjeta (lo pidió
            # explícitamente y se puede deshacer desde la respuesta).
            if invocacion.herramienta in APRENDIZAJE_POR_NOMBRE:
                try:
                    hacer = self._aprender if invocacion.herramienta == "aprender" else self._olvidar
                    salida = hacer(invocacion.parametros)
                except Exception as e:
                    log.warning("%s falló: %s: %s", invocacion.herramienta, type(e).__name__, e)
                    salida = RespuestaAsistente("No pude hacerlo ahora. ¿Lo intentamos de nuevo en un rato?")
                if isinstance(salida, str):
                    conversacion.agregar("user", salida)
                    continue
                salida.traza = traza
                conversacion.agregar("assistant", salida.texto)
                return salida

            # [3b] UNA ACCIÓN NO SE EJECUTA: se prepara y se devuelve para que
            # la persona la confirme (docs/acciones.md, regla 1).
            if invocacion.herramienta in ACCIONES_POR_NOMBRE:
                try:
                    propuesta = modulo_acciones.preparar(
                        invocacion.herramienta, invocacion.parametros, self.cliente,
                        sesion=self.sesion, usuario=self.usuario,
                    )
                except modulo_acciones.NoSePuedePreparar as e:
                    # Falta un dato o es ambiguo: el modelo se lo pregunta al
                    # usuario con sus palabras, en vez de mostrar un error.
                    conversacion.agregar("user", (
                        f"No se pudo preparar {invocacion.herramienta}: {e} "
                        "Pregúntale al usuario lo que falta, en una frase corta. "
                        "No digas que la acción se hizo."
                    ))
                    continue
                except Exception as e:
                    log.warning("Preparar %s falló: %s: %s", invocacion.herramienta,
                                type(e).__name__, e)
                    texto = "No pude preparar eso ahora. ¿Lo intentamos de nuevo en un rato?"
                    conversacion.agregar("assistant", texto)
                    return RespuestaAsistente(texto, traza)
                propuesta.hilo = id_conversacion
                self.propuestas.guardar(propuesta)
                conversacion.agregar("assistant", propuesta.hablado)
                return RespuestaAsistente(propuesta.hablado, traza, propuesta=propuesta)

            import time
            inicio = time.monotonic()
            try:
                resultado = self.cliente.ejecutar(invocacion.herramienta, invocacion.parametros)
            except Exception as e:
                # El cliente devuelve errores controlados para lo previsible (un
                # 403, un 500 de la API). Esto es para lo IMPREVISIBLE: DNS
                # caído, TLS vencido, la red que se corta a mitad. Sin este
                # rescate la excepción sube hasta FastAPI y el usuario recibe un
                # 500 genérico, cuando el asistente podría explicarle qué pasó.
                log.warning("La herramienta %s falló: %s: %s",
                            invocacion.herramienta, type(e).__name__, e)
                resultado = ResultadoHerramienta(
                    ok=False, error="no se pudo conectar con VSV PRO"
                )
            traza.ms_herramienta += int((time.monotonic() - inicio) * 1000)

            # Con datos en la mano, la próxima llamada solo redacta. Si vino
            # VACÍO, se deja el prompt completo: puede tocar probar otra
            # herramienta (buscar_empresa → consultar_personas).
            redactar = resultado.ok and not _vacio(resultado.datos)
            if resultado.ok:
                conversacion.recordar_dato(
                    invocacion.herramienta, invocacion.parametros, resultado.datos
                )
                # Los datos se RESUMEN antes de mandarlos al modelo. Medido el
                # 04-09-2026: pasarlos enteros llegaba a 93.719 tokens contra un
                # límite de 7.000, y la mitad de las preguntas fallaba con «el
                # asistente no está respondiendo». Ver core/resumir.py.
                observacion = (
                    f"Resultado de {invocacion.herramienta}:\n"
                    f"{resumir_para_modelo(resultado.datos)}\n\n"
                    "Redacta la respuesta usando SOLO estos datos. Si falta algo, dilo. "
                    "Si el resultado trae «_total», ese es el número real: úsalo, "
                    "no cuentes los elementos que ves."
                )
            elif resultado.sin_acceso:
                # Se distingue a propósito: el modelo tiene que decir «no tienes
                # acceso», no «hubo un problema». Son cosas distintas para quien
                # pregunta.
                observacion = (
                    "La consulta fue rechazada por permisos. Dile al usuario que no "
                    "tiene acceso a esa información. No inventes el dato ni finjas "
                    "haberlo consultado."
                )
            else:
                observacion = (
                    f"La consulta falló: {resultado.error}. Dilo con claridad y no "
                    "inventes el dato."
                )

            # [4] redactar con los datos en mano
            conversacion.agregar("user", observacion)

        # Se agotaron los pasos: el modelo sigue pidiendo herramientas.
        texto = "No pude resolver la consulta. ¿La puedes plantear de otra forma?"
        conversacion.agregar("assistant", texto)
        return RespuestaAsistente(texto, traza)
