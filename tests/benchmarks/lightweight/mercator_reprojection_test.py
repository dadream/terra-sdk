from functools import lru_cache
from math import atan, degrees, pi, sinh
from pathlib import Path
import sys

from PIL import Image
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "scripts"))
from reproject_mercator_tiles import reproject_tile

size = 32
polar = (255, 0, 255)


@lru_cache(maxsize=16)
def tile(zoom, x, y):
    extent = (1 << zoom) * size
    img = Image.new("RGB", (size, size))
    for row in range(size):
        lat = degrees(atan(sinh(pi * (1 - 2 * (y * size + row + 0.5) / extent))))
        for col in range(size):
            img.putpixel((col, row), (x * size + col, round(lat + 90), 60))
    return img


for x in range(4):
    for y in range(2):
        img = reproject_tile(tile, 0, x, y, size, polar)
        for row in range(size):
            lat = 90 - (y * size + row + 0.5) * 90 / size
            for col in (0, 15, 31):
                pixel = img.getpixel((col, row))
                if abs(lat) > 85.05113:
                    assert pixel == polar
                else:
                    assert pixel[0] == x * size + col and abs(pixel[1] - (lat + 90)) <= 1
print("Full geodetic matrix, latitude calibration, seams and explicit polar coverage passed")
