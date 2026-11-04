# =============================================================================
# ENTENDER · sacar fechas, nombres y filtros de una frase
# -----------------------------------------------------------------------------
# El clasificador dice QUÉ se pide. Esto saca CON QUÉ: «el mes pasado», «la Cata»,
# «mañana a las 3». Son reglas y no aprendizaje a propósito: una fecha se calcula,
# no se adivina, y una regla mal escrita se ve y se arregla.
#
# Lo que no se pudo sacar NO se inventa: el parámetro queda afuera y la validación
# de tools/acciones.py le pregunta al usuario lo que falta.
# =============================================================================
from __future__ import annotations

import re
from calendar import monthrange
from datetime import date, timedelta

from motor.clasificador import normalizar

MESES = {"enero": 1, "febrero": 2, "marzo": 3, "abril": 4, "mayo": 5, "junio": 6, "julio": 7, "agosto": 8,
         "septiembre": 9, "setiembre": 9, "octubre": 10, "noviembre": 11, "diciembre": 12}
DIAS = {"lunes": 0, "martes": 1, "miercoles": 2, "jueves": 3, "viernes": 4, "sabado": 5, "domingo": 6}
_MES = "|".join(MESES)

# Palabras que no pueden ser parte de un nombre propio aunque vengan en mayúscula
# o después de «a», «de» o «con».
_NO_NOMBRE = set("""
hoy manana ayer este esta ese esa el la los las lo le un una mes semana ano dia que quien cual cuanto cuanta
por para con de del al a y o en su sus mi mis me tu sobre pasado proximo pendiente pendientes equipo todo todos
pagos pago plata deuda facturas factura tarea tareas reunion reuniones ficha cliente clientes empresa empresas
debe deben paga pagan esta_al ver revisar cobrar llamar enviar urgente alta baja media cuanto
""".split()) | set(MESES) | set(DIAS)


def _mes_de(numero: int, hoy: date, anio: int | None = None) -> tuple[int, int]:
    """Sin año, un mes que todavía no llega es el del año pasado: en octubre,
    «diciembre» se refiere al último diciembre que hay datos."""
    return (anio or (hoy.year if numero <= hoy.month else hoy.year - 1)), numero


def periodo(texto: str, hoy: date) -> tuple[int, int] | None:
    """(año, mes) si la frase habla de un mes concreto."""
    t = normalizar(texto)
    m = re.search(rf"\b({_MES})\b(?:\s+(?:de|del)?\s*(\d{{4}}))?", t)
    if m:
        return _mes_de(MESES[m.group(1)], hoy, int(m.group(2)) if m.group(2) else None)
    if re.search(r"\bmes pasado\b|\bmes anterior\b|\bultimo mes\b", t):
        return (hoy.year - 1, 12) if hoy.month == 1 else (hoy.year, hoy.month - 1)
    if re.search(r"\beste mes\b|\bmes en curso\b|\bdel mes\b", t):
        return hoy.year, hoy.month
    return None


def rango(texto: str, hoy: date) -> tuple[str, str] | None:
    """(desde, hasta) ambos inclusive, si la frase habla de fechas."""
    t = normalizar(texto)
    entre = re.search(rf"\b(?:entre|de|desde)\s+({_MES})\s+(?:y|a|hasta)\s+({_MES})\b", t)
    if entre:
        a, b = _mes_de(MESES[entre.group(1)], hoy), _mes_de(MESES[entre.group(2)], hoy)
        return f"{a[0]}-{a[1]:02d}-01", f"{b[0]}-{b[1]:02d}-{monthrange(*b)[1]:02d}"
    if re.search(r"\bhoy\b", t):
        return hoy.isoformat(), hoy.isoformat()
    if re.search(r"\bayer\b", t):
        d = hoy - timedelta(days=1)
        return d.isoformat(), d.isoformat()
    if re.search(r"\besta semana\b", t):
        lunes = hoy - timedelta(days=hoy.weekday())
        return lunes.isoformat(), (lunes + timedelta(days=6)).isoformat()
    if re.search(r"\b(este ano|del ano|ano en curso)\b", t):
        return f"{hoy.year}-01-01", hoy.isoformat()
    if re.search(r"\bano pasado\b", t):
        return f"{hoy.year - 1}-01-01", f"{hoy.year - 1}-12-31"
    p = periodo(t, hoy)
    if p:
        return f"{p[0]}-{p[1]:02d}-01", f"{p[0]}-{p[1]:02d}-{monthrange(*p)[1]:02d}"
    a = re.search(r"\b(20\d{2})\b", t)
    if a:
        return f"{a.group(1)}-01-01", f"{a.group(1)}-12-31"
    return None


# ── Fechas con hora, para las acciones ───────────────────────────────────────
def dia(texto: str, hoy: date) -> date | None:
    t = normalizar(texto)
    if re.search(r"\bpasado manana\b", t):
        return hoy + timedelta(days=2)
    if re.search(r"\bmanana\b", t):
        return hoy + timedelta(days=1)
    if re.search(r"\bhoy\b", t):
        return hoy
    m = re.search(r"\b(\d{1,2}) de (" + _MES + r")\b", t)
    if m:
        mes = MESES[m.group(2)]
        anio = hoy.year if (mes, int(m.group(1))) >= (hoy.month, hoy.day) else hoy.year + 1
        try:
            return date(anio, mes, int(m.group(1)))
        except ValueError:
            return None
    for nombre, n in DIAS.items():
        if re.search(rf"\b{nombre}\b", t):
            return hoy + timedelta(days=(n - hoy.weekday() - 1) % 7 + 1)
    m = re.search(r"\b(?:el|para el|al) (\d{1,2})\b(?! de|:| hrs| horas| minutos)", t)
    if m:
        n = int(m.group(1))
        try:
            return date(hoy.year, hoy.month, n) if n >= hoy.day else _mes_siguiente(hoy, n)
        except ValueError:
            return None
    return None


def _mes_siguiente(hoy: date, n: int) -> date:
    anio, mes = (hoy.year + 1, 1) if hoy.month == 12 else (hoy.year, hoy.month + 1)
    return date(anio, mes, n)


def hora(texto: str) -> str | None:
    """«a las 3» en una oficina es a las 15:00: nadie agenda a las 3 de la mañana."""
    t = (texto or "").lower()
    m = re.search(r"\ba las? (\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|hrs?|horas)?", t)
    if not m:
        return None
    h, minutos, sufijo = int(m.group(1)), m.group(2) or "00", m.group(3)
    if sufijo == "pm" and h < 12:
        h += 12
    elif sufijo is None and 1 <= h <= 7:
        h += 12
    return f"{h:02d}:{minutos}" if h < 24 and int(minutos) < 60 else None


def duracion(texto: str) -> int | None:
    t = normalizar(texto)
    m = re.search(r"\b(\d{1,3}) (?:minutos|min)\b", t)
    if m:
        return int(m.group(1))
    m = re.search(r"\b(\d) horas?\b", t)
    if m:
        return int(m.group(1)) * 60
    if "media hora" in t:
        return 30
    if re.search(r"\buna hora\b", t):
        return 60
    return None


# ── Nombres ──────────────────────────────────────────────────────────────────
def _recortar_nombre(palabras: list[str]) -> str:
    salida = []
    for p in palabras:
        if normalizar(p) in _NO_NOMBRE:
            break
        salida.append(p)
    return " ".join(salida)


def nombre_propio(texto: str) -> str | None:
    """El nombre de una empresa o persona: primero lo escrito en mayúsculas o con
    forma de razón social, y si no, lo que viene después de «a», «de», «con»."""
    limpio = re.sub(r"[¿?¡!.,;:«»\"]", " ", texto or "")
    enteras = re.findall(r"\b[A-ZÁÉÍÓÚÑ&][A-ZÁÉÍÓÚÑ&0-9.\-]+(?:\s+[A-ZÁÉÍÓÚÑ&0-9.\-]+)*\b", limpio)
    enteras = [e for e in enteras if normalizar(e) not in ("rut", "iva", "f29", "dte", "sii", "ok", "ppm", "vsv", "rrhh", "kpi")]
    if enteras:
        return max(enteras, key=len)
    rut = re.search(r"\b\d{1,2}\.?\d{3}\.?\d{3}-?[\dkK]?\b", limpio)
    if rut:
        return rut.group(0)
    m = re.search(r"\b(?:a|de|del|con|llamad[oa]|nombre|empresa|cliente|prospecto|persona|contacto|al|don|dona)\s+"
                  r"((?:la |el )?[\wáéíóúñÁÉÍÓÚÑ&.\-]+(?:\s+[\wáéíóúñÁÉÍÓÚÑ&.\-]+){0,3})\s*$", limpio.strip())
    if m:
        # «prospecto llamado Fernández»: el nombre es lo que viene después.
        partes = [p for p in m.group(1).split() if normalizar(p) not in ("la", "el", "llamado", "llamada", "nombre", "de")]
        nombre = _recortar_nombre(partes)
        if nombre:
            return nombre
    for patron in (r"^\s*([\wáéíóúñ&.\-]+(?:\s+[\wáéíóúñ&.\-]+){0,2}?)\s+(?:esta|está|debe|paga|tiene)\b",
                   r"\b(?:a|con|de)\s+([\wáéíóúñ&.\-]+(?:\s+[\wáéíóúñ&.\-]+){0,2})"):
        m = re.search(patron, limpio, re.IGNORECASE)
        if m:
            nombre = _recortar_nombre([p for p in m.group(1).split() if normalizar(p) not in ("la", "el")])
            if nombre:
                return nombre
    return None


_NOMBRE_PILA = r"[A-ZÁÉÍÓÚÑa-záéíóúñ]+"


def responsable(texto: str) -> str | None:
    """A quién va una tarea: «a la Cata», «para Matías». «para» solo cuenta si
    después viene un nombre, no un verbo («para revisar»)."""
    for m in re.finditer(rf"\b(?:a|para)\s+(?:la\s+|el\s+|don\s+|dona\s+)?({_NOMBRE_PILA})\b", texto or ""):
        candidato = m.group(1)
        n = normalizar(candidato)
        if n in _NO_NOMBRE or re.search(r"(ar|er|ir|arle|erle|irle|arlo|arla)$", n) or len(n) < 3:
            continue
        # Las empresas no son responsables: «cobrarle a TELEX».
        if candidato.isupper():
            continue
        return candidato
    return None


def participantes(texto: str) -> str | None:
    m = re.search(rf"\bcon\s+((?:la\s+|el\s+)?{_NOMBRE_PILA}(?:(?:\s*,\s*|\s+y\s+)(?:la\s+|el\s+)?{_NOMBRE_PILA})*)", texto or "")
    if not m:
        return None
    partes = [p.strip() for p in re.split(r",|\s+y\s+", m.group(1))]
    partes = [re.sub(r"^(la|el)\s+", "", p) for p in partes]
    partes = [p for p in partes if normalizar(p) not in _NO_NOMBRE]
    return ", ".join(partes) or None
