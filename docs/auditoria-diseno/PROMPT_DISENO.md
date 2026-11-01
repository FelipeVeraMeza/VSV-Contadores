# Prompt para implementar el rediseño de VSV PRO

Copiar el bloque de abajo en una sesión nueva de Claude Code, en este
repositorio. Está pensado para ejecutarse **por fases**: en cada sesión se
indica la fase (o el módulo) a trabajar.

```text
Vamos a implementar el rediseño visual de VSV PRO. NO cambies lógica, rutas,
servicios ni permisos: solo presentación. Trabaja en español de Chile.

CONTEXTO (léelo antes de tocar código)
- docs/auditoria-diseno/Auditoria_Diseno_VSV_PRO_Completo.pdf → diagnóstico,
  sistema de diseño (láminas 13–16), opciones de menú (17), antes/después
  (18–20), modalidades (21), plan (22) y la Parte II módulo por módulo.
- docs/auditoria-diseno/PROPUESTA_POR_MODULO.md → qué cambiar y qué agregar en
  cada módulo, con prioridad, esfuerzo y fase.
- docs/auditoria-diseno/fuente/estilo.css → los tokens del sistema ya escritos
  en CSS (verde 50–900, arena, tinta, colores con significado, radios, sombras).
- src/components/asistente/PanelAsistente.jsx → la referencia ya rediseñada
  (movimiento, tono, estados vacíos, error amable).
- Decisiones de la reunión (completar antes de empezar):
  menú = [A claro | B oscuro | C riel] · modo oscuro en fase [1 | 5 | no] ·
  primero [Inicio+CRM | Facturación].

REGLAS QUE NO SE NEGOCIAN
1. Primero los tokens: en tailwind.config.js, colores (verde, arena, tinta,
   exito, aviso, error, info, ia), escala tipográfica (12, 13, 14, 16, 20, 24,
   32), radios (6, 10, 14) y sombras (1, 2). Nada de #hex nuevos en el JSX ni
   text-[9px]: si falta un valor, se agrega al sistema, no a la pantalla.
2. Componentes únicos en src/components/sistema/: Boton (primario, secundario,
   fantasma, peligro), Tarjeta, Kpi (cifra + comparación + tendencia), Estado
   (al día, por vencer, vencido, en proceso), Vacio (qué pasa + qué hacer),
   ErrorAmable (sin texto técnico, con Reintentar), Esqueleto, Aviso (toast con
   Deshacer), PanelLateral, SelectorEmpresa. Una pantalla usa estos; no copia.
3. Texto legible ≥ 12 px. MAYÚSCULAS solo en títulos de sección de 11 px. Sin
   itálicas decorativas. Mayúscula inicial en botones y títulos.
4. El color significa algo: verde acción/éxito, ámbar por vencer, rojo
   vencido/error, azul en proceso, morado IA. El menú activo es igual para
   todos los módulos (sin colores por módulo).
5. Movimiento: 100–250 ms, ease-out, framer-motion (ya instalado), respetar
   prefers-reduced-motion. Esqueletos en vez de spinners. Transición suave al
   cambiar de pantalla con el menú quieto.
6. Nunca mostrar «undefined», «NaN», trazas ni «búnker». Formato seguro de
   cifras (función única fmtMonto / fmtNumero que devuelve «—» sin dato).
7. No quitar los atributos data-mensaje / data-escribiendo del asistente: los
   usa qa/ia-en-vivo.mjs.

CÓMO TRABAJAR CADA PANTALLA
a. Captura ANTES con Playwright (1440×900 y 390×844), con la API simulada como
   en docs/auditoria-diseno (rutas /CRM?sub=..., etc.).
b. Aplica la propuesta de PROPUESTA_POR_MODULO.md para ese módulo.
c. Captura DESPUÉS y compáralas; revisa la lista de control:
   colores solo del sistema · nada < 12 px · una acción principal · estados con
   significado · vacío útil y error amable · esqueleto · hover/foco/disabled ·
   390 px sin scroll horizontal · contraste AA · textos con la guía.
d. npx vite build sin errores y npm run qa:rapido en verde (si hay backend).
e. Commit por módulo con mensaje descriptivo; no mezclar módulos.

ORDEN (una fase por sesión)
Fase 0 · Base: tokens + componentes del sistema + fmtMonto. Sin cambios visibles.
Fase 1 · Marco: menú elegido, encabezado, transición entre pantallas, textos
          del acceso, guía de redacción aplicada a mensajes globales.
Fase 2 · Inicio (Dashboard con estilo del Panel comercial, «Requiere
          atención», 2×2 en móvil), CRM (filtros como pestañas, panel lateral
          de cliente, Kanban de prospectos), Administración (conteos + Auditoría).
Fase 3 · Facturación (Cobro del mes en 3 pasos, Historial sin «bóveda»,
          Envíos separado en «qué falta» / «historial»), Declaraciones (solo
          tokens: es el patrón a copiar), Bancos, Comunicaciones, Tareas.
Fase 4 · Contabilidad (selector de empresa dentro del vacío, densidad
          compacta, submenú agrupado), RRHH (sin undefined, patrón
          Declaraciones), Operación Renta («Próximamente» honesto), Oficina virtual.
Fase 5 · Perfil con pestañas y preferencias (modo oscuro, densidad), Ctrl+K,
          favoritos, barra inferior móvil, accesibilidad AA.

TERMINADO SIGNIFICA
- La pantalla pasa toda la lista de control.
- En el código del módulo no quedan #hex sueltos ni text-[Npx] < 12.
- Capturas antes/después guardadas en docs/auditoria-diseno/capturas/despues/.
- Build y QA en verde. Un commit por módulo.

Empieza por: [indicar fase o módulo]. Antes de editar, dime en 5 líneas qué
vas a cambiar en esa fase y qué archivos vas a tocar.
```
