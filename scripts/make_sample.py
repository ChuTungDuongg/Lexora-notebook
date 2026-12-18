"""Build the optional sample entirely from native PDF text and vector shapes."""

from math import cos, pi, sin, sqrt
from pathlib import Path
from random import Random
import os

import pymupdf as pdf


DEST = Path(__file__).resolve().parents[1] / "sample.pdf"
FONTS = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
FACES = {"Header": "segoeuib.ttf", "Label": "segoeui.ttf", "Body": "times.ttf"}
INK, RUST, GREY = "1C2330", "A13C1A", "475667"
NAVY, WHITE = "0E1C31", "FFFFFF"
SPECTRUM = ["F8524A", "FF912D", "FFDD47", "82DC58", "1BCBAE", "31BFFF", "5063F3", "AB75F6"]
W, H, M, COL, X2 = 612, 792, 42, 253, 317


def rgb(hexcode):
    return tuple(channel / 255 for channel in bytes.fromhex(hexcode))


class Page:
    def __init__(self, book):
        self.page = book.new_page(width=W, height=H)
        self.art = self.page.new_shape()
        self.fonts = {}
        for name, filename in FACES.items():
            self.page.insert_font(fontname=name, fontfile=str(FONTS / filename))
            self.fonts[name] = pdf.Font(fontfile=str(FONTS / filename))

    def rect(self, x, y, w, h, fill, alpha=1):
        self.art.draw_rect((x, y, x + w, y + h))
        self.art.finish(color=None, fill=rgb(fill), fill_opacity=alpha)

    def circle(self, x, y, r, color, alpha=1, outline=0):
        self.art.draw_circle((x, y), r)
        if outline:
            self.art.finish(color=rgb(color), width=outline, stroke_opacity=alpha)
        else:
            self.art.finish(color=None, fill=rgb(color), fill_opacity=alpha)

    def path(self, points, color, width=1, alpha=1):
        self.art.draw_polyline(points)
        if width:
            self.art.finish(width=width, color=rgb(color), closePath=False,
                            lineJoin=1, stroke_opacity=alpha)
        else:
            self.art.finish(color=None, fill=rgb(color), fill_opacity=alpha)

    def label(self, x, y, text, size=12, face="Header", color=RUST, limit=None):
        if limit:
            assert self.fonts[face].text_length(text, fontsize=size) <= limit, text
        self.page.insert_text((x, y), text, fontname=face, fontsize=size, color=rgb(color))

    def body(self, x, y, text, width=COL, lines=6, size=12.6):
        words = text.split()
        result, current = [], ""
        for word in words:
            merged = (current + " " + word).strip()
            if self.fonts["Body"].text_length(merged, fontsize=size) > width:
                result.append(current)
                current = word
            else:
                current = merged
        result.append(current)
        assert len(result) <= lines, (text, len(result))
        self.page.insert_text((x, y), result, fontname="Body", fontsize=size,
                              lineheight=1.24, color=rgb(INK))

    def wash(self, height):
        """Layer translucent uneven wash edges like a print on warm paper."""
        rng = Random(8)
        for i in range(44):
            offsets = [rng.uniform(0, 6.28) for _ in range(3)]
            curve = [(0, 0), (W, 0)]
            for x in range(W, -1, -4):
                scale = (0.7 + i / 70)
                y = (0.3 + 0.67 * (i / 43) ** 0.55
                     + 0.04 * sin(x / 48) + 0.052 * cos(x / 111)
                     + scale * (0.026 * sin(x / 23 + offsets[0])
                                + 0.011 * cos(x / 9 + offsets[1])
                                + 0.008 * cos(x / 4 + offsets[2])
                                + rng.uniform(-0.01, 0.01)))
                curve.append((x, y * height))
            self.path(curve, ("EA6A2F", "FFA44A", "E05C39", "FFB477")[i % 4], 0, 0.027)
        # A rising sun with bands of refracted light.
        cx, cy = 489, height * 0.42
        radius = height * 0.30
        self.circle(cx, cy, radius, "FFE7A9", 0.67)
        for i in range(16):
            angle = i * pi / 8
            self.path([(cx + r * cos(angle), cy + r * sin(angle))
                       for r in (radius * 1.07, radius * (1.24 if i % 2 else 1.33))],
                      WHITE, 0.65, 0.68)
        for i in range(8):
            self.path([(x, cy + (i - 2) * height * 0.035
                        + height * 0.064 * sin(x / 35 + i * 0.083))
                       for x in range(382, 613, 2)], WHITE, 1.05, 0.55)

    def footer(self, page_number):
        self.rect(M, 742, W - 2 * M, 0.7, "C8B8AC")
        self.label(M, 761, "Light and Color", 9.5, "Label", GREY)
        self.label(W - M - 8, 761, str(page_number), 11)
        self.art.commit(overlay=False)

    def section(self, x, y, title, body, lines=6):
        self.label(x, y, title, limit=COL)
        self.body(x, y + 22, body, lines=lines)

    def exercise(self, title, body):
        self.rect(M, 628, W - 2 * M, 88, "FFF0E3")
        self.rect(M, 628, 3.5, 88, "D46026")
        self.label(M + 16, 650, title)
        self.body(M + 16, 672, body, W - 2 * M - 32, lines=3)

    def caption(self, x, y, index, text):
        self.label(x, y, f"FIGURE {index}", 9.6)
        self.label(x + 59, y, text, 10, "Label", INK, COL - 59)

    def prism(self, x, y):
        self.rect(x, y, COL, 167, NAVY)
        for i in range(18, 0, -1):
            self.circle(x + 103, y + 87, 4.55 * i, "507DC5", 0.04)
        tip, left, right = (x+104, y+21), (x+41, y+136), (x+167, y+136)
        # Light travels from the upper left into a triangular glass prism.
        for w, alpha in [(13, .06), (8, .12), (5, .22), (2, 1)]:
            self.path([(x, y+111), (x+71, y+81), (x+137, y+81)], WHITE, w, alpha)
        for i, color in enumerate(SPECTRUM):
            self.path([(x+136, y+80), (x+COL, y+89+7.5*i),
                       (x+COL, y+97+7.5*i), (x+138, y+82)], color, 0)
        self.path([left, tip, right], "9CE5FF", 0, .18)
        self.path([left, (x+105, y+113), tip], "CCF4FF", 0, .16)
        self.path([left, (x+105, y+113), right], "7D91CC", 0, .33)
        self.path([left, (x+105, y+113), right], WHITE, .85, .48)
        self.path([(x+105, y+113), tip], WHITE, .75, .48)
        self.path([left, tip, right, left], "D9F3FE", 1.25)
        for r in range(9, 0, -1):
            self.circle(x+137, y+81, r*1.5, WHITE, .09)

    def mixing(self, x, y):
        self.rect(x, y, COL, 167, NAVY)
        cx, cy, d, r = x + COL / 2, y + 87, 31, 43
        centers = [(cx + d * sin(2*pi*k/3), cy - d * cos(2*pi*k/3)) for k in range(3)]
        for (a, b), color in zip(centers, ("F33146", "0076FD", "01CC74")):
            for i in range(7, 0, -1):
                self.circle(a, b, r + i * 1.35, color, .048)
            self.circle(a, b, r, color)
        # Convex circle intersections sorted around their common centre.
        for group, color in [([0, 1], "F347DB"), ([1, 2], "24E7EB"),
                             ([0, 2], "FFED3B"), ([0, 1, 2], WHITE)]:
            coords = [centers[i] for i in group]
            a = sum(u for u, _ in coords) / len(coords)
            b = sum(v for _, v in coords) / len(coords)
            pts = []
            for i in range(240):
                u, v = cos(2*pi*i/240), sin(2*pi*i/240)
                radii = []
                for c, e in coords:
                    proj = u*(c-a) + v*(e-b)
                    radii.append(proj + sqrt(proj**2 + r*r - (c-a)**2 - (e-b)**2))
                pts.append((a + min(radii)*u, b + min(radii)*v))
            self.path(pts, color, 0)

    def waves(self):
        self.rect(M, 139, W - M*2, 198, NAVY)
        for x in range(M+24, W-M, 24):
            self.path([(x, 157), (x, 319)], "6682A7", .5, .32)
        for y, period, color in [(188, 120, "FF6456"), (238, 96, "22E89F"), (288, 80, "809AFD")]:
            self.path([(M+24, y), (W-M-24, y)], WHITE, .55, .5)
            points = [(M+24+i, y-18*sin(i*2*pi/period)) for i in range(481)]
            for w, alpha in [(9, .06), (4, .24), (1.65, 1)]:
                self.path(points, color, w, alpha)
            self.circle(M+24, y, 3.25, color)
            self.circle(W-M-24, y, 3.25, color)

    def contrast(self, x, background):
        self.rect(x, 139, COL, 198, background)
        self.rect(x+(COL-82)/2, 197, 82, 82, "919191")


def make_book():
    book = pdf.open()
    first = Page(book)
    first.wash(160)
    first.label(M, 52, "CHAPTER 1", 20, "Label", "542816")
    first.label(M-1, 100, "Light and Color", 42)
    first.section(M, 182, "WHAT IS WHITE LIGHT?",
                  "Sunlight looks white. A glass prism can separate this light into a band of colors. "
                  "The colors range from red to violet. Together they form the visible spectrum.")
    first.section(X2, 182, "MIXING LIGHT",
                  "Look closely at a color screen. Each tiny pixel uses red, green and blue light. "
                  "Changing the brightness of these three colors can produce millions of different shades.")
    first.prism(M, 294)
    first.mixing(X2, 294)
    first.caption(M, 478, "1", "A prism separates white light.")
    first.caption(X2, 478, "2", "Three colors of light mix to form white.")
    first.section(M, 517, "WHY DOES LIGHT BEND?",
                  "Light changes speed when it passes from air into glass. If it enters at an angle, "
                  "its direction also changes. This bending of light is called refraction.", 5)
    first.section(X2, 517, "THE COLORS OF A RAINBOW",
                  "Water drops in the air can act like small prisms. "
                  "When sunlight enters a drop, violet light bends more than red light. "
                  "The colors spread apart.", 5)
    first.exercise("TRY IT YOURSELF",
                   "Place a pencil in a clear glass of water. Look at the pencil from the side. "
                   "Why does it seem to bend where it enters the water?")
    first.footer(1)

    waves = Page(book)
    waves.wash(108)
    waves.label(M, 67, "Light Waves", 33)
    waves.waves()
    waves.label(M, 355, "FIGURE 3", 9.6)
    waves.label(M+59, 355, "Red, green and blue light over the same distance.", 10, "Label", INK)
    waves.section(M, 398, "MEASURING A WAVE",
                  "Imagine a row of waves moving across a pond. "
                  "The distance between two neighboring peaks is the wavelength. "
                  "The same idea applies to light.")
    waves.section(X2, 398, "WAVELENGTH AND COLOR",
                  "Red light has a longer wavelength than blue light. "
                  "In the drawing above, more blue waves fit into the same space. "
                  "The vertical lines mark equal distances.")
    waves.section(M, 511, "BEYOND RED",
                  "Infrared light has a longer wavelength than visible red light. "
                  "A thermal camera can detect infrared light from warm objects and turn it into a visible image.")
    waves.section(X2, 511, "BEYOND VIOLET",
                  "Ultraviolet light has a shorter wavelength than visible violet light. "
                  "Bees can see ultraviolet patterns on flowers that are invisible to human eyes.")
    waves.exercise("READ THE DIAGRAM",
                   "Count the peaks on each line. Which color has the shortest wavelength in this drawing? "
                   "How many complete waves can you count on the red line?")
    waves.footer(2)

    colors = Page(book)
    colors.wash(108)
    colors.label(M, 67, "Seeing Color", 33)
    colors.contrast(M, "1C1C1C")
    colors.contrast(X2, "EEEEEE")
    colors.caption(M, 355, "4", "A gray square on a dark background.")
    colors.caption(X2, 355, "5", "A gray square on a light background.")
    colors.section(M, 398, "WHICH SQUARE IS LIGHTER?",
                   "Take a moment to compare the two gray squares. "
                   "The square on the dark background may look lighter. "
                   "Both squares are exactly the same shade of gray.")
    colors.section(X2, 398, "THE ROLE OF CONTRAST",
                   "Our eyes and brain compare nearby areas of light and dark. "
                   "A change in the background can change how bright an object looks.")
    colors.section(M, 511, "COLOR IN A PAINTING",
                   "Artists often place light colors next to dark ones. "
                   "This contrast can draw attention to a face, a window or a small patch of sunlight.")
    colors.section(X2, 511, "COLOR IN A BOOK",
                   "A similar idea helps us read. "
                   "Dark letters stand out on white paper. "
                   "Pale gray letters on the same page can be much harder to see.")
    colors.exercise("TEST YOUR PERCEPTION",
                    "Cut two identical squares from a single sheet of gray paper. "
                    "Place one on white paper and the other on black paper. "
                    "What happens when you swap the squares?")
    colors.footer(3)

    book.set_metadata({"title": "Light and Color", "subject": "An illustrated introduction to light"})
    book.set_toc([[1, "Light and Color", 1], [2, "Light Waves", 2], [2, "Seeing Color", 3]])
    book.subset_fonts()
    book.save(DEST, garbage=4, deflate=True, reproducible=True)
    book.close()
    with pdf.open(DEST) as check:
        assert len(check) == 3
        for _, title, number in check.get_toc():
            assert title in check[number - 1].get_text()
    print(f"Created {DEST.name} ({DEST.stat().st_size:,} bytes)")


if __name__ == "__main__":
    make_book()
