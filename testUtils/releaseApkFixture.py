"""Exercise the release gate with a ZIP and simulated Android SDK output."""
import io
import json
import sys
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

from scripts import verify_release_apk as gate

data = json.load(sys.stdin)
src = Path("android/app/src/main")
manifest = ET.parse(src / "AndroidManifest.xml").getroot()
manifest.set("package", "com.gdstream")
app = manifest.find("application")
app.attrib.update({gate.A + k: v for k, v in data.get("attributes", {}).items()})
if "component" in data:
    app.append(ET.fromstring(data["component"]))


def dump(node, indent=""):
    lines = [indent + "E: " + node.tag + " (line=2)"]
    for name, value in node.attrib.items():
        if name.startswith(gate.A):
            name = name.replace(gate.A, gate.ANDROID + ":") + "(0x01010003)"
        if value not in ("true", "false") and not value.startswith("@"):
            value = f'"{value}" (Raw: "{value}")'
        lines.append(indent + "  A: " + name + "=" + value)
    if node.text and node.text.strip():
        lines.append(indent + "    T: '" + node.text.strip() + "'")
    return "\n".join(lines + [dump(child, indent + "    ") for child in node])


files, resources = {}, []
for i, name in enumerate(("network_security_config", "backup_rules", "data_extraction_rules")):
    ref, filename = f"0x7f14000{i}", f"res/{i}Z.xml"
    for attr, value in app.attrib.items():
        if value == "@xml/" + name:
            app.set(attr, "@" + ref)
    policy = ET.parse(src / "res/xml" / (name + ".xml")).getroot()
    if data.get("removeDomain") and i == 2:
        section = policy.find("device-transfer")
        section.remove(section.find("exclude[@domain='sharedpref']"))
    if data.get("remoteCleartext") and i == 0:
        policy.find("base-config").set("cleartextTrafficPermitted", "true")
    resources.append(f"  resource {ref} xml/{name}\n    () (file) {filename} type=XML")
    files[filename] = dump(policy)
files["AndroidManifest.xml"] = "N: android=" + gate.ANDROID + "\n" + dump(manifest)
apk = io.BytesIO()
with zipfile.ZipFile(apk, "w") as z:
    for name in list(files) + data.get("entries", []):
        z.writestr(name, b"")


def sdk(tool, *params, **kwargs):
    args = (tool.name, *params)
    if args == ("apksigner", "verify", "--print-certs", apk):
        assert kwargs["stderr"] == gate.subprocess.STDOUT
        return data.get("signer", "Signer #1 certificate DN: CN=Release\n"
                        "Signer #1 certificate SHA-256 digest: " + next(iter(gate.APPROVED_SIGNERS)))
    if args == ("aapt2", "dump", "resources", apk):
        return "\n".join(resources)
    assert args[:5] == ("aapt2", "dump", "xmltree", apk, "--file")
    return files[args[5]]


gate.run = sdk
gate.verify(apk, Path("build-tools"))
