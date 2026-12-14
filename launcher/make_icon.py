from PIL import Image, ImageDraw, ImageFilter
import math, random

S = 1024
MARGIN = 26
RADIUS = 200

# ---------- background ----------
bg = Image.new("RGBA", (S, S), (0, 0, 0, 0))
bd = ImageDraw.Draw(bg)
bd.rounded_rectangle([MARGIN, MARGIN, S - MARGIN, S - MARGIN], radius=RADIUS, fill=(5, 20, 13, 255))

glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
gd = ImageDraw.Draw(glow)
for i in range(46):
    r = int(S * 0.60) - i * int(S * 0.011)
    a = int(2 + i * 0.30)
    gd.ellipse([S // 2 - r, S // 2 - r + 60, S // 2 + r, S // 2 + r + 60], fill=(18, 130, 76, a))
glow = glow.filter(ImageFilter.GaussianBlur(34))
bg = Image.alpha_composite(bg, glow)

# star glow halo behind everything
halo = Image.new("RGBA", (S, S), (0, 0, 0, 0))
hd = ImageDraw.Draw(halo)
hd.ellipse([S * 0.34, S * 0.02, S * 0.66, S * 0.34], fill=(255, 205, 60, 90))
halo = halo.filter(ImageFilter.GaussianBlur(46))
bg = Image.alpha_composite(bg, halo)

layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(layer)

# ---------- trunk ----------
d.rounded_rectangle([S * 0.455, S * 0.745, S * 0.545, S * 0.885], radius=12, fill=(126, 76, 32, 255))
d.rounded_rectangle([S * 0.448, S * 0.860, S * 0.552, S * 0.892], radius=14, fill=(96, 56, 22, 255))

# ---------- foliage tiers ----------
tiers = [
    (0.175, 0.415, 0.150, (18, 146, 80)),
    (0.290, 0.545, 0.215, (15, 128, 68)),
    (0.415, 0.675, 0.280, (11, 108, 57)),
    (0.545, 0.800, 0.345, (8, 88, 46)),
]
for apex, base, half, color in tiers:
    ax, ay = S * 0.5, S * apex
    bx0, bx1 = S * (0.5 - half), S * (0.5 + half)
    by = S * base
    d.polygon([(ax, ay), (bx1, by), (bx0, by)], fill=color + (255,))

    hl = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    hld = ImageDraw.Draw(hl)
    hld.polygon([(ax, ay), (ax + (bx1 - ax) * 0.62, by), (ax - (bx0 - ax) * 0.12, by)], fill=(150, 235, 180, 30))
    hl = hl.filter(ImageFilter.GaussianBlur(16))
    layer = Image.alpha_composite(layer, hl)
    d = ImageDraw.Draw(layer)

# ---------- star ----------
def star_points(cx, cy, ro, ri):
    pts = []
    for i in range(10):
        a = -math.pi / 2 + i * math.pi / 5
        r = ro if i % 2 == 0 else ri
        pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts

cx, cy, ro, ri = S * 0.5, S * 0.135, S * 0.088, S * 0.036
sg = Image.new("RGBA", (S, S), (0, 0, 0, 0))
sgd = ImageDraw.Draw(sg)
sgd.polygon(star_points(cx, cy, ro, ri), fill=(255, 216, 70, 230))
sg = sg.filter(ImageFilter.GaussianBlur(26))
layer = Image.alpha_composite(layer, sg)
d = ImageDraw.Draw(layer)
d.polygon(star_points(cx, cy, ro, ri), fill=(255, 222, 92, 255))
d.polygon(star_points(cx, cy, ro * 0.55, ri * 0.55), fill=(255, 246, 200, 255))

# ---------- lights ----------
lights = [
    (0.500, 0.300, 0.020, (255, 216, 70)),
    (0.422, 0.380, 0.017, (255, 92, 92)),
    (0.578, 0.382, 0.017, (120, 220, 255)),
    (0.470, 0.486, 0.020, (255, 216, 70)),
    (0.560, 0.520, 0.017, (255, 92, 92)),
    (0.372, 0.610, 0.018, (120, 220, 255)),
    (0.500, 0.640, 0.021, (255, 216, 70)),
    (0.620, 0.612, 0.017, (255, 92, 92)),
    (0.430, 0.735, 0.019, (255, 92, 92)),
    (0.575, 0.740, 0.019, (255, 216, 70)),
]
for x, y, r, c in lights:
    px, py, pr = S * x, S * y, S * r
    gimg = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    gg = ImageDraw.Draw(gimg)
    gg.ellipse([px - pr * 3.2, py - pr * 3.2, px + pr * 3.2, py + pr * 3.2], fill=c + (80,))
    gimg = gimg.filter(ImageFilter.GaussianBlur(13))
    layer = Image.alpha_composite(layer, gimg)
    d = ImageDraw.Draw(layer)
    d.ellipse([px - pr, py - pr, px + pr, py + pr], fill=c + (255,))
    d.ellipse([px - pr * 0.5, py - pr * 0.62, px + pr * 0.15, py - pr * 0.02], fill=(255, 255, 255, 190))

# ---------- snow in the background (outside the tree) ----------
snow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
sd = ImageDraw.Draw(snow)
random.seed(11)
for _ in range(90):
    x = random.uniform(70, S - 70)
    y = random.uniform(60, S - 70)
    rr = random.uniform(2.0, 4.6)
    a = random.randint(35, 120)
    sd.ellipse([x - rr, y - rr, x + rr, y + rr], fill=(255, 255, 255, a))

img = Image.alpha_composite(bg, snow)
img = Image.alpha_composite(img, layer)

# clip to rounded rectangle so nothing spills outside the icon shape
mask = Image.new("L", (S, S), 0)
md = ImageDraw.Draw(mask)
md.rounded_rectangle([MARGIN, MARGIN, S - MARGIN, S - MARGIN], radius=RADIUS, fill=255)
img.putalpha(mask)

img.save(r"C:\Users\13589\Desktop\christmas-tree\launcher\tree_256.png")
sizes = [(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (24, 24), (16, 16)]
img.resize((256, 256), Image.LANCZOS).save(
    r"C:\Users\13589\Desktop\christmas-tree\launcher\tree.ico",
    format="ICO",
    sizes=sizes,
)
print("icon written")
