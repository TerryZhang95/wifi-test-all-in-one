// Retain the largest scale reached during a run, including both final readings.
export function gaugeMax(previous = 1000, ...readings) {
  const peak = Math.max(previous, ...readings.filter(Number.isFinite))
  const base = 10 ** Math.floor(Math.log10(peak))
  return [1, 2, 5, 10].map(n => n * base).find(limit => limit >= peak)
}
