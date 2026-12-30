import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync, readdirSync } from 'node:fs'
import { language, messageText, pathLabel, resolveLanguage, runLabel, setLanguage, t } from '../src/i18n.js'
import { directions } from '../src/settings.js'

test('choose Simplified Chinese for Chinese locales, prefer an explicit choice, fall back to English', () => {
  for (const locale of ['zh', 'zh-CN', 'zh-Hans-CN', 'zh-TW', 'zh-SG', 'ZH-HK']) {
    assert.equal(resolveLanguage(null, locale), 'zh-Hans')
    assert.equal(resolveLanguage('en', locale), 'en')
  }
  assert.equal(resolveLanguage('zh-Hans', 'en-AU'), 'zh-Hans')
  assert.equal(resolveLanguage('bad', 'fr-FR'), 'en')
  assert.equal(resolveLanguage(null), 'en')
})

test('switching translates existing values without modifying data or unknown diagnostics', tcase => {
  tcase.after(() => setLanguage('en'))
  const raw = 'No server is listening on 127.0.0.1:5201 on this device. Enter the other device’s server address, or start a listener in Server.'
  const trouble = 'Another program is listening on 192.168.1.5:5201. Check the iPerf3 address and port.'
  setLanguage('zh-Hans')
  setLanguage('bogus')
  assert.equal(language(), 'zh-Hans')
  assert.equal(t('Server', '服务端'), '服务端')
  assert.equal(directions.download, '下载')
  assert.equal(runLabel(2), '第 2 轮')
  assert.equal(pathLabel('Ethernet'), '以太网')
  assert.equal(pathLabel('en0'), 'en0')
  assert.match(messageText(raw), /127\.0\.0\.1:5201.*启动服务/)
  assert.match(messageText(trouble), /其他程序.*192\.168\.1\.5:5201/)
  assert.match(messageText('Server returned HTTP 503. Check the server and retry.'), /服务端.*HTTP 503/)
  assert.equal(messageText('iPerf3: diagnostic 37'), 'iPerf3: diagnostic 37')
  setLanguage('en')
  assert.equal(directions.download, 'Download')
  assert.equal(runLabel(2), 'Run 2')
  assert.equal(pathLabel('Ethernet'), 'Ethernet')
  assert.equal(messageText(raw), raw)
  assert.equal(messageText(trouble), trouble)
})

// Warn when a newly introduced full-sentence wire error lacks a translation.
test('translate built-in native and quick test messages at the display boundary', tcase => {
  tcase.after(() => setLanguage('en'))
  setLanguage('zh-Hans')
  const sources = ['measure.js', 'worker.js', 'native.js', 'history.js'].map(f => new URL('../src/' + f, import.meta.url))
  for (const dir of ['control', 'iperf', 'network']) {
    const folder = new URL('../../internal/' + dir + '/', import.meta.url)
    for (const file of readdirSync(folder)) {
      if (file.endsWith('.go') && !file.endsWith('_test.go')) sources.push(new URL(file, folder))
    }
  }
  let count = 0
  for (const source of sources) {
    const contents = readFileSync(source, 'utf8')
    for (const [, , text] of contents.matchAll(/(["'])([A-Zi][^"'\n]*[.…])\1/g)) {
      assert.notEqual(messageText(text), text, text)
      count++
    }
  }
  assert.ok(count > 40)
})
