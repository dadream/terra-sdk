import struct
import unittest
import zlib
from encoded_tiles import encode


class EncodedTilesTest(unittest.TestCase):
    def test_address_and_local_uv_survive_png_encoding(self):
        seen = set()
        for level, column, row in [(0, 0, 0), (0, 1, 0), (9, 511, 255), (17, 258901, 120007), (30, 2147483647, 1073741823)]:
            data = encode(level, column, row)
            self.assertNotIn(data, seen)
            seen.add(data)
            offset, packed = 8, bytearray()
            while offset < len(data):
                size = struct.unpack_from('>I', data, offset)[0]
                kind, body = data[offset+4:offset+8], data[offset+8:offset+8+size]
                self.assertEqual(zlib.crc32(kind + body), struct.unpack_from('>I', data, offset+8+size)[0])
                if kind == b'IDAT':
                    packed.extend(body)
                offset += 12 + size
            pixels = zlib.decompress(packed)
            self.assertEqual(len(pixels), 256 * 1025)
            for index, word in enumerate([level, column, row]):
                decoded = sum((pixels[1 + (index*32 + bit)*8] > 128) << bit for bit in range(32))
                self.assertEqual(decoded, word)
            self.assertEqual(pixels[117*1025 + 1 + 83*4:117*1025 + 1 + 83*4 + 2], bytes([83, 117]))
            self.assertTrue(all(pixels[y*1025] == 0 for y in range(256)))

    def test_reject_invalid_address(self):
        for key in [(0,2,0), (0,0,1), (-1,0,0), (31,0,0)]:
            with self.assertRaises(ValueError):
                encode(*key)


if __name__ == '__main__':
    unittest.main()
