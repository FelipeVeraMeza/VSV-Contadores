# =============================================================================
# ACCIONES · proponer, confirmar, ejecutar
# -----------------------------------------------------------------------------
# Implementa las cuatro reglas de docs/acciones.md:
#
#   1. CONFIRMACIÓN ANTES DE ESCRIBIR. `preparar` NO escribe nada: arma una
#      Propuesta con lo que se va a hacer, ya resuelto («Matías» → el usuario
#      concreto), y la pantalla la muestra. Solo `ejecutar` escribe, y solo se
#      llama cuando la persona pulsa «Confirmar» (o dice «sí»).
#   2. LAS ESCRITURAS PASAN POR LA API DE VSV PRO, con la sesión del usuario:
#      mismas validaciones y permisos que la pantalla.
#   3. QUEDA MARCADO QUE LO HIZO LA IA: tareas con `origen: 'ia'`, notas con
#      `esIa: true`, reuniones con la marca en la descripción.
#   4. IDEMPOTENCIA. La propuesta tiene un id desde que nace. Confirmarla dos
#      veces —doble clic, un reintento tras un corte de red— devuelve el mismo
#      resultado y no crea dos tareas.
#
# LOS PARÁMETROS QUE SE EJECUTAN SON LOS QUE SE MOSTRARON. La propuesta se
# guarda acá, del lado del servidor; la pantalla solo manda el id. Así no hay
# forma de confirmar una tarjeta y ejecutar otra cosa.
# =============================================================================
from __future__ import annotations

import re
import threading
import time
import unicodedata
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any

# Una propuesta que nadie confirmó en 30 minutos ya no refleja lo que se quería:
# se descarta en vez de ejecutarse fuera de contexto.
VIGENCIA_S = 30 * 60
MAX_POR_SESION = 20

DIAS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]
MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio",
         "agosto", "septiembre", "octubre", "noviembre", "diciembre"]

_FECHA = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_FECHA_HORA = re.compile(r"^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})$")
_YO = {"", "yo", "mi", "mí", "me", "para mi", "para mí", "a mi", "a mí", "conmigo"}


class NoSePuedePreparar(Exception):
    """Falta un dato o es ambiguo. El mensaje va al modelo para que le
    pregunte al usuario —«¿Cuál Matías?»—, no se muestra como error."""


@dataclass
class Propuesta:
    id: str
    accion: str
    titulo: str                         # encabezado de la tarjeta: «Crear tarea»
    campos: list[tuple[str, str]]       # lo que ve la persona antes de confirmar
    metodo: str
    ruta: str
    cuerpo: dict[str, Any]
    hablado: str                        # cómo se lo dice en voz alta
    sesion: str = ""
    hilo: str = ""                      # conversación donde se pidió
    estado: str = "pendiente"           # pendiente | hecha | cancelada | fallida
    resultado: str | None = None
    creada: float = field(default_factory=time.time)

    def publica(self) -> dict[str, Any]:
        """Lo que va a la pantalla. Sin ruta ni cuerpo: esos se quedan acá."""
        return {
            "id": self.id, "accion": self.accion, "titulo": self.titulo,
            "campos": [{"etiqueta": e, "valor": v} for e, v in self.campos],
            "estado": self.estado, "resultado": self.resultado,
        }


# ─────────────────────────────────────────────────────────────────────────────
# Resolver nombres
# ─────────────────────────────────────────────────────────────────────────────
def normalizar(texto: str) -> str:
    sin_tildes = unicodedata.normalize("NFD", texto or "")
    sin_tildes = "".join(c for c in sin_tildes if unicodedata.category(c) != "Mn")
    return " ".join(re.sub(r"[^\w\s]", " ", sin_tildes.lower()).split())


def coincidencias(buscado: str, candidatos: list[dict], clave: str = "nombre") -> list[dict]:
    """Los candidatos cuyo nombre contiene TODAS las palabras buscadas, cada una
    como comienzo de alguna palabra del nombre. «mati sep» encuentra a «Matías
    Sepúlveda»; «ana» no encuentra a «Mariana».

    Si alguno coincide exacto, gana solo: «Ana» no es ambiguo con «Ana María»
    cuando hay una persona que se llama exactamente Ana."""
    # «la Cata», «al Matías», «a don Pedro»: el artículo no es parte del nombre.
    b = re.sub(r"^(?:(?:a|al|el|la|los|las|don|dona|sr|sra|senor|senora)\s+)+", "",
               normalizar(buscado))
    if not b:
        return []
    exactos = [c for c in candidatos if normalizar(str(c.get(clave, ""))) == b]
    if exactos:
        return exactos
    palabras = b.split()
    salida = []
    for c in candidatos:
        del_nombre = normalizar(str(c.get(clave, ""))).split()
        if all(any(n.startswith(p) for n in del_nombre) for p in palabras):
            salida.append(c)
    return salida


def _elegir_uno(buscado: str, candidatos: list[dict], que: str, clave: str = "nombre") -> dict:
    encontrados = coincidencias(buscado, candidatos, clave)
    if len(encontrados) == 1:
        return encontrados[0]
    if not encontrados:
        raise NoSePuedePreparar(f"No encontré a «{buscado}» entre {que}.")
    nombres = ", ".join(str(c.get(clave)) for c in encontrados[:5])
    raise NoSePuedePreparar(
        f"Hay {len(encontrados)} {que} que coinciden con «{buscado}»: {nombres}. "
        "Pregúntale al usuario a cuál se refiere. No elijas tú."
    )


def _equipo(cliente) -> list[dict]:
    r = cliente.pedir("GET", "/api/personas/catalogos")
    if not r.ok:
        raise NoSePuedePreparar(
            "No tienes acceso a la lista del equipo." if r.sin_acceso
            else f"No pude consultar la lista del equipo: {r.error}")
    return [e for e in (r.datos or {}).get("ejecutivos", []) if e.get("id")]


# ─────────────────────────────────────────────────────────────────────────────
# Fechas
# ─────────────────────────────────────────────────────────────────────────────
def fecha_legible(valor: str) -> str:
    """'2026-11-03T15:30' → 'martes 3 de noviembre, 15:30'."""
    m = _FECHA_HORA.match(valor)
    dia = date.fromisoformat(m.group(1) if m else valor)
    texto = f"{DIAS[dia.weekday()]} {dia.day} de {MESES[dia.month - 1]}"
    return f"{texto}, {m.group(2)}:{m.group(3)}" if m else texto


def _validar_fecha(valor: str | None, *, con_hora: bool, hoy: date) -> str | None:
    if not valor:
        return None
    valor = valor.strip()
    m = _FECHA_HORA.match(valor)
    try:
        if m:
            datetime.strptime(f"{m.group(1)} {m.group(2)}:{m.group(3)}", "%Y-%m-%d %H:%M")
            dia = date.fromisoformat(m.group(1))
        elif _FECHA.match(valor) and not con_hora:
            dia = date.fromisoformat(valor)
        else:
            raise ValueError
    except ValueError:
        raise NoSePuedePreparar(
            "Necesito la fecha" + (" y la hora" if con_hora else "") +
            f" en formato claro; «{valor}» no la entendí. Pregúntasela al usuario.")
    if dia < hoy:
        raise NoSePuedePreparar(
            f"La fecha {fecha_legible(valor)} ya pasó. Confírmala con el usuario.")
    return valor.replace(" ", "T")


# ─────────────────────────────────────────────────────────────────────────────
# Preparar cada acción
# ─────────────────────────────────────────────────────────────────────────────
def _crear_tarea(p: dict, cliente, hoy: date, usuario: str | None) -> Propuesta:
    titulo = (p.get("titulo") or "").strip()
    if not titulo:
        raise NoSePuedePreparar("Falta qué hay que hacer. Pregúntale al usuario el título de la tarea.")
    vence = _validar_fecha(p.get("vence"), con_hora=False, hoy=hoy)

    responsable_txt = (p.get("responsable") or "").strip()
    cuerpo: dict[str, Any] = {"titulo": titulo[:200], "origen": "ia"}
    if normalizar(responsable_txt) in {normalizar(x) for x in _YO}:
        quien = "Tú" if not usuario else f"Tú ({usuario})"
    else:
        persona = _elegir_uno(responsable_txt, _equipo(cliente), "las personas del equipo")
        cuerpo["responsableId"] = persona["id"]
        quien = persona["nombre"]

    if vence:
        cuerpo["venceAt"] = vence
    if p.get("prioridad"):
        cuerpo["prioridad"] = p["prioridad"]
    if p.get("descripcion"):
        cuerpo["descripcion"] = str(p["descripcion"])[:2000]

    campos = [("Tarea", titulo), ("Responsable", quien)]
    if vence:
        campos.append(("Vence", fecha_legible(vence)))
    if p.get("prioridad"):
        campos.append(("Prioridad", p["prioridad"].capitalize()))
    if p.get("descripcion"):
        campos.append(("Detalle", str(p["descripcion"])[:200]))

    para = "para ti" if quien.startswith("Tú") else f"para {quien.split()[0]}"
    hablado = f"Te dejé lista la tarea «{titulo}» {para}"
    hablado += f", para el {fecha_legible(vence)}." if vence else "."
    return Propuesta("", "crear_tarea", "Crear tarea", campos, "POST", "/api/crm/tareas",
                     cuerpo, hablado + " ¿La creo?")


def _agendar_reunion(p: dict, cliente, hoy: date, usuario: str | None) -> Propuesta:
    titulo = (p.get("titulo") or "").strip()
    if not titulo:
        raise NoSePuedePreparar("Falta el tema de la reunión. Pregúntaselo al usuario.")
    if not p.get("inicio"):
        raise NoSePuedePreparar("Falta cuándo es la reunión (día y hora). Pregúntaselo al usuario.")
    inicio = _validar_fecha(p.get("inicio"), con_hora=True, hoy=hoy)
    duracion = int(p.get("duracion_min") or 30)
    if not 5 <= duracion <= 480:
        raise NoSePuedePreparar("La duración tiene que estar entre 5 minutos y 8 horas.")

    invitados, nombres = [], []
    pedidos = [x.strip() for x in re.split(r",|\by\b", p.get("participantes") or "") if x.strip()]
    if pedidos:
        equipo = _equipo(cliente)
        for pedido in pedidos:
            if normalizar(pedido) in {normalizar(x) for x in _YO}:
                continue
            persona = _elegir_uno(pedido, equipo, "las personas del equipo")
            if persona["id"] not in invitados:
                invitados.append(persona["id"])
                nombres.append(persona["nombre"])

    cuerpo = {
        "titulo": titulo[:200],
        "iniciaAt": inicio,
        "duracionMin": duracion,
        "participantes": invitados,
        # La tabla reunion no tiene columna de origen: la marca va en el texto
        # para que quien la abra sepa que la armó el asistente (regla 3).
        "descripcion": "Agendada con VSV AI" + (f" a pedido de {usuario}." if usuario else "."),
    }
    campos = [("Reunión", titulo), ("Cuándo", fecha_legible(inicio)),
              ("Duración", f"{duracion} min"),
              ("Con", ", ".join(nombres) if nombres else "Solo tú")]
    con = f" con {', '.join(n.split()[0] for n in nombres)}" if nombres else ""
    hablado = f"Te armé la reunión «{titulo}»{con}, el {fecha_legible(inicio)}. ¿La agendo?"
    return Propuesta("", "agendar_reunion", "Agendar reunión", campos, "POST", "/api/reuniones",
                     cuerpo, hablado)


def _anotar_en_ficha(p: dict, cliente, hoy: date, usuario: str | None) -> Propuesta:
    buscado = (p.get("persona") or "").strip()
    texto = (p.get("texto") or "").strip()
    if not buscado:
        raise NoSePuedePreparar("Falta en la ficha de quién anotar. Pregúntaselo al usuario.")
    if not texto:
        raise NoSePuedePreparar("Falta qué anotar. Pregúntaselo al usuario.")
    r = cliente.pedir("GET", "/api/personas", params={"q": buscado})
    if not r.ok:
        raise NoSePuedePreparar(
            "No tienes acceso a las fichas de clientes." if r.sin_acceso
            else f"No pude buscar la ficha: {r.error}")
    personas = [
        {**x, "nombre": x.get("nombreCompleto") or x.get("nombre") or ""}
        for x in (r.datos or {}).get("personas", []) if x.get("id")
    ]
    persona = _elegir_uno(buscado, personas, "los clientes y prospectos")
    return Propuesta(
        "", "anotar_en_ficha", "Anotar en la ficha",
        [("Ficha", persona["nombre"]), ("Nota", texto[:300])],
        "POST", f"/api/personas/{persona['id']}/notas",
        {"texto": texto[:2000], "esIa": True},
        f"Voy a anotar en la ficha de {persona['nombre']}: «{texto[:120]}». ¿La guardo?",
    )


PREPARADORES = {
    "crear_tarea": _crear_tarea,
    "agendar_reunion": _agendar_reunion,
    "anotar_en_ficha": _anotar_en_ficha,
}

_HECHO = {
    "crear_tarea": "Listo, la tarea quedó creada.",
    "agendar_reunion": "Listo, la reunión quedó agendada y los invitados reciben el aviso.",
    "anotar_en_ficha": "Listo, la nota quedó en la ficha.",
}


def preparar(accion: str, parametros: dict, cliente, *, sesion: str,
             usuario: str | None = None, hoy: date | None = None) -> Propuesta:
    preparador = PREPARADORES.get(accion)
    if preparador is None:
        raise NoSePuedePreparar(f"No sé hacer «{accion}».")
    propuesta = preparador(parametros, cliente, hoy or date.today(), usuario)
    propuesta.id = uuid.uuid4().hex
    propuesta.sesion = sesion
    return propuesta


# ─────────────────────────────────────────────────────────────────────────────
# Almacén de propuestas
# ─────────────────────────────────────────────────────────────────────────────
class Propuestas:
    """En proceso, como la memoria (ver api/main.py). Una propuesta solo la
    puede confirmar la MISMA sesión que la pidió."""

    def __init__(self):
        self._todas: dict[str, Propuesta] = {}
        self._candado = threading.Lock()

    def guardar(self, propuesta: Propuesta) -> None:
        with self._candado:
            self._limpiar()
            propias = sorted((p for p in self._todas.values() if p.sesion == propuesta.sesion),
                             key=lambda p: p.creada)
            for vieja in propias[:max(0, len(propias) - MAX_POR_SESION + 1)]:
                self._todas.pop(vieja.id, None)
            self._todas[propuesta.id] = propuesta

    def obtener(self, id_propuesta: str, sesion: str) -> Propuesta | None:
        with self._candado:
            self._limpiar()
            p = self._todas.get(id_propuesta)
            # Otra sesión recibe lo mismo que un id inexistente: no se confirma
            # que la propuesta exista.
            return p if p and p.sesion == sesion else None

    def _limpiar(self) -> None:
        limite = time.time() - VIGENCIA_S
        for k in [k for k, p in self._todas.items() if p.creada < limite and p.estado == "pendiente"]:
            self._todas.pop(k, None)

    def confirmar(self, id_propuesta: str, sesion: str, cliente) -> Propuesta | None:
        p = self.obtener(id_propuesta, sesion)
        if p is None:
            return None
        # El candado por propuesta cubre el doble clic: dos confirmaciones a la
        # vez no pueden ejecutar dos veces.
        with self._candado:
            if p.estado != "pendiente":
                return p
            p.estado = "ejecutando"
        r = cliente.pedir(p.metodo, p.ruta, cuerpo=p.cuerpo)
        with self._candado:
            if r.ok:
                p.estado, p.resultado = "hecha", _HECHO.get(p.accion, "Listo.")
            elif r.sin_acceso:
                p.estado, p.resultado = "fallida", "No tienes permiso para hacer esto."
            else:
                p.estado, p.resultado = "fallida", f"No se pudo: {r.error}"
        return p

    def cancelar(self, id_propuesta: str, sesion: str) -> Propuesta | None:
        p = self.obtener(id_propuesta, sesion)
        if p is None:
            return None
        with self._candado:
            if p.estado == "pendiente":
                p.estado, p.resultado = "cancelada", "Cancelado, no hice nada."
        return p
