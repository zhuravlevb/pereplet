"""Draw original posters for the two local examples. Nothing runs in the MCP server.

The print workshop example is composed in memory by the demo client, which
sends the finished JPEG to upload_cover. Rebuild the bundled fair poster with
'python tools/demo_art.py' after 'npm ci'. No external service or font lookup.
"""

from __future__ import annotations

import io
import math
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
FONT = ROOT / "node_modules/@fontsource-variable/inter/files/inter-cyrillic-wght-normal.woff2"
SIZE = 1140, 1600
SCALE = 2


def canvas(color):
    return Image.new("RGB", tuple(n * SCALE for n in SIZE), color)


def jpeg(image):
    file = io.BytesIO()
    image.resize(SIZE, Image.Resampling.LANCZOS).save(
        file, "JPEG", quality=94, subsampling=0, optimize=True, progressive=True
    )
    return file.getvalue()


def polygon(draw, coords, ink):
    draw.polygon([(round(x * SCALE), round(y * SCALE)) for x, y in coords], fill=ink)


def bar(draw, a, b, ink, width=3):
    draw.line([tuple(v * SCALE for v in point) for point in (a, b)], ink, width * SCALE)


def lettering(draw, word, x, y, size, weight, ink, *, tracking=-0.04, align="left"):
    face = ImageFont.truetype(str(FONT), round(size * SCALE))
    face.set_variation_by_axes([weight])
    gap = size * tracking * SCALE
    start = (
        x * SCALE
        - (face.getlength(word) + (len(word) - 1) * gap) * {"left": 0, "center": 0.5, "right": 1}[align]
    )
    for index, letter in enumerate(word):
        draw.text(
            (start + index * gap + face.getlength(word[:index]), y * SCALE),
            letter,
            font=face,
            anchor="ls",
            fill=ink,
        )


def fair():
    """Three wayfinding arrows form the spine and leaves of an open book."""
    ink, highlight = "#ffffff", "#fff05b"
    poster = canvas("#1439d2")
    draw = ImageDraw.Draw(poster)
    lettering(draw, "Поле", 556, 370, 448, 680, ink, tracking=-0.055, align="center")
    bar(draw, (54, 425), (1086, 425), ink, 4)
    lettering(draw, "Книжная ярмарка", 52, 505, 55, 500, ink)
    lettering(draw, "Навигация", 1086, 505, 55, 500, ink, align="right")
    # Up arrow, then two mirrored curving pages, each with a folded corner.
    polygon(
        draw,
        [
            (570, 595),
            (795, 820),
            (731, 884),
            (615, 768),
            (615, 1380),
            (525, 1380),
            (525, 768),
            (409, 884),
            (345, 820),
        ],
        highlight,
    )
    for side in (-1, 1):
        outline = [(531, 1012), (336, 817), (276, 877), (366, 967)]
        for t in range(101):
            a = math.radians(90 - t * 0.9)
            outline.append((367 - 277 * math.cos(a), 1244 - 277 * math.sin(a)))
        outline.extend([(90, 1380), (175, 1380)])
        for t in range(101):
            a = math.radians(t * 0.9)
            outline.append((367 - 192 * math.cos(a), 1244 - 192 * math.sin(a)))
        outline.extend([(366, 1052), (276, 1142), (336, 1202)])
        polygon(draw, [(570 + side * x, y) for x, y in outline], ink)
    bar(draw, (54, 1452), (1086, 1452), ink, 4)
    for word, x, align in [("Книги", 52, "left"), ("Лекции", 570, "center"), ("Печать", 1086, "right")]:
        lettering(draw, word, x, 1540, 60, 525, ink, align=align)
    return jpeg(poster)


def impression():
    """Two hand-coded 16-petal ink passes, offset like the site's screen print."""
    paper = canvas("#f7f4e8")
    ink = "#141416"
    for cx, cy, color, angle in [(504, 750, "#ff5118", 0), (636, 924, "#183ede", 12)]:
        plate = canvas("white")
        draw = ImageDraw.Draw(plate)
        for turn in range(16):
            a = math.radians(angle + 22.5 * turn)
            points = []
            for sign in (-1, 1):
                for i in range(80):
                    t = i / 79 if sign < 0 else 1 - i / 79
                    x = sign * 2 * (1 - t) * t * 81
                    y = -2 * (1 - t) * t * 385 - t * t * 440
                    points.append(
                        (cx + x * math.cos(a) - y * math.sin(a), cy + y * math.cos(a) + x * math.sin(a))
                    )
            polygon(draw, points, color)
        paper = ImageChops.multiply(paper, plate)
    draw = ImageDraw.Draw(paper)
    lettering(draw, "Оттиск", 565, 269, 305, 555, ink, tracking=-0.045, align="center")
    for x in (74, 1066):
        for y in (335, 1337):
            bar(draw, (x - 24, y), (x + 24, y), ink)
            bar(draw, (x, y - 24), (x, y + 24), ink)
    bar(draw, (50, 1414), (1090, 1414), ink)
    lettering(draw, "Открытая мастерская", 46, 1502, 55, 495, ink)
    lettering(draw, "ручной печати", 1090, 1502, 55, 495, ink, align="right")
    return jpeg(paper)


if __name__ == "__main__":
    (ROOT / "examples/pole-cover.jpg").write_bytes(fair())
