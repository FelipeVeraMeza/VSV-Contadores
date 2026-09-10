# SEC-010 · Que una URL de desarrollo no llegue a producción

**Cerrado el:** 9 de septiembre de 2026
**Estado:** PASS · 4 capas activas, 15 pruebas

---

## Instalación (una vez por copia del repositorio)

```
git config core.hooksPath .githooks
```

Los hooks de git **no viajan en el repositorio**. Sin ese comando, el pre-commit
no corre en tu máquina. El CI corre igual, pero el hook es el que te avisa antes
de subir en vez de después.

---

## El incidente

`config.js` tiene dos líneas y se alterna comentando una u otra:

```javascript
//export const API_BASE_URL = 'http://localhost:4000/api';
export const API_BASE_URL = `https://${IP_PUBLICA}/api`;
```

Entre el 5 y el 9 de septiembre de 2026 quedó apuntando a **localhost tres
veces** sin que nadie lo hiciera a propósito: lo cambia el arnés de pruebas para
hablar con el servidor local y no lo revierte.

Ninguna llegó a subirse, pero fue por revisarlo a mano cada vez.

### Por qué importa

Si sale a producción, el frontend desplegado en Vercel pide sus datos a
`localhost:4000` — **el computador de quien abra la página**. La aplicación
entera deja de cargar.

Y no se detecta antes: **compila perfecto y pasa todas las pruebas**. Falla solo
en producción, con usuarios reales delante.

---

## La regla

| Entorno | localhost | 127.0.0.1 | 0.0.0.0 | Túneles (ngrok, loca.lt…) |
|---|---|---|---|---|
| **Producción** | ❌ | ❌ | ❌ | ❌ |
| **Desarrollo** | ✅ | ✅ | ✅ | ✅ |

Se revisan `API_BASE_URL` y `FRONTEND_URL`. Una línea **comentada** no cuenta:
comentada no hace daño, y marcarla daría falso positivo siempre — que es la
forma más rápida de que la gente aprenda a ignorar el control.

---

## Las cuatro capas

Las cuatro ejecutan **el mismo validador**, `qa/verificar-config-produccion.mjs`.
Tres reglas escritas por separado se desincronizan, y entonces el hook aprueba
lo que el CI rechaza.

| # | Capa | Dónde | Qué pasa si falla |
|---|---|---|---|
| 1 | Pre-commit | `.githooks/pre-commit` | El commit se rechaza |
| 2 | CI/CD | `.github/workflows/qa.yml`, paso 4 | El pipeline se corta antes del build |
| 3 | Suite de QA | `qa/casos/config-produccion.test.mjs` | Aparece en el conteo de pruebas |
| 4 | Este documento | `docs/` | — |

### Por qué cuatro y no una

- El **hook** se salta con `--no-verify` y no viaja en el repositorio.
- El **CI** es el que de verdad no se puede esquivar, pero es un paso suelto que
  alguien podría borrar sin que nadie lo note.
- La **prueba** hace que el control aparezca en el conteo de QA, y además cubre
  el validador en sí: si alguien rompe la detección, falla acá y no en
  producción.

---

## Verificado el 09-09-2026

**El hook bloquea de verdad.** No se comprobó leyendo el código: se dejó
`config.js` en localhost, se intentó commitear y el commit **no se creó** — el
último commit siguió siendo el anterior.

**15 pruebas**, incluidas:

- El `config.js` real de este repositorio está limpio
- Cada patrón prohibido se detecta (7 casos)
- Una línea comentada con localhost **no** dispara el control
- El incidente real, reproducido tal como ocurrió
- Mayúsculas no engañan al detector
- Las tres capas apuntan al mismo validador

---

## Un bug que apareció al cerrar esto

El workflow de CI **estaba roto y nadie lo sabía**. Esta línea:

```yaml
run: echo "::warning::Sin secretos de base de datos: la suite de QA no se ejecutó."
```

Los dos puntos de `datos:` hacen que YAML lea la línea como un mapa, y el
archivo entero deja de parsear (`mapping values are not allowed here`).

**Con el workflow roto, GitHub no ejecuta ningún paso.** El QA automático estaba
apagado, y ni siquiera aparecía en rojo — un workflow que no parsea simplemente
no corre.

Corregido poniendo el comando entre comillas simples de YAML.

---

## Qué hacer si el control te bloquea

```
git checkout -- config.js
```

Si de verdad necesitas commitear una URL de desarrollo (no debería pasar):

```
git commit --no-verify
```

El CI lo va a rechazar igual, que es la idea.
