import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
from io import BytesIO
import json
from pathlib import Path, PurePosixPath
import re
import tarfile
import time
from urllib.request import urlopen
from zipfile import ZIP_DEFLATED, ZipFile

from elftools.elf.elffile import ELFFile


BASE = "https://packages.termux.dev/apt/termux-main/"
ABIS = {"arm64-v8a": "aarch64", "x86_64": "x86_64"}
ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "android" / "app" / "build" / "ztwom"
CACHE = ROOT / "android" / "app" / "build" / "runtime-cache"
LOCK = ROOT / "android" / "runtime-lock.json"
COMMANDS = {"node": "libztwom_node.so", "ffmpeg": "libztwom_ffmpeg.so", "ffprobe": "libztwom_ffprobe.so"}
SYSTEM = {
    "libc.so", "libm.so", "libdl.so", "liblog.so", "libandroid.so", "libvulkan.so",
    "libOpenSLES.so", "libaaudio.so", "libmediandk.so", "libEGL.so", "libGLESv2.so",
}
BOT = (
    "bot.js", "descargas.js", "envio-sticker.js", "grupos.js", "index.js",
    "lotes-stickers.js", "media.js", "opciones-sticker.js", "package.json", "sesion.js", "LICENSE",
)


def download(path):
    for attempt in range(3):
        try:
            with urlopen(BASE + path, timeout=25) as response:
                return response.read()
        except OSError:
            if attempt == 2:
                raise
            time.sleep(1 << attempt)


def select_packages(arch):
    index = download(f"dists/stable/main/binary-{arch}/Packages").decode()
    packages = {}
    for stanza in index.split("\n\n"):
        fields = dict(line.split(": ", 1) for line in stanza.splitlines() if ": " in line and not line[0].isspace())
        if "Package" in fields:
            packages.setdefault(fields["Package"], fields)
    names = set()

    def include(name):
        if name in names:
            return
        package = packages[name]
        names.add(name)
        for dependency in package.get("Depends", "").split(","):
            if dependency.strip():
                alternatives = [choice.strip().split()[0] for choice in dependency.split("|")]
                include(next(choice for choice in alternatives if choice in packages))

    include("nodejs-lts")
    include("ffmpeg")
    # Algunas bibliotecas de FFmpeg cargan libcurl sin declararla en Depends.
    include("libcurl")
    return [{
        "name": name, "version": packages[name]["Version"], "file": packages[name]["Filename"],
        "sha256": packages[name]["SHA256"],
    } for name in sorted(names)]


def deb_data(deb):
    if not deb.startswith(b"!<arch>\n"):
        raise ValueError("paquete .deb inválido")
    offset = 8
    while offset + 60 < len(deb):
        name = deb[offset:offset + 16].strip().rstrip(b"/")
        size = int(deb[offset + 48:offset + 58])
        start = offset + 60
        if name.startswith(b"data.tar"):
            return deb[start:start + size]
        offset = start + size + size % 2
    raise ValueError("paquete .deb sin data.tar")


def read_package(package):
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / PurePosixPath(package["file"]).name.replace(":", "%3A")
    payload = path.read_bytes() if path.is_file() else download(package["file"])
    if hashlib.sha256(payload).hexdigest() != package["sha256"]:
        raise ValueError(f"SHA-256 incorrecto para {path.name}")
    if not path.is_file():
        path.write_bytes(payload)
    executables = {}
    notices = {}
    with tarfile.open(fileobj=BytesIO(deb_data(payload)), mode="r:*") as data:
        for member in data:
            member_path = PurePosixPath(member.name)
            if member.isreg() and "/share/doc/" in member.name and re.match(r"(?i)(license|copying|copyright)", member_path.name):
                notices[member.name.split("/share/doc/", 1)[1]] = data.extractfile(member).read()
            if member_path.parent.name == "bin" and member_path.name in COMMANDS:
                executables[member_path.name] = data.extractfile(member).read()
            if member_path.parent.name == "lib" and re.fullmatch(r"lib[^/]+\.so(?:\.[\w.-]+)?", member_path.name):
                executables[member_path.name] = data.extractfile(member).read()
    return executables, notices


def apk_name(name):
    if name in COMMANDS:
        return COMMANDS[name]
    stem, marker, suffix = name.partition(".so.")
    return f"{stem}_{suffix}.so" if marker else name


def prepare_abi(abi, packages):
    binaries = {}
    notices = {}
    with ThreadPoolExecutor(max_workers=10) as pool:
        for files, licenses in pool.map(read_package, packages):
            binaries.update(files)
            notices.update(licenses)

    output = OUTPUT / "jniLibs" / abi
    output.mkdir(parents=True, exist_ok=True)
    used = set()

    def install(name, parent=None):
        if name in used or name in SYSTEM:
            return
        used.add(name)
        if name not in binaries:
            raise ValueError(f"{abi}: {parent} necesita {name}, ausente en los paquetes fijados")
        contents = bytearray(binaries[name])
        elf = ELFFile(BytesIO(contents))
        strings = elf.get_section_by_name(".dynstr")
        dynamic = elf.get_section_by_name(".dynamic")
        for tag in dynamic.iter_tags():
            if tag.entry.d_tag == "DT_NEEDED":
                install(tag.needed, name)
                original = tag.needed
            elif tag.entry.d_tag == "DT_SONAME":
                original = tag.soname
            elif tag.entry.d_tag == "DT_RUNPATH" and tag.runpath == "/data/data/com.termux/files/usr/lib":
                position = strings["sh_offset"] + tag.entry.d_val
                contents[position:position + len(tag.runpath)] = b"$ORIGIN".ljust(len(tag.runpath), b"\0")
                continue
            else:
                continue
            renamed = apk_name(original)
            if len(renamed) != len(original):
                raise ValueError(f"El nuevo nombre ELF tiene otro largo: {original}")
            position = strings["sh_offset"] + tag.entry.d_val
            contents[position:position + len(renamed)] = renamed.encode("ascii")
        (output / apk_name(name)).write_bytes(contents)

    for command in COMMANDS:
        install(command)
    print(f"{abi}: {len(used)} binarios", flush=True)
    with ZipFile(OUTPUT / "assets" / f"licencias-{abi}.zip", "w", ZIP_DEFLATED) as archive:
        for path, content in sorted(notices.items()):
            archive.writestr(path, content)
        archive.writestr("termux-packages.json", json.dumps(packages, indent=2))


def pack_bot():
    dependencies = ROOT / "node_modules"
    if not (dependencies / "@img" / "sharp-wasm32").is_dir():
        raise SystemExit("Instalá las dependencias del bot, incluido sharp-wasm32, antes de preparar el APK.")
    assets = OUTPUT / "assets"
    assets.mkdir(parents=True, exist_ok=True)
    with ZipFile(assets / "bot.zip", "w", ZIP_DEFLATED) as archive:
        for name in BOT:
            archive.write(ROOT / name, name)
        for entry in sorted(dependencies.rglob("*")):
            relative = entry.relative_to(dependencies)
            if not entry.is_file() or ".bin" in relative.parts or entry.suffix in (".node", ".dll"):
                continue
            if relative.parts[0] == "@img" and re.match(r"sharp(?:-libvips)?-win32-", relative.parts[1]):
                continue
            archive.write(entry, "node_modules/" + relative.as_posix())


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--abi", choices=ABIS, action="append", help="ABI a generar. Por defecto, ambas.")
    parser.add_argument("--refresh-lock", action="store_true", help="Actualizar las versiones fijadas del runtime.")
    args = parser.parse_args()
    abis = args.abi or list(ABIS)
    if args.refresh_lock:
        versions = {abi: select_packages(arch) for abi, arch in ABIS.items()}
        LOCK.write_text(json.dumps(versions, indent=2) + "\n", encoding="utf-8")
    versions = json.loads(LOCK.read_text(encoding="utf-8"))
    pack_bot()
    for abi in abis:
        prepare_abi(abi, versions[abi])


if __name__ == "__main__":
    main()
