import { defineConfig } from 'vite'

const android = process.env.VITE_ANDROID_WEBVIEW === '1'

// WebView 66 ignores every rule inside a cascade layer. Unwrap the single
// base layer for Android before Lightning CSS lowers the remaining syntax.
const baseLayer = {
  postcssPlugin: 'android-base-layer',
  AtRule: {
    layer(rule) {
      if (rule.params === 'base' && rule.nodes) rule.replaceWith(...rule.nodes)
    },
  },
}

export default defineConfig({
  css: android ? { postcss: { plugins: [baseLayer] } } : {},
  build: android
    ? { target: 'chrome66', cssTarget: 'chrome66', cssMinify: 'lightningcss' }
    : {},
  server: {
    host: '127.0.0.1',
    port: 18082,
    strictPort: true,
    proxy: { '/api': { target: 'http://127.0.0.1:18081', changeOrigin: false } },
  },
})
