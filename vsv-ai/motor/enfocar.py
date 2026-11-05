# =============================================================================
# ENFOCAR · responder lo que se preguntó con lo que la API ya trajo
# -----------------------------------------------------------------------------
# «¿Qué folio tiene lo de Gas Andino?» traía la lista completa de documentos y la
# mostraba entera. La respuesta estaba en los datos, en una fila y una columna.
#
# Es general a propósito: se queda con las filas que nombran palabras de la pregunta y
# responde la columna pedida. No sabe de ninguna empresa ni de ningún caso, y lo que no
# está en los datos no aparece: solo recorta lo que la API, con los permisos de quien
# pregunta, ya entregó.
# =============================================================================
from __future__ import annotations

import re
from typing import Any

from motor.clasificador import _MASCARAS, normalizar
from motor.conocimiento import _VACIAS
from motor.redactar import ETIQUETAS, HERRAMIENTAS, _campo, _linea, numero, pesos

# Qué columna se está pidiendo. Va de lo específico a lo general.
CAMPOS: tuple[tuple[str, tuple[str, ...], str], ...] = (
    (r"\b(fono|telefono|celular|whatsapp)\b", ("telefonos",), "teléfono"),
    (r"\b(correo|mail|email)\b", ("correos",), "correo"),
    (r"\brubro\b", ("rubro",), "rubro"),
    (r"\b(busca\w*|necesita\w*|necesidad)\b", ("necesidad",), "lo que busca"),
    (r"\bfolio\b", ("folio",), "folio"),
    (r"\bplan\b", ("plan",), "plan"),
    (r"\bprioridad\b", ("prioridad",), "prioridad"),
    (r"\b(dura|duracion)\b", ("duracionMin",), "minutos"),
    (r"\b(link|enlace)\b", ("enlace",), "enlace"),
    (r"\b(codigo)\b", ("codigo",), "código"),
    (r"\b(liquido)\b", ("liquido",), "líquido"),
    (r"\bdescuentos?\b", ("totalDescuentos",), "descuentos"),
    (r"\bhaberes\b", ("totalHaberes",), "haberes"),
    (r"\bcargo\b", ("cargo",), "cargo"),
    (r"\b(vence|vencimiento)\b", ("fechaVencimiento", "venceAt", "vencimiento"), "vence"),
    (r"\b(ejecutiv\w*|la ve|lo ve)\b", ("ejecutivoNombre",), "ejecutivo"),
    (r"\b(responsable|a cargo|quien (lo |la )?(tiene|ve))\b", ("responsableNombre", "responsable_nombre", "ejecutivoNombre"), "responsable"),
    (r"\b(estado|en que va|como va)\b", ("estado",), "estado"),
    (r"\b(activ[oa]s?|inactiv[oa]s?|sigue|baja)\b", ("activo", "estado"), "estado"),
    (r"\b(sald\w*)\b", ("saldo",), "saldo"),
    (r"\b(cuanto|monto|total|paga)\b", ("montoBruto", "total_pagar", "monto_total", "total", "monto", "montoEsperado", "liquido"), "monto"),
)
TITULOS = ("nombreCompleto", "razonSocial", "razon_social", "titulo", "empleado", "nombre", "cuenta", "glosa", "folio")
# Las que no están en HERRAMIENTAS porque tienen su propia redacción.
COLUMNAS = {
    "consultar_cobros": ("razonSocial", "plan", "montoEsperado", "montoBruto", "estado", "fechaVencimiento", "folio"),
    "consultar_f29": ("razon_social", "estado", "vencimiento", "total_pagar", "responsable_nombre"),
    "consultar_previred": ("razon_social", "estado", "vencimiento", "trabajadores", "total_pagar", "responsable_nombre"),
    "consultar_libro": ("nombre", "documentos", "afecto", "iva", "total"),
    "consultar_cuentas_por_cobrar_pagar": ("nombre", "documentos", "saldo", "maxDias"),
    "consultar_catalogo": ("nombre", "precioBase", "periodicidad", "clientesActivos"),
}
FICHA_PERSONA = ("nombreCompleto", "estado", "rubro", "correos", "telefonos", "ejecutivoNombre", "necesidad")
_ETIQUETAS_EXTRA = {"correos": "correo", "telefonos": "teléfono", "ejecutivoNombre": "ejecutivo", "precioBase": "precio", "maxDias": "días"}
_PLATA = {"montoBruto", "montoEsperado", "total_pagar", "monto_total", "monto_neto", "total", "monto", "liquido", "totalDescuentos", "totalHaberes", "saldo", "precioBase"}


def tabla(datos: Any) -> list[dict]:
    """La lista más grande de filas que traiga la respuesta."""
    if isinstance(datos, list):
        return [f for f in datos if isinstance(f, dict) and f]
    if not isinstance(datos, dict):
        return []
    mejor: list[dict] = []
    for v in datos.values():
        if isinstance(v, dict) and isinstance(v.get("elementos"), list):
            v = v["elementos"]
        if isinstance(v, list):
            filas = [f for f in v if isinstance(f, dict) and f]
            if len(filas) > len(mejor):
                mejor = filas
    return mejor


def _texto_de(fila: dict) -> set[str]:
    partes: list[str] = []
    for v in fila.values():
        if isinstance(v, (str, int)) and not isinstance(v, bool):
            partes.append(str(v))
        elif isinstance(v, list):
            partes.extend(str(x) for x in v if isinstance(x, (str, int)))
    return set(normalizar(" ".join(partes)).split())


# Lo que nombra de qué se está hablando no distingue una fila de otra: en «qué reuniones
# hay», «reuniones» dejaba solo a la titulada «Reunión de equipo».
_DEL_TEMA = re.compile(r"^(reunion|junta|agenda|tarea|ticket|cobr|factur|document|trabajador|emplead|liquidaci|empresa|client|persona|"
                       r"prospect|cuenta|asiento|movimient|plan|venta|compra|proveedor|banco|caja|usuario|cuanto|total|monto|teng|tiene|tenem|"
                       r"estado|debe|deud|paga|folio|correo|mail|fono|telefono|rubro|vence|vencid|prioridad|mostr|muestr|dame|dime|lista)")


def _palabras(pregunta: str) -> list[str]:
    normal = normalizar(pregunta)
    for patron, _ in _MASCARAS[:3]:     # meses y días filtran por sí solos; los números no
        normal = patron.sub(" ", normal)
    return [p for p in normal.split() if (len(p) >= 4 and p not in _VACIAS and not _DEL_TEMA.match(p)) or (p.isdigit() and len(p) >= 3)]


def _calza(palabra: str, fila: set[str]) -> bool:
    if palabra.isdigit():
        return palabra in fila
    raiz = palabra[:6]
    return any(w.startswith(raiz) or (len(w) >= 4 and palabra.startswith(w)) for w in fila)


def filtrar(filas: list[dict], pregunta: str) -> list[dict]:
    """Las filas que más palabras de la pregunta nombran. Una palabra que calza con todas
    no distingue nada, y si ninguna distingue, no hay recorte."""
    textos = [_texto_de(f) for f in filas]
    distinguen = [p for p in _palabras(pregunta) if 0 < sum(_calza(p, t) for t in textos) < len(filas)]
    if not distinguen:
        return []
    puntos = [sum(_calza(p, t) for p in distinguen) for t in textos]
    mejor = max(puntos)
    return [f for f, n in zip(filas, puntos) if n == mejor]


def _titulo(fila: dict) -> str:
    return next((str(fila[k]) for k in TITULOS if fila.get(k) not in (None, "")), "")


def pide_algo(pregunta: str, datos: Any) -> bool:
    filas = tabla(datos)
    return bool(filas and _campo_pedido(pregunta, filas[0]))


def _valor(clave: str, valor: Any) -> str:
    if isinstance(valor, bool):
        return "activa" if valor else "de baja"
    if isinstance(valor, list):
        return ", ".join(str(x) for x in valor) if valor else "no tiene registrado"
    if clave in _PLATA:
        return pesos(valor)
    return _campo(clave, valor)


def _campo_pedido(pregunta: str, fila: dict) -> tuple[str, str] | None:
    q = normalizar(pregunta)
    for patron, claves, etiqueta in CAMPOS:
        if re.search(patron, q):
            clave = next((k for k in claves if k in fila), None)
            if clave:
                return clave, etiqueta
    return None


def _ficha(herramienta: str, fila: dict) -> str:
    columnas = FICHA_PERSONA if "nombreCompleto" in fila else (COLUMNAS.get(herramienta) or (HERRAMIENTAS.get(herramienta) or (None, ()))[1])
    partes = []
    for k in columnas:
        v = fila.get(k)
        if v in (None, "", []):
            continue
        texto = _valor(k, v)
        etiqueta = _ETIQUETAS_EXTRA.get(k) or ETIQUETAS.get(k, k)
        partes.append(f"{etiqueta}: {texto}" if partes else texto)
    return " · ".join(partes) or _linea(fila, tuple(fila.keys())[:5])


def responder(herramienta: str, datos: Any, pregunta: str) -> str | None:
    """El dato pedido, o None si no hay nada que enfocar: sigue la redacción normal."""
    filas = tabla(datos)
    if len(filas) < 1:
        return None
    propias = filtrar(filas, pregunta) if len(filas) > 1 else filas
    if not propias:
        # Sin recorte, solo se responde si es la suma de lo que trajo.
        if herramienta == "consultar_f29" and re.search(r"\b(cuanto|total|suman?)\b", normalizar(pregunta)):
            suma = sum(float(f.get("total_pagar") or 0) for f in filas)
            return f"Total a pagar: {pesos(suma)}, en {numero(len(filas))} {'empresa' if len(filas) == 1 else 'empresas'}."
        return None
    pedido = _campo_pedido(pregunta, propias[0])
    # «De quién es el folio 7001»: el folio ya lo dijo la persona, lo que quiere es lo demás.
    if pedido and any(str(f.get(pedido[0])) in normalizar(pregunta).split() for f in propias):
        pedido = None
    if len(filas) == 1 and not pedido and "nombreCompleto" not in propias[0]:
        return None
    if pedido and len(propias) <= 8:
        clave, etiqueta = pedido
        lineas = []
        for f in propias:
            valor = f.get(clave)
            texto = _valor(clave, valor) if valor not in (None, "") else "no lo tengo registrado"
            lineas.append(f"{_titulo(f)}: {etiqueta} {texto}" if _titulo(f) and clave not in TITULOS else f"{etiqueta}: {texto}")
        return lineas[0] if len(lineas) == 1 else "\n".join(f"· {x}" for x in lineas)
    if len(propias) == 1:
        return _ficha(herramienta, propias[0])
    if len(propias) < len(filas):
        return f"Calzan {numero(len(propias))} de {numero(len(filas))}:\n" + "\n".join(f"· {_ficha(herramienta, f)}" for f in propias[:8])
    return None
