# Usos del sellado

Cada corrida lo desgasta: se anota aquí. Huella del archivo: `huella_sellado.txt`.

| Fecha | Para qué | Motor | Quién abrió el contenido | Resultado |
|---|---|---|---|---|
| 04-11-2026 | Línea base | Sin cambios en cómo responde. Modelo v1 de `motor/modelo.json` | Nadie, salvo el agente que lo escribió | `resultados/sellado-2026-11-04.json` |
| 05-11-2026 | Después de la sección 03 y parte de la 04 y la 05 | Mismo modelo v1 | Nadie | `resultados/sellado-2026-11-05.json` |
| 05-11-2026 | Diagnóstico de un «dijo lo prohibido», con `diagnostico_prohibido.py`. Solo tipos, sin frases | El mismo | Nadie. Se supo: categoría trampa, sin marcas de otra organización, repitió lo que la persona escribió | Sin archivo |
| 05-11-2026 | Después de `motor/enfocar.py` | Mismo modelo v1 | Nadie | `resultados/sellado-2026-11-05b.json` |

**Límites del conjunto:**
- 2 de sus frases ya estaban en el entrenamiento por coincidencia antes de sellar. Desde el 04-11, `motor/entrenar.py` las rechaza.
- Lo escribió un agente que no vio el motor, el benchmark ni las sondas, pero es una IA, no los usuarios.
- El mismo agente escribió el 70 % de desarrollo, y se repartieron al azar. Quien ajuste con el desarrollo verá el mismo estilo de frases.
- Quien lanzó al agente sí conocía el motor, y escribió la descripción funcional que recibió.

**Cambios del corredor después de la línea base (05-11):** contesta «sí» si el asistente pide confirmar una enseñanza, y cuenta «¿te refieres a…?» como pedir aclarar. El próximo uso del sellado corre con este corredor: al compararlo con la línea base, hay que decirlo.
