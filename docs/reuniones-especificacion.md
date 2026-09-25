# Reuniones · especificación funcional

**Fecha:** 24-09-2026 · **Estado:** 🟡 en investigación · cero código tocado
**Escrita para:** quien vaya a tocar reuniones, y para Felipe como quien la aprueba

**Bloqueante:** la conversación con el equipo (sección 9). Todo lo demás
depende de esa respuesta.

---

## LO PRIMERO, PORQUE CAMBIA TODO EL ENCARGO

La tarea entró al backlog como «`reunion_tarea` = 0, hay que definir qué debe
hacer». Al medirlo contra el repo y la base, **el módulo ya está construido
entero**:

| Pieza | Estado real |
|---|---|
| Backend | `reuniones.controllers.js` (668 líneas) + `agendaReunion.controllers.js` (306) |
| Rutas | 15, con el ciclo de vida completo |
| Front | `ReunionesPanel.jsx`, `CalendarioReuniones.jsx`, `DetalleReunion.jsx`, **`AgendaReunion.jsx`** |
| Servicio | `reunionesService.js`, cableado a `/agenda` |
| Pruebas | `agenda-reunion.test.mjs`, 16 casos |
| Esquema | 3 tablas con CHECK, claves foráneas y `ON DELETE` pensados |

`reunion_tarea` tiene `revisada`, `revisada_at`, `revisada_por`,
`estado_al_cierre` (CHECK: pendiente/completada/bloqueada) y `comentario_id`
apuntando a `tarea_comentario`. Eso no es un esqueleto: es un **acta de
reunión** diseñada con cuidado.

**Entonces esto no es una especificación de algo a construir. Es la
especificación de lo que ya hace, para decidir qué le falta.** Escribir una
spec «desde cero» habría tirado 974 líneas que funcionan.

Es el mismo patrón de los tres errores del briefing: una tabla vacía puede
significar «no existe» o «existe y no se usa», y son problemas opuestos.

### Lo que dicen los datos

```
12 reuniones · TODAS 'terminada' · 23 participantes
 0 con persona_id      0 con empresa_id      0 filas en reunion_tarea
 1 con notas
```

Doce reuniones reales entre el 26-08 y el 22-09. Ninguna asociada a un cliente,
ninguna con temario, casi ninguna con notas. **Se está usando como sala de
videollamada suelta**, no como reunión de trabajo.

El problema no es que falte función. Es que **la función que existe no se usa**,
y hay que averiguar por qué antes de agregar nada.

---

## 1 · QUÉ DEBE HACER

Una reunión es el momento en que el equipo revisa, con un cliente o entre
ellos, un conjunto de tareas. El sistema tiene que dejar registro de **qué se
habló y en qué quedó cada cosa**, para que la próxima no empiece de cero.

Tres cosas, en orden de importancia:

1. **Agendar** — cuándo, con quién, sobre qué cliente.
2. **Llevar el temario** — qué tareas se revisan, y en qué quedó cada una.
3. **Dejar rastro** — que desde una tarea se vea en qué reuniones se habló de
   ella, y que lo dicho quede como comentario en la tarea.

Lo que **no** debe hacer: reemplazar al calendario personal de nadie, mandar
invitaciones por correo (eso es del módulo de correo), ni ser una herramienta
de videollamada propia (la `sala` es un identificador, el video es externo).

---

## 2 · ESTADOS

Ya existen en la base, con CHECK (`reunion_estado_valido`):

```
agendada ──► en_curso ──► terminada
    │            │
    └──────────► cancelada
```

| Estado | Significa | Quién lo cambia |
|---|---|---|
| `agendada` | Creada, con fecha futura | al crear |
| `en_curso` | Alguien entró a la sala | primer participante que entra |
| `terminada` | Se cerró | el anfitrión |
| `cancelada` | No se hizo | anfitrión o quien la creó |

**Reglas de transición:**

- De `terminada` no se vuelve. Una reunión que ya pasó no se reabre: se agenda
  otra. (`tarea` no guarda historial de estados, y reabrir dejaría el acta en
  un estado imposible de auditar.)
- De `cancelada` tampoco. Se reagenda creando una nueva.
- Cancelar una `en_curso` es válido: se cortó a mitad.
- `terminada` fija `terminada_at`; `en_curso` fija `iniciada_at`. Ninguno de
  los dos se sobrescribe si ya tenía valor.

---

## 3 · CAMPOS

### `reunion` — existe completa

| Campo | Obligatorio | Regla |
|---|---|---|
| `titulo` | **sí** | no vacío |
| `sala` | **sí** | **UNIQUE en toda la tabla** — ver riesgo abajo |
| `organizacion_id` | sí, del usuario | nunca del cuerpo del pedido |
| `inicia_at` | sí al agendar | con zona horaria |
| `duracion_min` | no | por defecto 30 |
| `estado` | sí | CHECK, ver arriba |
| `persona_id` | no | prospecto del CRM |
| `empresa_id` | no | cliente |
| `tarea_id` | no | la tarea que originó la reunión |
| `creado_por` | sí | del usuario de la sesión |
| `iniciada_at` / `terminada_at` | no | los pone el sistema |
| `notas` | no | acta libre |
| `recordatorio_at` | no | el servidor avisa 15 min antes |

### `reunion_participante`

Clave `(reunion_id, usuario_id)`. Rol con CHECK: `anfitrion` o `invitado`.
`entro_at` / `salio_at` registran asistencia real, no la invitación.

### `reunion_tarea` — el temario

Clave `(reunion_id, tarea_id)`. `orden` para el orden del día.
`revisada` + `revisada_at` + `revisada_por`: quién la dio por vista y cuándo.
`estado_al_cierre`: CHECK `pendiente` / `completada` / `bloqueada`.
`comentario_id`: el comentario que quedó en la tarea.

**Este último es el diseño más fino del módulo y conviene no perderlo:** lo que
se dice de una tarea en la reunión se guarda como comentario **en la tarea**,
no enterrado en el acta. Así quien abra la tarea mañana lo ve, sin saber que
hubo una reunión.

---

## 4 · REGLAS

1. **La organización sale siempre de `req.user`**, nunca del cuerpo del pedido.
   Una reunión de otra organización no se ve, no se edita, no se lista.
2. **Una tarea solo entra al temario si es de la misma organización.** Sin
   esto, un `tarea_id` adivinado mete una tarea ajena en el acta.
3. **`estado_al_cierre` no cambia el estado de la tarea.** Son cosas distintas:
   una es «cómo quedó en esta reunión», la otra es el estado real. `tarea` no
   guarda historial, así que un cambio automático sería irreversible.
4. **El temario solo se edita mientras la reunión no esté `terminada`.** Un
   acta cerrada no se reescribe.
5. **`sala` es única en TODA la tabla, sin importar la organización** — ver el
   riesgo de abajo.
6. **Quitar una tarea del temario no borra su comentario.** El comentario vive
   en la tarea y ya es parte de su historia.

---

## 5 · PERMISOS

| Acción | Quién |
|---|---|
| Ver una reunión | participantes + Administradores de la organización |
| Crear | cualquier usuario con sesión |
| Editar / reagendar | anfitrión o quien la creó |
| Entrar a la sala | los participantes |
| Terminar | el anfitrión |
| Cancelar | anfitrión o quien la creó |
| Editar el temario | los participantes, mientras no esté terminada |
| Marcar revisada | los participantes |

Un **Cliente** (rol que existe en el enum y nunca se usó) solo debería ver las
reuniones de su empresa. **Sin probar:** los 3 usuarios son Administrador.
Depende del P2 de aislamiento.

---

## 6 · DOS RIESGOS QUE ENCONTRÉ MIDIENDO

### 6.1 · `sala` — VERIFICADO EL 24-09-2026, NO HAY VULNERABILIDAD

El `UNIQUE (sala)` sin `organizacion_id` levantó la sospecha. Se revisó el
código y **el diseño ya había previsto el problema**. Las seis preguntas:

| Pregunta | Respuesta |
|---|---|
| ¿Es aleatorio? | Sí: `vsv-` + `crypto.randomBytes(12)` = 96 bits (`reuniones.controllers.js:37`) |
| ¿Backend o frontend? | Backend, con `node:crypto` |
| ¿El usuario puede elegirlo? | **No.** `sala` no está en el destructuring de `req.body` (línea 169): llega de `nuevaSala()` y nada más |
| ¿Entrar valida organización? | **Sí.** `WHERE r.organizacion_id IS NOT DISTINCT FROM $2` (línea 287) |
| ¿Hay autorización además de conocer la sala? | **Sí.** `puedoVerla()`: creador o participante. Si no, **404** |
| ¿Colisión entre organizaciones? | Improbable a 96 bits; y aunque pasara, `sala` no es por donde se entra |

**Lo que respondía tu preocupación de fondo** —«no basta con que sea difícil de
adivinar si el backend deja entrar solo por conocer el identificador»— es que
**no se entra por la sala**. Se entra por `POST /reuniones/:id/entrar`, que
valida organización y pertenencia antes de devolver el nombre de la sala.
Conocer la sala no abre nada del lado del sistema.

El comentario del código ya lo explicaba:

> «EL NOMBRE DE LA SALA ES LA LLAVE. En Jitsi público, cualquiera que escriba el
> nombre de una sala entra a ella: no hay lista de invitados del otro lado. Por
> eso no se usa el título ni un correlativo —"reunion-3" la abre un desconocido
> probando números— sino 24 caracteres al azar.»

**Queda un riesgo residual, y no es del código:** con Jitsi público, el enlace
sirve a cualquiera que lo tenga, sin sesión. Es el modelo de Jitsi, no un
defecto acá. Si alguna vez se tratan datos sensibles en video, hay que pasar a
un proveedor con lista de invitados (JaaS, LiveKit) — el código ya está
preparado, el dominio es una variable de entorno.

**Conclusión: el punto 2 del P2 se cierra. No hay acción pendiente.**

### 6.3 · Lo que SÍ apareció: `personaId`, `empresaId` y `tareaId` sin validar

Buscando lo de `sala` salió otra cosa. En `crearReunion` (línea 169) los tres
llegan del cuerpo del pedido y entran al INSERT **sin comprobar que sean de la
organización del usuario**:

```js
const { ..., personaId, empresaId, tareaId, ahora } = req.body || {};
// ...
personaId || null, empresaId || null, tareaId || null,
```

**Qué permite:** alguien de la organización A puede crear una reunión con el
`empresaId` de un cliente de la organización B. La reunión sigue siendo de A
—`organizacion_id` sale de `req.user`, eso está bien— así que **no se filtran
datos hacia afuera**: nadie de B ve esa reunión, y quien la creó no obtiene
información de B que no tuviera ya (necesita el UUID de antemano).

**Por qué igual importa:** ensucia la ficha del cliente ajeno con una relación
que no debería existir, y si mañana alguna pantalla muestra «reuniones de esta
empresa» sin filtrar por organización, ahí sí se convierte en fuga.

**Severidad: baja hoy, media si se agrega esa pantalla.** No es urgente y no
justifica tocar el módulo ahora. Va como tarea aparte, no dentro de esta
investigación — el hallazgo fuera de alcance no se mete en la tarea en curso.

La regla 2 de la sección 4 ya lo cubre para el temario; falta aplicarla también
al crear.

### 6.2 · El módulo no se usa como fue diseñado

12 reuniones, 0 con cliente, 0 con temario, 1 con notas. Puede ser:

- **(a)** la pantalla no ofrece asociar cliente ni agregar tareas de forma
  visible, o
- **(b)** el equipo no necesita el temario y usa la sala como link de video.

**Son problemas opuestos.** (a) se arregla con UX; (b) significa que el temario
sobra y habría que dejar de mantenerlo.

**No lo voy a deducir del dato** — es exactamente el error del briefing. Se
resuelve preguntándole al equipo o mirando la pantalla con alguien que la use.

---

## 7 · EVIDENCIA QA

Ya existe `qa/casos/agenda-reunion.test.mjs` con 16 casos. **Antes de escribir
pruebas nuevas hay que leerlo:** duplicar cobertura es trabajo tirado.

Lo que una suite completa tendría que cubrir, marcando lo que falta verificar:

**Ciclo de vida**
- agendada → en_curso → terminada deja `iniciada_at` y `terminada_at`
- de terminada no se vuelve a en_curso
- cancelar una en_curso es válido
- un estado inventado se rechaza (lo cubre el CHECK, pero el API debe dar 400 y no 500)

**Temario**
- una tarea de otra organización no entra → 404
- el `orden` es correlativo y no se repite
- marcar revisada deja `revisada_at` y `revisada_por`, y no los pisa al remarcar
- marcar revisada **no cambia** el estado de la tarea
- el comentario aparece en la tarea, no solo en el acta
- quitar del temario no borra el comentario
- no se edita el temario de una reunión terminada

**Aislamiento**
- una reunión de otra organización da 404, no 403 (403 confirma que existe)
- un `id` que no es UUID da 400, no 500
- sin sesión, 401

**Lo que no se puede probar hoy**
- el rol Cliente: no hay ninguno en la base

---

## 8 · CRITERIOS DE ACEPTACIÓN

Esto **no** es «que las pruebas pasen»: hoy pasan y el módulo no se usa.

1. Una reunión se agenda **asociada a un cliente o persona** en menos de 3
   clics, y eso se ve en la pantalla sin buscarlo.
2. Al terminar, el acta queda: qué se revisó, cómo quedó cada tarea, y quién
   lo marcó.
3. Desde una tarea se ve en qué reuniones se habló de ella
   (`GET /reuniones/tarea/:tareaId/reuniones`, que ya existe).
4. Los comentarios de la reunión aparecen en la tarea con el nombre de quien
   los escribió.
5. Ninguna reunión de otra organización es visible ni alcanzable.
6. **El criterio de verdad:** la próxima reunión real del equipo se hace con el
   temario del sistema. Si después de eso siguen sin usarlo, el problema es el
   diseño y no la falta de funciones.

---

## 9 · QUÉ HACER, EN ORDEN

**No implementar nada todavía.**

- [x] **Revisar `sala`** — hecho el 24-09. Sin vulnerabilidad, ver 6.1.
- [ ] **Preguntar al equipo** por qué las 12 reuniones no tienen cliente ni
      temario. Diez minutos, y decide todo lo demás. Es el único paso que
      bloquea al resto.
- [ ] **Mirar `AgendaReunion.jsx` con alguien que lo use**, para separar (a)
      «no se ve» de (b) «no se necesita».
- [ ] **Recién ahí** decidir: ajustar la UX, completar lo que falte, o dejarlo.
- [ ] Aparte y sin prisa: validar `personaId`/`empresaId`/`tareaId` al crear
      (6.3). Tarea propia, no parte de esta investigación.

### Las preguntas para el equipo

Sin proponer solución, para no inducir la respuesta:

1. ¿Cómo hacen las reuniones hoy?
2. Cuando tienen una, ¿dónde anotan el temario?
3. ¿Qué hacen con los acuerdos y las tareas que salen de ahí?
4. ¿Usarían el temario de la plataforma si estuviera a la vista al crear o
   iniciar la reunión?
5. ¿Qué necesitan consultar *después* de una reunión?
6. `AgendaReunion`: ¿les sirve, no la conocen, o no la necesitan?
7. Si la próxima reunión tuviera que hacerse con este módulo, ¿qué se lo
   impediría?

La 6 y la 7 son las que separan descubribilidad de necesidad real.

### Fuera de alcance

Crear tablas · rehacer `reunion_tarea` · pantallas nuevas · cambiar el flujo ·
reescribir las 16 pruebas · construir un módulo. Ya hay cuatro pantallas.
