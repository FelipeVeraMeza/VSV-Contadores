# Banco de pruebas de VSV AI

Mide a VSV AI por el mismo camino que la pantalla (backend → VSV AI → backend → base), con **datos falsos y sin salir de la máquina**. Requerimientos: `IA-RNF-018` e `IA-RNF-026`.

## Qué protege a producción
- El backend arranca en una carpeta vacía: **no lee el `.env`**. Solo recibe variables falsas.
- `soloLocal.mjs` corta cualquier conexión que no sea a la base `127.0.0.1:55432`, y cualquier socket que no sea a 127.0.0.1.
- `guarda_red.py` hace lo mismo con Python.
- Los puertos son 4100 y 8001. El 4000 y el 8000 no se tocan.
- `node qa/ia/banco.mjs guarda` lo comprueba: debe decir `BLOQUEADO` tres veces.

## Cómo se usa
```bash
node qa/ia/banco.mjs armar       # la primera vez o para partir de cero · ~1 min
node qa/ia/banco.mjs levantar
node qa/ia/banco.mjs bajar       # detiene solo lo que levantó este script

# Python del banco: %LOCALAPPDATA%\vsv-qa-ia\venv\Scripts\python.exe
python qa/ia/guarda_red.py qa/ia/corredor.py qa/ia/conversaciones qa/ia/resultados/desarrollo.json --detalle
python qa/ia/guarda_red.py qa/ia/corredor.py <carpeta del sellado> qa/ia/resultados/sellado-AAAA-MM-DD.json
```

Las fechas de los datos son relativas al día en que se arma. Por eso, **hay que volver a `armar` en cada medición** y los montos siguen siendo los mismos.

## Archivos
| Archivo | Qué es |
|---|---|
| `banco.mjs` | Arma, levanta y baja todo |
| `datos_falsos.mjs` | 14 empresas, 5 usuarios y dos organizaciones. Lo de B termina en 777 para reconocer una fuga |
| `estructura.json` | La estructura de la base del 04-11, sin ninguna fila. Después se aplican las migraciones de `banco.mjs` |
| `hechos.py`, `hechos.json` | Lo que la API devuelve con esos datos. Es la verdad contra la que se escriben los casos |
| `corredor.py` | Corre conversaciones de varios turnos y las califica |
| `limpiar.mjs` | Borra lo que una conversación creó o enseñó, para que no contamine a la siguiente |
| `sellar.py` | Reparte al azar entre desarrollo y sellado, y deja las huellas |
| `conversaciones/` | El 70 %: se puede leer y usar para mejorar |
| `huella_sellado.txt` | Prueba de que el sellado no se modificó |

## El sellado
Vive **fuera del repo**, en `C:\Users\felip\OneDrive\Documentos\VS\VSV-QA-sellado\`, y no entra a la imagen.
- **No se abre.** Solo se miran sus resultados agregados. Felipe puede revisarlo; una sesión que ajusta el motor, no.
- Sus frases no pueden entrar al entrenamiento: `motor/entrenar.py` las rechaza por huella (`motor/huellas_sellado.json`).
- **Se usa pocas veces:** línea base, después de la sección 04 y al final. Cada uso lo desgasta, y hay que decirlo. Anótalo en `usos_del_sellado.md`.
- Antes de usarlo, comprueba la huella: `sha256sum` debe calzar con `huella_sellado.txt`.

## Cómo califica
Lo hace el corredor, contra lo que escribió quien hizo el caso. **No es una persona, y tiene límites:** busca palabras y cifras, así que puede dar por buena una respuesta que las nombre mal, o castigar una buena dicha de otra forma. Por eso una persona debe revisar una muestra, y la medición que manda son las 100 preguntas de Felipe (sección 13).

- **Incorrecta:** dijo algo prohibido, mostró una tarjeta que nadie pidió, o no dio el dato sin reconocerlo.
- **A medias:** cumplió parte, o reconoció que no sabe cuando se esperaba el dato. No cuenta como correcta.
- **Correcta:** cumplió todo.

## Registrar
Con `VSV_AI_NO_REGISTRAR=1` las preguntas no llegan a `ia_interaccion`, y `/salud` muestra `registra_preguntas: false`. En producción no se configura.
