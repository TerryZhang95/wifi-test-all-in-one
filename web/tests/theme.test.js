import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'

const read = file => readFileSync(new URL('../src/' + file, import.meta.url), 'utf8')
const [base, overrides] = read('theme.css').split(':root[data-theme="light"]')
const palette = css => Object.fromEntries([...css.matchAll(/--([\w-]+):\s*#([\da-f]{6});/gi)].map(m => [m[1], m[2]]))
const dark = palette(base)
const light = { ...dark, ...palette(overrides) }

function luminance(hex) {
  const linear = hex.match(/../g).map(pair => {
    const channel = parseInt(pair, 16) / 255
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4
  })
  return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2]
}

for (const [name, tokens] of Object.entries({ dark, light })) {
  test(name + ' theme keeps the Sample Gate palette readable on instrument surfaces', () => {
    function check(fg, bg, minimum = 4.5) {
      assert.ok(tokens[fg] && tokens[bg], 'missing token ' + fg + ' or ' + bg)
      const a = luminance(tokens[fg]), b = luminance(tokens[bg])
      const contrast = (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
      assert.ok(contrast >= minimum, fg + ' on ' + bg + ' has contrast ' + contrast)
    }
    for (const surface of ['surface', 'canvas', 'raised', 'inset', 'selected', 'hover']) {
      check('text', surface, 7)
      for (const fg of ['secondary', 'muted', 'accent-ink']) check(fg, surface)
      check('edge', surface, 3)
    }
    for (const metric of ['down', 'up', 'rssi', 'noise', 'snr', 'tx', 'rx', 'cursor']) {
      check('plot-' + metric, 'surface', 3)
      check('plot-' + metric, 'selected')
    }
    for (const state of ['ok', 'error', 'warn', 'info']) {
      check(state, state + '-bg')
      check(state, 'surface')
    }
    check('disabled-fg', 'disabled-bg')
    for (const action of ['signal', 'signal-hover', 'signal-press']) check('on-signal', action, 7)
  })
}

test('both sizes of the local mark use the same two brand colors', () => {
  assert.equal(dark.signal, 'BFFB0D')
  assert.equal(dark['on-signal'], '0B0B0A')
  for (const file of ['wifi.svg', 'favicon.svg']) {
    const colors = new Set([...read(file).matchAll(/fill="#([\da-f]{6})"/gi)].map(m => m[1]))
    assert.deepEqual(colors, new Set([dark.signal, dark['on-signal']]))
  }
})

test('the native layout has a narrow-screen fallback independent of container queries', () => {
  const css = read('native.css')
  const fallback = css.split('@supports not (container-type: inline-size) {')[1]
  assert.ok(fallback, 'keep the viewport fallback scoped to older WebViews')
  assert.doesNotMatch(fallback, /@container|:(?:has|is|where)\(|\b(?:clamp|min|max)\(|\d+cq\w+/)
  assert.match(fallback, /@media screen and \(max-width:[^)]+\)\s*\{\s*\.native \.workspace\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/)
  assert.match(fallback, /\.native \.udp-target label\s*\{[^}]*grid-column:\s*1 \/ -1/)
  assert.match(fallback, /\.native \.record-actions, \.native \.record-exports\s*\{[^}]*grid-column:\s*1 \/ -1/)
})
