# =============================================================================
# Propuesta de diseño MÓDULO POR MÓDULO · fuente única
# -----------------------------------------------------------------------------
# De este archivo salen el PDF (por_modulo.html → PDF) y el documento
# (PROPUESTA_POR_MODULO.md). Si se cambia una propuesta, se cambia ACÁ y se
# regeneran los dos: así nunca dicen cosas distintas.
#
#   python docs/auditoria-diseno/fuente/modulos.py
# =============================================================================
from __future__ import annotations

MODULOS = [
    {
        "id": "acceso", "nombre": "Acceso (login)", "capturas": ["../capturas/login.png"],
        "prioridad": "Media", "esfuerzo": "S", "fase": 1,
        "hoy": [
            "Pantalla limpia y centrada: buena base.",
            "Todo en MAYÚSCULAS con espaciado ancho («SISTEMA DE GESTIÓN CENTRAL», «ENTRAR AL SISTEMA»).",
            "Textos en inglés: «SECURE ACCESS», «VSV PRO V2.0».",
            "El campo RUT pide «sin puntos y sin dígito verificador»: obliga a recordar una regla.",
            "Error de conexión dice «Búnker inaccesible».",
        ],
        "propuesta": [
            "Frases en mayúscula inicial: «Entrar», «¿Olvidaste tu clave?».",
            "RUT que acepta cualquier formato (con o sin puntos, con o sin DV) y lo normaliza solo.",
            "Mensajes de error claros: «RUT o clave incorrectos», «No pudimos conectar».",
            "Quitar el pie en inglés y la versión.",
        ],
        "nuevo": [
            "«Recordar este equipo» (sesión de 30 días en equipos de confianza).",
            "Segundo factor para administradores (RF-010).",
            "Indicador de bloqueo de mayúsculas en la clave.",
        ],
    },
    {
        "id": "inicio", "nombre": "Inicio (Dashboard)", "capturas": ["../capturas/dashboard.png"],
        "prioridad": "Alta", "esfuerzo": "M", "fase": 2,
        "hoy": [
            "Título «Dashboard Principal» en inglés y saludo que ocupa espacio.",
            "Íconos en cuadros de colores con degradé (verde, rojo, azul, morado).",
            "Gráficos vacíos con texto técnico: «Los datos se cargarán dinámicamente».",
            "«Actividad reciente» casi siempre vacía.",
            "En móvil, un indicador por pantalla.",
        ],
        "propuesta": [
            "Mismo estilo que el Panel comercial del CRM: secciones con nombre (Dinero, Estado, Pendientes).",
            "Cada indicador con comparación vs. mes anterior y una línea de tendencia.",
            "«Requiere atención»: F29 vencidos, cobros por vencer, Previred pendientes, en un solo lugar.",
            "Grilla 2×2 en móvil.",
        ],
        "nuevo": [
            "Indicadores personalizables (cada persona elige qué ve).",
            "El resumen del día de VSV AI como tarjeta al abrir.",
            "Exportar el tablero a PDF para enviar a un cliente.",
        ],
    },
    {
        "id": "crm", "nombre": "CRM · Panel, clientes y prospectos",
        "capturas": ["../capturas/modulos/CRM-dashboard.jpg", "../capturas/modulos/CRM-list.jpg",
                     "../capturas/modulos/CRM-prospectos.jpg"],
        "prioridad": "Alta", "esfuerzo": "M", "fase": 2,
        "hoy": [
            "El Panel comercial es la mejor pantalla de la app: ordenado, con secciones y cifras grandes.",
            "Clientes y Prospectos con títulos en MAYÚSCULAS negrita y barras de 8–9 filtros chicos.",
            "Ver el detalle de un cliente cambia de vista: se pierde el filtro y la posición.",
            "El menú activo de CRM es rosado; nada más en la app lo es.",
        ],
        "propuesta": [
            "Panel comercial = modelo de todo el sistema (tipografía, tarjetas, secciones).",
            "Filtros principales como pestañas (Activos · Con deuda · F29 pendiente) y el resto en «Más filtros».",
            "Detalle del cliente en un panel lateral sobre la lista.",
            "Estados con los cuatro colores con significado (al día, por vencer, vencido, en proceso).",
        ],
        "nuevo": [
            "Vista Kanban del embudo de prospectos (arrastrar entre etapas).",
            "Acciones masivas con barra flotante al seleccionar (asignar, etiquetar, enviar correo).",
            "Línea de tiempo del cliente: facturas, pagos, correos, WhatsApp y notas en un solo hilo.",
        ],
    },
    {
        "id": "crm2", "nombre": "CRM · Interacciones, catálogo y métricas",
        "capturas": ["../capturas/modulos/CRM-interacciones.jpg", "../capturas/modulos/CRM-catalogo.jpg",
                     "../capturas/modulos/CRM-analytics.jpg"],
        "prioridad": "Media", "esfuerzo": "S", "fase": 2,
        "hoy": [
            "Métricas muestra un aviso «DATOS DE EJEMPLO» y gráficos vacíos: confunde.",
            "Seis indicadores con íconos de colores en la esquina, cada uno distinto.",
            "Catálogo: tabla vacía con encabezados grises poco legibles.",
            "Interacciones: filtros por canal claros (buen patrón).",
        ],
        "propuesta": [
            "Nunca mostrar datos de ejemplo: un vacío útil que explique qué falta para ver el gráfico.",
            "Indicadores sin íconos decorativos, con la cifra como protagonista.",
            "Catálogo como tarjetas de plan (precio, tramos, empresas que lo usan).",
        ],
        "nuevo": [
            "Comparar planes lado a lado y simular el precio de un cliente por tramo.",
            "Registrar una interacción en un clic desde la ficha («Llamé», «Escribí»).",
        ],
    },
    {
        "id": "ov", "nombre": "Oficina virtual", "capturas": ["../capturas/modulos/ov-solicitudes.jpg",
                                                         "../capturas/modulos/ov-embudo.jpg"],
        "prioridad": "Baja", "esfuerzo": "S", "fase": 4,
        "hoy": [
            "Solicitudes: lista simple, con filtros de fecha nativos del navegador (mm/dd/yyyy, formato de EE. UU.).",
            "Embudo: con datos incompletos la pantalla se cae y muestra el error técnico.",
            "Menú propio con 5 secciones para un flujo que es lineal (pago → contrato → firma).",
        ],
        "propuesta": [
            "Selector de fechas en formato chileno (dd-mm-aaaa) y rangos rápidos («Este mes»).",
            "Cada solicitud como tarjeta con su avance (Pagó · Contrato · Firmó · Activa).",
            "Gráficos protegidos contra datos faltantes.",
        ],
        "nuevo": [
            "Vista de embudo visual con conversión entre etapas.",
            "Aviso automático cuando una solicitud se queda detenida más de 48 h.",
        ],
    },
    {
        "id": "comunicaciones", "nombre": "Comunicaciones",
        "capturas": ["../capturas/modulos/comunicaciones-correo.jpg", "../capturas/modulos/comunicaciones-plantillas.jpg",
                     "../capturas/modulos/comunicaciones-whatsapp.jpg"],
        "prioridad": "Media", "esfuerzo": "M", "fase": 3,
        "hoy": [
            "Correo: buena estructura de tres columnas (carpetas, lista, lectura).",
            "Subtítulos en MAYÚSCULAS espaciadas («LO QUE LLEGA, LO QUE SALE…»): bonitos pero difíciles de leer.",
            "Plantillas: editor completo, pero el botón «Crear plantilla» queda abajo y deshabilitado sin explicar por qué.",
            "WhatsApp y Reuniones con buenos estados vacíos (explican y ofrecen la acción).",
        ],
        "propuesta": [
            "Unificar Correo y WhatsApp en una «Bandeja» con filtro por canal.",
            "Explicar qué falta para habilitar un botón («Ponle nombre y asunto»).",
            "Vista previa de la plantilla con datos de un cliente real antes de guardar.",
        ],
        "nuevo": [
            "Variables visibles como chips ({empresa}, {monto}, {vence}) al redactar.",
            "Programar envíos y ver el estado de entrega por destinatario.",
            "Redactar con VSV AI («escribe un recordatorio amable para TELEX»).",
        ],
    },
    {
        "id": "tickets", "nombre": "Tickets y tareas",
        "capturas": ["../capturas/modulos/tareas-inicio.jpg", "../capturas/modulos/tareas-mias.jpg",
                     "../capturas/modulos/tareas-proyectos.jpg"],
        "prioridad": "Media", "esfuerzo": "M", "fase": 3,
        "hoy": [
            "Inicio con buen saludo («Hola Felipe, tienes 3 tareas atrasadas») y columnas por urgencia.",
            "El módulo se llama «Tickets» en el menú y «Tareas» en las pantallas.",
            "Menú activo morado.",
            "Lista, Tablero y Árbol como pestañas pequeñas: no se descubre que existen.",
        ],
        "propuesta": [
            "Un solo nombre: «Tareas».",
            "Selector de vista visible con íconos y nombre (Lista · Tablero · Árbol · Calendario).",
            "Detalle de la tarea en panel lateral, sin salir de la lista.",
        ],
        "nuevo": [
            "Vista calendario de vencimientos.",
            "Crear tarea escribiendo en lenguaje natural («Revisar F29 TELEX el viernes para Cata»).",
            "Plantillas de cierre mensual que se generan solas el día 1.",
        ],
    },
    {
        "id": "contabilidad", "nombre": "Contabilidad",
        "capturas": ["../capturas/modulos/contabilidad-compras.jpg", "../capturas/contabilidad.png"],
        "prioridad": "Alta", "esfuerzo": "L", "fase": 4,
        "hoy": [
            "Las 8 secciones requieren elegir una empresa: con «Todas las empresas» se muestra el mensaje «ELIGE UNA EMPRESA».",
            "El mensaje explica bien el porqué, pero obliga a ir al selector de arriba.",
            "Submenú largo (8 ítems) en 9–10 px.",
            "Tablas densas: el lugar donde más importa la legibilidad.",
        ],
        "propuesta": [
            "Selector de empresa DENTRO del mensaje vacío: elegir sin moverse.",
            "Recordar la última empresa con que se trabajó en contabilidad.",
            "Densidad «compacta» por defecto en este módulo, con letra de 13 px y números tabulares.",
            "Agrupar el submenú: Libros (Compras, Ventas, Honorarios) · Tesorería (Recaudaciones, Pagos) · Cierre (Centralización, Apertura) · Reportes.",
        ],
        "nuevo": [
            "Cierre de período con candado visible por mes (RF-103).",
            "Atajos de teclado para registrar comprobantes (Tab, Enter, Ctrl+S).",
            "Indicador «cuadrado / descuadrado» siempre visible al editar un asiento.",
        ],
    },
    {
        "id": "facturacion", "nombre": "Facturación · Cobro del mes y emisión",
        "capturas": ["../capturas/modulos/facturacion-cobros.jpg", "../capturas/modulos/facturacion-emision.jpg"],
        "prioridad": "Alta", "esfuerzo": "L", "fase": 3,
        "hoy": [
            "Cobro del mes: barra con más de 15 botones y pestañas de 9–10 px; difícil saber por dónde empezar.",
            "Emitir DTE: tarjetas grandes con íconos de colores y «CÓDIGO SII: 33» en letra de máquina de escribir.",
            "Guía de despacho y Boleta marcadas «EN PROCESO»: se ven como opciones que no funcionan.",
            "El menú activo es naranjo-rojo, el mismo color que se usa para errores.",
        ],
        "propuesta": [
            "Cobro del mes como asistente de 3 pasos: Revisar → Emitir → Enviar, con el avance arriba.",
            "Acciones secundarias en un menú «⋯»; solo la acción del paso actual en verde.",
            "Emitir: lista simple de tipos de documento; lo no disponible, oculto o explicado («Disponible en 2027»).",
        ],
        "nuevo": [
            "Vista previa del PDF antes de emitir.",
            "Duplicar la factura del mes pasado de un cliente con un clic.",
            "Barra de progreso de la emisión masiva que se puede dejar corriendo y seguir trabajando.",
        ],
    },
    {
        "id": "facturacion2", "nombre": "Facturación · Historial y envíos",
        "capturas": ["../capturas/modulos/facturacion-documentos.jpg", "../capturas/modulos/facturacion-envios.jpg"],
        "prioridad": "Alta", "esfuerzo": "M", "fase": 3,
        "hoy": [
            "Historial se llama «Bóveda de documentos» y el vacío dice «BÓVEDA VACÍA» en itálica mayúscula.",
            "Envío de facturas: la pantalla más densa de la app (contadores, 6 pestañas, 5 filtros, acciones masivas).",
            "Resumen de facturación: con datos incompletos se cae y muestra el error técnico.",
        ],
        "propuesta": [
            "«Historial de documentos» a secas; vacío útil: «No hay facturas con estos filtros · Limpiar filtros».",
            "Envíos: separar «Qué falta enviar» (acción) de «Historial de envíos» (consulta).",
            "Proteger el Resumen contra datos faltantes y mostrar un error amable con Reintentar.",
        ],
        "nuevo": [
            "Reenviar con un clic desde la fila, con estado (enviado, abierto, rebotado).",
            "Filtro guardado: «Mis clientes con factura sin enviar».",
        ],
    },
    {
        "id": "declaraciones", "nombre": "Declaraciones · F29 y Previred",
        "capturas": ["../capturas/modulos/declaraciones-iva.jpg", "../capturas/modulos/declaraciones-previred.jpg"],
        "prioridad": "Media", "esfuerzo": "S", "fase": 3,
        "hoy": [
            "El mejor patrón de la aplicación: tarjetas de estado con conteo, filtros con número, tabla y paginación.",
            "Vacío útil: explica qué hacer y ofrece «Comenzar proceso del mes».",
            "F29 y Previred se ven iguales: consistencia real.",
        ],
        "propuesta": [
            "Conservar casi todo; solo aplicar los tokens de color y tipografía.",
            "Usar este patrón (estados → filtros → tabla) como plantilla para Cobro del mes y RRHH.",
        ],
        "nuevo": [
            "Vista calendario con los vencimientos de toda la cartera.",
            "Avisar al cliente desde la fila con plantilla y vista previa.",
            "Semáforo por responsable: quién tiene más atrasos.",
        ],
    },
    {
        "id": "rrhh", "nombre": "Recursos humanos", "capturas": ["../capturas/modulos/rrhh.jpg"],
        "prioridad": "Alta", "esfuerzo": "M", "fase": 4,
        "hoy": [
            "Indicador que muestra «undefined / u…» y «undefined% vs mes anterior» cuando falta un dato.",
            "Paleta morada propia, distinta del resto de la app.",
            "Muchos íconos de colores en tarjetas y accesos rápidos.",
            "Buen contenido: estado del período, vencimientos, alertas, acciones rápidas.",
        ],
        "propuesta": [
            "Formato seguro de cifras: «—» cuando no hay dato, nunca «undefined».",
            "Mismos colores y tarjetas que el resto (el morado se reserva para la IA).",
            "Ordenar la pantalla como Declaraciones: estado del período → pendientes → acciones.",
        ],
        "nuevo": [
            "Asistente de cierre de remuneraciones paso a paso (movimientos → liquidaciones → aprobación → Previred → centralización).",
            "Ficha del trabajador en panel lateral con su historial.",
        ],
    },
    {
        "id": "renta", "nombre": "Operación Renta", "capturas": ["../capturas/modulos/operacion-renta.jpg"],
        "prioridad": "Alta", "esfuerzo": "L", "fase": 4,
        "hoy": [
            "Título en itálica mayúscula pesada «MÓDULO DE OPERACIÓN RENTA».",
            "Aviso honesto de que el módulo no está construido (bien).",
            "Tarjetas «Sin datos» y un «Asistente IA tributario» que no hace nada.",
            "Botón «Generar borrador F22» visible aunque no funciona.",
        ],
        "propuesta": [
            "Mientras no exista: una sola pantalla de «Próximamente» con qué hará y cuándo.",
            "Reemplazar el «Asistente IA tributario» por VSV AI, que ya existe.",
            "No mostrar botones que no funcionan.",
        ],
        "nuevo": [
            "Diseñarlo con el patrón de Declaraciones (estado por empresa, vencimientos, avance) cuando se construya (RF-112).",
        ],
    },
    {
        "id": "bancos", "nombre": "Bancos y tesorería", "capturas": ["../capturas/bancos.png"],
        "prioridad": "Media", "esfuerzo": "S", "fase": 3,
        "hoy": [
            "Buen diseño: estados como pestañas con conteo y monto, aviso amarillo cerrable.",
            "Título con dos íconos (escudo morado y banco): uno sobra.",
            "Selectores nativos del navegador para filtros.",
        ],
        "propuesta": [
            "Un solo ícono; filtros con el componente de la app.",
            "Mostrar la factura sugerida al lado de cada pago con «Aceptar» en un clic.",
        ],
        "nuevo": [
            "Conciliación por arrastre: soltar un pago sobre una factura.",
            "Saldo banco vs. saldo contable con la diferencia destacada (RF-132).",
        ],
    },
    {
        "id": "admin", "nombre": "Administración", "capturas": ["../capturas/admin.png"],
        "prioridad": "Media", "esfuerzo": "S", "fase": 2,
        "hoy": [
            "Dos tarjetas con listas de pendientes: clara.",
            "Imprime «undefined activos» cuando falta un dato.",
            "Menú activo amarillo.",
            "No hay pantalla de auditoría (RF-145).",
        ],
        "propuesta": [
            "Conteo junto a cada ítem («Sin giro · 12») y clic para ver esas empresas filtradas.",
            "Formato seguro de cifras.",
        ],
        "nuevo": [
            "Pantalla de Auditoría con filtros (fecha, persona, módulo) y exportar (RF-145/146).",
            "Revisión trimestral de accesos: quién tiene qué módulo, firmada por jefatura.",
        ],
    },
    {
        "id": "perfil", "nombre": "Mi perfil", "capturas": ["../capturas/modulos/perfil.jpg"],
        "prioridad": "Baja", "esfuerzo": "S", "fase": 5,
        "hoy": [
            "Tarjeta de cabecera grande con sombra fuerte y un escudo decorativo.",
            "Banda «SEGURIDAD» morada.",
            "Credenciales SII en la misma pantalla que los datos personales.",
        ],
        "propuesta": [
            "Pestañas: Datos · Seguridad · Credenciales SII · Preferencias.",
            "Sombras suaves; sin decoración de fondo.",
        ],
        "nuevo": [
            "Preferencias: modo oscuro, densidad, voz del asistente, notificaciones.",
            "Sesiones abiertas con «Cerrar en todos los equipos» (RNF-011).",
        ],
    },
    {
        "id": "documentacion", "nombre": "Documentación", "capturas": ["../capturas/documentacion.png"],
        "prioridad": "Baja", "esfuerzo": "S", "fase": 5,
        "hoy": ["Lectura de los documentos del sistema dentro de la app (bien).",
                "Navegación por archivo, no por pregunta."],
        "propuesta": ["Buscador arriba y documentos agrupados por módulo.",
                      "Enlaces «¿Cómo se hace esto?» desde cada pantalla a su documento."],
        "nuevo": ["Preguntarle a VSV AI sobre la documentación («¿cómo se hace el cierre de mes?»)."],
    },
    {
        "id": "vsvai", "nombre": "VSV AI (ya rediseñado)",
        "capturas": ["../capturas/ia_flotante.png", "../capturas/ia_burbuja.png"],
        "prioridad": "Hecho", "esfuerzo": "—", "fase": 0,
        "hoy": [
            "Siempre en pantalla: burbuja, ventana flotante arrastrable, acoplado y grande.",
            "Burbuja con contador y vista previa cuando responde minimizado.",
            "Tarjeta de confirmación para acciones; aviso «Aprendido · Olvidar»; vista «Lo que sé».",
        ],
        "propuesta": ["Es la referencia de movimiento y tono para el resto del rediseño."],
        "nuevo": [
            "Búsqueda global Ctrl+K que también pueda preguntarle a VSV AI.",
            "Sugerencias contextuales según la pantalla abierta («¿Te resumo este cliente?»).",
        ],
    },
]

PRIORIDAD_ORDEN = {"Alta": 0, "Media": 1, "Baja": 2, "Hecho": 3}


# =============================================================================
# Generación
# =============================================================================
import html as _html
import re as _re
from pathlib import Path as _Path

AQUI = _Path(__file__).parent
RAIZ_DOC = AQUI.parent

REGLAS_ANTES_DE_EDITAR = [
    ("Primero los tokens", "Ninguna pantalla se toca antes de que existan en Tailwind los colores, la escala de letra, radios y sombras del sistema (Fase 0)."),
    ("Un componente, muchos usos", "Si una pieza se repite (botón, KPI, estado, vacío, error, toast), se usa el componente del sistema; no se copia y ajusta."),
    ("Nada bajo 12 px", "Texto que se lee: mínimo 12 px. MAYÚSCULAS solo en títulos de sección de 11 px."),
    ("Color con significado", "Verde = acción principal y éxito; ámbar = por vencer; rojo = vencido/error; azul = en proceso; morado = IA. El módulo no tiene color propio."),
    ("Movimiento corto", "100–250 ms, ease-out, respetar «reducir movimiento». Esqueletos en vez de spinners."),
    ("Nunca un error técnico", "Ni «undefined», ni «NaN», ni trazas. Formato seguro de cifras y componente de error con Reintentar."),
    ("Español de Chile, sin jerga", "Sin «búnker», sin inglés, mayúscula inicial. Decir qué pasó y qué hacer."),
    ("Antes y después", "Cada pantalla se captura antes y después (escritorio y móvil) y se revisa contra la lista de control."),
    ("No tocar la lógica", "El rediseño cambia presentación. Rutas, servicios y permisos no se modifican en la misma tarea."),
]

LISTA_CONTROL = [
    "Usa solo colores del sistema (ningún #hex nuevo en el JSX).",
    "Ningún texto legible bajo 12 px; ninguna itálica decorativa.",
    "Una sola acción principal (verde) visible.",
    "Estados con los cuatro colores de significado.",
    "Vacío útil (qué pasa + qué hacer) y error amable con Reintentar.",
    "Carga con esqueleto; sin saltos al llegar los datos.",
    "Hover, foco visible y estado deshabilitado explicado.",
    "Funciona a 390 px de ancho sin scroll horizontal.",
    "Contraste AA en texto y botones.",
    "Textos revisados con la guía de redacción.",
    "`npx vite build` sin errores y `npm run qa:rapido` en verde.",
]


def _e(t: str) -> str:
    return _html.escape(t, quote=False)


def _lista(items):
    return "<ul>" + "".join(f"<li>{_e(i)}</li>" for i in items) + "</ul>"


def _chip_prioridad(p):
    clase = {"Alta": "alta", "Media": "media", "Baja": "baja", "Hecho": "baja"}[p]
    return f'<span class="gravedad {clase}">Prioridad {p.lower()}</span>'


def _pos(c: str) -> str:
    # La burbuja vive en la esquina inferior derecha de su captura.
    return ' style="object-position:bottom right"' if "burbuja" in c else ""


def pagina_modulo(m: dict, n: int) -> str:
    caps = m["capturas"]
    principal = f'<div class="captura" style="height:{"74" if len(caps) > 1 else "118"}mm"><img src="{caps[0]}"></div>'
    resto = ""
    if len(caps) > 1:
        cols = len(caps) - 1
        resto = (f'<div class="grid" style="grid-template-columns:repeat({cols},1fr);gap:3mm;margin-top:3mm">'
                 + "".join(f'<div class="captura" style="height:40mm"><img src="{c}"{_pos(c)}></div>'
                           for c in caps[1:]) + "</div>")
    fase = "Ya hecho" if m["fase"] == 0 else f"Fase {m['fase']}"
    return f"""
<section class="slide modulo">
  <p class="seccion">Parte II · Módulo {n:02d} {_chip_prioridad(m['prioridad'])}
    <span class="gravedad baja">Esfuerzo {m['esfuerzo']}</span><span class="gravedad baja">{fase}</span></p>
  <h2>{_e(m['nombre'])}</h2>
  <div class="grid g12" style="grid-template-columns:1.05fr .95fr;gap:6mm">
    <div>{principal}{resto}</div>
    <div class="bloques">
      <div class="tarjeta tenue"><h3>Cómo se ve hoy</h3>{_lista(m['hoy'])}</div>
      <div class="tarjeta"><h3>Propuesta</h3>{_lista(m['propuesta'])}</div>
      <div class="tarjeta" style="border-color:var(--verde-300);background:var(--verde-50)"><h3>Funciones y modalidades nuevas</h3>{_lista(m['nuevo'])}</div>
    </div>
  </div>
  <div class="pie"><span>VSV PRO · Diseño módulo por módulo</span><span class="num"></span></div>
</section>"""


def generar():
    fuente = (AQUI / "index.html").read_text(encoding="utf-8")
    laminas = _re.findall(r"<section class=\"slide[^\"]*\">.*?</section>", fuente, flags=_re.S)
    # La portada se reemplaza; el resto conserva su posición, así las
    # referencias «lámina 17» de la Parte I siguen siendo correctas.
    laminas = laminas[1:]
    laminas = [_re.sub(r'<div class="pie">.*?</div>',
                       '<div class="pie"><span>VSV PRO · Parte I · Auditoría</span><span class="num"></span></div>', l, flags=_re.S)
               for l in laminas]
    total_mod = len(MODULOS)

    portada = f"""
<section class="slide portada">
  <div style="display:flex;align-items:center;gap:3mm;margin-bottom:30mm">
    <span style="width:9mm;height:9mm;border-radius:2.4mm;background:var(--verde-500);display:inline-block"></span>
    <strong style="font-size:13pt">VSV PRO</strong></div>
  <p class="seccion">Documento completo de diseño · Noviembre 2026</p>
  <h1 style="max-width:220mm">Auditoría y propuesta de diseño,<br>módulo por módulo</h1>
  <p class="bajada" style="margin-top:6mm">Todo lo que hay que saber antes de editar una sola pantalla: el diagnóstico, el sistema de diseño,
    qué cambiar y qué agregar en cada uno de los {total_mod} módulos, el plan por fases, la lista de control y el prompt para ejecutarlo.</p>
  <div class="grid g3" style="margin-top:8mm;max-width:230mm">
    <div class="tarjeta"><h3>Parte I · Auditoría</h3><p class="chico">Láminas 2–25. Hallazgos, sistema de diseño, opciones y decisiones.</p></div>
    <div class="tarjeta"><h3>Parte II · Módulo por módulo</h3><p class="chico">Reglas antes de editar, {total_mod} módulos con hoy, propuesta y novedades.</p></div>
    <div class="tarjeta"><h3>Parte III · Ejecutar</h3><p class="chico">Plan por fase, lista de control de diseño y prompt para la próxima sesión.</p></div>
  </div>
  <div class="pie"><span>Preparado para la reunión de jefatura</span><span>Documento de trabajo · confidencial</span></div>
</section>"""

    filas = "".join(
        f"<tr><td><strong>{_e(m['nombre'])}</strong></td><td>{m['prioridad']}</td><td>{m['esfuerzo']}</td>"
        f"<td>{'Hecho' if m['fase'] == 0 else m['fase']}</td><td>{_e(m['nuevo'][0])}</td></tr>"
        for m in sorted(MODULOS, key=lambda x: (x['fase'] or 9, PRIORIDAD_ORDEN[x['prioridad']])))
    intro = f"""
<section class="slide">
  <p class="seccion">Parte II · Módulo por módulo</p>
  <h2>Los {total_mod} módulos de un vistazo</h2>
  <p class="bajada" style="margin-bottom:3mm">Esfuerzo: S ≈ días · M ≈ 1–2 semanas · L ≈ 2–3 semanas. Fase según el plan de la lámina 22.</p>
  <table class="compacta"><tr><th>Módulo</th><th>Prioridad</th><th>Esfuerzo</th><th>Fase</th><th>Lo nuevo más valioso</th></tr>{filas}</table>
  <div class="pie"><span>VSV PRO · Diseño módulo por módulo</span><span class="num"></span></div>
</section>"""

    reglas = "".join(f'<div class="tarjeta"><h3>{i + 1} · {_e(t)}</h3><p class="chico" style="margin:0">{_e(d)}</p></div>'
                     for i, (t, d) in enumerate(REGLAS_ANTES_DE_EDITAR))
    antes = f"""
<section class="slide">
  <p class="seccion">Parte II · Antes de editar</p>
  <h2>Nueve reglas que se respetan en todos los módulos</h2>
  <div class="grid g3" style="gap:4mm;margin-top:3mm">{reglas}</div>
  <div class="pie"><span>VSV PRO · Diseño módulo por módulo</span><span class="num"></span></div>
</section>"""

    paginas = "".join(pagina_modulo(m, i + 1) for i, m in enumerate(MODULOS))

    por_fase = {}
    for m in MODULOS:
        por_fase.setdefault(m["fase"], []).append(m["nombre"])
    nombres_fase = {0: "Hecho", 1: "Fase 1 · Marco", 2: "Fase 2 · Inicio, CRM, Administración", 3: "Fase 3 · Dinero y operación",
                    4: "Fase 4 · Contabilidad, RRHH, Renta, Oficina virtual", 5: "Fase 5 · Perfil, documentación, móvil y extras"}
    plan = "".join(f"<tr><td><strong>{nombres_fase[f]}</strong></td><td>{_e(' · '.join(n))}</td></tr>" for f, n in sorted(por_fase.items()))
    control = "".join(f"<li>☐ {_e(c)}</li>" for c in LISTA_CONTROL)
    ejecutar = f"""
<section class="slide">
  <p class="seccion">Parte III · Ejecutar</p>
  <h2>Plan por fase y lista de control</h2>
  <div class="grid g12" style="margin-top:3mm">
    <table class="compacta"><tr><th>Fase</th><th>Módulos</th></tr><tr><td><strong>Fase 0 · Base</strong></td><td>Tokens y componentes del sistema (sin cambios visibles)</td></tr>{plan}</table>
    <div class="tarjeta"><h3>Lista de control por pantalla</h3><ul class="control">{control}</ul></div>
  </div>
  <div class="pie"><span>VSV PRO · Diseño módulo por módulo</span><span class="num"></span></div>
</section>"""

    prompt_txt = (RAIZ_DOC / "PROMPT_DISENO.md").read_text(encoding="utf-8")
    cuerpo_prompt = prompt_txt.split("```text", 1)[1].split("```", 1)[0].strip()
    mitad = len(cuerpo_prompt) // 2
    corte = cuerpo_prompt.find("\n\n", mitad)
    partes = [cuerpo_prompt[:corte], cuerpo_prompt[corte:].strip()] if corte > 0 else [cuerpo_prompt]
    prompt_html = "".join(f"""
<section class="slide">
  <p class="seccion">Parte III · Prompt para la próxima sesión ({i + 1}/{len(partes)})</p>
  <h2>{"Copiar y pegar para implementar el diseño" if i == 0 else "Continuación"}</h2>
  <pre class="prompt">{_e(p)}</pre>
  <div class="pie"><span>VSV PRO · Diseño módulo por módulo · también en docs/auditoria-diseno/PROMPT_DISENO.md</span><span class="num"></span></div>
</section>""" for i, p in enumerate(partes))

    extra_css = """
<style>
  body { counter-reset: lamina; } .slide { counter-increment: lamina; }
  .pie .num::after { content: counter(lamina); }
  .modulo p, .modulo li { font-size: 9.3pt; line-height: 1.42; margin-bottom: 1.2mm; }
  .modulo h3 { font-size: 10.5pt; margin-bottom: 1mm; }
  .modulo .bloques { display: flex; flex-direction: column; gap: 3mm; }
  .modulo .tarjeta { padding: 3.2mm 4mm; }
  .modulo .seccion .gravedad { margin-left: 1.5mm; text-transform: none; letter-spacing: 0; }
  table.compacta td, table.compacta th { padding: 1.5mm 2.2mm; font-size: 8.8pt; }
  ul.control { list-style: none; padding: 0; } ul.control li { font-size: 9.3pt; margin-bottom: 1.6mm; }
  pre.prompt { white-space: pre-wrap; font-family: 'DejaVu Sans Mono', monospace; font-size: 7.4pt; line-height: 1.45;
               background: #fff; border: 1px solid var(--arena-200); border-radius: var(--radio-m); padding: 4mm 5mm; margin: 0;
               color: var(--tinta-700); max-height: 160mm; overflow: hidden; }
</style>"""
    cab = fuente.split("<body>", 1)[0].replace("</head>", extra_css + "\n</head>").replace(
        "Auditoría de diseño y propuesta visual", "Auditoría y diseño módulo por módulo")
    html_final = cab + "<body>\n" + portada + "".join(laminas) + intro + antes + paginas + ejecutar + prompt_html + "\n</body>\n</html>\n"
    (AQUI / "por_modulo.html").write_text(html_final, encoding="utf-8")

    # ── el documento (Markdown) ──────────────────────────────────────────────
    md = ["# VSV PRO · Propuesta de diseño módulo por módulo", "",
          "> Fuente: `docs/auditoria-diseno/fuente/modulos.py` (el PDF sale del mismo archivo).",
          "> Diagnóstico general y sistema de diseño: `Auditoria_Diseno_VSV_PRO.pdf`.", "",
          "## Antes de editar · nueve reglas", ""]
    md += [f"{i + 1}. **{t}.** {d}" for i, (t, d) in enumerate(REGLAS_ANTES_DE_EDITAR)]
    md += ["", "## Resumen", "", "| Módulo | Prioridad | Esfuerzo | Fase | Lo nuevo más valioso |", "|---|---|---|---|---|"]
    md += [f"| {m['nombre']} | {m['prioridad']} | {m['esfuerzo']} | {'Hecho' if m['fase'] == 0 else m['fase']} | {m['nuevo'][0]} |"
           for m in sorted(MODULOS, key=lambda x: (x['fase'] or 9, PRIORIDAD_ORDEN[x['prioridad']]))]
    for i, m in enumerate(MODULOS, 1):
        md += ["", f"## {i:02d} · {m['nombre']}", "",
               f"Prioridad **{m['prioridad']}** · esfuerzo **{m['esfuerzo']}** · {'ya hecho' if m['fase'] == 0 else 'fase ' + str(m['fase'])}", "",
               " ".join(f"![{m['nombre']}]({c.replace('../', '')})" for c in m["capturas"][:1]), "",
               "**Cómo se ve hoy**", ""] + [f"- {x}" for x in m["hoy"]] + \
              ["", "**Propuesta**", ""] + [f"- {x}" for x in m["propuesta"]] + \
              ["", "**Funciones y modalidades nuevas**", ""] + [f"- {x}" for x in m["nuevo"]]
    md += ["", "## Lista de control por pantalla", ""] + [f"- [ ] {c}" for c in LISTA_CONTROL]
    md += ["", "## Prompt para implementarlo", "", "Ver `PROMPT_DISENO.md`.", ""]
    (RAIZ_DOC / "PROPUESTA_POR_MODULO.md").write_text("\n".join(md), encoding="utf-8")
    print(f"por_modulo.html: {len(laminas) + 1 + 2 + total_mod + 1 + len(partes)} láminas · PROPUESTA_POR_MODULO.md listo")


if __name__ == "__main__":
    generar()
