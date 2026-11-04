# =============================================================================
# CLASIFICADOR · el modelo que entrenamos nosotros
# -----------------------------------------------------------------------------
# Regresión logística multiclase escrita a mano, solo con la biblioteca estándar
# (decisión 4 del README: el núcleo no depende de nada). Lee una frase y responde
# qué se está pidiendo, con cuánta seguridad.
#
# POR QUÉ ESTO Y NO UNA RED GRANDE
# VSV tiene cientos de frases de ejemplo, no miles de millones. Con eso una red
# no aprende nada útil; un modelo lineal sobre palabras y pedazos de palabras sí,
# entrena en segundos, corre sin GPU y responde en menos de un milisegundo.
#
# POR QUÉ IMPORTA LA SEGURIDAD
# El motor NO adivina. Si la probabilidad es baja dice que no entendió: decir
# «no te entendí» se corrige solo; responder otra cosa con confianza, no.
# =============================================================================
from __future__ import annotations

import gzip
import json
import math
import random
import re
import unicodedata
from pathlib import Path


def normalizar(texto: str) -> str:
    """Minúsculas y sin tildes: nadie escribe con tildes al apuro."""
    t = unicodedata.normalize("NFD", (texto or "").lower())
    t = "".join(c for c in t if unicodedata.category(c) != "Mn")
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", " ", t)).strip()


# Lo que cambia de una pregunta a otra sin cambiar lo que se pide. Sin esto,
# «f29 de octubre» se clasificaba como liquidaciones porque había visto «octubre»
# en una frase de liquidaciones. La fecha es un filtro, no el tema.
_MASCARAS = (
    (re.compile(r"\b(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b"), "xmes"),
    (re.compile(r"\b(lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b"), "xdia"),
    (re.compile(r"\b(hoy|manana|ayer)\b"), "xcuando"),
    (re.compile(r"\b\d+\b"), "xnum"),
)

# Conceptos del negocio: palabras distintas que apuntan a lo mismo. Con pocos
# ejemplos el modelo no alcanza a aprender que «remuneración» y «sueldo» van
# juntas, y esto se lo dice. Es conocimiento contable, no adivinación.
CONCEPTOS = {
    "deuda": r"\bdebe|\bdeben|debiendo|deuda|deudor|moros|\bmora\b|atrasad|impag|colgad|no ha\w* pagado|cobranza|por emitir",
    "recaudo": r"recaud|\bcobr(amos|aron|ado|o|e)\b|\bentro\b|ha entrado|\bplata\b",
    "emitido": r"emitid|emitimos|emitio|facturamos|facturado|emitieron",
    "factura": r"factura|boleta|\bdte\b|folio|nota de credito|guia de despacho|guias de despacho",
    "recibido": r"recibid|nos llegaron|nos facturaron|factura\w* de (compra|proveedor)",
    "f29": r"\bf ?29\b|\biva\b|formulario 29",
    "previred": r"previred|cotizacion|planilla",
    "rrhh": r"rrhh|recursos humanos|masa salarial|dotacion|finiquito|remuneracion|sueldo",
    "trabajador": r"trabajador|empleado|nomina|personal\b|trabajan",
    "liquidacion": r"liquidacion|\bliquidos?\b",
    "banco": r"\bbanco|bancari|cartola|transferencia|conciliacion|conciliar|\babonos?\b|\bcargos\b|cuenta corriente",
    "caja": r"\bcaja\b|efectivo",
    "balance": r"balance|estado de resultado|utilidad|perdida|ganancia|ganamos|patrimonio|\bactivos y|pasivo",
    "asiento": r"asiento|comprobante|libro diario|glosa",
    "plan_cuentas": r"plan de cuenta|cuentas? contable",
    "libro": r"\blibro de (ventas|compras)|\blibro\b",
    "cuentas_cp": r"cuentas? por (cobrar|pagar)|proveedor|por cobrar de la empresa",
    "usuario": r"\busuario|\broles?\b|administrador|quienes tienen acceso",
    "empresas_admin": r"empresas (sin|activas|incompletas)|cuantas empresas|sin configurar",
    "auditoria": r"quien (emitio|cambio|borro|modifico|elimino|envio|anulo)|que hizo|bitacora|auditoria|historial de cambios",
    "tarea": r"\btareas?\b|\btickets?\b|pendiente|\bpega\b|a cargo|me toca|que tengo que hacer|le falta",
    "reunion": r"reunion|\bagenda|videollamada|\bcita\b|me reuno",
    "crear": r"\bcrea|\bagrega|\basigna|\bencarga|\bponle\b|\bdejale\b|\bhazme\b|\babre\b|\banotame\b|\brecuerdame\b|nueva tarea",
    "agendar": r"\bagenda(me|mos|r)?\b|coordina|programa|\bfija\b|\bponme\b",
    "ficha": r"\bficha\b|\bnota\b",
    "aprender": r"\baprend|\brecuerda\b|memoriza|ensenar|ten en cuenta|toma nota|de ahora en adelante|me refiero|hablame",
    "olvidar": r"\bolvid|ya no recuerdes|deja de recordar|lo que te ensene",
    "catalogo": r"\bplan(es)?\b|\bprecios?\b|\btramos?\b|servicios|catalogo|\bcuesta\b|\bvale\b|\bofre",
    "prospecto": r"prospecto|contacto|\bpersona\b|quien es\b",
    "empresa_nombre": r"cuanto le cobr|esta al dia|que plan|rut\b|\bspa\b|\bltda\b|la empresa \w+|el cliente \w+|busca (la empresa|el cliente)",
    "redactar": r"\bredact|\bescrib|borrador|\bcorreo\b|\bmensaje\b|\bwhatsapp\b|\bwsp\b",
    "explicar": r"^que es\b|que significa|\bexplica|como funciona|^como se\b|como hago|para que sirve|que diferencia|que tasa|cuando vence \w+ \w+ normalmente|^cuando se paga",
    "bloqueado": r"\bborra\b|\belimina\b|^paga\b|\banula\b|\bmodifica\b|\bcambia\b|\bactualiza\b|\btransfiere\b|\bdeclara\b|\benvia\b|\bmanda\b|\bsube\b|\bemite\b|^factura\b|\bmarca como\b|dale de baja|registra el pago",
    "futuro": r"proyeccion|predice|adivina|\bva a\b|vamos a|estimacion|futur|proximo ano|facturaremos|venderemos|\bestara\b|otro mes",
    "ajeno": r"clima|partido|capital de|dolar|chiste|restaurant|competencia|otra firma|acciones|hijos|donde vive",
    "kpi": r"margen|\bkpis?\b|indicador|ventas netas|reporte",
    "dashboard": r"dashboard|resumen de la empresa|como va la empresa|como esta la empresa|ingresos y gastos|ingreso y gasto",
    "panorama": r"como va el negocio|como vamos|como andamos|panorama|embudo|conversion|\bmeta\b|cuantos clientes|cuantos prospectos|cuantas tareas|total de tareas",
    "capacidad": r"que puedes|en que me ayudas|para que sirves|que sabes|puedo preguntar|quien eres|que eres|como funcionas|^ayuda$|como me puedes",
}
_CONCEPTOS = {k: re.compile(v) for k, v in CONCEPTOS.items()}


def rasgos(texto: str) -> list[str]:
    """Palabras, raíces, pares de palabras, pedazos de palabra y conceptos. Los
    pedazos son los que aguantan los errores de tipeo y las conjugaciones
    («cobramos», «cobraron», «cobrado» comparten «cobra»)."""
    normal = normalizar(texto)
    salida = {"<sesgo>"} | {f"k:{k}" for k, r in _CONCEPTOS.items() if r.search(normal)}
    for patron, mascara in _MASCARAS:
        normal = patron.sub(mascara, normal)
    palabras = normal.split()
    for i, p in enumerate(palabras):
        salida.add(f"p:{p}")
        if len(p) > 4:
            salida.add(f"r:{p[:5]}")
        if i + 1 < len(palabras):
            salida.add(f"b:{p}_{palabras[i + 1]}")
        marcada = f"^{p}$"
        for j in range(len(marcada) - 3):
            salida.add(f"c:{marcada[j:j + 4]}")
    return sorted(salida)


class Clasificador:
    def __init__(self, pesos: dict[str, dict[str, float]] | None = None, clases: list[str] | None = None,
                 idf: dict[str, float] | None = None):
        self.pesos = pesos or {}          # rasgo → {clase: peso}
        self.clases = clases or []
        self.idf = idf or {}              # qué tan raro es cada rasgo: «f29» pesa más que «de»

    def _vector(self, texto: str) -> list[tuple[str, float]]:
        v = [(r, self.idf[r]) for r in rasgos(texto) if r in self.idf]
        norma = math.sqrt(sum(x * x for _, x in v)) or 1.0
        return [(r, x / norma) for r, x in v]

    def probabilidades(self, texto: str, permitidas: set[str] | None = None) -> list[tuple[str, float]]:
        """De mayor a menor. `permitidas` deja afuera lo que este contexto no ofrece."""
        clases = [c for c in self.clases if permitidas is None or c in permitidas]
        puntaje = dict.fromkeys(clases, 0.0)
        for r, x in self._vector(texto):
            for c, w in self.pesos.get(r, {}).items():
                if c in puntaje:
                    puntaje[c] += w * x
        tope = max(puntaje.values(), default=0.0)
        exp = {c: math.exp(v - tope) for c, v in puntaje.items()}
        total = sum(exp.values()) or 1.0
        return sorted(((c, v / total) for c, v in exp.items()), key=lambda x: -x[1])

    def entrenar(self, ejemplos: list[tuple[str, str]], epocas: int = 10, tasa: float = 1.0,
                 l2: float = 0.0005, semilla: int = 7) -> None:
        """Descenso de gradiente con AdaGrad. La semilla fija hace que entrenar
        dos veces dé el mismo modelo: sin eso, un cambio en el benchmark no se
        podría atribuir a nada. El L2 evita la seguridad falsa: sin él decía 100 %
        también cuando se equivocaba, y el umbral no servía de nada."""
        self.clases = sorted({c for _, c in ejemplos})
        self.pesos = {}
        apariciones: dict[str, int] = {}
        for t, _ in ejemplos:
            for r in rasgos(t):
                apariciones[r] = apariciones.get(r, 0) + 1
        n = len(ejemplos)
        self.idf = {r: math.log((1 + n) / (1 + a)) + 1 for r, a in apariciones.items()}
        datos = [(self._vector(t), c) for t, c in ejemplos]
        acumulado: dict[tuple[str, str], float] = {}
        azar = random.Random(semilla)
        for _ in range(epocas):
            azar.shuffle(datos)
            for vector, correcta in datos:
                puntaje = dict.fromkeys(self.clases, 0.0)
                for r, x in vector:
                    for c, w in self.pesos.get(r, {}).items():
                        puntaje[c] += w * x
                tope = max(puntaje.values())
                exp = {c: math.exp(v - tope) for c, v in puntaje.items()}
                total = sum(exp.values())
                for c in self.clases:
                    # Se ignoran las clases que ya casi no aportan error: es lo
                    # que hace viable entrenar en Python puro.
                    gradiente = (1.0 if c == correcta else 0.0) - exp[c] / total
                    if abs(gradiente) < 2e-3:
                        continue
                    for r, x in vector:
                        fila = self.pesos.setdefault(r, {})
                        anterior = fila.get(c, 0.0)
                        g = gradiente * x - l2 * anterior
                        clave = (r, c)
                        acumulado[clave] = acumulado.get(clave, 0.0) + g * g
                        fila[c] = anterior + tasa * g / math.sqrt(acumulado[clave] + 1e-8)

    def _a_json(self) -> str:
        # Se redondea y se poda: 3 decimales bastan y el archivo queda chico.
        pesos = {r: {c: round(w, 3) for c, w in f.items() if abs(w) >= 0.02} for r, f in self.pesos.items()}
        return json.dumps({"clases": self.clases, "idf": {r: round(v, 3) for r, v in self.idf.items()},
                           "pesos": {r: f for r, f in pesos.items() if f}},
                          ensure_ascii=False, separators=(",", ":"), sort_keys=True)

    def guardar(self, ruta: Path) -> None:
        ruta.write_text(self._a_json(), encoding="utf-8")

    def a_bytes(self) -> bytes:
        """Lo que se guarda en ia_modelo. Sin fecha adentro: el mismo modelo da siempre
        los mismos bytes y la misma huella."""
        return gzip.compress(self._a_json().encode("utf-8"), compresslevel=9, mtime=0)

    @classmethod
    def desde_bytes(cls, crudo: bytes) -> "Clasificador":
        datos = json.loads(gzip.decompress(crudo).decode("utf-8"))
        return cls(pesos=datos["pesos"], clases=datos["clases"], idf=datos["idf"])

    @classmethod
    def cargar(cls, ruta: Path) -> "Clasificador":
        datos = json.loads(ruta.read_text(encoding="utf-8"))
        return cls(pesos=datos["pesos"], clases=datos["clases"], idf=datos["idf"])
