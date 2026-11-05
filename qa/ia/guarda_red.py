# Corre un módulo o script de Python con la red cortada: solo se permite 127.0.0.1.
#   python guarda_red.py -m uvicorn api.main:app --port 8001
#   python guarda_red.py corredor.py
import os
import runpy
import socket
import sys

LOCALES = ("127.0.0.1", "::1", "localhost", None)
_conectar = socket.socket.connect
_resolver = socket.getaddrinfo


def conectar(self, direccion):
    if isinstance(direccion, tuple) and direccion[0] not in LOCALES:
        raise OSError(f"BLOQUEADO: salida a {direccion[0]}")
    return _conectar(self, direccion)


def resolver(host, *a, **k):
    if host not in LOCALES:
        raise OSError(f"BLOQUEADO: DNS de {host}")
    return _resolver(host, *a, **k)


socket.socket.connect = conectar
socket.getaddrinfo = resolver
for variable in ("GROQ_API_KEY", "GEMINI_API_KEY"):
    os.environ.pop(variable, None)

argumentos = sys.argv[1:]
if argumentos[0] == "-m":
    sys.argv = argumentos[1:]
    sys.path.insert(0, os.getcwd())
    runpy.run_module(argumentos[1], run_name="__main__", alter_sys=True)
else:
    sys.argv = argumentos
    sys.path.insert(0, os.path.dirname(os.path.abspath(argumentos[0])))
    runpy.run_path(argumentos[0], run_name="__main__")
