# =============================================================================
# BUSCAR EN LA BASE DE CONOCIMIENTO
# -----------------------------------------------------------------------------
# Este archivo es el MOTOR de búsqueda: las preguntas, las respuestas y los sinónimos
# vienen de la base de datos (motor/memoria.py). base_conocimiento.py es solo la
# semilla con que se cargó esa base y con la que corren las pruebas sin red.
#
# Tres decisiones vienen de medir. La primera versión acertaba 47 % con frases que
# no había visto y mandaba «formulario 22» a la respuesta del F29 con mucha seguridad:
#
#   · SINÓNIMOS del negocio, y F22 y F29 quedan como términos distintos.
#   · TIPO DE PREGUNTA: «¿qué es?», «¿cuándo?» y «¿cuánto?» sobre lo mismo son
#     respuestas distintas.
#   · ANTE LA DUDA PREGUNTA: si dos entradas quedan empatadas, muestra las dos. Una
#     repregunta se corrige sola; un dato legal equivocado dicho con seguridad, no.
#
# Toda respuesta sale con su fuente, y si la cifra ya caducó avisa antes de darla.
# =============================================================================
from __future__ import annotations

import math
import re
from dataclasses import dataclass
from datetime import date
from functools import lru_cache

from motor.clasificador import normalizar

SIMILITUD_MINIMA = 0.40     # bajo esto, la base no tiene la respuesta
MARGEN_DUDA = 0.05          # dos entradas así de cerca: se pregunta cuál es
BONO_TIPO = 0.30            # misma clase de pregunta: decide dentro de un mismo tema
TOPE_TEMA = 0.70
CHOQUE = 0.60               # parecido desde el que lo enseñado ya no puede pasar por encima

# Palabras que no distinguen el tema. Las que indican el TIPO de pregunta salen de
# acá porque se miran aparte.
_VACIAS = set("""
a al algo alguna alguno ante como con cual cuales cuando cuanta cuantas cuanto cuantos de del donde el ella en entre es esta
este esto hay la las le les lo los me mi mis muy no o para pero por porque puedo que quien se si sin sobre son su sus te tengo
tiene toca tu un una unas uno unos y ya yo explicame explica explicas significa quiere decir sirve llama dice hago hace hacer
ser va van esa ese eso le como debo necesito quiero puede pueden tener saber dan dar da cada hoy ahora algo mas menos normalmente
""".split())

# ASPECTO · qué se pregunta del tema. No cuenta para buscar el tema: «fecha límite
# del F29» distraía hacia «límite de horas extra». Se usa después, para elegir entre
# las entradas del mismo tema.
_ASPECTO = set("""
plazo plazos fecha fechas limite limites tope topes maximo maximos tasa tasas porcentaje valor valores monto montos cuesta
costo dias dia tiempo demora demorar dura duracion vence vencen vencimiento hasta formula calculo calcula calcular calculan
saco sacar
""".split())

_TIPOS = (
    ("tope", r"\b(tope|maximo|limite para|hasta cuanto|hasta que porcentaje|hay limite)\b"),
    ("consecuencia", r"\b(que pasa|que ocurre|que arriesgo|si no|consecuencia|multa|se me paso)\b"),
    ("plazo", r"\b(plazo|cuando|fecha|limite|hasta (que|cuando)|cuantos? dias|cuanto tiempo|en cuanto|demora|demorar|vence|vencen|dura)\b"),
    ("calculo", r"\b(como (se )?(calcul|saco)|como se calcula|como calculo|como saco|formula|de que forma saco|calculo)\b"),
    ("monto", r"\b(cuanto|cuanta|tasa|porcentaje|valor|precio|costo|cuesta)\b"),
    ("definicion", r"^(que es|que son|que significa|que diferencia|para que|explica|me explicas|a que se|de que trata|en que consiste)|\bque (es|significa|son)\b"),
    ("si_no", r"^(se puede|se pueden|se paga|se pagan|se presume|es obligatorio|hay que|el sabado|las horas|puedes)\b"),
    ("como", r"\b(como|de que forma)\b"),
    ("donde", r"\b(donde|en que (parte|pagina))\b"),
    ("quien", r"\b(quien|quienes|a quienes)\b"),
)
_TIPOS = tuple((n, re.compile(p)) for n, p in _TIPOS)


def tipo_de(texto: str) -> str | None:
    q = normalizar(texto)
    for nombre, patron in _TIPOS:
        if patron.search(q):
            return nombre
    return None


@dataclass(frozen=True)
class Entrada:
    pregunta: str
    formas: tuple[str, ...]
    prueba: str
    respuesta: str
    fuente: str
    caduca: str | None = None
    fuente_nombre: str = ""
    nivel: str = "general"
    verificado: str = "04-11-2026"


def _compilar(sinonimos: list[tuple[str, str]]) -> list[tuple[re.Pattern, str]]:
    """Los sinónimos vienen de la base como texto literal: se escapan, así que nadie
    puede meter una expresión regular. Se aplican en orden, y los seguidos que van al
    mismo término se juntan, con el más largo primero."""
    grupos: list[tuple[list[str], str]] = []
    for origen, destino in sinonimos:
        if grupos and grupos[-1][1] == destino:
            grupos[-1][0].append(origen)
        else:
            grupos.append(([origen], destino))
    salida = []
    for origenes, destino in grupos:
        alternativas = "|".join(re.escape(o) for o in sorted(origenes, key=len, reverse=True))
        salida.append((re.compile(rf"(?<!\w)(?:{alternativas})(?!\w)"), destino))
    return salida


class Base:
    """Una base de conocimiento ya lista para buscar. Se arma una vez por versión."""

    def __init__(self, entradas: list[Entrada], sinonimos: list[tuple[str, str]]):
        self.entradas = entradas
        self._sinonimos = _compilar(sinonimos)
        self._cache = None
        self._por_frase: dict[str, Entrada] = {}
        for e in entradas:
            for f in (e.pregunta, *e.formas):
                self._por_frase.setdefault(normalizar(f), e)

    @classmethod
    def desde_api(cls, datos: dict) -> "Base":
        entradas = [Entrada(
            pregunta=e["pregunta"], formas=tuple(e.get("formas") or ()), prueba=e.get("prueba") or "",
            respuesta=e["respuesta"], fuente=e.get("fuente") or "", fuente_nombre=e.get("fuente") or "",
            caduca=e.get("caducaEl"), nivel=e.get("nivel") or "general",
            verificado=_fecha_corta(e.get("revisadoAt") or e.get("actualizada")),
        ) for e in datos.get("entradas", [])]
        return cls(entradas, [(s["origen"], s["destino"]) for s in datos.get("sinonimos", [])])

    def terminos(self, texto: str) -> set[str]:
        """Palabras que distinguen el tema: raíz de 6 letras, y pares de palabras."""
        q = normalizar(texto)
        for patron, canonico in self._sinonimos:
            q = patron.sub(canonico, q)
        palabras = [p for p in q.split() if p not in _VACIAS and p not in _ASPECTO]
        raices = [p[:7] if len(p) > 7 else p for p in palabras]
        return set(raices) | {f"{a}_{b}" for a, b in zip(raices, raices[1:])}

    def _indice(self):
        if self._cache is None:
            documentos, frecuencia = [], {}
            for i, e in enumerate(self.entradas):
                for forma in (e.pregunta, *e.formas):
                    t = self.terminos(forma)
                    documentos.append((i, t, tipo_de(forma)))
                    for f in t:
                        frecuencia[f] = frecuencia.get(f, 0) + 1
            n = len(documentos)
            idf = {f: math.log((1 + n) / (1 + d)) + 1 for f, d in frecuencia.items()}
            self._cache = ([(i, _vector(t, idf), tipo) for i, t, tipo in documentos], idf)
        return self._cache

    def _cosenos(self, texto: str):
        vectores, idf = self._indice()
        consulta = _vector(self.terminos(texto), idf)
        for i, v, tipo_doc in vectores:
            coseno = sum(x * v.get(f, 0.0) for f, x in consulta.items())
            if coseno > 0:
                yield i, coseno, tipo_doc

    def buscar(self, texto: str) -> list[tuple[Entrada, float]]:
        """Las entradas más parecidas, de mayor a menor."""
        tipo = tipo_de(texto)
        mejor: dict[int, float] = {}
        for i, coseno, tipo_doc in self._cosenos(texto):
            # Calzar más allá de TOPE_TEMA no suma: con el tema ya claro, decide el
            # aspecto. Si no, «cuánto demora el finiquito» se iba a «¿qué es un finiquito?».
            s = min(coseno, TOPE_TEMA) + (BONO_TIPO if tipo and tipo == tipo_doc else 0.0)
            mejor[i] = max(mejor.get(i, 0.0), s)
        return sorted(((self.entradas[i], s) for i, s in mejor.items()), key=lambda x: -x[1])

    def responder(self, texto: str, hoy: date | None = None) -> str | None:
        """La respuesta con su fuente; una repregunta si hay empate; None si no la tiene."""
        # Dicha tal cual no hay nada que adivinar, y es por donde pasa lo que el equipo
        # corrigió: lo aprendido convierte su frase en la pregunta exacta de la base.
        from motor import memoria   # acá: memoria importa este módulo
        e = self._por_frase.get(normalizar(texto))
        if e is None:
            resultados = self.buscar(texto)
            if not resultados or resultados[0][1] < SIMILITUD_MINIMA:
                return None
            e, puntaje = resultados[0]
            # Cuánto se pareció: entre 0,40 y 0,60 responde cosas que no se preguntaron
            # (07-11-2026: «cómo le explico que el F29 se declara aunque no venda» → la
            # rectificatoria, 0,403). El modo mixto lo usa para pedir otra opinión.
            memoria.anotar(base_similitud=round(puntaje, 4))
            if len(resultados) > 1 and puntaje - resultados[1][1] < MARGEN_DUDA:
                return f"No quiero responderte lo que no es. ¿Preguntas «{e.pregunta}» o «{resultados[1][0].pregunta}»?"
        else:
            memoria.anotar(base_similitud=1.0)
        aviso = ""
        if e.caduca and (hoy or date.today()).isoformat() >= e.caduca:
            aviso = f"Ojo: este dato puede estar desactualizado, lo revisamos por última vez el {e.verificado}. "
        return f"{aviso}{e.respuesta}{cita(e)}"

    def es_de_la_base(self, texto: str) -> bool:
        """¿Está dicha tal cual, o es claramente una pregunta de saber y no de datos?
        «¿Cuándo vence el F29?» se iba a consultar los F29 de la cartera, porque el
        clasificador ve «F29» y piensa en datos. Quien llama descarta antes las que
        traen un período o hablan de lo propio («los F29 de octubre», «mis tareas»)."""
        if normalizar(texto) in self._por_frase:
            return True
        r = self.buscar(texto)
        return bool(r) and r[0][1] >= 0.85 and tipo_de(texto) in ("plazo", "tope", "calculo", "consecuencia", "si_no")

    def choca(self, texto: str) -> bool:
        """¿Esto ya lo responde la base? Si es así, lo enseñado no la reemplaza."""
        if normalizar(texto) in self._por_frase:
            return True
        # Una palabra sola tiene que ser la entrada completa: «sueldo mínimo» choca, pero
        # «la firma» no, por mucho que la base hable de la firma electrónica.
        minimo = 0.95 if len(self.terminos(texto)) == 1 else CHOQUE
        return max((c for _, c, _ in self._cosenos(texto)), default=0.0) >= minimo

    def es_pregunta_exacta(self, texto: str) -> bool:
        return normalizar(texto) in self._por_frase

    def frases_de_entrenamiento(self) -> list[tuple[str, str]]:
        """Para que el clasificador reconozca estas preguntas como «explicar». No
        incluye la frase de prueba: esa mide lo que no vio."""
        salida = []
        for e in self.entradas:
            salida += [(f, "explicar") for f in (e.pregunta, *e.formas)]
        return salida


def _fecha_corta(valor: str | None) -> str:
    return f"{valor[8:10]}-{valor[5:7]}-{valor[:4]}" if valor and len(valor) >= 10 else "la última revisión"


def _vector(t: set[str], idf: dict[str, float]) -> dict[str, float]:
    # Un término que la base nunca vio igual cuenta: si la pregunta habla de algo
    # desconocido, la similitud tiene que bajar.
    v = {f: idf.get(f, 5.0) for f in t}
    norma = math.sqrt(sum(x * x for x in v.values())) or 1.0
    return {f: x / norma for f, x in v.items()}


def cita(e: Entrada) -> str:
    if e.nivel == "sistema":
        return ""
    if e.nivel == "general":
        return "\n(Concepto general.)"
    if e.nivel == "equipo":
        return "\n(Lo definió tu equipo.)"
    return f"\n(Fuente: {e.fuente_nombre}.)"


# ── La semilla: pruebas sin red y carga inicial ──────────────────────────────
@lru_cache(maxsize=1)
def semilla() -> Base:
    from motor.base_conocimiento import FUENTES, PREGUNTAS, SINONIMOS
    entradas = []
    for p in PREGUNTAS:
        nombre, _, nivel = FUENTES[p[4]]
        entradas.append(Entrada(p[0], tuple(p[1]), p[2], p[3], p[4], p[5] if len(p) > 5 else None, nombre, nivel))
    return Base(entradas, list(SINONIMOS))


def __getattr__(nombre: str):
    if nombre == "ENTRADAS":
        return semilla().entradas
    raise AttributeError(nombre)


# ── Lo que usa el resto del motor: la base de quien está preguntando ─────────
def activa() -> Base:
    from motor.memoria import actual
    return actual().base or semilla()


def terminos(texto: str) -> set[str]:
    return activa().terminos(texto)


def buscar(texto: str) -> list[tuple[Entrada, float]]:
    return activa().buscar(texto)


def responder(texto: str, hoy: date | None = None) -> str | None:
    from motor.memoria import actual
    r = activa().responder(texto, hoy)
    return f"{actual().aviso}{r}" if r and actual().aviso else r


def es_de_la_base(texto: str) -> bool:
    return activa().es_de_la_base(texto)


def choca(texto: str) -> bool:
    return activa().choca(texto)


def es_pregunta_exacta(texto: str) -> bool:
    return activa().es_pregunta_exacta(texto)


def frases_de_entrenamiento() -> list[tuple[str, str]]:
    return activa().frases_de_entrenamiento()
