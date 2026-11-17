#!/usr/bin/env bash
# Mide VSV AI en el banco local (07-11-2026): levanta el VSV AI (8001) en este mismo proceso, corre el
# corredor y lo baja. El backend del banco (4100) tiene que estar arriba (banco.mjs levantar).
#   medir.sh <proveedor vsv|mixto> <carpeta de conversaciones> <salida.json>
# Variables opcionales que pasan al VSV AI: VSV_AI_MODELO_RESPALDO, VSV_AI_MIXTO_SEGURIDAD,
# VSV_AI_MIXTO_BASE, VSV_AI_RESPALDO_TIEMPO.
# Por qué existe: en algunas terminales de Windows el VSV AI que lanza banco.mjs como
# proceso desacoplado muere a los segundos sin dejar error. Acá vive y muere con la medición.
#   bash qa/ia/medir.sh vsv   qa/ia/conversaciones qa/ia/resultados/desarrollo-AAAA-MM-DD-motor.json
#   bash qa/ia/medir.sh mixto qa/ia/conversaciones qa/ia/resultados/desarrollo-AAAA-MM-DD-mixto.json
set -u
PROVEEDOR="$1"; CARPETA="$2"; SALIDA="$3"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
LOCAL="$LOCALAPPDATA/vsv-qa-ia"
PY="$LOCAL/venv/Scripts/python.exe"
REG="$LOCAL/registros/vsv-ai-medir.log"

# Imagen fresca del código actual, sin la semilla (igual que banco.mjs · prepararImagen).
rm -rf "$LOCAL/imagen-medir"
cp -r "$REPO/vsv-ai" "$LOCAL/imagen-medir"
rm -rf "$LOCAL/imagen-medir/tests" "$LOCAL/imagen-medir/evaluation/reports"
rm -f "$LOCAL/imagen-medir/motor/modelo.json" "$LOCAL/imagen-medir/motor/base_conocimiento.py" \
      "$LOCAL/imagen-medir/motor/ejemplos.py" "$LOCAL/imagen-medir/motor/sembrar.py"
find "$LOCAL/imagen-medir" -name __pycache__ -type d -exec rm -rf {} + 2>/dev/null

# Entorno limpio: ninguna clave real entra por herencia.
cd "$LOCAL/imagen-medir"
env -i SystemRoot="$SYSTEMROOT" PATH="$PATH" TEMP="$TEMP" TMP="$TMP" USERPROFILE="$USERPROFILE" \
  LOCALAPPDATA="$LOCALAPPDATA" APPDATA="$APPDATA" \
  VSV_AI_PROVEEDOR="$PROVEEDOR" VSV_API_URL="http://127.0.0.1:4100/api" VSV_AI_MODELO="vsv-motor" \
  VSV_AI_CLAVE_INTERNA="clave-de-prueba-local" VSV_AI_NO_REGISTRAR=1 LOG_LEVEL=INFO \
  PYTHONDONTWRITEBYTECODE=1 PYTHONUTF8=1 OLLAMA_HOST="http://127.0.0.1:11434" \
  VSV_AI_MODELO_RESPALDO="${VSV_AI_MODELO_RESPALDO:-qwen2.5:7b}" \
  VSV_AI_MIXTO_SEGURIDAD="${VSV_AI_MIXTO_SEGURIDAD:-}" VSV_AI_MIXTO_BASE="${VSV_AI_MIXTO_BASE:-}" \
  VSV_AI_RESPALDO_TIEMPO="${VSV_AI_RESPALDO_TIEMPO:-}" \
  "$PY" "$REPO/qa/ia/guarda_red.py" -m uvicorn api.main:app --host 127.0.0.1 --port 8001 > "$REG" 2>&1 &
IA=$!
for i in $(seq 1 30); do
  [ "$(curl -s -m 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:8001/salud)" = "200" ] && break
  sleep 1
done
echo "salud: $(curl -s -m 3 http://127.0.0.1:8001/salud)"

cd "$REPO"
PYTHONUTF8=1 "$PY" qa/ia/guarda_red.py qa/ia/corredor.py "$CARPETA" "$SALIDA" --detalle 2>&1 | tail -2
echo "vsv-ai al terminar: $(curl -s -m 3 -o /dev/null -w '%{http_code}' http://127.0.0.1:8001/salud)"
grep -c "Respaldo (" "$REG" | sed 's/^/pasadas al modelo de lenguaje: /'
grep -o "Respaldo ([a-z_]*): [a-z]* [^·]*" "$REG" | sed 's/qwen[^ ]* //' | sort | uniq -c | sort -rn | head -12
kill $IA 2>/dev/null; taskkill //PID $IA //T //F >/dev/null 2>&1
exit 0
