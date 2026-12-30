/** @jsxImportSource preact */

const icons = {
  download: 'M12 3v14m-6-6 6 6 6-6M5 21h14',
  upload: 'M12 17V3m-6 6 6-6 6 6M5 21h14',
  latency: 'M2 12h4l4-9 4 18 4-9h4',
  jitter: 'M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4',
  server: 'M3 4h18v6H3zM3 14h18v6H3zM7 7h1m-1 10h1',
  play: 'M6 4v16l14-8Z',
  cancel: 'M5 5h14v14H5Z',
  settings: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 4h4v6H7zM13 14h4v6h-4z',
  retry: 'M4 5v6h6M4 11a8.3 8.3 0 1 1 1.8 6',
}

export function Icon({ name }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill={['play', 'cancel'].includes(name) ? 'currentColor' : 'none'}
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d={icons[name]} />
  </svg>
}

export function format(value) {
  if (!Number.isFinite(value)) return '—'
  return value.toFixed(value >= 1000 ? 0 : value >= 10 ? 1 : 2)
}
