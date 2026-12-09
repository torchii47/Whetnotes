"""Draw everything the installers need into packaging/build/, from the app's own whetstone icon:
  icon.png (512 px, for PyInstaller and the Linux window), icon.ico (Windows), icons/<size>/whetnotes.png (Linux menus)
  and dmg-background.png (the Mac installer window: drag Whetnotes to Applications). Needs Pillow."""
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
scratch = tempfile.mkdtemp()
os.environ.setdefault("WHETNOTES_HOME", scratch)      # importing the app must not touch anyone's real data
os.environ.setdefault("WHETNOTES_STATE", scratch)
sys.path.insert(0, str(ROOT))
from PIL import Image, ImageDraw, ImageFont  # noqa: E402

from whet.main import whetstone_image  # noqa: E402

out = ROOT / "packaging" / "build"
out.mkdir(parents=True, exist_ok=True)
big = whetstone_image(512)
big.save(out / "icon.png")
big.save(out / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
for size in (16, 24, 32, 48, 64, 128, 256, 512):
    d = out / "icons" / f"{size}x{size}"
    d.mkdir(parents=True, exist_ok=True)
    (whetstone_image(size) if size <= 64 else big.resize((size, size), Image.LANCZOS)).save(d / "whetnotes.png")


def dmg_background(scale):
    """660 x 400 points. The app's icon sits on the left, Applications on the right (placed by create-dmg),
    with an arrow and words between them. Plain paper colours, so it reads in light and dark mode."""
    w, h = 660 * scale, 400 * scale
    img = Image.new("RGB", (w, h), (251, 248, 240))
    d = ImageDraw.Draw(img)
    for y in range(0, h, 28 * scale):                      # faint ruled lines, like the app's paper
        d.line([(0, y), (w, y)], fill=(236, 228, 211), width=scale)
    ink = (60, 52, 44)
    y = 190 * scale
    d.line([(250 * scale, y), (382 * scale, y)], fill=ink, width=5 * scale)
    d.polygon([(382 * scale, y - 16 * scale), (412 * scale, y), (382 * scale, y + 16 * scale)], fill=ink)
    try:
        font = ImageFont.truetype("Helvetica.ttc", 22 * scale)
    except OSError:
        try:
            font = ImageFont.truetype("DejaVuSans.ttf", 22 * scale)
        except OSError:
            font = ImageFont.load_default()
    text = "Drag Whetnotes into Applications"
    tw = d.textlength(text, font=font)
    d.text(((w - tw) / 2, 320 * scale), text, fill=ink, font=font)
    return img


dmg_background(1).save(out / "dmg-background.png")
dmg_background(2).save(out / "dmg-background@2x.png")
print("made:", ", ".join(sorted(str(p.relative_to(out)) for p in out.rglob("*.png"))) + ", icon.ico")
