"""Validate published Android versions and prepare notes for a new, immutable release."""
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
tags = git("tag", "--list", "v*").splitlines()
print("tag=" + tag)
existing = tag in tags
if existing:
    if version(git("show", f"{tag}:{gradle}")) != (name, code):
        raise SystemExit(f"{tag} already exists with a different Android version")
    if git("rev-parse", tag + "^{commit}") != git("rev-parse", "HEAD"):
        print("publish=false")
        raise SystemExit(0)

# The old workflow tagged every build v1.0.<run> while the actual APK was 2.0 (code 2).
# A rerun on the tagged commit also checks its preceding release.
previous = git("describe", "--tags", "--abbrev=0", "--match", "v*", "HEAD^" if existing else "HEAD") if tags else ""
if previous:
    prev_name, prev_code = version(git("show", f"{previous}:{gradle}"))
    if code <= prev_code or (previous == "v" + prev_name and numeric(name) <= numeric(prev_name)):
        raise SystemExit("Increase both Android versionName and versionCode for a new release")
notes = git("log", "--no-merges", "--format=- %s", previous + "..HEAD" if previous else "-1")
Path(os.environ["RUNNER_TEMP"], "gdstream-notes.md").write_text(notes or f"GDStream {name}")
print("publish=true")
