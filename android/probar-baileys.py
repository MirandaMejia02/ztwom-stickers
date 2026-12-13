"""Valida los dos módulos de Baileys sin iniciar el bot ni escribir en node_modules."""
from pathlib import Path
import runpy
import subprocess
import unittest

motor = runpy.run_path(str(Path(__file__).with_name("preparar-runtime.py")))
ajustar = motor["ajustar_baileys_android"]


class Adaptador(unittest.TestCase):
    def test_parches(self):
        esperados = {
            "socket.js": (b"safeAwaitMediaConn", b"tag: 'media_conn', attrs: {} }]\n                }, 15_000);"),
            "messages-media.js": (b"AbortSignal.timeout", b"Math.min(remaining, 15_000)", b"data: lastError"),
        }
        rutas = motor["MODULOS_BAILEYS"]
        self.assertCountEqual([Path(r).name for r in rutas], esperados.keys())
        for ruta in rutas:
            with self.subTest(ruta=ruta):
                fuente = (motor["ROOT"] / "node_modules" / ruta).read_bytes()
                resultado = ajustar(ruta, fuente)
                for fragmento in esperados[Path(ruta).name]:
                    self.assertIn(fragmento, resultado)
                subprocess.run(["node", "--input-type=module", "--check"], input=resultado, check=True)
                with self.assertRaises(ValueError):
                    ajustar(ruta, resultado)


if __name__ == "__main__":
    unittest.main()
