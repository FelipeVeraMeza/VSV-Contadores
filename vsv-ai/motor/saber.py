# =============================================================================
# SABER · cálculos y borradores
# -----------------------------------------------------------------------------
# Los conceptos, tasas y plazos viven en base_conocimiento.py, cada uno con su
# fuente. Acá quedan las cuentas con números que da el usuario y las plantillas.
# =============================================================================
from __future__ import annotations

import re

from motor.clasificador import normalizar
from motor.entender import nombre_propio
from motor.redactar import numero, pesos

# ── Cálculos ─────────────────────────────────────────────────────────────────
_NUM = r"\d{1,3}(?:\.\d{3})+|\d+(?:,\d+)?"


def _valor(texto: str, resto: str = "") -> float:
    n = float(texto.replace(".", "").replace(",", ".")) if "." in texto and re.fullmatch(r"\d{1,3}(\.\d{3})+", texto) \
        else float(texto.replace(",", "."))
    r = resto.lower()
    if r.startswith("luca"):
        n *= 1_000
    elif r.startswith("mil") and not r.startswith("millon"):
        n *= 1_000
    elif r.startswith("millon") or r.startswith("palo"):
        n *= 1_000_000
    return n


def _monto(t: str) -> list[float]:
    return [_valor(m.group(1), m.group(2) or "") for m in re.finditer(rf"({_NUM})\s*(lucas?|mil(?:lones|lon)?|palos?)?", t)]


def calcular(pregunta: str) -> str | None:
    """Solo cuentas con números que dio el usuario. Sin números, no es un cálculo."""
    # «F29», «ley 21.133» o «14 D» traen dígitos y no son montos para calcular.
    t = re.sub(r"\bf\s?\d+\b|\bley\s+[\d.]+|\bart\w*\.?\s+\d+|\b14\s?[ad]\b|\b(de )?20\d{2}\b", " ", (pregunta or "").lower().replace("$", ""))
    q = normalizar(pregunta)
    if not re.search(r"\d", t):
        return None
    m = re.search(rf"({_NUM})\s*(?:%|por ciento)\s*(?:de|del)?\s*({_NUM})\s*(lucas?|mil(?:lones|lon)?|palos?)?", t)
    if m:
        pct, base = _valor(m.group(1)), _valor(m.group(2), m.group(3) or "")
        return f"El {numero(pct) if pct == int(pct) else pct} % de {pesos(base)} son {pesos(base * pct / 100)}."
    if re.search(r"\b(calcul|cuanto es|cuanto da|suma|resta)", q) or re.search(r"\biva\b", q) or re.search(r"\bneto\b|\bbruto\b", q):
        montos = _monto(t)
        if "iva" in q or "neto" in q or "bruto" in q:
            # Un monto real tiene al menos tres cifras: «12 meses» no se calcula.
            if not montos or montos[0] < 100:
                return None
            n = montos[0]
            if re.search(r"\b(neto de|sacale el iva|sin iva|quitale el iva)\b", q):
                neto = n / 1.19
                return f"{pesos(n)} con IVA son {pesos(neto)} netos (IVA: {pesos(n - neto)})."
            return f"{pesos(n)} netos: IVA {pesos(n * 0.19)}, total con IVA {pesos(n * 1.19)}."
        op = re.search(rf"({_NUM})\s*(lucas?|mil(?:lones|lon)?|palos?)?\s*([+\-x*/]|mas|menos|por|dividido en)\s*({_NUM})\s*(lucas?|mil(?:lones|lon)?|palos?)?", t)
        if op:
            a, b = _valor(op.group(1), op.group(2) or ""), _valor(op.group(4), op.group(5) or "")
            o = op.group(3)
            if o in ("/", "dividido en") and b == 0:
                return "No se puede dividir por cero."
            r = a + b if o in ("+", "mas") else a - b if o in ("-", "menos") else a * b if o in ("x", "*", "por") else a / b
            return f"Da {numero(r)}."
    return None


# ── Borradores ───────────────────────────────────────────────────────────────
def redactar(pregunta: str) -> str:
    """Un borrador con los huecos marcados: los montos y fechas los pone la persona
    o se piden al sistema. Nunca van inventados en un correo a un cliente."""
    q = normalizar(pregunta)
    quien = nombre_propio(pregunta) or "[cliente]"
    es_wsp = "whatsapp" in q or "wsp" in q or "mensaje" in q
    if any(x in q for x in ("cobr", "pag", "moros", "deud", "recordatorio", "recordar", "vencid")):
        cuerpo = (f"Hola {quien}, te escribimos de VSV porque tenemos pendiente el pago de [factura / período] por [monto]. "
                  "¿Nos confirmas cuándo lo podrías realizar? Si ya pagaste, envíanos el comprobante y lo registramos. Muchas gracias.")
    elif any(x in q for x in ("factura", "document", "cartola", "pedir", "pedirle", "pidiendo")):
        cuerpo = (f"Hola {quien}, para avanzar con tu contabilidad necesitamos [documentos] de [período]. "
                  "¿Nos los puedes enviar antes del [fecha]? Muchas gracias.")
    elif "f29" in q or "iva" in q:
        cuerpo = (f"Hola {quien}, te contamos que el F29 de [período] está listo para pago por [monto] y vence el [fecha]. "
                  "Cualquier duda, nos escribes.")
    elif "bienvenid" in q:
        cuerpo = (f"Hola {quien}, te damos la bienvenida a VSV. Quedamos a cargo de tu contabilidad desde [fecha]. "
                  "Para partir necesitamos [documentos]. Cualquier duda, nos escribes.")
    else:
        cuerpo = f"Hola {quien}, te escribimos de VSV por [motivo]. [Detalle]. Quedamos atentos. Muchas gracias."
    if es_wsp:
        return f"Te dejo un borrador para WhatsApp; completa lo que está entre corchetes:\n\n{cuerpo}"
    return f"Te dejo un borrador de correo; completa lo que está entre corchetes:\n\nAsunto: [asunto]\n\n{cuerpo}\n\nSaludos,\nEquipo VSV"
