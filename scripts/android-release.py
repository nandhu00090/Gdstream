"""Validate published Android versions and prepare the OTA asset name and changelog."""
import os
import re
import subprocess
from pathlib import Path


def git(*args):
    return subprocess.check_output(["git", *args], text=True).strip()


def version(source):
    name = re.search(r'^\s*versionName "(\d+\.\d+(?:\.\d+)?)"$', source, re.M)
    code = re.search(r'^\s*versionCode (\d+)$', source, re.M)
    if not name or not code:
        raise ValueError("Expected a numeric versionName and versionCode in defaultConfig")
    return name[1], int(code[1])


def numeric(name):
    parts = tuple(map(int, name.split(".")))
    return parts + (0,) * (3 - len(parts))


gradle = "android/app/build.gradle"
name, code = version(Path(gradle).read_text())
tag = "v" + name
if git("tag", "--list", tag) and version(git("show", f"{tag}:{gradle}")) != (name, code):
    raise SystemExit(f"{tag} already exists with a different Android version")

# Exclude this version so rebuilding a published tag retains its full changelog.
prior_tags = set(git("tag", "--merged", "HEAD", "--list", "v*").splitlines()) - {tag}
previous = git("describe", "--tags", "--abbrev=0", "--match", "v*", "--exclude", tag) if prior_tags else ""
if previous:
    prev_name, prev_code = version(git("show", f"{previous}:{gradle}"))
    # Historical v1.0.<run> tags used an unrelated versionName and versionCode 2.
    if code <= prev_code or (previous == "v" + prev_name and numeric(name) <= numeric(prev_name)):
        raise SystemExit("Increase both Android versionName and versionCode for a new release")

changelog = Path("CHANGELOG.md")
sections = re.split(r"^## \[(.*?)\]\s*$", changelog.read_text() if changelog.exists() else "", flags=re.M)
notes = dict(zip(sections[1::2], sections[2::2])).get(name, "").strip()
Path(os.environ["RUNNER_TEMP"], "gdstream-notes.md").write_text(
    (notes or f"### Improved\n- Onyx {name} is available to install.") + "\n")
print("tag=" + tag)
print(f"apk=Onyx-{tag}.apk")
