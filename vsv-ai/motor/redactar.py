# =============================================================================
# REDACTAR · de los datos a una respuesta en español
# -----------------------------------------------------------------------------
# LA REGLA QUE HACE ÚTIL A ESTE MOTOR: toda cifra sale de los datos que devolvió
# la herramienta. Acá no hay ningún lugar desde donde inventarla.
#
# ESCRITO CONTRA LA API REAL (04-11-2026). La primera versión se probó con datos
# simulados y sacaba 98 % en el benchmark; contra el sistema real dejó bien 19 de 48
# respuestas: tomaba la lista equivocada («Te muestro 0 de 3» en los F29, porque
# leía `equipo` en vez de `declaraciones»), mostraba ids y escribía «activas: $109».
# Por eso cada herramienta dice acá qué lista leer y qué columnas mostrar.
# =============================================================================
from __future__ import annotations

import json
import re
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from typing import Any

from motor.clasificador import normalizar


def _num(n: Any) -> float | None:
    """La base entrega muchos montos como texto («83300.00»)."""
    if isinstance(n, bool) or n is None:
        return None
    if isinstance(n, (int, float)):
        return float(n)
    if isinstance(n, str) and re.fullmatch(r"-?\d+(\.\d+)?", n.strip()):
        return float(n)
    return None


def pesos(n: Any) -> str:
    v = _num(n)
    if v is None:
        return str(n)
    return ("-" if v < 0 else "") + "$" + f"{round(abs(v)):,}".replace(",", ".")


def numero(n: Any) -> str:
    v = _num(n)
    return f"{round(v):,}".replace(",", ".") if v is not None else str(n)


# Se compara por palabra del nombre del campo, no por pedazo: «activas» contiene
# «iva», y eso escribía «activas: $109» cuando eran 109 empresas.
_PALABRAS_PLATA = {"monto", "neto", "iva", "bruto", "saldo", "cargo", "abono", "liquido", "haberes", "descuentos", "precio",
                   "recaudado", "ingresos", "ingreso", "gastos", "gasto", "ventas", "compras", "margen", "utilidad", "pasivo", "patrimonio",
                   "debe", "haber", "masa", "falta", "cobrado", "meta", "pagar", "pagado", "afecto", "exento", "anticipos", "esperado"}
ETIQUETAS = {
    "razonSocial": "empresa", "razon_social": "empresa", "tipo_dte": "tipo", "tipoDte": "tipo", "fecha_emision": "fecha", "monto_neto": "neto",
    "monto_total": "total", "responsable_nombre": "responsable", "responsableNombre": "responsable", "total_pagar": "a pagar",
    "iva_pagar": "IVA a pagar", "venceAt": "vence", "iniciaAt": "inicio", "duracionMin": "minutos", "usuario_nombre": "usuario",
    "medio_pago": "medio", "tipoContratoLabel": "contrato", "fechaIngreso": "ingreso", "tipo_cuenta": "tipo", "banco_nombre": "banco",
    "por_conciliar": "por conciliar", "montoEsperado": "cobro neto", "fechaVencimiento": "vence", "montoBruto": "con IVA", "maxDias": "días",
    "que": "qué", "totalHaberes": "haberes", "totalDescuentos": "descuentos",
}


def _palabras(clave: str) -> list[str]:
    return [p.lower() for p in re.findall(r"[A-Z]?[a-z]+", clave)]


def _es_plata(clave: str, valor: Any) -> bool:
    return _num(valor) is not None and bool(set(_palabras(clave)) & _PALABRAS_PLATA)


def _desfase_chile(instante: datetime) -> timedelta:
    """UTC-3 en verano y UTC-4 en invierno, por si la imagen no trae la base de zonas
    horarias: los cambios son el segundo domingo de abril y el de septiembre."""
    def segundo_domingo(mes: int, hora: int) -> datetime:
        d = datetime(instante.year, mes, 2, hora, tzinfo=timezone.utc)
        return d + timedelta(days=(6 - d.weekday()) % 7)
    return timedelta(hours=-4 if segundo_domingo(4, 3) <= instante < segundo_domingo(9, 4) else -3)


def _hora_chile(valor: str) -> str:
    """La API entrega la hora en UTC. Sin convertirla, una reunión de las 10:00 se
    leía a las 13:00 (hallado en la línea base del 04-11-2026)."""
    try:
        instante = datetime.fromisoformat(valor.replace("Z", "+00:00"))
    except ValueError:
        return valor[:16].replace("T", " ")
    if not instante.tzinfo:
        return valor[:16].replace("T", " ")
    try:
        from zoneinfo import ZoneInfo
        local = instante.astimezone(ZoneInfo("America/Santiago"))
    except Exception:
        local = (instante.astimezone(timezone.utc) + _desfase_chile(instante.astimezone(timezone.utc))).replace(tzinfo=None)
    return f"{local:%Y-%m-%d %H:%M}"


def _campo(clave: str, valor: Any) -> str:
    if isinstance(valor, bool):
        return "sí" if valor else "no"
    # Son identificadores, no cantidades: el folio 7001 no es «7.001».
    if clave in ("folio", "codigo", "numero", "numero_cuenta"):
        return str(valor)
    if _es_plata(clave, valor) or clave in ("total", "monto"):
        return pesos(valor)
    if isinstance(valor, str) and len(valor) >= 10 and valor[4:5] == "-" and valor[7:8] == "-":
        return valor[:10] if valor[10:] in ("", "T00:00:00.000Z") or valor[10:16] in ("T00:00", "T03:00", "T04:00") else _hora_chile(valor)
    return numero(valor) if _num(valor) is not None else str(valor)


# Qué lista leer y qué columnas mostrar. El resto de los campos no se muestra: ni
# ids, ni banderas internas.
HERRAMIENTAS: dict[str, tuple[str | None, tuple[str, ...], str, str]] = {
    # herramienta: (lista, columnas, «singular|plural», qué decir si no hay nada)
    "consultar_tareas": ("tareas", ("titulo", "responsableNombre", "estado", "prioridad", "venceAt"), "tarea|tareas", "No hay tareas con ese filtro."),
    "consultar_personas": ("personas", ("nombre", "nombreCompleto", "tipo", "estado", "ultimo_contacto"), "persona|personas", "No encontré a esa persona. No tengo ese dato."),
    "buscar_empresa": ("empresas", ("razonSocial", "activo"), "empresa|empresas", "No encontré esa empresa entre los clientes. No tengo ese dato."),
    "consultar_reuniones": ("reuniones", ("titulo", "iniciaAt", "duracionMin", "estado"), "reunión|reuniones", "No hay reuniones agendadas en ese rango."),
    "consultar_documentos_emitidos": (None, ("folio", "tipo_dte", "fecha_emision", "razon_social", "monto_neto", "monto_total"), "documento|documentos", "No hay documentos emitidos con ese filtro."),
    "consultar_documentos_recibidos": (None, ("folio", "tipo_dte", "fecha_emision", "razon_social", "monto_neto", "monto_total"), "documento|documentos", "No hay documentos recibidos con ese filtro."),
    "consultar_trabajadores": (None, ("nombre", "cargo", "tipoContratoLabel", "fechaIngreso", "estado"), "trabajador|trabajadores", "Esta empresa no tiene trabajadores registrados."),
    "consultar_liquidaciones": (None, ("empleado", "cargo", "periodo", "estado", "liquido"), "liquidación|liquidaciones", "No hay liquidaciones de ese período en esta empresa."),
    "consultar_cuentas_bancarias": ("cuentas", ("banco_nombre", "banco", "tipo", "movimientos", "por_conciliar"), "cuenta|cuentas", "Esta empresa no tiene cuentas bancarias registradas."),
    "consultar_movimientos_bancarios": (None, ("fecha", "glosa", "cargo", "abono", "saldo", "estado"), "movimiento|movimientos", "No hay movimientos bancarios en ese período."),
    "consultar_caja": ("movimientos", ("fecha", "tipo", "monto", "medio_pago", "nombre", "glosa"), "movimiento|movimientos", "No hay movimientos de caja en ese período."),
    "consultar_usuarios": (None, ("nombre", "rol", "activo"), "usuario|usuarios", "No encontré usuarios con ese filtro."),
    "consultar_auditoria": ("eventos", ("fecha", "usuario_nombre", "accion", "que", "resultado"), "registro|registros", "No encontré registros de eso en la bitácora."),
    "consultar_asientos": ("asientos", ("fecha", "numero", "glosa", "debe", "haber", "estado"), "asiento|asientos", "No hay asientos contables registrados en esta empresa."),
    "consultar_plan_cuentas": (None, ("codigo", "cuenta", "tipo_cuenta"), "cuenta|cuentas", "Esta empresa no tiene plan de cuentas."),
}
TOPE_FILAS = 8


def _filas(datos: Any, lista: str | None) -> tuple[list, int]:
    """(filas, total real). El total del servidor manda: la lista puede venir paginada."""
    if isinstance(datos, list):
        return datos, len(datos)
    if not isinstance(datos, dict):
        return [], 0
    candidatos = [datos.get(lista)] if lista else [v for v in datos.values() if isinstance(v, (list, dict))]
    for v in candidatos:
        if isinstance(v, dict) and "elementos" in v:
            return v["elementos"], v.get("_total", len(v["elementos"]))
        if isinstance(v, list):
            total = datos.get("total") if isinstance(datos.get("total"), int) else len(v)
            return v, max(total, len(v))
    return [], 0


def _linea(item: Any, columnas: tuple[str, ...]) -> str:
    if not isinstance(item, dict):
        return str(item)
    partes = []
    for k in columnas:
        v = item.get(k)
        if v in (None, ""):
            continue
        valor = _campo(k, v)
        partes.append(f"{ETIQUETAS.get(k, k)}: {valor}" if partes else valor)
    return " · ".join(partes)


def _listar(filas: list, total: int, columnas: tuple[str, ...], unidad: str, encabezado: str | None = None) -> str:
    singular, plural = unidad.split("|")
    lineas = [f"· {x}" for x in (_linea(f, columnas) for f in filas[:TOPE_FILAS]) if x]
    cabeza = encabezado or f"Hay {numero(total)} {singular if total == 1 else plural}."
    cola = f"\nTe muestro {len(lineas)} de {numero(total)}." if lineas and len(lineas) < total else ""
    return cabeza + ("\n" + "\n".join(lineas) if lineas else "") + cola


def esta_vacio(datos: Any) -> bool:
    if datos in (None, {}, []):
        return True
    if isinstance(datos, dict):
        utiles = {k: v for k, v in datos.items() if k not in ("success", "ok", "mensaje", "message", "periodo", "equipo")}
        if "total" in utiles and utiles["total"] is None:
            return True
        listas = [v for v in utiles.values() if isinstance(v, list)]
        return bool(listas) and all(not v for v in listas) and not utiles.get("total") and not any(isinstance(v, dict) for v in utiles.values())
    return False


# ── Por herramienta ──────────────────────────────────────────────────────────
def _mes_en_serie(m: dict, mes: tuple[int, int] | None) -> dict | None:
    if not mes:
        return None
    clave = f"{mes[0]}-{mes[1]:02d}"
    serie = m.get("serieRecaudado")
    filas = serie.get("elementos", []) if isinstance(serie, dict) else (serie or [])
    return next((f for f in filas if str(f.get("mes", "")).startswith(clave)), None)


def _metricas(d: dict, pregunta: str, mes: tuple[int, int] | None, hoy: date | None) -> str:
    m = d.get("metricas", d)
    q = normalizar(pregunta)
    if any(x in q for x in ("factur", "emit")) and "pendiente" not in q:
        if m.get("facturadoMes") is not None:
            return f"Se facturaron {pesos(m['facturadoMes'])} (facturado, no es lo mismo que lo cobrado)."
        return "No tengo la facturación de ese mes en este resumen. Revísala en Reportes o pídeme el libro de ventas."
    if any(x in q for x in ("cobr", "recaud", "entro", "plata", "caja", "subi", "baj")) and "por cobrar" not in q:
        fila = _mes_en_serie(m, mes)
        if fila:
            return f"En {fila['mes']} se recaudaron {pesos(fila['recaudado'])}."
        actual = bool(hoy and mes and mes == (hoy.year, hoy.month))
        if mes and not actual and m.get("serieRecaudado") is not None:
            return f"No tengo dato de recaudación para {mes[0]}-{mes[1]:02d}."
        if m.get("ventasMes") is not None:
            return f"Este mes se han recaudado {pesos(m['ventasMes'])}."
    if "sin contact" in q or "sin seguimiento" in q or "no se han contact" in q:
        if m.get("sinSeguimiento") is not None:
            return f"{numero(m['sinSeguimiento'])} prospectos están sin seguimiento hace más de {numero(m.get('sinSeguimientoDias'))} días."
    if "prospecto" in q and m.get("prospectos") is not None:
        return f"Hay {numero(m['prospectos'])} prospectos."
    if "client" in q and m.get("clientesActivos") is not None:
        return f"Hay {numero(m['clientesActivos'])} clientes activos."
    if "vencid" in q and m.get("tareasVencidas") is not None:
        return f"El equipo tiene {numero(m['tareasVencidas'])} tareas vencidas."
    if "complet" in q and m.get("tareasCompletadas") is not None:
        return f"Se completaron {numero(m['tareasCompletadas'])} tareas."
    if "tarea" in q and m.get("tareasPendientes") is not None:
        return f"El equipo tiene {numero(m['tareasPendientes'])} tareas pendientes."
    if "conversion" in q and m.get("tasaConversion") is not None:
        return f"La tasa de conversión es de {numero(m['tasaConversion'])} %."
    partes = []
    for clave, texto, plata in (("ventasMes", "recaudado este mes", True), ("ingresosEsperados", "esperado", True),
                                ("clientesActivos", "clientes activos", False), ("prospectos", "prospectos", False),
                                ("tareasPendientes", "tareas pendientes del equipo", False),
                                ("tareasVencidas", "tareas vencidas del equipo", False)):
        if m.get(clave) is not None:
            partes.append(f"· {pesos(m[clave]) if plata else numero(m[clave])} {texto}")
    return "Así va el negocio:\n" + "\n".join(partes) if partes else "No tengo ese dato."


def _cuenta(n: Any, unidad: str) -> str:
    """Hay dos formas del dato: la API real da cantidades y un monto aparte. Una
    cifra de seis dígitos nunca es una cantidad de facturas."""
    v = _num(n)
    return pesos(n) if v is not None and abs(v) >= 100_000 else f"{numero(n)} {unidad}"


def _deudas(d: dict) -> str:
    partes = []
    if d.get("vencidos") is not None:
        monto = d.get("faltaVencida") or d.get("montoVencido")
        partes.append(f"Vencido: {_cuenta(d['vencidos'], 'facturas')}" + (f" por {pesos(monto)}" if monto else ""))
    if d.get("pendientePago") is not None:
        partes.append(f"Pendiente de pago, todavía sin vencer: {_cuenta(d['pendientePago'], 'facturas')}")
    if d.get("porEmitir") is not None:
        partes.append(f"Por emitir: {numero(d['porEmitir'])} facturas")
    if d.get("pagada"):
        partes.append(f"Pagadas: {numero(d['pagada'])}")
    if not partes:
        return "No tengo ese dato de cobranza."
    return "Cobranza" + (f" de {str(d['periodo'])[:7]}" if d.get("periodo") else "") + ":\n· " + "\n· ".join(partes)


COLUMNAS_COBRO = ("razonSocial", "plan", "montoEsperado", "montoBruto", "estado", "falta", "fechaVencimiento", "folio", "periodo")


def _coincide(nombre: str, buscado: str) -> bool:
    return normalizar(buscado) in normalizar(nombre) or all(p in normalizar(nombre) for p in normalizar(buscado).split())


def _cobros(d: Any, pregunta: str, empresa: str | None, solo_vencidos: bool) -> str:
    filas, total = _filas(d, "cobros")
    if empresa:
        propias = [f for f in filas if _coincide(str(f.get("razonSocial", "")), empresa)]
        if solo_vencidos:
            if not propias:
                return f"{empresa} está al día: no tiene facturas vencidas."
            suma = sum(_num(f.get("falta")) or 0 for f in propias)
            return _listar(propias, len(propias), COLUMNAS_COBRO, "factura vencida|facturas vencidas",
                           f"{empresa} tiene {numero(len(propias))} " + ("factura vencida" if len(propias) == 1 else "facturas vencidas") + f" por {pesos(suma)}.")
        if not propias:
            return f"No encontré un cobro de {empresa} en este período."
        f = propias[0]
        cabeza = (f"A {f.get('razonSocial')} se le cobra {pesos(f.get('montoEsperado'))} neto" +
                  (f" ({pesos(f['montoBruto'])} con IVA)" if f.get("montoBruto") else "") +
                  (f", plan {f['plan']}" if f.get("plan") else "") + ".")
        return cabeza + (f"\nEstado: {f['estado']}." if f.get("estado") else "")
    if not filas:
        return "No hay facturas vencidas." if solo_vencidos else "No hay cobros en este período."
    # Los que más deben primero: es lo que se quiere ver al preguntar quién debe.
    orden = sorted(filas, key=lambda f: -(_num(f.get("falta")) or 0))
    suma = sum(_num(f.get("falta")) or 0 for f in filas)
    cabeza = (f"Hay {numero(total)} facturas vencidas por {pesos(suma)}. Quienes más deben:" if solo_vencidos
              else f"Hay {numero(total)} cobros este período, con {pesos(suma)} por pagar.")
    return _listar(orden, total, ("razonSocial", "falta", "fechaVencimiento", "folio"), "cobro|cobros", cabeza)


def _f29(d: dict, pregunta: str) -> str:
    filas, total = _filas(d, "declaraciones")
    periodo = str(d.get("periodo") or "")[:7]
    if not filas:
        return f"No hay declaraciones F29 para {periodo}." if periodo else "No hay declaraciones F29 para ese período."
    cuenta = Counter(str(f.get("estado") or "sin estado") for f in filas)
    cabeza = f"F29 de {periodo}: {numero(total)} empresas. " + ", ".join(f"{numero(n)} {e}" for e, n in cuenta.most_common()) + "."
    if re.search(r"\b(falta\w*|pendient\w*|sin declarar|quien\w*|cuales|atrasad\w*)\b", normalizar(pregunta)):
        abiertas = [f for f in filas if not re.search(r"pagad|declarad|sin_movimiento", str(f.get("estado")))]
        return _listar(abiertas, len(abiertas), ("razon_social", "estado", "vencimiento", "total_pagar"), "declaración|declaraciones", cabeza)
    return cabeza


def _previred(d: dict) -> str:
    filas, total = _filas(d, "planillas")
    periodo = str(d.get("periodo") or "")[:7]
    r = d.get("resumen") or {}
    if not filas:
        extra = f" {numero(r['sinGenerar'])} empresas sin generar." if r.get("sinGenerar") else ""
        return f"No hay planillas de Previred generadas para {periodo}.{extra}"
    cabeza = f"Previred de {periodo}: {numero(total)} planillas" + (f", {pesos(r['totalPagar'])} a pagar." if r.get("totalPagar") is not None else ".")
    return _listar(filas, total, ("razon_social", "estado", "vencimiento", "trabajadores", "total_pagar"), "planilla|planillas", cabeza)


def _libro(d: dict) -> str:
    t = d.get("totales") or {}
    if not isinstance(t, dict) or t.get("total") is None:
        return _generico(d)
    empresa = f" de {d['empresa']}" if d.get("empresa") else ""
    rango = f" del {d['desde']} al {d['hasta']}" if d.get("desde") else ""
    nombre = "Libro de compras" if d.get("libro") == "compras" else "Libro de ventas"
    cabeza = (f"{nombre}{empresa}{rango}: {numero(t.get('documentos'))} documentos, "
              f"{pesos(t.get('afecto'))} afecto, {pesos(t.get('iva'))} de IVA, {pesos(t.get('total'))} en total.")
    filas, total = _filas(d, "porRut")
    orden = sorted(filas, key=lambda f: -(_num(f.get("total")) or 0))
    return _listar(orden, total, ("nombre", "documentos", "total"), "cliente|clientes", cabeza) if filas else cabeza


def _cuentas(d: dict) -> str:
    lado = "por pagar" if d.get("lado") == "pagar" else "por cobrar"
    t = d.get("totales") or {}
    filas = [f for f in (d.get("porRut") or []) if (_num(f.get("saldo")) or 0) > 0]
    if not filas and not (_num(t.get("saldo")) or 0):
        return f"No hay cuentas {lado} con saldo en esta empresa."
    empresa = f" de {d['empresa']}" if d.get("empresa") else ""
    cabeza = f"Cuentas {lado}{empresa}: {pesos(t.get('saldo'))} en {numero(len(filas))} {'proveedores' if lado == 'por pagar' else 'clientes'}. Los mayores:"
    return _listar(sorted(filas, key=lambda f: -(_num(f.get("saldo")) or 0)), len(filas), ("nombre", "saldo", "maxDias"), "saldo|saldos", cabeza)


def _balance(d: dict, pregunta: str) -> str:
    t = d.get("totales") if isinstance(d.get("totales"), dict) else None
    if not t:
        return _generico(d)
    if not (_num(t.get("debe")) or 0) and not (_num(t.get("haber")) or 0):
        return f"No hay asientos contables en este período ({d.get('periodo', 'sin período')}), así que el balance está en cero. Puede que la contabilidad de esta empresa no esté registrada acá."
    b, r = d.get("balanceGeneral") or {}, d.get("estadoResultados") or {}
    if "resultado" in normalizar(pregunta) or "utilidad" in normalizar(pregunta) or "perdida" in normalizar(pregunta):
        return f"Estado de resultados ({d.get('periodo')}): ingresos {pesos(r.get('totalIngresos'))}, gastos {pesos(r.get('totalGastos'))}, utilidad {pesos(r.get('utilidad'))}."
    return f"Balance ({d.get('periodo')}): activos {pesos(b.get('totalActivos'))}, pasivos {pesos(b.get('totalPasivos'))}, utilidad {pesos(b.get('utilidad'))}."


def _reportes(d: dict, pregunta: str) -> str:
    k = d.get("kpis") if isinstance(d.get("kpis"), dict) else None
    if not k:
        return _generico(d)
    empresa = f" de {d['empresa']}" if d.get("empresa") else ""
    rango = f" del {d['desde']} al {d['hasta']}" if d.get("desde") else ""
    q = normalizar(pregunta)
    if "margen" in q:
        return f"Margen bruto{empresa}{rango}: {pesos(k.get('margenBruto'))} (ventas netas {pesos(k.get('ventasNetas'))}, compras netas {pesos(k.get('comprasNetas'))})."
    return (f"Reporte{empresa}{rango}:\n· Ventas netas: {pesos(k.get('ventasNetas'))}\n· Compras netas: {pesos(k.get('comprasNetas'))}\n"
            f"· Margen bruto: {pesos(k.get('margenBruto'))}\n· Por cobrar: {pesos(k.get('porCobrar'))}\n· Por pagar: {pesos(k.get('porPagar'))}")


def _admin(d: dict, pregunta: str) -> str:
    e = d.get("empresas") if isinstance(d.get("empresas"), dict) else None
    u = d.get("usuarios") if isinstance(d.get("usuarios"), dict) else {}
    if not e:
        return _generico(d)
    q = normalizar(pregunta)
    for clave, frase in (("sin plan", "sin_plan"), ("incomplet", "incompletas"), ("sin responsable", "sin_responsable"),
                         ("sin correo", "sin_correo"), ("sin giro", "sin_giro"), ("sin direccion", "sin_direccion")):
        if clave in q and e.get(frase) is not None:
            nombre = frase.replace("_", " ")
            if e[frase] == 1:
                nombre = "incompleta" if frase == "incompletas" else nombre
                return f"1 empresa {nombre}, de {numero(e.get('total'))} en total."
            return f"{numero(e[frase])} empresas {nombre}, de {numero(e.get('total'))} en total."
    if "usuario" in q or "rol" in q:
        return (f"Hay {numero(u.get('total'))} usuarios: {numero(u.get('administradores'))} administradores, "
                f"{numero(u.get('consultores'))} consultores y {numero(u.get('clientes'))} clientes.")
    return f"Hay {numero(e.get('total'))} empresas, {numero(e.get('activas'))} activas y {numero(e.get('incompletas'))} con datos incompletos."


def _resumen_empresa(d: dict) -> str:
    return (f"Este mes: ingresos {pesos(d.get('ingresosMes'))}, gastos {pesos(d.get('gastosMes'))}, "
            f"{numero(d.get('dteEmitidos'))} documentos emitidos y {numero(d.get('empleadosActivos'))} empleados activos.")


def _rrhh(d: dict) -> str:
    total = _num(d.get("totalEmpleados"))
    partes = [f"{numero(d.get('totalEmpleados'))} " + ("trabajador activo" if total == 1 else "trabajadores activos")]
    if d.get("masaSalarial") is not None:
        partes.append(f"masa salarial de {pesos(d.get('masaSalarial'))}")
    if d.get("nuevosContratos") is not None:
        partes.append(f"{numero(d.get('nuevosContratos'))} contratos nuevos")
    if d.get("finiquitos") is not None:
        partes.append(f"{numero(d.get('finiquitos'))} finiquitos")
    return "En RRHH hay " + ", ".join(partes) + "."


def _catalogo(d: dict) -> str:
    filas = []
    for p in _elementos(d.get("planes")):
        filas.append(f"· {p.get('nombre')}: desde {pesos(p.get('precioBase'))}")
    for s in _elementos(d.get("servicios"))[:8]:
        filas.append(f"· Servicio: {s.get('nombre')}")
    return "Planes y servicios:\n" + "\n".join(filas) if filas else "No tengo ese dato."


def _elementos(v: Any) -> list:
    return v.get("elementos", []) if isinstance(v, dict) else (v or [])


_OCULTOS = {"success", "ok", "message", "mensaje", "id", "empresa_id"}


def _generico(datos: Any) -> str:
    """Para lo que no tiene forma propia: solo valores simples, con su nombre."""
    if isinstance(datos, dict):
        planos = [(k, v) for k, v in datos.items() if k not in _OCULTOS and not isinstance(v, (dict, list)) and v is not None]
        for k, v in datos.items():
            if isinstance(v, dict) and "elementos" not in v:
                planos += [(a, b) for a, b in v.items() if a not in _OCULTOS and not isinstance(b, (dict, list)) and b is not None]
        listas = [(k, v) for k, v in datos.items() if isinstance(v, list) and v and isinstance(v[0], dict)]
        if planos:
            return "Esto es lo que hay:\n" + "\n".join(f"· {ETIQUETAS.get(k, k)}: {_campo(k, v)}" for k, v in planos[:14])
        if listas:
            k, v = listas[0]
            return _listar(v, len(v), tuple(v[0].keys())[:5], "resultado|resultados")
    return "No tengo ese dato."


def _ya_vencio(vence: Any, hoy: date) -> bool:
    """Lo que venció hace una hora también está vencido, aunque sea de hoy."""
    texto = str(vence or "9999")
    if hoy == date.today() and len(texto) > 10:
        try:
            instante = datetime.fromisoformat(texto.replace("Z", "+00:00"))
            if instante.tzinfo:
                return instante < datetime.now(timezone.utc)
        except ValueError:
            pass
    return texto[:10] < hoy.isoformat()


def resultado(herramienta: str, datos: Any, pregunta: str = "", mes: tuple[int, int] | None = None, *,
              hoy: date | None = None, rango: tuple[str, str] | None = None, empresa: str | None = None,
              solo_vencidos: bool = False, responsable: str | None = None, vencidas: bool = False) -> str:
    """La respuesta final. Lo que no está en `datos` no existe."""
    if herramienta == "consultar_metricas" and isinstance(datos, dict) and not esta_vacio(datos):
        return _metricas(datos, pregunta, mes, hoy)
    if herramienta == "consultar_deudas" and isinstance(datos, dict) and not esta_vacio(datos):
        return _deudas(datos)
    if herramienta == "consultar_cobros":
        return _cobros(datos, pregunta, empresa, solo_vencidos)
    formas = {"consultar_catalogo": _catalogo, "consultar_libro": _libro, "consultar_cuentas_por_cobrar_pagar": _cuentas,
              "consultar_previred": _previred, "consultar_resumen_empresa": _resumen_empresa, "consultar_rrhh": _rrhh}
    if isinstance(datos, dict):
        if herramienta in formas and not esta_vacio(datos):
            return formas[herramienta](datos)
        if herramienta == "consultar_f29":
            return _f29(datos, pregunta)
        if herramienta == "consultar_balance" and not esta_vacio(datos):
            return _balance(datos, pregunta)
        if herramienta == "consultar_reportes" and not esta_vacio(datos):
            return _reportes(datos, pregunta)
        if herramienta == "consultar_resumen_administracion" and not esta_vacio(datos):
            return _admin(datos, pregunta)

    forma = HERRAMIENTAS.get(herramienta)
    if not forma:
        if esta_vacio(datos):
            return "No tengo ese dato: no encontré información para lo que preguntas."
        return _generico(datos)
    lista, columnas, unidad, vacio = forma
    filas, total = _filas(datos, lista)
    if not filas:
        return vacio

    # La API no filtra esto por sí sola: se filtra acá, sobre lo que trajo, y se
    # avisa si la lista venía cortada. Decir «todas» sin haberlas visto sería mentir.
    aviso = ""
    if rango and herramienta == "consultar_movimientos_bancarios":
        filas = [f for f in filas if rango[0] <= str(f.get("fecha", ""))[:10] <= rango[1]]
        total = len(filas)
        if not filas:
            return f"No hay movimientos bancarios entre {rango[0]} y {rango[1]}."
    if responsable and herramienta == "consultar_tareas":
        completa = len(filas) >= total
        filas = [f for f in filas if _coincide(str(f.get("responsableNombre", "")), responsable)]
        total = len(filas)
        if not completa:
            aviso = f"\nOjo: revisé solo las primeras tareas del equipo, así que {responsable} podría tener más."
        if not filas:
            return f"No encontré tareas a cargo de {responsable}." + aviso
        unidad = "tarea a su cargo|tareas a su cargo"
    if vencidas and herramienta == "consultar_tareas" and hoy:
        filas = [f for f in filas if _ya_vencio(f.get("venceAt"), hoy)]
        unidad = "tarea vencida|tareas vencidas"
        total = len(filas) if len(filas) < total and isinstance(datos, dict) and not datos.get("hayMas") else total
        if not filas:
            return "No hay tareas vencidas con ese filtro."
    return _listar(filas, total, columnas, unidad) + aviso


# ── Resumen del día ──────────────────────────────────────────────────────────
def _leer_json(texto: str) -> Any:
    try:
        return json.loads(texto)
    except (json.JSONDecodeError, TypeError):
        return None


def resumen_del_dia(hola: str, bloques: dict[str, str], voz: bool = False) -> str:
    """Solo con lo que trajeron las consultas. Si un tema no tiene nada, se salta."""
    frases = [f"{hola}."]
    gancho = None

    reuniones = _leer_json(bloques.get("consultar_reuniones", ""))
    filas, total = _filas(reuniones, "reuniones") if reuniones else ([], 0)
    if total:
        primera = filas[0] if filas else {}
        hora = str(primera.get("iniciaAt", ""))[11:16]
        frases.append(f"Hoy tienes {numero(total)} " + ("reunión" if total == 1 else "reuniones")
                      + (f", la primera a las {hora}: {primera.get('titulo')}." if hora else "."))

    tareas = _leer_json(bloques.get("consultar_tareas", ""))
    filas, total = _filas(tareas, "tareas") if tareas else ([], 0)
    if total:
        titulo = (filas[0] or {}).get("titulo") if filas else None
        frases.append(f"Tú tienes {numero(total)} " + ("tarea pendiente" if total == 1 else "tareas pendientes")
                      + (f"; la primera de la lista es «{titulo}»." if titulo else "."))
        if titulo:
            gancho = "¿Partimos por esa?"

    cobros = _leer_json(bloques.get("consultar_deudas", ""))
    if isinstance(cobros, dict) and cobros.get("vencidos"):
        monto = cobros.get("faltaVencida") or cobros.get("montoVencido")
        frases.append(f"En toda la cartera hay {_cuenta(cobros['vencidos'], 'facturas')} vencidas" + (f" por {pesos(monto)}." if monto else "."))
        gancho = gancho or "¿Te muestro quiénes son?"

    if len(frases) == 1:
        frases.append("No veo nada urgente por ahora.")
    frases.append(gancho or "¿En qué te ayudo?")
    if voz and len(frases) > 4:
        frases = frases[:3] + frases[-1:]
    return " ".join(frases)
