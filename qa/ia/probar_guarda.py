# Lo llama `banco.mjs guarda`: comprueba que Python tampoco pueda salir de la máquina.
import urllib.request

try:
    urllib.request.urlopen("https://example.com", timeout=4)
    print("python a internet -> SALIÓ")
except Exception as e:
    print("python a internet ->", getattr(e, "reason", e))
