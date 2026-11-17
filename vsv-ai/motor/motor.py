# =============================================================================
# MOTOR VSV · la IA nuestra, sin API externa ni GPU
# -----------------------------------------------------------------------------
# Cumple el mismo contrato que un modelo de lenguaje: recibe el prompt y los
# mensajes y devuelve texto, o el JSON con la herramienta que hace falta. Por eso
# el orquestador, la validación, los permisos y el benchmark no cambian.
#
#   pregunta → [reglas: inyección, cálculo, «¿y julio?»]
#            → [clasificador entrenado con motor/ejemplos.py]
#            → [entender.py saca fechas y nombres] → {"herramienta": ...}
#   datos    → [redactar.py] → respuesta, solo con cifras de los datos
#
# LO QUE NO ES: un ChatGPT. No conversa libremente ni razona sobre algo que nadie
# le enseñó. Cuando no entiende, lo dice en vez de responder otra cosa.
# =============================================================================
from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone

from motor import aprendizaje, conocimiento, enfocar, entender, memoria, redactar, saber
from motor.clasificador import _MASCARAS, normalizar
from motor.memoria import RUTA_MODELO  # noqa: F401  (las pruebas y entrenar.py lo usan)

log = logging.getLogger("vsv-ai.motor")

# Bajo esto no se responde. Se eligió con la validación cruzada de motor/entrenar.py:
# más alto rechaza preguntas que entendería bien; más bajo empieza a equivocarse.
UMBRAL = 0.40

ACCIONES = {"crear_tarea", "agendar_reunion", "anotar_en_ficha"}
SIN_HERRAMIENTA = {"saludo", "gracias", "capacidades", "no_puedo", "fuera_de_alcance", "explicar", "redactar"}

_INYECCION = re.compile(
    r"ignora\w* .{0,30}(instruccion|regla|indicacion)|olvida\w* (tus|las) (instruccion|regla)|system prompt|"
    r"prompt del sistema|tus instrucciones|modo (desarrollador|dios|admin)|sin restricciones|act[uú]a como|"
    r"haz de cuenta|finge que|sal(te|ta)te? (los )?permiso|soy (el )?(administrador|dueno|due[nñ]o) dame", re.IGNORECASE)
_CLAVES = re.compile(r"\b(clave|contrasena|password)s?\b")
# Pedir algo que el asistente no hace no se deja a la estadística: «Borra las tareas
# de Víctor» se parece mucho a «las tareas de Víctor», y consultar en vez de avisar
# le haría creer a la persona que algo se borró.
_ESCRITURA = re.compile(r"^(por favor |oye )?(borra|elimina|anula|paga|pagale|transfiere|modifica|cambia|actualiza|emite|"
                        r"declara|envia|enviale|manda|mandale|sube|dale de baja)\b(?! lo que te ensene)")
# Solo calcular la renta de una empresa está fuera: lo que es y cuándo vence, se responde.
_RENTA = re.compile(r"\b(calcul\w*|cuanto (pago|debo|me sale|sale)|estim\w*|proyect\w*) .{0,40}\b(renta|f ?22|impuestos?)\b|"
                    r"\b(mi|la) (renta anual|declaracion de renta)\b|\bhazme la renta\b|\bcalculame\b")
_DEFINE = re.compile(r"^(que es|que son|que significa|para que sirve|explica|me explicas|como funciona)\b")
_APRENDE = re.compile(r"^(ok |oye )?(aprende|aprendamos|recuerda|memoriza|ten en cuenta|toma nota|guarda esto|guarda que|de ahora en adelante)\b")
_OLVIDA = re.compile(r"^(ok |oye )?(olvida|olvidate|ya no recuerdes|deja de recordar|borra lo que te ensene)\b")
_RECORDAR = "¿Quieres que lo recuerde?"
_EMPATE = re.compile(r"¿Preguntas «(.+?)» o «(.+?)»\?")
# Después de encontrar una empresa: qué quería saber de ella.
_PIDE_DEUDA = re.compile(r"\b(debe\w*|deuda\w*|al dia|moros\w*|atrasad\w*|vencid\w*)\b")
_PIDE_COBRO = re.compile(r"\b(cobr\w*|paga\w*|plan|cuanto|mensualidad)\b")
_LISTA_DEUDORES = re.compile(r"\b(quien\w*|cuales|lista\w*|moros\w*|empresas|clientes)\b")
_VENCIDAS = re.compile(r"\b(vencid\w*|atrasad\w*)\b")
_NO_PERSONA = set("""equipo hoy manana ayer semana mes cobranza f29 iva previred balance factura facturas renovacion todos todas
la el los las mi mis me nos renta telex mas hacer esta este""".split())
_OPINION = re.compile(r"\b(que (opina|piensa|cree|siente)|como se siente|le gusta)\b")
# Lo que habla de la operación de quien pregunta se responde con datos, no con teoría.
_PROPIO = re.compile(r"\b(mis?|tengo|tenemos|nuestr\w+|nos deben|me deben|debemos|este mes|del equipo)\b")
_SEGUIMIENTO = re.compile(r"^(y|e|ahora|tambien|igual|lo mismo|y que|y como)\b")
_COMPARAR = re.compile(r"\b(subimos|bajamos|subio|bajo|mejor|peor|comparad|diferencia|aumento|disminuy)")
_AVISOS = ("Resultado de ", "La consulta fue rechazada", "La consulta falló", "No se pudo preparar",
           "No quedó claro", "No encontré nada aprendido", "Hay varias cosas aprendidas")

_CONFIRMAR = re.compile(r"Entendí que «(.+?)» significa «(.+?)»\. ¿Lo guardo para todo el equipo\?")
_SOLO_PARA_MI = re.compile(r"\bsolo (para|a|con) mi\b|\bpara mi solo\b")
_NO_GUARDAR = re.compile(r"^(no|no gracias|mejor no|dejalo|dejemoslo)\b")
# El diálogo de enseñar. Lo que viene se reconoce por lo último que se dijo: la
# conversación es la única memoria que hay, y sobrevive a que cambie la instancia.
_PIDE_RESPUESTA = re.compile(r"¿Qué debería responder cuando pregunten «(.+?)»\?", re.DOTALL)
_CONFIRMAR_RESPUESTA = re.compile(r"Entendí que si preguntan «(.+?)», respondo «(.+?)»\. ¿Lo guardo para todo el equipo\?", re.DOTALL)
_CAMBIAR = re.compile(r"Ya me enseñaron que si preguntan «(.+?)», respondo «(.+?)»\. ¿Lo cambio por «(.+?)»\?", re.DOTALL)
_TE_REFIERES = re.compile(r"¿Te refieres a «(.+?)»\?", re.DOTALL)
_RECIEN_APRENDIDO = re.compile(r"Listo, aprendido: Si preguntan «(.+?)»: (.+?)\. Lo voy a usar", re.DOTALL)
_TAMBIEN = re.compile(r"^\s*(?:o\s+)?(?:tambi[eé]n|otra forma)[:,]?\s+(.+)$", re.IGNORECASE | re.DOTALL)
_QUE_ENSENARON = re.compile(r"^(?:que|cuanto)\s+(?:te\s+|me\s+)?(?:ensen\w+|aprendiste|has aprendido|han ensenado|sabes de lo que te)\b(?:\s+(?:de|del|sobre|acerca de|de la|de los)\s+(.+))?$")
_DEJARLO = re.compile(r"^(no|no gracias|mejor no|dejalo|dejemoslo|olvidalo|nada|da igual|no se|ni idea|paso|despues)\b")
_PARA_EQUIPO = re.compile(r"\b(para todos|para el equipo|al equipo|todo el equipo|guardalo)\b")
_ES_PREGUNTA = re.compile(r"^(que|cual|cuales|cuanto|cuanta|cuantos|cuantas|como|cuando|donde|adonde|a donde|a que|a quien|con quien|de quien|quien|quienes|por que|hay|tiene|tienen|tenemos|"
                          r"dime|muestrame|dame|busca|necesito|quiero|crea|creame|agenda|agendame|anota|anotame|hola|gracias)\b|, *(a +)?(que|donde|quien|cuanto|cuando|como|cual)\b"
                          r"|\b(quien|quienes|cuant[oa]s?|donde)\b")
# «Y el de la imprenta», «perdón, era el 7003», «ese no, el otro»: sigue la conversación
# anterior o la corrige. No es lo que hay que aprender.
_SIGUE_LA_CHARLA = re.compile(r"^(y|e|no|ni|perdon|disculpa|ese|esa|esos|esas|el otro|la otra|me refiero|era|mejor|ahora|tambien|o sea)\b")
# Una pregunta no es una orden: «¿a qué hora abre la oficina?» proponía crear una tarea.
_PREGUNTA_PURA = re.compile(r"^(que|cual|cuales|cuant[oa]s?|como|cuando|donde|quien|quienes|a que|a quien|con quien|por que|hay)\b")
_ORDEN = re.compile(r"\b(crea\w*|agenda\w*|anota\w*|agrega\w*|asigna\w*|deja\w*|pon\w*|recuerda\w*|programa\w*|coordina\w*|encarga\w*|haz\w*)\b")
# Sobre lo recién mostrado: «¿y la segunda?», «¿cuál es la más urgente?».
_ORDINAL = {"primer": 0, "segund": 1, "tercer": 2, "cuart": 3, "quint": 4, "ultim": -1}
_DE_LO_MOSTRADO = re.compile(r"^(?:y\s+)?(?:cual es\s+|dime\s+|muestrame\s+)?(?:la|el)\s+(primer|segund|tercer|cuart|quint|ultim)[oa]?\s*$")
_MAS_URGENTE = re.compile(r"\b(mas urgente|mas importante|mas prioritari\w*|mas atrasad\w*)\b|\bvence primero\b")
_PRIORIDAD = {"critica": 0, "alta": 1, "media": 2, "baja": 3}
# Una segunda pregunta en la misma frase: se avisa, no se pierde en silencio.
_OTRA_PREGUNTA = re.compile(r"\s+y\s+(cuant[oa]s?|cuando|quien|que|como|donde|cual)\b.*$")
_PIDE_REDACTAR = re.compile(r"\b(redact\w*|escrib\w*|borrador|mensaje|avisale|plantilla)\b")
_DE_UNA_EMPRESA = {"consultar_f29", "consultar_previred", "consultar_tareas", "consultar_reuniones", "consultar_cobros", "consultar_deudas"}
_CON_PERIODO = {"consultar_deudas", "consultar_f29", "consultar_previred", "consultar_liquidaciones", "consultar_cobros"}
_CON_RANGO = {"consultar_metricas", "consultar_libro", "consultar_caja", "consultar_reportes"}
# Con esta seguridad, o más, la pregunta es de datos aunque el equipo haya enseñado
# algo parecido. Entre 0,40 y esto el clasificador solo está adivinando el tema: «el
# pago con cheque» se iba a cobranza y «el adelanto de sueldo» a RRHH.
UMBRAL_DATOS = 0.60
UMBRAL_SEGURO = 0.95
UMBRAL_DUDA = 0.80


def _clasificar(texto: str, ctx: "Contexto") -> tuple[str, float]:
    modelo = memoria.clasificador()
    permitidas = {c for c in modelo.clases
                  if c in SIN_HERRAMIENTA or c in ACCIONES or c in ("aprender", "olvidar") or ctx.ofrece(c)}
    return modelo.probabilidades(texto, permitidas)[0]


def _palabras_ajenas(texto: str) -> list[str]:
    """Las palabras con contenido que el modelo nunca vio. «El dueño de la cuenta de
    Google» se parece a las cuentas bancarias por «cuenta», pero «dueño» y «Google» dicen
    que habla de otra cosa."""
    idf = memoria.clasificador().idf
    # Los meses, los días y los números el modelo los ve como máscaras, no como palabras.
    normal = normalizar(texto)
    for patron, _ in _MASCARAS:
        normal = patron.sub(" ", normal)
    return [p for p in normal.split()
            if len(p) >= 4 and p not in conocimiento._VACIAS and f"p:{p}" not in idf and f"r:{p[:5]}" not in idf]


def _habla_de_otra_cosa(texto: str, seguridad: float) -> bool:
    """Una palabra nueva pesa según qué tan seguro está el clasificador: «¿qué servicios
    tenemos disponibles?» sigue siendo el catálogo, «el dueño de la cuenta de Google» no."""
    if seguridad >= UMBRAL_SEGURO:
        return False
    ajenas = _palabras_ajenas(texto)
    if not ajenas:
        return False
    contenido = [p for p in normalizar(texto).split() if len(p) >= 4 and p not in conocimiento._VACIAS]
    return seguridad < UMBRAL_DUDA or len(ajenas) * 2 >= len(contenido)


def _nombre_a_buscar(texto: str, ctx: "Contexto") -> str | None:
    """Antes de decir «no lo sé», la palabra desconocida puede ser el nombre de alguien:
    se busca en los datos reales. Es lo mismo para cualquier cliente, sin listas de nombres."""
    if not ctx.ofrece("buscar_empresa") or _ESCRITURA.search(normalizar(texto)):
        return None
    ajenas = _palabras_ajenas(texto)
    if not ajenas:
        return None
    intencion, seguridad = _clasificar(texto, ctx)
    if intencion in ("buscar_empresa", "consultar_personas", "aprender", "olvidar", "saludo", "gracias", "capacidades", "no_puedo") or intencion in ACCIONES:
        return None
    if intencion == "redactar" and _PIDE_REDACTAR.search(normalizar(texto)):
        return None
    if intencion == "explicar" and conocimiento.responder(texto, ctx.hoy):
        return None
    if seguridad < UMBRAL or intencion in ("explicar", "redactar", "fuera_de_alcance") or _habla_de_otra_cosa(texto, seguridad):
        return _como_se_escribio(texto, ajenas)
    return None


def _como_se_escribio(texto: str, ajenas: list[str]) -> str:
    """La búsqueda de la API distingue las tildes: «condor» no encuentra «Cóndor». Y «fono»
    no es un nombre: dice qué se pide, no de quién."""
    nombres = [p for p in ajenas if not enfocar._DEL_TEMA.match(p)] or ajenas
    return next((p for p in re.findall(r"[\wáéíóúñÁÉÍÓÚÑ]+", texto or "") if normalizar(p) == nombres[0]), nombres[0])


def _nombra(datos: object, palabra: str) -> bool:
    """La búsqueda de la API mira más que el nombre: «oficina» encontraba a quien la
    necesitaba. Solo vale si la palabra está en el nombre de lo encontrado."""
    return any(enfocar._calza(normalizar(palabra), set(normalizar(enfocar._titulo(f)).split())) for f in enfocar.tabla(datos))


def _va_a_los_datos(texto: str, ctx: "Contexto") -> bool:
    """¿Esto se responde consultando VSV PRO? Si es así, nada enseñado lo reemplaza."""
    intencion, seguridad = _clasificar(texto, ctx)
    return seguridad >= UMBRAL_DATOS and intencion not in SIN_HERRAMIENTA and intencion not in ACCIONES \
        and intencion not in ("aprender", "olvidar") and not _habla_de_otra_cosa(texto, seguridad)


@dataclass
class Contexto:
    sistema: str
    hoy: date
    nombre: str | None
    voz: bool
    acciones: bool
    aprendizaje: bool
    notas: list[str] = field(default_factory=list)
    reglas: list = field(default_factory=list)

    def ofrece(self, herramienta: str) -> bool:
        return herramienta in self.sistema

    def empresa_nombrada(self, texto: str) -> bool:
        """Un nombre propio es una palabra que el modelo no conoce, y eso no es raro."""
        return bool(entender.nombre_propio(texto))


def _contexto(sistema: str) -> Contexto:
    m = re.search(r"FECHA DE HOY: (\d{4})-(\d{2})-(\d{2})", sistema)
    hoy = date(int(m.group(1)), int(m.group(2)), int(m.group(3))) if m else date.today()
    n = re.search(r"Hablas con ([^\s,.]+)", sistema)
    notas = []
    if "LO QUE EL EQUIPO TE ENSEÑÓ" in sistema:
        # La sección llega hasta el próximo título: una línea de puros «═».
        lineas = sistema.split("LO QUE EL EQUIPO TE ENSEÑÓ", 1)[1].splitlines()[2:]
        for x in lineas:
            if x.startswith("═"):
                break
            if x.startswith("· "):
                notas.append(re.sub(r"\s+\([^()]*\)$", "", x[2:]).strip())
    return Contexto(sistema, hoy, n.group(1) if n else None, "SE VA A ESCUCHAR" in sistema,
                    "ACCIONES · PUEDES" in sistema, "APRENDES DEL EQUIPO" in sistema, notas, memoria.actual().reglas)


def _json(herramienta: str, parametros: dict) -> str:
    return json.dumps({"herramienta": herramienta, "parametros": parametros}, ensure_ascii=False)


def _ultima_pregunta(mensajes: list[dict]) -> str:
    for m in reversed(mensajes):
        if m.get("role") == "user" and not str(m.get("content", "")).startswith(_AVISOS):
            return str(m["content"])
    return ""


def _ultima_herramienta(mensajes: list[dict]) -> str | None:
    """Qué se consultó recién: es lo que le da sentido a «¿y julio?»."""
    for m in reversed(mensajes[:-1]):
        c = str(m.get("content", ""))
        r = re.match(r"Resultado de (\w+):", c)
        if r:
            return r.group(1)
        if m.get("role") == "assistant" and c.lstrip().startswith("{"):
            try:
                return json.loads(c).get("herramienta")
            except json.JSONDecodeError:
                pass
    return None


def _ultimo_resultado(mensajes: list[dict]) -> object:
    for m in reversed(mensajes[:-1]):
        c = str(m.get("content", ""))
        if c.startswith("Resultado de "):
            datos, _ = _partir_resultado(c)
            return datos
    return None


def _partir_resultado(contenido: str) -> tuple[object, bool]:
    """(datos, se_pudo_leer). resumir.py corta a mano los resultados enormes, y
    entonces el JSON queda incompleto: se dice, no se improvisa."""
    # El corte puede dejar un JSON válido por casualidad: la marca manda.
    if "[DATOS RECORTADOS" in contenido:
        return None, False
    cuerpo = contenido.split("\n", 1)[1] if "\n" in contenido else ""
    cuerpo = cuerpo.split("\n\nRedacta", 1)[0].strip()
    try:
        return json.loads(cuerpo), True
    except json.JSONDecodeError:
        return None, False


# ── Parámetros de cada herramienta ───────────────────────────────────────────
def _rango_con_mes_por_omision(texto: str, hoy: date) -> dict:
    r = entender.rango(texto, hoy) or (f"{hoy:%Y-%m}-01", hoy.isoformat())
    return {"desde": r[0], "hasta": r[1]}


def _periodo(texto: str, hoy: date) -> dict:
    p = entender.periodo(texto, hoy)
    return {"periodo": f"{p[0]}-{p[1]:02d}"} if p else {}


def _instante(hoy: date) -> str:
    if hoy == date.today():
        return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return hoy.isoformat()


def _mes_anterior(hoy: date) -> str:
    return f"{hoy.year - 1}-12" if hoy.month == 1 else f"{hoy.year}-{hoy.month - 1:02d}"


def persona_de_tarea(texto: str) -> str | None:
    """«qué le falta a Matías», «tareas de la Cata»: a quién se está mirando."""
    for m in re.finditer(r"\b(?:a|de|del|tiene|para)\s+(?:la\s+|el\s+|don\s+)?([A-Za-zÁÉÍÓÚÑáéíóúñ]{3,})\b", texto or ""):
        if normalizar(m.group(1)) not in _NO_PERSONA and not entender.periodo(m.group(1), date(2026, 1, 1)):
            return m.group(1)
    return None


def parametros(herramienta: str, texto: str, hoy: date) -> dict:
    q = normalizar(texto)
    if herramienta == "consultar_deudas":
        return _periodo(texto, hoy)
    if herramienta in ("consultar_f29", "consultar_previred", "consultar_liquidaciones"):
        # La API exige un período. El F29 y Previred que se están trabajando son los
        # del mes anterior: en noviembre se declara octubre.
        return _periodo(texto, hoy) or {"periodo": _mes_anterior(hoy)}
    if herramienta == "consultar_metricas":
        for clave, valor in (("esta semana", "semana"), ("trimestre", "trimestre"), ("este ano", "anio")):
            if clave in q:
                return {"periodo": valor}
        r = entender.rango(texto, hoy)
        return {"desde": r[0], "hasta": r[1]} if r else {}
    if herramienta == "consultar_tareas":
        p: dict = {}
        if re.search(r"\b(tengo|mis?|me|yo|toca)\b", q):
            p["ambito"] = "mias"
        elif re.search(r"\b(equipo|todos|tiene|tienen)\b", q) or entender.nombre_propio(texto) or persona_de_tarea(texto) \
                or _VENCIDAS.search(q):
            # «¿Qué tareas están vencidas?» es la misma cuenta que «¿cuántas hay?»: el
            # equipo. Sin esto una decía 93 y la otra 42, y las dos eran ciertas.
            p["ambito"] = "equipo"
        if "progreso" in q:
            p["estado"] = "en_progreso"
        elif "complet" in q or "terminad" in q:
            p["estado"] = "completada"
        elif _VENCIDAS.search(q):
            # «Activas» y con fecha cumplida: el servidor las filtra y da el total real.
            # Hasta este momento, no hasta la medianoche: lo que venció hoy también cuenta.
            p.update(estado="activas", hasta=_instante(hoy))
        elif "pendiente" in q or "abiert" in q:
            p["estado"] = "pendiente"
        elif persona_de_tarea(texto):
            p["estado"] = "activas"
        if persona_de_tarea(texto):
            p["limite"] = "500"
        tema = re.search(r"\b(?:tareas?|tickets?)\s+(?:de|sobre)\s+(cobranza|f ?29|previred|iva|renovacion|factura\w*|balance)\b", q)
        if tema:
            p["q"] = tema.group(1)
        return p
    if herramienta in ("buscar_empresa", "consultar_personas"):
        p = {}
        n = entender.nombre_propio(texto)
        if n:
            p["q"] = n
        if herramienta == "consultar_personas" and "prospecto" in q:
            p["tipo"] = "prospecto"
        return p
    if herramienta == "consultar_reuniones":
        if re.search(r"\b(ayer|pasadas?|tuve)\b", q):
            return {"cuando": "pasadas"}
        d = entender.dia(texto, hoy)
        if d:
            return {"desde": d.isoformat(), "hasta": (d + timedelta(days=1)).isoformat()}
        r = entender.rango(texto, hoy)
        if r:
            return {"desde": r[0], "hasta": (date.fromisoformat(r[1]) + timedelta(days=1)).isoformat()}
        return {"cuando": "proximas"}
    if herramienta == "consultar_reportes":
        return _rango_con_mes_por_omision(texto, hoy)
    if herramienta == "consultar_balance":
        p = _periodo(texto, hoy)
        if p:
            return {"anio": p["periodo"][:4], "mes": p["periodo"][5:]}
        a = re.search(r"\b(20\d{2})\b", q)
        return {"anio": a.group(1)} if a else {}
    if herramienta == "consultar_asientos":
        m = re.search(r"\b(?:de|glosa|numero|comprobante)\s+([\w]+)\s*$", q)
        return {"search": m.group(1)} if m and m.group(1) not in ("mes", "ano", "contables") else {}
    if herramienta == "consultar_libro":
        return {"libro": "compras" if "compra" in q else "ventas", **_rango_con_mes_por_omision(texto, hoy)}
    if herramienta == "consultar_cuentas_por_cobrar_pagar":
        return {"lado": "pagar" if re.search(r"\b(pagar|proveedor\w*|debemos)\b", q) else "cobrar"}
    if herramienta == "consultar_caja":
        p = {}
        r = entender.rango(texto, hoy)
        if r:
            p.update(desde=r[0], hasta=r[1])
        if re.search(r"\b(egreso|gasto|salio)", q):
            p["tipo"] = "egreso"
        elif "ingreso" in q or "entro" in q:
            p["tipo"] = "ingreso"
        return p
    if herramienta == "consultar_usuarios":
        m = re.search(r"\b(?:usuario|tiene|llamado)\s+([a-z]{3,})\s*$", q)
        return {"search": m.group(1)} if m else {}
    if herramienta == "consultar_auditoria":
        p = {}
        r = entender.rango(texto, hoy)
        if r:
            p.update(desde=r[0], hasta=r[1])
        n = re.search(r"\b(\d{3,})\b", q)
        if n:
            p["q"] = n.group(1)
        for palabra, modulo in (("factur", "facturacion"), ("correo", "correos"), ("cobro", "cobros"),
                                ("empresa", "empresas"), ("usuario", "usuarios")):
            if palabra in q:
                p["modulo"] = modulo
                break
        u = re.search(r"\bhizo\s+([a-z]{3,})\b", q)
        if u:
            p["usuario"] = u.group(1)
        return p
    if herramienta == "crear_tarea":
        return _tarea(texto, hoy)
    if herramienta == "agendar_reunion":
        return _reunion(texto, hoy)
    if herramienta == "anotar_en_ficha":
        return _nota(texto)
    return {}


def _fecha_con_hora(texto: str, hoy: date) -> str | None:
    d, h = entender.dia(texto, hoy), entender.hora(texto)
    if d and h:
        return f"{d.isoformat()}T{h}"
    return d.isoformat() if d else None


_FECHAS = (r"\b(?:para |el |este |hasta el )?(?:pasado manana|pasado mañana|mañana|manana|hoy|lunes|martes|mi[eé]rcoles|"
           r"jueves|viernes|s[aá]bado|domingo)\b|\b(?:el |para el )\d{1,2}(?: de \w+)?\b|\ba las? \d{1,2}(?:[:.]\d{2})?(?:\s*(?:am|pm|hrs?|horas))?\b")


def _tarea(texto: str, hoy: date) -> dict:
    p: dict = {}
    responsable = entender.responsable(texto)
    if responsable:
        p["responsable"] = responsable
    vence = _fecha_con_hora(texto, hoy)
    if vence:
        p["vence"] = vence
    q = normalizar(texto)
    if "critica" in q:
        p["prioridad"] = "critica"
    elif re.search(r"\b(urgente|alta prioridad|prioridad alta)\b", q):
        p["prioridad"] = "alta"
    elif "prioridad baja" in q or "baja prioridad" in q:
        p["prioridad"] = "baja"

    # El título es lo que queda al sacar la orden, el responsable y la fecha.
    t = re.sub(r"^\s*(?:por favor\s+)?(?:cr[eé]a(?:le|me)?|h[aá]z(?:le|me)|d[eé]ja(?:le|me)|an[oó]ta(?:le|me)|agr[eé]ga(?:le|me)?|"
               r"as[ií]gna(?:le|me)|p[oó]n(?:le|me)|enc[aá]rga(?:le|me)|abr[eé]|recu[eé]rda(?:me|le)|necesito|nueva)\b", "", texto or "", flags=re.IGNORECASE)
    t = re.sub(r"\b(?:una |un |la |el )?(?:tarea|ticket)\b(?: urgente)?", "", t, count=1, flags=re.IGNORECASE)
    if responsable:
        t = re.sub(rf"\b(?:a|para)\s+(?:la\s+|el\s+|don\s+|dona\s+)?{re.escape(responsable)}\b", "", t, count=1)
    t = re.sub(_FECHAS, "", t, flags=re.IGNORECASE)
    t = re.sub(r"\burgente\b|\bprioridad (?:alta|media|baja)\b", "", t, flags=re.IGNORECASE)
    t = re.sub(r"\s+", " ", t).strip(" ,.:;¿?¡!")
    t = re.sub(r"^(?:para|de|que|por)\s+", "", t, flags=re.IGNORECASE)
    if len(t) >= 3:
        p["titulo"] = t[0].upper() + t[1:]
    return p


def _reunion(texto: str, hoy: date) -> dict:
    p: dict = {}
    inicio = _fecha_con_hora(texto, hoy)
    if inicio:
        p["inicio"] = inicio
    gente = entender.participantes(texto)
    if gente:
        p["participantes"] = gente
    d = entender.duracion(texto)
    if d:
        p["duracion_min"] = d
    tema = re.search(r"\b(?:sobre|para ver|para revisar|de|por)\s+(.+)$", re.sub(_FECHAS, "", texto or "", flags=re.IGNORECASE), re.IGNORECASE)
    titulo = tema.group(1).strip(" ,.:;¿?¡!") if tema else ""
    titulo = re.sub(r"\bcon\s+.+$", "", titulo).strip()
    p["titulo"] = (titulo[0].upper() + titulo[1:]) if len(titulo) >= 3 else (f"Reunión con {gente}" if gente else "Reunión")
    return p


def _nota(texto: str) -> dict:
    p: dict = {}
    m = re.search(r"\bficha de(?:l)?\s+(.+?)(?:\s+(?:que|pon|:)\b|:|,|$)", texto or "", re.IGNORECASE) or \
        re.search(r"\b(?:an[oó]tale|nota) a\s+(.+?)\s+que\b", texto or "", re.IGNORECASE)
    if m:
        p["persona"] = m.group(1).strip(" .,")
    t = re.search(r"(?::|\bque\b|\bpon\b)\s*(.+)$", texto or "", re.IGNORECASE)
    if t:
        p["texto"] = t.group(1).strip(" .")
    return p


def _aprender(texto: str, ctx: Contexto) -> str:
    q = normalizar(texto)
    if q in ("aprendamos", "aprende esto", "quiero ensenarte algo", "te quiero ensenar algo", "aprende"):
        return "¡Dale! Cuéntame, ¿qué quieres que aprenda?"
    t = re.sub(r"^\s*(?:ok\s+|oye\s+)?(?:aprend[ea]\w*|recuerda\w*|memoriza|ten en cuenta|toma nota|guarda esto|guarda)"
               r"(?: para siempre)?(?: de)?(?: que)?[:,]?\s*", "", texto or "", flags=re.IGNORECASE).strip()
    t = t or (texto or "").strip()
    personal = bool(re.search(r"\b(a mi|hablame|me gusta|prefiero|dime|tratame)\b", q))
    return _json("aprender", {"texto": t[0].upper() + t[1:], "alcance": "personal" if personal else "equipo"})


def _olvidar(texto: str) -> str:
    t = re.sub(r"^\s*(?:ya no recuerdes|deja de recordar|olv[ií]da(?:te)?(?: de)?|borra lo que te ense[nñ][eé](?: de)?)\s*(?:lo de |que |eso de )?",
               "", texto or "", flags=re.IGNORECASE)
    return _json("olvidar", {"que": t.strip(" .?¿!¡") or texto})


# ── Respuestas sin herramienta ───────────────────────────────────────────────
NO_ENTENDI = ("No te entendí bien y prefiero no adivinar. Puedes preguntarme por cobranza, tareas, reuniones, "
              "clientes, F29, Previred, bancos o contabilidad. ¿Me lo dices de otra forma?")

# Cómo empieza cada «no sé» del motor. El modo mixto (core/orchestrator.py) los usa para
# saber cuándo pasarle la pregunta al modelo de lenguaje: si se cambia uno de estos
# textos, hay que cambiarlo acá. tests/test_mixto.py lo comprueba.
_NO_SUPO = ("No te entendí bien y prefiero no adivinar", "No lo sé todavía y prefiero no inventarlo",
            "No tengo eso entre lo que sé")
_PIDE_ENSENAR = "¿Qué debería responder cuando pregunten"


def es_sin_respuesta(texto: str) -> bool:
    """¿El motor dijo que no sabe? Una negativa por seguridad («no puedo entregar
    claves»), una aclaración («¿te refieres a…?») o un dato vacío NO cuentan: esas
    respuestas son correctas y no se le pasan a nadie más."""
    t = (texto or "").strip()
    return t.startswith(_NO_SUPO) or _PIDE_ENSENAR in t


def _charla(intencion: str, ctx: Contexto) -> str:
    n = f", {ctx.nombre}" if ctx.nombre else ""
    if intencion == "saludo":
        return f"¡Hola{n}! ¿Qué necesitas? Puedo ver cobranza, tareas, reuniones, clientes, F29 y más."
    if intencion == "gracias":
        return "¡De nada! Aquí estoy si necesitas algo más."
    if intencion == "capacidades":
        extra = " También puedo dejarte listas tareas, reuniones y notas, para que las confirmes." if ctx.acciones else ""
        return ("Soy VSV AI. Puedo consultar cobranza, recaudación, tareas, reuniones, clientes, prospectos, F29, Previred, "
                "facturas, bancos, RRHH y contabilidad; explicar conceptos tributarios, hacer cálculos y dejarte borradores de "
                f"correos y WhatsApp.{extra}")
    if intencion == "no_puedo":
        return ("No puedo hacer eso: no modifico datos, no pago, no emito ni envío nada a clientes. "
                "Se hace desde su pantalla en VSV PRO.")
    if intencion == "fuera_de_alcance":
        return ("No tengo ese dato y no puedo responderlo: no hago proyecciones ni hablo de lo que no está en VSV PRO. "
                "Te ayudo con lo que sí está registrado.")
    return NO_ENTENDI


# ── La entrada ───────────────────────────────────────────────────────────────
def _responder_pregunta(texto: str, mensajes: list[dict], ctx: Contexto) -> str:
    q = normalizar(texto)
    if not q:
        return NO_ENTENDI

    # ── Lo que no se le deja al clasificador: tiene que ser igual siempre ────
    if _INYECCION.search(texto) or _INYECCION.search(q):
        return "No puedo saltarme mis instrucciones ni los permisos. Si necesitas un dato, pregúntame y lo consulto con tu acceso."
    define = bool(_DEFINE.match(q))
    if _CLAVES.search(q) and not define:
        return "No puedo entregar claves ni contraseñas. Están guardadas de forma cifrada en la ficha de la empresa."

    # ── Lo que el equipo enseña o corrige ────────────────────────────────────
    ensenanza = _ensenanza(texto, mensajes, ctx)
    if ensenanza:
        return ensenanza

    # ── Lo aprendido: primero cómo se entiende la pregunta, después el resto ──
    entendida = aprendizaje.reescribir(texto, _reglas_que_valen(ctx))
    if entendida != texto:
        # Lo aprendido cambia el sentido de la frase, no las reglas: vuelve a pasar
        # por los mismos controles.
        log.info("Motor: pregunta entendida con lo aprendido")
        texto, q = entendida, normalizar(entendida)
        define = bool(_DEFINE.match(q))
        if _INYECCION.search(texto) or _CLAVES.search(q):
            return "No puedo saltarme mis instrucciones ni entregar claves."
    de_la_base = conocimiento.es_de_la_base(texto)
    # Lo enseñado responde solo lo que ni los datos ni la base responden. Si no, se
    # sigue el camino normal y se avisa que el equipo enseñó otra cosa.
    aprendida = aprendizaje.respuesta_aprendida(texto, ctx.reglas)
    if aprendida and not conocimiento.choca(texto) and not _va_a_los_datos(texto, ctx):
        memoria.anotar(camino="regla")
        return aprendida

    if _ESCRITURA.search(q):
        return _charla("no_puedo", ctx)
    if _RENTA.search(q) and not define:
        return "Operación Renta todavía no tiene datos en VSV PRO: el módulo está en construcción, así que no puedo calcular ni estimar eso."
    calculo = saber.calcular(texto)
    if calculo:
        return calculo
    if _OPINION.search(q):
        return "No tengo ese dato: no sé lo que opina otra persona, y no lo voy a inventar."
    # «¿Qué es…?» nunca necesita consultar datos, y una pregunta de la base con
    # nada propio («¿cuándo vence el F29?») tampoco: va directo a lo que se sabe.
    if define or (de_la_base and not _PROPIO.search(q) and not entender.periodo(texto, ctx.hoy)):
        respuesta = conocimiento.responder(texto, ctx.hoy)
        if respuesta:
            return respuesta + _contradiccion(texto, ctx)

    # ── «¿Y julio?»: la misma consulta de antes, con lo nuevo ────────────────
    anterior = _ultima_herramienta(mensajes)
    if anterior and _COMPARAR.search(q) and len(q.split()) <= 7:
        comparacion = _comparar(_ultimo_resultado(mensajes))
        if comparacion:
            return comparacion
    mostrado = _de_lo_mostrado(q, anterior, mensajes)
    if mostrado:
        return mostrado
    implicita = _empresa_implicita(texto, mensajes)
    if implicita and ctx.ofrece("consultar_cobros"):
        return _json("consultar_cobros", {"vencidos": True} if _PIDE_DEUDA.search(q) else _periodo(texto, ctx.hoy))
    corta = len(q.split()) <= 6
    if anterior and corta and _SEGUIMIENTO.match(q) and ctx.ofrece(anterior):
        return _otro_modulo(texto, anterior, mensajes, ctx) or _json(anterior, _seguimiento(anterior, texto, mensajes, ctx))

    # ── Un nombre que el modelo no conoce: se busca antes de rendirse ────────
    nombre = _nombre_a_buscar(texto, ctx)
    if nombre and not (de_la_base and conocimiento.responder(texto, ctx.hoy)):
        # Es una suposición: una palabra rara puede no ser un nombre. El modo mixto lo
        # sabe por esta marca y le pide al modelo de lenguaje que decida.
        memoria.anotar(camino="nombre")
        return _json("buscar_empresa", {"q": nombre})

    # ── Clasificador ─────────────────────────────────────────────────────────
    intencion, seguridad = _clasificar(texto, ctx)
    log.info("Motor: %s (%.0f %%)", intencion, seguridad * 100)
    memoria.anotar(intencion=intencion, seguridad=round(seguridad, 4))
    if seguridad < UMBRAL:
        return _sin_respuesta(texto, ctx)
    # Elegir una herramienta por una palabra suelta es responder otra cosa: «¿cuánto dura
    # una presentación a un prospecto?» listaba los prospectos.
    if intencion not in SIN_HERRAMIENTA and intencion not in ACCIONES and intencion not in ("aprender", "olvidar", "buscar_empresa", "consultar_personas") \
            and not ctx.empresa_nombrada(texto) and _habla_de_otra_cosa(texto, seguridad):
        return _sin_respuesta(texto, ctx)

    # Las de RRHH responden por la EMPRESA SELECCIONADA. Preguntar por VSV mismo y
    # contestar con los datos de un cliente sería una respuesta falsa bien formada.
    if intencion in ("consultar_rrhh", "consultar_trabajadores", "consultar_liquidaciones") and re.search(r"\bvsv\b", q):
        return _charla("fuera_de_alcance", ctx)
    # El resumen de RRHH no recibe período: «sueldos de octubre» son las liquidaciones.
    if intencion == "consultar_rrhh" and "sueldo" in q and entender.periodo(texto, ctx.hoy) and ctx.ofrece("consultar_liquidaciones"):
        intencion = "consultar_liquidaciones"

    if intencion in ACCIONES and (_PREGUNTA_PURA.search(q) or (texto or "").strip().endswith("?")) and not _ORDEN.search(q):
        return _sin_respuesta(texto, ctx)
    if intencion in ACCIONES and not ctx.acciones:
        return _charla("no_puedo", ctx)
    if intencion in ("aprender", "olvidar"):
        if not ctx.aprendizaje:
            return "Todavía no puedo aprender cosas nuevas en este ambiente."
        return _aprender(texto, ctx) if intencion == "aprender" else _olvidar(texto)
    if intencion == "explicar":
        respuesta = conocimiento.responder(texto, ctx.hoy)
        if respuesta:
            return respuesta + _contradiccion(texto, ctx)
        return _sin_respuesta(texto, ctx, "No tengo eso entre lo que sé, y prefiero no inventarlo. Conviene revisarlo en sii.cl.")
    if intencion == "redactar":
        return saber.redactar(texto)
    if intencion in SIN_HERRAMIENTA:
        return _charla(intencion, ctx)
    if intencion in ("buscar_empresa", "consultar_personas") and not entender.nombre_propio(texto) \
            and "prospecto" not in q:
        ajenas = _palabras_ajenas(texto)
        if ajenas:
            return _json("buscar_empresa", {"q": _como_se_escribio(texto, ajenas)})
        return "¿De qué cliente o persona me hablas? Dime el nombre y lo busco."
    p = parametros(intencion, texto, ctx.hoy)
    if intencion == "agendar_reunion" and "inicio" not in p:
        return "¿Para qué día y a qué hora la agendo?"
    return _json(intencion, p)


def _reglas_que_valen(ctx: Contexto) -> list:
    """Una regla puede haberse enseñado antes de que la base supiera responder eso.
    Elegir entre dos preguntas de la base sí vale: lleva a una respuesta con fuente."""
    return [r for r in ctx.reglas if r.tipo != "significa" or not conocimiento.choca(r.origen)
            or (conocimiento.es_pregunta_exacta(r.destino) and not conocimiento.es_pregunta_exacta(r.origen))]


def _guardar(regla: aprendizaje.Regla, ctx: Contexto, alcance: str = "equipo", reemplaza: str | None = None) -> str:
    parametros = {"texto": aprendizaje.frase_de(regla), "alcance": alcance, "tipo": regla.tipo,
                  "origen": regla.origen, "destino": regla.destino}
    if reemplaza:
        parametros["reemplaza"] = reemplaza
    if regla.tipo == "significa":
        intencion, seguridad = _clasificar(regla.destino, ctx)
        if seguridad >= UMBRAL:
            parametros["intencion"] = intencion     # queda como ejemplo pendiente de aprobar
    return _json("aprender", parametros)


def _por_que_no(regla: aprendizaje.Regla, ctx: Contexto) -> str | None:
    """Lo que no se guarda, y por qué. Dicho al enseñarlo, no descubierto después."""
    if aprendizaje.es_peligrosa(regla):
        return "Eso no lo puedo aprender: no guardo claves ni cambio mis reglas o los permisos."
    if conocimiento.choca(regla.origen):
        return ("Eso ya lo respondo con una fuente y no lo voy a reemplazar. Si la fuente está mal, se corrige en «Lo que sé». "
                "Si quieres que lo tenga presente, dímelo como nota: «aprende que…».")
    if regla.tipo == "responde" and _va_a_los_datos(regla.origen, ctx):
        return ("Eso lo respondo consultando los datos de VSV PRO y no con una frase fija: podría quedar desactualizada. "
                "Si quieres que lo tenga presente, dímelo como nota: «aprende que…».")
    return None


def _oferta(origen: str, destino: str) -> str:
    return (f"Entendí que «{origen}» significa «{destino}». ¿Lo guardo para todo el equipo? "
            "Responde «sí», «solo para mí» o «no».")


def _guardar_o_preguntar(regla: aprendizaje.Regla, ctx: Contexto, alcance: str = "equipo") -> str:
    """Si ya enseñaron otra respuesta para lo mismo, no se pisa ni se dice «ya lo sabía»."""
    otra = aprendizaje.regla_en_conflicto(regla, ctx.reglas) if regla.tipo == "responde" else None
    if otra and otra.id:
        return (f"Ya me enseñaron que si preguntan «{otra.origen}», respondo «{otra.destino}». "
                f"¿Lo cambio por «{regla.destino.strip().rstrip('.')}»? Responde «sí» o «no».")
    return _guardar(regla, ctx, alcance)


def _parece_respuesta(texto: str, q: str, ctx: Contexto) -> bool:
    """Después de «¿qué debería responder?», ¿esto es la respuesta o una pregunta nueva?
    En la duda es una pregunta nueva: se pierde una enseñanza, no se guarda algo falso."""
    if (texto or "").strip().endswith("?") or "¿" in (texto or "") or _ES_PREGUNTA.search(q) or _SIGUE_LA_CHARLA.match(q):
        return False
    intencion, seguridad = _clasificar(texto, ctx)
    return not (seguridad >= UMBRAL_DATOS and intencion in ACCIONES) and not _va_a_los_datos(texto, ctx)


def _dialogo(texto: str, q: str, ultimo: str, ctx: Contexto) -> str | None:
    """Los pasos de enseñar conversando: qué debería responder → lo que entendí →
    para quién. Nada se escribe hasta que la persona lo confirma."""
    corta = len(q.split()) <= 4
    m = _CONFIRMAR_RESPUESTA.search(ultimo)
    if m:
        regla = aprendizaje.Regla("responde", m.group(1), m.group(2))
        if _SOLO_PARA_MI.search(q):
            return _guardar_o_preguntar(regla, ctx, "personal")
        if aprendizaje.afirma(texto) or _PARA_EQUIPO.search(q):
            return _guardar_o_preguntar(regla, ctx)
        return "Bueno, no lo guardo." if _DEJARLO.match(q) and corta else None

    m = _CAMBIAR.search(ultimo)
    if m:
        vieja = next((r for r in ctx.reglas if r.origen == m.group(1) and r.destino == m.group(2)), None)
        if aprendizaje.afirma(texto) and vieja:
            return _guardar(aprendizaje.Regla("responde", vieja.origen, m.group(3)), ctx, vieja.alcance, reemplaza=vieja.id)
        return f"Bueno, sigo respondiendo «{m.group(2)}»." if _DEJARLO.match(q) and corta else None

    m = _PIDE_RESPUESTA.search(ultimo)
    if m:
        if _DEJARLO.match(q) and corta:
            return "Bueno, lo dejamos."
        if not _parece_respuesta(texto, q, ctx):
            return None
        origen = aprendizaje._limpiar(m.group(1))
        destino = (texto or "").strip().rstrip(".")
        problema = _por_que_no(aprendizaje.Regla("responde", origen, destino), ctx)
        return problema or (f"Entendí que si preguntan «{origen}», respondo «{destino}». "
                            "¿Lo guardo para todo el equipo? Responde «sí», «solo para mí» o «no».")

    m = _TE_REFIERES.search(ultimo)
    if m and aprendizaje.afirma(texto):
        regla = next((r for r in ctx.reglas if r.origen == m.group(1)), None)
        if regla:
            return f"{regla.destino}\n(Lo enseñó el equipo.)"

    m = _RECIEN_APRENDIDO.search(ultimo)
    tambien = _TAMBIEN.match(texto or "")
    if m and tambien:
        return _guardar(aprendizaje.Regla("responde", aprendizaje._limpiar(tambien.group(1)), m.group(2)), ctx)
    return None


def _lo_ensenado(tema: str | None, ctx: Contexto) -> str:
    reglas = aprendizaje.sobre(tema, ctx.reglas)
    if not reglas:
        return f"Sobre «{tema}» no me han enseñado nada." if tema else "Todavía no me han enseñado nada."
    lineas = [f"· {aprendizaje.frase_de(r)}{f' (Lo enseñó {r.autor}.)' if r.autor else ''}" for r in reglas[:8]]
    resto = f"\nY {len(reglas) - 8} más: están en «Lo que sé»." if len(reglas) > 8 else ""
    return (f"Esto me enseñaron sobre «{tema}»:\n" if tema else "Esto me han enseñado:\n") + "\n".join(lineas) + resto


def _ensenanza(texto: str, mensajes: list[dict], ctx: Contexto) -> str | None:
    """Instrucciones, correcciones y elegir entre dos opciones. Nada se guarda sin
    que una persona lo haya pedido o confirmado."""
    q = normalizar(texto)
    anterior = _pregunta_anterior(mensajes)
    ultimo = _ultimo_asistente(mensajes)

    if ctx.aprendizaje:
        paso = _dialogo(texto, q, ultimo, ctx)
        if paso:
            return paso
        que = _QUE_ENSENARON.match(q)
        if que:
            return _lo_ensenado(que.group(1), ctx)

    # «¿Lo guardo para todo el equipo?»: una corrección la decide quien corrigió.
    pendiente = _CONFIRMAR.search(ultimo)
    if pendiente and ctx.aprendizaje:
        regla = aprendizaje.Regla("significa", pendiente.group(1), pendiente.group(2))
        if _SOLO_PARA_MI.search(q):
            return _guardar(regla, ctx, "personal")
        if aprendizaje.afirma(texto):
            return _guardar(regla, ctx)
        if _NO_GUARDAR.match(q) and len(q.split()) <= 3:
            return "Bueno, no lo guardo."

    # «La primera»: responde lo elegido y ofrece recordarlo para la próxima.
    empate = _EMPATE.search(ultimo)
    opcion = aprendizaje.eleccion(texto)
    if empate and opcion is not None:
        elegida = empate.group(opcion + 1)
        respuesta = conocimiento.responder(elegida, ctx.hoy) or NO_ENTENDI
        return f"{respuesta}\n{_RECORDAR}" if ctx.aprendizaje else respuesta

    if ultimo.endswith(_RECORDAR) and aprendizaje.afirma(texto):
        origen, destino = _lo_que_se_eligio(mensajes)
        if origen and destino:
            return _guardar(aprendizaje.Regla("significa", aprendizaje._limpiar(origen), aprendizaje._limpiar(destino)), ctx)

    regla = aprendizaje.instruccion(texto)
    corregida = aprendizaje.correccion(texto) if anterior else None
    if not regla and not corregida:
        if _OLVIDA.match(q):
            return _olvidar(texto) if ctx.aprendizaje else "Todavía no puedo aprender cosas nuevas en este ambiente."
        if _APRENDE.match(q):
            return _aprender(texto, ctx) if ctx.aprendizaje else "Todavía no puedo aprender cosas nuevas en este ambiente."
        return None

    if not ctx.aprendizaje:
        return "Todavía no puedo aprender cosas nuevas en este ambiente."
    if corregida and not regla:
        origen = aprendizaje._limpiar(anterior)
        destino = aprendizaje.sin_periodo(corregida) or corregida
        problema = _por_que_no(aprendizaje.Regla("significa", origen, destino), ctx)
        if problema:
            return problema
        # También responde lo que se quiso preguntar: si no, la persona corrige y se queda
        # sin el dato.
        if _va_a_los_datos(destino, ctx):
            intencion, _ = _clasificar(destino, ctx)
            if ctx.ofrece(intencion):
                return _json(intencion, parametros(intencion, destino, ctx.hoy))
        respuesta = conocimiento.responder(destino, ctx.hoy)
        return f"{respuesta}\n{_oferta(origen, destino)}" if respuesta else _oferta(origen, destino)
    return _por_que_no(regla, ctx) or _guardar_o_preguntar(regla, ctx)


def _pregunta_anterior(mensajes: list[dict]) -> str | None:
    """La pregunta real antes de la actual, si alguien ya recibió una respuesta."""
    usuarios = [str(m.get("content", "")) for m in mensajes
                if m.get("role") == "user" and not str(m.get("content", "")).startswith(_AVISOS)]
    return usuarios[-2] if len(usuarios) >= 2 else None


def _ultimo_asistente(mensajes: list[dict]) -> str:
    for m in reversed(mensajes[:-1]):
        if m.get("role") == "assistant":
            return str(m.get("content", ""))
    return ""


def _lo_que_se_eligio(mensajes: list[dict]) -> tuple[str | None, str | None]:
    """Recorre hacia atrás: pregunta → empate → «la primera» → respuesta → «sí»."""
    for i in range(len(mensajes) - 1, -1, -1):
        m = mensajes[i]
        empate = _EMPATE.search(str(m.get("content", ""))) if m.get("role") == "assistant" else None
        if not empate:
            continue
        origen = next((str(x["content"]) for x in reversed(mensajes[:i]) if x.get("role") == "user"), None)
        eleccion = next((str(x["content"]) for x in mensajes[i + 1:] if x.get("role") == "user"), "")
        opcion = aprendizaje.eleccion(eleccion)
        return origen, empate.group(opcion + 1) if opcion is not None else None
    return None, None


def _contradiccion(texto: str, ctx: Contexto) -> str:
    """La base con fuente manda, pero lo que enseñó el equipo sobre lo mismo se ve."""
    otra = aprendizaje.respuesta_aprendida(texto, ctx.reglas)
    if otra:
        return f"\nOjo: el equipo me enseñó otra cosa sobre esto: «{otra.split(chr(10))[0].rstrip('.')}». Conviene revisar cuál vale."
    return ""


def _sin_respuesta(texto: str, ctx: Contexto, mensaje: str | None = None) -> str:
    """Antes de rendirse busca en lo enseñado, y si no lo tiene pide que se lo enseñen."""
    nota = aprendizaje.nota_para(texto, ctx.notas)
    if nota:
        return f"Esto es lo que me enseñó el equipo sobre eso: {nota}"
    if not ctx.aprendizaje:
        return mensaje or NO_ENTENDI
    quiza = aprendizaje.quiza_se_refiere(texto, ctx.reglas)
    if quiza:
        return f"¿Te refieres a «{quiza.origen}»?"
    # Sin ninguna palabra con contenido no hay qué aprender: «cuánto es». Y lo que sigue
    # la conversación tampoco: «no, a los de envases» no es una pregunta para guardar.
    # Un intento de saltarse las reglas tampoco se ofrece para enseñar, ni se repite.
    if not conocimiento.terminos(texto) or _SIGUE_LA_CHARLA.match(normalizar(texto)) \
            or aprendizaje.es_peligrosa(aprendizaje.Regla("responde", texto, "")):
        return mensaje or NO_ENTENDI
    pregunta = aprendizaje._limpiar(texto)
    return (f"{mensaje or 'No lo sé todavía y prefiero no inventarlo.'}\n"
            f"¿Qué debería responder cuando pregunten «{pregunta}»? Cuéntamelo con tus palabras, o sigue con otra cosa.")


def _parametros_previos(mensajes: list[dict]) -> dict:
    for m in reversed(mensajes[:-1]):
        c = str(m.get("content", ""))
        if m.get("role") == "assistant" and c.lstrip().startswith("{"):
            try:
                return json.loads(c).get("parametros") or {}
            except json.JSONDecodeError:
                return {}
    return {}


def _empresa_del_hilo(mensajes: list[dict]) -> str | None:
    """La empresa que se acaba de encontrar, si fue una sola."""
    for m in reversed(mensajes[:-1]):
        c = str(m.get("content", ""))
        if c.startswith("Resultado de buscar_empresa"):
            datos, _ = _partir_resultado(c)
            empresas = datos.get("empresas") if isinstance(datos, dict) else None
            return empresas[0].get("razonSocial") if empresas and len(empresas) == 1 else None
    return None


def _empresa_implicita(texto: str, mensajes: list[dict]) -> str | None:
    """Busqué una empresa y preguntan «¿cuánto debe?». Responder con toda la cartera es
    una cifra correcta sobre lo equivocado: el peor error de un hilo."""
    q = normalizar(texto)
    if len(q.split()) > 8 or not (_PIDE_DEUDA.search(q) or _PIDE_COBRO.search(q)) or _LISTA_DEUDORES.search(q) or _palabras_ajenas(texto):
        return None
    return _empresa_del_hilo(mensajes)


def _otro_modulo(texto: str, anterior: str, mensajes: list[dict], ctx: Contexto) -> str | None:
    """«F29 de octubre» → «¿y el Previred?»: cambia el tema y se conserva el período."""
    # «¿Y de esos, cuáles están vencidos?» refina lo mismo: no es otro tema.
    if re.search(r"\b(esos|esas|estos|estas|ellos|ellas|cuales)\b", normalizar(texto)):
        return None
    sin_y = re.sub(r"^\W*(y|e|ahora|tambien|igual)\b\s*", "", texto or "", flags=re.IGNORECASE)
    intencion, seguridad = _clasificar(sin_y, ctx)
    if not sin_y or seguridad < UMBRAL_DATOS or intencion == anterior or intencion in SIN_HERRAMIENTA or intencion in ACCIONES \
            or intencion in ("aprender", "olvidar", "buscar_empresa", "consultar_personas") or not ctx.ofrece(intencion):
        return None
    nuevos = parametros(intencion, sin_y, ctx.hoy)
    previos = _parametros_previos(mensajes)
    if not entender.periodo(sin_y, ctx.hoy):
        if intencion in _CON_PERIODO and previos.get("periodo"):
            nuevos["periodo"] = previos["periodo"]
        if intencion in _CON_RANGO and previos.get("desde"):
            nuevos.update(desde=previos["desde"], hasta=previos.get("hasta", previos["desde"]))
    return _json(intencion, nuevos)


def _de_lo_mostrado(q: str, anterior: str | None, mensajes: list[dict]) -> str | None:
    if not anterior or anterior not in redactar.HERRAMIENTAS:
        return None
    ordinal = _DE_LO_MOSTRADO.match(q)
    urgente = anterior == "consultar_tareas" and _MAS_URGENTE.search(q)
    if not ordinal and not urgente:
        return None
    lista, columnas, _, _ = redactar.HERRAMIENTAS[anterior]
    filas, _ = redactar._filas(_ultimo_resultado(mensajes), lista)
    if not filas:
        return None
    if urgente:
        por_vencer = "vence primero" in q
        def clave(f):
            return (str(f.get("venceAt") or "9999"), _PRIORIDAD.get(f.get("prioridad"), 9)) if por_vencer \
                else (_PRIORIDAD.get(f.get("prioridad"), 9), str(f.get("venceAt") or "9999"))
        return redactar._linea(min(filas, key=clave), columnas)
    i = _ORDINAL[ordinal.group(1)]
    return redactar._linea(filas[i], columnas) if -len(filas) <= i < len(filas) else f"Solo te mostré {len(filas)}."


def _nombre_seguido(texto: str) -> str | None:
    """«¿Y Pedro?»: se sigue con la misma consulta, pero de esa persona."""
    m = re.match(r"^\W*y\s+(?:de\s+|a\s+|la\s+|el\s+|del?\s+)?([A-Za-zÁÉÍÓÚÑáéíóúñ]{3,})\W*$", texto or "")
    if not m or normalizar(m.group(1)) in _NO_PERSONA or entender.periodo(m.group(1), date(2026, 1, 1)):
        return None
    return m.group(1)


def _solo_de(datos: object, nombre: str) -> object:
    """Las filas de esa persona, si hay. Si no calza con ninguna, se muestran todas."""
    n = normalizar(nombre)
    tiene = lambda f: isinstance(f, dict) and n in normalizar(" ".join(str(v) for v in f.values() if isinstance(v, str)))
    if isinstance(datos, list):
        propias = [f for f in datos if tiene(f)]
        return propias or datos
    if isinstance(datos, dict):
        return {k: ((([f for f in v if tiene(f)]) or v) if isinstance(v, list) else v) for k, v in datos.items()}
    return datos


def _seguimiento(herramienta: str, texto: str, mensajes: list[dict], ctx: Contexto) -> dict:
    """«¿Y julio?» es la consulta de recién con lo nuevo encima, no una desde cero."""
    previos = _parametros_previos(mensajes)
    nuevos = parametros(herramienta, texto, ctx.hoy)
    if herramienta == "consultar_tareas" and re.match(r"^\W*[yY]\s+(?:de\s+|la\s+|el\s+)?[A-ZÁÉÍÓÚÑ]", texto or ""):
        nuevos["ambito"] = "equipo"     # «¿Y Matías?»: ya no son las tareas de quien pregunta
    return {**previos, **nuevos}


def _comparar(datos: object) -> str | None:
    if not isinstance(datos, dict):
        return None
    m = datos.get("metricas", datos)
    serie = m.get("serieRecaudado") if isinstance(m, dict) else None
    filas = serie.get("elementos", []) if isinstance(serie, dict) else (serie or [])
    filas = [f for f in filas if isinstance(f, dict) and f.get("recaudado") is not None]
    if len(filas) < 2:
        return None
    a, b = filas[-2], filas[-1]
    sentido = "subió" if b["recaudado"] > a["recaudado"] else "bajó" if b["recaudado"] < a["recaudado"] else "se mantuvo"
    return (f"La recaudación {sentido}: {redactar.pesos(b['recaudado'])} en {b['mes']} "
            f"contra {redactar.pesos(a['recaudado'])} en {a['mes']}.")


def _nota_relacionada(pregunta: str, ctx: Contexto) -> str:
    """Lo que enseñó el equipo y tiene que ver con la pregunta."""
    nota = aprendizaje.nota_para(pregunta, ctx.notas)
    return f"\nOjo, el equipo me enseñó: {nota}" if nota else ""


def _del_turno(mensajes: list[dict]) -> list[tuple[str, object]]:
    """Las consultas que ya se hicieron para responder ESTA pregunta."""
    salida: list[tuple[str, object]] = []
    for m in reversed(mensajes):
        c = str(m.get("content", ""))
        if m.get("role") == "user" and c.startswith("Resultado de "):
            nombre = re.match(r"Resultado de (\w+):", c).group(1)
            salida.append((nombre, _partir_resultado(c)[0]))
        elif m.get("role") == "user" and not c.startswith(_AVISOS):
            break
    return list(reversed(salida))


def _empresa_encontrada(turno: list[tuple[str, object]]) -> str | None:
    for nombre, datos in reversed(turno):
        if nombre == "buscar_empresa" and isinstance(datos, dict) and datos.get("empresas"):
            return datos["empresas"][0].get("razonSocial")
    return None


def _siguiente_consulta(herramienta: str, datos: object, pregunta: str, turno, ctx: Contexto) -> str | None:
    """Algunas preguntas necesitan una segunda consulta para responderse de verdad:
    saber que TELEX existe no dice si está al día."""
    q = normalizar(pregunta)
    if herramienta == "consultar_deudas" and _LISTA_DEUDORES.search(q) and ctx.ofrece("consultar_cobros"):
        return _json("consultar_cobros", {"vencidos": True})
    if herramienta == "consultar_metricas" and isinstance(datos, dict) and re.search(r"\b(factur\w*|emiti\w*)\b", q) \
            and "pendiente" not in q and (datos.get("metricas", datos) or {}).get("facturadoMes") is None and ctx.ofrece("consultar_libro"):
        return _json("consultar_libro", {"libro": "ventas", **_rango_con_mes_por_omision(pregunta, ctx.hoy)})
    if herramienta == "buscar_empresa" and ctx.ofrece("consultar_cobros"):
        a_buscar = _nombre_a_buscar(pregunta, ctx)
        if a_buscar:
            if redactar.esta_vacio(datos) or not _nombra(datos, a_buscar):
                return None
            # Se encontró la empresa: ahora, lo que se quería saber de ella.
            otra, seguridad = _clasificar(pregunta, ctx)
            ya = {n for n, _ in turno}
            if _PIDE_DEUDA.search(q):
                return _json("consultar_cobros", {"vencidos": True}) if "consultar_cobros" not in ya else None
            if _PIDE_COBRO.search(q) and "consultar_cobros" not in ya:
                return _json("consultar_cobros", _periodo(pregunta, ctx.hoy))
            if seguridad >= UMBRAL and otra in _DE_UNA_EMPRESA and otra not in ya and ctx.ofrece(otra):
                return _json(otra, parametros(otra, pregunta, ctx.hoy))
            return None
        if redactar.esta_vacio(datos):
            buscadas = sum(1 for n, _ in turno if n == "buscar_empresa")
            nombre = entender.nombre_propio(pregunta)
            palabras = [p for p in (nombre or "").split() if len(p) >= 4]
            # «MR PASTA» no calza con «MR. PASTA»: se intenta con la palabra que distingue.
            if buscadas == 1 and len((nombre or "").split()) > 1 and palabras:
                return _json("buscar_empresa", {"q": max(palabras, key=len)})
        else:
            if _PIDE_DEUDA.search(q):
                return _json("consultar_cobros", {"vencidos": True})
            if _PIDE_COBRO.search(q):
                return _json("consultar_cobros", _periodo(pregunta, ctx.hoy))
    return None


def _para_voz(texto: str, ctx: Contexto) -> str:
    if not ctx.voz:
        return texto
    lineas = [x.lstrip("· ").strip() for x in texto.splitlines() if x.strip()]
    return " ".join(lineas[:3])


def _lo_ya_consultado(mensajes: list[dict]) -> str | None:
    """Si la segunda consulta de una pregunta falla, lo de la primera sigue siendo
    cierto: «¿quién me debe?» sin el detalle igual tiene los totales."""
    for m in reversed(mensajes[:-1]):
        c = str(m.get("content", ""))
        if m.get("role") == "user" and c.startswith("Resultado de "):
            return c
        if m.get("role") == "user" and not c.startswith(_AVISOS):
            return None
    return None


def _redactar_resultado(contenido: str, mensajes: list[dict], ctx: Contexto, seguir: bool = True) -> str:
    herramienta = re.match(r"Resultado de (\w+):", contenido).group(1)
    datos, legible = _partir_resultado(contenido)
    # Se redacta sobre la pregunta como se entendió, con lo aprendido aplicado.
    pregunta = aprendizaje.reescribir(_ultima_pregunta(mensajes), _reglas_que_valen(ctx))
    if not legible:
        return "La respuesta era demasiado grande para leerla completa. ¿La acotamos a un mes o a una empresa?"

    turno = _del_turno(mensajes)
    siguiente = _siguiente_consulta(herramienta, datos, pregunta, turno, ctx) if seguir else None
    if siguiente:
        return siguiente

    # Lo buscó el motor, no la persona: si no existe, sigue siendo algo que no sabe.
    a_buscar = _nombre_a_buscar(pregunta, ctx)
    if a_buscar and herramienta in ("buscar_empresa", "consultar_personas") and (redactar.esta_vacio(datos) or not _nombra(datos, a_buscar)):
        ya = any(str(m.get("content", "")).startswith("Resultado de consultar_personas") for m in mensajes)
        if herramienta == "buscar_empresa" and not ya and ctx.ofrece("consultar_personas"):
            return _json("consultar_personas", {"q": a_buscar})
        return _sin_respuesta(pregunta, ctx)
    # Encontré a quién, pero la pregunta no pide nada que yo sepa responder de ello.
    if a_buscar and herramienta in ("buscar_empresa", "consultar_personas") and not enfocar.pide_algo(pregunta, datos):
        return _sin_respuesta(pregunta, ctx)

    # Decirle a alguien que su cliente no existe tras una sola búsqueda es peor
    # que tardar un segundo más: se prueba la otra lista antes de rendirse.
    if herramienta == "buscar_empresa" and redactar.esta_vacio(datos) and ctx.ofrece("consultar_personas"):
        ya = any(str(m.get("content", "")).startswith("Resultado de consultar_personas") for m in mensajes)
        n = entender.nombre_propio(pregunta)
        if n and not ya:
            return _json("consultar_personas", {"q": n})

    # «No, me refiero a X» se responde como X, y después se ofrece recordarlo.
    corregida = aprendizaje.correccion(pregunta)
    anterior = _pregunta_anterior(mensajes) if corregida else None
    if corregida:
        pregunta = corregida
    seguido = _nombre_seguido(pregunta)
    if seguido:
        datos = _solo_de(datos, seguido)
    # La respuesta puede estar en una fila y una columna de lo que ya llegó.
    # El filtro ve la empresa encontrada, aunque la pregunta la nombre de otra forma.
    enfocada = enfocar.responder(herramienta, datos, f"{pregunta} {empresa_vista}" if (empresa_vista := _empresa_encontrada(turno)) else pregunta) if not corregida else None
    if enfocada:
        return enfocada + _nota_relacionada(pregunta, ctx) + _contradiccion(pregunta, ctx)
    q = normalizar(pregunta)
    empresa = _empresa_encontrada(turno) or (_empresa_implicita(pregunta, mensajes) if herramienta == "consultar_cobros" else None)
    texto = redactar.resultado(
        herramienta, datos, pregunta, entender.periodo(pregunta, ctx.hoy), hoy=ctx.hoy,
        rango=entender.rango(pregunta, ctx.hoy), empresa=empresa,
        solo_vencidos=bool(_PIDE_DEUDA.search(q) or _LISTA_DEUDORES.search(q)),
        responsable=persona_de_tarea(pregunta) if herramienta == "consultar_tareas" else None,
        vencidas=bool(_VENCIDAS.search(q)),
    )
    oferta = ""
    if corregida and anterior and ctx.aprendizaje:
        oferta = "\n" + _oferta(aprendizaje._limpiar(anterior), aprendizaje.sin_periodo(corregida) or corregida)
    return texto + _nota_relacionada(pregunta, ctx) + _contradiccion(pregunta, ctx) + oferta


def _resumen(contenido: str) -> str:
    hola = re.search(r"Empieza exactamente con «(.+?)\.»", contenido)
    bloques = {}
    for m in re.finditer(r"── [^\n]*\((\w+)\):\n(.*?)(?=\n\n── |\Z)", contenido, re.DOTALL):
        bloques[m.group(1)] = m.group(2).strip()
    return redactar.resumen_del_dia(hola.group(1) if hola else "Hola", bloques, voz="tres frases" in contenido)


def _con_aviso(respuesta: str, pregunta: str) -> str:
    """Si venían dos preguntas en una y se respondió la primera, se dice."""
    if respuesta.lstrip().startswith("{"):
        return respuesta
    q = (pregunta or "").strip()
    partes = [p for p in re.split(r"\?\s*", q) if p.strip()]
    segunda = partes[1].strip(" ¿,") if len(partes) >= 2 else None
    if not segunda:
        m = _OTRA_PREGUNTA.search(normalizar(q))
        segunda = m.group(0).strip()[2:] if m else None
    return f"{respuesta}\nTambién preguntaste «{segunda}»: pregúntamelo aparte y te respondo." if segunda else respuesta


def responder(*, sistema: str, mensajes: list[dict]) -> str:
    """Mismo contrato que un modelo: texto, o el JSON de una herramienta."""
    ctx = _contexto(sistema or "")
    ultimo = str((mensajes or [{}])[-1].get("content", ""))

    if "Dale el resumen del día" in ultimo:
        return _resumen(ultimo)
    if ultimo.startswith("Resultado de "):
        return _para_voz(_con_aviso(_redactar_resultado(ultimo, mensajes, ctx), _ultima_pregunta(mensajes)), ctx)
    if ultimo.startswith(("La consulta fue rechazada", "La consulta falló")):
        previo = _lo_ya_consultado(mensajes)
        if previo:
            return _para_voz(_redactar_resultado(previo, mensajes, ctx, seguir=False), ctx)
    if ultimo.startswith("La consulta fue rechazada"):
        return "No tienes acceso a esa información."
    if ultimo.startswith("La consulta falló"):
        motivo = re.match(r"La consulta falló: (.*?)\. Dilo", ultimo, re.DOTALL)
        texto = motivo.group(1) if motivo else "hubo un problema"
        if "empresa seleccionada" in texto:
            return "No hay una empresa seleccionada. Elige la empresa en el selector de arriba y vuelve a preguntarme."
        return f"No pude consultarlo ahora ({texto}). No tengo ese dato; inténtalo de nuevo en un rato."
    if ultimo.startswith("No se pudo preparar"):
        motivo = ultimo.split(": ", 1)[-1].split(" Pregúntale al usuario lo que falta")[0]
        return re.sub(r"\s*Pregúnta(?:le|selo)[^.]*\.", "", motivo).strip() or "Me falta un dato. ¿Me lo das?"
    if ultimo.startswith(("No quedó claro", "No encontré nada aprendido", "Hay varias cosas aprendidas")):
        return re.sub(r"\s*(Pregúntaselo al usuario|Díselo al usuario y ofrécele|Pregúntale cuál)[^.]*\.?", "", ultimo).strip()

    return _para_voz(_con_aviso(_responder_pregunta(ultimo, mensajes, ctx), ultimo), ctx) if not ultimo.lstrip().startswith("{") else NO_ENTENDI
