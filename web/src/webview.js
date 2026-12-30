// The original Android 9 WebView predates these APIs. The compiler lowers
// newer syntax, but Preact and the shared chart code also need runtime support.
export function installWebViewSupport(host) {
  if (!host.globalThis) host.globalThis = host
  if (!host.queueMicrotask) host.queueMicrotask = callback => Promise.resolve().then(callback)
  const arrays = host.Array.prototype
  function provide(name, value) {
    if (!arrays[name]) Object.defineProperty(arrays, name, { value, writable: true, configurable: true })
  }
  provide('at', function (index) {
    const position = Math.trunc(index) || 0
    return this[position < 0 ? this.length + position : position]
  })
  provide('flatMap', function (map, context) {
    const result = []
    this.forEach((item, index) => {
      const mapped = map.call(context, item, index, this)
      if (Array.isArray(mapped)) mapped.forEach(value => result.push(value))
      else result.push(mapped)
    })
    return result
  })
  provide('findLastIndex', function (test, context) {
    for (let i = this.length - 1; i >= 0; i--) if (test.call(context, this[i], i, this)) return i
    return -1
  })
}
