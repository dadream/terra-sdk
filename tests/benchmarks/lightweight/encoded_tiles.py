"""Deterministic RGBA tile calibration, including a full z/x/y binary label."""
import struct
import zlib


def pixel(level, column, row, x, y):
    # Red/green identify sub-tile coordinates. The 96-bit strip identifies all
    # address bits, including ancestors whose descendants span less than a texel.
    if y < 12 and x < 192:
        bit = x // 2
        word = (level, column, row)[bit // 32]
        value = 240 if word & (1 << (bit % 32)) else 16
        return value, value, value, 255
    return x, y, (level * 29 + column * 7 + row * 11) % 256, 255


def encode(level, column, row):
    if not 0 <= level <= 30 or not 0 <= column < 2 ** (level + 1) or not 0 <= row < 2 ** level:
        raise ValueError('Invalid global-geodetic tile address')
    raw = bytearray()
    for y in range(256):
        raw.append(0)
        for x in range(256):
            raw.extend(pixel(level, column, row, x, y))

    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))

    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 256, 256, 8, 6, 0, 0, 0)) +
            chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b''))
