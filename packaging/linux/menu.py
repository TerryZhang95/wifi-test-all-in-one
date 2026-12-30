"""Register this extracted folder in the current user's desktop menu."""
import argparse
import os
from pathlib import Path
import tempfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--remove", action="store_true", help="Remove this folder's menu entry")
options = parser.parse_args()
folder = Path(__file__).resolve().parent
base = Path(os.getenv("XDG_DATA_HOME", ""))
if not base.is_absolute():
    base = Path.home() / ".local/share"
entry = base / "applications/io.github.terryzhang95.WiFiTest.desktop"
if any(c in str(folder) for c in '\n\r\t'):
    raise SystemExit("Use a folder without line breaks or tabs.")

# Desktop entry strings and the Exec argument each have an escaping pass.
binary = str(folder / "wifi-test")
quoted = "".join("\\" + c if c in '"`$\\' else c for c in binary)
command = quoted.replace("\\", "\\\\").replace("%", "%%")
icon = str(folder / "wifi-test.png").replace("\\", "\\\\")
content = f"""[Desktop Entry]
Type=Application
Name=WiFi Test
Name[zh_CN]=WiFi 测速
Exec="{command}"
Icon={icon}
Terminal=false
Categories=Network;
"""
if entry.is_symlink() or (entry.exists() and entry.read_text() != content):
    raise SystemExit(f"Another entry exists. Remove it first: {entry}")
if options.remove:
    entry.unlink(missing_ok=True)
else:
    for file in ("wifi-test", "launcher.py", "wifi-test.png"):
        if not (folder / file).is_file():
            raise SystemExit(f"Missing {file}. Extract the complete package.")
    entry.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", dir=entry.parent, delete=False) as temp:
        temp.write(content)
    Path(temp.name).replace(entry)
print(entry)
