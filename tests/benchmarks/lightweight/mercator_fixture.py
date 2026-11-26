"""Export the reprojected quadrant calibration used by the public browser gate."""
import math
from functools import lru_cache
from pathlib import Path
import sys

from PIL import Image
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "scripts"))
from reproject_mercator_tiles import reproject_tile


@lru_cache(maxsize=8)
def tile(z, x, y):
    image = Image.new("RGB", (256, 256))
    pixels = image.load()
    for r in range(256):
        latitude = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (y * 256 + r + .5) / (256 << z)))))
        for c in range(256):
            pixels[c, r] = (32 + (x * 256 + c) * 176 // (256 << z), round(120 + latitude), 120 + y * 20)
    return image


if __name__ == "__main__":
    output = Path(sys.argv[1])
    for x in range(4):
        target = output / "0" / str(x)
        target.mkdir(parents=True, exist_ok=True)
        for y in range(2):
            reproject_tile(tile, 0, x, y, 256, (192, 210, 238)).save(target / (str(y) + ".png"))
