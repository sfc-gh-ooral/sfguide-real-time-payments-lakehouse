"""Turns .shots/*.png into landing images (docs/images, 1440x900 JPG) and catalog cards
(docs/catalog/real-time-payments-lakehouse-N.jpg, exactly 960x600, under 100 KB). Needs Pillow."""
import os
from PIL import Image

LANDING = ["monitor", "pipeline", "incidents", "alert", "ask"]
CARDS = ["monitor", "monitor-charts", "pipeline", "incidents", "alert", "ask"]
os.makedirs("docs/images", exist_ok=True)
os.makedirs("docs/catalog", exist_ok=True)
for name in LANDING:
    Image.open(f".shots/{name}.png").convert("RGB").save(f"docs/images/{name}.jpg", quality=82, optimize=True, progressive=True)
for i, name in enumerate(CARDS, 1):
    im = Image.open(f".shots/{name}.png").convert("RGB").resize((960, 600), Image.LANCZOS)
    out = f"docs/catalog/real-time-payments-lakehouse-{i}.jpg"
    for q in range(86, 40, -4):
        im.save(out, quality=q, optimize=True, progressive=True)
        if os.path.getsize(out) < 100_000:
            break
    print(out, os.path.getsize(out) // 1024, "KB")
