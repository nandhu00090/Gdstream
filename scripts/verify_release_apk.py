"""Fail the release before publication if the signed APK violates Onyx policy."""
import os
import re
import subprocess
import sys
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile

# Public SHA-256 of the verified v1.9.108 release signer. Change by independent review only.
APPROVED_SIGNERS = {"463f400a38b87a4cbe4750f1528808fb8c7a0cac855688caa6d8cdd3a66f9b60"}

ANDROID = "http://schemas.android.com/apk/res/android"
A = "{" + ANDROID + "}"
DOMAINS = {"root", "file", "database", "sharedpref", "external",
           "device_root", "device_file", "device_database", "device_sharedpref"}
COMPONENTS = {"activity", "activity-alias", "service", "receiver", "provider"}
# AndroidX merges these platform-only entry points into the release manifest.
PROTECTED = {
    # Only Play services holds the signature permission to deliver FCM broadcasts.
    ("receiver", "com.google.firebase.iid.FirebaseInstanceIdReceiver"):
        ("com.google.android.c2dm.permission.SEND", {"com.google.android.c2dm.intent.RECEIVE"}),
    ("service", "androidx.work.impl.background.systemjob.SystemJobService"):
        ("android.permission.BIND_JOB_SERVICE", set()),
    ("receiver", "androidx.work.impl.diagnostics.DiagnosticsReceiver"):
        ("android.permission.DUMP", {"androidx.work.diagnostics.REQUEST_DIAGNOSTICS"}),
    ("receiver", "androidx.profileinstaller.ProfileInstallReceiver"):
        ("android.permission.DUMP", {"androidx.profileinstaller.action." + action for action in
                                     ("INSTALL_PROFILE", "SKIP_FILE", "SAVE_PROFILE", "BENCHMARK_OPERATION")}),
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def build_tools():
    home = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
    require(home, "Set ANDROID_HOME to the Android SDK directory")
    root = Path(home) / "build-tools"
    candidates = {}
    for path in root.iterdir():
        version = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)(?:-rc(\d+))?", path.name)
        if version and all(tool.is_file() and os.access(tool, os.X_OK)
                           for tool in (path / "apksigner", path / "aapt2")):
            major, minor, patch, rc = version.groups()
            candidates[int(major), int(minor), int(patch), rc is None, int(rc or 0)] = path
    require(candidates, f"No build-tools installation with executable apksigner and aapt2 in {root}")
    return candidates[max(candidates)]


def run(*args, **kwargs):
    return subprocess.check_output(args, encoding="utf-8", **kwargs)


# Older tools use "Signer #1", newer ones use "V2 Signer:" or
# "V3.0 Signer: (minSdkVersion=..., maxSdkVersion=...)". Exclude source stamps.
SIGNER = re.compile(
    r"(?P<label>(?:V\d+(?:\.\d+)?\s+)?(?:Hybrid (?:Classical|PQC) )?Signer"
    r"(?:\s+#\d+)?\s*:?(?:\s*\(minSdkVersion=\d+(?: \(dev release=true\))?"
    r"(?:,\s*maxSdkVersion=\d+)?\):?)?)"
    r"\s+certificate\s+(?P<field>DN|SHA-256 digest):\s*(?P<value>.+)", re.I)


def check_subject(name):
    require(re.search(r"\w+\s*=\s*\S", name), "Invalid signer subject")
    require(not re.search(r'(?:^|[,;+])\s*(?:CN\s*=\s*"?Android\s+Debug\b|'
                          r'O\s*=\s*"?Android"?\s*(?:[,;+]|$))', name, re.I),
            "Android Debug signing certificate")


def check_signers(output):
    require(not re.search(r"^\s*(?:DOES NOT VERIFY|Number of signers:\s*0\b)", output, re.I | re.M),
            "APK signature verification failed")
    subjects, digests = set(), set()
    for line in output.splitlines():
        match = SIGNER.fullmatch(line.strip())
        if not match:
            continue
        label, field, value = match.groups()
        if field.upper() == "DN":
            check_subject(value)
            subjects.add(label)
        else:
            digest = value.replace(":", "").lower()
            require(re.fullmatch("[a-f0-9]{64}", digest), "Invalid signer SHA-256 digest")
            digests.add((label, digest))
    require(subjects or digests, "No verified signer identity")
    require(digests and subjects <= {label for label, _ in digests}, "Missing signer SHA-256 digest")
    require({digest for _, digest in digests} == APPROVED_SIGNERS, "Unapproved release signer")
    return {digest for label, digest in digests if label not in subjects}


def verify_signature(tool, apk):
    output = ""
    try:
        output = run(tool, "verify", "--print-certs", apk, stderr=subprocess.STDOUT, errors="replace")
        missing = check_signers(output)
        if missing:
            # A digest identifies the certificate but cannot rule out a debug DN.
            pem = run(tool, "verify", "--print-certs-pem", apk, stderr=subprocess.STDOUT)
            for cert in re.findall(r"-----BEGIN CERTIFICATE-----.*?-----END CERTIFICATE-----", pem, re.S):
                details = run("openssl", "x509", "-noout", "-subject", "-nameopt", "RFC2253",
                              "-fingerprint", "-sha256", input=cert, stderr=subprocess.STDOUT)
                subject, fingerprint = details.splitlines()
                check_subject(subject.partition("=")[2])
                missing.discard(fingerprint.partition("=")[2].replace(":", "").lower())
            require(not missing, "Could not verify signer subject for SHA-256 digest")
    except (subprocess.CalledProcessError, ValueError) as error:
        binary, code, reason = tool, 0, str(error)
        if isinstance(error, subprocess.CalledProcessError):
            binary, code, reason = error.cmd[0], error.returncode, "Signature verification command failed"
            output = error.output or ""
        # Do not echo arbitrary tool output, certificate values or APK-controlled text.
        fields = [m["field"] for line in output.splitlines() if (m := SIGNER.fullmatch(line.strip()))]
        context = ", ".join(fields[:6]) or "none"
        raise ValueError(f"{reason} ({binary} exit={code}, signer fields: {context})") from None


def check_files(entries):
    for name in entries:
        leaf = name.replace("\\", "/").rsplit("/", 1)[-1].lower()
        require(not (leaf.endswith((".map", ".env", ".keystore", ".jks", ".p12", ".pfx"))
                     or leaf.startswith(".env.") or leaf == "signing.json"),
                "Forbidden source map or credential file in APK: " + repr(name))


def xml_tree(dump):
    """Read aapt2's indented binary-XML dump. Use typed values, never Raw annotations."""
    root = ET.Element("document")
    stack = [(-1, root)]
    for line in dump.splitlines():
        text = line.lstrip()
        indent = len(line) - len(text)
        if not text or text.startswith("N: "):
            continue
        while stack[-1][0] >= indent:
            stack.pop()
        parent = stack[-1][1]
        if text.startswith("E: "):
            stack.append((indent, ET.SubElement(parent, text.split()[1])))
        elif text.startswith("A: "):
            name, sep, value = text[3:].partition("=")
            require(sep, "Malformed aapt2 attribute")
            name = name.split("(")[0].replace(ANDROID + ":", A).replace("android:", A)
            require(name not in parent.attrib, "Duplicate XML attribute")
            parent.set(name, value.split(" (Raw: ", 1)[0].strip('"'))
        elif text.startswith("T: "):
            parent.text = text[3:].strip("'\"")
        else:
            raise ValueError("Unexpected aapt2 XML output")
    require(len(root) == 1, "Missing or ambiguous binary XML root")
    return root[0]


def check_manifest(manifest):
    require(manifest.tag == "manifest" and manifest.get("package") == "com.gdstream"
            and len(manifest.findall("application")) == 1, "Unexpected application manifest")
    app = manifest.find("application")
    for attr in ("debuggable", "usesCleartextTraffic"):
        require(app.get(A + attr, "false") == "false", "Unsafe android:" + attr)
    require(app.get(A + "allowBackup") == "false", "Expected allowBackup=false")
    launcher = False
    for item in app:
        if item.tag not in COMPONENTS:
            continue
        name = item.get(A + "name", "")
        filters = item.findall("intent-filter")
        exported = item.get(A + "exported", "true" if filters else "false")
        if exported == "false":
            continue
        require(exported == "true", "Unresolved exported flag for " + name)
        actions = {action.get(A + "name") for action in item.findall("intent-filter/action")}
        if item.tag == "activity" and name in (".MainActivity", "com.gdstream.MainActivity"):
            categories = {cat.get(A + "name") for cat in item.findall("intent-filter/category")}
            require(not launcher and len(filters) == 1 and actions == {"android.intent.action.MAIN"}
                    and categories == {"android.intent.category.LAUNCHER", "android.intent.category.LEANBACK_LAUNCHER"}
                    and item.find("intent-filter/data") is None, "Unexpected launcher intent filter")
            launcher = True
        else:
            expected = PROTECTED.get((item.tag, name))
            require(expected and (item.get(A + "permission"), actions) == expected,
                    "Unexpected exported component or permission: " + name)
    require(launcher, "Missing Onyx launcher")
    return app


def check_backup(root, modern):
    expected = "data-extraction-rules" if modern else "full-backup-content"
    require(root.tag == expected, "Invalid " + expected)
    if modern:
        require(sorted(child.tag for child in root) == ["cloud-backup", "device-transfer"],
                "Missing cloud backup or device transfer policy")
    for section in (list(root) if modern else [root]):
        require(all(rule.tag == "exclude" and rule.get("path") == "." for rule in section)
                and {rule.get("domain") for rule in section} == DOMAINS,
                "Incomplete backup exclusions for " + section.tag)


def check_network(root):
    require(root.tag == "network-security-config" and
            sorted(node.tag for node in root) == ["base-config", "domain-config"],
            "Unexpected network policy")
    base, local = root.find("base-config"), root.find("domain-config")
    require(base.get("cleartextTrafficPermitted") == "false" and
            [cert.get("src") for cert in base.findall("trust-anchors/certificates")] == ["system"],
            "Remote traffic requires TLS with system trust anchors")
    require(local.get("cleartextTrafficPermitted") == "true" and
            all(node.tag == "domain" and node.get("includeSubdomains") == "false" for node in local)
            and {node.text for node in local} == {"127.0.0.1", "localhost"},
            "Only exact loopback hosts may use cleartext")


def xml_path(resources, ref, name):
    # Resource shrinking rewrites filenames (e.g. res/8G.xml). Follow the actual
    # manifest ID and reject alternate configurations instead of guessing a path.
    require(re.fullmatch(r"@0x[\da-fA-F]{8}", ref), "Missing XML reference for " + name)
    rows = resources.splitlines()
    for i, row in enumerate(rows):
        if row.split() == ["resource", ref[1:], "xml/" + name]:
            paths = []
            for value in rows[i + 1:]:
                if value.strip() and len(value) - len(value.lstrip()) <= len(row) - len(row.lstrip()):
                    break
                if value.strip():
                    match = re.fullmatch(r"\(\) \(file\) (res/\S+\.xml)(?: type=XML)?", value.strip())
                    require(match, "Unexpected XML configuration for " + name)
                    paths.append(match[1])
            require(len(paths) == 1, "Missing or ambiguous XML file for " + name)
            return paths[0]
    raise ValueError("Unresolved APK resource for " + name)


def verify(apk, tools):
    verify_signature(tools / "apksigner", apk)
    with ZipFile(apk) as archive:
        entries = archive.namelist()
        require(len(entries) == len(set(entries)), "Duplicate APK entries")
        check_files(entries)

    def xml(path):
        require(path in entries, "Missing APK entry " + path)
        return xml_tree(run(tools / "aapt2", "dump", "xmltree", apk, "--file", path))

    app = check_manifest(xml("AndroidManifest.xml"))
    resources = run(tools / "aapt2", "dump", "resources", apk)

    def policy(attr, name):
        return xml(xml_path(resources, app.get(A + attr, ""), name))

    check_network(policy("networkSecurityConfig", "network_security_config"))
    check_backup(policy("fullBackupContent", "backup_rules"), modern=False)
    check_backup(policy("dataExtractionRules", "data_extraction_rules"), modern=True)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: verify_release_apk.py APK")
    try:
        verify(Path(sys.argv[1]), build_tools())
    except (OSError, subprocess.CalledProcessError, ValueError, BadZipFile) as error:
        sys.exit(f"Release APK rejected: {error}")
    print("Release APK verified: signature, packaged files, manifest, network and backup policies")
