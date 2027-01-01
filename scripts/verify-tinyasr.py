"""Check the packaged arm64 ELF and reject bundled model weights."""
import subprocess
import sys
import tempfile
from zipfile import ZipFile

with ZipFile(sys.argv[1]) as apk, tempfile.NamedTemporaryFile() as lib:
    for name in apk.namelist():
        if name.lower().removesuffix(".gz").endswith((".tzf", ".onnx", ".tpar", "tinylid.bin")):
            sys.exit("Unexpected bundled model")
    lib.write(apk.read("lib/arm64-v8a/libgdcore.so"))
    lib.flush()
    headers = subprocess.check_output(["readelf", "-lW", lib.name], text=True)
    loads = [int(line.split()[-1], 16) for line in headers.splitlines() if line.strip().startswith("LOAD ")]
    if not loads or min(loads) < 16384:
        sys.exit("gdcore requires 16 KiB aligned LOAD segments")
    exports = subprocess.check_output(["readelf", "--dyn-syms", "-W", lib.name], text=True)
    if "Java_com_gdstream_TinyAsr_push" not in exports:
        sys.exit("Missing TinyASR JNI bridge")
