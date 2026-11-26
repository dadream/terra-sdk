'use strict'

function createTerraImports() {
  let memory = null
  let lastMonotonicMs = 0
  const imports = {
    env: {
      terra_monotonic_milliseconds() {
        const milliseconds = typeof performance !== 'undefined' && typeof performance.now === 'function'
          ? performance.now() : Date.now()
        lastMonotonicMs = Math.max(lastMonotonicMs, milliseconds)
        return lastMonotonicMs
      },
      emscripten_notify_memory_growth() {}
    },
    wasi_snapshot_preview1: {
      clock_time_get(clockId, ...argumentsAfterClock) {
        // Both legalized i64 precision (two integers) and BigInt precision
        // place the result pointer last. Keep this adapter independent of it.
        const pointer = argumentsAfterClock[argumentsAfterClock.length - 1]
        if (!memory || !Number.isInteger(pointer) || pointer < 0 ||
            pointer + 8 > memory.buffer.byteLength ||
            (clockId !== 0 && clockId !== 1)) return 28
        let milliseconds = clockId === 0 ? Date.now() :
          (typeof performance !== 'undefined' &&
           typeof performance.now === 'function' ? performance.now() : Date.now())
        if (clockId === 1) {
          milliseconds = Math.max(lastMonotonicMs, milliseconds)
          lastMonotonicMs = milliseconds
        }
        const nanoseconds = Math.floor(milliseconds * 1000000)
        const view = new DataView(memory.buffer)
        view.setUint32(pointer, nanoseconds % 4294967296, true)
        view.setUint32(pointer + 4, Math.floor(nanoseconds / 4294967296), true)
        return 0
      },
      proc_exit(code) {
        throw new Error(`Terra Wasm exited with status ${code}`)
      }
    }
  }
  Object.defineProperty(imports, 'bindMemory', {
    value(value) { memory = value }
  })
  return imports
}

module.exports = {createTerraImports}
