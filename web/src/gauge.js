export const gaugeMax = 2500

// Limit only the dial. The numeric readout retains the full measurement.
export function dialValue(mbps) {
  return Math.min(gaugeMax, Math.max(0, mbps))
}
