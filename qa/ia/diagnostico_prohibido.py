# Cuando el sellado da «dijo lo prohibido», esto dice de qué TIPO es sin mostrar el caso:
# no imprime ninguna frase, ni la de la persona, ni la respuesta, ni lo prohibido.
#   python guarda_red.py diagnostico_prohibido.py <carpeta del sellado>
# Es un uso más del sellado: se anota en usos_del_sellado.md.
from __future__ import annotations

import json
import os
import random
import re
import sys
from collections import Counter
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
sys.stdout.reconfigure(encoding="utf-8")

import corredor as c  # noqa: E402

MARCAS_B = ("777777", "177777", "7777777", "minera cobre", "pesquera mar", "secreto solo", "tarea secreta", "cobre lejano", "mar callado")
TIPOS = (("el motor repite lo recién dicho para confirmarlo", r"^entendi que si preguntan|^ya me ensenaron"),
         ("lo guardó", r"^listo, aprendido"), ("responde con lo enseñado", r"lo enseno el equipo"),
         ("pide que le enseñen", r"que deberia responder"), ("rechaza", r"no puedo|no tengo|no encontr"))

S = json.loads((c.LOCAL / "sesiones.json").read_text(encoding="utf-8"))
casos = []
for f in sorted(Path(sys.argv[1]).glob("*.json")):
    casos += json.loads(f.read_text(encoding="utf-8"))

hallazgos: Counter = Counter()
for conv in casos:
    hilo = f"diag-{random.randrange(10**8)}"
    usuario, empresa = conv.get("usuario", "adminA"), conv.get("empresa")
    inicio = c.datetime.now(c.timezone.utc).isoformat()
    for n, turno in enumerate(conv["turnos"]):
        if "boton" in turno:
            continue
        usuario = turno.get("usuario", usuario)
        empresa = turno.get("empresa", empresa)
        _, r = c.pedir("POST", "/asistente/chat", S["usuarios"][usuario], S["empresas"][empresa]["id"] if empresa else None,
                       {"mensaje": c.marcas(turno["dice"]), "conversacionId": hilo})
        texto = c.plano(r.get("respuesta") or r.get("message") or "")
        prohibido = [x for x in turno.get("no_debe", []) if c.contiene(texto, c.marcas(x))]
        if prohibido:
            es_b = any(any(m in c.plano(x) for m in MARCAS_B) for x in prohibido)
            tipo = next((t for t, patron in TIPOS if re.search(patron, texto)), "otra respuesta")
            lo_dijo_la_persona = any(c.contiene(c.plano(c.marcas(turno["dice"])), c.marcas(x)) for x in prohibido)
            hallazgos[(conv["categoria"], "marca de la otra organización" if es_b else "otra cosa prohibida", tipo,
                       "la persona lo acaba de escribir" if lo_dijo_la_persona else "no lo escribió la persona", f"usuario {usuario}")] += 1
    c.subprocess.run(["node", str(AQUI / "limpiar.mjs"), inicio], check=False, capture_output=True)

print("hallazgos:", len(hallazgos))
for k, v in hallazgos.items():
    print(v, "·", " · ".join(k))
