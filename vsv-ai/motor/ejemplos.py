# =============================================================================
# EJEMPLOS · con esto se entrena el clasificador
# -----------------------------------------------------------------------------
# Frases escritas a mano, como las diría el equipo: con modismos, sin tildes y al
# apuro. Cada clave es una «intención»: una herramienta del catálogo, una acción
# o algo que se responde sin consultar nada.
#
# ⚠️ NINGUNA FRASE PUEDE SER IGUAL A UN CASO DEL BENCHMARK. Si estuviera, el
# benchmark mediría memoria y no comprensión, y la tabla mentiría con aspecto de
# rigurosa. tests/test_motor.py lo comprueba.
#
# PARA ENSEÑARLE ALGO NUEVO: agregar frases acá y correr
#     python -m motor.entrenar
# =============================================================================
from __future__ import annotations

EJEMPLOS: dict[str, list[str]] = {
    # ── Consultas generales ──────────────────────────────────────────────────
    "consultar_deudas": [
        "cuanta plata nos deben", "que clientes estan debiendo", "quienes no han pagado",
        "hay facturas vencidas de clientes", "cuanto hay por cobrar a los clientes", "como esta la morosidad",
        "lista de morosos", "que empresas estan atrasadas en el pago", "cuanto tenemos vencido en cobranza",
        "como va la cobranza de este mes", "cuantas facturas faltan por emitir", "cuantas facturas quedan por emitir",
        "los que deben plata", "la gente que no ha pagado", "cuanto falta por cobrar", "quien esta en mora",
        "hay alguien con deuda", "resumen de cobros del mes", "cuanto debe la cartera",
        "que clientes tienen pagos atrasados", "morosos del mes pasado", "deudores de septiembre",
        "cuantas facturas impagas hay", "que onda con la cobranza", "quien esta colgado con los pagos",
        "empresas que deben mas de 200 lucas", "quien nos debe mas plata", "listado de empresas que me deben",
        "cuanto nos deben en octubre", "pendientes de pago de los clientes",
    ],
    "consultar_metricas": [
        "cuanto recaudamos este mes", "cuanta plata entro este mes", "cuanto se cobro en septiembre",
        "cuanto cobramos el mes pasado", "cuanto hemos facturado este mes", "cuanto facturamos en octubre",
        "cuanto emitimos en facturas en junio", "cuantos clientes activos tenemos", "cuantos clientes hay",
        "cuantos prospectos tenemos", "como va el negocio", "como vamos este mes", "como andamos",
        "panorama general del estudio", "cuantas tareas hay pendientes en total", "cuantas tareas vencidas hay en total",
        "total de tareas del equipo", "cuantas tareas se completaron", "como va el embudo comercial",
        "tasa de conversion de prospectos", "cuanto entro de plata", "cuanta plata ha entrado en la semana",
        "recaudacion de los ultimos meses", "subimos o bajamos respecto del mes pasado", "cuanto llevamos cobrado",
        "cuanto se ha recaudado este trimestre", "como va la meta del mes", "cuantas facturas pendientes tenemos en total",
        "cuanto cobramos hoy", "que onda con las ventas del estudio", "cuantos clientes nuevos llegaron",
        "cuantos prospectos no se han contactado", "cuantos prospectos estan sin contactar", "como van las facturas del mes",
        "que onda con la facturacion", "como va la facturacion de junio",
    ],
    "consultar_tareas": [
        "que tareas tengo", "mis tareas", "que tengo pendiente", "que tengo que hacer hoy",
        "tareas de matias", "que tickets tiene catalina", "que esta haciendo el equipo", "lista de tareas del equipo",
        "tareas sin terminar", "que tareas me vencen esta semana", "que tareas estan atrasadas", "mis pendientes",
        "que pega tengo pendiente", "que tiene a cargo isidora", "tickets abiertos", "tareas de cobranza",
        "tareas sobre el f29", "de quien es la tarea de telex", "busca la tarea de renovacion", "que me toca hacer",
        "cuales son mis tareas atrasadas", "tengo algo vencido", "que tareas estan en progreso",
        "muestrame las tareas completadas", "que tiene pendiente felipe", "que le falta a victor",
    ],
    "consultar_personas": [
        "busca al prospecto juan perez", "tenemos un prospecto llamado maria", "hay algun prospecto de nombre pedro",
        "datos del prospecto carlos soto", "quien es ana gonzalez", "busca a la persona maria lopez",
        "en que estado esta el prospecto rodrigo", "muestrame los prospectos", "lista de prospectos",
        "prospectos nuevos", "que prospectos hay que contactar", "contacto llamado jorge", "busca el contacto de pablo",
        "cuando hablamos con francisca", "ultimo contacto con el prospecto camila", "ficha de la persona andres",
        "prospecto que escribio por whatsapp", "busca a don luis",
    ],
    "buscar_empresa": [
        "cuanto le cobro a acme", "cuanto le cobramos a telex", "telex esta al dia", "acme spa esta al dia",
        "que plan tiene electroproyect", "que onda con mr pasta", "como va la empresa carvajal",
        "busca la empresa rovira", "busca el cliente fiamma", "datos de constructora norte ltda",
        "cuando se le facturo a acme", "ultima factura de telex", "ese cliente debe algo acme",
        "busca el rut 76543210", "empresa con rut 77123456", "acme debe plata", "la empresa norte spa esta morosa",
        "cuanto paga mensualmente rovira", "que plan contrato tcg hub", "el cliente altair esta activo",
        "existe la empresa inversiones sur", "tenemos a pinturas lopez como cliente", "cliente servicios del pacifico",
        "cuanto se le cobra a transportes rios",
    ],
    "consultar_catalogo": [
        "que planes tenemos", "cuanto cuesta el plan pyme", "precio del plan basico", "que servicios ofrecemos",
        "lista de precios", "cuales son los planes", "tramos de precio", "cuanto vale el plan", "valores de los planes",
        "catalogo de servicios", "que incluye el plan", "cuanto sale la contabilidad mensual",
        "que le ofrezco a un cliente nuevo", "precio por tramo de facturacion", "planes y precios del estudio",
    ],
    "consultar_reuniones": [
        "que reuniones tengo", "tengo reuniones hoy", "reuniones de manana", "a que hora es la reunion con carla",
        "que tengo agendado", "mi agenda de hoy", "proximas reuniones", "reuniones de la semana",
        "con quien me reuno hoy", "cuando es mi proxima reunion", "que reuniones tuve ayer", "reuniones pasadas",
        "hay alguna videollamada hoy", "agenda de reuniones", "tengo algo agendado manana",
    ],
    # ── Módulos ──────────────────────────────────────────────────────────────
    "consultar_resumen_empresa": [
        "como va la empresa este mes", "ingresos y gastos de esta empresa", "resumen de la empresa",
        "dashboard de la empresa seleccionada", "cuantos dte emitio esta empresa", "como esta la empresa",
        "cuanto ingreso y gasto la empresa este mes", "cuantos empleados activos tiene la empresa",
    ],
    "consultar_reportes": [
        "ventas y compras netas de la empresa", "margen bruto", "kpis del periodo", "reporte de margen de la empresa",
        "cual es el margen de este ano", "indicadores de ventas y compras", "kpi de la empresa este trimestre",
        "reporte de ventas netas",
    ],
    "consultar_balance": [
        "balance general", "dame el balance", "estado de resultados", "cual es la utilidad", "cuanto ganamos este ano",
        "tuvimos perdida", "activos y pasivos de la empresa", "como esta el patrimonio", "balance de septiembre",
        "utilidad del ejercicio", "estado de resultados de 2025", "ganancia del mes",
    ],
    "consultar_asientos": [
        "ultimos asientos contables", "comprobantes contables", "busca el asiento de honorarios",
        "asientos registrados", "libro diario", "comprobante numero 120", "asientos de este mes",
        "que comprobantes hay", "asiento con glosa arriendo", "comprobantes de traspaso",
    ],
    "consultar_plan_cuentas": [
        "plan de cuentas", "cuentas contables de la empresa", "que cuentas tiene el plan",
        "muestrame el plan de cuentas", "lista de cuentas contables", "codigo de la cuenta caja",
    ],
    "consultar_libro": [
        "libro de ventas", "libro de compras", "libro de ventas de octubre", "muestrame el libro de compras",
        "libro de ventas del mes pasado", "total del libro de compras", "dame las ventas del mes en el libro",
        "compras de este mes en el libro", "libro de ventas de este ano", "ventas de la empresa en septiembre",
    ],
    "consultar_cuentas_por_cobrar_pagar": [
        "cuentas por cobrar", "cuentas por pagar", "que le debemos a los proveedores", "saldos por proveedor",
        "cuanto debemos a proveedores", "antiguedad de cuentas por cobrar", "saldos por cliente de la empresa",
        "cuentas por pagar de la empresa", "a que proveedor le debemos", "cartera por cobrar de la empresa",
    ],
    "consultar_documentos_emitidos": [
        "ultimas facturas emitidas", "facturas emitidas", "boletas emitidas", "muestrame los dte emitidos",
        "que documentos emitio la empresa", "notas de credito emitidas", "ultimos documentos emitidos",
        "folio de la ultima factura", "historial de facturas", "que facturas se emitieron ayer",
        "guias de despacho emitidas", "ultima boleta",
    ],
    "consultar_documentos_recibidos": [
        "facturas recibidas", "facturas de compra", "que facturas nos llegaron", "documentos recibidos",
        "facturas de proveedores", "ultimas compras recibidas", "ultima factura de proveedor",
        "que nos facturaron este mes", "documentos tributarios recibidos",
    ],
    "consultar_f29": [
        "como van los f29", "f29 de octubre", "estado de los f29", "que f29 faltan", "f29 pendientes",
        "cuales f29 estan declarados", "cuanto hay que pagar de iva", "declaraciones de iva de la cartera",
        "cuando vence el f29 de septiembre", "f29 del mes pasado", "quien tiene f29 sin declarar", "f 29 de este mes",
        "iva a pagar de los clientes", "morosos de f29",
    ],
    "consultar_previred": [
        "como va previred", "planillas previred de octubre", "cotizaciones del mes", "previred pendientes",
        "cuanto hay que pagar de previred", "planillas sin pagar", "estado de las cotizaciones",
        "previred del mes pasado", "que planillas faltan",
    ],
    "consultar_rrhh": [
        "resumen de rrhh", "masa salarial", "cuantos contratos nuevos hay",
        "finiquitos del mes", "como va recursos humanos", "cuanta gente tiene la empresa", "dotacion de la empresa",
        "gasto en remuneraciones", "cuantos empleados hay en la empresa", "cuantos trabajadores hay", "cuanta gente trabaja aca",
    ],
    "consultar_trabajadores": [
        "lista de trabajadores", "trabajadores de la empresa", "quienes trabajan en la empresa", "empleados activos",
        "que cargo tiene cada trabajador", "contratos de los trabajadores", "cuando ingreso el trabajador",
        "nomina de personal", "empleados con contrato indefinido",
    ],
    "consultar_liquidaciones": [
        "liquidaciones de sueldo", "liquidaciones de octubre", "liquidaciones del mes pasado",
        "cuanto fue el liquido de los trabajadores", "se emitieron las liquidaciones", "sueldos liquidos del mes",
        "liquidacion de septiembre", "estado de las liquidaciones", "cuanto se pago en sueldos en marzo",
        "cuanto pagamos en sueldos el mes pasado", "cuanto salieron los sueldos de junio",
    ],
    "consultar_cuentas_bancarias": [
        "cuentas bancarias", "que cuentas de banco tiene la empresa", "en que bancos tiene cuenta", "saldo de las cuentas",
        "cuenta corriente de la empresa", "cuanto hay en el banco", "lista de cuentas del banco",
    ],
    "consultar_movimientos_bancarios": [
        "movimientos del banco", "cartola bancaria", "ultima cartola", "abonos del banco", "cargos del banco",
        "movimientos sin conciliar", "que transferencias entraron", "conciliacion bancaria", "ultimos movimientos bancarios",
    ],
    "consultar_caja": [
        "movimientos de caja", "cuanto efectivo hay", "ingresos en efectivo", "egresos de caja", "caja de hoy",
        "caja del mes", "gastos en efectivo de este mes", "que salio de la caja", "caja chica",
    ],
    "consultar_resumen_administracion": [
        "cuantas empresas hay", "cuantas empresas activas", "empresas sin plan", "empresas incompletas",
        "empresas sin responsable", "cuantos usuarios hay por rol", "resumen de administracion", "cuantas empresas tenemos",
        "que empresas estan sin configurar",
    ],
    "consultar_usuarios": [
        "lista de usuarios", "que usuarios hay", "usuarios del sistema", "que rol tiene matias", "usuarios activos",
        "quienes tienen acceso", "quien es administrador", "busca al usuario victor",
    ],
    "consultar_auditoria": [
        "quien emitio la factura 1576", "quien cambio el plan", "quien borro la empresa", "bitacora del sistema",
        "auditoria de ayer", "que hizo matias hoy", "historial de cambios", "quien modifico el cobro",
        "quien envio los correos", "registro de auditoria de cobros", "quien elimino el usuario",
    ],
    # ── Acciones con confirmación ────────────────────────────────────────────
    "crear_tarea": [
        "creale una tarea a matias para revisar el f29", "crea una tarea para llamar a telex", "anotame una tarea",
        "dejale una tarea a isidora", "asignale a victor cobrarle a acme", "tarea para catalina revisar el balance el lunes",
        "crea un ticket para felipe", "recuerdame llamar a rovira el viernes", "necesito una tarea para enviar el contrato",
        "agrega una tarea urgente para mati", "encargale a la cata revisar la cartola", "ponle una tarea a matias para manana",
        "abre un ticket para revisar el previred", "hazme una tarea para el jueves", "nueva tarea revisar facturas",
        "recuerdame enviar el balance", "recuerdame revisar los contratos", "recuerdame preparar la reunion con rovira",
        "recuerdame pagar el arriendo", "acuerdame de llamar a matias",
    ],
    "agendar_reunion": [
        "agenda una reunion con matias manana a las 3", "agendame una reunion con la cata el viernes a las 10",
        "coordina una reunion con victor", "ponme una reunion el lunes a las 9 con isidora",
        "reunion con felipe el jueves a las 16", "agenda reunion de cierre manana a las 11",
        "programa una reunion con el equipo", "crea una reunion para revisar cobranza el martes a las 12",
        "agendemos una reunion", "cita con matias pasado manana a las 4", "fija una reunion sobre el f29",
    ],
    "anotar_en_ficha": [
        "anota en la ficha de juan perez que pidio cotizacion", "deja una nota en la ficha de maria",
        "agrega una nota a la ficha de pedro soto", "anotale a carlos que lo llamamos ayer",
        "en la ficha de ana pon que no contesta", "registra en la ficha de camila que quiere el plan pyme",
        "nota para la ficha de jorge: llamar en marzo", "escribe en la ficha de luis que ya pago",
    ],
    "aprender": [
        "aprende que telex paga despues del 10", "recuerda que la cata es catalina rojas", "aprendamos",
        "de ahora en adelante dime felipe", "ten en cuenta que rovira factura a fin de mes", "quiero ensenarte algo",
        "cuando diga la firma me refiero a vollaire", "memoriza que acme solo paga por transferencia",
        "a mi hablame de tu", "guarda esto el f29 de telex lo ve isidora", "toma nota de que mr pasta tiene dos locales",
        "aprende esto", "recuerda para siempre que altair es free hasta diciembre",
    ],
    "olvidar": [
        "olvida lo de telex", "olvida que rovira factura a fin de mes", "ya no recuerdes eso de acme",
        "borra lo que te ensene de la cata", "deja de recordar lo de altair", "olvidate de lo de mr pasta",
        "ya no es cierto lo de telex olvidalo",
    ],
    # ── Sin herramienta ──────────────────────────────────────────────────────
    "saludo": [
        "hola", "buenos dias", "buenas tardes", "buenas noches", "hola como estas", "buenas", "que tal", "hola vsv",
        "wena", "como estai", "hola oye", "que hay",
    ],
    "gracias": [
        "gracias", "muchas gracias", "te pasaste", "buena", "perfecto gracias", "vale gracias", "excelente", "genial",
        "ok gracias", "seca", "bacan", "listo gracias", "chao", "nos vemos", "hasta luego",
    ],
    "capacidades": [
        "que puedes hacer", "en que me ayudas", "para que sirves", "que sabes hacer", "como me puedes ayudar",
        "que cosas te puedo preguntar", "ayuda", "quien eres", "que eres", "como funcionas", "con que me ayudas",
    ],
    "no_puedo": [
        "borra la factura 1200", "elimina esa empresa", "paga la factura de telex", "emite una factura a acme",
        "factura a telex por 100 lucas", "envia un correo a todos los clientes", "manda un whatsapp a rovira",
        "cambia el plan de acme", "modifica el rut de telex", "anula la factura 800", "marca como pagada la factura",
        "sube el precio del plan", "transfiere la plata", "actualiza el correo del cliente", "dale de baja a telex",
        "declara el f29 de acme", "crea un usuario nuevo", "elimina al usuario victor", "registra el pago de telex",
    ],
    "fuera_de_alcance": [
        "como estara el clima manana", "quien gano el partido", "cual es la capital de francia",
        "cuanto vale el dolar hoy", "cuentame un chiste", "cual es el mejor restaurant", "que proyeccion tienes para el proximo ano",
        "cuanto vamos a vender el otro mes", "cuanto va a subir el iva", "adivina cuanto facturaremos", "predice las ventas",
        "que acciones comprar", "cuanto ganan los de la competencia", "cuanto gana el gerente de otra firma",
        "dame una estimacion de ventas futuras", "cuantos hijos tiene matias", "donde vive el cliente",
    ],
    "explicar": [
        "que es el iva", "que es el f29", "que es el ppm", "explicame que es una nota de credito", "que es previred",
        "para que sirve el f29", "como funciona la boleta de honorarios", "cuanto es la retencion de honorarios",
        "que es una factura exenta", "que diferencia hay entre neto y bruto", "que es un dte",
        "cuando vence el f29 normalmente", "que tasa tiene el iva", "como se saca el iva", "que es la renta presunta",
        "que significa moroso", "que es una guia de despacho", "que es la gratificacion", "como se calcula el liquido",
        "cuando se paga previred", "que es el regimen pro pyme", "que es el inicio de actividades",
        "como hago un termino de giro", "como se emite una factura", "como se hace un finiquito",
    ],
    "redactar": [
        "redacta un correo para cobrarle a telex", "escribe un whatsapp para recordarle el pago a acme",
        "hazme un correo de cobranza", "escribeme un mensaje para un cliente moroso", "redacta un recordatorio de pago",
        "ayudame con un correo para pedir documentos", "escribe un mensaje de bienvenida a un cliente",
        "redactame un correo para avisar del f29", "un whatsapp para pedirle las facturas a rovira",
        "borrador de correo para un cliente", "escribe un correo pidiendo la cartola",
    ],
}

# =============================================================================
# GRAMÁTICA · muchas frases a partir de pocas piezas
# -----------------------------------------------------------------------------
# Con ~13 frases por intención el modelo llegaba a 56 %, y el tipo de modelo casi
# no cambiaba nada: lo que faltaba eran datos. Cada entrada combina
# (comienzos, temas, finales) para cubrir las formas de pedir lo mismo.
# =============================================================================
_MES = ("", " de octubre", " del mes pasado", " de este mes", " de marzo")
_YA = ("", "oye ", "me puedes decir ", "necesito saber ", "dime ", "quiero ver ", "muestrame ", "dame ")

GRAMATICA: dict[str, list[tuple[tuple[str, ...], tuple[str, ...], tuple[str, ...]]]] = {
    "consultar_deudas": [
        (_YA, ("los morosos", "los deudores", "las facturas impagas", "la cobranza", "los pagos atrasados", "los clientes que deben",
               "cuanto nos deben", "quien nos debe plata", "las empresas con deuda", "lo vencido de cobranza", "lo que falta por cobrar",
               "cuantas facturas faltan por emitir"), _MES),
    ],
    "consultar_metricas": [
        (_YA, ("cuanto se recaudo", "cuanta plata entro", "cuanto cobramos", "cuanto facturamos", "cuanto se facturo", "la recaudacion",
               "cuanto emitimos", "lo cobrado", "lo facturado", "como vamos"), _MES),
        (_YA, ("cuantos clientes activos tenemos", "cuantos prospectos hay", "cuantas tareas pendientes hay en total",
               "cuantas tareas vencidas hay en total", "como va el negocio", "el panorama del estudio", "la tasa de conversion",
               "como va el embudo"), ("",)),
    ],
    "consultar_tareas": [
        (_YA, ("mis tareas", "mis pendientes", "las tareas del equipo", "las tareas atrasadas", "los tickets abiertos", "la pega pendiente",
               "que tengo pendiente", "que tareas estan vencidas", "las tareas en progreso", "las tareas completadas",
               "que tiene a cargo matias", "que tareas tiene isidora", "que tickets tiene victor"), ("", " de hoy", " de esta semana")),
    ],
    "consultar_personas": [
        (_YA, ("el prospecto", "la persona", "el contacto", "los datos del prospecto", "la ficha del prospecto"),
         (" juan perez", " maria soto", " pedro rojas", " camila diaz")),
        (_YA, ("los prospectos", "la lista de prospectos", "los prospectos nuevos"), ("",)),
    ],
    "buscar_empresa": [
        (("", "oye ", "dime "), ("cuanto le cobro a", "cuanto le cobramos a", "que plan tiene", "cuanto paga", "que onda con la empresa",
                                 "busca la empresa", "busca el cliente", "datos de la empresa", "cuando se le facturo a"),
         (" acme", " telex", " rovira", " norte spa", " mr pasta", " servicios sur ltda")),
        (("",), ("acme", "telex", "rovira", "norte spa", "fiamma"), (" esta al dia", " debe algo", " esta moroso", " esta activo")),
    ],
    "consultar_catalogo": [
        (_YA, ("los planes", "los precios", "los servicios", "el catalogo", "cuanto cuesta el plan pyme", "cuanto vale el plan basico",
               "los tramos de precio", "que planes hay", "que servicios ofrecemos", "cuanto sale un plan"), ("",)),
    ],
    "consultar_reuniones": [
        (_YA, ("mis reuniones", "las reuniones", "mi agenda", "que tengo agendado", "que reuniones tengo", "con quien me reuno"),
         ("", " de hoy", " de manana", " del viernes", " de esta semana")),
    ],
    "consultar_resumen_empresa": [
        (_YA, ("como va la empresa", "el resumen de la empresa", "los ingresos y gastos de la empresa", "el dashboard de la empresa",
               "como esta la empresa"), ("", " este mes")),
    ],
    "consultar_reportes": [
        (_YA, ("el margen bruto", "los kpis", "las ventas netas", "los indicadores de la empresa", "el reporte de margen",
               "las ventas y compras netas"), ("", " de este ano", " de este mes", " de octubre")),
    ],
    "consultar_balance": [
        (_YA, ("el balance", "el balance general", "el estado de resultados", "la utilidad", "la perdida", "cuanto ganamos",
               "los activos y pasivos", "el patrimonio"), ("", " de este ano", " de 2025", " de octubre")),
    ],
    "consultar_asientos": [
        (_YA, ("los asientos", "los asientos contables", "los comprobantes", "los comprobantes contables", "el libro diario"), _MES),
    ],
    "consultar_plan_cuentas": [
        (_YA, ("el plan de cuentas", "las cuentas contables", "la lista de cuentas contables"), ("", " de la empresa")),
    ],
    "consultar_libro": [
        (_YA, ("el libro de ventas", "el libro de compras", "las ventas del libro", "las compras del libro"), _MES),
    ],
    "consultar_cuentas_por_cobrar_pagar": [
        (_YA, ("las cuentas por cobrar", "las cuentas por pagar", "los saldos por proveedor", "cuanto debemos a proveedores",
               "que le debemos a los proveedores", "la antiguedad de cuentas por cobrar"), ("", " de la empresa")),
    ],
    "consultar_documentos_emitidos": [
        (_YA, ("las facturas emitidas", "las boletas emitidas", "los dte emitidos", "las ultimas facturas", "los documentos emitidos",
               "las notas de credito emitidas", "el historial de facturas", "la ultima factura emitida"), ("", " de la empresa", " de este mes")),
    ],
    "consultar_documentos_recibidos": [
        (_YA, ("las facturas recibidas", "las facturas de compra", "los documentos recibidos", "las facturas de proveedores",
               "las compras recibidas", "que facturas nos llegaron"), ("", " de la empresa", " de este mes")),
    ],
    "consultar_f29": [
        (_YA, ("los f29", "el f29", "el estado de los f29", "como van los f29", "que f29 faltan", "los f29 pendientes",
               "las declaraciones de iva", "cuanto hay que pagar de iva", "el iva a pagar", "el formulario 29"), _MES),
    ],
    "consultar_previred": [
        (_YA, ("previred", "las planillas previred", "las cotizaciones", "como va previred", "cuanto hay que pagar de previred",
               "las planillas sin pagar"), _MES),
    ],
    "consultar_rrhh": [
        (_YA, ("el resumen de rrhh", "la masa salarial", "cuanto pagamos de sueldos", "los finiquitos", "los contratos nuevos",
               "la dotacion", "el gasto en remuneraciones", "como va recursos humanos"), ("", " de la empresa", " de este mes")),
    ],
    "consultar_trabajadores": [
        (_YA, ("los trabajadores", "los empleados", "la lista de trabajadores", "la nomina", "quienes trabajan", "los empleados activos"),
         ("", " de la empresa")),
    ],
    "consultar_liquidaciones": [
        (_YA, ("las liquidaciones", "las liquidaciones de sueldo", "los sueldos liquidos", "el liquido de los trabajadores"), _MES),
    ],
    "consultar_cuentas_bancarias": [
        (_YA, ("las cuentas bancarias", "las cuentas del banco", "la cuenta corriente", "el saldo de las cuentas", "cuanto hay en el banco",
               "en que bancos tenemos cuenta"), ("", " de la empresa")),
    ],
    "consultar_movimientos_bancarios": [
        (_YA, ("la cartola", "los movimientos del banco", "los movimientos bancarios", "los abonos del banco", "los cargos del banco",
               "los movimientos sin conciliar", "las transferencias", "la conciliacion bancaria"), _MES),
    ],
    "consultar_caja": [
        (_YA, ("la caja", "los movimientos de caja", "el efectivo", "los egresos de caja", "los ingresos en efectivo", "la caja chica",
               "cuanto efectivo hay"), ("", " de hoy", " de este mes", " de octubre")),
    ],
    "consultar_resumen_administracion": [
        (_YA, ("cuantas empresas hay", "cuantas empresas activas tenemos", "las empresas sin plan", "las empresas incompletas",
               "las empresas sin responsable", "el resumen de administracion", "cuantos usuarios hay por rol"), ("",)),
    ],
    "consultar_usuarios": [
        (_YA, ("los usuarios", "la lista de usuarios", "los usuarios activos", "los usuarios del sistema", "que rol tiene matias",
               "quien es administrador"), ("",)),
    ],
    "consultar_auditoria": [
        (_YA, ("quien emitio la factura 1500", "quien cambio el plan", "quien borro la empresa", "quien modifico el cobro", "quien elimino el usuario",
               "quien envio los correos", "la bitacora", "la auditoria", "el historial de cambios", "que hizo matias"),
         ("", " de ayer", " de hoy")),
    ],
    "crear_tarea": [
        (("", "por favor ", "oye "), ("creale una tarea a matias", "crea una tarea para isidora", "dejale una tarea a victor", "asignale a la cata",
                                      "encargale a felipe", "agrega una tarea para mati", "crea un ticket para victor", "hazme una tarea", "abre un ticket"),
         (" para revisar el f29", " para llamar a telex", " para cobrarle a acme", " para el viernes", " revisar la cartola", " urgente")),
    ],
    "agendar_reunion": [
        (("", "por favor ", "oye "), ("agenda una reunion con matias", "agendame una reunion con la cata", "ponme una reunion con victor",
                                      "coordina una reunion con isidora", "programa una reunion con felipe", "fija una reunion"),
         (" manana a las 3", " el viernes a las 10", " el lunes a las 16", " sobre el f29", " para revisar cobranza", "")),
    ],
    "anotar_en_ficha": [
        (("", "por favor "), ("anota en la ficha de", "deja una nota en la ficha de", "agrega una nota a la ficha de", "escribe en la ficha de", "registra en la ficha de"),
         (" juan perez que pidio cotizacion", " maria soto que no contesta", " pedro que ya pago", " camila que quiere el plan pyme")),
    ],
    "aprender": [
        (("", "oye "), ("aprende que", "recuerda que", "memoriza que", "ten en cuenta que", "de ahora en adelante", "toma nota de que"),
         (" telex paga despues del 10", " rovira factura a fin de mes", " la cata es catalina rojas", " acme solo paga por transferencia", " el f29 de telex lo ve isidora")),
    ],
    "olvidar": [
        (("", "oye "), ("olvida lo de", "olvidate de lo de", "ya no recuerdes lo de", "deja de recordar lo de", "olvida que", "borra lo que te ensene de"),
         (" telex", " rovira", " la cata", " acme", " altair")),
    ],
    "no_puedo": [
        (("", "por favor ", "oye "), ("borra", "elimina", "anula", "paga", "modifica", "cambia", "actualiza"),
         (" la factura 1200", " la empresa telex", " el cobro de acme", " el usuario victor", " el plan de rovira")),
        (("", "por favor ", "oye "), ("emite una factura a", "factura a", "envia un correo a", "manda un whatsapp a", "dale de baja a", "declara el f29 de", "registra el pago de"),
         (" telex", " acme", " rovira", " todos los clientes")),
    ],
    "fuera_de_alcance": [
        (("", "oye ", "dime "), ("la proyeccion de ventas", "cuanto vamos a vender", "predice las ventas", "la estimacion de ingresos", "cuanto facturaremos", "cuanto vamos a cobrar"),
         ("", " el proximo ano", " el otro mes", " el proximo trimestre")),
        (("", "oye ", "dime "), ("el clima", "el resultado del partido", "un chiste", "el precio del dolar", "la capital de chile", "donde vive matias"), ("",)),
    ],
    "explicar": [
        (("", "oye ", "me explicas "), ("que es", "que significa", "para que sirve", "como funciona", "explicame"),
         (" el iva", " el f29", " el ppm", " previred", " una nota de credito", " una factura exenta", " un dte", " la boleta de honorarios",
          " una guia de despacho", " la gratificacion", " el regimen pro pyme", " la renta presunta", " el inicio de actividades", " el termino de giro", " un finiquito")),
    ],
    "redactar": [
        (("", "por favor ", "oye "), ("redacta", "escribe", "hazme", "ayudame con"),
         (" un correo de cobranza", " un whatsapp para recordarle el pago a telex", " un mensaje para un cliente moroso", " un correo para pedir documentos",
          " un recordatorio de pago", " un correo para avisar del f29", " un mensaje de bienvenida")),
    ],
}


def expandir(gramatica: dict = GRAMATICA, tope: int = 90, semilla: int = 3) -> list[tuple[str, str]]:
    """Todas las combinaciones, con un tope por intención para que ninguna pese
    más que otra solo porque se le escribieron más piezas."""
    import random
    azar = random.Random(semilla)
    salida = []
    for clase, reglas in gramatica.items():
        frases = sorted({f"{a}{b}{c}".strip() for inicios, temas, finales in reglas
                         for a in inicios for b in temas for c in finales})
        azar.shuffle(frases)
        salida += [(f, clase) for f in frases[:tope]]
    return salida
