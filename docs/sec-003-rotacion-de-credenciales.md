# SEC-003 · Rotación de credenciales expuestas

**Inventario del:** 10 de septiembre de 2026
**Estado:** pendiente de ejecución
**Depende de:** SEC-001 ✅ (repositorio privado, verificado)

---

## Qué se midió

El `.env` estuvo en **11 commits** de un repositorio público. Se compararon **por
hash** —nunca por valor— las claves de cada commit contra el `.env` actual.

| | |
|---|---|
| Claves en el `.env` de hoy | 34 |
| **Expuestas y aún vigentes** | **29** |
| Nunca expuestas | 5 |

Las 5 que se salvaron se agregaron después del último commit con `.env`:
`GROQ_API_KEY`, `SII_MESES_ATRAS`, `VSV_AI_URL`, `VSV_AI_PROVEEDOR`,
`VSV_AI_MODELO`.

> **Poner el repositorio en privado no revierte esto.** Estuvo público durante
> meses; hay que asumir que fue clonado e indexado. Rotar es la única
> mitigación real.

---

## Las 29, por urgencia

De las 29, **9 no son secretos** —son configuración que no da acceso a nada—:
`PORT`, `DBS_HOST`, `DBS_PORT`, `DBS_DATABASE`, `DBS_USER`, `VITE_SUPABASE_URL`,
`SUPABASE_EMAIL`, `GMAIL_EMAIL`, `GMAIL_EMAIL_PRINCIPAL`, `RESEND_FROM`,
`DTE_RUT`, `DTE_DV`, `DTE_CIUDAD`, `BANCO_RUT`, `BANCO_DV`.

Revelan qué se usa y con qué cuenta —información útil para quien quiera
atacar—, pero no se rotan: son datos, no llaves.

**Quedan 14 que sí hay que rotar.**

### 🔴 Nivel 1 · Dan acceso al dinero o a los datos de clientes

| Clave | Qué abre | Dónde se cambia |
|---|---|---|
| `BANCO_PASS` | El portal del banco | Portal del banco |
| `SII_PFX_PASS` | La firma electrónica | Clave del certificado `.pfx` |
| `DTE_PASS` | Emisión de documentos ante el SII | Portal del SII |
| `DBS_PASSWORD` | La base de datos completa | Supabase → Database → Reset password |
| `SUPABASE_PASSWORD` | Cuenta de Supabase | Supabase → Account |
| `VITE_SUPABASE_KEY` | API de Supabase | Supabase → API → Reset |

### ⚠️ `VITE_SUPABASE_KEY` · el hallazgo más serio de este inventario

**Es una clave `sb_secret_`** — el equivalente actual de `service_role`. Salta
todas las políticas RLS: quien la tenga puede leer y escribir cualquier tabla
de la base sin restricción.

Y está declarada con el prefijo **`VITE_`**, que le dice a Vite que la incruste
en el paquete que se descarga el navegador.

**Hoy no está llegando al navegador, pero por casualidad, no por diseño:**

- `src/database/supabase.js` la lee con `import.meta.env.VITE_SUPABASE_KEY`
- **Ningún archivo importa ese módulo**, así que Vite lo descarta del paquete
- Verificado sobre `dist/` compilado el 09-09: la clave no aparece

Basta con que alguien importe `src/database/supabase.js` desde cualquier
componente para que **la clave secreta se publique en el JavaScript del sitio**,
sin ningún aviso: compila igual y las pruebas pasan igual.

**Qué hacer, además de rotarla:**

1. Renombrarla **sin** el prefijo `VITE_` (por ejemplo `SUPABASE_SECRET_KEY`).
   El backend la usa por `process.env` en `bancos.controllers.js` y no necesita
   ese prefijo.
2. Si el frontend llegara a necesitar Supabase, que use una clave
   **publicable** (`sb_publishable_`), nunca la secreta.
3. Borrar o vaciar `src/database/supabase.js` mientras no se use: hoy es una
   trampa esperando a que alguien lo importe.

Esto es independiente de la exposición del repositorio y seguiría siendo un
problema aunque el `.env` nunca se hubiera subido.

### 🟠 Nivel 2 · Correo y servicios de terceros

| Clave | Dónde |
|---|---|
| `GMAIL_PASSWORD` | Google → Seguridad → Contraseñas de aplicación |
| `GMAIL_PASSWORD_PRINCIPAL` | Igual, otra cuenta |
| `RESEND_API_KEY` | resend.com → API Keys → Revoke + Create |
| `ANTHROPIC_API_KEY` | console.anthropic.com → API Keys |
| `OPENAI_API_KEY` | platform.openai.com → API Keys |
| `GEMINI_API_KEY` | aistudio.google.com → API Keys |

Las de IA se facturan por uso: expuestas, alguien puede gastar tu cuota.
Revisar el consumo de los últimos meses por si hay uso que no reconoces.

### 🔒 Nivel 3 · No se toca todavía

| Clave | Por qué |
|---|---|
| `ENCRYPTION_KEY` | **SEC-007.** Cambiarla sin re-cifrar deja ilegibles 882 valores: RUT y correos de clientes, claves del SII. Necesita el script de convivencia OLD/NEW y backup verificado |
| `ENCRYPTION_IV` | El código **no la usa** — genera un IV aleatorio por dato, que es lo correcto. No protege nada, así que rotarla no cambia nada. Se puede borrar del `.env` |

---

## Orden de ejecución

```
1. Nivel 1, una por una
      ↓
   cambiar en el proveedor
      ↓
   actualizar .env local
      ↓
   actualizar variables en Railway
      ↓
   comprobar que el sistema sigue andando
      ↓
2. Nivel 2, igual
      ↓
3. Nivel 3 = SEC-007, después del backup
```

**Una a la vez.** Si se cambian seis de golpe y algo deja de funcionar, no se
sabe cuál fue.

### Dónde hay que actualizar cada una

No basta con el `.env` local:

1. `.env` en tu máquina
2. **Variables de entorno en Railway** (el backend desplegado)
3. **Secretos de GitHub Actions** — el CI usa `DBS_*` y `ENCRYPTION_KEY`
   (ver `.github/workflows/qa.yml`)

Si se olvida el 2, producción se cae. Si se olvida el 3, el QA automático
empieza a fallar sin motivo aparente.

---

## Comprobación después de cada rotación

| Clave rotada | Cómo saber que sigue funcionando |
|---|---|
| `DBS_PASSWORD` | El backend arranca y responde |
| `SII_PFX_PASS` / `DTE_PASS` | Emitir un documento de prueba |
| `BANCO_PASS` | Entrar al portal manualmente |
| `GMAIL_PASSWORD` | Enviar un correo de prueba |
| `RESEND_API_KEY` | Una campaña de prueba a una dirección propia |
| API de IA | Preguntarle algo al asistente |

---

## Lo que queda pendiente después de SEC-003

**Reescribir el historial** (`git filter-repo` o BFG) para sacar el `.env` de
los 11 commits. Es opcional y va al final: si el repositorio fue público, hay
que asumir que ya se leyó, y por eso **rotar es la mitigación y borrar es
higiene**. Además exige un push forzado que rompe cualquier clon existente.
