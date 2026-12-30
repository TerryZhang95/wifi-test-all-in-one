import { t } from './i18n.js'

export const defaults = Object.freeze({
  direction: 'both', duration: 10, blockBytes: 0, interval: 200, warmup: 1, runs: 1, pause: 5,
})

export const directions = {
  get both() { return t('Download then upload', '先下载后上传') },
  get download() { return t('Download', '下载') },
  get upload() { return t('Upload', '上传') },
}

export function estimate({ direction, duration, warmup, runs, pause }) {
  return (duration + warmup) * (direction === 'both' ? 2 : 1) * runs + pause * (runs - 1)
}

export function choices({ direction, warmup }, info) {
  const download = direction !== 'upload'
  const upload = direction !== 'download'
  const sizes = [16, 64, 128, 256, 512, 1024].map(kib => kib * 1024)
  return {
    direction: Object.keys(directions),
    // Leave room for connection setup and the last warm-up read.
    duration: [5, 10, 15, 30, 60].filter(s => !download || s + warmup < info.downloadLimitSeconds),
    blockBytes: [0, ...sizes.filter(n => (!download || info.blockSizesBytes?.includes(n)) &&
      (!upload || n <= info.maxUploadBytes))],
    interval: [200, 500, 1000, 2000],
    warmup: [0, 1, 2, 5],
    runs: [1, 3, 5],
    pause: [0, 5, 10, 30],
  }
}

export function supported(settings, info) {
  return Object.entries(choices(settings, info)).every(([key, values]) => values.includes(settings[key]))
}
