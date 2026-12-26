#include <terra/service/terrain_service.hpp>

#include <arpa/inet.h>
#include <netinet/in.h>
#include <poll.h>
#include <signal.h>
#include <sys/socket.h>
#include <unistd.h>

#include <algorithm>
#include <atomic>
#include <cerrno>
#include <chrono>
#include <condition_variable>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <iostream>
#include <limits>
#include <mutex>
#include <sstream>
#include <string>
#include <system_error>
#include <thread>
#include <vector>

namespace {

static_assert(ATOMIC_INT_LOCK_FREE == 2, "signal handling requires a lock-free flag");
std::atomic<int> stop_requested{0};

void request_stop(int) {
  stop_requested = 1;
}

struct options {
  std::string dataset_id;
  std::string terrain_base_path;
  std::string bind_address = "127.0.0.1";
  int port = 18081;
  int minimum_level = 0;
  int maximum_level = 30;
  int maximum_requests = 0;
  int workers = 1;
  int timeout_ms = 5000;
  std::string export_index;
  int bootstrap_level = 4;
  bool prefix_closed = false;
  bool verify_records = false;
  terra::service::texture_descriptor texture;
  bool has_texture = false;
};

bool parse_int(const std::string& value, int minimum, int maximum,
               int& result) {
  if (value.empty()) {
    return false;
  }
  errno = 0;
  char* end = nullptr;
  const long parsed = std::strtol(value.c_str(), &end, 10);
  if (errno != 0 || !end || *end != '\0' || parsed < minimum ||
      parsed > maximum) {
    return false;
  }
  result = static_cast<int>(parsed);
  return true;
}

bool valid_dataset_id(const std::string& value) {
  if (value.empty()) {
    return false;
  }
  for (const char character : value) {
    const bool alpha_numeric =
        (character >= 'a' && character <= 'z') ||
        (character >= 'A' && character <= 'Z') ||
        (character >= '0' && character <= '9');
    if (!alpha_numeric && character != '-' &&
        character != '_' && character != '.') {
      return false;
    }
  }
  return true;
}

bool apply_cloud_environment(options& result) {
  const char* port = std::getenv("PORT");
  if (!port || !*port) {
    return true;
  }
  if (!parse_int(port, 1, 65535, result.port)) {
    return false;
  }
  result.bind_address = "0.0.0.0";
  return true;
}

void print_usage(const char* program) {
  std::cerr
      << "Usage: " << program
      << " --dataset-id ID --terrain BASE [options]\n"
      << "Options:\n"
      << "  --bind ADDRESS             IPv4 address (default 127.0.0.1)\n"
      << "  --port PORT                TCP port (default 18081 or PORT env)\n"
      << "  --min-level LEVEL          Dataset minimum level\n"
      << "  --max-level LEVEL          Dataset maximum level\n"
      << "  --max-requests COUNT       Exit after COUNT requests; 0 is unlimited\n"
      << "  --workers COUNT            Independent DB readers, 1..16 (default 1)\n"
      << "  --timeout-ms MS            Connection deadline, 100..30000 (default 5000)\n"
      << "  --prefix-closed            Scan all keys before enabling descendant hints\n"
      << "  --verify-records           Validate full compressed records on every read\n"
      << "  --export-index BASE        Export BASE.availability.json and BASE.bootstrap.bin, then exit\n"
      << "  --bootstrap-level LEVEL    Export roots and detail levels 0..LEVEL, 0..4 (default 4)\n"
      << "  --texture-id ID            Optional texture descriptor ID\n"
      << "  --texture-kind KIND        Optional texture descriptor kind\n"
      << "  --texture-manifest URL     Optional imagery manifest URL\n"
      << "  --texture-template URL     Optional credential-free URL template\n"
      << "  --texture-file FILE        Optional local PNG served by descriptor ID\n"
      << "  --texture-level-offset N   Optional matrix level offset\n"
      << "  --texture-max-level N      Optional maximum texture level\n";
}

bool take_value(int argc, char** argv, int& index, std::string& value) {
  if (index + 1 >= argc) {
    return false;
  }
  ++index;
  value = argv[index];
  return true;
}

bool parse_options(int argc, char** argv, options& result) {
  for (int index = 1; index < argc; ++index) {
    const std::string argument = argv[index];
    std::string value;
    if (argument == "--help") {
      return false;
    }
    if (argument == "--dataset-id") {
      if (!take_value(argc, argv, index, result.dataset_id)) {
        return false;
      }
    } else if (argument == "--terrain") {
      if (!take_value(argc, argv, index, result.terrain_base_path)) {
        return false;
      }
    } else if (argument == "--bind") {
      if (!take_value(argc, argv, index, result.bind_address)) {
        return false;
      }
    } else if (argument == "--port") {
      if (!take_value(argc, argv, index, value) ||
          !parse_int(value, 1, 65535, result.port)) {
        return false;
      }
    } else if (argument == "--min-level") {
      if (!take_value(argc, argv, index, value) ||
          !parse_int(value, 0, 39, result.minimum_level)) {
        return false;
      }
    } else if (argument == "--max-level") {
      if (!take_value(argc, argv, index, value) ||
          !parse_int(value, 0, 39, result.maximum_level)) {
        return false;
      }
    } else if (argument == "--max-requests") {
      if (!take_value(argc, argv, index, value) ||
          !parse_int(value, 0, std::numeric_limits<int>::max(),
                     result.maximum_requests)) {
        return false;
      }
    } else if (argument == "--workers") {
      if (!take_value(argc, argv, index, value) ||
          !parse_int(value, 1, 16, result.workers)) return false;
    } else if (argument == "--timeout-ms") {
      if (!take_value(argc, argv, index, value) ||
          !parse_int(value, 100, 30000, result.timeout_ms)) return false;
    } else if (argument == "--export-index") {
      if (!take_value(argc, argv, index, result.export_index) ||
          result.export_index.empty()) return false;
    } else if (argument == "--bootstrap-level") {
      if (!take_value(argc, argv, index, value) ||
          !parse_int(value, 0, 4, result.bootstrap_level)) return false;
    } else if (argument == "--prefix-closed") {
      result.prefix_closed = true;
    } else if (argument == "--verify-records") {
      result.verify_records = true;
    } else if (argument == "--texture-id") {
      if (!take_value(argc, argv, index, result.texture.id)) {
        return false;
      }
      result.has_texture = true;
    } else if (argument == "--texture-kind") {
      if (!take_value(argc, argv, index, result.texture.kind)) {
        return false;
      }
      result.has_texture = true;
    } else if (argument == "--texture-manifest") {
      if (!take_value(argc, argv, index, result.texture.manifest_url)) {
        return false;
      }
      result.has_texture = true;
    } else if (argument == "--texture-template") {
      if (!take_value(argc, argv, index, result.texture.url_template)) {
        return false;
      }
      result.has_texture = true;
    } else if (argument == "--texture-file") {
      if (!take_value(argc, argv, index, result.texture.local_file_path)) {
        return false;
      }
      result.has_texture = true;
    } else if (argument == "--texture-level-offset") {
      if (!take_value(argc, argv, index, value) ||
          !parse_int(value, 0, 28, result.texture.matrix_level_offset)) {
        return false;
      }
      result.has_texture = true;
    } else if (argument == "--texture-max-level") {
      if (!take_value(argc, argv, index, value) ||
          !parse_int(value, 0, 28, result.texture.maximum_level)) {
        return false;
      }
      result.has_texture = true;
    } else {
      return false;
    }
  }
  return valid_dataset_id(result.dataset_id) &&
         !result.terrain_base_path.empty();
}

std::string trim(const std::string& value) {
  const std::size_t begin = value.find_first_not_of(" \t\r\n");
  if (begin == std::string::npos) {
    return std::string();
  }
  const std::size_t end = value.find_last_not_of(" \t\r\n");
  return value.substr(begin, end - begin + 1U);
}

using clock_type = std::chrono::steady_clock;
struct connection {
  int fd;
  clock_type::time_point deadline;
};

// A single deadline covers queueing plus all reads and writes. A client
// sending headers one byte at a time cannot keep extending its lease.
bool wait_for_socket(const connection& client, short events) {
  while (!stop_requested) {
    const auto left = client.deadline - clock_type::now();
    if (left <= clock_type::duration::zero()) return false;
    const int ms = static_cast<int>(std::chrono::duration_cast<std::chrono::milliseconds>(left).count());
    pollfd status{client.fd, events, 0};
    const int result = poll(&status, 1, std::min(100, ms + 1));
    if (result > 0) return (status.revents & events) != 0;
    if (result < 0 && errno != EINTR) return false;
  }
  return false;
}

bool read_request(const connection& client, terra::service::http_request& request) {
  std::string input;
  input.reserve(4096U);
  char buffer[2048];
  while (input.find("\r\n\r\n") == std::string::npos) {
    if (!wait_for_socket(client, POLLIN)) return false;
    const ssize_t count = recv(client.fd, buffer, sizeof(buffer), MSG_DONTWAIT);
    if (count < 0 && (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK)) continue;
    if (count <= 0) {
      return false;
    }
    input.append(buffer, static_cast<std::size_t>(count));
    if (input.size() > 16384U) {
      return false;
    }
  }

  std::istringstream lines(input.substr(0U, input.find("\r\n\r\n")));
  std::string line;
  if (!std::getline(lines, line)) {
    return false;
  }
  line = trim(line);
  std::istringstream first_line(line);
  std::string version;
  if (!(first_line >> request.method >> request.target >> version) ||
      version.compare(0U, 5U, "HTTP/") != 0) {
    return false;
  }
  while (std::getline(lines, line)) {
    line = trim(line);
    if (line.empty()) {
      continue;
    }
    const std::size_t separator = line.find(':');
    if (separator == std::string::npos) {
      return false;
    }
    request.headers.emplace_back(trim(line.substr(0U, separator)),
                                 trim(line.substr(separator + 1U)));
  }
  return true;
}

const char* reason_phrase(int status) {
  switch (status) {
    case 200:
      return "OK";
    case 304:
      return "Not Modified";
    case 400:
      return "Bad Request";
    case 404:
      return "Not Found";
    case 405:
      return "Method Not Allowed";
    case 500:
      return "Internal Server Error";
    case 503:
      return "Service Unavailable";
    default:
      return "Error";
  }
}

bool send_all(const connection& client, const std::uint8_t* data, std::size_t size) {
  std::size_t sent = 0U;
  while (sent < size) {
    if (!wait_for_socket(client, POLLOUT)) return false;
    const ssize_t count =
        send(client.fd, data + sent, size - sent, MSG_NOSIGNAL | MSG_DONTWAIT);
    if (count < 0 && (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK)) continue;
    if (count <= 0) {
      return false;
    }
    sent += static_cast<std::size_t>(count);
  }
  return true;
}

bool send_response(const connection& client, const terra::service::http_response& response) {
  std::ostringstream headers;
  headers << "HTTP/1.1 " << response.status << ' '
          << reason_phrase(response.status) << "\r\n"
          << "Server: terra-terrain-service/1\r\n"
          << "Connection: close\r\n";
  if (!response.content_type.empty()) {
    headers << "Content-Type: " << response.content_type << "\r\n";
  }
  for (const auto& header : response.headers) {
    headers << header.first << ": " << header.second << "\r\n";
  }
  headers << "\r\n";
  const std::string header_text = headers.str();
  if (!send_all(client,
                reinterpret_cast<const std::uint8_t*>(header_text.data()),
                header_text.size())) {
    return false;
  }
  return response.body.empty() ||
         send_all(client, response.body.data(), response.body.size());
}

terra::service::http_response health_response(const std::string& dataset_id) {
  terra::service::http_response response;
  response.status = 200;
  response.content_type = "application/json";
  const std::string body =
      "{\"status\":\"ok\",\"dataset\":\"" + dataset_id + "\"}\n";
  response.body.assign(body.begin(), body.end());
  response.headers.emplace_back("Cache-Control", "no-store");
  response.headers.emplace_back("Content-Length",
                                std::to_string(response.body.size()));
  return response;
}

terra::service::http_response failure(int status, const std::string& code) {
  terra::service::http_response response;
  response.status = status;
  const std::string body = "{\"error\":{\"code\":\"" + code + "\"}}\n";
  response.body.assign(body.begin(), body.end());
  response.headers.emplace_back("Cache-Control", "no-store");
  response.headers.emplace_back("Content-Length", std::to_string(response.body.size()));
  return response;
}

terra::service::http_response dispatch(const connection& client,
    const terra::service::terrain_service& service, const std::string& dataset) {
  terra::service::http_request request;
  if (!read_request(client, request)) return failure(400, "malformed_request");
  if (request.method == "GET" &&
      (request.target == "/healthz" || request.target == "/readyz")) {
    if (request.target == "/readyz" && !service.ready()) {
      return failure(503, "dataset_unavailable");
    }
    return health_response(dataset);
  }
  auto response = service.handle(request);
  if (request.method == "HEAD") response.body.clear();
  return response;
}

// The listener owns admission. Each thread uses exactly one independent,
// read-only pair of Berkeley DB handles for its entire lifetime.
class request_pool {
 public:
  explicit request_pool(std::size_t workers) : capacity_(std::max<std::size_t>(32U, 8U * workers)) {
    threads_.reserve(workers);
  }

  ~request_pool() { finish(); }

  void start(const terra::service::terrain_service& reader, const std::string& dataset) {
    threads_.emplace_back([this, &reader, &dataset] {
      for (;;) {
        connection client{};
        {
          std::unique_lock<std::mutex> lock(mutex_);
          changed_.wait(lock, [this] { return done_ || !queue_.empty(); });
          if (queue_.empty()) return;
          client = queue_.front();
          queue_.pop_front();
        }
        if (!stop_requested) {
          const auto response = dispatch(client, reader, dataset);
          if (!send_response(client, response) || response.status >= 500) ++errors;
          else if (response.status >= 400) ++client_errors;
        }
        close(client.fd);
      }
    });
  }

  void submit(const connection& client) {
    {
      std::lock_guard<std::mutex> lock(mutex_);
      if (queue_.size() < capacity_) {
        queue_.push_back(client);
        changed_.notify_one();
        return;
      }
    }
    ++overloaded;
    send_response({client.fd, clock_type::now() + std::chrono::milliseconds(10)},
                  failure(503, "service_busy"));
    close(client.fd);
  }

  void finish() {
    {
      std::lock_guard<std::mutex> lock(mutex_);
      done_ = true;
    }
    changed_.notify_all();
    for (auto& worker : threads_) if (worker.joinable()) worker.join();
  }

  std::atomic<std::uint64_t> errors{0}, client_errors{0};
  std::uint64_t overloaded = 0;

 private:
  const std::size_t capacity_;
  bool done_ = false;
  std::mutex mutex_;
  std::condition_variable changed_;
  std::deque<connection> queue_;
  std::vector<std::thread> threads_;
};

}  // namespace

int main(int argc, char** argv) {
  options parsed;
  if (!apply_cloud_environment(parsed) ||
      !parse_options(argc, argv, parsed)) {
    print_usage(argv[0]);
    return 2;
  }

  terra::service::terrain_dataset_config config;
  config.dataset_id = parsed.dataset_id;
  config.terrain_base_path = parsed.terrain_base_path;
  config.minimum_level = parsed.minimum_level;
  config.maximum_level = parsed.maximum_level;
  config.prefix_closed = parsed.prefix_closed;
  config.verify_records = parsed.verify_records;
  if (parsed.has_texture) {
    config.textures.push_back(parsed.texture);
  }

  terra::service::terrain_service service;
  std::string error;
  if (!service.open(config, error)) {
    std::cerr << "[terrain-service][error] startup_failed reason=" << error
              << '\n';
    return 1;
  }

  if (!parsed.export_index.empty()) {
    if (!service.export_index(parsed.export_index, parsed.bootstrap_level, error)) {
      std::cerr << "[terrain-service][error] index_export_failed reason=" << error << '\n';
      return 1;
    }
    std::cout << "[terrain-service] index_exported dataset=" << parsed.dataset_id
              << " bootstrap_level=" << parsed.bootstrap_level << '\n';
    return 0;
  }

  std::vector<terra::service::terrain_service> readers(parsed.workers);
  readers.front() = std::move(service);
  for (int i = 1; i < parsed.workers; ++i) {
    if (!readers[i].open_reader(readers.front(), error)) {
      std::cerr << "[terrain-service][error] startup_failed reason=" << error << '\n';
      return 1;
    }
  }
  const int server = socket(AF_INET, SOCK_STREAM | SOCK_NONBLOCK, 0);
  if (server < 0) {
    std::cerr << "[terrain-service][error] socket_failed\n";
    return 1;
  }
  const int reuse = 1;
  if (setsockopt(server, SOL_SOCKET, SO_REUSEADDR, &reuse, sizeof(reuse)) !=
      0) {
    std::cerr << "[terrain-service][error] socket_option_failed\n";
    close(server);
    return 1;
  }

  sockaddr_in address;
  std::memset(&address, 0, sizeof(address));
  address.sin_family = AF_INET;
  address.sin_port = htons(static_cast<std::uint16_t>(parsed.port));
  if (inet_pton(AF_INET, parsed.bind_address.c_str(), &address.sin_addr) != 1) {
    std::cerr << "[terrain-service][error] invalid_bind_address\n";
    close(server);
    return 1;
  }
  if (bind(server, reinterpret_cast<const sockaddr*>(&address),
           sizeof(address)) != 0 ||
      listen(server, 128) != 0) {
    std::cerr << "[terrain-service][error] listen_failed\n";
    close(server);
    return 1;
  }

  struct sigaction stop_action;
  std::memset(&stop_action, 0, sizeof(stop_action));
  stop_action.sa_handler = request_stop;
  sigemptyset(&stop_action.sa_mask);
  if (sigaction(SIGINT, &stop_action, nullptr) != 0 ||
      sigaction(SIGTERM, &stop_action, nullptr) != 0) {
    std::cerr << "[terrain-service][error] signal_setup_failed\n";
    close(server);
    return 1;
  }
  request_pool pool(readers.size());
  try {
    for (auto& reader : readers) pool.start(reader, parsed.dataset_id);
  } catch (const std::system_error&) {
    std::cerr << "[terrain-service][error] thread_creation_failed\n";
    close(server);
    return 1;
  }
  std::cout << "[terrain-service] ready address=" << parsed.bind_address
            << " port=" << parsed.port << " dataset=" << parsed.dataset_id
            << " workers=" << parsed.workers << " timeout_ms=" << parsed.timeout_ms << '\n';
  std::cout.flush();

  std::uint64_t accepted = 0;
  bool failed = false;
  while (!stop_requested && (!parsed.maximum_requests ||
         accepted < static_cast<std::uint64_t>(parsed.maximum_requests))) {
    pollfd status{server, POLLIN, 0};
    const int result = poll(&status, 1, 100);
    if (result == 0 || (result < 0 && errno == EINTR)) continue;
    if (result < 0 || !(status.revents & POLLIN)) {
      failed = true;
      break;
    }
    const int client = accept(server, nullptr, nullptr);
    if (client < 0) {
      if (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK ||
          errno == ECONNABORTED) continue;
      failed = true;
      break;
    }
    ++accepted;
    pool.submit({client, clock_type::now() + std::chrono::milliseconds(parsed.timeout_ms)});
  }
  close(server);
  pool.finish();
  if (failed) std::cerr << "[terrain-service][error] accept_failed\n";
  std::cout << "[terrain-service] stopped requests=" << accepted
            << " client_errors=" << pool.client_errors
            << " errors=" << pool.errors
            << " overloaded=" << pool.overloaded << '\n';
  return failed ? 1 : 0;
}
