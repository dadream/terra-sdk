#include <vic/vfs/repository.hpp>

#include <cstdint>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

// Build an isolated service repository from verified HTTP record bodies.
// Each ASCII header is followed by exactly the declared number of raw bytes.
int main(int argc, char** argv) {
  if (argc != 2) return 2;
  const std::string base(argv[1]);
  vic::vfs::repository roots;
  vic::vfs::repository details;
  roots.open_write(base + ".root", 8192);
  details.open_write(base + ".data", 1024);
  if (!roots.is_open() || !details.is_open()) return 1;

  std::string line;
  while (std::getline(std::cin, line)) {
    std::istringstream header(line);
    int kind;
    std::int32_t i, j, k;
    std::uint32_t size;
    if (!(header >> kind >> i >> j >> k >> size) || (kind != 1 && kind != 2) ||
        size == 0 || size > 131072) return 1;
    std::vector<std::uint8_t> body(size);
    if (!std::cin.read(reinterpret_cast<char*>(body.data()), size)) return 1;
    auto& repository = kind == 1 ? roots : details;
    repository.set_data(vic::vfs::repository::key_t(i, j, k), body.data(), size);
  }
  return std::cin.eof() ? 0 : 1;
}
