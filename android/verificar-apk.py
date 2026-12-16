"""Inspección local del APK ARM64 publicado, sin instalarlo ni abrir una sesión."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parent.parent
TOOLS = Path(os.environ["ANDROID_HOME"]) / "build-tools" / "36.0.0"


def require(value, message):
    if not value:
        raise SystemExit(message)


def inspect(apk, fingerprint):
    with apk.open("rb") as file:
        checksum = hashlib.file_digest(file, "sha256").hexdigest()
    require(Path(str(apk) + ".sha256").read_text().split() == [checksum, apk.name], "SHA-256 incorrecto")
    suffix = ".bat" if os.name == "nt" else ""
    signer = subprocess.check_output([TOOLS / ("apksigner" + suffix), "verify", "--print-certs", apk], text=True)
    certificates = re.findall(r"Signer #\d+ certificate SHA-256 digest: ([a-fA-F0-9]+)", signer)
    require(certificates == [fingerprint.lower()] and "Android Debug" not in signer, "Certificado inesperado")
    aapt = TOOLS / ("aapt.exe" if os.name == "nt" else "aapt")
    badging = subprocess.check_output([aapt, "dump", "badging", apk]).decode("utf8")
    manifest = subprocess.check_output([aapt, "dump", "xmltree", apk, "AndroidManifest.xml"]).decode("utf8").replace("\r\n", "\n")
    require("application-debuggable" not in badging and not re.search(r"android:debuggable.*0xffffffff", manifest), "APK depurable")
    for flag in ("allowBackup", "usesCleartextTraffic"):
        require(re.search(r"android:" + flag + r"\(.*\)=\(type 0x12\)0x0$", manifest, re.M), "Revisá " + flag)
    build = (ROOT / "android/app/build.gradle").read_text(encoding="utf8")
    version = re.search(r"versionName '([\w.-]+)'", build)[1]
    code = re.search(r"versionCode (\d+)", build)[1]
    require(f"name='io.github.mirandamejia02.ztwom' versionCode='{code}' versionName='{version}'" in badging, "Versión incorrecta")
    permissions = set(re.findall(r"uses-permission[^:]*: name='([^']+)'", badging))
    allowed = {"android.permission." + name for name in ("INTERNET", "REQUEST_INSTALL_PACKAGES", "POST_NOTIFICATIONS", "FOREGROUND_SERVICE", "FOREGROUND_SERVICE_SPECIAL_USE")}
    require(permissions == allowed, "Cambió la lista de permisos")
    with ZipFile(apk) as package:
        require("lib/arm64-v8a/libztwom_node.so" in package.namelist(), "Falta el motor ARM64")
        with ZipFile(io.BytesIO(package.read("assets/bot.zip"))) as bot:
            files = bot.namelist()
            require(len(files) == len(set(files)), "Archivo duplicado")
            require(not any(re.search(r"(^|/)(sesion_bot[^/]*|creds\.json|\.env|grupos\.json)(/|$)", f, re.I) for f in files), "Datos locales en bot.zip")
            sources = {"bot.js", "albumes.js", "pinterest.js", "clips.js", "extras.js", "packs.js", "extension/zip.js", "cola.js", "cola-movil.js", "subidas.js", "reconexion.js", "index.js", "descargas.js", "envio-sticker.js", "grupos.js", "media.js",
                       "lotes-stickers.js", "opciones-sticker.js", "privacidad.js", "sesion.js", "package.json", "LICENSE"}
            require({f for f in files if not f.startswith("node_modules/")} == sources | {"yt-dlp"}, "Contenido inesperado")
            for name in sources:
                require(bot.read(name).replace(b"\r\n", b"\n") == (ROOT / name).read_bytes().replace(b"\r\n", b"\n"), f"No coincide {name}")
            lock = json.loads((ROOT / "package-lock.json").read_text(encoding="utf8"))["packages"]
            for module in ("@whiskeysockets/baileys", "pino", "@img/sharp-wasm32"):
                path = "node_modules/" + module
                actual = json.loads(bot.read(path + "/package.json"))["version"]
                require(actual == lock[path]["version"], f"Versión distinta en {module}")
            yt_hash = re.search(r'YTDLP_SHA256 = "([a-f0-9]{64})"', (ROOT / "android/preparar-runtime.py").read_text(encoding="utf8"))[1]
            require(hashlib.sha256(bot.read("yt-dlp")).hexdigest() == yt_hash, "yt-dlp no coincide")
    print(f"ZtwoM {version} ARM64 verificado. SHA-256 {checksum}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("apk", type=Path)
    parser.add_argument("--certificado", required=True, help="SHA-256 del certificado de publicación")
    args = parser.parse_args()
    inspect(args.apk.resolve(), args.certificado)
