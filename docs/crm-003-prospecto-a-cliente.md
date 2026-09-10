# CRM-003 · De prospecto a cliente · el caso Miguel

**Preparado el:** 10 de septiembre de 2026
**Estado:** planteamiento — **no se ha modificado nada**

---

## El síntoma

> *"pasó de prospecto a cliente, que es lo que pasó con Miguel, que contrató y
> no aparece específico"*

Miguel está en **tres lugares que no se conocen entre sí**:

| Dónde | Qué dice |
|---|---|
| `persona` | *Miguel ginio jare* · necesidad: «crear empresa, contabilidad» · **etapa comercial VACÍA** |
| `tarea` | *MIGUEL GINIO ALIMENTANCIÓN E.I.R.L* · `persona_id` **NULL** · `empresa_id` **NULL** |
| Observaciones | *"contrató creación de empresa"* — texto libre, escrito a mano |

**El sistema sabe que contrató solo porque alguien lo escribió en un campo de
texto.** Nada enlaza el prospecto con su ticket ni con la empresa que va a
nacer.

---

## La causa medida

```
persona_empresa:                    0 filas
prospectos marcados "Ganado":       2  — ninguno con empresa asociada
```

La tabla que uniría prospecto y cliente **existe desde siempre y nunca se ha
usado**. No falta código: el paso «prospecto → cliente» no está implementado en
ninguna parte.

---

## El problema de fondo que hay que resolver primero

`persona_empresa` tiene esta forma:

```
persona_id   NOT NULL
empresa_id   NOT NULL     ← acá está el problema
cargo
principal
```

**Exige que la empresa ya exista.** Y el caso de Miguel es justo el contrario:

> *"si me contrata una creación de empresa no tiene RUT; no siempre es así, a
> veces es lo contrario"*

Son dos situaciones distintas y el modelo solo soporta una:

### Caso A · La empresa ya existe
```
Juan Pérez  →  COMERCIAL ABC SPA
```
Es un contacto de un cliente en cartera. `persona_empresa` sirve tal cual.

### Caso B · La empresa todavía no existe ← **el caso Miguel**
```
Miguel  →  contrató "Creación de Empresa"  →  ¿?  →  RUT  →  empresa real
                                            └─ acá no hay nada que enlazar
```

Obligar a crear una empresa vacía y sin RUT solo para poder enlazarla
ensuciaría la cartera con empresas que no existen. **Eso no se debe hacer.**

---

## Tres caminos posibles

### Opción 1 · Enlazar el prospecto al ticket
Usar `tarea.persona_id`, que **ya existe y está en NULL**.

```
Miguel (persona) ←── tarea "MIGUEL GINIO ALIMENTANCIÓN E.I.R.L"
                          ↓ cuando nazca la empresa
                     tarea.empresa_id
```

- **A favor:** cero cambios de esquema. Se puede hacer hoy.
- **En contra:** el vínculo vive en el ticket. Si se archiva, se pierde el rastro.

### Opción 2 · Permitir `empresa_id` nulo en `persona_empresa`
Que la fila exista antes que la empresa, con un campo de estado
(«pendiente de creación» → «creada»).

- **A favor:** un solo lugar para las dos direcciones.
- **En contra:** `persona_empresa` deja de significar «esta persona pertenece a
  esta empresa» y pasa a significar dos cosas a la vez.

### Opción 3 · Una tabla de *oportunidad*
Lo que planteaste: el proceso comercial como entidad propia.

```
oportunidad
  persona_id       Miguel
  servicio_id      Creación de Empresa
  estado           ganada
  empresa_id       NULL → se llena cuando nace la empresa
  tarea_id         el ticket que la ejecuta
```

- **A favor:** modela lo que de verdad pasa. Sirve para todo el embudo, no solo
  para este caso. Responde «¿qué contrató cada prospecto?», que hoy no se puede.
- **En contra:** tabla nueva, pantalla nueva. Es el camino más largo.

> **Recomendación:** empezar por la **1** —resuelve el caso Miguel hoy, sin
> migración— y evaluar la **3** cuando la máquina de ventas necesite responder
> «¿cuántas oportunidades hay abiertas y por cuánta plata?».
>
> La 2 la descartaría: hace ambigua una tabla que hoy es clara.

---

## ❓ Lo que hay que decidir antes de tocar código

**a) ¿Qué significa `persona_empresa`?**

Hoy tiene `cargo` como texto libre. Sin un catálogo, cada quien escribe lo que
quiere y la tabla deja de servir para filtrar. ¿Cuáles son los roles reales?

```
❓ dueño · representante legal · contacto · socio · trabajador · ¿otro?
```

**b) ¿Cuándo un prospecto pasa a cliente?**

- ¿Cuando dice que sí? *(etapa «Ganado»)*
- ¿Cuando paga?
- ¿Cuando existe la empresa con RUT?

De esto depende cuándo se dispara la conversión, y hoy no está definido.

**c) ¿Qué pasa con el prospecto después?**

- ¿Se archiva y solo queda la empresa?
- ¿Sigue vivo como contacto de esa empresa?
- ¿Queda en «Ganado» para siempre, para poder medir la conversión?

> Yo dejaría el prospecto vivo y enlazado: borrarlo destruye la historia de
> cómo llegó ese cliente, que es justo lo que una máquina de ventas necesita
> medir.

---

## El dato que hace esto urgente

```
135 prospectos activos
101 sin etapa comercial   (75%)
111 sin acción siguiente  (82%)
  2 marcados "Ganado"     — ninguno convertido
```

**El embudo no se está usando.** Y automatizarlo antes de arreglar esto sería
automatizar el vacío: la máquina de ventas terminaría creando prospectos que
nadie mueve de etapa, igual que los 101 de hoy.

Por eso CRM-003 va **antes** que la automatización desde WhatsApp, no después.
