"""Build lightweight WebP display sizes from the catalogue's PNG portraits.

The PNGs remain the source of truth, the browser fallback, and what "Copy
image" copies. The variants only change how many bytes a visitor downloads:
the same picture, resized with premultiplied alpha and compressed with a
lossless alpha channel, so transparency is unchanged.

Usage (normally run by scripts/generate-metadata.js):
    node -e "console.log(JSON.stringify(require('./catalogue.js')))" | python scripts/generate-image-variants.py [--check]
"""

import hashlib
import json
import sys
from pathlib import Path

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "assets" / "variants"
MANIFEST = OUTPUT / "manifest.json"
# 320 serves thumbnails; 640 and 1280 cover the portrait at 1x and 2x.
TARGET_WIDTHS = (320, 640, 1280)
QUALITY = 86
CHECK = "--check" in sys.argv
CHARACTERS = json.load(sys.stdin)


def digest(path):
    # Matches the ?v= content hash written by generate-metadata.js.
    return hashlib.sha256(path.read_bytes()).hexdigest()[:16]


def render(source, entry, files):
    with Image.open(source) as image:
        image.load()
        if image.mode not in ("RGB", "RGBA"):
            image = image.convert("RGBA")
        for width, output in zip(entry["widths"], files):
            height = round(entry["height"] * width / entry["width"])
            # Pillow resamples RGBA in premultiplied form, so edges keep no halo.
            resized = image if width == image.width else image.resize((width, height), Image.Resampling.LANCZOS)
            resized.save(output, "WEBP", quality=QUALITY, alpha_quality=100, method=6)


previous = json.loads(MANIFEST.read_text(encoding="utf-8")) if MANIFEST.exists() else {}
manifest = {}
expected = set()
stale = []
for character in CHARACTERS:
    source = ROOT / character["image"].split("?")[0].lstrip("/")
    base = source.stem
    with Image.open(source) as image:
        width, height = image.size
    widths = sorted({min(target, width) for target in TARGET_WIDTHS})
    entry = {"hash": digest(source), "width": width, "height": height, "widths": widths}
    files = [OUTPUT / f"{base}-{size}.webp" for size in widths]
    expected.update(files)
    manifest[base] = entry
    if previous.get(base) == entry and all(file.exists() for file in files):
        continue
    if CHECK:
        stale.append(base)
        continue
    OUTPUT.mkdir(parents=True, exist_ok=True)
    render(source, entry, files)
    print(f"Rendered {base}: {', '.join(f'{size}w' for size in widths)}")

leftovers = sorted(path for path in OUTPUT.glob("*.webp") if path not in expected) if OUTPUT.exists() else []
manifest_text = json.dumps(dict(sorted(manifest.items())), indent=2) + "\n"
if CHECK:
    current_text = MANIFEST.read_text(encoding="utf-8").replace("\r\n", "\n") if MANIFEST.exists() else ""
    problems = [f"out of date: {name}" for name in stale]
    problems += [f"stale file: {path.name}" for path in leftovers]
    if current_text != manifest_text:
        problems.append("manifest.json does not match the catalogue")
    if problems:
        sys.exit("Image variants are out of date. Run node scripts/generate-metadata.js\n  " + "\n  ".join(problems))
    print("Image variants are current.")
else:
    for path in leftovers:
        path.unlink()
    if manifest or MANIFEST.exists():
        OUTPUT.mkdir(parents=True, exist_ok=True)
        MANIFEST.write_text(manifest_text, encoding="utf-8", newline="\n")
