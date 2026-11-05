# =============================================================================
# CATÁLOGO DE HERRAMIENTAS · VSV AI
# -----------------------------------------------------------------------------
# Esto es el CONTRATO que el modelo tiene que entender: qué puede consultar y
# con qué parámetros. No contiene SQL ni lógica de negocio — cada herramienta
# termina llamando a un endpoint de VSV PRO, que es donde viven los permisos.
#
# ⚠️ TODAS LAS RUTAS SE VERIFICARON CONTRA EL BACKEND REAL el 02-09-2026.
# La primera versión de este archivo apuntaba a rutas inventadas —
# /api/cobros/recaudacion, /api/personas/cartera, /api/crm/tareas/resumen— y
# CUATRO DE CINCO herramientas habrían dado 404 en producción. Al agregar o
# cambiar una herramienta hay que llamar al endpoint de verdad y mirar qué
# devuelve, no deducirlo del nombre.
#
# POR QUÉ HERRAMIENTAS Y NO CONSULTAS FIJAS
# Un diseño con N consultas predefinidas mapea FRASES. Este mapea CAPACIDADES:
#
#   "¿Quién me debe?"                    ┐
#   "Muéstrame los morosos"              │
#   "¿Hay alguien atrasado?"             ├─► consultar_deudas({ ... })
#   "¿Qué empresas no han pagado?"       │
#   "¿Quién me debe más de 100 lucas?"   ┘   (esta última con monto_minimo)
#
# La última funciona sin programar nada nuevo, porque el filtro es un parámetro.
#
# REGLA QUE NO SE NEGOCIA: una herramienta devuelve DATOS, nunca texto
# redactado. El modelo redacta. Si una herramienta devolviera frases, el modelo
# las repetiría sin poder compararlas ni combinarlas — y ahí se cae la memoria
# conversacional («¿y julio?», «¿entonces subimos?»).
# =============================================================================
from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class Parametro:
    tipo: str
    descripcion: str = ""
    formato: str | None = None
    valores: list[str] | None = None

    def describir(self, nombre: str) -> str:
        if self.formato:
            extra = f" ({self.formato})"
        elif self.valores:
            extra = f" ({'|'.join(self.valores)})"
        else:
            extra = ""
        return f"    - {nombre}: {self.tipo}{extra} — {self.descripcion}"


@dataclass(frozen=True)
class Herramienta:
    nombre: str
    descripcion: str
    parametros: dict[str, Parametro]
    endpoint: str
    devuelve: str
    # ¿ESCRIBE EN LA BASE? Por omisión NO.
    #
    # Un GET mal hecho devuelve datos raros y se nota enseguida. Un POST mal
    # hecho crea prospectos basura, duplica personas o toca fichas de clientes
    # reales, y no se ve hasta que alguien abre la ficha semanas después.
    #
    # Esta bandera es lo que permite al arranque decidir qué herramientas
    # habilitar: en el asistente interno —donde alguien puede escribir
    # cualquier cosa— solo se cargan las de lectura. Ver `solo_lectura()`.
    escribe: bool = False
    # Notas para quien mantenga esto; no van al modelo.
    nota: str = ""
    # ── Agregados el 31-10-2026 para cubrir todos los módulos ───────────────
    # A qué módulo pertenece. Las de "general" van siempre en el prompt; las
    # demás solo cuando la pregunta toca su tema (ver modulos_de()).
    modulo: str = "general"
    # PRIVACIDAD: qué campos de cada elemento de una lista llegan al modelo.
    # «orig>alias» renombra. Sin esto, /api/rrhh/trabajadores mandaría la fila
    # entera —dirección, teléfono, salud— a un servidor externo.
    campos: tuple[str, ...] | None = None
    # Claves de primer nivel que se descartan (listas enormes que no aportan).
    omitir: tuple[str, ...] = ()
    # Nombre del parámetro donde va la EMPRESA ACTIVA del selector. Lo pone el
    # cliente, nunca el modelo: así no puede consultar otra empresa por error.
    empresa_param: str | None = None

    def describir(self) -> str:
        params = "\n".join(p.describir(n) for n, p in self.parametros.items()) \
            or "    (ninguno)"
        return f"{self.nombre}\n  {self.descripcion}\n  Parámetros:\n{params}"


HERRAMIENTAS: list[Herramienta] = [
    Herramienta(
        nombre="consultar_deudas",
        # La descripción es lo que el modelo lee para decidir. Se escribe
        # pensando en cómo pregunta la gente, no en cómo se llama la tabla.
        descripcion=(
            "Cobros del despacho a sus clientes: cuánto está pendiente, cuánto "
            "vencido, cuántas facturas hay por emitir. Úsala para preguntas "
            "sobre quién debe, morosos, atrasos o cuentas por cobrar."
        ),
        parametros={
            "periodo": Parametro(
                tipo="string", formato="YYYY-MM",
                descripcion="Mes a consultar. Si no se indica, el mes en curso.",
            ),
        },
        endpoint="GET /api/cobros/resumen",
        devuelve=("{ periodo, total, porEmitir, facturables, pendientePago, "
                  "pagada, pendienteRecibo, vencidos }"),
        # ⚠️ La ruta exige rol Administrador (cobros.routes.js hace
        # `router.use(requireSession, requireAdmin)`), así que a un Consultor le
        # responderá 403. Es correcto: el asistente dirá «no tienes acceso», que
        # es justo lo que mide 04-comportamiento-ante-negativas.json.
        nota="Solo Administrador. Un Consultor recibe 403 y eso es lo esperado.",
    ),
    Herramienta(
        nombre="consultar_metricas",
        descripcion=(
            "Panorama del negocio: cuánto se ha recaudado este mes y en los "
            "últimos seis, cuántos clientes y prospectos hay, cuántas tareas "
            "están pendientes o vencidas, y el estado del embudo comercial. "
            "Úsala para preguntas sobre recaudación, cobros del mes, cartera, "
            "conversión o el estado general."
        ),
        parametros={
            "periodo": Parametro(
                tipo="string", valores=["mes", "semana", "trimestre", "anio"],
                descripcion="Ventana de tiempo. Por omisión, el mes en curso.",
            ),
            "desde": Parametro(tipo="string", formato="YYYY-MM-DD",
                               descripcion="Inicio de un rango a medida."),
            "hasta": Parametro(tipo="string", formato="YYYY-MM-DD",
                               descripcion="Fin del rango a medida."),
        },
        endpoint="GET /api/crm/metricas",
        devuelve=("{ metricas: { ventasMes, tasaConversion, prospectos, "
                  "clientesActivos, facturasPendientes, cobrosVencidos, "
                  "ingresosEsperados, cobradoHoy, tareasPendientes, "
                  "tareasVencidas, tareasCompletadas, vencenHoy, "
                  "serieRecaudado: [{mes, recaudado}], pipeline: [{etapa, n}] } }"),
        # `serieRecaudado` trae los últimos 6 meses, así que «¿y julio?» se
        # responde SIN volver a llamar: el dato ya está en la respuesta.
        #
        # Mide por FECHA DE PAGO, igual que el dashboard del CRM. Esa distinción
        # hizo que el dashboard mostrara 7,5 veces menos de lo real hasta el
        # 01-09-2026 (crm-modulo.md §11.1). Si el asistente usara otro criterio,
        # daría cifras distintas que la pantalla para lo mismo.
        nota="serieRecaudado cubre 6 meses: sirve para comparar sin otra llamada.",
    ),
    Herramienta(
        nombre="consultar_tareas",
        descripcion=(
            "Lista del trabajo pendiente del equipo: tickets y tareas con su "
            "responsable, estado y vencimiento. Úsala cuando pregunten QUÉ "
            "tareas hay o DE QUIÉN son. Para cuántas hay en total, usa "
            "consultar_metricas."
        ),
        parametros={
            "ambito": Parametro(
                tipo="string", valores=["mias", "equipo"],
                descripcion="«mias» es lo que tengo a cargo; «equipo», todo.",
            ),
            "estado": Parametro(
                tipo="string",
                descripcion="Filtra por estado: pendiente, en_progreso, completada.",
            ),
            # "q", no "busqueda": es el nombre que lee el endpoint. Con otro
            # nombre el filtro se ignora en silencio y devuelve TODO —medido el
            # 04-09-2026: 100 tareas en vez de las 29 que coincidían—. El modelo
            # entonces resume sobre datos sin filtrar y responde cualquier cosa.
            "q": Parametro(
                tipo="string",
                descripcion="Texto a buscar en el título de la tarea.",
            ),
            "hasta": Parametro(tipo="string", formato="YYYY-MM-DD",
                               descripcion="Solo las que vencen hasta esa fecha."),
            "limite": Parametro(tipo="string", descripcion="Cuántas traer como máximo."),
        },
        endpoint="GET /api/crm/tareas",
        devuelve="{ tareas: [{ id, titulo, estado, responsable, fecha_limite }], total, hayMas }",
    ),
    Herramienta(
        nombre="consultar_personas",
        descripcion=(
            "Buscar un cliente o prospecto concreto por nombre, y ver su "
            "estado. Úsala cuando pregunten POR ALGUIEN en particular. Para "
            "cuántos clientes o prospectos hay, usa consultar_metricas."
        ),
        parametros={
            # Mismo caso que arriba: con "busqueda" el servidor devolvía las
            # 133 personas en vez de las 118 que coincidían.
            "q": Parametro(
                tipo="string", descripcion="Nombre o parte del nombre a buscar.",
            ),
            "tipo": Parametro(
                tipo="string", valores=["cliente", "prospecto"],
                descripcion="Para acotar a uno de los dos.",
            ),
        },
        endpoint="GET /api/personas",
        devuelve="{ personas: [{ id, nombre, tipo, estado, ultimo_contacto }], total }",
    ),
    # ── Agregadas el 04-09-2026 ──────────────────────────────────────────────
    # Medido: preguntar «¿cuánto le cobro a ELECTROPROYECT?» respondía «no lo
    # encuentro». El problema era que `consultar_personas` busca en /personas,
    # que son PROSPECTOS: las empresas ya dadas de alta viven en otra lista y no
    # había forma de llegar a ellas.
    Herramienta(
        nombre="buscar_empresa",
        descripcion=(
            "Buscar una EMPRESA CLIENTE por su nombre o RUT, y ver su plan, "
            "cuánto se le cobra al mes, si debe algo y cuándo se le facturó por "
            "última vez. Úsala cuando pregunten por un cliente del despacho por "
            "su nombre —«cuánto le cobro a X», «X está al día»—. Para prospectos "
            "que todavía no son clientes, usa consultar_personas."
        ),
        parametros={
            # El nombre TIENE que ser "q": es el que lee el endpoint. Con
            # cualquier otro la URL sale bien formada, el servidor responde 200
            # y devuelve una lista vacía — o sea, falla en silencio y el modelo
            # concluye que la empresa no existe.
            "q": Parametro(
                tipo="string",
                descripcion="Nombre de la empresa o su RUT. Basta una parte del nombre.",
            ),
        },
        endpoint="GET /api/clientes/crm/buscar",
        devuelve="{ empresas: [{ razonSocial, activo }] }",
        campos=("razonSocial", "activo"),
    ),
    Herramienta(
        nombre="consultar_catalogo",
        descripcion=(
            "Ver los PLANES que ofrece el despacho y cuánto cuesta cada uno, "
            "incluidos sus tramos de precio según el nivel de facturación del "
            "cliente, y los servicios disponibles. Úsala cuando pregunten qué "
            "planes hay, cuánto cuesta un plan, o qué servicios se ofrecen."
        ),
        parametros={},
        endpoint="GET /api/clientes/catalogo",
        devuelve=(
            "{ planes: [{ nombre, precioBase, empresas, "
            "tramos: [{ min, max, precioNeto, rrhhGratis }] }], "
            "servicios: [{ nombre, categoria, activo }] }"
        ),
    ),
    # =========================================================================
    # HERRAMIENTAS DE ESCRITURA · WA-002
    # -------------------------------------------------------------------------
    # ⚠️ LAS TRES RUTAS SE VERIFICARON CONTRA EL BACKEND REAL el 10-09-2026,
    # llamándolas y mirando qué devuelven, no deduciéndolo del nombre.
    #
    # LAS CUATRO REGLAS (docs/wa-002-que-la-ia-escriba.md):
    #   1. La IA AGREGA, NO MODIFICA. Puede crear una persona que no existe y
    #      agregar notas. NO puede cambiar el nombre, RUT o correo de una ficha
    #      que ya está, ni borrar nada, ni tocar empresas, cobros o facturas.
    #      Si detecta que un dato está mal, deja una nota diciéndolo.
    #   2. TODO LO QUE ESCRIBE QUEDA MARCADO con `es_ia`. Quien abra la ficha en
    #      tres semanas tiene que poder distinguir qué dijo un cliente por
    #      WhatsApp de qué escribió una persona del equipo.
    #   3. ANTES DE CREAR, BUSCAR. El riesgo más probable no es que la IA
    #      invente datos: es que DUPLIQUE personas. Alguien escribe hoy y vuelve
    #      a escribir en dos semanas desde otro número.
    #   4. SOLO DESDE UNA CONVERSACIÓN REAL. Se habilitan únicamente en el
    #      contexto de WhatsApp. El asistente interno sigue siendo de lectura.
    # =========================================================================
    Herramienta(
        nombre="buscar_persona_por_contacto",
        descripcion=(
            "Buscar si una persona YA EXISTE en el sistema por su teléfono, "
            "correo o nombre. ÚSALA SIEMPRE ANTES de crear un prospecto: si "
            "quien escribe ya está registrado, no se crea otra ficha, se le "
            "agrega una nota a la que ya tiene."
        ),
        parametros={
            "buscar": Parametro(
                tipo="string",
                descripcion="Teléfono, correo o nombre. Basta una parte.",
            ),
        },
        endpoint="GET /api/personas",
        devuelve=("{ personas: [{ id, nombre, nombreCompleto, estado, origen, "
                  "rut, telefonos, correos }], total }"),
        nota="Solo lee. Es el paso previo obligatorio de crear_prospecto.",
    ),
    Herramienta(
        nombre="crear_prospecto",
        descripcion=(
            "Registrar a alguien que escribió por WhatsApp y NO existe todavía "
            "en el sistema. Antes de usarla es OBLIGATORIO llamar a "
            "buscar_persona_por_contacto: si la persona ya está, usa "
            "agregar_nota en su ficha en vez de crear otra. Basta con el "
            "nombre y el teléfono; no interrogues al cliente por más datos."
        ),
        parametros={
            "nombre": Parametro(
                tipo="string",
                descripcion="Cómo se presentó. Es el único dato imprescindible.",
            ),
            "telefono": Parametro(
                tipo="string",
                descripcion="El número desde el que escribe.",
            ),
            "correo": Parametro(
                tipo="string",
                descripcion="Solo si lo dio espontáneamente. No lo pidas.",
            ),
            "necesidad": Parametro(
                tipo="string",
                descripcion="Qué pide, en sus propias palabras.",
            ),
        },
        endpoint="POST /api/personas",
        devuelve="{ persona: { id, nombre, estado, origen } }",
        escribe=True,
        # EN CUARENTENA, NO EN LA CARTERA.
        #
        # Se crea con `origen = 'whatsapp'` para poder filtrarlos en una vista y
        # revisarlos en bloque. Así la captura no se frena esperando a que
        # alguien mire, y los números equivocados o la publicidad no se mezclan
        # con los prospectos de verdad. El campo ya funciona: había 2 con ese
        # origen al 10-09-2026.
        nota="origen='whatsapp' los deja en cuarentena, filtrables y revisables.",
    ),
    Herramienta(
        nombre="agregar_nota",
        descripcion=(
            "Dejar registrado en la ficha de una persona lo que dijo o pidió "
            "por WhatsApp. La nota queda marcada como escrita por la IA. "
            "Úsala también cuando detectes que un dato de la ficha está "
            "equivocado: se anota el hallazgo, NUNCA se corrige el dato."
        ),
        parametros={
            "persona_id": Parametro(
                tipo="string", formato="uuid",
                descripcion="La ficha donde se anota, de la búsqueda previa.",
            ),
            "texto": Parametro(
                tipo="string",
                descripcion="Qué dijo o pidió. Sin interpretar ni adornar.",
            ),
        },
        endpoint="POST /api/personas/:id/notas",
        devuelve="{ nota: { id, texto, autor, esIa, fecha } }",
        escribe=True,
        # Manda `esIa: true`, y entonces el autor queda como «VSV AI».
        #
        # Hasta el 10-09-2026 esto era imposible: la columna `nota.es_ia` existía
        # desde junio y la ficha ya la mostraba, pero el controlador la insertaba
        # FIJA EN FALSE. Había 0 notas marcadas en toda la base.
        nota="Requiere esIa:true en el cuerpo; el autor queda como «VSV AI».",
    ),
]

# =============================================================================
# CONSULTAS DE AGENDA · agregadas el 31-10-2026 para el resumen del día
# =============================================================================
HERRAMIENTAS.append(Herramienta(
    nombre="consultar_reuniones",
    descripcion=(
        "Reuniones agendadas del usuario: título, hora, participantes y "
        "estado. Úsala para «qué reuniones tengo», «a qué hora es la reunión "
        "con X» o «qué tengo hoy»."
    ),
    parametros={
        "cuando": Parametro(tipo="string", valores=["proximas", "pasadas"],
                            descripcion="Por omisión, las próximas."),
        "desde": Parametro(tipo="string", formato="YYYY-MM-DD",
                           descripcion="Inicio del rango (inclusive)."),
        "hasta": Parametro(tipo="string", formato="YYYY-MM-DD",
                           descripcion="Fin del rango (exclusivo): para «hoy», el día siguiente."),
    },
    endpoint="GET /api/reuniones",
    devuelve="{ reuniones: [{ id, titulo, iniciaAt, duracionMin, estado, participantes }] }",
    nota="Verificada contra reuniones.controllers.js (listarReuniones) el 31-10-2026.",
))


# =============================================================================
# ACCIONES CON CONFIRMACIÓN · el asistente interno propone, la persona confirma
# -----------------------------------------------------------------------------
# Implementa docs/acciones.md. Van en una lista APARTE de HERRAMIENTAS a
# propósito: las reglas de WA-002 (tests/test_escritura.py) siguen intactas —
# `describir_herramientas()` por omisión no ofrece escritura— y estas solo
# aparecen cuando el orquestador se arma con `acciones=True`.
#
# La diferencia con crear_prospecto/agregar_nota es la regla 1 de acciones.md:
# NUNCA se ejecutan al pedirlas. El modelo elige la acción, tools/acciones.py la
# PREPARA (resuelve «Matías» a un usuario real, valida fechas) y la persona ve
# una tarjeta con lo que se va a hacer. Solo al pulsar «Confirmar» se escribe.
#
# Los nombres de personas se resuelven en código, no por el modelo: si hay dos
# Matías, se pregunta cuál — no se elige uno al azar.
#
# Rutas y campos verificados contra el backend el 31-10-2026:
#   crearTarea (crm.controllers.js)        titulo, descripcion, responsableId,
#                                          venceAt, prioridad, origen:'ia'
#   crearReunion (reuniones.controllers.js) titulo, descripcion, iniciaAt,
#                                          duracionMin, participantes[]
#   agregarNotaPersona (personas.controllers.js) texto, esIa
# =============================================================================
ACCIONES: list[Herramienta] = [
    Herramienta(
        nombre="crear_tarea",
        descripcion=(
            "Crear una tarea o ticket para alguien del equipo. Se le muestra al "
            "usuario para que confirme antes de crearla."
        ),
        parametros={
            "titulo": Parametro(tipo="string", descripcion="Qué hay que hacer, breve."),
            "responsable": Parametro(
                tipo="string",
                descripcion="Nombre de la persona del equipo, tal como lo dijo. "
                            "Vacío o «yo» si es para quien pregunta."),
            "vence": Parametro(tipo="string", formato="YYYY-MM-DD o YYYY-MM-DDTHH:MM",
                               descripcion="Fecha de entrega, si la dijo."),
            "prioridad": Parametro(tipo="string", valores=["baja", "media", "alta", "critica"],
                                   descripcion="Solo si la dijo. «Urgente» es alta."),
            "descripcion": Parametro(tipo="string", descripcion="Detalle adicional, si lo hay."),
        },
        endpoint="POST /api/crm/tareas",
        devuelve="{ tarea: { id, titulo } }",
        escribe=True,
    ),
    Herramienta(
        nombre="agendar_reunion",
        descripcion=(
            "Agendar una reunión con personas del equipo. Se le muestra al "
            "usuario para que confirme antes de agendarla."
        ),
        parametros={
            "titulo": Parametro(tipo="string", descripcion="Tema de la reunión."),
            "inicio": Parametro(tipo="string", formato="YYYY-MM-DDTHH:MM",
                                descripcion="Fecha y hora de inicio (hora de Chile)."),
            "duracion_min": Parametro(tipo="number", descripcion="Minutos. Por omisión 30."),
            "participantes": Parametro(
                tipo="string",
                descripcion="Nombres del equipo separados por coma, tal como los dijo."),
        },
        endpoint="POST /api/reuniones",
        devuelve="{ reunion: { id, titulo, iniciaAt } }",
        escribe=True,
        nota="No se manda personaId: eso dispara un aviso al cliente por WhatsApp y correo.",
    ),
    Herramienta(
        nombre="anotar_en_ficha",
        descripcion=(
            "Dejar una nota en la ficha de un cliente o prospecto (persona). "
            "Se le muestra al usuario para que confirme antes de guardarla."
        ),
        parametros={
            "persona": Parametro(tipo="string", descripcion="Nombre del cliente o prospecto."),
            "texto": Parametro(tipo="string", descripcion="La nota, tal como la dictó."),
        },
        endpoint="POST /api/personas/:id/notas",
        devuelve="{ nota: { id, texto } }",
        escribe=True,
    ),
]
ACCIONES_POR_NOMBRE: dict[str, Herramienta] = {h.nombre: h for h in ACCIONES}


# =============================================================================
# APRENDER · lo que el equipo le enseña (memory/conocimiento.py)
# -----------------------------------------------------------------------------
# A diferencia de ACCIONES, se ejecutan SIN tarjeta: el usuario lo pidió con
# todas sus letras («aprende que…», «olvida lo de…») y la respuesta muestra lo
# guardado con un botón para deshacer. Una tarjeta para cada cosa que se le
# enseña mataría la conversación — y lo aprendido no toca datos del negocio.
# =============================================================================
APRENDIZAJE: list[Herramienta] = [
    Herramienta(
        nombre="aprender",
        descripcion="Recordar algo que el usuario te enseña, para usarlo en adelante",
        parametros={
            "texto": Parametro(tipo="string",
                               descripcion="Lo aprendido, en una frase clara y autosuficiente."),
            "alcance": Parametro(tipo="string", valores=["equipo", "personal"],
                                 descripcion="equipo (por omisión) o personal si es una preferencia suya."),
        },
        endpoint="POST /api/asistente/conocimiento",
        devuelve="{ conocimiento: { id, texto, alcance } }",
        escribe=True,
    ),
    Herramienta(
        nombre="olvidar",
        descripcion="Dejar de recordar algo que se te enseñó",
        parametros={"que": Parametro(tipo="string", descripcion="De qué se trata, con sus palabras.")},
        endpoint="DELETE /api/asistente/conocimiento/:id",
        devuelve="{ olvidado: { id, texto } }",
        escribe=True,
    ),
]
APRENDIZAJE_POR_NOMBRE: dict[str, Herramienta] = {h.nombre: h for h in APRENDIZAJE}

# El motor propio además le da forma a lo que enseñan («X significa Y»). Se valida con
# esta variante solo en ese camino: al modelo externo no se le describe.
APRENDER_MOTOR = Herramienta(
    nombre="aprender",
    descripcion=APRENDIZAJE[0].descripcion,
    parametros={
        **APRENDIZAJE[0].parametros,
        "tipo": Parametro(tipo="string", valores=["significa", "responde"], descripcion="Qué clase de regla es."),
        "origen": Parametro(tipo="string", descripcion="Lo que dicen o preguntan."),
        "destino": Parametro(tipo="string", descripcion="Lo que significa o lo que hay que responder."),
        "intencion": Parametro(tipo="string", descripcion="Qué se estaba pidiendo, para proponerlo como ejemplo."),
        "reemplaza": Parametro(tipo="string", descripcion="La regla que esta cambia: la persona ya lo confirmó."),
    },
    endpoint="POST /api/asistente/ia/reglas",
    devuelve="{ regla: { id, tipo, origen, destino, alcance } }",
    escribe=True,
)

# =============================================================================
# TODOS LOS MÓDULOS · REQUERIMIENTOS.md (31-10-2026)
# -----------------------------------------------------------------------------
# Una herramienta por cada pregunta que los requerimientos piden poder
# responder. Rutas, parámetros y formas de respuesta verificadas contra los
# controladores ese día. Los PERMISOS no se repiten acá: RRHH, Dashboard,
# auditoría y usuarios exigen Administrador en el backend, y un Consultor recibe
# 403 → el asistente dice «no tienes acceso» (matriz de acceso de REQUERIMIENTOS).
#
# Operación Renta (RF-7) NO tiene herramienta: sus cinco endpoints responden
# «sin implementar» (renta.controllers.js). El prompt lo dice para que el
# asistente no invente un cálculo de impuestos.
# =============================================================================
def _h(nombre, modulo, descripcion, endpoint, parametros=None, **extra) -> Herramienta:
    return Herramienta(nombre=nombre, descripcion=descripcion, endpoint=endpoint,
                       parametros=parametros or {}, devuelve="", modulo=modulo, **extra)


_FECHA = dict(tipo="string", formato="YYYY-MM-DD")
_PERIODO = Parametro(tipo="string", formato="YYYY-MM", descripcion="Mes. Por omisión el actual.")

HERRAMIENTAS += [
    # ── Contabilidad · RF-3, RF-4, RF-14.1 ───────────────────────────────────
    _h("consultar_resumen_empresa", "contabilidad",
       "Ingresos y gastos del mes, DTE emitidos y empleados activos de la empresa seleccionada",
       "GET /api/dashboard", empresa_param="empresaId", omitir=("chartData",)),
    _h("consultar_reportes", "contabilidad",
       "KPIs de la empresa seleccionada en un rango: ventas y compras netas, margen bruto",
       "GET /api/reporteria/dashboard", {"desde": Parametro(**_FECHA), "hasta": Parametro(**_FECHA)},
       empresa_param="empresaId"),
    _h("consultar_balance", "contabilidad",
       "Balance general y estado de resultados (activos, pasivos, utilidad, margen)",
       "GET /api/accounting/balance",
       {"anio": Parametro(tipo="string", formato="YYYY"), "mes": Parametro(tipo="string", formato="MM"),
        "desde": Parametro(**_FECHA), "hasta": Parametro(**_FECHA)},
       empresa_param="empresaId", omitir=("libroMayor",)),
    _h("consultar_asientos", "contabilidad",
       "Comprobantes y asientos contables registrados; search filtra por glosa o número",
       "GET /api/accounting/journal-entries", {"search": Parametro(tipo="string")},
       empresa_param="empresaId", campos=("fecha", "numero", "descripcion>glosa", "debe", "haber", "estado")),
    _h("consultar_plan_cuentas", "contabilidad", "Plan de cuentas de la empresa",
       "GET /api/accounting/chart-of-accounts", empresa_param="empresaId",
       campos=("codigo", "descripcion>cuenta", "tipo_cuenta")),
    _h("consultar_libro", "contabilidad", "Libro de ventas o de compras en un rango, con totales",
       "GET /api/reporteria/libro/:libro",
       {"libro": Parametro(tipo="string", valores=["ventas", "compras"]),
        "desde": Parametro(**_FECHA), "hasta": Parametro(**_FECHA)},
       empresa_param="empresaId", omitir=("documentos",),
       # Formas reales del 04-11-2026: `porRut` y `porMes`. Sin «nombre» la lista salía
       # con el RUT como única identificación, y el RUT no tiene por qué salir.
       campos=("nombre", "mes", "documentos", "afecto", "exento", "iva", "total")),
    _h("consultar_cuentas_por_cobrar_pagar", "contabilidad",
       "Saldos pendientes por cliente (cobrar) o por proveedor (pagar), con antigüedad",
       "GET /api/reporteria/cuentas/:lado", {"lado": Parametro(tipo="string", valores=["cobrar", "pagar"])},
       empresa_param="empresaId", omitir=("partidas", "tramosDef")),

    # ── Facturación · RF-5 ───────────────────────────────────────────────────
    _h("consultar_documentos_emitidos", "facturacion",
       "Facturas, boletas y notas emitidas (las más recientes primero): folio, tipo, monto, cliente",
       "GET /api/dte-consulta/historial", empresa_param="empresa_id",
       campos=("folio", "tipo_dte", "fecha_emision", "razon_social", "monto_neto", "monto_total")),
    _h("consultar_documentos_recibidos", "facturacion",
       "Facturas de compra recibidas de proveedores (las más recientes primero)",
       "GET /api/dte-consulta/compras", empresa_param="empresa_id",
       campos=("folio", "tipo_dte", "fecha_emision", "razon_social_proveedor>razon_social", "monto_neto", "monto_total")),

    # ── Cobranza por empresa · 04-11-2026 ────────────────────────────────────
    # Lo que `consultar_deudas` no dice: quién debe y cuánto se le cobra a cada uno.
    # Módulo propio y sin palabras en MODULOS: al modelo externo no se le ofrece, para
    # no gastarle cuota; el motor propio la usa como segundo paso.
    _h("consultar_cobros", "cobranza",
       "Cobros por empresa: plan, monto neto, con IVA, estado, cuánto falta y vencimiento",
       "GET /api/cobros",
       {"vencidos": Parametro(tipo="boolean", descripcion="Solo los vencidos, de cualquier período."),
        "periodo": _PERIODO},
       omitir=("anuladas",),
       campos=("razonSocial", "plan", "montoEsperado", "montoBruto", "estado", "falta", "vencido",
               "fechaVencimiento", "folio", "periodo")),

    # ── Tributario · F29 y Previred de la cartera ────────────────────────────
    _h("consultar_f29", "tributario",
       "Declaraciones F29 (IVA) de la cartera en un mes: estado, vencimiento, total a pagar, responsable",
       "GET /api/iva", {"periodo": _PERIODO},
       campos=("razon_social", "estado", "vencimiento", "total_pagar", "iva_pagar", "responsable_nombre",
               "moroso", "fuera_de_plazo")),
    _h("consultar_previred", "tributario",
       "Planillas Previred (cotizaciones) de la cartera en un mes: estado, trabajadores, total a pagar",
       "GET /api/previred", {"periodo": _PERIODO},
       campos=("razon_social", "estado", "vencimiento", "trabajadores", "total_pagar", "responsable_nombre")),

    # ── RRHH · RF-6 (solo Administrador en el backend) ───────────────────────
    _h("consultar_rrhh", "rrhh",
       "Resumen de RRHH de la empresa: empleados, masa salarial, contratos nuevos, finiquitos",
       "GET /api/rrhh/metrics", empresa_param="empresaId"),
    _h("consultar_trabajadores", "rrhh", "Trabajadores de la empresa con cargo, contrato y fecha de ingreso",
       "GET /api/rrhh/trabajadores", empresa_param="empresaId",
       campos=("nombre", "cargo", "tipoContratoLabel", "fechaIngreso", "estado")),
    _h("consultar_liquidaciones", "rrhh", "Liquidaciones de sueldo de un mes: trabajador, estado, líquido",
       "GET /api/rrhh/liquidaciones", {"periodo": _PERIODO}, empresa_param="empresaId",
       campos=("empleado", "cargo", "periodo", "estado", "liquido", "totalHaberes", "totalDescuentos")),

    # ── Bancos y caja · RF-9 ─────────────────────────────────────────────────
    _h("consultar_cuentas_bancarias", "bancos", "Cuentas bancarias registradas de la empresa",
       "GET /api/bancos/cuentas", empresa_param="empresaId", omitir=("bancos", "tipos"),
       campos=("banco", "banco_nombre", "tipo", "alias", "moneda", "movimientos", "por_conciliar")),
    _h("consultar_movimientos_bancarios", "bancos",
       "Movimientos de cartola (cargos, abonos, saldo) y si están conciliados",
       "GET /api/bancos/movimientos", empresa_param="empresaId",
       campos=("fecha", "banco", "descripcion>glosa", "cargo", "abono", "saldo", "estado")),
    _h("consultar_caja", "bancos", "Movimientos de caja (ingresos y egresos en efectivo)",
       "GET /api/caja", {"desde": Parametro(**_FECHA), "hasta": Parametro(**_FECHA),
                         "tipo": Parametro(tipo="string", valores=["ingreso", "egreso"])},
       empresa_param="empresaId", campos=("fecha", "tipo", "monto", "medio_pago", "nombre", "glosa")),

    # ── Administración · RF-10, RF-11, RF-14 (solo Administrador) ────────────
    _h("consultar_resumen_administracion", "admin",
       "Totales de empresas (activas, incompletas, sin plan, sin responsable) y de usuarios por rol",
       "GET /api/companies/resumen-admin"),
    _h("consultar_usuarios", "admin", "Usuarios del sistema con su rol y si están activos",
       "GET /api/users", {"search": Parametro(tipo="string", descripcion="Nombre a buscar.")},
       campos=("nombre", "rol", "activo")),
    _h("consultar_auditoria", "admin",
       "Quién hizo qué y cuándo (bitácora): emisiones, envíos, cambios, eliminaciones",
       "GET /api/auditoria",
       {"desde": Parametro(**_FECHA), "hasta": Parametro(**_FECHA),
        "modulo": Parametro(tipo="string", descripcion="facturacion, correos, cobros, empresas, usuarios…"),
        "usuario": Parametro(tipo="string", descripcion="Nombre de quien lo hizo."),
        "q": Parametro(tipo="string", descripcion="Texto a buscar en la descripción.")},
       campos=("fecha", "usuario_nombre", "modulo", "accion", "descripcion>que", "resultado")),
]

# Qué palabras activan cada módulo. Generosas a propósito: incluir una
# herramienta de más cuesta ~60 tokens; que falte hace que el asistente diga
# «no tengo ese dato» cuando sí lo tenía.
MODULOS: dict[str, str] = {
    "contabilidad": r"contab|balance|asiento|comprobante|plan de cuenta|cuenta contable|libro|"
                    r"estado de resultado|utilidad|p[eé]rdida|ganancia|activos?\b|pasivo|patrimonio|"
                    r"ventas|compras|margen|ingreso|gasto|por cobrar|por pagar|proveedor|"
                    r"c[oó]mo va la empresa|dashboard|resumen de la empresa",
    "facturacion": r"factur|boleta|\bdte|folio|nota de (cr[eé]dito|d[eé]bito)|gu[ií]a de despacho|"
                   r"emit|exenta|documentos? (emitido|recibido|tributario)",
    "tributario": r"f-?29|\biva\b|impuesto|\bsii\b|declaraci|previred|cotizaci|\bppm\b|renta",
    "rrhh": r"rrhh|recursos humanos|trabajador|empleado|personal|sueldo|liquidaci|remuneraci|"
            r"contrato|finiquito|vacacion|n[oó]mina|masa salarial|dotaci",
    "bancos": r"banco|cartola|movimiento|cuenta corriente|transferencia|abono|cargo|saldo|"
              r"conciliaci|caja|efectivo",
    "admin": r"usuario|administraci|auditor|bit[aá]cora|qui[eé]n (hizo|cambi|modific|elimin|borr|emiti|envi)|"
             r"historial de cambios|\broles?\b|permiso|empresas (incompletas|sin|activas)|cu[aá]ntas empresas",
}


def modulos_de(texto: str) -> set[str]:
    import re
    t = (texto or "").lower()
    return {m for m, patron in MODULOS.items() if re.search(patron, t)}


def de_modulos(modulos: set[str]) -> list[Herramienta]:
    return [h for h in HERRAMIENTAS if h.modulo in modulos]


POR_NOMBRE: dict[str, Herramienta] = {h.nombre: h for h in HERRAMIENTAS}

NOMBRES: list[str] = [h.nombre for h in HERRAMIENTAS]


def solo_lectura() -> list[Herramienta]:
    """Las que NO escriben. Es lo que se carga en el asistente interno, donde
    cualquiera puede escribir cualquier cosa en el cuadro de texto.

    Las de escritura se habilitan únicamente con una conversación de WhatsApp
    identificada detrás (regla 4 de WA-002)."""
    return [h for h in HERRAMIENTAS if not h.escribe]


def permitidas(*, incluir_escritura: bool = False, acciones: bool = False,
               modulos: set[str] | None = None, aprendizaje: bool = False) -> dict[str, Herramienta]:
    """Lo que el orquestador acepta ejecutar en un contexto. Va de la mano con
    lo que se describe en el prompt: si el modelo pide algo que NO se le
    ofreció (una inyección en el texto, un nombre de otro contexto), se rechaza
    en la validación en vez de llegar a la API."""
    base = [h for h in (HERRAMIENTAS if incluir_escritura else solo_lectura())
            if h.modulo == "general" or h.modulo in (modulos or set())]
    todas = base + (ACCIONES if acciones else []) + (APRENDIZAJE if aprendizaje else [])
    return {h.nombre: h for h in todas}


def describir_acciones() -> str:
    """Formato compacto, una línea por acción. El prompt viaja dos veces por
    pregunta y la capa gratuita de Groq cuenta tokens por minuto: el formato
    largo de `describir()` costaba ~350 tokens más por llamada."""
    def param(n: str, p: Parametro) -> str:
        tipo = p.formato or ("|".join(p.valores) if p.valores else p.tipo)
        return f"{n}: {tipo}"
    return "\n".join(
        f"· {h.nombre}({', '.join(param(n, p) for n, p in h.parametros.items())})"
        f" — {h.descripcion.split('. Se le muestra')[0]}."
        for h in ACCIONES
    )


def describir_modulos(modulos: set[str]) -> str:
    """Compacto, una línea por herramienta (mismo motivo que describir_acciones)."""
    def param(n: str, p: Parametro) -> str:
        tipo = p.formato or ("|".join(p.valores) if p.valores else p.tipo)
        return f"{n}: {tipo}"
    return "\n".join(
        f"· {h.nombre}({', '.join(param(n, p) for n, p in h.parametros.items())}) — {h.descripcion}."
        for h in de_modulos(modulos)
    )


def describir_herramientas(incluir_escritura: bool = False) -> str:
    """Lo que se le pasa al modelo. Se arma desde el catálogo para que no puedan
    separarse: si se agrega una herramienta acá, el modelo la ve enseguida.

    POR OMISIÓN NO INCLUYE LAS DE ESCRITURA. Que haya que pedirlas
    explícitamente es la garantía: si alguien monta un asistente nuevo y se
    olvida del parámetro, sale de solo lectura, que es el lado seguro."""
    cuales = HERRAMIENTAS if incluir_escritura else solo_lectura()
    # Las de módulo se describen aparte, solo cuando la pregunta las necesita.
    return "\n\n".join(h.describir() for h in cuales if h.modulo == "general")
