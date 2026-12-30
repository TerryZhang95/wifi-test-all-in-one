// Native intervals are measured from the start of each direction. Align them
// at zero without extending the axis for iPerf's final fractional overrun.
// The HTTP guest chart keeps its sequential transfer timeline.
export function plot(spec, samples, run, native = false) {
  const directions = spec.direction === 'both' ? ['download', 'upload'] : [spec.direction]
  const segments = []
  let offset = 0
  let peak = 0
  for (const direction of directions) {
    const points = samples.filter(p => p.run === run && p.direction === direction &&
      [p.start, p.end, p.mbps].every(Number.isFinite) && p.end > p.start && p.start >= 0 && p.mbps >= 0)
      .sort((a, b) => a.start - b.start)
    let previous, segment
    for (const p of points) {
      if (native && p.start >= spec.duration) break
      if (previous && p.end <= previous.end) continue
      if (!previous || p.start - previous.end > .01) {
        segment = { direction, points: [] }
        segments.push(segment)
      }
      segment.points.push({ ...p, from: offset + p.start, to: native ? Math.min(p.end, spec.duration) : offset + p.end })
      previous = p
      peak = Math.max(peak, p.mbps)
    }
    // HTTP may finish beyond its target after the final acknowledgement.
    if (!native) offset += Math.max(spec.duration, previous?.end ?? 0)
  }
  const step = 10 ** Math.floor(Math.log10((peak || 100) / 4))
  const ceiling = Math.ceil((peak || 100) / (step * 4)) * step * 4
  return { segments, seconds: native ? spec.duration : offset, ceiling }
}

// Use half-open intervals at shared boundaries, including the chart's right
// edge in its final interval. An absent direction is distinct from zero Mbps.
export function ratesAt(points, time, seconds) {
  const rates = {}
  for (const p of points) {
    if (time >= p.from && (time < p.to || (time === seconds && time === p.to))) {
      rates[p.direction] = p.mbps
    }
  }
  return rates
}

// Compare the same measured direction and run on a common scale. Keep the
// record index even when a test has no intervals in this part of the run.
export function overlay(records, direction, run) {
  const series = records.map(({ spec, samples }) => plot({ ...spec, direction }, samples ?? [], run, true))
  return {
    seconds: Math.max(...series.map(s => s.seconds)),
    ceiling: Math.max(...series.map(s => s.segments.length ? s.ceiling : 0)) || 100,
    segments: series.flatMap((s, index) => s.segments.map(segment => ({ ...segment, index }))),
  }
}
