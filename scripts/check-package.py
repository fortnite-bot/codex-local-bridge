"""Build and inspect both companions without accessing an installation or account."""

from pathlib import Path, PurePosixPath
import json
import posixpath
import re
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile


ROOT = Path(__file__).resolve().parent.parent
NAMESPACE = {"vs": "http://schemas.microsoft.com/developer/vsx-schema/2011"}
SHARED_MODULES = {
    "installation-paths.cjs", "settings-ownership.cjs", "executable-discovery.cjs", "queue-operations.cjs", "native-queue-host.cjs", "native-discovery.cjs", "native-server-queue.cjs",
    "native-admission.cjs", "native-review.cjs", "draft-operations.cjs", "live-draft-renderer.cjs", "native-composer-context.cjs", "native-view-discovery.cjs", "native-resource-entry.cjs", "live-draft-webview.cjs", "native-draft-bootstrap.cjs", "live-draft-late-bootstrap.cjs", "editor-channel-auth.cjs", "editor-host-client.cjs",
}
PRIVATE_FIXTURE = "synthetic-package-check-private-value"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify_archive(archive, snapshot, install, controls, generic=False):
    package_name = "controls-package.json" if controls else "package.json"
    package = json.loads((snapshot / "editor-owner" / package_name).read_text(encoding="utf-8"))
    main = package["main"][2:] if package["main"].startswith("./") else package["main"]
    expected = {
        "extension.vsixmanifest", "[Content_Types].xml",
        "extension/package.json", "extension/bridge.json",
        *("extension/" + name for name in SHARED_MODULES | {main}),
    }
    with zipfile.ZipFile(archive) as built:
        names = built.namelist()
        require(built.testzip() is None, "VSIX ZIP integrity check failed")
        require(len(names) == len(set(names)), "VSIX contains duplicate members")
        require(set(names) == expected, "VSIX member list changed; review missing or unexpected source/runtime files")
        require("extension/" + main in names, "Companion entrypoint is missing")
        for name in names:
            parts = PurePosixPath(name).parts
            require(not name.startswith("/") and ".." not in parts, "Unsafe VSIX member path")
            require(PRIVATE_FIXTURE.encode() not in built.read(name), "Private fixture data entered the VSIX")
            if generic:
                require(str(install).encode() not in built.read(name), "Install path entered generic VSIX")
                require(str(snapshot).encode() not in built.read(name), "Build path entered generic VSIX")

        require(json.loads(built.read("extension/package.json")) == package, "Packaged extension metadata differs from source")
        expected_config = {"format": 1, "install": None} if generic else {"install": str(install)}
        require(json.loads(built.read("extension/bridge.json")) == expected_config, "Packaged bridge configuration differs from the selected local/template mode")
        manifest = ET.fromstring(built.read("extension.vsixmanifest"))
        identity = manifest.find("vs:Metadata/vs:Identity", NAMESPACE)
        require(identity is not None, "VSIX manifest identity is missing")
        for attribute, field in [("Id", "name"), ("Version", "version"), ("Publisher", "publisher")]:
            require(identity.get(attribute) == package[field], "VSIX manifest " + attribute + " differs from package.json")
        display_name = manifest.find("vs:Metadata/vs:DisplayName", NAMESPACE)
        require(display_name is not None and display_name.text == package["displayName"], "VSIX display name differs from package.json")
        engine = manifest.find("vs:Metadata/vs:Properties/vs:Property[@Id='Microsoft.VisualStudio.Code.Engine']", NAMESPACE)
        require(engine is not None and engine.get("Value") == package["engines"]["vscode"], "VSIX engine constraint differs from package.json")
        asset = manifest.find("vs:Assets/vs:Asset[@Type='Microsoft.VisualStudio.Code.Manifest']", NAMESPACE)
        require(asset is not None and asset.get("Path") == "extension/package.json", "VSIX package asset points to the wrong file")
        ET.fromstring(built.read("[Content_Types].xml"))

        for module in SHARED_MODULES | {main}:
            member = "extension/" + module
            contents = built.read(member)
            require(contents == (snapshot / "editor-owner" / module).read_bytes(), "Packaged module differs from source: " + module)
            # VS Code and Node provide non-relative modules. Installed ws is
            # intentionally resolved by the companion from bridge.json.
            for dependency in re.findall(r"\brequire\(\s*['\"](\.[^'\"]+)['\"]\s*\)", contents.decode("utf-8")):
                target = posixpath.normpath(posixpath.join(posixpath.dirname(member), dependency))
                candidates = {target, target + ".js", target + ".cjs", target + ".json", target + "/index.js"}
                require(bool(candidates.intersection(names)), "Missing local module required by " + module)
    print(f"PASS {package['name']} {package['version']}: ZIP, metadata, source modules and synthetic install configuration ({len(expected)} members)")


def main():
    with tempfile.TemporaryDirectory(prefix="codex-bridge-package-check-") as temporary:
        workspace = Path(temporary)
        snapshot = workspace / "source"
        (snapshot / "scripts").mkdir(parents=True)
        shutil.copy2(ROOT / "scripts" / "package-owner-extension.py", snapshot / "scripts")
        shutil.copytree(ROOT / "editor-owner", snapshot / "editor-owner")
        # If packaging ever starts copying runtime indiscriminately, the member
        # allowlist and fixture assertion must reject the resulting artifact.
        (snapshot / "runtime").mkdir()
        (snapshot / "runtime" / "access-token").write_text(PRIVATE_FIXTURE, encoding="utf-8")
        install = (workspace / "synthetic installation").resolve()
        for controls, generic in [(False, False), (True, False), (False, True), (True, True)]:
            command = [sys.executable, str(snapshot / "scripts" / "package-owner-extension.py")]
            command.extend(["--generic"] if generic else ["--install", str(install)])
            if controls:
                command.append("--controls")
            completed = subprocess.run(command, cwd=snapshot, check=True, capture_output=True, text=True, timeout=30)
            package_file = "controls-package.json" if controls else "package.json"
            package = json.loads((snapshot / "editor-owner" / package_file).read_text(encoding="utf-8"))
            archive = snapshot / "runtime" / f"{package['name']}-{package['version']}.vsix"
            require(archive.is_file(), "Packager did not create its expected artifact")
            reported = Path(completed.stdout.strip())
            # The packager resolves its source root. Windows temporary paths can
            # use an 8.3 alias, so compare file identity rather than path spelling.
            require(reported.is_absolute() and reported.samefile(archive), "Packager did not report the expected temporary artifact")
            verify_archive(archive, snapshot, install, controls, generic)
    print("Companion packaging checks passed; temporary artifacts removed. No extension was installed or executed.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.SubprocessError, zipfile.BadZipFile, ET.ParseError) as error:
        print("Companion packaging check failed: " + str(error), file=sys.stderr)
        raise SystemExit(1)
