"""Convert local north-first Web Mercator XYZ tiles to a CBDAM 4x2 geodetic level."""
import argparse
import math
from functools import lru_cache
from pathlib import Path

from PIL import Image

MERCATOR_LIMIT = math.degrees(math.atan(math.sinh(math.pi)))


def reproject_tile(load, level, column, row, size, polar):
    columns, rows = 4 << level, 2 << level
    if not (0 <= column < columns and 0 <= row < rows and 0 < size <= 1024):
        raise ValueError("tile lies outside the geodetic matrix")
    source_zoom = level + 2
    extent = (1 << source_zoom) * size
    result = Image.new("RGB", (size, size))
    pixels = result.load()
    # The source level gives the same longitude pitch as the destination.
    # Sample pixel centres, wrap longitude and bilinearly cross tile edges.
    for y in range(size):
        lat = 90 - 180 * (row + (y + 0.5) / size) / rows
        if abs(lat) > MERCATOR_LIMIT:
            for x in range(size):
                pixels[x, y] = polar
            continue
        mercator = math.asinh(math.tan(math.radians(lat)))
        source_y = (0.5 - mercator / (2 * math.pi)) * extent - 0.5
        y0 = math.floor(source_y)
        fraction = source_y - y0
        for x in range(size):
            sx = (column * size + x) % extent
            colors = []
            for sy in [y0, y0 + 1]:
                sy = min(extent - 1, max(0, sy))
                colors.append(load(source_zoom, sx // size, sy // size).getpixel((sx % size, sy % size)))
            pixels[x, y] = tuple(round(a + fraction * (b - a)) for a, b in zip(*colors))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="XYZ directory z/x/y.png")
    parser.add_argument("output", type=Path, help="new geodetic directory z/x/y.png")
    parser.add_argument("level", type=int)
    parser.add_argument("column", type=int)
    parser.add_argument("row", type=int)
    parser.add_argument("--size", type=int, default=256)
    parser.add_argument("--polar-rgb", required=True, help="six hex digits for latitudes absent from EPSG:3857")
    args = parser.parse_args()
    if not 0 <= args.level <= 26 or len(args.polar_rgb) != 6:
        parser.error("invalid level or polar RGB")
    polar = tuple(bytes.fromhex(args.polar_rgb))

    @lru_cache(maxsize=8)
    def load(z, x, y):
        with Image.open(args.input / str(z) / str(x) / (str(y) + ".png")) as tile:
            if tile.size != (args.size, args.size):
                raise ValueError("input tile size differs from the declared matrix")
            return tile.convert("RGB")

    result = reproject_tile(load, args.level, args.column, args.row, args.size, polar)
    dest = args.output / str(args.level) / str(args.column) / (str(args.row) + ".png")
    dest.parent.mkdir(parents=True, exist_ok=True)
    with dest.open("xb") as file:
        result.save(file, format="PNG")


if __name__ == "__main__":
    main()
