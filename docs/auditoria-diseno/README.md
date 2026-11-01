# Diseño · VSV PRO (noviembre 2026)

| Archivo | Para qué |
|---|---|
| **`Auditoria_Diseno_VSV_PRO_Completo.pdf`** | **Todo junto (48 láminas):** Parte I auditoría · Parte II módulo por módulo (18 módulos, reglas antes de editar) · Parte III plan, lista de control y prompt |
| `Auditoria_Diseno_VSV_PRO.pdf` | Solo la auditoría (25 láminas), versión corta para la reunión |
| `PROPUESTA_POR_MODULO.md` | El documento: lo mismo de la Parte II, editable |
| `PROMPT_DISENO.md` | El prompt para implementar el rediseño en una sesión futura, fase por fase |
| `capturas/` | Pantallas actuales (escritorio, móvil y `modulos/` con cada sub-sección) |
| `fuente/` | `index.html` (auditoría), `modulos.py` (fuente única de la Parte II), `por_modulo.html` (generado), `estilo.css` (= el sistema de diseño propuesto) |

## Regenerar

```bash
python docs/auditoria-diseno/fuente/modulos.py      # por_modulo.html + PROPUESTA_POR_MODULO.md
```

Luego abrir `fuente/por_modulo.html` en Chrome → Imprimir → Guardar como PDF
(A4 horizontal, márgenes «ninguno», gráficos de fondo activados), o con
Playwright `page.pdf()`.

Las capturas usan datos de prueba: los montos en $0 y las listas vacías son de
la simulación, no del sistema real.
