import math, random
from PIL import Image

# a seamless tile of layered sand: wavy bands of a few sand colors, with two pixel grains on top
random.seed(7)
S = 128
G = 2 # grain size in pixels
bands = [(232, 190, 110), (214, 160, 80), (196, 134, 62), (238, 206, 140), (176, 112, 52)]
n = S // G
img = Image.new('RGBA', (S, S))

for gy in range(n):
    for gx in range(n):
        # wavy layer height, every term repeats across the tile so the edges meet
        wave = 3.5 * math.sin(2 * math.pi * 2 * gx / n) + 1.5 * math.sin(2 * math.pi * 5 * gx / n + 1.3)
        H = n / 10 # ten layers fit the tile exactly, so top and bottom meet
        layer = int((gy + wave) // H) % 10 % len(bands)
        r, g, b = bands[layer]
        jitter = random.randint(-14, 14)
        # grains right at a layer edge are mixed, so the bands blur like poured sand
        edge = (gy + wave) % H
        if (edge < 1 or edge > H - 1) and random.random() < 0.5:
            r, g, b = bands[(layer + random.choice([-1, 1])) % len(bands)]
        px = (max(0, min(255, r + jitter)), max(0, min(255, g + jitter)), max(0, min(255, b + jitter)), 255)
        for dy in range(G):
            for dx in range(G):
                img.putpixel((gx * G + dx, gy * G + dy), px)

img.save('public/img/Pattern06.png')
print(img.size)
