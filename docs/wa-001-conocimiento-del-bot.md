# WA-001 · El documento de conocimiento del bot

**Preparado el:** 10 de septiembre de 2026
**Para:** Felipe y Matías — esto no lo puede escribir un programador
**Bloquea a:** toda la máquina de ventas

---

## Por qué esto va primero

El bot de WhatsApp **ya está construido y bien instruido**. Sus reglas dicen:

> *"Responde solo con la información del conocimiento entregado. Si te preguntan
> algo que no está ahí, dilo y ofrece derivar a una persona. Nunca inventes
> precios, plazos ni montos."*

Y su base de conocimiento **está vacía**: cinco secciones, las cinco dicen
`(TODO)`.

O sea: si se enciende hoy, responde *"no tengo esa información, lo derivo"* a
absolutamente todo. Correcto, y completamente inútil.

**Ningún modelo mejor arregla esto.** No es un problema de IA, es que no hay
nada que decir.

---

## La buena noticia: la mitad ya está en el sistema

Al revisar la base aparecieron **18 servicios** y **6 planes con sus tramos de
precio reales**. Eso ya no hay que inventarlo — está abajo, listo para copiar.

Lo que falta es lo que solo ustedes saben: qué incluye cada plan, en cuánto
tiempo se hacen las cosas, y qué responden hoy por WhatsApp.

---

## SECCIÓN 1 · Quiénes somos

Lo que un desconocido necesita saber en tres frases.

| Dato | Respuesta |
|---|---|
| ¿Qué es VSV? | ❓ |
| ¿Desde cuándo? | ❓ |
| ¿Dónde están? (comuna, ciudad) | ❓ |
| ¿Atienden presencial, en línea o ambas? | ❓ |
| ¿A quién atienden? (pymes, personas naturales, ambas) | ❓ |
| Horario de atención | ❓ |
| ¿Cómo se contacta a una persona de verdad? | ❓ |

---

## SECCIÓN 2 · Servicios

**Estos 18 ya están cargados en el sistema.** Falta una frase por cada uno: qué
es, en lenguaje de cliente.

### Tributaria
- Declaración F29 (IVA mensual) — ❓
- Operación Renta (F22 anual) — ❓
- Facturación Electrónica — ❓
- Normalización Tributaria — ❓
- Bloqueo de Factura — ❓

### Contabilidad
- Contabilidad Mensual — ❓
- Auditorías Contables — ❓
- Auditorías de Comunidades — ❓

### Legal
- Creación de Empresa — ❓
- Inicio de Actividades — ❓
- Modificación de Sociedad — ❓
- Término de Giro — ❓
- Prescripción de Deudas — ❓
- Trámites Dirección del Trabajo — ❓

### RRHH
- Remuneraciones (RRHH) — ❓

### Soporte
- Oficina Virtual — ❓
- Página Web — ❓
- Marketing — ❓

---

## SECCIÓN 3 · Precios

### Ya está cargado: los planes mensuales

El precio depende de **cuánto factura el cliente al mes**. Esto sale de la base
tal cual:

| Plan | Facturación mensual | Precio |
|---|---|---|
| **FREE** | cualquiera | $0 |
| **EMPRENDEDOR** | cualquiera | $10.000 |
| **OFICINA VIRTUAL** | — | $10.000 |
| **GO** | $0 – $3.000.000 | $30.000 |
| | $3.000.000 – $10.000.000 | $40.000 |
| | $10.000.000 – $50.000.000 | $50.000 |
| | sobre $50.000.000 | $70.000 |
| **EXECUTIVE** | $0 – $3.000.000 | $50.000 |
| | $3.000.000 – $10.000.000 | $70.000 |
| | $10.000.000 – $50.000.000 | $100.000 |
| | $50.000.000 – $100.000.000 | $200.000 |
| | sobre $100.000.000 | $350.000 |
| **FULL EMPRENDEDOR** *(incluye RRHH)* | $0 – $3.000.000 | $60.500 |
| | $3.000.000 – $10.000.000 | $85.000 |
| | $10.000.000 – $50.000.000 | $120.000 |
| | $50.000.000 – $100.000.000 | $240.000 |
| | sobre $100.000.000 | $350.000 |

### ❓ Lo que falta decidir

**a) ¿Qué incluye cada plan?**

La tabla `plan_servicio_config` existe y está **vacía**: el sistema no sabe qué
servicios trae cada plan. Sin eso, el bot puede decir el precio pero no qué se
lleva por él.

| Plan | ¿Qué servicios incluye? |
|---|---|
| FREE | ❓ |
| EMPRENDEDOR | ❓ |
| GO | ❓ |
| EXECUTIVE | ❓ |
| FULL EMPRENDEDOR | ❓ (¿solo se diferencia por RRHH?) |
| OFICINA VIRTUAL | ❓ |

**b) Los servicios de una vez** (creación de empresa, término de giro,
auditorías…) no tienen precio en el sistema.

| Servicio | Precio |
|---|---|
| Creación de Empresa | ❓ |
| Inicio de Actividades | ❓ |
| Término de Giro | ❓ |
| Modificación de Sociedad | ❓ |
| Auditoría | ❓ |
| Página Web | ❓ |

**c) ¿El bot puede dar precios por WhatsApp?**

Es una decisión comercial, no técnica. Tres opciones:

1. **Sí, todos.** Más rápido, y el cliente compara con la competencia.
2. **Solo un "desde".** «Desde $30.000, depende de tu facturación. ¿Cuánto
   facturas al mes?» — convierte la pregunta de precio en calificación.
3. **Ninguno.** Siempre deriva a una persona.

> **Recomendación:** la 2. Es la única que convierte «¿cuánto cuesta?» en una
> conversación de venta en vez de una cotización sin contexto.

---

## SECCIÓN 4 · Plazos

Lo que los clientes preguntan y hoy se responde de memoria.

| Pregunta | Respuesta |
|---|---|
| ¿Cuánto demora crear una empresa? | ❓ días hábiles |
| ¿Y el inicio de actividades? | ❓ |
| ¿Cuándo vence el F29? | ❓ (¿día 12 o 20 según facturación electrónica?) |
| ¿Cuándo es la Renta? | ❓ |
| ¿Hasta cuándo reciben documentos del mes? | ❓ |
| ¿En cuánto responden un WhatsApp? | ❓ |
| ¿Cuánto demora un término de giro? | ❓ |

---

## SECCIÓN 5 · Preguntas frecuentes

**La sección que convierte al bot en algo útil.** No hay que inventarlas: son
las que ya llegan por WhatsApp.

**Cómo llenarla:** abrir el WhatsApp de la oficina, mirar los últimos 30
mensajes de clientes nuevos, y anotar las preguntas que se repiten con la
respuesta que se dio.

Formato:

```
P: ¿Necesito tener empresa para que me lleven la contabilidad?
R: (la respuesta real que darían por escrito)
```

Arranque sugerido, para completar:

| Pregunta | Respuesta |
|---|---|
| ¿Qué necesito para empezar? | ❓ |
| ¿Atienden a personas naturales con giro? | ❓ |
| ¿Puedo cambiar de plan después? | ❓ |
| ¿Cómo se paga? ¿Cuándo? | ❓ |
| Ya tengo contador, ¿pueden tomar mi empresa? | ❓ |
| ¿Qué documentos tengo que enviarles cada mes? | ❓ |
| ¿Trabajan con empresas de otras regiones? | ❓ |

---

## Cómo se carga esto al sistema

Dos caminos, ya construidos:

**Rápido:** editar `src/services/whatsapp/conocimiento.js`. Se despliega con el
código.

**Mejor:** la tabla `whatsapp_conocimiento` (hoy con **0 filas**) permite
cargarlo por organización sin tocar código ni desplegar. Es la vía correcta si
esto se va a ajustar seguido — y se va a ajustar seguido.

---

## Qué NO hay que escribir

- **Nada que no sepan con certeza.** El bot tiene prohibido inventar; un dato
  errado acá se convierte en una respuesta errada a un cliente real.
- **Nada confidencial.** Todo esto se le puede mostrar a un desconocido.
- **Márgenes, costos internos, datos de otros clientes.**

Si algo no se sabe, se deja fuera: el bot dirá *"no tengo esa información, lo
derivo"*, que es la respuesta correcta.

---

## Antes de encender el bot

Con el documento lleno, faltan dos cosas de configuración:

```
whatsapp_sesion.activo   = false   → hay que reconectar el número
whatsapp_sesion.auto_ia  = false   → hay que activarlo a propósito
```

Y una prueba de QA que ya está pensada: escribirle al bot **preguntas cuya
respuesta no está en el documento**, y comprobar que deriva en vez de inventar.
Eso se verifica antes de que hable con un cliente de verdad.
