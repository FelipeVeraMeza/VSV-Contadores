#!/bin/sh
# Baja el modelo para la variante «embebido». Se corre UNA vez, en la máquina
# donde va a vivir el contenedor (no en el repositorio: pesa ~4,7 GB).
#
#   sh ia-propia/descargar_modelo.sh /ruta/modelos
#
# El modelo por omisión es Qwen2.5-7B-Instruct cuantizado Q4_K_M (licencia
# Apache 2.0). Se puede cambiar por otro .gguf: el elegido es el que gane el
# benchmark (evaluation/runner.py), no el más famoso.
set -eu
DESTINO="${1:-./modelos}"
REPO="${VSV_AI_REPO_MODELO:-Qwen/Qwen2.5-7B-Instruct-GGUF}"
ARCHIVO="${VSV_AI_ARCHIVO_MODELO:-qwen2.5-7b-instruct-q4_k_m.gguf}"
mkdir -p "$DESTINO"
echo "Bajando $REPO/$ARCHIVO a $DESTINO/modelo.gguf …"
curl -L --fail -o "$DESTINO/modelo.gguf" "https://huggingface.co/$REPO/resolve/main/$ARCHIVO"
echo "Listo. Monta $DESTINO en /modelos del contenedor."
